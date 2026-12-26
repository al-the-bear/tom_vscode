/**
 * "Send between iterations" (src/utils/queueSendBetween.ts).
 *
 *   SB-1 a loop item: a todo walk (`prefix*`) or a counter above 1; a single run is not one
 *   SB-2 Send next means "between iterations" only for the pending item directly under a sending loop
 *   SB-3 marking: one mark at a time (marking another moves it); clicking a marked item unmarks it;
 *        an item not under a running loop is not marked
 *   SB-4 at the boundary: the marked pending item, only after an iteration went out and while more are
 *        left (a loop ending after this iteration sends nothing between: the marked item simply runs next)
 *   SB-5 the order: the marked item moves directly in front of the loop item, everything else stays
 *   SB-6 where Queue next puts an item of a run: directly under the run's sending item, in front of the run's first
 *        pending item when that comes earlier or nothing of the run is sending, after the run's last item when there
 *        is neither (the end of the queue for a run without items)
 *   SB-8 only the item's own run counts (nextpos1): another run's earlier pending items do not pull it in front of
 *        this run's sending loop; it lands directly under that loop and may go between its iterations
 *   SB-7 a GROUP item's walk (`group:<quest>/<id>`) is a loop, a TODO item (`todo:<quest>/<id>`) is not; the
 *        item that may go between is the next one of the loop's own run — sent items, chat sends and other
 *        runs' items between them do not count, an item of another run never goes between
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { isLoopItem, itemToSendBetween, nextQueuePosition, orderForBetween, runningLoopAbove, toggleSendBetween, type BetweenQueueItem } from '../queueSendBetween.js';

const items = (): BetweenQueueItem[] => [
    { id: 'done', status: 'sent' },
    { id: 'loop', status: 'sending', repeatCount: 'qr*' },
    { id: 'a', status: 'pending' },
    { id: 'b', status: 'pending' },
];

describe('send between iterations', () => {
    test('QUSEBE-1: loop items', () => {
        assert.equal(isLoopItem({ id: 'x', status: 'sending', repeatCount: 'qr*' }), true);
        assert.equal(isLoopItem({ id: 'x', status: 'sending', repeatCount: 3 }), true);
        assert.equal(isLoopItem({ id: 'x', status: 'sending', repeatCount: 'count', resolvedRepeatCount: 2 }), true);
        assert.equal(isLoopItem({ id: 'x', status: 'sending', repeatCount: 1 }), false);
        assert.equal(isLoopItem({ id: 'x', status: 'sending' }), false);
    });

    test('QUSEBE-2: only directly under a sending loop', () => {
        const q = items();
        assert.equal(runningLoopAbove(q, 'a')?.id, 'loop');
        assert.equal(runningLoopAbove(q, 'b'), undefined, 'not directly under');
        assert.equal(runningLoopAbove([{ id: 'one', status: 'sending', repeatCount: 1 }, { id: 'a', status: 'pending' }], 'a'), undefined, 'not a loop');
        assert.equal(runningLoopAbove([{ id: 'loop', status: 'pending', repeatCount: 3 }, { id: 'a', status: 'pending' }], 'a'), undefined, 'loop not running');
        assert.equal(runningLoopAbove([{ id: 'loop', status: 'sending', repeatCount: 3 }, { id: 'a', status: 'staged' }], 'a'), undefined, 'not pending');
    });

    test('QUSEBE-3: one mark at a time, toggled', () => {
        const q = items();
        assert.deepEqual(toggleSendBetween(q, 'a'), ['a']);
        assert.equal(q[2].sendBetween, true);
        assert.deepEqual(toggleSendBetween(q, 'a'), ['a'], 'a second click unmarks');
        assert.equal(q[2].sendBetween, undefined);
        assert.deepEqual(toggleSendBetween(q, 'b'), [], 'not under the loop');
        q[2].sendBetween = true;
        const moved = [{ id: 'l1', status: 'sending', repeatCount: 2 }, { id: 'x', status: 'pending' }, ...q];
        moved[1].sendBetween = undefined;
        assert.deepEqual(toggleSendBetween(moved, 'x'), ['a', 'x'], 'marking another moves the mark');
        assert.equal(moved.find((i) => i.id === 'a')!.sendBetween, undefined);
    });

    test('QUSEBE-4: the boundary', () => {
        const q = items();
        q[2].sendBetween = true;
        const loop = q[1];
        assert.equal(itemToSendBetween(q, loop, 1, true)?.id, 'a');
        assert.equal(itemToSendBetween(q, loop, 0, true), undefined, 'before the first iteration');
        assert.equal(itemToSendBetween(q, loop, 3, false), undefined, 'the loop ends: no yield');
        q[2].status = 'staged';
        assert.equal(itemToSendBetween(q, loop, 1, true), undefined, 'a marked item no longer pending');
    });

    test('QUSEBE-5: the order', () => {
        const q = items();
        assert.deepEqual(orderForBetween(q, q[1], q[2]).map((i) => i.id), ['done', 'a', 'loop', 'b']);
    });

    test('QUSEBE-6: where Queue next goes', () => {
        assert.equal(nextQueuePosition(items(), 'default'), 2, 'under the sending loop');
        assert.equal(nextQueuePosition([{ id: 's', status: 'staged' }, { id: 'p', status: 'pending' }, { id: 'x', status: 'sending' }], 'default'), 1, 'a pending item before the sending one goes first');
        assert.equal(nextQueuePosition([{ id: 's', status: 'staged' }, { id: 'p', status: 'pending' }], 'default'), 1, 'nothing sending: in front of the first pending');
        assert.equal(nextQueuePosition([{ id: 's', status: 'staged' }, { id: 'd', status: 'sent' }], 'default'), 2, 'neither: after the run\'s last item');
        assert.equal(nextQueuePosition([], 'default'), 0);
        assert.equal(nextQueuePosition([{ id: 'h', status: 'decision-needed' }, { id: 'p', status: 'pending' }], 'default'), 0, 'in front of a held item (pefix2a)');
        assert.equal(nextQueuePosition([{ id: 'x', status: 'sending' }, { id: 'h', status: 'todo-blocked' }], 'default'), 1, 'under the sending item, in front of the held one');
    });

    test('QUSEBE-8: only the item\'s own run counts', () => {
        // The d4rt case: two pending quest-keeper items early in the queue, the default run's walk sending later.
        const q: BetweenQueueItem[] = [
            { id: 'k1', status: 'pending', run: 'quest-keeper' },
            { id: 'k2', status: 'pending', run: 'quest-keeper' },
            { id: 'old', status: 'sent' },
            { id: 'walk', status: 'sending', repeatCount: '06k_addtest_extended*' },
            { id: 'after', status: 'pending' },
        ];
        const at = nextQueuePosition(q, 'default');
        assert.equal(at, 4, 'directly under the run\'s sending walk, not in front of the other run\'s pending items');
        const placed = [...q.slice(0, at), { id: 'new', status: 'pending' }, ...q.slice(at)];
        assert.equal(runningLoopAbove(placed, 'new')?.id, 'walk', 'it may go between the walk\'s iterations');
        assert.deepEqual(toggleSendBetween(placed, 'new'), ['new']);
        // Nothing of the run sending: in front of the run's first pending item, not the other run's.
        assert.equal(nextQueuePosition([{ id: 'k', status: 'pending', run: 'quest-keeper' }, { id: 's', status: 'staged' }, { id: 'p', status: 'pending' }], 'default'), 2);
        // A run without pending or sending items: after its last item, not at the end of the queue.
        assert.equal(nextQueuePosition([{ id: 's', status: 'staged', run: 'r2' }, { id: 'o', status: 'pending' }, { id: 'p', status: 'pending' }], 'r2'), 1);
        // An empty run: at the end of the queue.
        assert.equal(nextQueuePosition([{ id: 'o', status: 'sending' }, { id: 'p', status: 'pending' }], 'r3'), 2);
        // The run of a Proceed counts as the item's run.
        assert.equal(nextQueuePosition([{ id: 'k', status: 'pending', run: 'x' }, { id: 'w', status: 'sending', run: 'default', processRun: { run: 'x' }, repeatCount: 3 }], 'x'), 0, 'the Proceed\'s pending item comes first in run x');
    });

    test('QUSEBE-7: GROUP walks, and the loop of the item\'s own run', () => {
        assert.equal(isLoopItem({ id: 'g', status: 'sending', repeatCount: 'group:q1/grp7' }), true, 'a GROUP walk');
        assert.equal(isLoopItem({ id: 't', status: 'sending', repeatCount: 'todo:q1/t7' }), false, 'a TODO item runs one todo');
        const q: BetweenQueueItem[] = [
            { id: 'old', status: 'sent', run: 'r1' },
            { id: 'loop', status: 'sending', repeatCount: 'group:q1/grp7', run: 'r1' },
            { id: 'other', status: 'pending', run: 'r2' },
            { id: 'chat', status: 'chat-sent', run: 'r1' },
            { id: 'done', status: 'sent', run: 'r1' },
            { id: 'next', status: 'pending', run: 'r1' },
            { id: 'later', status: 'pending', run: 'r1' },
        ];
        assert.equal(runningLoopAbove(q, 'next')?.id, 'loop', 'the second item of run r1');
        assert.equal(runningLoopAbove(q, 'later'), undefined, 'not the next one of its run');
        assert.equal(runningLoopAbove(q, 'other'), undefined, 'another run has no loop running');
        assert.deepEqual(toggleSendBetween(q, 'next'), ['next']);
        assert.equal(toggleSendBetween(q, 'other').length, 0);
    });
});
