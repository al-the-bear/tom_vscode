/**
 * The lanes of the prompt queue: every run is its own lane (`default` the
 * quest's own; an item without a run belongs to `default`). A run is a lane —
 * its queue, its queue settings, its sessions (`<session>@<run>`) and its role
 * (utils/processRuns.ts: the standard runs and the release lanes).
 *
 * - one item sends per lane at a time; the lanes send in parallel;
 * - a lane takes its items in queue order: its first pending item is its
 *   next one, and when that one cannot start the lane waits (never skips
 *   ahead), so a run's process-move marker still runs after its step's items;
 * - an item held at its todo ({@link HELD_LANE_STATUSES}: blocked, waiting for
 *   decisions) is its lane's next item too: the lane waits until it is
 *   released, so a later item never runs before it (todos queued in order of
 *   their dependencies stay in that order). An item placed *in front of* it
 *   ({@link itemsAheadOfHeld}) runs meanwhile; the held item is the head again
 *   once those are done (the manager then runs its gate again, pefix2a);
 * - a held run (Pause per run) starts nothing; its sending item stops before
 *   its next prompt, as with auto-send off;
 * - two prompts never share a conversation: an item does not start while
 *   another sending item runs in its session;
 * - chat sends (`chat` items) are outside the lanes: they never send through
 *   the queue.
 *
 * Pure: the manager supplies each item's transport session.
 */

import { DEFAULT_RUN, normalizeRun } from './processRuns';

/** Statuses of an item held at its todo: it stays its lane's next item, the lane waits behind it. */
export const HELD_LANE_STATUSES: readonly string[] = ['todo-blocked', 'decision-needed'];

/** Statuses of an item that stands in front of a held item and runs before it. */
const AHEAD_STATUSES: readonly string[] = ['pending', 'sending', 'interrupted'];

/**
 * The items standing in front of the first held item of each lane (queue order: before it, pending, sending or
 * interrupted), by the held item's id; a held item with none is not listed. Those run while it is held; it is
 * its lane's head again once they are done. Only a lane's first held item counts: the lane waits there
 * ({@link pickLaneStarts}), so an item behind it stands in front of nothing, even when a later held item follows.
 */
export function itemsAheadOfHeld<T extends LaneItem>(items: readonly T[]): Map<string, T[]> {
    const out = new Map<string, T[]>();
    const lanesHeld = new Set<string>();
    items.forEach((held, at) => {
        if (!HELD_LANE_STATUSES.includes(held.status)) { return; }
        const lane = laneOf(held);
        if (lanesHeld.has(lane)) { return; }
        lanesHeld.add(lane);
        const ahead = items.slice(0, at).filter((i) => AHEAD_STATUSES.includes(i.status) && laneOf(i) === lane);
        if (ahead.length) { out.set(held.id, ahead); }
    });
    return out;
}

/** The ids of the items that stand in front of a held item of their lane ({@link itemsAheadOfHeld}). */
export function aheadOfHeldIds(items: readonly LaneItem[]): Set<string> {
    return new Set([...itemsAheadOfHeld(items).values()].flat().map((i) => i.id));
}

/** What the lane rules need of a queue item. */
export interface LaneItem {
    id: string;
    status: string;
    run?: string;
    processRun?: { run?: string };
    processMove?: unknown;
    /** A control item (src/utils/queueControlItems.ts): it sends no prompt either. */
    control?: unknown;
}

export interface LaneOptions {
    /** The held runs (Pause per run). */
    heldRuns: readonly string[];
}

/** The run an item belongs to: its Proceed's, else its own, else `default`. */
export function itemRun(item: LaneItem): string {
    return normalizeRun(item.processRun?.run ?? item.run ?? DEFAULT_RUN);
}

/** The lane of `item`: its run. */
export function laneOf(item: LaneItem): string {
    return itemRun(item);
}

/** Whether the run of `item` is held (Pause per run). */
export function isLaneHeld(item: LaneItem, opts: LaneOptions): boolean {
    return opts.heldRuns.includes(itemRun(item));
}

/** The item sending in `lane`, if any. */
export function laneSendingItem<T extends LaneItem>(items: readonly T[], lane: string): T | undefined {
    return items.find((i) => i.status === 'sending' && laneOf(i) === lane);
}

/** How an item would run: its session. */
export type LaneTarget = { session: string };

/**
 * Why `item` cannot start now beside the items already sending (and those
 * chosen to start in the same pass), or undefined when it can: a lane is busy
 * while its own item sends, a session while any item sends in it.
 */
export function laneConflict<T extends LaneItem>(
    item: T,
    sending: readonly T[],
    opts: LaneOptions,
    targetOf: (item: T) => LaneTarget,
): string | undefined {
    const lane = laneOf(item);
    const sameLane = sending.find((s) => s.id !== item.id && laneOf(s) === lane);
    if (sameLane) { return `run ${lane} is sending ${sameLane.id}`; }
    // A control item (a process-move marker too) sends no prompt: no session, no transport.
    if (item.processMove || item.control) { return undefined; }
    const target = targetOf(item);
    for (const s of sending) {
        if (s.id === item.id || s.processMove || s.control) { continue; }
        const other = targetOf(s);
        if (target.session === other.session) {
            return `session ${target.session} is busy with ${s.id}`;
        }
    }
    return undefined;
}

/**
 * The items to start now, in queue order: per lane its first pending item,
 * when its lane is free, its run not held and it conflicts with nothing
 * sending or chosen before it. A held item ({@link HELD_LANE_STATUSES}) before
 * it takes the lane's turn: the lane starts nothing.
 */
export function pickLaneStarts<T extends LaneItem>(
    items: readonly T[],
    opts: LaneOptions,
    targetOf: (item: T) => LaneTarget,
): T[] {
    const busy: T[] = items.filter((i) => i.status === 'sending');
    const seenLanes = new Set<string>();
    const starts: T[] = [];
    for (const item of items) {
        const held = HELD_LANE_STATUSES.includes(item.status);
        if (item.status !== 'pending' && !held) { continue; }
        const lane = laneOf(item);
        if (seenLanes.has(lane)) { continue; }
        // Held at its todo: the lane's next item all the same — nothing after it starts.
        if (held) { seenLanes.add(lane); continue; }
        // The lane's next item: whether it starts or not, the lane's later items wait for it.
        seenLanes.add(lane);
        if (isLaneHeld(item, opts)) { continue; }
        if (laneConflict(item, busy, opts, targetOf)) { continue; }
        starts.push(item);
        busy.push(item);
    }
    return starts;
}

/** One lane as the queue editor shows it. */
export interface LaneSummary {
    run: string;
    sending: number;
    pending: number;
    held: boolean;
}

/** The lanes of the queue (`default` first, then by name), with what each holds. */
export function laneSummaries(items: readonly LaneItem[], runs: readonly string[], opts: LaneOptions): LaneSummary[] {
    const names = new Set<string>([DEFAULT_RUN, ...runs.map(normalizeRun), ...opts.heldRuns]);
    for (const item of items) {
        if (item.status === 'sending' || item.status === 'pending') { names.add(itemRun(item)); }
    }
    const ordered = [...names].sort((a, b) => Number(b === DEFAULT_RUN) - Number(a === DEFAULT_RUN) || a.localeCompare(b));
    return ordered.map((run) => ({
        run,
        sending: items.filter((i) => i.status === 'sending' && itemRun(i) === run).length,
        pending: items.filter((i) => i.status === 'pending' && itemRun(i) === run).length,
        held: opts.heldRuns.includes(run),
    }));
}
