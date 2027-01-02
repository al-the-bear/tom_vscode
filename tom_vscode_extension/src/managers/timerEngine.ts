/**
 * Timer Engine (§3.3)
 *
 * Singleton that fires timed/repeat requests into the PromptQueue.
 * Checks every 30 seconds for due entries: interval-based or
 * scheduled-time entries.  Never sends directly —
 * always enqueues into PromptQueueManager.
 */

import * as vscode from 'vscode';
import { randomUUID } from 'crypto';
import { PromptQueueManager } from './promptQueueManager';
import { readPanelYamlSync, writePanelYaml } from '../utils/panelYamlStore';
import { logTimed, logTimedError } from '../utils/queueLogger';
import { liveRepeatedTodoPort } from '../services/repeatedTodoController';
import { liveDueReminderPort } from '../services/todoDueReminders';
import { runTodoCheck, type TodoCheckPort, type TodoCheckResult } from '../services/todoScheduleCheck';
import { nextCheckAt, todoCheckMaxWaitMs, type ScheduledTodo, type TodoActionKind } from '../utils/todoSchedule';
import { loadSendToChatConfig } from '../utils/sendToChatConfig';
import { WsPaths } from '../utils/workspacePaths';
import { isTimedItemOf } from '../utils/timedQueueItems';
import { timerTickIntervalMs } from '../utils/vscodeSettings';
import {
    applyTimedPatch, createTimedEntry, normalizeTimedStore, putTimerGroup, removeTimerGroup,
    type TimedRequest, type TimedRequestPatch, type TimedRequestSpec, type TimerGroupPatch, type TimerScheduleSlot,
} from '../utils/timedStore';
import { intervalSlot, sameMinute, timedEntryGate, type TimedSkipReason, type TimerGroup } from '../utils/timerGroups';

// ============================================================================
// Types (utils/timedStore.ts, utils/timerGroups.ts)
// ============================================================================

export type { ScheduledTime, TimedRequest, TimedRequestKind, TimedRequestPatch, TimedRequestSpec, TimedRequestStatus, TimerScheduleSlot } from '../utils/timedStore';
export type { TimerGroup, TimerOwner, TimerOwnerKind } from '../utils/timerGroups';

/**
 * The todo check of the window (remindrun1, services/todoScheduleCheck.ts): the last one, the next one planned and the
 * todo action it is planned for (none: the longest wait).
 */
export interface TodoCheckState {
    last?: TodoCheckResult;
    /** Why the last one ran: `window start`, `Check now`, the action it was planned for, `longest wait`. */
    lastReason?: string;
    nextAt?: string;
    nextAction?: { todoId: string; kind: TodoActionKind; at: string };
}

/** Where the todo check reads and writes, and the quest it checks; a test puts its own in. */
interface TodoCheckSeam {
    port(): TodoCheckPort;
    quest(): string | undefined;
    maxWaitMs(): number;
}

const liveTodoCheckSeam: TodoCheckSeam = {
    port: () => ({
        repeat: liveRepeatedTodoPort(),
        reminders: liveDueReminderPort(),
        dueTime: () => { try { return loadSendToChatConfig()?.todoPanel?.dueReminderTime; } catch { return undefined; } },
    }),
    quest: () => { const q = WsPaths.getWorkspaceQuestId(); return q && q !== 'default' ? q : undefined; },
    maxWaitMs: () => { try { return todoCheckMaxWaitMs(loadSendToChatConfig()?.todoPanel?.todoCheckMaxWaitMinutes); } catch { return todoCheckMaxWaitMs(undefined); } },
};
let todoCheckSeam: TodoCheckSeam = liveTodoCheckSeam;

/** A failed action stays due: the check then waits this long before it tries again (no loop through the watcher). */
const TODO_CHECK_RETRY_MS = 60_000;

/** A slot due longer ago than this when the tick reaches it was missed (the window closed or asleep): skipped. */
export const MISSED_SLOT_GRACE_MS = 120_000;

