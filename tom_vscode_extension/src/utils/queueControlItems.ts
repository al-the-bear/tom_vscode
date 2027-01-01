/**
 * Control items of the prompt queue (vscimpb187): queue entries of their own
 * kind that are never sent to a model. When its lane reaches one, its kind's
 * handler runs; the item becomes `sent` with a one-line result, or `error`
 * with the reason (resettable like any error item).
 *
 * The kinds:
 *
 *   - `process-move` — the process-move marker (src/utils/processMoveMarker.ts):
 *     moves the quest's process once every earlier item of its Proceed run is
 *     done. Its spec stays in `QueuedPrompt.processMove`; on disk it is
 *     `control: {kind: process-move, move}`, the older `process-move` key read
 *     too;
 *   - `run-start` / `run-pause` / `run-interrupt` / `run-resume` — a run's
 *     auto-send on / off, its running turn interrupted (soft: held at its next
 *     hold point, the item waits until every target is held; `hard`: cancelled
 *     now), on again with an interrupted item resent. Target: a run of this
 *     window, or of another open window of this machine (`quest`); `run: '*'`
 *     (pause and interrupt only) — every run of every open window of this
 *     machine except the item's own run;
 *   - `silence` — interrupt all, plus every automatic source of new work held
 *     (the timer engine, todo `on_done`, incoming cross-quest items, done
 *     notifications), shown as a banner in every window until lifted;
 *   - `unsilence` — lifts it, putting back exactly what the silence switched off;
 *   - `notify` — a message to the user (VS Code, the status bar or Telegram),
 *     with placeholders for the item before it;
 *   - `notify-names` (08_cex8) — Notify: writes its names to the machine's
 *     notification store (services/notificationStore.ts), `sent` at once;
 *   - the waiting kinds (vscimpb188) — the lane waits, holding no model turn:
 *     `wait-todo` (a todo of any quest completed or cancelled), `wait-run`
 *     (another run idle, or an item of this window sent), `barrier` (every
 *     lane holding a barrier item of that name, in any window, has reached
 *     it), `wait-time` (until a time, or for some minutes), `wait-user` (until
 *     you press Continue), `wait-notifications` (08_cex8: until every name
 *     is in the notification store; `timeoutMinutes` turns it to error),
 *     `phase-hold` (08_cex11: the manual way's hold before a phase of a release
 *     phase todo, until `phaseHoldVerdict` releases it; queued by the
 *     extension only);
 *   - the acting kinds (vscimpb188): `set-variable` (a chat variable of a run),
 *     `set-aspect` (a guideline choice of the window), `night-mode` (on / off),
 *     `proceed` (a Proceed of a run's process), `heartbeat` (the quest
 *     keeper's heartbeat now), `send-to-quest` (an item delivered to another quest's
 *     window now, as tomAi_sendItemToQuest delivers it). A `quest` names
 *     another open window of this machine (`*`: every open window, for
 *     set-aspect and night-mode).
 *
 * When each kind may run: the process move when every earlier item of its
 * Proceed run is done (markerVerdict); the others when every item before it in
 * its run is sent — an earlier one in error holds it (`error`), one not done
 * yet makes it wait.
 *
 * The rules are here, over a minimal item shape; the queue manager carries the
 * kinds out (src/managers/promptQueueManager.ts `_runControlItem`). vscode-free.
 */

import { markerVerdict, type MarkerQueueItem, type ProcessMoveSpec } from './processMoveMarker';
import { itemRun } from './queueLanes';
import { normalizeRun } from './processRuns';
import { notificationNamesRefusal } from './notificationNames';

/** The kinds of control item. */
export const QUEUE_CONTROL_KINDS = [
    'process-move', 'run-start', 'run-pause', 'run-interrupt', 'run-resume', 'silence', 'unsilence', 'notify',
    'wait-todo', 'wait-run', 'barrier', 'wait-time', 'wait-user', 'notify-names', 'wait-notifications',
    'set-variable', 'set-aspect', 'night-mode', 'proceed', 'heartbeat', 'send-to-quest', 'phase-hold',
] as const;
export type QueueControlKind = typeof QUEUE_CONTROL_KINDS[number];

/** The kinds that act on a run. */
export const RUN_CONTROL_KINDS: readonly QueueControlKind[] = ['run-start', 'run-pause', 'run-interrupt', 'run-resume'];

/** The kinds that wait (vscimpb188): their lane waits until what they name happens, holding no model turn. */
export const WAITING_CONTROL_KINDS: readonly QueueControlKind[] = ['wait-todo', 'wait-run', 'barrier', 'wait-time', 'wait-user', 'wait-notifications', 'phase-hold'];

/** The kinds only the extension queues (never a tool or the + Control item menu). */
export const INTERNAL_CONTROL_KINDS: readonly QueueControlKind[] = ['process-move', 'phase-hold'];

/** `run` naming every run of every open window of this machine (pause and interrupt only). */
export const ALL_RUNS = '*';

/** `quest` naming every open window of this machine (set-aspect and night-mode only). */
export const ALL_WINDOWS = '*';

/** The longest a `wait-time` item waits for (`minutes`, or how far ahead `at` may be): 7 days. */
export const WAIT_TIME_MAX_MINUTES = 7 * 24 * 60;

/** The channels of a notify item (as tomAi_notifyUser). */
export const NOTIFY_CHANNELS = ['auto', 'vscode', 'telegram', 'statusbar'] as const;
export type NotifyChannelName = typeof NOTIFY_CHANNELS[number];
export const NOTIFY_URGENCIES = ['info', 'warning', 'error'] as const;
export type NotifyUrgencyName = typeof NOTIFY_URGENCIES[number];

