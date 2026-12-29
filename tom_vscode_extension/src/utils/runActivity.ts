/**
 * What each process run of a window is doing (vscimpb123): the per-run
 * entries a window writes into its state file with every heartbeat, which the
 * @TOM › RUNS view and tomAi_getQuestWindowStatus read.
 *
 * A run's state, from its queue items, the window's open user interactions
 * (services/userInteractions) and its auto-send — the most specific wins:
 *
 *   waiting for user  > interrupted > waiting for event > waiting on task > running > paused > idle
 *
 * - `waiting for user`: an ask, approval, plan proposal, picker or MD Browser
 *   ask of the run is open (named by its title), or an item of the run is held
 *   on its todo's open decisions (`decision-needed`);
 * - `interrupted`: an item of the run is held for continuation (`interrupted`,
 *   it resends when the run is resumed) or soft-interrupted (its turn stops at
 *   the next hold point, or is held there): the run does not go on by itself;
 * - `waiting for event`: the run's turn waits in tomAi_waitFor (reason, until),
 *   or a control item of the run waits (vscimpb188: a todo, a run, a barrier,
 *   a time, the user — its `controlWait`, holding no model turn);
 * - `waiting on task`: the run's turn waits for its own background tasks or
 *   command streams (named);
 * - `running`: an item of the run is sending, or pending items are about to
 *   be sent (auto-send on);
 * - `paused`: the run's auto-send is off (with its pending count) — also while
 *   its item is still `sending` between two iterations of a walk or a repeat
 *   (no answer in flight: it goes on only once the run is resumed);
 * - `idle`: nothing pending.
 *
 * `busy`: a turn of the run is out and not at a hold point (an answer in
 * flight, not held by a soft interrupt, not waiting in tomAi_waitFor or for its
 * background work) — what a control item's interrupt waits for to end
 * (src/utils/queueControlItems.ts). A run a control item paused or interrupted
 * says so in its detail (`paused by <quest>/<run>`); in a silenced window a
 * paused run says `silenced` (services/workspaceSilence.ts).
 *
 * What a run is doing in detail, for the remote control's run detail and its
 * run list (the idea remote_control): `activity` — the item sending now (its
 * title, since when, its todo) and the last activity line of its turn (the
 * queue manager keeps it from the live trail: the last tool call or line of
 * text, shortened) — and `failed`, the run's last failed item (its id, title
 * and error). Readers that do not know a field ignore it.
 *
 * vscode-free and pure.
 */

import { walkStageLabel, type WalkStageRun } from './groupWalkStages';
import { itemRun } from './queueLanes';
import { normalizeRun, parseReleaseRunName } from './processRuns';

export type RunActivityState = 'waiting for user' | 'interrupted' | 'waiting for event' | 'waiting on task' | 'running' | 'paused' | 'idle';

/** The states, the most specific first: when several apply, the first wins. */
export const RUN_STATE_PRECEDENCE: readonly RunActivityState[] = ['waiting for user', 'interrupted', 'waiting for event', 'waiting on task', 'running', 'paused', 'idle'];

/** A queue item, as far as the run state reads it. */
export interface RunActivityItem {
    id: string;
    status: string;
    run?: string;
    processRun?: { run?: string };
    /** A process-move marker: never sent, not counted as pending work. */
    processMove?: unknown;
    /** A control item (src/utils/queueControlItems.ts): never sent, not counted as pending work. */
    control?: unknown;
    /** A control item waiting: what for (`WAITING FOR TODO q/x`, `BARRIER phase2 2/3`, …). */
    controlWait?: string;
    originalText?: string;
    /** A `todo-blocked` item: the todo it is held at and what that waits for. */
    blockedOn?: string;
    /** Its turn waits in tomAi_waitFor. */
    waitingFor?: { reason: string; until: string };
    /** Its turn waits for its own background work. */
    backgroundWait?: { items?: ReadonlyArray<{ description?: string; command?: string; id?: string }> };
    /** A soft interrupt of its turn: requested (waits for a hold point) or held (`heldAt`). */
    softInterrupt?: { requestedAt?: number; heldAt?: number };
    /** A prompt of a `sending` item is genuinely in flight; unset between two iterations. */
    awaitingAnswer?: boolean;
    /** A walk item's stages (walkstages1) and the one in flight, named in its run's detail. */
    walkStageRuns?: ReadonlyArray<Pick<WalkStageRun, 'kind' | 'todo'>>;
    walkStageActive?: number;
    /** A process item (04_cex4): the process and the todo it runs on. */
    process?: { id: string; todo: string };
    /** Why a process item is held. */
    processHold?: { kind: string; text: string };
    /** Its leases (heldlease1): what it waits for and who holds it, what it gave back while held. */
    leaseWork?: { wait?: { text: string; holders?: readonly RunLeaseHolder[] }; givenBack?: { resources: readonly string[]; reason: string }; currentTodo?: string };
    /** When it was sent (ISO). */
    sentAt?: string;
    /** The todo a walk's iteration runs. */
    repeatTodoId?: string;
    /** The todos it is about (an id, ids, `<prefix>*`). */
    todoIdPattern?: string;
    /** Why it failed (status `error`). */
    error?: string;
    /** The last activity of its running turn (the queue manager, from the live trail): a short line and when. */
    lastActivity?: { line: string; at: string };
}

