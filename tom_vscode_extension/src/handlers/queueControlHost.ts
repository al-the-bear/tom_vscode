/**
 * The live side of the prompt queue's control items (vscimpb187,
 * src/utils/queueControlItems.ts): what the queue manager needs beyond its
 * own queue (QueueControlHost) — the other open windows of this machine read
 * from their state files, the window requests to them, the silence file, the
 * notifications (as tomAi_notifyUser sends them) and the question when an
 * interrupt waits long — and what this window does when another window's
 * control item reaches it. The acting kinds of vscimpb188 go through here too:
 * a chat variable of a run, a guideline choice, night mode, a Proceed, an item
 * delivered to another quest, a checkpoint's USER NOTIFICATIONS row. Also
 * **Lift silence** (`tomAi.queue.liftSilence`).
 */

import * as vscode from 'vscode';

import { PromptQueueManager, type ControlActResult, type ControlWindow, type QueueControlHost } from '../managers/promptQueueManager';
import { openWindowsOnThisMachine } from '../services/aspectChoiceLevels';
import {
    postWindowRequest, readRequestReply, requestPending, withdrawWindowRequest,
    type RequestHandle, type RequestOutcome, type RequestTarget, type ResendItemMode, type RunControlAction, type WindowRequest, type WindowRequestHandlers,
} from '../services/windowRequests';
import { silenceBanner, writeWorkspaceSilence, type WorkspaceSilence } from '../services/workspaceSilence';
import { itemRun as itemRunOf } from '../utils/queueLanes';
import { notifyUserLive } from '../tools/chat-enhancement-tools';
import { ALL_RUNS, NOTIFY_PLACEHOLDERS, controlText, validateQueueControl, type QueueControlKind } from '../utils/queueControlItems';
import { WsPaths } from '../utils/workspacePaths';
import { isWindowAlive } from '../utils/windowHeartbeat';
import { getLocalFolder, loadAllWindowStates } from '../services/windowState';
import { realPathOf } from '../utils/pathCompare';
import { applyAspectChoiceRequest } from './aspectChoiceCommands';
import { emitNotifications } from '../services/notificationLog';
import { setNightMode as setNightModeHere } from '../services/nightMode';
import { confirmProcessAction, inRun, USER_STEP_REFUSAL } from '../services/processActionService';
import { ProcessStateStore } from '../managers/processStateStore';
import { positionText, userActionConfirmation, type UserActionConfirmation } from '../utils/processActionPrompt';
import { normalizeRun } from '../utils/processRuns';
import { liveQuestSendAccess } from '../tools/chat-enhancement-tools';
import { sendItemToQuestImpl } from '../tools/send-to-quest-tools';
import { guidelinesRefusal } from '../tools/aspect-guideline-tools';
import { writeChatVariableImpl } from '../tools/chatvar-tools';
import { liveChatvarAccess } from '../tools/tool-executors';

/** The command that lifts the silence in every window (the banners' Lift silence). */
export const LIFT_SILENCE_COMMAND = 'tomAi.queue.liftSilence';

/** The other open windows of this machine with their runs, from their state files. */
export function otherControlWindows(ownWindowId: string, now = Date.now()): ControlWindow[] {
    const states = loadAllWindowStates();
    const open = new Set(openWindowsOnThisMachine(
        states.map((s) => ({ windowId: s.windowId, alive: isWindowAlive(s as unknown as { heartbeat?: string }, now) })),
        ownWindowId,
    ));
    return states
        .filter((s) => s.windowId !== ownWindowId && open.has(s.windowId))
        .map((s) => ({
            windowId: s.windowId,
            quest: s.activeQuest || 'default',
            runs: (s.runs ?? []).map((r) => ({ run: r.run, ...(r.busy ? { busy: true } : {}), ...(r.state ? { state: r.state } : {}), ...(r.pending ? { pending: r.pending } : {}) })),
        }));
}

/**
 * Where a request to window `windowId` goes (vscimpb214): to its quest when it is the only open window of that quest
 * here (or none, the window being reloaded) — whichever window of the quest is open takes it, so it outlives a reload
 * of the window (whose id changes); else to the window itself (no quest, or several windows of one quest).
 */
export function requestTargetOf(windowId: string, windows: readonly ControlWindow[], questOf?: string): RequestTarget {
    // `questOf`: the window's quest as the caller knows it (a window reloaded since is no longer among the open ones).
    const quest = windows.find((w) => w.windowId === windowId)?.quest ?? questOf;
    if (!quest || quest === 'default') { return windowId; }
    return windows.filter((w) => w.quest === quest).length <= 1 ? { quest } : windowId;
}