/** A control item's spec (`QueuedPrompt.control`; the process move keeps its spec in `processMove`). */
export interface QueueControl {
    kind: QueueControlKind;
    /** Run control: the quest of the target window; unset or this window's quest: this window. */
    quest?: string;
    /** Run control: the target run; {@link ALL_RUNS} for every run but the item's own. */
    run?: string;
    /** `run-interrupt` / `silence`: cancel the running turns now instead of holding them at their next hold point. */
    hard?: boolean;
    /** `notify`: the message (placeholders: {@link NOTIFY_PLACEHOLDERS}). */
    text?: string;
    /** `notify`: the bold subject line. */
    title?: string;
    /** `notify`: where it goes (default `auto`: Telegram when set up, else VS Code). */
    channel?: NotifyChannelName;
    /** `notify`: default `info`. */
    urgency?: NotifyUrgencyName;
    /** `process-move`: the move (kept in `QueuedPrompt.processMove` in memory). */
    move?: ProcessMoveSpec;
    /** `wait-todo`: the todo, `<quest>/<id>` (or `<id>`: this window's quest). */
    todo?: string;
    /** `wait-run`: an item of this window, waited for until it is sent. */
    item?: string;
    /** `barrier`: the rendezvous' name; `set-variable`: the chat variable. */
    name?: string;
    /** `barrier`: how many lanes must reach it (default: every lane holding one). */
    count?: number;
    /** `wait-time`: `HH:MM` (the next such time) or a date-time. */
    at?: string;
    /** `wait-time`: how many minutes, from when the lane reaches it. */
    minutes?: number;
    /** `set-variable`: the value ('' deletes the variable). */
    value?: string;
    /** `set-aspect`: the aspect (a folder of `_ai/aspect_guidelines/`). */
    aspect?: string;
    /** `set-aspect`: its choice for the window ('' back to the inherited one). */
    choice?: string;
    /** `night-mode`: on or off. */
    on?: boolean;
    /** `send-to-quest`: what tomAi_sendItemToQuest takes besides `quest` (`text`, `run`, `session`, `control`, …). */
    send?: Record<string, unknown>;
    /** `notify-names` / `wait-notifications`: the notification names. */
    names?: string[];
    /** `notify-names` / `wait-notifications`: the release (`<product>@<version>`) the names belong to. */
    release?: string;
    /** `notify-names`: data written with each name. */
    data?: unknown;
    /** `wait-notifications`: minutes after which the wait turns to error (needs attention); unset: no timeout. */
    timeoutMinutes?: number;
    /** `phase-hold`: the release todo, the release phase todo and the phase (0 the first) it stands before. */
    releaseTodo?: string;
    phaseTodo?: string;
    phase?: number;
}

/** The fields each kind takes besides `kind`. */
/* eslint-disable @typescript-eslint/naming-convention -- the kinds as written in the queue file */
const FIELDS: Record<QueueControlKind, ReadonlyArray<keyof QueueControl>> = {
    'process-move': ['move'],
    'run-start': ['quest', 'run'],
    'run-pause': ['quest', 'run'],
    'run-interrupt': ['quest', 'run', 'hard'],
    'run-resume': ['quest', 'run'],
    silence: ['hard'],
    unsilence: [],
    notify: ['text', 'title', 'channel', 'urgency'],
    'wait-todo': ['todo'],
    'wait-run': ['quest', 'run', 'item'],
    barrier: ['name', 'count'],
    'wait-time': ['at', 'minutes'],
    'wait-user': ['text', 'title', 'channel'],
    'set-variable': ['quest', 'run', 'name', 'value'],
    'set-aspect': ['quest', 'aspect', 'choice'],
    'night-mode': ['quest', 'on'],
    proceed: ['quest', 'run'],
    heartbeat: [],
    'send-to-quest': ['quest', 'send'],
    'notify-names': ['names', 'release', 'data'],
    'wait-notifications': ['names', 'release', 'timeoutMinutes'],
    'phase-hold': ['releaseTodo', 'phaseTodo', 'phase'],
};
/* eslint-enable @typescript-eslint/naming-convention */

/** The fields `kind` takes (what the tools say when one does not fit). */
export function controlFieldsOf(kind: QueueControlKind): ReadonlyArray<keyof QueueControl> {
    return FIELDS[kind];
}

export function isQueueControlKind(value: unknown): value is QueueControlKind {
    return typeof value === 'string' && (QUEUE_CONTROL_KINDS as readonly string[]).includes(value);
}

/**
 * A control item as a tool or the editor gives it, checked: an unknown kind,
 * a field the kind does not take, a run kind without its run, `run: '*'` on a
 * kind other than pause / interrupt or with a quest, a notify without text,
 * an unknown channel or urgency are refused. `process-move` is Proceed's own
 * and refused here.
 */
