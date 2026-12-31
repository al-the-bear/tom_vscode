/**
 * Moving a queue item one place up or down, as the queue editor shows it.
 *
 * The editor groups the items by status (media/shared/queueEntryUtils.js
 * statusSortRank: the held states first, then sending, pending, staged, the
 * sent history) and keeps the queue's own order inside a group. One step up or
 * down therefore means: past the nearest item *of the same status* in that
 * direction — not past its neighbour in the queue's array, which is often an
 * item of another group (a sent item between pending ones), so swapping with
 * it changed nothing the user could see.
 */

/**
 * The index of the item `items[index]` changes places with when it moves one
 * step `direction`: the nearest item of the same move group that way; -1 when
 * there is none (it is first / last of its group already).
 *
 * With `laneOf`, only items of its own lane (its run) count, and moving up
 * stops at an item of its lane that is sending: the running item is never
 * overtaken (rmcfollow17).
 */
export function queueMoveTarget<T extends { status: string }>(items: ReadonlyArray<T>, index: number, direction: 'up' | 'down', laneOf?: (item: T) => string): number {
    const item = items[index];
    if (item === undefined) { return -1; }
    const group = moveGroup(item.status);
    const lane = laneOf?.(item);
    const step = direction === 'up' ? -1 : 1;
    for (let i = index + step; i >= 0 && i < items.length; i += step) {
        if (laneOf && laneOf(items[i]) !== lane) { continue; }
        if (laneOf && direction === 'up' && isRunning(items[i].status)) { return -1; }
        if (moveGroup(items[i].status) === group) { return i; }
    }
    return -1;
}

/** An item running in its lane: sending a prompt, or a chat send. */
function isRunning(status: string): boolean {
    return status === 'sending' || status === 'chat';
}

/**
 * The group an item moves within: its status, except that a pending item and an item held at its todo
 * (`todo-blocked`, `decision-needed`) are one group — a pending item moves up in front of a held item, which
 * then runs after it (pefix2a).
 */
function moveGroup(status: string): string {
    return status === 'pending' || status === 'todo-blocked' || status === 'decision-needed' ? 'pending-or-held' : status;
}