/** Send a control item's request to another window, its reply asked for (the item waits for it). */
function postControlRequest(ownWindowId: string, windowId: string, request: WindowRequest, reply = true): RequestHandle | undefined {
    return postWindowRequest(requestTargetOf(windowId, otherControlWindows(ownWindowId)), request, { reply, watch: !reply });
}

/** Record the silence (undefined: lifted) and tell every other open window; answers the requests sent (`reply`: answered). */
export function publishSilence(ownWindowId: string, silence: WorkspaceSilence | undefined, reply = true): RequestHandle[] {
    writeWorkspaceSilence(silence);
    const told: RequestHandle[] = [];
    for (const w of otherControlWindows(ownWindowId)) {
        const request = postControlRequest(ownWindowId, w.windowId, silence ? { type: 'silence', silence } : { type: 'unsilence' }, reply);
        if (request) { told.push(request); }
    }
    return told;
}

/** Set chat variable `name` of run `run` in this window ('' deletes it), as tomAi_writeChatVariable does. */
export async function setChatVariableHere(run: string, name: string, value: string): Promise<ControlActResult> {
    const answer = JSON.parse(await writeChatVariableImpl(liveChatvarAccess, { variables: { [name]: value }, run })) as {
        error?: string; rejected?: Array<{ key: string; reason: string }>;
    };
    if (answer.error) { return { ok: false, error: answer.error }; }
    const refused = answer.rejected?.[0];
    return refused ? { ok: false, error: `${refused.key}: ${refused.reason}` } : { ok: true };
}

/** What a Proceed request may add: the position the requester saw, and the user's confirmation of their own step. */
export interface ProceedRequestOptions {
    /** The run's position as the requester showed it: refused when the process moved on meanwhile. */
    expect?: string;
    /** The user confirmed a user's own step ("confirm it is done"); without it such a step is refused. */
    confirmed?: boolean;
}

/**
 * Proceed run `run`'s process in this window, as the PROCESS view's Proceed does. `expect`: refused when the run's
 * position is no longer the one the requester showed. A user's own step is moved only with `confirmed`; without it the
 * refusal carries the step's confirmation (`data.userStep`) so a phone can ask the desk's question and send again.
 */
export async function proceedHere(run: string, opts: ProceedRequestOptions = {}): Promise<ControlActResult & { data?: Record<string, unknown> }> {
    const now = runPositionOf(run);
    if (opts.expect !== undefined && now.position !== opts.expect) {
        return { ok: false, error: `the process moved on meanwhile: it is at ${now.position || 'no position'} now` };
    }
    if (now.userStep && !opts.confirmed) {
        return { ok: false, error: USER_STEP_REFUSAL, data: { userStep: now.userStep, position: now.position } };
    }
    const r = await confirmProcessAction('proceed', undefined, '', undefined, undefined, run, { confirmed: opts.confirmed === true });
    return r.ok ? { ok: true, detail: r.queued ? `${r.label} queued` : r.label } : { ok: false, error: r.error };
}

/** Run `run`'s position for people, and the confirmation of the user's own step it is at (none elsewhere). */
function runPositionOf(run: string): { position: string; userStep?: UserActionConfirmation } {
    const store = ProcessStateStore.instance;
    if (!store) { return { position: '' }; }
    return inRun(store, run, () => {
        const def = store.currentDefinition();
        if (!def) { return { position: '' }; }
        const step = userActionConfirmation(def, store.state);
        return { position: positionText(def, store.state), ...(step ? { userStep: step } : {}) };
    }) ?? { position: '' };
}

/** What the `resendItem` request needs of the queue manager. */
export interface ResendQueue {
    readonly items: ReadonlyArray<{ id: string; status: string; run?: string; processRun?: { run?: string } }>;
    resendLastPrompt(id: string): Promise<unknown>;
    resetItemToPending(id: string): boolean;
    retryWaitingNow(id: string): Promise<boolean>;
    retryRetryingNow(id: string): Promise<boolean>;
}

/**
 * The `resendItem` request: item `itemId` of run `run` — else the run's first failed item (for `retryNow` its first
 * item parked by a rate limit or a retry back-off) — resent (its last stage again), set back to pending, or retried
 * now. The manager's refusal ("Cannot resend now: …") is the reply's error.
 */
