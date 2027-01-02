/**
 * The process item (collab_execution part queued-processes, 04_cex4): a queue item that runs a whole process on a
 * todo, prompt after prompt, through the queued-process runner (utils/queuedProcessRunner.ts). Its main prompt text is
 * empty; what it sends comes from the process definition.
 *
 * - **It belongs to a todo** (`process.todo`: `<quest>/<id>` or a bare id of the item's quest). The todo's
 *   `processes` entry holds the process's state (`position`, utils/processStateYaml.ts), marked `queuedBy: <item id>`
 *   while the item drives it; the item keeps no position of its own, only its progress (prompts sent, levels, the
 *   loop's progress, the answer of the prompt in flight) and its hold.
 * - **The `default` lane runs no process** (`DEFAULT_RUN_NO_PROCESS`): a process item queued there is refused.
 * - **The process must fit the todo** ({@link processItemRefusal}): a todo-execution process whose input kind is the
 *   todo's kind (a todo, a group, a release phase todo), or a queued-prompt-execution process (input `prompt`).
 * - **The step's children**: an item a prompt of the process item queues into the item's own lane without an explicit
 *   position (`processChild`). The **between-prompts slot** ({@link processSlot}) runs, in order, the open children,
 *   the message items queued at the front of the lane during the prompt (oldest first), and an item placed *next*.
 *
 * Pure.
 */

import { DEFAULT_RUN, normalizeRun } from './processRuns';
import { RUN_PROMPT_CATEGORIES } from './workType';
import { inputKindOf, isDeploymentProcess, type ProcessDefinition, type ProcessInputKind } from './processDefinition';
import type { TodoProcessEntry } from './todoReleaseModel';
import type { LoopProgress } from './processLoop';
import type { RunnerHold } from './queuedProcessRunner';
import { DEFAULT_FLOW_HISTORY_LIMIT, positionFromYaml, positionToYaml, withEntryHistory, type StoredPosition } from './processStateYaml';
import type { ProcessState } from './processDefinition';

/** What a process item runs: the process, the todo it belongs to, and what it works on. */
export interface QueuedProcess {
    id: string;
    /** `<quest>/<id>`, or a bare id of the item's quest. */
    todo: string;
    /** The input of a prompt process: the user's text, or an issue. */
    input?: { kind: ProcessInputKind; text?: string; issue?: string };
    /**
     * Values of run parameters the item's starter sets (e.g. `issue-input` from the issue views, 11_cex8): written into
     * the process's entry when it starts, only those the process declares in `runParameters`.
     */
    variables?: Record<string, string>;
    /**
     * The todo the item was queued for, when it runs on a generated wrapper around it (04_cex6,
     * utils/pseudoWrappers.ts): `todo` is then the wrapper. `<quest>/<id>`.
     */
    wraps?: string;
}

/** The first prompt of a prompt process with the queued prompt it works on before it (05_cex3). */
export function promptInputBlock(prompt: string, stepPrompt: string): string {
    return `The prompt to work on:\n\n${prompt}\n\n---\n\n${stepPrompt}`;
}

/** One level the item ran, with its status and the prompts it sent. */
export interface ProcessProgressLevel {
    process: string;
    status: 'running' | 'finished' | 'aborted';
    prompts: number;
}

/**
 * One thing a process item did, in order (04_cex5: its nested display): a prompt with its answer, the items of a
 * between-prompts slot, the judge queued, a decision taken. `position` is the runner's position key, `todo` the todo
 * the level works on, `depth` the level.
 */
export interface ProcessHistoryEntry {
    kind: 'prompt' | 'slot' | 'judge' | 'decision';
    at: string;
    position: string;
    todo: string;
    depth: number;
    /** A prompt's text and its answer (each cut at {@link HISTORY_TEXT_LIMIT}). */
    prompt?: string;
    answer?: string;
    /** The items it involved: a prompt's children, a slot's items, the judge item. */
    items?: Array<{ id: string; why: 'child' | 'message' | 'next' | 'judge' }>;
    /** A decision taken (its option), a judge's outcome. */
    text?: string;
}

