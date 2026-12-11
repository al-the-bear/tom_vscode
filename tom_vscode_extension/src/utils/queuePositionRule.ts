/**
 * The queue-position rule (collab_execution 02_cex2, caf IDEA-9): where a new item goes when no explicit `position`
 * is given.
 *
 * - **A process-move marker** goes to the end.
 * - **A done notification** (`notificationOf`) goes directly after the item it reports, and after the notifications
 *   of that item already there.
 * - **A message** goes to the front of its lane: before the lane's first item not yet sent, behind the messages already
 *   waiting there (arrival order, 07_cex2).
 * - **An item queued by a running item of the same lane** (`queuedByItem`) goes directly after it and after the items
 *   that turn already queued, before the lane's open process-move marker.
 * - **An item of a running Proceed** goes before that Proceed's marker (utils/processMoveMarker.ts markerInsertIndex).
 * - **Anything else** goes to the end — items for other lanes too.
 *
 * Answers an index to insert at, or -1 for the end. Pure.
 */

import { laneOf, type LaneItem } from './queueLanes';

/** What the rule reads of a queue item. */
export interface PositionItem extends LaneItem {
    /** The running item whose turn queued it. */
    queuedByItem?: string;
    /** A done notification: the item it reports. */
    notificationOf?: string;
    /** A message (02_cex2, 07_cex2). */
    message?: boolean;
}

/** Statuses of an item not yet sent: a message goes before the first of these in its lane. */
const NOT_YET_SENT: readonly string[] = ['pending', 'staged', 'todo-blocked', 'decision-needed', 'interrupted'];

/** An open process-move marker (not yet carried out). */
function isOpenMarker(item: PositionItem): boolean {
    return !!item.processMove && item.status !== 'sent' && item.status !== 'error';
}

/** Where the rule puts `item` among `items`; -1 = the end. `proceedMarkerIndex`: a running Proceed's marker (-1: none). */
export function queueInsertIndex<T extends PositionItem>(
    items: readonly T[],
    item: T,
    opts: { message?: boolean; proceedMarkerIndex?: number } = {},
): number {
    if (item.processMove) { return -1; }
    const lane = laneOf(item);
    if (item.notificationOf) {
        const at = items.findIndex((i) => i.id === item.notificationOf);
        if (at < 0) { return -1; }
        let last = at;
        for (let j = at + 1; j < items.length; j++) {
            if (items[j].notificationOf === item.notificationOf) { last = j; }
        }
        return last + 1;
    }
    if (opts.message) {
        return items.findIndex((i) => laneOf(i) === lane && NOT_YET_SENT.includes(i.status) && !i.processMove && !i.message);
    }
    if (item.queuedByItem) {
        const at = items.findIndex((i) => i.id === item.queuedByItem);
        if (at >= 0 && items[at].status === 'sending' && laneOf(items[at]) === lane) {
            let last = at;
            for (let j = at + 1; j < items.length; j++) {
                if (items[j].queuedByItem === item.queuedByItem && laneOf(items[j]) === lane) { last = j; }
            }
            const marker = items.findIndex((i, j) => j > at && isOpenMarker(i) && laneOf(i) === lane);
            return marker >= 0 && marker <= last + 1 ? marker : last + 1;
        }
    }
    return opts.proceedMarkerIndex ?? -1;
}