export async function resendItemWith(queue: ResendQueue, run: string, itemId: string | undefined, mode: ResendItemMode): Promise<ControlActResult> {
    const lane = normalizeRun(run);
    const wanted = mode === 'retryNow' ? ['waiting', 'retry'] : ['error'];
    const item = itemId
        ? queue.items.find((i) => i.id === itemId)
        : queue.items.find((i) => itemRunOf(i) === lane && wanted.includes(i.status));
    if (!item) { return { ok: false, error: itemId ? `the item ${itemId} is not in the queue` : (mode === 'retryNow' ? `run ${lane} has no item waiting for a retry` : `run ${lane} has no failed item`) }; }
    try {
        switch (mode) {
            case 'resend':
                await queue.resendLastPrompt(item.id);
                return { ok: true, detail: `the item ${item.id}: its last stage sent again` };
            case 'pending':
                return queue.resetItemToPending(item.id) ? { ok: true, detail: `the item ${item.id} is pending again` } : { ok: false, error: `the item ${item.id} could not be set back to pending` };
            default: {
                const done = item.status === 'retry' ? await queue.retryRetryingNow(item.id) : await queue.retryWaitingNow(item.id);
                return done ? { ok: true, detail: `the item ${item.id} is retried now` } : { ok: false, error: `the item ${item.id} is not waiting for a retry` };
            }
        }
    } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
}

/** The aspect guideline choice `choice` of `aspect` ('' back to the inherited one), checked against the aspects there are. */
function aspectChoiceRefusal(aspect: string, choice: string): string | undefined {
    return guidelinesRefusal({ [aspect]: choice || 'remove' }, liveQuestSendAccess.aspectSections);
}

/** The USER NOTIFICATIONS row of a checkpoint item (`queueHolding`, kind `checkpoint`), or its end (`checkpoint-passed`). */
export function checkpointDraft(info: { itemId: string; run: string; text: string; title?: string; open: boolean }): Parameters<typeof emitNotifications>[0][number] {
    return {
        type: 'queueHolding',
        run: info.run,
        user: info.open
            ? {
                kind: 'checkpoint',
                title: info.title ?? `Checkpoint in run ${info.run}: ${info.text.split('\n')[0].slice(0, 120)}`,
                details: [info.text, 'Press Continue (here, or on the item in the Prompt Queue) to let the run go on.'],
                queueItemId: info.itemId,
            }
            : { kind: 'checkpoint-passed', title: `Checkpoint passed in run ${info.run}`, details: [], queueItemId: info.itemId },
        who: { kind: 'extension', label: 'the queue' },
    };
}

/** The host the queue manager's control items use. */
export function liveQueueControlHost(ownWindowId: string): QueueControlHost {
    // A request to another window: the item waits for its reply (vscimpb214).
    const asked = (request: RequestHandle | undefined): ControlActResult => (request ? { ok: true, request } : { ok: false, error: 'the request could not be written' });
    const send = (windowId: string, request: WindowRequest): RequestHandle | undefined => postControlRequest(ownWindowId, windowId, request);
    return {
        ownWindowId: () => ownWindowId,
        windows: () => otherControlWindows(ownWindowId),
        requestRunControl: (windowId, action, run, opts) => send(windowId, { type: 'controlRun', action, run, hard: opts.hard, by: opts.by }),
        publishSilence: (silence) => publishSilence(ownWindowId, silence),
        replyOf: (request) => readRequestReply(request),
        requestPending: (request) => requestPending(request),
        withdrawRequest: (request) => { withdrawWindowRequest(request); },
        notify: (input) => notifyUserLive({
            message: input.message,
            ...(input.title ? { title: input.title } : {}),
            channel: input.channel,
            urgency: input.urgency,
        }),
        holdTimeout: async (itemId, waiting) => {
            const names = waiting.map((t) => t.run).join(', ');
            const choice = await vscode.window.showWarningMessage(
                `The control item ${itemId} has waited 30 minutes for ${waiting.length} run(s) to hold at a hold point (${names}). Stop their turns now (a half-done edit stays as it is), or wait on?`,
                'Stop them now', 'Wait on',
            );
            return choice === 'Stop them now' ? 'hard' : 'wait';
        },
        setChatVariable: async (windowId, run, name, value, by) => (windowId
            ? asked(send(windowId, { type: 'setChatVariable', run, name, value, by }))
            : setChatVariableHere(run, name, value)),
        setAspectChoice: async (windowId, aspect, choice) => {
            const refused = aspectChoiceRefusal(aspect, choice);
            if (refused) { return { ok: false, error: refused }; }
            if (windowId) { return asked(send(windowId, { type: 'setAspectChoice', section: aspect, ...(choice ? { option: choice } : {}) })); }
            applyAspectChoiceRequest(aspect, choice || undefined);
            return { ok: true };
        },
        setNightMode: async (windowId, on) => {
            if (windowId) { return asked(send(windowId, { type: 'setNightMode', on })); }
            await setNightModeHere(on);
            return { ok: true };
        },
        proceed: async (windowId, run, by) => (windowId ? asked(send(windowId, { type: 'proceedRun', run, by })) : proceedHere(run)),
        sendToQuest: async (quest, send) => {
            const answer = JSON.parse(await sendItemToQuestImpl(liveQuestSendAccess, { ...send, quest } as never)) as {
                ok?: boolean; error?: string; targetRunning?: boolean;
            };
            if (answer.ok === false || answer.error) { return { ok: false, error: answer.error ?? 'refused' }; }
            return { ok: true, detail: answer.targetRunning ? 'delivered to its open window' : 'delivered; queued when a window of it starts' };
        },
        checkpoint: (info) => {
            emitNotifications([checkpointDraft(info)]);
            if (info.open && info.channel) {
                void notifyUserLive({ message: info.text, title: info.title ?? `Checkpoint in run ${info.run}`, channel: info.channel as 'auto' | 'vscode' | 'telegram' | 'statusbar', urgency: 'info' });
            }
        },
    };
}