/** The longest prompt or answer text a history entry keeps. */
export const HISTORY_TEXT_LIMIT = 20000;
/** The most history entries a process item keeps (the oldest go first). */
export const HISTORY_LIMIT = 80;

const cut = (text: string | undefined): string | undefined => (text === undefined ? undefined : text.length > HISTORY_TEXT_LIMIT ? `${text.slice(0, HISTORY_TEXT_LIMIT)}\n\n_(cut at ${HISTORY_TEXT_LIMIT} characters)_` : text);

/** The items of a slot record, as one key (their ids and why, in order). */
function slotKey(entry: ProcessHistoryEntry): string {
    return (entry.items ?? []).map((x) => `${x.id}:${x.why}`).join(',');
}

/** `history` with `entry` appended (texts cut, the oldest dropped beyond the limit). */
export function withHistory(history: readonly ProcessHistoryEntry[] | undefined, entry: ProcessHistoryEntry): ProcessHistoryEntry[] {
    // The same slot again (the same items at the same position, nothing between): one record, not one per attempt (qslotloop1).
    const last = history?.[history.length - 1];
    if (entry.kind === 'slot' && last?.kind === 'slot' && last.position === entry.position && slotKey(last) === slotKey(entry)) { return [...history!]; }
    const kept: ProcessHistoryEntry = { ...entry, ...(entry.prompt !== undefined ? { prompt: cut(entry.prompt) } : {}), ...(entry.answer !== undefined ? { answer: cut(entry.answer) } : {}) };
    return [...(history ?? []), kept].slice(-HISTORY_LIMIT);
}

/** `history` with item `id` added to the last prompt entry (a child its prompt queued). */
export function withChildInHistory(history: readonly ProcessHistoryEntry[] | undefined, id: string): ProcessHistoryEntry[] {
    const list = [...(history ?? [])];
    for (let i = list.length - 1; i >= 0; i--) {
        if (list[i].kind === 'prompt') {
            list[i] = { ...list[i], items: [...(list[i].items ?? []), { id, why: 'child' }] };
            break;
        }
    }
    return list;
}

/** What a process item has done (kept on the item; the position is the todo's). */
export interface ProcessProgress {
    status: 'running' | 'finished' | 'aborted';
    /** Prompts sent, every level. */
    prompts: number;
    /** The levels it ran, bottom first, in the order they started. */
    levels: ProcessProgressLevel[];
    /** How the item found the todo's entry: `created` (it started the process), else the position it continued. */
    started?: { created: boolean; position?: unknown; at: string };
    /** The prompt sent at a position (utils/queuedProcessRunner.ts positionKey) and its answer. */
    sent?: { position: string; answer: 'pending' | 'answered' | 'failed' };
    /** The levels whose input template went out with their first prompt (`<depth>:<process>`). */
    inputSent?: string[];
    /** A loop step's progress, by its position key. */
    loops?: Record<string, LoopProgress>;
    /**
     * The deputy of a gate or decision (the judge, 03_cex6; any deputy, 07_cex4): queued (its item the step's child)
     * at a position, or finished there; `user-first` while the user has the first chance until `until`. `deputy`: who
     * it is (default the judge); `kind`: the decision; `since`: when the question went out (its patience).
     */
    judge?: {
        position: string; status: 'queued' | 'finished' | 'user-first'; item?: string;
        deputy?: 'judge' | 'coordinator' | 'questKeeper'; kind?: string; since?: string; until?: string;
    };
    /** What it did, in order (its nested display). */
    history?: ProcessHistoryEntry[];
    /** The phase holds the user passed with Proceed anyway (08_cex11/12): `<release phase todo>#<phase>`. */
    phaseHoldPassed?: string[];
}

/** Why a process item is held. */
/** `group-open` (groupopen1): the process over a group ended with members open; it holds at its end. */
export type ProcessHoldKind = RunnerHold | 'ask-user' | 'child-failed' | 'group-open';

export interface ProcessHold {
    kind: ProcessHoldKind;
    text: string;
    since: string;
}

/** A process's settings applied to its item's run (04_cex7): the run, the settings, the switches a mechanism took, when. */
export interface AppliedProcessSettings {
    run: string;
    settings: Record<string, unknown>;
    applied: string[];
    at: string;
}