export function validateQueueControl(raw: unknown): { ok: true; control: QueueControl } | { ok: false; error: string } {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) { return { ok: false, error: '`control` is an object `{kind, …}`.' }; }
    const r = raw as Record<string, unknown>;
    if (!isQueueControlKind(r.kind)) {
        return { ok: false, error: `Unknown control kind "${String(r.kind)}"; one of ${QUEUE_CONTROL_KINDS.filter((k) => k !== 'process-move').join(', ')}.` };
    }
    const kind = r.kind;
    if (kind === 'process-move') { return { ok: false, error: 'A process-move item is queued by Proceed only (the PROCESS view).' }; }
    if (kind === 'phase-hold') { return { ok: false, error: 'A phase-hold item is queued by the manual way of a release phase todo only (tomAi_queueReleaseTodo).' }; }
    const allowed = new Set<string>(['kind', ...FIELDS[kind]]);
    const extra = Object.keys(r).filter((k) => !allowed.has(k) && r[k] !== undefined && r[k] !== '');
    if (extra.length) {
        return { ok: false, error: `${extra.map((k) => `\`${k}\``).join(', ')} make${extra.length === 1 ? 's' : ''} no sense for a \`${kind}\` item; it takes ${FIELDS[kind].length ? FIELDS[kind].map((k) => `\`${k}\``).join(', ') : 'nothing besides `kind`'}.` };
    }
    const str = (k: string): string | undefined => (typeof r[k] === 'string' && (r[k] as string).trim() ? (r[k] as string).trim() : undefined);
    const control: QueueControl = { kind };
    if (RUN_CONTROL_KINDS.includes(kind)) {
        const run = str('run');
        if (!run) { return { ok: false, error: `A \`${kind}\` item names its \`run\`${kind === 'run-pause' || kind === 'run-interrupt' ? ` (\`${ALL_RUNS}\`: every run of every open window but its own)` : ''}.` }; }
        const quest = str('quest');
        if (run === ALL_RUNS) {
            if (kind !== 'run-pause' && kind !== 'run-interrupt') { return { ok: false, error: `\`run: "${ALL_RUNS}"\` goes with \`run-pause\` and \`run-interrupt\` only.` }; }
            if (quest) { return { ok: false, error: `\`run: "${ALL_RUNS}"\` reaches every open window: it takes no \`quest\`.` }; }
        } else if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(run)) {
            return { ok: false, error: `"${run}" is no run name (letters, digits, \`_\` and \`-\`).` };
        }
        control.run = run === ALL_RUNS ? ALL_RUNS : normalizeRun(run);
        if (quest) {
            if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(quest)) { return { ok: false, error: `"${quest}" is no quest id.` }; }
            control.quest = quest;
        }
    }
    if (r.hard !== undefined) {
        if (typeof r.hard !== 'boolean') { return { ok: false, error: '`hard` is true or false.' }; }
        if (r.hard) { control.hard = true; }
    }
    if (kind === 'notify' || kind === 'wait-user') {
        const text = typeof r.text === 'string' ? r.text.trim() : '';
        if (!text && kind === 'notify') { return { ok: false, error: 'A `notify` item needs its `text`.' }; }
        if (text) { control.text = text; }
        const title = str('title');
        if (title) { control.title = title; }
        if (r.channel !== undefined && r.channel !== '') {
            if (!(NOTIFY_CHANNELS as readonly unknown[]).includes(r.channel)) { return { ok: false, error: `Unknown channel "${String(r.channel)}"; one of ${NOTIFY_CHANNELS.join(', ')}.` }; }
            control.channel = r.channel as NotifyChannelName;
        }
        if (r.urgency !== undefined && r.urgency !== '') {
            if (!(NOTIFY_URGENCIES as readonly unknown[]).includes(r.urgency)) { return { ok: false, error: `Unknown urgency "${String(r.urgency)}"; one of ${NOTIFY_URGENCIES.join(', ')}.` }; }
            control.urgency = r.urgency as NotifyUrgencyName;
        }
    }
    const further = validateFurtherKind(kind, r, control);
    return further ? { ok: false, error: further } : { ok: true, control };
}

const RUN_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const QUEST_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const PLAIN_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const TIME_OF_DAY = /^([01]?\d|2[0-3]):([0-5]\d)$/;

/**
 * The kinds of vscimpb188: their fields checked into `control`; answers why
 * the item is refused, or undefined.
 */