/** Lift the silence everywhere: the file removed, every other open window told, this window's queue put back. */
export function liftSilenceEverywhere(ownWindowId: string): { told: number; runs: number; staged: number } {
    // Watched rather than answered: a window that does not take it is reported (the sender's notice).
    const told = publishSilence(ownWindowId, undefined, false).length;
    const restored = PromptQueueManager.instance.liftSilence({ by: 'by hand' });
    return { told, ...restored };
}

/** What this window does when another window's control item reaches it (services/windowRequests.ts). */
export function queueControlRequestHandlers(): Pick<WindowRequestHandlers, 'controlRun' | 'silence' | 'unsilence' | 'setChatVariable' | 'proceedRun' | 'continueCheckpoint' | 'resendItem' | 'reloadRound' | 'reloadRoundCancel'> {
    return {
        // Another window's reload round (reloadready1): this window takes part, or its part ends.
        reloadRound: (round) => { PromptQueueManager.instance.startReloadRound(round); return true; },
        reloadRoundCancel: (roundId) => {
            const rr = PromptQueueManager.instance.reloadRound;
            if (rr && rr.round.id === roundId) { PromptQueueManager.instance.cancelReloadRound({ by: 'by the window that started it' }); }
            return true;
        },
        controlRun: (action: RunControlAction, run: string, opts) => PromptQueueManager.instance.applyRunControl(action, run, opts),
        silence: (silence) => PromptQueueManager.instance.applySilence(silence),
        unsilence: () => { PromptQueueManager.instance.liftSilence({ by: 'in another window' }); return true; },
        // Answered when done: the requesting item's answer says what happened here (vscimpb214).
        setChatVariable: (run, name, value) => setChatVariableHere(run, name, value).then(outcomeOf),
        // A control item's Proceed of a user step is refused (no confirmation); a phone sends `confirmed` after asking.
        proceedRun: (run, _by, opts) => proceedHere(run, opts ?? {}).then(outcomeOf),
        resendItem: (run, itemId, mode) => resendItemWith(PromptQueueManager.instance, run, itemId, mode).then(outcomeOf),
        continueCheckpoint: (itemId) => PromptQueueManager.instance.continueCheckpoint(itemId),
    };
}

/** A control action's result as a request's reply. */
function outcomeOf(result: ControlActResult & { data?: Record<string, unknown> }): RequestOutcome {
    const data = result.data ? { data: result.data } : {};
    return result.ok ? { ok: true, ...(result.detail ? { detail: result.detail } : {}), ...data } : { ok: false, error: result.error, ...data };
}