/** `process-settings` read back; undefined when it is none. */
export function parseAppliedProcessSettings(raw: unknown): AppliedProcessSettings | undefined {
    if (!isObject(raw) || !str(raw.run) || !isObject(raw.settings)) { return undefined; }
    return {
        run: str(raw.run)!,
        settings: { ...raw.settings },
        applied: Array.isArray(raw.applied) ? raw.applied.filter((x): x is string => typeof x === 'string') : [],
        at: str(raw.at) ?? '',
    };
}

/** A step's child: the process item whose prompt queued it, and the position the prompt ran at. */
export interface ProcessChild {
    item: string;
    position: string;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const INPUT_KINDS: readonly ProcessInputKind[] = ['prompt', 'todo', 'group', 'release-todo', 'issue'];

// ---- the queue file -------------------------------------------------------------------------------------------------

/** `process` as the queue file holds it, read back; undefined when it is none. */
export function parseQueuedProcess(raw: unknown): QueuedProcess | undefined {
    if (!isObject(raw)) { return undefined; }
    const id = str(raw.id);
    const todo = str(raw.todo);
    if (!id || !todo) { return undefined; }
    const input = isObject(raw.input) && INPUT_KINDS.includes(raw.input.kind as ProcessInputKind)
        ? {
            kind: raw.input.kind as ProcessInputKind,
            ...(str(raw.input.text) ? { text: str(raw.input.text) } : {}),
            ...(str(raw.input.issue) ? { issue: str(raw.input.issue) } : {}),
        }
        : undefined;
    const wraps = str(raw.wraps);
    const variables = isObject(raw.variables)
        ? Object.fromEntries(Object.entries(raw.variables).filter(([k, v]) => !!str(k) && typeof v === 'string').map(([k, v]) => [k, v as string]))
        : {};
    return { id, todo, ...(input ? { input } : {}), ...(wraps ? { wraps } : {}), ...(Object.keys(variables).length ? { variables } : {}) };
}

/** `process-progress` read back; undefined when it is none. */
export function parseProcessProgress(raw: unknown): ProcessProgress | undefined {
    if (!isObject(raw)) { return undefined; }
    const status = raw.status === 'finished' || raw.status === 'aborted' ? raw.status : 'running';
    const levels: ProcessProgressLevel[] = Array.isArray(raw.levels)
        ? raw.levels.filter(isObject).filter((l) => str(l.process)).map((l) => ({
            process: str(l.process)!,
            status: l.status === 'finished' || l.status === 'aborted' ? l.status : 'running',
            prompts: Number.isInteger(l.prompts) && (l.prompts as number) > 0 ? l.prompts as number : 0,
        }))
        : [];
    const sent = isObject(raw.sent) && str(raw.sent.position) && ['pending', 'answered', 'failed'].includes(raw.sent.answer as string)
        ? { position: str(raw.sent.position)!, answer: raw.sent.answer as 'pending' | 'answered' | 'failed' }
        : undefined;
    const started = isObject(raw.started) && typeof raw.started.created === 'boolean'
        ? { created: raw.started.created, ...(raw.started.position !== undefined ? { position: raw.started.position } : {}), at: str(raw.started.at) ?? '' }
        : undefined;
    const inputSent = Array.isArray(raw.inputSent) ? raw.inputSent.filter((x): x is string => typeof x === 'string') : [];
    const loops: Record<string, LoopProgress> = {};
    if (isObject(raw.loops)) {
        for (const [key, value] of Object.entries(raw.loops)) {
            if (!isObject(value)) { continue; }
            const finished: Record<string, string> = {};
            if (isObject(value.finished)) { for (const [k, v] of Object.entries(value.finished)) { if (typeof v === 'string') { finished[k] = v; } } }
            loops[key] = {
                finished,
                iterations: Number.isInteger(value.iterations) ? value.iterations as number : 0,
                ...(Number.isInteger(value.startMembers) ? { startMembers: value.startMembers as number } : {}),
                ...(Number.isInteger(value.lastPhase) ? { lastPhase: value.lastPhase as number } : {}),
            };
        }
    }
    const DEPUTIES = ['judge', 'coordinator', 'questKeeper'];
    const judge = isObject(raw.judge) && str(raw.judge.position) && (raw.judge.status === 'queued' || raw.judge.status === 'finished' || raw.judge.status === 'user-first')
        ? {
            position: str(raw.judge.position)!, status: raw.judge.status as 'queued' | 'finished' | 'user-first', ...(str(raw.judge.item) ? { item: str(raw.judge.item) } : {}),
            ...(DEPUTIES.includes(str(raw.judge.deputy) ?? '') ? { deputy: str(raw.judge.deputy) as 'judge' | 'coordinator' | 'questKeeper' } : {}),
            ...(str(raw.judge.kind) ? { kind: str(raw.judge.kind) } : {}),
            ...(str(raw.judge.since) ? { since: str(raw.judge.since) } : {}),
            ...(str(raw.judge.until) ? { until: str(raw.judge.until) } : {}),
        }
        : undefined;
    const phaseHoldPassed = Array.isArray(raw.phaseHoldPassed) ? raw.phaseHoldPassed.filter((x): x is string => typeof x === 'string') : [];
    const KINDS = ['prompt', 'slot', 'judge', 'decision'];
    const WHY = ['child', 'message', 'next', 'judge'];
    const history: ProcessHistoryEntry[] = Array.isArray(raw.history)
        ? raw.history.filter(isObject).filter((h) => KINDS.includes(h.kind as string) && str(h.position) !== undefined).map((h) => ({
            kind: h.kind as ProcessHistoryEntry['kind'],
            at: str(h.at) ?? '',
            position: str(h.position)!,
            todo: str(h.todo) ?? '',
            depth: Number.isInteger(h.depth) ? h.depth as number : 0,
            ...(typeof h.prompt === 'string' ? { prompt: h.prompt } : {}),
            ...(typeof h.answer === 'string' ? { answer: h.answer } : {}),
            ...(Array.isArray(h.items) ? { items: h.items.filter(isObject).filter((x) => str(x.id) && WHY.includes(x.why as string)).map((x) => ({ id: str(x.id)!, why: x.why as 'child' })) } : {}),
            ...(typeof h.text === 'string' ? { text: h.text } : {}),
        }))
        : [];
    return {
        status,
        ...(history.length ? { history } : {}),
        prompts: Number.isInteger(raw.prompts) && (raw.prompts as number) > 0 ? raw.prompts as number : 0,
        levels,
        ...(started ? { started } : {}),
        ...(sent ? { sent } : {}),
        ...(inputSent.length ? { inputSent } : {}),
        ...(Object.keys(loops).length ? { loops } : {}),
        ...(judge ? { judge } : {}),
        ...(phaseHoldPassed.length ? { phaseHoldPassed } : {}),
    };
}

const HOLD_KINDS: readonly ProcessHoldKind[] = ['run-busy', 'todo-blocked', 'decision-needed', 'lease-wait', 'phase-hold', 'wait', 'needs-attention', 'ask-user', 'child-failed', 'group-open'];

/** `process-hold` read back; undefined when it is none. */
export function parseProcessHold(raw: unknown): ProcessHold | undefined {
    if (!isObject(raw) || !HOLD_KINDS.includes(raw.kind as ProcessHoldKind) || !str(raw.text)) { return undefined; }
    return { kind: raw.kind as ProcessHoldKind, text: str(raw.text)!, since: str(raw.since) ?? '' };
}

/** `process-child` read back; undefined when it is none. */
export function parseProcessChild(raw: unknown): ProcessChild | undefined {
    if (!isObject(raw) || !str(raw.item) || !str(raw.position)) { return undefined; }
    return { item: str(raw.item)!, position: str(raw.position)! };
}

// ---- the todo and the refusals --------------------------------------------------------------------------------------

/** `process.todo` as `[quest, id]`: a bare id lives in the item's quest. */
export function processTodoOf(process: Pick<QueuedProcess, 'todo'>, itemQuest: string): [string, string] {
    const slash = process.todo.indexOf('/');
    return slash > 0 ? [process.todo.slice(0, slash), process.todo.slice(slash + 1)] : [itemQuest, process.todo];
}

/** The todo as the refusal reads it. */
export interface ProcessItemTodo {
    id: string;
    status: string;
    groupKind?: string;
    /** It has an `issue` extension. */
    issue?: boolean;
}

/** The input kind a todo offers: a release phase todo, a group, an issue, or a todo. */
export function todoInputKind(todo: ProcessItemTodo): ProcessInputKind {
    if (todo.groupKind === 'release_phase') { return 'release-todo'; }
    if (todo.status === 'group') { return 'group'; }
    return 'todo';
}

/** The refusal of a group or todo queued with a release-todo process: no release todo is generated (04_cex6). */
export function releaseTodoRefusal(processId: string, todo: Pick<ProcessItemTodo, 'id' | 'status' | 'groupKind'>): string {
    return `the process ${processId} works on a release phase todo, and ${todo.id} is a ${todoInputKind(todo)}: `
        + 'no release todo is generated around it — a release todo and its release phase todos are filed only by the release-todo tools (tomAi_createReleaseTodo)';
}

/**
 * Why a process item may not be queued or started; undefined when it may: the `default` lane, an unknown process, a
 * process of no queued category, a process whose input does not fit the todo, an unknown todo.
 */
export function processItemRefusal(o: {
    run: string | undefined;
    process: QueuedProcess;
    def: ProcessDefinition | undefined;
    todo: ProcessItemTodo | undefined;
    otherLanes?: readonly string[];
}): string | undefined {
    if (normalizeRun(o.run ?? DEFAULT_RUN) === DEFAULT_RUN) {
        const others = (o.otherLanes ?? []).filter((r) => normalizeRun(r) !== DEFAULT_RUN);
        return `the lane "default" runs no process: queue the process item into another lane${others.length ? ` (${others.join(', ')})` : ', or create one with tomAi_createProcessRun'}`;
    }
    if (!o.def) { return `no process "${o.process.id}" under _ai/processes/`; }
    if (!o.todo) { return `no todo "${o.process.todo}": a process item belongs to a todo`; }
    const categories = o.def.categories ?? [];
    const kind = inputKindOf(o.def);
    if (categories.includes('todo-execution') && (kind === 'todo' || kind === 'group' || kind === 'release-todo')) {
        const offered = todoInputKind(o.todo);
        // A single todo through a group process: the item files a wrapper around it (04_cex6, utils/pseudoWrappers.ts).
        if (kind === 'group' && offered === 'todo') { return undefined; }
        // No release todo is generated: release todos are filed only by the release-todo tools.
        if (kind === 'release-todo' && offered !== 'release-todo') { return releaseTodoRefusal(o.def.id, o.todo); }
        if (offered !== kind) { return `the process ${o.def.id} works on a ${kind}, but ${o.todo.id} is a ${offered}`; }
        return undefined;
    }
    if (categories.includes('queued-prompt-execution') && (kind === 'prompt' || kind === 'issue')) { return undefined; }
    // A Tom Deploy process (a project's setup, a run of its deployment): run on its todo as a process item, in a hidden
    // lane `deploy-…` (dpvsx1); never a todo work type.
    if (isDeploymentProcess(o.def) && kind === 'todo') {
        const offered = todoInputKind(o.todo);
        return offered === 'todo' ? undefined : `the process ${o.def.id} works on a todo, but ${o.todo.id} is a ${offered}`;
    }
    // The quest's issue-evaluation process (11_cex2's Analyse and decide): its evaluation todo, the report as its input.
    if (categories.includes('issue-acceptance') && kind === 'issue') { return undefined; }
    // A standard run's or a release run's message-handling process (09_cex3): the queued-prompt work type of that run.
    if (kind === 'prompt' && categories.some((c) => RUN_PROMPT_CATEGORIES.includes(c))) { return undefined; }
    return `the process ${o.def.id} is no process the queue runs: its categories (${categories.join(', ') || 'none'}) name neither todo-execution, queued-prompt-execution, issue-acceptance, deployment nor a run's own category (${RUN_PROMPT_CATEGORIES.join(', ')}) with a fitting input`;
}

// ---- the todo's entry -----------------------------------------------------------------------------------------------

/** Whether `e` is the entry of `process` and `owner` (unset: the entry without an owner); entries are unique by both. */
function isEntry(e: TodoProcessEntry, process: string, owner?: string): boolean {
    return e.process === process && (e.owner || undefined) === (owner || undefined);
}

/** The entry of `process` and `owner` (unset: the entry without an owner) on a todo's `processes`, if any. */
export function entryOf(entries: readonly TodoProcessEntry[] | undefined, process: string, owner?: string): TodoProcessEntry | undefined {
    return (entries ?? []).find((e) => isEntry(e, process, owner));
}

/** `entries` with `entry` in place of the one of its process and owner (appended when new). */
export function withEntry(entries: readonly TodoProcessEntry[] | undefined, entry: TodoProcessEntry): TodoProcessEntry[] {
    const list = [...(entries ?? [])];
    const at = list.findIndex((e) => isEntry(e, entry.process, entry.owner));
    if (at >= 0) { list[at] = entry; } else { list.push(entry); }
    return list;
}

/** `entries` without the one of `process` and `owner`. */
export function withoutEntry(entries: readonly TodoProcessEntry[] | undefined, process: string, owner?: string): TodoProcessEntry[] {
    return (entries ?? []).filter((e) => !isEntry(e, process, owner));
}

/** An entry's stack and driver. */
export function entryStack(entry: TodoProcessEntry | undefined): StoredPosition | undefined {
    return entry?.position === undefined ? undefined : positionFromYaml(entry.position);
}

/** One move recorded in an entry's `history`: when, by whom, and how many moves the history keeps. */
/** Who moved a queued process (05_cex4, 07_cex4): the agent's turn, a deputy (the judge, the coordinator, the quest keeper), the user. */
export type ProcessMover = 'agent' | 'judge' | 'coordinator' | 'questKeeper' | 'user';

export interface EntryMove {
    at: string;
    by?: string;
    /** How many moves the history keeps; default {@link DEFAULT_FLOW_HISTORY_LIMIT}. */
    limit?: number;
}

/**
 * The entry with `levels` as its position, driven by `queuedBy` (unset: by nobody). With `move`, the new position is
 * recorded in the entry's `history` too.
 */
export function entryWith(entry: TodoProcessEntry, levels: readonly ProcessState[], queuedBy?: string, move?: EntryMove): TodoProcessEntry {
    const position = positionToYaml(levels, queuedBy ? { queuedBy } : {});
    if (!move) { return { ...entry, position }; }
    // A copy in the history: the same object twice would be written as a YAML anchor and its alias.
    return { ...entry, position, history: withEntryHistory(entry.history, { position: structuredClone(position), at: move.at, ...(move.by ? { by: move.by } : {}) }, move.limit) };
}

/** The entry with `status` (a state-only process's), the move recorded in its `history`. */
export function entryWithStatus(entry: TodoProcessEntry, status: string, move: EntryMove): TodoProcessEntry {
    return { ...entry, status, history: withEntryHistory(entry.history, { status, at: move.at, ...(move.by ? { by: move.by } : {}) }, move.limit) };
}

// ---- the between-prompts slot ---------------------------------------------------------------------------------------

/** What the slot reads of a queue item. */
export interface SlotItem {
    id: string;
    status: string;
    run?: string;
    queuedByItem?: string;
    processChild?: ProcessChild;
    message?: boolean;
    sendBetween?: boolean;
    /** A process item: it runs a process of its own. */
    process?: unknown;
}

const OPEN: readonly string[] = ['pending', 'staged', 'sending', 'todo-blocked', 'decision-needed', 'interrupted', 'waiting', 'retry'];

/** The open children of `item` (any position), in queue order. */
export function openChildren<T extends SlotItem>(items: readonly T[], item: Pick<SlotItem, 'id'>): T[] {
    return items.filter((i) => i.processChild?.item === item.id && OPEN.includes(i.status));
}

/** The children of `item` that failed (in error). */
export function failedChildren<T extends SlotItem>(items: readonly T[], item: Pick<SlotItem, 'id'>): T[] {
    return items.filter((i) => i.processChild?.item === item.id && i.status === 'error');
}

/**
 * The between-prompts slot of `item` after a prompt, in the order they run: the open children (pending), the
 * message items of the lane still to run (oldest first), and an item placed next (`sendBetween`).
 */
export function processSlot<T extends SlotItem>(items: readonly T[], item: T): Array<{ item: T; why: 'child' | 'message' | 'next' }> {
    const lane = normalizeRun(item.run ?? DEFAULT_RUN);
    // Another process item of the lane never takes the slot (qslotloop1): the running one holds it run-busy at once
    // (runBusyBy), so it would come straight back and the two would swap without end. It runs after this one.
    const inLane = (i: T) => i !== item && !i.process && normalizeRun(i.run ?? DEFAULT_RUN) === lane;
    const children = items.filter((i) => inLane(i) && i.processChild?.item === item.id && i.status === 'pending');
    const messages = items.filter((i) => inLane(i) && i.message && i.status === 'pending' && !children.includes(i));
    const next = items.find((i) => inLane(i) && i.sendBetween === true && i.status === 'pending' && !children.includes(i) && !messages.includes(i));
    return [
        ...children.map((i) => ({ item: i, why: 'child' as const })),
        ...messages.map((i) => ({ item: i, why: 'message' as const })),
        ...(next ? [{ item: next, why: 'next' as const }] : []),
    ];
}

/** The queue order with `entries` moved, in their order, directly in front of `item`. */
export function orderForSlot<T>(items: readonly T[], item: T, entries: readonly T[]): T[] {
    const rest = items.filter((i) => !entries.includes(i));
    const at = rest.indexOf(item);
    return at < 0 ? [...items] : [...rest.slice(0, at), ...entries, ...rest.slice(at)];
}

/** Another process item of `item`'s lane that has started and not finished: `item` waits for it (run-busy). */
export function runBusyBy<T extends SlotItem & { process?: QueuedProcess; processProgress?: ProcessProgress }>(items: readonly T[], item: T): T | undefined {
    const lane = normalizeRun(item.run ?? DEFAULT_RUN);
    return items.find((i) => i !== item && i.process && normalizeRun(i.run ?? DEFAULT_RUN) === lane
        && i.processProgress?.status === 'running' && (i.processProgress.prompts > 0 || !!i.processProgress.started) && OPEN.includes(i.status));
}

// ---- the PROCESS view -----------------------------------------------------------------------------------------------

/** A todo process driven by a process item, as the PROCESS view lists it (read-only, with Abort). */
export interface QueuedProcessRow {
    itemId: string;
    run: string;
    todo: string;
    process: string;
    /** Where the process stands (the todo's entry), e.g. `Work › Review`. */
    position: string;
    status: string;
    prompts: number;
    /** Why the item is held, when it is. */
    hold?: string;
}

/**
 * The rows of the open process items (not sent, not in error, not finished), in queue order. `positionOf` reads the
 * position text from the item's todo entry ('' when it is not started yet).
 */
export function queuedProcessRows(
    items: ReadonlyArray<{ id: string; status: string; run?: string; process?: QueuedProcess; processProgress?: ProcessProgress; processHold?: ProcessHold }>,
    positionOf: (item: { process: QueuedProcess }) => string,
): QueuedProcessRow[] {
    return items
        .filter((i) => i.process && !['sent', 'error'].includes(i.status) && i.processProgress?.status !== 'finished' && i.processProgress?.status !== 'aborted')
        .map((i) => ({
            itemId: i.id,
            run: normalizeRun(i.run ?? DEFAULT_RUN),
            todo: i.process!.todo,
            process: i.process!.id,
            position: positionOf({ process: i.process! }),
            status: i.status,
            prompts: i.processProgress?.prompts ?? 0,
            ...(i.processHold ? { hold: `${i.processHold.kind}: ${i.processHold.text}` } : {}),
        }));
}

/** The process an open process item of lane `run` runs (the first in queue order), if any: what the lane follows. */
export function laneProcess(items: ReadonlyArray<{ status: string; run?: string; process?: QueuedProcess; processProgress?: ProcessProgress }>, run: string): string | undefined {
    const lane = normalizeRun(run);
    return items.find((i) => i.process && normalizeRun(i.run ?? DEFAULT_RUN) === lane && OPEN.includes(i.status)
        && i.processProgress?.status !== 'finished' && i.processProgress?.status !== 'aborted')?.process?.id;
}