function validateFurtherKind(kind: QueueControlKind, r: Record<string, unknown>, control: QueueControl): string | undefined {
    const str = (k: string): string | undefined => (typeof r[k] === 'string' && (r[k] as string).trim() ? (r[k] as string).trim() : undefined);
    const takes = (k: keyof QueueControl): boolean => FIELDS[kind].includes(k);
    // `quest`: another open window of this machine; `*` every open window (set-aspect, night-mode).
    if (takes('quest') && !RUN_CONTROL_KINDS.includes(kind)) {
        const quest = str('quest');
        if (quest === ALL_WINDOWS) {
            if (kind !== 'set-aspect' && kind !== 'night-mode') { return `\`quest: "${ALL_WINDOWS}"\` goes with \`set-aspect\` and \`night-mode\` only.`; }
            control.quest = ALL_WINDOWS;
        } else if (quest) {
            if (!QUEST_ID.test(quest)) { return `"${quest}" is no quest id.`; }
            control.quest = quest;
        }
    }
    if (takes('run') && !RUN_CONTROL_KINDS.includes(kind)) {
        const run = str('run');
        if (run !== undefined) {
            if (!RUN_NAME.test(run)) { return `"${run}" is no run name (letters, digits, \`_\` and \`-\`).`; }
            control.run = normalizeRun(run);
        }
    }
    switch (kind) {
        case 'wait-todo': {
            const todo = str('todo');
            if (!todo) { return 'A `wait-todo` item names its `todo`: `<quest>/<id>`, or `<id>` of this quest.'; }
            const parts = todo.split('/');
            if (parts.length > 2 || parts.some((p) => !p.trim() || /\s/.test(p)) || (parts.length === 2 && !QUEST_ID.test(parts[0]))) {
                return `"${todo}" is no todo: \`<quest>/<id>\`, or \`<id>\` of this quest.`;
            }
            control.todo = todo;
            return undefined;
        }
        case 'wait-run': {
            const item = str('item');
            if (item) {
                if (control.quest) { return 'A `wait-run` item with `item` waits for an item of this window: it takes no `quest`.'; }
                control.item = item;
            }
            if (!control.run && !item) { return 'A `wait-run` item names the `run` it waits for to be idle, or the `item` it waits for to be sent.'; }
            return undefined;
        }
        case 'barrier': {
            const name = str('name');
            if (!name || !PLAIN_NAME.test(name)) { return 'A `barrier` item names the rendezvous: `name` (letters, digits, `_`, `.`, `-`).'; }
            control.name = name;
            if (r.count !== undefined && r.count !== '') {
                if (typeof r.count !== 'number' || !Number.isInteger(r.count) || r.count < 2) { return '`count` is a whole number of at least 2: how many lanes must reach the barrier.'; }
                control.count = r.count;
            }
            return undefined;
        }
        case 'wait-time': {
            const at = str('at');
            const hasMinutes = r.minutes !== undefined && r.minutes !== '';
            if (!!at === hasMinutes) { return 'A `wait-time` item takes either `at` (`HH:MM`, or a date-time) or `minutes`.'; }
            if (at) {
                if (!TIME_OF_DAY.test(at) && !Number.isFinite(Date.parse(at))) { return `"${at}" is no time: \`HH:MM\` (the next such time), or a date-time such as 2026-12-03T03:00.`; }
                control.at = at;
            } else {
                if (typeof r.minutes !== 'number' || !Number.isFinite(r.minutes) || r.minutes <= 0 || r.minutes > WAIT_TIME_MAX_MINUTES) {
                    return `\`minutes\` is a number above 0, at most ${WAIT_TIME_MAX_MINUTES} (7 days).`;
                }
                control.minutes = r.minutes;
            }
            return undefined;
        }
        case 'set-variable': {
            const name = str('name')?.replace(/^custom\./, '');
            if (!name || /\s/.test(name)) { return 'A `set-variable` item names the chat variable: `name` (no spaces; `custom.` may be left out).'; }
            if (typeof r.value !== 'string') { return 'A `set-variable` item gives the `value` as a string (\'\' deletes the variable).'; }
            control.name = name;
            control.value = r.value;
            return undefined;
        }
        case 'set-aspect': {
            const aspect = str('aspect');
            if (!aspect || !PLAIN_NAME.test(aspect)) { return 'A `set-aspect` item names the `aspect` (a folder of `_ai/aspect_guidelines/`).'; }
            if (typeof r.choice !== 'string') { return 'A `set-aspect` item gives the `choice` (\'\' goes back to the inherited one).'; }
            control.aspect = aspect;
            control.choice = r.choice.trim();
            return undefined;
        }
        case 'night-mode':
            if (typeof r.on !== 'boolean') { return 'A `night-mode` item says `on: true` or `on: false`.'; }
            control.on = r.on;
            return undefined;
        case 'proceed':
            if (!control.run) { return 'A `proceed` item names the `run` whose process it moves on.'; }
            return undefined;
        case 'send-to-quest': {
            if (!control.quest || control.quest === ALL_WINDOWS) { return 'A `send-to-quest` item names the `quest` it delivers to.'; }
            const send = r.send;
            if (typeof send !== 'object' || send === null || Array.isArray(send)) {
                return 'A `send-to-quest` item gives what to deliver as `send`: tomAi_sendItemToQuest\'s arguments without `quest` (`text`, `run`, `session`, …).';
            }
            const s = send as Record<string, unknown>;
            if (s.quest !== undefined) { return '`send` takes no `quest`: the item\'s own `quest` names it.'; }
            const hasText = typeof s.text === 'string' && s.text.trim() !== '';
            if (!hasText && s.control === undefined && s.todo === undefined && s.group === undefined) { return '`send` needs its `text` (or a `control`, `todo` or `group`).'; }
            control.send = { ...s };
            return undefined;
        }
        case 'notify-names':
        case 'wait-notifications': {
            const names = notificationNamesRefusal(r.names);
            if (names) { return `A \`${kind}\` item: ${names}`; }
            control.names = (r.names as string[]).map((n) => n.trim());
            const release = str('release');
            if (release) {
                if (!/^[a-z][a-z0-9_]*@\d+\.\d+\.\d+$/.test(release)) { return `"${release}" is no release: \`<product>@<major>.<minor>.<patch>\`.`; }
                control.release = release;
            }
            if (kind === 'notify-names' && r.data !== undefined) { control.data = r.data; }
            if (kind === 'wait-notifications' && r.timeoutMinutes !== undefined && r.timeoutMinutes !== '') {
                if (typeof r.timeoutMinutes !== 'number' || !Number.isFinite(r.timeoutMinutes) || r.timeoutMinutes <= 0) { return '`timeoutMinutes` is a number of minutes above 0.'; }
                control.timeoutMinutes = r.timeoutMinutes;
            }
            return undefined;
        }
        default:
            return undefined;
    }
}

// ---------------------------------------------------------------------------
// On disk
// ---------------------------------------------------------------------------