/** Install the control host on the queue and register Lift silence (activation). */
export function registerQueueControl(context: vscode.ExtensionContext, ownWindowId: string): void {
    void PromptQueueManager.whenReady().then((qm) => {
        qm.setControlHost(liveQueueControlHost(ownWindowId));
        // The waiting control items (vscimpb188) look again when what they wait on may have changed: a todo file
        // (wait-todo), another window's state file (wait-run, barrier). They look every few seconds anyway.
        let wakeTimer: ReturnType<typeof setTimeout> | undefined;
        const wake = (): void => {
            if (wakeTimer) { return; }
            wakeTimer = setTimeout(() => { wakeTimer = undefined; qm.wakeControlWaits(); }, 300);
        };
        const watchers: Array<[string | undefined, string]> = [
            [WsPaths.aiRoot ? realPathOf(WsPaths.aiRoot) : undefined, 'quests/**/*.todo.yaml'],
            [getLocalFolder(), '*.window-state.json'],
        ];
        for (const [folder, glob] of watchers) {
            if (!folder) { continue; }
            try {
                const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, glob));
                watcher.onDidChange(wake);
                watcher.onDidCreate(wake);
                watcher.onDidDelete(wake);
                context.subscriptions.push(watcher);
            } catch { /* no watcher: the waits look every few seconds */ }
        }
        // A silence that will not be lifted by its item (decision 3): an item of the silencing run fails while the
        // silence is on — the user is told it stays on and why, once per item; Lift silence ends it.
        const told = new Set<string>();
        context.subscriptions.push(qm.onDidChange(() => {
            const silence = qm.silence;
            if (!silence || silence.windowId !== ownWindowId) { return; }
            const items = qm.items;
            const at = items.findIndex((i) => i.id === silence.itemId);
            for (const item of items.slice(at < 0 ? 0 : at + 1)) {
                if (item.status !== 'error' || told.has(item.id) || itemRunOf(item) !== silence.run) { continue; }
                told.add(item.id);
                void notifyUserLive({
                    title: 'The workspace is still silenced',
                    message: `${silenceBanner(silence)}. Item ${item.id} of run ${silence.run} failed (${(item.error ?? 'error').split('\n')[0].slice(0, 160)}), so the item that lifts the silence will not run. Lift silence in the Prompt Queue or RUNS once the tree is in order.`,
                    channel: 'auto',
                    urgency: 'warning',
                });
            }
        }));
    });
    context.subscriptions.push(vscode.commands.registerCommand(LIFT_SILENCE_COMMAND, () => {
        const r = liftSilenceEverywhere(ownWindowId);
        void vscode.window.showInformationMessage(`The silence is lifted (${r.told + 1} window(s); here ${r.runs} run(s) resumed, ${r.staged} item(s) released).`);
    }));
}

// ---------------------------------------------------------------------------
// The queue editor's + Control item
// ---------------------------------------------------------------------------

/** The kinds the editor offers, in the menu's order (the process move is Proceed's own). */
export const CONTROL_MENU: ReadonlyArray<{ kind: Exclude<QueueControlKind, 'process-move'>; label: string; detail: string }> = [
    { kind: 'run-pause', label: '$(debug-pause) Pause a run', detail: 'Its auto-send off; an item it is running finishes. A run of this window, of another open window, or all runs.' },
    { kind: 'run-interrupt', label: '$(debug-disconnect) Interrupt a run', detail: 'Its running turn held at its next hold point (or cancelled now) and the run paused; the item waits until every target holds.' },
    { kind: 'run-start', label: '$(play) Start a run', detail: 'Its auto-send on.' },
    { kind: 'run-resume', label: '$(debug-continue) Resume a run', detail: 'Auto-send on again: a held turn goes on, an interrupted item is resent.' },
    { kind: 'silence', label: '$(mute) Silence the workspace', detail: 'Before a reconcile: every other run of every open window interrupted and paused; timers, on_done, incoming items and done notifications held.' },
    { kind: 'unsilence', label: '$(unmute) Lift the silence', detail: 'After the reconcile: puts back exactly what the silence switched off, in every window.' },
    { kind: 'notify', label: '$(bell) Notify me', detail: 'A message to you (VS Code, the status bar or Telegram), with the item before it in its text.' },
    { kind: 'wait-todo', label: '$(checklist) Wait for a todo', detail: 'The lane waits until a todo of any quest is completed or cancelled.' },
    { kind: 'wait-run', label: '$(watch) Wait for a run or an item', detail: 'The lane waits until another run (this or another window) is idle, or until an item of this window is sent.' },
    { kind: 'barrier', label: '$(git-merge) Barrier', detail: 'A named rendezvous: every lane holding a barrier of that name, in any window, waits until all have reached it.' },
    { kind: 'wait-time', label: '$(clock) Wait for a time', detail: 'The lane waits until a time (HH:MM, a date-time) or for some minutes — no model turn is held.' },
    { kind: 'notify-names', label: '$(megaphone) Notify', detail: 'Writes notification names to the machine\'s store at once; a Wait for them in any window goes on.' },
    { kind: 'wait-notifications', label: '$(bell-dot) Wait for notifications', detail: 'The lane waits until every named notification is in the store (a Notify of any window, before or after); optionally with a timeout.' },
    { kind: 'wait-user', label: '$(person) Checkpoint', detail: 'The lane stops until you press Continue (here, or in USER NOTIFICATIONS; optionally a message to you).' },
    { kind: 'set-variable', label: '$(symbol-variable) Set a chat variable', detail: 'A chat variable of a run, in this or another window (an empty value deletes it).' },
    { kind: 'set-aspect', label: '$(book) Set a guideline choice', detail: 'The window\'s choice of an aspect guideline, in this, another or every open window.' },
    { kind: 'night-mode', label: '$(color-mode) Night mode on or off', detail: 'In this, another or every open window.' },
    { kind: 'proceed', label: '$(run-all) Proceed a run', detail: 'A Proceed of a run\'s process, in this or another window.' },
    { kind: 'heartbeat', label: '$(heart) Heartbeat now', detail: 'The quest keeper\'s heartbeat now, also when nothing is new.' },
    { kind: 'send-to-quest', label: '$(send) Send to another quest', detail: 'A prompt delivered to another quest\'s window when the lane gets here, not now.' },
];