/** Who holds a lease a run waits for: the holder's machine, window, quest, run and item. */
export interface RunLeaseHolder {
    resource: string;
    machine: string;
    window: string;
    quest: string;
    run: string;
    item?: string;
}

/** The process holds the user resolves (a decision, a failed child, a cap): the run waits for the user. */
const USER_PROCESS_HOLDS = new Set(['ask-user', 'decision-needed', 'needs-attention', 'child-failed', 'todo-blocked']);

/** An open user interaction, as far as the run state reads it. */
export interface RunActivityInteraction {
    run: string;
    title: string;
}

/** A run of the window's quest (ProcessStateStore.runs()). */
export interface RunInfo {
    run: string;
    process?: string;
    position?: string;
    subject?: string;
    /** The run this window works on. */
    current?: boolean;
    /** Hidden in the Prompt Queue editor and the Runs list (its queue settings, else the standard runs' default). */
    hidden?: boolean;
}

/** What a run is doing. */
export interface RunActivity {
    state: RunActivityState;
    /** What it waits for, or what it sends; absent for idle. */
    detail?: string;
    /** Its pending items (process-move markers left out). */
    pending: number;
    /** It waits for a lease another run holds (heldlease1): the holder, whose run RUNS opens. */
    leaseHolder?: RunLeaseHolder;
}

/** What the item sending now in a run is doing (RunActivityEntry.activity). */
export interface RunTurnActivity {
    /** The item. */
    item: string;
    /** Its title: its prompt's first line, shortened. */
    title: string;
    /** When it was sent (ISO). */
    since?: string;
    /** Its todo (a walk's current todo, a process item's, a single todo it is about). */
    todo?: string;
    /** The last activity line of its turn, shortened, and when. */
    line?: string;
    lineAt?: string;
}

/** The run's last failed item (RunActivityEntry.failed). */
export interface RunFailedItem {
    item: string;
    title: string;
    reason: string;
}

/** One run in the window's state file. */
export interface RunActivityEntry extends RunActivity {
    run: string;
    /** The process it follows; absent for none. */
    process?: string;
    /** Its position (`phase › step`), when it follows a process. */
    position?: string;
    /** Its `process-subject` (what it works on). */
    subject?: string;
    /** The run this window works on. */
    current?: true;
    /** A turn of the run is out and not at a hold point (what an interrupt waits for). */
    busy?: true;
    /**
     * Its sending is switched off, whatever its state shows: a run waiting for the user or finishing its item is
     * paused all the same, and offers Resume (utils/queueRunActions.ts).
     */
    paused?: true;
    /** Hidden in the Runs list unless shown (02_cex1); a release lane never is. */
    hidden?: true;
    /** The lane's open process item (04_cex5): the item, its process and todo, where it stands, its hold. */
    processItem?: { item: string; process: string; todo: string; position?: string; hold?: string };
    /**
     * The run card's collaboration part (07_cex3): its home group, its role, the groups it supervises with their
     * parents, its open exchanges, its current todo and the leases it holds. Other windows read the members of a
     * group from it.
     */
    agent?: RunAgentCard;
    /** The item sending now and the last activity line of its turn. */
    activity?: RunTurnActivity;
    /** The run's last failed item, so a run list can name it and offer Resend. */
    failed?: RunFailedItem;
}

/** A run's place among the agents (07_cex3). */
export interface RunAgentCard {
    group: string;
    role: string;
    supervises: Array<{ group: string; parent?: string }>;
    openExchanges: number;
    currentTodo?: string;
    leasesHeld?: number;
}

/** Statuses of an item whose turn is out (the run is running). */
const ACTIVE = new Set(['sending', 'waiting', 'retry']);

