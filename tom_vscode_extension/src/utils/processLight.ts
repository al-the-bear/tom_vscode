/**
 * The light of a todo process (release_cycles 02b_rcy3): what it is doing, from its entry, its queue items and the
 * lane's other items — the PROCESS view's picker and header, the Prompt Queue editor's items, the todo panel's badge
 * and the status bar show it. The most specific wins:
 *
 *   needs you > error > running > waiting > idle
 *
 * - **needs you:** one of its items has an open ask, waits on its todo's decisions (`decision-needed`) or is a process
 *   item held for the user; or no item of it is queued and its position is the user's — a decision, a user action, a
 *   review step (a position that puts documents in front of the user);
 * - **error:** one of its items failed (`error`), or the step's process-move marker is held after a failed item;
 * - **running:** one of its items is sending;
 * - **waiting:** its items are queued, behind `ahead` items of other todos in its lane;
 * - **idle:** no item of it is queued: its next step waits for Proceed.
 *
 * Its text is the position text and the light (`Phase #1 › Step #2 · running`). vscode-free and pure.
 */

import { itemRun } from './queueLanes';
import { normalizeRun } from './processRuns';
import { positionDocuments } from './processDocuments';
import { userActionConfirmation } from './processActionPrompt';
import type { ProcessDefinition, ProcessState } from './processDefinition';

export type ProcessLight = 'needs-you' | 'error' | 'running' | 'waiting' | 'idle';

/** The lights, the most specific first. */
export const PROCESS_LIGHTS: readonly ProcessLight[] = ['needs-you', 'error', 'running', 'waiting', 'idle'];

/** How each light reads. */
/* eslint-disable @typescript-eslint/naming-convention -- the light ids are kebab-case keys */
export const PROCESS_LIGHT_LABEL: Readonly<Record<ProcessLight, string>> = {
    'needs-you': 'needs you', error: 'error', running: 'running', waiting: 'waiting', idle: 'idle',
};
/* eslint-enable @typescript-eslint/naming-convention */

/** A queue item, as far as the light reads it (QueuedPrompt's fields). */
export interface LightQueueItem {
    id: string;
    status: string;
    run?: string;
    processRun?: { quest?: string; todoId?: string; process?: string; owner?: string; run?: string };
    /** A process item (04_cex4): its process and its todo (`<quest>/<id>` or `<id>`). */
    process?: { id: string; todo: string };
    /** A step's child of a process item. */
    processChild?: { item: string };
    /** A process-move marker: never sent. */
    processMove?: unknown;
    /** A control item: never sent. */
    control?: unknown;
    processHold?: { kind: string; text?: string };
    originalText?: string;
    sentAt?: string;
    lastDispatched?: { kind: string };
}

/** A todo process: its todo and its entry (process, owner) and the lane its items go to. */
export interface TodoProcessRef {
    quest: string;
    todoId: string;
    process: string;
    owner?: string;
    /** Its lane (`default` when the entry names none). */
    run: string;
}

/** Statuses of an item whose turn is out. */
const ACTIVE = new Set(['sending', 'waiting', 'retry']);
/** Statuses of an item waiting to be sent (or held on the way). */
const QUEUED = new Set(['staged', 'pending', 'todo-blocked', 'decision-needed', 'interrupted']);
/** Process holds the user resolves. */
const USER_HOLDS = new Set(['ask-user', 'decision-needed', 'needs-attention', 'child-failed']);

/** Whether `item` is a marker or a control item (never sent to a model). */
function isMarker(item: LightQueueItem): boolean {
    return item.processMove !== undefined || item.control !== undefined;
}

/** Whether a todo reference (`<id>` or `<quest>/<id>`) names todo `id` of `quest`. */
function namesTodo(ref: string, quest: string, id: string): boolean {
    return ref === id || ref === `${quest}/${id}`;
}

/**
 * Whether `item` is one of the todo process's own: its `processRun` names the todo (and the process, when it names
 * one), or it is a process item of the process on the todo. A step's children are found by {@link itemsOfTodoProcess}.
 */
export function isItemOfTodoProcess(item: LightQueueItem, ref: Pick<TodoProcessRef, 'quest' | 'todoId' | 'process' | 'owner'>): boolean {
    const pr = item.processRun;
    if (pr?.todoId && (pr.quest === undefined || pr.quest === ref.quest) && namesTodo(pr.todoId, ref.quest, ref.todoId)) {
        return (!pr.process || pr.process === ref.process) && (pr.owner ?? '') === (ref.owner ?? '');
    }
    return !!item.process && item.process.id === ref.process && namesTodo(item.process.todo, ref.quest, ref.todoId);
}

/** The todo process's items in queue order, a process item's children with it. */
export function itemsOfTodoProcess<T extends LightQueueItem>(items: readonly T[], ref: Pick<TodoProcessRef, 'quest' | 'todoId' | 'process' | 'owner'>): T[] {
    const own = new Set(items.filter((i) => isItemOfTodoProcess(i, ref)).map((i) => i.id));
    return items.filter((i) => own.has(i.id) || (!!i.processChild && own.has(i.processChild.item)));
}

/** The stage an item is at: `pre-prompt`, `main`, `follow-up`, a walk's `stage` (walkstages1); '' when none was sent yet. */
export function itemStage(item: Pick<LightQueueItem, 'lastDispatched'>): '' | 'pre-prompt' | 'main' | 'follow-up' | 'stage' {
    switch (item.lastDispatched?.kind) {
        case 'prePrompt': return 'pre-prompt';
        case 'main': return 'main';
        case 'followUp': return 'follow-up';
        case 'walkStage': return 'stage';
        default: return '';
    }
}