/** The windows an acting kind may reach, as the menu lists them: this one, every open one, another's. */
type WindowPick = vscode.QuickPickItem & { quest?: string };

/** This window, every open window (when `all`), each other open window. */
export function controlWindowPicks(ownQuest: string, others: readonly ControlWindow[], all: boolean): WindowPick[] {
    return [
        { label: '$(window) This window', description: ownQuest },
        ...(all ? [{ label: '$(globe) Every open window', description: 'this machine', quest: '*' }] : []),
        ...[...new Set(others.map((w) => w.quest))].map((q) => ({ label: `$(multiple-windows) ${q}`, description: 'window of', quest: q })),
    ];
}

/** `wait-time`'s answer: `HH:MM` or a date-time as `at`, `30m` / `30 min` as `minutes`. */
export function waitTimeInput(text: string): { at?: string; minutes?: number } {
    const t = text.trim();
    const m = /^(\d+(?:\.\d+)?)\s*(m|min|minutes?)$/i.exec(t);
    return m ? { minutes: Number(m[1]) } : { at: t };
}

/** A target of a run control as the menu lists it. */
type TargetPick = vscode.QuickPickItem & { quest?: string; run: string };

/** The runs a run control may act on: all runs (pause, interrupt), this window's runs, every other open window's. */
export function controlTargetPicks(kind: QueueControlKind, run: string, ownQuest: string, here: readonly string[], others: readonly ControlWindow[]): TargetPick[] {
    const all = kind === 'run-pause' || kind === 'run-interrupt';
    // Pausing or interrupting its own run would stop the item's lane: not offered.
    const ownOk = kind === 'run-start' || kind === 'run-resume';
    return [
        ...(all ? [{ label: '$(globe) All runs', description: 'every run of every open window of this machine but this run', run: ALL_RUNS }] : []),
        ...here.filter((r) => r !== run || ownOk).map((r) => ({ label: `$(window) ${r}`, description: `this window (${ownQuest})`, run: r })),
        ...others.flatMap((w) => w.runs.map((r) => ({ label: `$(multiple-windows) ${r.run}`, description: `window of ${w.quest}`, quest: w.quest, run: r.run }))),
    ];
}

/**
 * + Control item (the Prompt Queue editor's toolbar): the kind, then what it
 * needs — the target window and run (or all runs), soft or hard, a notify's
 * text and channel — and the item queued at the end of run `run`. Answers the
 * item id, or undefined when the user cancelled.
 */
export async function pickAndQueueControlItem(run: string, ownWindowId: string): Promise<string | undefined> {
    const kindPick = await vscode.window.showQuickPick(CONTROL_MENU.map((m) => ({ label: m.label, detail: m.detail, controlKind: m.kind })), {
        title: `+ Control item — queued at the end of run ${run}`,
        placeHolder: 'What it does when the queue reaches it',
    });
    if (!kindPick) { return undefined; }
    const kind = kindPick.controlKind;
    const raw: Record<string, unknown> = { kind };
    if (kind === 'run-pause' || kind === 'run-interrupt' || kind === 'run-start' || kind === 'run-resume') {
        const ownQuest = WsPaths.getWorkspaceQuestId() || 'default';
        const target = await vscode.window.showQuickPick(
            controlTargetPicks(kind, run, ownQuest, PromptQueueManager.instance.knownRuns(), otherControlWindows(ownWindowId)),
            { title: 'The run it acts on', placeHolder: 'A run of this window or of another open window' },
        );
        if (!target) { return undefined; }
        raw.run = target.run;
        if (target.quest && target.quest !== ownQuest) { raw.quest = target.quest; }
    }
    if (kind === 'run-interrupt' || kind === 'silence') {
        const how = await vscode.window.showQuickPick([
            { label: 'Hold at the next hold point', description: 'soft — no turn cut in the middle of an edit; the item waits until every target holds', hard: false },
            { label: 'Cancel the turns now', description: 'hard — for an emergency: a half-done edit stays as it is', hard: true },
        ], { title: 'How the running turns stop' });
        if (!how) { return undefined; }
        if (how.hard) { raw.hard = true; }
    }
    const further = await askFurtherKind(kind, run, ownWindowId, raw);
    if (!further) { return undefined; }
    if (kind === 'notify') {
        const text = await vscode.window.showInputBox({
            title: 'Notify me — the message',
            prompt: `Placeholders: ${NOTIFY_PLACEHOLDERS.map((p) => `\${${p}}`).join(', ')} (the item before it in its run)`,
            value: '${itemTitle}: ${itemOutcome}',
        });
        if (!text || !text.trim()) { return undefined; }
        raw.text = text;
        const channel = await vscode.window.showQuickPick([
            { label: 'auto', description: 'Telegram when set up for this quest, else VS Code' },
            { label: 'vscode', description: 'a VS Code notification' },
            { label: 'telegram', description: 'Telegram (an error when it is not set up)' },
            { label: 'statusbar', description: 'the status bar, for a few seconds' },
        ], { title: 'Where it goes' });
        if (!channel) { return undefined; }
        raw.channel = channel.label;
    }
    const checked = validateQueueControl(raw);
    if (!checked.ok) { void vscode.window.showErrorMessage(checked.error); return undefined; }
    const item = await PromptQueueManager.instance.enqueue({
        originalText: controlText(checked.control),
        control: checked.control,
        run,
        deferSend: true,
    });
    return item.id;
}