function oneLine(text: string, max = 80): string {
    const line = text.replace(/\s+/g, ' ').trim();
    return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** The item's own run is `name`. */
function inRun(i: RunActivityItem, name: string): boolean {
    return itemRun({ id: i.id, status: i.status, run: i.run, processRun: i.processRun }) === name;
}

/** The longest activity line kept. */
export const ACTIVITY_LINE_MAX = 100;

/** A single todo id the item is about (not `<prefix>*`, not a list). */
function singleTodo(pattern: string | undefined): string | undefined {
    const p = pattern?.trim();
    return p && !p.includes('*') && !p.includes(',') ? p : undefined;
}

/** What the item sending now in run `run` is doing; undefined when no turn of the run is out. */
export function turnActivity(run: string, items: readonly RunActivityItem[]): RunTurnActivity | undefined {
    const name = normalizeRun(run);
    const sending = items.find((i) => ACTIVE.has(i.status) && !i.control && !i.processMove && inRun(i, name));
    if (!sending) { return undefined; }
    const todo = sending.leaseWork?.currentTodo ?? sending.repeatTodoId ?? sending.process?.todo ?? singleTodo(sending.todoIdPattern);
    return {
        item: sending.id,
        title: oneLine(sending.originalText ?? sending.id),
        ...(sending.sentAt ? { since: sending.sentAt } : {}),
        ...(todo ? { todo } : {}),
        ...(sending.lastActivity ? { line: oneLine(sending.lastActivity.line, ACTIVITY_LINE_MAX), lineAt: sending.lastActivity.at } : {}),
    };
}

/** The last failed item of run `run` (status `error`, the latest in the queue's order); undefined when none. */
export function lastFailedItem(run: string, items: readonly RunActivityItem[]): RunFailedItem | undefined {
    const name = normalizeRun(run);
    const failed = items.filter((i) => i.status === 'error' && !i.processMove && inRun(i, name));
    const last = failed[failed.length - 1];
    return last ? { item: last.id, title: oneLine(last.originalText ?? last.id), reason: oneLine(last.error ?? 'failed', 200) } : undefined;
}

/** A live-trail event as the activity line reads it (services/live-trail.ts LiveTrailEvent). */
export type ActivityEvent =
    | { kind: 'toolCall'; toolName: string }
    | { kind: 'assistant'; text: string }
    | { kind: 'thinking' }
    | { kind: 'retry'; message: string }
    | { kind: 'notice'; message: string }
    | { kind: 'prompt' }
    | { kind: string };

/** The activity line of a live-trail event (a tool call, the start of a text, a retry, a notice); undefined for the rest. */
export function activityLineOf(event: ActivityEvent): string | undefined {
    switch (event.kind) {
        case 'toolCall': return `tool ${(event as { toolName: string }).toolName}`;
        case 'assistant': {
            const text = oneLine((event as { text: string }).text, ACTIVITY_LINE_MAX);
            return text ? `writing: ${text}` : undefined;
        }
        case 'thinking': return 'thinking';
        case 'retry': return oneLine(`retry: ${(event as { message: string }).message}`, ACTIVITY_LINE_MAX);
        case 'notice': return oneLine((event as { message: string }).message, ACTIVITY_LINE_MAX);
        case 'prompt': return 'prompt sent';
        default: return undefined;
    }
}

/** Several names in one line: the first ones and how many more. */
function listOf(names: readonly string[], max = 2): string {
    const shown = names.slice(0, max).join('; ');
    return names.length > max ? `${shown} (+${names.length - max} more)` : shown;
}

/** What run `run` is doing. */
export function runActivity(
    run: string,
    items: readonly RunActivityItem[],
    interactions: readonly RunActivityInteraction[],
    paused: boolean,
): RunActivity {
    const name = normalizeRun(run);
    const own = items.filter((i) => itemRun({ id: i.id, status: i.status, run: i.run, processRun: i.processRun }) === name);
    const pending = own.filter((i) => i.status === 'pending' && !i.processMove && !i.control).length;
    const active = own.filter((i) => ACTIVE.has(i.status));

    const asks = interactions.filter((i) => normalizeRun(i.run) === name).map((i) => i.title || 'a question');
    const decisions = [
        ...own.filter((i) => i.status === 'decision-needed').map((i) => `todo decisions: ${oneLine(i.originalText ?? i.id, 50)}${givenBackNote(i)}`),
        // Held because its todo waits for one that is not completed; a process item held for the user. A lease wait
        // goes on by itself (below).
        ...own.filter((i) => i.status === 'todo-blocked' && !i.leaseWork?.wait && (!i.processHold || USER_PROCESS_HOLDS.has(i.processHold.kind)))
            .map((i) => (i.processHold ? `process ${i.process?.id ?? ''}: ${oneLine(`${i.processHold.kind}: ${i.processHold.text}`, 80)}` : `blocked: ${oneLine(i.blockedOn ?? i.originalText ?? i.id, 80)}${givenBackNote(i)}`)),
    ];
    if (asks.length || decisions.length) { return { state: 'waiting for user', detail: listOf([...asks, ...decisions]), pending }; }

    // Held for continuation, or soft-interrupted: it does not go on by itself.
    const held = own.find((i) => i.status === 'interrupted');
    if (held) { return { state: 'interrupted', detail: `${oneLine(held.originalText ?? held.id, 60)} — resends when the run is resumed`, pending }; }
    const soft = own.find((i) => i.status === 'sending' && i.softInterrupt);
    if (soft?.softInterrupt) {
        return { state: 'interrupted', detail: `${oneLine(soft.originalText ?? soft.id, 60)} — ${soft.softInterrupt.heldAt ? 'held at a hold point' : 'stops at the next hold point'}`, pending };
    }

    // A process item held by its lane or its todos (run-busy, a lease, a phase hold, a child's Wait): it goes on by itself.
    const processWait = own.find((i) => i.status === 'todo-blocked' && i.processHold && !USER_PROCESS_HOLDS.has(i.processHold.kind));
    if (processWait?.processHold) { return { state: 'waiting for event', detail: `process ${processWait.process?.id ?? ''}: ${oneLine(`${processWait.processHold.kind}: ${processWait.processHold.text}`, 80)}`, pending }; }
    // An item waiting for a lease another run holds: retried by itself, with its back-off.
    const leaseWait = own.find((i) => i.status === 'todo-blocked' && !i.processHold && i.leaseWork?.wait);
    if (leaseWait?.leaseWork?.wait) {
        const holder = leaseWait.leaseWork.wait.holders?.[0];
        const detail = holder ? `waiting for lease ${holder.resource} held by ${leaseHolderText(holder)}` : oneLine(leaseWait.leaseWork.wait.text, 100);
        return { state: 'waiting for event', detail, pending, ...(holder ? { leaseHolder: holder } : {}) };
    }
    const event = active.find((i) => i.waitingFor);
    if (event?.waitingFor) { return { state: 'waiting for event', detail: `${event.waitingFor.reason} (until ${event.waitingFor.until})`, pending }; }
    // A control item of the run waits (its wait gate, or the runs its interrupt waits to hold): no model turn is out.
    const gate = active.find((i) => i.status === 'sending' && i.control && i.controlWait);
    if (gate?.controlWait) { return { state: 'waiting for event', detail: gate.controlWait, pending }; }

    const tasks = active.flatMap((i) => i.backgroundWait?.items ?? []).map((w) => w.description || w.command || w.id || 'background work');
    if (tasks.length) { return { state: 'waiting on task', detail: listOf(tasks), pending }; }

    // A walk or repeat paused between iterations: still `sending`, but no answer in flight and its run paused.
    const between = paused ? active.find((i) => i.status === 'sending' && !i.awaitingAnswer) : undefined;
    if (between && active.every((i) => i.status !== 'sending' || !i.awaitingAnswer)) {
        return { state: 'paused', detail: `between iterations: ${oneLine(between.originalText ?? between.id, 60)}${pending ? `, ${pending} pending` : ''}`, pending };
    }
    if (active.length) {
        const stage = active[0].walkStageActive !== undefined ? active[0].walkStageRuns?.[active[0].walkStageActive] : undefined;
        return { state: 'running', detail: `${oneLine(active[0].originalText ?? active[0].id)}${stage ? ` — ${walkStageLabel(stage)}` : ''}`, pending };
    }
    if (paused) { return { state: 'paused', detail: `${pending} pending`, pending }; }
    if (pending) { return { state: 'running', detail: `${pending} pending, about to be sent`, pending }; }
    return { state: 'idle', pending };
}

/** A lease's holder as RUNS names it: `<quest>/<run>`, its item, and the machine when it is another. */
export function leaseHolderText(h: RunLeaseHolder): string {
    return `${h.quest}/${h.run}${h.item ? ` (item ${h.item.slice(0, 8)})` : ''} on ${h.machine}`;
}

/** What a held item gave back, appended to its detail. */
function givenBackNote(i: RunActivityItem): string {
    const g = i.leaseWork?.givenBack;
    return g?.resources.length ? ` — gave back leases ${g.resources.join(', ')}, claimed again when it resumes` : '';
}

/** Whether a turn of run `run` is out and not at a hold point (RunActivity.busy). */
export function runBusy(run: string, items: readonly RunActivityItem[]): boolean {
    const name = normalizeRun(run);
    return items.some((i) => ACTIVE.has(i.status)
        && itemRun({ id: i.id, status: i.status, run: i.run, processRun: i.processRun }) === name
        && i.awaitingAnswer === true
        && !i.softInterrupt?.heldAt
        && !i.waitingFor
        && !(i.backgroundWait?.items?.length));
}

/** What the window adds to its runs' entries: control items' notes, its silence. */
export interface RunActivityExtras {
    /** Per run: who paused or interrupted it (`paused by <quest>/<run>`), from a control item. */
    notes?: Readonly<Record<string, string>>;
    /** The window is silenced: the banner (`Silenced by <quest>/<run> since <time>`). */
    silenced?: string;
    /** Where a process item's process stands (04_cex5). */
    processPosition?: (item: RunActivityItem) => string | undefined;
    /** A run's collaboration card (07_cex3). */
    agentCard?: (run: string) => RunAgentCard | undefined;
}

/** The entries of every run of the window's quest, in the order given. */
export function runActivityEntries(
    runs: readonly RunInfo[],
    items: readonly RunActivityItem[],
    interactions: readonly RunActivityInteraction[],
    pausedRuns: readonly string[],
    extras: RunActivityExtras = {},
): RunActivityEntry[] {
    const paused = new Set(pausedRuns.map(normalizeRun));
    return runs.map((r) => {
        const name = normalizeRun(r.run);
        const activity = runActivity(name, items, interactions, paused.has(name));
        const note = extras.notes?.[name];
        const pi = items.find((i) => i.process && i.status !== 'sent' && i.status !== 'error'
            && itemRun({ id: i.id, status: i.status, run: i.run, processRun: i.processRun }) === name);
        const position = pi ? extras.processPosition?.(pi) : undefined;
        const turn = turnActivity(name, items);
        const failed = lastFailedItem(name, items);
        const addition = activity.state === 'paused' && extras.silenced ? `silenced — ${extras.silenced}`
            : (activity.state === 'paused' || activity.state === 'interrupted') && note ? note : undefined;
        return {
            run: name,
            ...(r.process ? { process: r.process } : {}),
            ...(r.process && r.position ? { position: r.position } : {}),
            ...(r.subject ? { subject: r.subject } : {}),
            ...(r.current ? { current: true as const } : {}),
            ...(r.hidden ? { hidden: true as const } : {}),
            ...activity,
            ...(addition ? { detail: activity.detail ? `${activity.detail} — ${addition}` : addition } : {}),
            ...(runBusy(name, items) ? { busy: true as const } : {}),
            ...(paused.has(name) ? { paused: true as const } : {}),
            ...(pi?.process ? { processItem: { item: pi.id, process: pi.process.id, todo: pi.process.todo, ...(position ? { position } : {}), ...(pi.processHold ? { hold: `${pi.processHold.kind}: ${pi.processHold.text}` } : {}) } } : {}),
            ...(extras.agentCard?.(name) ? { agent: extras.agentCard(name) } : {}),
            ...(turn ? { activity: turn } : {}),
            ...(failed ? { failed } : {}),
        };
    });
}

/** The run states in which a run needs the user: a hidden run in one of them is shown all the same. */
export const ATTENTION_RUN_STATES: readonly RunActivityState[] = ['waiting for user', 'interrupted'];

/** A window's runs as the Runs list shows them. */
export interface RunsForDisplay<T> {
    /** The runs shown in the list, release lanes left out. */
    runs: T[];
    /** The hidden runs left out (none while they are shown). */
    hiddenCount: number;
    /** The release lanes by product, each product's by version (never hidden). */
    releaseGroups: Array<{ product: string; runs: T[] }>;
}

/**
 * The Runs list of one window (02_cex1): a hidden run is left out unless `showHidden`, or it needs the user
 * ({@link ATTENTION_RUN_STATES}); release lanes (`rel-…`) are never hidden and come apart, grouped by product.
 */
export function runsForDisplay<T extends { run: string; state?: RunActivityState; hidden?: boolean | true }>(runs: readonly T[], opts: { showHidden: boolean }): RunsForDisplay<T> {
    const shown: T[] = [];
    const groups = new Map<string, Array<{ run: T; version: string }>>();
    let hiddenCount = 0;
    for (const r of runs) {
        const release = parseReleaseRunName(r.run);
        if (release) {
            groups.set(release.product, [...(groups.get(release.product) ?? []), { run: r, version: release.version }]);
            continue;
        }
        if (r.hidden && !opts.showHidden && !(r.state && ATTENTION_RUN_STATES.includes(r.state))) { hiddenCount++; continue; }
        shown.push(r);
    }
    const releaseGroups = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))
        .map(([product, list]) => ({ product, runs: list.sort((a, b) => compareVersionTriples(a.version, b.version)).map((x) => x.run) }));
    return { runs: shown, hiddenCount, releaseGroups };
}