/** Whether a run's queue is paused: a slot due then is skipped (DP-201). */
export type RunPausedCheck = (run: string) => boolean;

/**
 * What an entry of a kind other than `prompt` does when its slot is due (the gates and the paused run already
 * passed): `queued` — it queued its item; `nothing new` / `in flight` — it queued nothing, the slot is recorded as
 * skipped for that reason.
 */
export type TimedKindHandler = (entry: TimedRequest, now: Date, slotAt: Date) => Promise<'queued' | 'nothing new' | 'in flight'>;

// ============================================================================
// Singleton
// ============================================================================


export class TimerEngine {
    private static _inst: TimerEngine | undefined;

    private _entries: TimedRequest[] = [];
    private _schedule: TimerScheduleSlot[] = [];
    private _timerActivated = true;
    private _groups: TimerGroup[] = [];
    /** Whether a run's queue is paused; default: the queue manager's run settings (auto-send off). */
    private _runPaused: RunPausedCheck = (run) => {
        try { return !PromptQueueManager.instance.runQueueSettings(run).autoSend; } catch { return false; }
    };
    /** The handlers of the entry kinds that are not plain prompts (the quest keeper's heartbeat). */
    private readonly _kindHandlers = new Map<string, TimedKindHandler>();
    private _timer?: ReturnType<typeof setInterval>;
    private _tickCount = 0;

    private readonly _onDidChange = new vscode.EventEmitter<void>();
    public readonly onDidChange = this._onDidChange.event;

    // ----- lifecycle ---------------------------------------------------------

    static init(ctx: vscode.ExtensionContext): void {
        if (TimerEngine._inst) { return; }
        const e = new TimerEngine();
        e.loadEntries();
        e.start();
        TimerEngine._inst = e;
        TimerEngine._readyResolve?.(e);
        logTimed(`Timer engine started — ${e._entries.length} entries, activated=${e._timerActivated}`);
        // The todo check (remindrun1) runs once at window start, then plans itself; a todo file change plans it again.
        // Cleared by dispose, and unref'd: a check after start keeps no process alive.
        e._startupCheck = setTimeout(() => { e._startupCheck = undefined; void e.runTodoCheck(new Date(), 'window start'); }, 5_000);
        e._startupCheck.unref?.();
        e.watchTodoFiles();
    }

    /** The todo check once after start, until it runs or the engine is disposed. */
    private _startupCheck: ReturnType<typeof setTimeout> | undefined;

    // ----- the todo check (remindrun1) ---------------------------------------------------------------------------
    // Repeated todos come back and reminders ring in every quest window by themselves: no timed entry, and whatever
    // the global timer switch says (a reminder that stops with the timer switch is the failure this fixes). The check
    // sleeps until the next todo acts (utils/todoSchedule.ts), at most the longest wait (`todoPanel.todoCheckMaxWaitMinutes`).

    private _todoCheck: TodoCheckState = {};
    private _todoCheckTimer: ReturnType<typeof setTimeout> | undefined;
    private _todoCheckRunning: Promise<TodoCheckResult> | undefined;
    private _todoWatcher: vscode.Disposable | undefined;
    private _todoReplan: ReturnType<typeof setTimeout> | undefined;

    /** The last todo check and the next one planned (the Timed Requests view's system line). */
    get todoCheck(): Readonly<TodoCheckState> { return this._todoCheck; }

    /**
     * Run the todo check now (services/todoScheduleCheck.ts): release the quest's due repeated todos, send its due
     * reminders; then plan the next one. A check already running is answered, not started twice.
     */
    async runTodoCheck(now: Date = new Date(), reason = 'check'): Promise<TodoCheckResult> {
        if (this._todoCheckRunning) { return this._todoCheckRunning; }
        const quest = todoCheckSeam.quest();
        const run = runTodoCheck(quest ?? '', todoCheckSeam.port(), now).then((result) => {
            for (const id of result.released) { logTimed(`Repeated todo released: ${id}`); }
            for (const id of result.reminded) { logTimed(`Todo reminder sent: ${id}`); }
            for (const f of result.failed) { logTimed(`Todo check: not done: ${f}`); }
            this._todoCheck = { ...this._todoCheck, last: result, lastReason: reason };
            return result;
        });
        this._todoCheckRunning = run;
        try {
            return await run;
        } finally {
            this._todoCheckRunning = undefined;
            this.planTodoCheck();
            this._onDidChange.fire();
        }
    }

