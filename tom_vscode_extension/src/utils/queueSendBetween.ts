/**
 * "Send between iterations": a pending item sent between two iterations of a
 * running loop.
 *
 * A queue item that repeats its main prompt (a counter `repeatCount` above 1,
 * a `<prefix>*` todo walk or a GROUP item's walk over a group's members) holds
 * its run's lane until the loop ends. The queue editor's Send next button, on
 * the pending item that comes next in the same run after such a running loop
 * (the second item of the run's queue; sent items and chat sends between them
 * do not count), marks it instead (`sendBetween`). When the loop has finished an
 * iteration and would dispatch the next, it steps aside: the marked item moves
 * in front of it and is sent, and the loop item (back to pending, its counters
 * kept) resumes with its next iteration after it. At most one item is marked.
 *
 * The rules, over a minimal item shape; the queue manager applies them.
 * vscode-free.
 */

import { parseTodoWalk } from './queueStep3Utils';
import { itemRun } from './queueLanes';

/** What the rules need of a queue item. */
export interface BetweenQueueItem {
    id: string;
    status: string;
    run?: string;
    processRun?: { run?: string };
    repeatCount?: number | string;
    resolvedRepeatCount?: number;
    sendBetween?: boolean;
}

/** The item repeats its main prompt: a `<prefix>*` walk, a GROUP item's walk, or a counter above 1 (a TODO item runs one todo). */
export function isLoopItem(item: BetweenQueueItem): boolean {
    const walk = parseTodoWalk(item.repeatCount);
    if (walk) { return walk.kind !== 'todo'; }
    const n = typeof item.resolvedRepeatCount === 'number' ? item.resolvedRepeatCount : Number(item.repeatCount);
    return Number.isFinite(n) && n > 1;
}

/** Statuses that are over: they are not part of a run's queue order any more. */
const FINISHED = ['sent', 'chat', 'chat-sent'];

/**
 * The running loop item `id` comes next after in its run, or undefined: Send
 * next means "send between iterations" only for a pending item that directly
 * follows a sending loop of the same run (finished items and other runs' items
 * between them do not count).
 */
export function runningLoopAbove(items: readonly BetweenQueueItem[], id: string): BetweenQueueItem | undefined {
    const target = items.find((i) => i.id === id);
    if (!target || target.status !== 'pending') { return undefined; }
    const run = itemRun(target);
    const lane = items.filter((i) => i === target || (itemRun(i) === run && !FINISHED.includes(i.status)));
    const at = lane.indexOf(target);
    if (at <= 0) { return undefined; }
    const above = lane[at - 1];
    return above.status === 'sending' && isLoopItem(above) ? above : undefined;
}

/**
 * Mark (or, when it is marked, unmark) `id` to be sent between iterations.
 * Answers the ids whose mark changed; [] when `id` is not under a running
 * loop. Marking one clears any other mark.
 */
export function toggleSendBetween(items: BetweenQueueItem[], id: string): string[] {
    const target = items.find((i) => i.id === id);
    if (!target) { return []; }
    if (target.sendBetween) {
        target.sendBetween = undefined;
        return [id];
    }
    if (!runningLoopAbove(items, id)) { return []; }
    const changed: string[] = [];
    for (const i of items) {
        if (i.sendBetween && i.id !== id) { i.sendBetween = undefined; changed.push(i.id); }
    }
    target.sendBetween = true;
    changed.push(id);
    return changed;
}

/**
 * At a loop's iteration boundary: the marked item to send now, or undefined.
 * Only when at least one iteration went out (`sentIterations`) and more are
 * left (`moreLeft`); the loop item itself never counts.
 */
export function itemToSendBetween<T extends BetweenQueueItem>(
    items: readonly T[],
    loop: T,
    sentIterations: number,
    moreLeft: boolean,
): T | undefined {
    if (sentIterations < 1 || !moreLeft) { return undefined; }
    return items.find((i) => i.sendBetween === true && i.status === 'pending' && i.id !== loop.id);
}

/** The queue order with `between` moved directly in front of `loop`. */
export function orderForBetween<T extends BetweenQueueItem>(items: readonly T[], loop: T, between: T): T[] {
    const rest = items.filter((i) => i !== between);
    const at = rest.indexOf(loop);
    return at < 0 ? [...items] : [...rest.slice(0, at), between, ...rest.slice(at)];
}

/** Statuses a new item at the top does not go in front of: the item running (also one waiting in an ask) and the finished. */
const NOT_OVERTAKEN_AT_TOP = ['sending', 'interrupted', ...FINISHED];

/**
 * Where "Queue on top" puts a new item of run `run` (vscimpb181): the front of that run's queue — in front of its
 * first item still waiting (pending, staged, held, in error), behind the item it is running, which goes on with its
 * iterations (unlike Queue next, which goes between them). Undefined when the run has no waiting item: the item goes
 * where a new item of the run goes anyway (the end of its queue).
 */
export function topQueuePosition(items: readonly BetweenQueueItem[], run: string): number | undefined {
    const at = items.findIndex((i) => itemRun(i) === run && !NOT_OVERTAKEN_AT_TOP.includes(i.status));
    return at < 0 ? undefined : at;
}

/**
 * Where "Queue next" puts a new item of run `run` so it is the next one that run sends. Only the run's own items count
 * (another run's pending items earlier in the queue never pull it in front of this run's loop): directly under the
 * run's sending item (where Send next would move it, and where "send between iterations" applies when that item is a
 * loop), or in front of the run's first pending or held item when that comes earlier or nothing of the run is sending;
 * after the run's last item when there is neither (the end of the queue when the run has no item).
 */
export function nextQueuePosition(items: readonly BetweenQueueItem[], run: string): number {
    const ofRun = (i: BetweenQueueItem): boolean => itemRun(i) === run;
    const sending = items.findIndex((i) => ofRun(i) && i.status === 'sending');
    // A held item (todo-blocked, decision-needed) is overtaken like a pending one: the new item runs first (pefix2a).
    const firstPending = items.findIndex((i) => ofRun(i) && (i.status === 'pending' || i.status === 'todo-blocked' || i.status === 'decision-needed'));
    if (sending >= 0 && (firstPending < 0 || firstPending > sending)) { return sending + 1; }
    if (firstPending >= 0) { return firstPending; }
    let last = -1;
    items.forEach((i, n) => { if (ofRun(i)) { last = n; } });
    return last < 0 ? items.length : last + 1;
}