function compareVersionTriples(a: string, b: string): number {
    const x = a.split('.').map(Number);
    const y = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) { if (x[i] !== y[i]) { return x[i] - y[i]; } }
    return 0;
}

// ---------------------------------------------------------------------------
// The RUNS view: windows grouped, gone ones shown then dropped
// ---------------------------------------------------------------------------

/** How long a gone window (no heartbeat for 90 s) is still shown: until 10 minutes after its last heartbeat. */
export const GONE_WINDOW_SHOWN_MS = 10 * 60_000;

/** A window-state file as the view reads it. */
export interface RunsOverviewState {
    windowId: string;
    workspace?: string;
    activeQuest?: string;
    host?: string;
    heartbeat?: string;
    runs?: RunActivityEntry[];
    /** VS Code's URI scheme of the window (`vscode`, `vscode-insiders`). */
    variant?: string;
    /** Its build: a newer one is installed (it shows "reload needed"). */
    build?: { reloadNeeded?: boolean };
}

/** One window in the view. */
export interface RunsOverviewWindow {
    windowId: string;
    quest: string;
    workspace: string;
    alive: boolean;
    isThisWindow: boolean;
    /** Seconds since its last heartbeat. */
    heartbeatAgeSeconds?: number;
    runs: RunActivityEntry[];
    variant?: string;
    reloadNeeded?: boolean;
}