    /** Plan the next todo check: at the moment the next todo acts, at most the longest wait from now. */
    planTodoCheck(now: Date = new Date()): void {
        if (this._todoCheckTimer) { clearTimeout(this._todoCheckTimer); this._todoCheckTimer = undefined; }
        const quest = todoCheckSeam.quest();
        if (!quest) { this._todoCheck = { ...this._todoCheck, nextAt: undefined, nextAction: undefined }; return; }
        const port = todoCheckSeam.port();
        let todos: ScheduledTodo[] = [];
        try { todos = port.repeat.readTodos(quest) as ScheduledTodo[]; } catch { todos = []; }
        const plan = nextCheckAt(todos, now, todoCheckSeam.maxWaitMs(), port.dueTime());
        // An action still due right after a check (its write failed): try again in a minute, not in a loop.
        const lastAt = this._todoCheck.last ? Date.parse(this._todoCheck.last.at) : NaN;
        const earliest = Number.isFinite(lastAt) && now.getTime() - lastAt < TODO_CHECK_RETRY_MS ? lastAt + TODO_CHECK_RETRY_MS : now.getTime() + 1_000;
        const at = new Date(Math.max(plan.at.getTime(), earliest));
        this._todoCheck = {
            ...this._todoCheck,
            nextAt: at.toISOString(),
            nextAction: plan.action ? { todoId: plan.action.todoId, kind: plan.action.kind, at: plan.action.at.toISOString() } : undefined,
        };
        const reason = plan.action ? `${plan.action.kind} of ${plan.action.todoId}` : 'longest wait';
        this._todoCheckTimer = setTimeout(() => { this._todoCheckTimer = undefined; void this.runTodoCheck(new Date(), reason); },
            Math.min(Math.max(0, at.getTime() - now.getTime()), 2 ** 31 - 1));
        this._todoCheckTimer.unref?.();
    }