/** The process move as the queue file and the older `process-move` key hold it. */
export function parseProcessMoveSpec(raw: unknown): ProcessMoveSpec | undefined {
    if (typeof raw !== 'object' || raw === null) { return undefined; }
    const r = raw as Record<string, unknown>;
    if (typeof r.kind !== 'string' || typeof r.label !== 'string' || typeof r.to !== 'string') { return undefined; }
    const level = r.level === 'phase' || r.level === 'step' || r.level === 'substep' ? r.level : undefined;
    return { kind: r.kind as ProcessMoveSpec['kind'], ...(level ? { level } : {}), label: r.label, to: r.to };
}

/**
 * An item's control as stored: `control` (any kind; a process move with its
 * `move`), else the older `process-move` key. Answers the control and, for a
 * process move, its spec (which the item keeps in `processMove`).
 */
/** Control kinds an entry file of an earlier build may hold, read as today's (format version 13: the heartbeat replaced it). */
const LEGACY_CONTROL_KINDS: Readonly<Record<string, QueueControlKind>> = { 'quest-refresh': 'heartbeat' };

export function readStoredControl(control: unknown, legacyProcessMove: unknown): { control?: QueueControl; processMove?: ProcessMoveSpec } {
    const legacyKind = typeof control === 'object' && control !== null ? LEGACY_CONTROL_KINDS[String((control as { kind?: unknown }).kind)] : undefined;
    if (legacyKind) { control = { ...(control as Record<string, unknown>), kind: legacyKind }; }
    if (typeof control === 'object' && control !== null && isQueueControlKind((control as { kind?: unknown }).kind)) {
        const c = control as Record<string, unknown>;
        if (c.kind === 'process-move') {
            const move = parseProcessMoveSpec(c.move);
            return move ? { processMove: move } : {};
        }
        if (c.kind === 'phase-hold') {
            const hold = parsePhaseHold(c);
            return hold ? { control: hold } : {};
        }
        const checked = validateQueueControl(c);
        return checked.ok ? { control: checked.control } : {};
    }
    const legacy = parseProcessMoveSpec(legacyProcessMove);
    return legacy ? { processMove: legacy } : {};
}

/** A phase-hold control as the manual way builds it and the queue file holds it; undefined when it is none. */
export function parsePhaseHold(raw: Record<string, unknown>): QueueControl | undefined {
    const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    const releaseTodo = text(raw.releaseTodo);
    const phaseTodo = text(raw.phaseTodo);
    const phase = typeof raw.phase === 'number' && Number.isInteger(raw.phase) && raw.phase >= 0 ? raw.phase : undefined;
    return releaseTodo && phaseTodo && phase !== undefined ? { kind: 'phase-hold', releaseTodo, phaseTodo, phase } : undefined;
}

/** What the queue file holds for an item's control (`control: {kind, …}`), or undefined. */
export function storedControl(item: { control?: QueueControl; processMove?: ProcessMoveSpec }): Record<string, unknown> | undefined {
    if (item.processMove) { return { kind: 'process-move', move: { ...item.processMove } }; }
    if (!item.control) { return undefined; }
    const { move: _move, ...rest } = item.control;
    return { ...rest };
}

// ---------------------------------------------------------------------------
// Labels and text
// ---------------------------------------------------------------------------

/** The item's control, the process move included; undefined for an ordinary item. */
export function controlOf(item: { control?: QueueControl; processMove?: ProcessMoveSpec }): QueueControl | undefined {
    if (item.processMove) { return { kind: 'process-move', move: item.processMove }; }
    return item.control;
}

/** Whether the item is a control item (never sent to a model). */
export function isControlItem(item: { control?: unknown; processMove?: unknown }): boolean {
    return !!item.control || !!item.processMove;
}

function target(control: QueueControl): string {
    if (control.run === ALL_RUNS) { return 'ALL RUNS'; }
    return `${control.run ?? ''}${control.quest ? ` (${control.quest})` : ''}`;
}

/** The kind label the queue editor draws: `CONTROL · PAUSE RUN r2`, `CONTROL · SILENCE`, … */
export function controlLabel(control: QueueControl): string {
    const what = ((): string => {
        switch (control.kind) {
            case 'process-move': return 'PROCESS MOVE';
            case 'run-start': return `START RUN ${target(control)}`;
            case 'run-pause': return `PAUSE ${control.run === ALL_RUNS ? 'ALL RUNS' : `RUN ${target(control)}`}`;
            case 'run-interrupt': return `INTERRUPT ${control.run === ALL_RUNS ? 'ALL RUNS' : `RUN ${target(control)}`}${control.hard ? ' (HARD)' : ''}`;
            case 'run-resume': return `RESUME RUN ${target(control)}`;
            case 'silence': return `SILENCE${control.hard ? ' (HARD)' : ''}`;
            case 'unsilence': return 'LIFT SILENCE';
            case 'notify': return `NOTIFY${control.channel && control.channel !== 'auto' ? ` (${control.channel})` : ''}`;
            case 'wait-todo': return `WAIT FOR TODO ${control.todo ?? ''}`;
            case 'wait-run': return control.item ? `WAIT FOR ITEM ${control.item}` : `WAIT FOR RUN ${target(control)}`;
            case 'barrier': return `BARRIER ${control.name ?? ''}${control.count ? ` (${control.count})` : ''}`;
            case 'wait-time': return control.at ? `WAIT UNTIL ${control.at}` : `WAIT ${control.minutes ?? 0} MIN`;
            case 'wait-user': return `CHECKPOINT${control.channel && control.channel !== 'auto' ? ` (${control.channel})` : ''}`;
            case 'set-variable': return `SET ${control.name ?? ''}${control.run ? ` IN RUN ${target(control)}` : control.quest ? ` (${control.quest})` : ''}`;
            case 'set-aspect': return `SET ASPECT ${control.aspect ?? ''} = ${control.choice || '(inherited)'}${windowsOf(control)}`;
            case 'night-mode': return `NIGHT MODE ${control.on ? 'ON' : 'OFF'}${windowsOf(control)}`;
            case 'proceed': return `PROCEED RUN ${target(control)}`;
            case 'heartbeat': return 'HEARTBEAT';
            case 'send-to-quest': return `SEND TO ${control.quest ?? ''}`;
            case 'notify-names': return `NOTIFY ${(control.names ?? []).join(', ')}`;
            case 'wait-notifications': return `WAIT FOR ${(control.names ?? []).join(', ')}${control.timeoutMinutes ? ` (${control.timeoutMinutes} MIN)` : ''}`;
            case 'phase-hold': return `PHASE HOLD ${control.phaseTodo ?? ''} #${(control.phase ?? 0) + 1}`;
        }
    })();
    return `CONTROL · ${what}`.trim();
}