/**
 * The windows of the RUNS view: those of this machine with a heartbeat
 * (`thisHost`, else a window id ending in this machine's id), alive ones
 * first (this window on top), then by quest; a window without a heartbeat
 * for `staleMs` is gone, and after `droppedMs` it is left out. Without
 * `thisWindowId` (the remote Start Page) no window is "this window": none is
 * pinned on top.
 */
export function runsOverviewWindows(
    states: readonly RunsOverviewState[],
    opts: { nowMs: number; thisWindowId?: string; thisHost: string; thisMachine: string; staleMs: number; droppedMs?: number },
): RunsOverviewWindow[] {
    const dropped = opts.droppedMs ?? GONE_WINDOW_SHOWN_MS;
    const onThisHost = (s: RunsOverviewState): boolean => (s.host ? s.host === opts.thisHost : s.windowId.endsWith(`_${opts.thisMachine}`));
    return states
        .filter(onThisHost)
        .map((s): RunsOverviewWindow | undefined => {
            const at = s.heartbeat ? Date.parse(s.heartbeat) : NaN;
            const isThisWindow = !!opts.thisWindowId && s.windowId === opts.thisWindowId;
            if (!Number.isFinite(at) && !isThisWindow) { return undefined; }
            const age = Number.isFinite(at) ? Math.max(0, opts.nowMs - at) : 0;
            if (!isThisWindow && age > dropped) { return undefined; }
            return {
                windowId: s.windowId,
                quest: s.activeQuest || '',
                workspace: s.workspace || '',
                alive: isThisWindow || age <= opts.staleMs,
                isThisWindow,
                ...(Number.isFinite(at) ? { heartbeatAgeSeconds: Math.round(age / 1000) } : {}),
                runs: s.runs ?? [],
                ...(s.variant ? { variant: s.variant } : {}),
                ...(s.build?.reloadNeeded ? { reloadNeeded: true } : {}),
            };
        })
        .filter((w): w is RunsOverviewWindow => !!w)
        .sort((a, b) => (Number(b.isThisWindow) - Number(a.isThisWindow))
            || (Number(b.alive) - Number(a.alive))
            || a.quest.localeCompare(b.quest)
            || a.workspace.localeCompare(b.workspace)
            || a.windowId.localeCompare(b.windowId));
}