    /** Watch the quest's todo files: a change (here, another window, another host) plans the check again. */
    private watchTodoFiles(): void {
        const quest = todoCheckSeam.quest();
        const folder = quest ? WsPaths.ai('quests', quest) : undefined;
        if (!folder) { return; }
        try {
            const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(folder), '*.todo.yaml'));
            const replan = (): void => {
                if (this._todoReplan) { clearTimeout(this._todoReplan); }
                this._todoReplan = setTimeout(() => { this._todoReplan = undefined; this.planTodoCheck(); this._onDidChange.fire(); }, 2_000);
                this._todoReplan.unref?.();
            };
            watcher.onDidChange(replan);
            watcher.onDidCreate(replan);
            watcher.onDidDelete(replan);
            this._todoWatcher = watcher;
        } catch { /* no watcher: the longest wait still plans it */ }
    }

    /** Test seam: where the todo check reads and writes and which quest it checks; undefined restores the live one. */
    static setTodoCheckSeamForTests(seam: Partial<TodoCheckSeam> | undefined): void {
        todoCheckSeam = seam ? { ...liveTodoCheckSeam, ...seam } : liveTodoCheckSeam;
    }

    static get instance(): TimerEngine {
        if (!TimerEngine._inst) { throw new Error('TimerEngine not initialised'); }
        return TimerEngine._inst;
    }

    private static _readyResolve: ((e: TimerEngine) => void) | undefined;
    private static readonly _ready: Promise<TimerEngine> = new Promise((resolve) => { TimerEngine._readyResolve = resolve; });

    /** The engine once it runs; a view restored before `init` subscribes through this. */
    static whenReady(): Promise<TimerEngine> {
        return TimerEngine._inst ? Promise.resolve(TimerEngine._inst) : TimerEngine._ready;
    }

    dispose(): void {
        logTimed('Timer engine stopped');
        if (this._startupCheck) { clearTimeout(this._startupCheck); this._startupCheck = undefined; }
        if (this._todoCheckTimer) { clearTimeout(this._todoCheckTimer); this._todoCheckTimer = undefined; }
        if (this._todoReplan) { clearTimeout(this._todoReplan); this._todoReplan = undefined; }
        this._todoWatcher?.dispose();
        this._todoWatcher = undefined;
        this.stop();
        this._onDidChange.dispose();
    }

    // ----- accessors ---------------------------------------------------------

    get entries(): readonly TimedRequest[] { return this._entries; }

    get timerActivated(): boolean { return this._timerActivated; }
    set timerActivated(v: boolean) {
        if (this._timerActivated === v) { return; }
        this._timerActivated = v;
        logTimed(`Timer engine ${v ? 'activated' : 'deactivated'}`);
        this.saveEntries();
        this._onDidChange.fire();
    }

    get schedule(): readonly TimerScheduleSlot[] { return this._schedule; }
    setSchedule(slots: TimerScheduleSlot[]): void {
        this._schedule = slots;
        this.saveEntries();
        this._onDidChange.fire();
    }

    getEntry(id: string): TimedRequest | undefined {
        return this._entries.find(e => e.id === id);
    }

    // ----- CRUD --------------------------------------------------------------

    addEntry(entry: TimedRequestSpec): TimedRequest {
        const full = createTimedEntry(entry, randomUUID());
        if (full.group) { putTimerGroup(this._groups, full.group); }
        this._entries.push(full);
        logTimed(`Entry added: '${full.originalText.substring(0, 60)}' (id=${full.id.substring(0, 8)}, mode=${full.scheduleMode}, run=${full.run}${full.group ? `, group=${full.group}` : ''})`);
        this.saveEntries();
        this._onDidChange.fire();
        return full;
    }

    updateEntry(id: string, patch: TimedRequestPatch): void {
        const e = this._entries.find(x => x.id === id);
        if (!e) { return; }

        // Editing rules: a COMPLETED entry stays locked (the enable toggle re-opens it); ACTIVE and PAUSED entries are
        // fully editable — the tick rereads fresh state on every iteration, so edits are safe mid-run.
        const result = applyTimedPatch(e, patch);
        if (!result.applied) { return; }
        if (e.group) { putTimerGroup(this._groups, e.group); }
        if (result.paused) {
            const removed = this.removeQueuedTimedItems(e.id);
            if (removed > 0) {
                logTimed(`Removed ${removed} pending/staged timed queue item(s) for paused entry ${e.id.substring(0, 8)}`);
            }
        }
        logTimed(`Entry updated: '${e.originalText.substring(0, 40)}' [${Object.keys(patch).join(', ')}]`);
        this.saveEntries();
        this._onDidChange.fire();
    }

    removeEntry(id: string): void {
        const removed = this._entries.find(e => e.id === id);
        this._entries = this._entries.filter(e => e.id !== id);
        if (removed) {
            this.removeQueuedTimedItems(removed.id);
            logTimed(`Entry removed: '${removed.originalText.substring(0, 40)}'`);
        }
        this.saveEntries();
        this._onDidChange.fire();
    }

    // ----- timer groups ------------------------------------------------------

    get groups(): readonly TimerGroup[] { return this._groups; }

    getGroup(name: string): TimerGroup | undefined {
        return this._groups.find((g) => g.name === name);
    }

    /** Create group `name` or change its switch, system mark or owner; answers it. */
    setGroup(name: string, patch: TimerGroupPatch = {}): TimerGroup {
        const group = putTimerGroup(this._groups, name, patch);
        if (patch.enabled === false) {
            for (const e of this._entries.filter((x) => x.group === name)) { this.removeQueuedTimedItems(e.id); }
        }
        logTimed(`Timer group '${name}': ${group.enabled ? 'on' : 'off'}${group.system ? ', system' : ''}${group.owner ? `, owner ${group.owner.kind}${group.owner.id ? ` ${group.owner.id}` : ''}` : ''}`);
        this.saveEntries();
        this._onDidChange.fire();
        return group;
    }

    /** Remove group `name` with its entries (their waiting items too); answers the entries removed. */
    removeGroup(name: string): { existed: boolean; removedEntries: string[] } {
        const data = { entries: this._entries, groups: this._groups };
        const result = removeTimerGroup(data, name);
        this._entries = data.entries;
        this._groups = data.groups;
        for (const id of result.removedEntries) { this.removeQueuedTimedItems(id); }
        if (result.existed) { logTimed(`Timer group '${name}' removed with ${result.removedEntries.length} entr${result.removedEntries.length === 1 ? 'y' : 'ies'}`); }
        this.saveEntries();
        this._onDidChange.fire();
        return result;
    }

    /** Register what an entry of `kind` does when due; answers the unregister function. */
    setKindHandler(kind: Exclude<TimedRequest['kind'], 'prompt' | 'repeated-todos' | undefined>, handler: TimedKindHandler): () => void {
        this._kindHandlers.set(kind, handler);
        return () => { if (this._kindHandlers.get(kind) === handler) { this._kindHandlers.delete(kind); } };
    }

    /** How the engine learns that a run's queue is paused (tests; the default reads the queue manager). */
    setRunPausedCheck(check: RunPausedCheck): void {
        this._runPaused = check;
    }

    enableAll(): void {
        for (const e of this._entries) {
            if (e.status === 'paused') { e.enabled = true; e.status = 'active'; }
        }
        this.saveEntries();
        this._onDidChange.fire();
    }

    disableAll(): void {
        for (const e of this._entries) {
            if (e.status === 'active') {
                e.enabled = false;
                e.status = 'paused';
                const removed = this.removeQueuedTimedItems(e.id);
                if (removed > 0) {
                    logTimed(`Removed ${removed} pending/staged timed queue item(s) for paused entry ${e.id.substring(0, 8)}`);
                }
            }
        }
        this.saveEntries();
        this._onDidChange.fire();
    }

    // ----- timer loop --------------------------------------------------------

    private start(): void {
        if (this._timer) { return; }
        // `tomAi.timedRequests.tickInterval`, read when the engine starts.
        this._timer = setInterval(() => this.tick(), timerTickIntervalMs((key) => vscode.workspace.getConfiguration('tomAi').get(key)));
    }

    private stop(): void {
        if (this._timer) { clearInterval(this._timer); this._timer = undefined; }
    }

    private async tick(): Promise<void> {
        this._tickCount++;
        const now = new Date();
        // A system group fires with the global switch off; without one on, nothing is due.
        if (!this._timerActivated && !this._groups.some((g) => g.system && g.enabled)) { return; }
        const inSchedule = this._isWithinSchedule(now);
        const activeCount = this._entries.filter(e => e.enabled && e.status === 'active').length;
        logTimed(`Tick #${this._tickCount} at ${now.toTimeString().slice(0, 8)} — ${this._entries.length} entries (${activeCount} active), timer ${this._timerActivated ? 'active' : 'off (system groups only)'}, schedule ${inSchedule ? 'in-slot' : 'out-of-slot'}`);
        await this.runDueEntries(now, inSchedule);
    }

    /**
     * Fire the prompt entries due at `now` (the tick; tests call it with a time of their own): each passes its
     * switches (utils/timerGroups.ts timedEntryGate), then its slot is fired into its run, or skipped — missed (the
     * window was closed), its run paused, its previous item still waiting. Answers how many it queued.
     */
    async runDueEntries(now: Date, inGlobalSlot = this._isWithinSchedule(now)): Promise<number> {
        let fired = 0;
        for (const entry of [...this._entries]) {
            if (entry.kind === 'repeated-todos') { continue; }
            const label = `'${entry.originalText.substring(0, 40)}' (id=${entry.id.substring(0, 8)})`;
            const gate = timedEntryGate(entry, { timerActivated: this._timerActivated, inGlobalSlot, groups: this._groups });
            if (!gate.fires) {
                if (gate.reason !== 'disabled' || entry.status !== 'paused') { logTimed(`Entry ${label} skipped: ${gate.reason}`); }
                continue;
            }
            const slot = this.dueSlot(entry, now);
            if (slot.kind === 'none') { continue; }
            if (slot.kind === 'missed') {
                this.recordSkip(entry, now, slot.slotAt, 'missed');
                continue;
            }
            if (this._runPaused(entry.run)) {
                this.recordSkip(entry, now, slot.slotAt, 'run paused');
                continue;
            }
            const handler = entry.kind ? this._kindHandlers.get(entry.kind) : undefined;
            if (entry.kind && entry.kind !== 'prompt') {
                if (!handler) { logTimed(`Entry ${label} skipped: no handler for its kind ${entry.kind}`); continue; }
                if (await this.runKindHandler(entry, handler, now, slot.slotAt)) { fired++; }
                continue;
            }
            logTimed(`Entry ${label}: mode=${entry.scheduleMode} — due, firing into run ${entry.run}`);
            if (await this.fire(entry, now, slot.slotAt)) { fired++; }
        }
        return fired;
    }

    /** A due entry of a handled kind: its handler decides; queued counts as sent, else the slot is recorded as skipped. */
    private async runKindHandler(entry: TimedRequest, handler: TimedKindHandler, now: Date, slotAt: Date): Promise<boolean> {
        let outcome: 'queued' | 'nothing new' | 'in flight';
        try { outcome = await handler(entry, now, slotAt); } catch (err) { logTimedError(`${entry.kind} entry ${entry.id}`, err); return false; }
        if (outcome !== 'queued') { this.recordSkip(entry, now, slotAt, outcome); return false; }
        entry.lastSlotAt = slotAt.toISOString();
        entry.lastSentAt = now.toISOString();
        entry.sentCount = (entry.sentCount ?? 0) + 1;
        this.saveEntries();
        this._onDidChange.fire();
        return true;
    }

    /** The slot of `entry` due at `now`: none, due, or missed (utils/timerGroups.ts intervalSlot). */
    private dueSlot(entry: TimedRequest, now: Date): { kind: 'none' } | { kind: 'due' | 'missed'; slotAt: Date } {
        if (entry.scheduleMode === 'interval') { return intervalSlot(entry, now, MISSED_SLOT_GRACE_MS); }
        return this.checkScheduledTimes(entry, now) ? { kind: 'due', slotAt: now } : { kind: 'none' };
    }

    /** A due slot that queued nothing: recorded on the entry, and counted as its last slot. */
    private recordSkip(entry: TimedRequest, now: Date, slotAt: Date, reason: TimedSkipReason): void {
        entry.lastSlotAt = slotAt.toISOString();
        entry.lastSkippedAt = now.toISOString();
        entry.lastSkipReason = reason;
        logTimed(`Entry '${entry.originalText.substring(0, 40)}' (id=${entry.id.substring(0, 8)}): slot ${slotAt.toISOString()} skipped — ${reason}`);
        this.saveEntries();
        this._onDidChange.fire();
    }

    private checkScheduledTimes(entry: TimedRequest, now: Date): boolean {
        if (!entry.scheduledTimes?.length) { return false; }

        const nowHH = String(now.getHours()).padStart(2, '0');
        const nowMM = String(now.getMinutes()).padStart(2, '0');
        const nowTime = `${nowHH}:${nowMM}`;
        const nowDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        const nowDay = now.getDay(); // 0=Sun..6=Sat

        for (const st of entry.scheduledTimes) {
            // Check if this time matches (within 1-minute window via exact HH:MM)
            if (st.time !== nowTime) { continue; }

            // If weekdays are specified, only fire on matching days of the week
            if (st.weekdays && st.weekdays.length > 0) {
                if (!st.weekdays.includes(nowDay)) { continue; }
            }

            // If date-specific, check date match
            if (st.date && st.date !== nowDate) { continue; }

            // Not twice in one minute: the slot was fired or skipped already.
            const last = entry.lastSlotAt ?? entry.lastSentAt;
            if (last && sameMinute(new Date(last), now)) { continue; }

            return true;
        }
        return false;
    }

    // ----- global schedule checking ------------------------------------------

    private _isWithinSchedule(now: Date): boolean {
        if (!this._schedule.length) { return true; }
        return this._schedule.some(slot => this._matchesSlot(slot, now));
    }

    private _matchesSlot(slot: TimerScheduleSlot, now: Date): boolean {
        if (!this._matchesDay(slot, now)) { return false; }
        return this._matchesTime(slot, now);
    }

    private _matchesDay(slot: TimerScheduleSlot, now: Date): boolean {
        const dayOfWeek = now.getDay(); // 0=Sun..6=Sat
        const dayOfMonth = now.getDate();
        const month = now.getMonth() + 1; // 1-12

        switch (slot.dayType) {
            case 'weekday':
                return (slot.weekdays || []).includes(dayOfWeek);
            case 'first-weekday':
            case 'last-weekday': {
                if (slot.monthWeekday === undefined) { return false; }
                if (slot.months?.length && !slot.months.includes(month)) { return false; }
                if (dayOfWeek !== slot.monthWeekday) { return false; }
                if (slot.dayType === 'first-weekday') {
                    return dayOfMonth <= 7;
                } else {
                    const daysInMonth = new Date(now.getFullYear(), month, 0).getDate();
                    return (dayOfMonth + 7) > daysInMonth;
                }
            }
            case 'day-of-month': {
                if (slot.dayOfMonth === undefined) { return false; }
                if (slot.months?.length && !slot.months.includes(month)) { return false; }
                return dayOfMonth === slot.dayOfMonth;
            }
            default:
                return false;
        }
    }

    private _matchesTime(slot: TimerScheduleSlot, now: Date): boolean {
        const hh = String(now.getHours()).padStart(2, '0');
        const mm = String(now.getMinutes()).padStart(2, '0');
        const nowTime = `${hh}:${mm}`;
        const from = slot.timeFrom || '00:00';
        const to = slot.timeTo || '23:59';
        return nowTime >= from && nowTime <= to;
    }

    /** Queue `entry`'s prompt into its run for the slot at `slotAt`; answers whether it queued. */
    private async fire(entry: TimedRequest, now: Date, slotAt: Date = now): Promise<boolean> {
        let queue: PromptQueueManager;
        try { queue = PromptQueueManager.instance; } catch { return false; }

        // Safety guard: entry state may have changed after due-check but before enqueue.
        if (!entry.enabled || entry.status !== 'active') {
            logTimed(`Entry '${entry.originalText.substring(0, 40)}' skipped: state changed to ${entry.status}`);
            return false;
        }

        // One item in flight per entry: while its previous item waits (staged, pending or sending), the slot is
        // dropped. Different entries each do their own check, so they never block each other.
        const hasPending = queue.items.some(
            i => i.type === 'timed' &&
            (i.status === 'pending' || i.status === 'sending' || i.status === 'staged') &&
            isTimedItemOf(i, entry.id)
        );
        if (hasPending) {
            this.recordSkip(entry, now, slotAt, 'in flight');
            return false;
        }

        logTimed(`Firing entry '${entry.originalText.substring(0, 40)}' → enqueueing to prompt queue, run ${entry.run}${entry.session ? `, session ${entry.session}` : ''}`);

        await queue.enqueue({
            originalText: entry.originalText,
            // The entry's template is applied like any item's; the item names its entry in a field of its own.
            template: entry.template || '(None)',
            type: 'timed',
            timedEntryId: entry.id,
            initialStatus: 'pending',
            // The entry's run as named: a timer's item is never a running Proceed's work (queuerun1).
            run: entry.run,
            runIsExplicit: true,
            ...(entry.session ? { session: entry.session } : {}),
            // A timer is an automatic source: staged while the workspace is silenced.
            automatic: true,
            repeatCount: Math.max(0, Math.round(Number(entry.repeatCount || 0))),
            repeatPrefix: entry.repeatPrefix,
            repeatSuffix: entry.repeatSuffix,
        });

        entry.lastSlotAt = slotAt.toISOString();
        // Update lastSentAt and sentCount
        entry.lastSentAt = now.toISOString();
        entry.sentCount = (entry.sentCount || 0) + 1;

        // Auto-pause interval entries when sendMaximum is reached
        if (entry.scheduleMode === 'interval' && entry.sendMaximum && entry.sendMaximum > 0) {
            if (entry.sentCount >= entry.sendMaximum) {
                entry.status = 'paused';
                entry.enabled = false;
                logTimed(`Entry '${entry.originalText.substring(0, 40)}' auto-paused: sent ${entry.sentCount}/${entry.sendMaximum} times`);
            }
        }

        // Mark date-specific scheduled entries as completed if all dates have passed
        if (entry.scheduleMode === 'scheduled' && entry.scheduledTimes) {
            const allDated = entry.scheduledTimes.every(st => !!st.date);
            if (allDated) {
                const allPast = entry.scheduledTimes.every(st => {
                    if (!st.date) { return false; }
                    return new Date(st.date + 'T' + st.time) <= now;
                });
                if (allPast) {
                    entry.status = 'completed';
                    entry.enabled = false;
                    logTimed(`Entry '${entry.originalText.substring(0, 40)}' completed: all scheduled dates have passed`);
                }
            }
        }

        this.saveEntries();
        this._onDidChange.fire();
        return true;
    }

    private removeQueuedTimedItems(entryId: string): number {
        let queue: PromptQueueManager;
        try {
            queue = PromptQueueManager.instance;
        } catch {
            return 0;
        }

        const ids = queue.items
            .filter(i => (i.status === 'pending' || i.status === 'staged') && isTimedItemOf(i, entryId))
            .map(i => i.id);

        for (const id of ids) {
            queue.remove(id);
        }
        return ids.length;
    }

    // ----- persistence (config file + YAML) ------------------------------------

    private loadEntries(): void {
        try {
            const raw = readPanelYamlSync<unknown>('timed');
            const data = normalizeTimedStore(raw, randomUUID);
            if (raw !== undefined) { this._timerActivated = data.timerActivated; }
            this._schedule = data.schedule;
            // The repeated-todo controller entry of before (remindrun1): the todo check runs by itself now, so the
            // entry goes (nothing runs twice).
            this._entries = data.entries.filter((e) => e.kind !== 'repeated-todos');
            this._groups = data.groups;
            if (this._entries.length < data.entries.length) {
                logTimed('Repeated-todo controller entry removed: repeats and reminders run in every quest window by themselves now');
                this.saveEntries();
            }
            logTimed(`Loaded ${this._entries.length} entries and ${this._groups.length} timer group(s) from YAML`);
        } catch (e) {
            logTimedError('loadEntries', e);
            this._entries = [];
            this._groups = [];
        }
    }

    private saveEntries(): void {
        // Persist to YAML file only (no JSON config fallback)
        this._persistYaml().catch(() => { /* best effort */ });
    }

    private async _persistYaml(): Promise<void> {
        try {
            await writePanelYaml('timed', {
                timerActivated: this._timerActivated,
                schedule: this._schedule,
                groups: this._groups,
                entries: this._entries,
            }, 'json-schema/panels/timed.schema.json');
        } catch { /* best effort */ }
    }
}