/** ` (ALL WINDOWS)`, ` (<quest>)` or '' for a kind that may reach other windows. */
function windowsOf(control: QueueControl): string {
    return control.quest === ALL_WINDOWS ? ' (ALL WINDOWS)' : control.quest ? ` (${control.quest})` : '';
}

/** The item's queue text (what the editor and the logs show as its prompt). */
export function controlText(control: QueueControl): string {
    const run = control.run === ALL_RUNS ? 'every run of every open window but this one' : `run ${target(control)}`;
    switch (control.kind) {
        case 'process-move': return `⏭ move the process to ${control.move?.to ?? '?'}`;
        case 'run-start': return `▶ start ${run}`;
        case 'run-pause': return `⏸ pause ${run}`;
        case 'run-interrupt': return `⛔ interrupt ${run}${control.hard ? ' (hard: cancelled now)' : ' (held at the next hold point)'}`;
        case 'run-resume': return `⏯ resume ${run}`;
        case 'silence': return `🔕 silence the workspace${control.hard ? ' (hard)' : ''}: every other run interrupted, timers, on_done, incoming items and done notifications held`;
        case 'unsilence': return '🔔 lift the silence';
        case 'notify': return `✉ notify: ${control.text ?? ''}`;
        case 'wait-todo': return `⏳ wait until todo ${control.todo ?? ''} is completed or cancelled`;
        case 'wait-run': return control.item ? `⏳ wait until item ${control.item} is sent` : `⏳ wait until ${run} is idle`;
        case 'barrier': return `⏳ barrier ${control.name ?? ''}: wait until every lane holding it has reached it${control.count ? ` (${control.count} lanes)` : ''}`;
        case 'wait-time': return control.at ? `⏳ wait until ${control.at}` : `⏳ wait ${control.minutes ?? 0} minute(s)`;
        case 'wait-user': return `✋ checkpoint: ${control.text ?? 'wait until you press Continue'}`;
        case 'set-variable': return `✎ set chat variable ${control.name ?? ''} = "${control.value ?? ''}"${control.run ? ` in run ${target(control)}` : control.quest ? ` in the window of ${control.quest}` : ''}`;
        case 'set-aspect': return `✎ set guideline choice ${control.aspect ?? ''} = ${control.choice || '(inherited)'}${control.quest === ALL_WINDOWS ? ' in every open window' : control.quest ? ` in the window of ${control.quest}` : ''}`;
        case 'night-mode': return `🌙 night mode ${control.on ? 'on' : 'off'}${control.quest === ALL_WINDOWS ? ' in every open window' : control.quest ? ` in the window of ${control.quest}` : ''}`;
        case 'proceed': return `▶ proceed: the process of ${run} moves on`;
        case 'heartbeat': return '♥ the quest keeper\'s heartbeat now';
        case 'send-to-quest': return `➜ send to ${control.quest ?? ''}: ${String(control.send?.text ?? (control.send?.todo ? `todo ${String(control.send.todo)}` : control.send?.group ? `group ${String(control.send.group)}` : 'a control item')).split('\n')[0]}`;
        case 'notify-names': return `🔔 notify ${(control.names ?? []).join(', ')}`;
        case 'phase-hold': return `⏸ phase hold before phase ${(control.phase ?? 0) + 1} of ${control.phaseTodo ?? '?'}`;
        case 'wait-notifications': return `⏸ wait for ${(control.names ?? []).join(', ')} (0 of ${(control.names ?? []).length})${control.timeoutMinutes ? `, at most ${control.timeoutMinutes} minute(s)` : ''}`;
    }
}

// ---------------------------------------------------------------------------
// When it may run
// ---------------------------------------------------------------------------

/** What the rules need of a queue item. */
export interface ControlQueueItem extends MarkerQueueItem {
    run?: string;
    control?: QueueControl;
}

/** What a control item does when its lane reaches it. */
export type ControlVerdict = { verdict: 'run' } | { verdict: 'wait'; on: string } | { verdict: 'held'; on: string };

/**
 * Whether control item `item` may run now: a process move by the marker's
 * rule (every earlier item of its Proceed run done); any other kind when every
 * item before it in its run is sent — one in error holds it, one not done yet
 * makes it wait. Chat sends are outside the runs and do not count.
 */