/** A text the user types, refused with the registry's own error while it does not fit (undefined: cancelled). */
async function askText(title: string, prompt: string, value = '', check?: (v: string) => string | undefined): Promise<string | undefined> {
    return vscode.window.showInputBox({ title, prompt, value, ...(check ? { validateInput: (v: string) => check(v) ?? null } : {}) });
}

/**
 * What the kinds of vscimpb188 need, asked into `raw`; false when cancelled.
 * The other kinds need nothing here.
 */
async function askFurtherKind(kind: QueueControlKind, run: string, ownWindowId: string, raw: Record<string, unknown>): Promise<boolean> {
    const ownQuest = WsPaths.getWorkspaceQuestId() || 'default';
    const others = (): ControlWindow[] => otherControlWindows(ownWindowId);
    const fits = (extra: Record<string, unknown>): string | undefined => {
        const r = validateQueueControl({ ...raw, ...extra });
        return r.ok ? undefined : r.error;
    };
    switch (kind) {
        case 'wait-todo': {
            const todo = await askText('Wait for a todo', 'The todo: <quest>/<id>, or <id> of this quest; the lane goes on once it is completed or cancelled', '', (v) => fits({ todo: v }));
            if (!todo) { return false; }
            raw.todo = todo.trim();
            return true;
        }
        case 'wait-run': {
            const mode = await vscode.window.showQuickPick([
                { label: '$(watch) A run to be idle', mode: 'run' as const },
                { label: '$(list-ordered) An item of this window to be sent', mode: 'item' as const },
            ], { title: 'Wait for' });
            if (!mode) { return false; }
            if (mode.mode === 'item') {
                const items = PromptQueueManager.instance.items.filter((i) => i.status !== 'sent' && !i.status.startsWith('chat'));
                const pick = await vscode.window.showQuickPick(items.map((i) => ({ label: (i.originalText ?? '').split('\n')[0].slice(0, 80) || i.id, description: `run ${itemRunOf(i)} · ${i.status}`, id: i.id })), { title: 'The item it waits for' });
                if (!pick) { return false; }
                raw.item = pick.id;
                return true;
            }
            const target = await vscode.window.showQuickPick(
                controlTargetPicks('run-start', run, ownQuest, PromptQueueManager.instance.knownRuns().filter((r) => r !== run), others()),
                { title: 'The run it waits for to be idle' },
            );
            if (!target) { return false; }
            raw.run = target.run;
            if (target.quest && target.quest !== ownQuest) { raw.quest = target.quest; }
            return true;
        }
        case 'barrier': {
            const name = await askText('Barrier', 'Its name: every lane holding a barrier of this name waits until all have reached it', '', (v) => fits({ name: v }));
            if (!name) { return false; }
            raw.name = name.trim();
            const count = await askText('Barrier — how many lanes', 'Leave empty: every lane holding it; or the number of lanes that must reach it (at least 2)', '', (v) => (v.trim() ? fits({ name: raw.name, count: Number(v) }) : undefined));
            if (count === undefined) { return false; }
            if (count.trim()) { raw.count = Number(count); }
            return true;
        }
        case 'wait-time': {
            const when = await askText('Wait for a time', 'HH:MM (the next such time), a date-time (2026-12-03T03:00), or minutes (30m)', '03:00', (v) => fits(waitTimeInput(v)));
            if (!when) { return false; }
            Object.assign(raw, waitTimeInput(when));
            return true;
        }
        case 'notify-names':
        case 'wait-notifications': {
            const namesOf = (v: string): string[] => v.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
            const title = kind === 'notify-names' ? 'Notify' : 'Wait for notifications';
            const names = await askText(title, 'The notification names, separated by commas or spaces (letters, digits, _ . -)', '', (v) => fits({ names: namesOf(v) }));
            if (!names) { return false; }
            raw.names = namesOf(names);
            if (kind === 'wait-notifications') {
                const timeout = await askText(title, 'A timeout in minutes (it then turns to error and needs attention); leave empty for none', '', (v) => (v.trim() ? fits({ names: raw.names, timeoutMinutes: Number(v) }) : undefined));
                if (timeout === undefined) { return false; }
                if (timeout.trim()) { raw.timeoutMinutes = Number(timeout); }
            }
            return true;
        }
        case 'wait-user': {
            const text = await askText('Checkpoint', 'What you are to do before you press Continue', 'Check the result, then press Continue.');
            if (text === undefined) { return false; }
            if (text.trim()) { raw.text = text.trim(); }
            const channel = await vscode.window.showQuickPick([
                { label: 'USER NOTIFICATIONS only', channel: '' },
                { label: 'auto', description: 'and Telegram when set up for this quest, else VS Code', channel: 'auto' },
                { label: 'telegram', description: 'and Telegram', channel: 'telegram' },
                { label: 'vscode', description: 'and a VS Code notification', channel: 'vscode' },
            ], { title: 'Tell you also by' });
            if (!channel) { return false; }
            if (channel.channel) { raw.channel = channel.channel; }
            return true;
        }
        case 'set-variable': {
            const target = await vscode.window.showQuickPick(
                controlTargetPicks('run-start', run, ownQuest, PromptQueueManager.instance.knownRuns(), others()),
                { title: 'The run whose chat variable it sets' },
            );
            if (!target) { return false; }
            raw.run = target.run;
            if (target.quest && target.quest !== ownQuest) { raw.quest = target.quest; }
            const name = await askText('Set a chat variable', 'The variable\'s name', '', (v) => fits({ name: v, value: '' }));
            if (!name) { return false; }
            const value = await askText(`Set ${name.trim()}`, 'Its value (empty: the variable is deleted)');
            if (value === undefined) { return false; }
            raw.name = name.trim();
            raw.value = value;
            return true;
        }
        case 'set-aspect':
        case 'night-mode': {
            const where = await vscode.window.showQuickPick(controlWindowPicks(ownQuest, others(), true), { title: 'In which window' });
            if (!where) { return false; }
            if (where.quest) { raw.quest = where.quest; }
            if (kind === 'night-mode') {
                const on = await vscode.window.showQuickPick([{ label: '$(color-mode) On', on: true }, { label: 'Off', on: false }], { title: 'Night mode' });
                if (!on) { return false; }
                raw.on = on.on;
                return true;
            }
            const aspect = await askText('Set a guideline choice', 'The aspect (a folder of _ai/aspect_guidelines/, e.g. language)', '', (v) => fits({ aspect: v, choice: '' }));
            if (!aspect) { return false; }
            const choice = await askText(`Set ${aspect.trim()}`, 'Its choice (empty: back to the inherited one)');
            if (choice === undefined) { return false; }
            raw.aspect = aspect.trim();
            raw.choice = choice.trim();
            return true;
        }
        case 'proceed': {
            const target = await vscode.window.showQuickPick(
                controlTargetPicks('run-start', run, ownQuest, PromptQueueManager.instance.knownRuns(), others()),
                { title: 'The run whose process moves on' },
            );
            if (!target) { return false; }
            raw.run = target.run;
            if (target.quest && target.quest !== ownQuest) { raw.quest = target.quest; }
            return true;
        }
        case 'send-to-quest': {
            const quests = [...new Set(others().map((w) => w.quest))].filter((q) => q !== ownQuest);
            const pick = await vscode.window.showQuickPick([
                ...quests.map((q) => ({ label: `$(multiple-windows) ${q}`, quest: q })),
                { label: '$(edit) Another quest…', quest: '' },
            ], { title: 'The quest it is delivered to' });
            if (!pick) { return false; }
            const quest = pick.quest || (await askText('Send to another quest', 'The quest id'))?.trim();
            if (!quest) { return false; }
            const text = await askText(`Send to ${quest}`, 'The prompt delivered when the lane gets here');
            if (!text || !text.trim()) { return false; }
            const targetRun = await askText(`Send to ${quest}`, 'The run there it is queued in (empty: default)');
            if (targetRun === undefined) { return false; }
            raw.quest = quest;
            raw.send = { text, ...(targetRun.trim() ? { run: targetRun.trim() } : {}) };
            return true;
        }
        default:
            return true;
    }
}