/** Whether a position is the user's: a decision, a user action, a review step (documents in front of the user). */
export function userPosition(def: ProcessDefinition | null | undefined, state: ProcessState): boolean {
    if (!def || !state.process || state.completed) { return false; }
    if (state.decision || state.nestedEnded) { return true; }
    if (userActionConfirmation(def, state)) { return true; }
    return positionDocuments(def, state).length > 0;
}

/** How many items of other todos are before the todo process's first queued item in its lane (sending or pending ones). */
export function itemsAhead(items: readonly LightQueueItem[], ref: TodoProcessRef): number {
    const lane = normalizeRun(ref.run);
    const own = new Set(itemsOfTodoProcess(items, ref).map((i) => i.id));
    let ahead = 0;
    for (const i of items) {
        if (own.has(i.id)) {
            if (QUEUED.has(i.status) && !isMarker(i)) { return ahead; }
            continue;
        }
        if (itemRun(i) !== lane || isMarker(i)) { continue; }
        if (ACTIVE.has(i.status) || i.status === 'pending') { ahead++; }
    }
    return 0;
}

export interface ProcessLightInput {
    ref: TodoProcessRef;
    /** Every queue item of the window, in queue order. */
    items: readonly LightQueueItem[];
    /** Whether the position is the user's ({@link userPosition}). */
    userStep: boolean;
    /** The items with an open ask (question, picker, approval, MD Browser ask). */
    askItemIds?: Iterable<string>;
    /** The step's process-move marker is held after a failed item. */
    markerHeld?: boolean;
}

export interface ProcessLightResult {
    light: ProcessLight;
    /** What it is about: the item sending, the failed one, the ask, how many are ahead. */
    detail: string;
    /** Items of other todos before its first queued one (waiting). */
    ahead: number;
    /** Its item sending, when one is. */
    sending?: LightQueueItem;
    /** Its items not sent yet (markers left out). */
    queued: number;
}

function firstLine(text: string | undefined, max = 60): string {
    const line = (text ?? '').split('\n').find((l) => l.trim())?.trim() ?? '';
    return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** The light of a todo process. */
export function processLight(input: ProcessLightInput): ProcessLightResult {
    const own = itemsOfTodoProcess(input.items, input.ref).filter((i) => i.status !== 'sent');
    const prompts = own.filter((i) => !isMarker(i));
    const asks = new Set(input.askItemIds ?? []);
    const queued = prompts.filter((i) => QUEUED.has(i.status) || ACTIVE.has(i.status)).length;
    const sending = prompts.find((i) => ACTIVE.has(i.status));
    const ahead = sending ? 0 : itemsAhead(input.items, input.ref);
    const base = { ahead, queued, ...(sending ? { sending } : {}) };

    const asking = own.find((i) => asks.has(i.id) || i.status === 'decision-needed' || (i.processHold && USER_HOLDS.has(i.processHold.kind)));
    if (asking) {
        const what = asks.has(asking.id) ? 'an open question' : asking.status === 'decision-needed' ? 'its todo\'s decisions' : `${asking.processHold?.kind}: ${firstLine(asking.processHold?.text)}`;
        return { light: 'needs-you', detail: `${asking.id} waits for you — ${what}`, ...base };
    }
    if (!queued && input.userStep) { return { light: 'needs-you', detail: 'the step is yours: Proceed decides or confirms it', ...base }; }
    const failed = own.find((i) => i.status === 'error');
    if (failed || input.markerHeld) {
        return { light: 'error', detail: failed ? `${failed.id} failed — see the queue` : 'an item of the step failed — see the queue', ...base };
    }
    if (sending) { return { light: 'running', detail: firstLine(sending.originalText) || sending.id, ...base }; }
    if (queued) {
        return { light: 'waiting', detail: ahead ? `waiting in lane ${normalizeRun(input.ref.run)}, ${ahead} item${ahead === 1 ? '' : 's'} ahead` : `${queued} item${queued === 1 ? '' : 's'} queued`, ...base };
    }
    return { light: 'idle', detail: 'no item queued: the next step waits for Proceed', ...base };
}

/** The text of a todo process: its position text and its light. */
export function processLightText(positionText: string, light: ProcessLight): string {
    return `${positionText || 'no position'} · ${PROCESS_LIGHT_LABEL[light]}`;
}

/** One item of a todo process in its lane, as the PROCESS view's lane part lists it. */
export interface LaneItemOfProcess<T extends LightQueueItem = LightQueueItem> {
    item: T;
    stage: '' | 'pre-prompt' | 'main' | 'follow-up' | 'stage';
    /** Items of other todos before it in the lane, sending or pending (0 for a sending or sent item). */
    ahead: number;
}

/** The todo process's items in its lane (staged, pending, sending, sent; markers left out), each with how many are ahead. */
export function laneItemsOfTodoProcess<T extends LightQueueItem>(items: readonly T[], ref: TodoProcessRef): Array<LaneItemOfProcess<T>> {
    const lane = normalizeRun(ref.run);
    const own = new Set(itemsOfTodoProcess(items, ref).map((i) => i.id));
    const out: Array<LaneItemOfProcess<T>> = [];
    let others = 0;
    for (const i of items) {
        if (itemRun(i) !== lane || isMarker(i)) { continue; }
        if (!own.has(i.id)) {
            if (ACTIVE.has(i.status) || i.status === 'pending') { others++; }
            continue;
        }
        const waits = QUEUED.has(i.status);
        out.push({ item: i, stage: itemStage(i), ahead: waits ? others : 0 });
    }
    return out;
}