export function controlVerdict(items: readonly ControlQueueItem[], item: ControlQueueItem): ControlVerdict {
    if (item.processMove) {
        const v = markerVerdict(items, item);
        return v === 'move' ? { verdict: 'run' } : v === 'held' ? { verdict: 'held', on: 'an item of its step failed' } : { verdict: 'wait', on: 'the items of its step' };
    }
    const at = items.indexOf(item);
    const run = itemRun(item);
    const before = items.slice(0, at < 0 ? items.length : at).filter((i) => !i.status.startsWith('chat') && itemRun(i) === run);
    const failed = before.find((i) => i.status === 'error');
    if (failed) { return { verdict: 'held', on: `item ${failed.id} before it in run ${run} failed` }; }
    const open = before.find((i) => i.status !== 'sent');
    if (open) { return { verdict: 'wait', on: `item ${open.id} before it in run ${run} is ${open.status}` }; }
    return { verdict: 'run' };
}

// ---------------------------------------------------------------------------
// Notify
// ---------------------------------------------------------------------------

/** The placeholders of a notify item's text and title. */
export const NOTIFY_PLACEHOLDERS = ['quest', 'run', 'itemTitle', 'itemOutcome', 'todoId', 'todoTitle', 'todoStatus'] as const;

/** What a notify item's placeholders read: its quest and run, and the item before it in its run. */
export interface NotifyContext {
    quest: string;
    run: string;
    /** The first line of the item before it in its run; '' when none. */
    itemTitle: string;
    /** `done`, or `error: <message>`, of the item before it; '' when none. */
    itemOutcome: string;
    /** The todo the item before it ran (its last one), when it ran one. */
    todoId?: string;
    todoTitle?: string;
    todoStatus?: string;
}

/** `text` with `${name}` replaced from `ctx` (an unknown name is left as it is; a todo field without a todo reads ''). */
export function renderNotifyText(text: string, ctx: NotifyContext): string {
    return text.replace(/\$\{([A-Za-z]+)\}/g, (whole, name: string) => {
        if (!(NOTIFY_PLACEHOLDERS as readonly string[]).includes(name)) { return whole; }
        return String((ctx as unknown as Record<string, string | undefined>)[name] ?? '');
    });
}

/** The item before `item` in its run (chat sends left out), if any. */
export function itemBefore<T extends ControlQueueItem>(items: readonly T[], item: T): T | undefined {
    const at = items.indexOf(item);
    const run = itemRun(item);
    for (let i = (at < 0 ? items.length : at) - 1; i >= 0; i--) {
        const other = items[i];
        if (!other.status.startsWith('chat') && itemRun(other) === run) { return other; }
    }
    return undefined;
}

// ---------------------------------------------------------------------------
// Interrupt: waiting until the targets are held
// ---------------------------------------------------------------------------

/** A target run as the wait reads it: its window, its name, whether a turn of it is still in flight. */
export interface HoldTarget {
    window: string;
    run: string;
    /** A turn is out and not at a hold point (RunActivity.busy). */
    busy: boolean;
}

/** The targets still running a turn (what the item shows as `waiting for N runs to hold`). */
export function notYetHeld(targets: readonly HoldTarget[]): HoldTarget[] {
    return targets.filter((t) => t.busy);
}

/** How long an interrupt waits for its targets to hold before it asks the user (a hard stop, or wait on). */
export const HOLD_WAIT_ASK_MS = 30 * 60_000;

// ---------------------------------------------------------------------------
// The waiting kinds (vscimpb188)
// ---------------------------------------------------------------------------

/** Whether `kind` waits (its lane waits until what it names happens). */
export function isWaitingControlKind(kind: QueueControlKind): boolean {
    return WAITING_CONTROL_KINDS.includes(kind);
}

/**
 * When a `wait-time` item stops waiting, from `now` (when its lane reached
 * it): `minutes` from then; `at` `HH:MM` the next such local time (today,
 * else tomorrow); `at` a date-time itself.
 */
export function waitTimeUntil(control: QueueControl, now: number): number {
    if (control.minutes !== undefined) { return now + control.minutes * 60_000; }
    const at = control.at ?? '';
    const tod = TIME_OF_DAY.exec(at);
    if (tod) {
        const d = new Date(now);
        d.setHours(Number(tod[1]), Number(tod[2]), 0, 0);
        if (d.getTime() <= now) { d.setDate(d.getDate() + 1); }
        return d.getTime();
    }
    return Date.parse(at);
}

/** `HH:MM`, with the date in front when it is not today. */
function clockText(at: number, now: number): string {
    const d = new Date(at);
    const pad = (n: number): string => String(n).padStart(2, '0');
    const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    return new Date(now).toDateString() === d.toDateString() ? hm : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hm}`;
}

/** How long, in words: `45 s`, `12 min`, `2 h 5 min`, `1 d 3 h`. */
export function waitDurationText(ms: number): string {
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) { return `${s} s`; }
    const min = Math.round(s / 60);
    if (min < 60) { return `${min} min`; }
    const h = Math.floor(min / 60);
    if (h < 24) { return `${h} h${min % 60 ? ` ${min % 60} min` : ''}`; }
    return `${Math.floor(h / 24)} d${h % 24 ? ` ${h % 24} h` : ''}`;
}

/** What a waiting `wait-time` item shows: `WAITING UNTIL 03:00 (in 2 h 5 min)`. */
export function waitTimeText(until: number, now: number): string {
    return `WAITING UNTIL ${clockText(until, now)} (in ${waitDurationText(until - now)})`;
}

/** A `wait-todo` item's todo: `<quest>/<id>`, or `<id>` of `ownQuest`. */
export function todoRef(todo: string, ownQuest: string): { quest: string; id: string } {
    const at = todo.indexOf('/');
    return at < 0 ? { quest: ownQuest, id: todo } : { quest: todo.slice(0, at), id: todo.slice(at + 1) };
}

/** The statuses that end a `wait-todo`. */
export const TODO_FINISHED_STATUSES: readonly string[] = ['completed', 'cancelled'];

/**
 * A lane holding a barrier item, as every window publishes it
 * (services/queueBarriers.ts): reached once the item is its lane's next
 * work (every earlier item of its run sent), released once it went on.
 */
export interface BarrierParticipant {
    windowId: string;
    quest: string;
    run: string;
    itemId: string;
    reached: boolean;
    /** ISO time it reached the barrier. */
    reachedAt?: string;
    /** ISO time it went on past the barrier. */
    releasedAt?: string;
}

/** What a barrier item reads: whether it goes on, how many lanes reached it, how many it waits for in all. */
export interface BarrierVerdict {
    release: boolean;
    reached: number;
    total: number;
}

/**
 * Whether participant `me` goes on past its barrier: every lane holding a
 * barrier item of that name in an open window (`alive`) has reached it —
 * a lane that went on already counts when it went on after `me` reached it
 * (the same rendezvous; an older one is left out) — and, with `count`, at
 * least that many lanes reached it.
 */
export function barrierVerdict(participants: readonly BarrierParticipant[], me: BarrierParticipant, count: number | undefined, alive: ReadonlySet<string>): BarrierVerdict {
    const since = me.reachedAt ? Date.parse(me.reachedAt) : Date.now();
    let reached = 1;
    let waiting = 0;
    for (const p of participants) {
        if (p.itemId === me.itemId && p.windowId === me.windowId) { continue; }
        if (p.releasedAt) {
            if (Date.parse(p.releasedAt) >= since) { reached++; }
            continue;
        }
        if (!alive.has(p.windowId)) { continue; }
        if (p.reached) { reached++; } else { waiting++; }
    }
    const total = Math.max(count ?? 0, reached + waiting);
    return { release: waiting === 0 && reached >= (count ?? 1), reached, total };
}

/** What a waiting barrier item shows: `BARRIER phase2 2/3`. */
export function barrierText(name: string, v: BarrierVerdict): string {
    return `BARRIER ${name} ${v.reached}/${v.total}`;
}

// ---- A control item's requests to other windows, over a reload (ctrlstuck1) ----

/** A reply a control item read, kept on its request (persisted) so a reload of its window keeps it. */
export interface ControlRequestReply {
    ok: boolean;
    window: string;
    quest?: string;
    at: string;
}

/** How one of a control item's requests ended, kept for its body after the item is done (`control-report`). */
export interface ControlReportEntry {
    to: string;
    state: 'confirmed' | 'refused' | 'unknown' | 'withdrawn';
    window?: string;
    at?: string;
}

/** A request's row in the control item's body: ended (the report's states), or still open (not taken, taken). */
export interface ControlProgressRow {
    to: string;
    label: string;
    state: ControlReportEntry['state'] | 'untaken' | 'waiting';
    window?: string;
    at?: string;
}

/** Who a request went to, as the item says it: `the window of <quest>` or `window <id>`. */
export function controlRequestLabel(to: string): string {
    return to.startsWith('quest ') ? `the window of ${to.slice('quest '.length)}` : `window ${to}`;
}

/** `a, b, c` — at most `max` named, then `+N more` (the wait text stays short; the body lists every window). */
export function namesWithMore(labels: readonly string[], max = 3): string {
    const unique = [...new Set(labels)];
    return unique.length <= max ? unique.join(', ') : `${unique.slice(0, max).join(', ')} +${unique.length - max} more`;
}

/**
 * The windows' answers after an item's result: ` (its window confirmed)`, ` (3 windows confirmed)`, with those whose
 * answer is not known ` (9 windows confirmed, 2 unknown (reload))`; nothing when nothing was asked.
 */
export function confirmationText(confirmedWindows: number, unknown: number, reload: boolean): string {
    if (!confirmedWindows && !unknown) { return ''; }
    const confirmed = confirmedWindows === 1 && !unknown ? 'its window confirmed' : `${confirmedWindows} window${confirmedWindows === 1 ? '' : 's'} confirmed`;
    const unknownText = `${unknown} unknown${reload ? ' (reload)' : ''}`;
    if (!confirmedWindows) { return ` (${unknownText})`; }
    return unknown ? ` (${confirmed}, ${unknownText})` : ` (${confirmed})`;
}

/**
 * The rows of a control item's body: each request it asked, in order — what the report recorded for those that
 * ended, and for those still open `confirmed` (its reply read), `untaken` (the request still waits for its window)
 * or `waiting` (taken, its answer not in yet).
 */
export function controlProgressRows(
    requests: ReadonlyArray<{ id: string; to: string; reply?: ControlRequestReply }>,
    report: readonly ControlReportEntry[] | undefined,
    pending: (request: { id: string; to: string }) => boolean,
): ControlProgressRow[] {
    const ended = (report ?? []).map((e): ControlProgressRow => ({ to: e.to, label: controlRequestLabel(e.to), state: e.state, ...(e.window ? { window: e.window } : {}), ...(e.at ? { at: e.at } : {}) }));
    const open = requests.map((r): ControlProgressRow => {
        if (r.reply) { return { to: r.to, label: controlRequestLabel(r.to), state: r.reply.ok ? 'confirmed' : 'refused', window: r.reply.window, at: r.reply.at }; }
        return { to: r.to, label: controlRequestLabel(r.to), state: pending(r) ? 'untaken' : 'waiting' };
    });
    return [...ended, ...open];
}
