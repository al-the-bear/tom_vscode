/**
 * The lanes of the prompt queue (src/utils/queueLanes.ts): every run is its own lane (02_cex1; the single-lane
 * mode of the former Queue per run setting is gone).
 *
 *   QL-1 an item's run: its Proceed's, else its own, else `default`; its lane is its run
 *   QL-2 a lane is busy while its own item sends ("run <r> is sending"); an idle lane with a free session starts
 *   QL-3 per lane its first pending item, in queue order; a lane whose first item cannot start waits (its later
 *        items do not jump ahead); a busy lane starts nothing; another lane starts beside it
 *   QL-4 two prompts never share a conversation — an item in a session another sending item runs in waits, a
 *        process-move marker conflicts with nothing
 *   QL-5 a held run starts nothing
 *   QL-6 the lane summaries: `default` first, every run of the quest and of the items, sending / pending / held
 *   QL-7 an item held at its todo (todo-blocked, decision-needed) is its lane's next item: nothing after it in its
 *        lane starts; other lanes go on; staged and sent items are passed as before
 *   QL-8 (pefix2a) an item placed in front of a held item starts; itemsAheadOfHeld / aheadOfHeldIds name the
 *        pending, sending and interrupted items before a held item of its lane (not staged or sent ones, not other
 *        lanes)
 *   QL-9 only the items in front of a lane's FIRST held item run first: an item behind one held item is not "in
 *        front" of a later one (two blocked walks with pending walks between them); the extension's rule, its
 *        webview twin (media/shared/queueEntryUtils.js) and pickLaneStarts agree
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';

import {
    aheadOfHeldIds, isLaneHeld, itemsAheadOfHeld, itemRun, laneConflict, laneOf, laneSummaries, pickLaneStarts,
    type LaneItem, type LaneTarget,
} from '../queueLanes';

type It = LaneItem & { session?: string };
const it = (id: string, status: string, run?: string, extra: Partial<It> = {}): It => ({ id, status, ...(run ? { run } : {}), ...extra });
const target = (i: It): LaneTarget => ({ session: i.session ?? `s-${i.id}` });
const on = { heldRuns: [] as string[] };
const ids = (items: It[]): string[] => items.map((i) => i.id);

describe('queue lanes', () => {
    test('QL-1: run and lane', () => {
        assert.equal(itemRun(it('a', 'pending')), 'default');
        assert.equal(itemRun(it('a', 'pending', 'chg1')), 'chg1');
        assert.equal(itemRun(it('a', 'pending', 'chg1', { processRun: { run: 'chg2' } })), 'chg2', 'the Proceed\'s run first');
        assert.equal(laneOf(it('a', 'pending', 'chg1')), 'chg1');
        assert.equal(laneOf(it('a', 'pending')), 'default');
    });

    test('QL-2: a busy lane, an idle lane', () => {
        const items = [it('a', 'pending', 'r1'), it('b', 'pending', 'r2')];
        assert.deepEqual(ids(pickLaneStarts([it('x', 'sending', 'r9'), ...items], on, target)), ['a', 'b'], 'another run sending stops nothing');
        assert.match(laneConflict(items[1], [it('x', 'sending', 'r2')], on, target) ?? '', /run r2 is sending x/);
        assert.equal(laneConflict(items[1], [it('x', 'sending', 'r9')], on, target), undefined);
    });

    test('QL-3: on — one per lane, each lane in order', () => {
        const items = [it('a1', 'pending', 'r1'), it('b1', 'pending', 'r2'), it('a2', 'pending', 'r1'), it('c1', 'pending')];
        assert.deepEqual(ids(pickLaneStarts(items, on, target)), ['a1', 'b1', 'c1'], 'r1, r2 and default; a2 waits behind a1');
        const busy = [it('a0', 'sending', 'r1'), ...items];
        assert.deepEqual(ids(pickLaneStarts(busy, on, target)), ['b1', 'c1'], 'r1 is sending: its items wait, the others go');
        // r1's first item cannot start (its session is taken): r1's later item does not jump ahead.
        const blocked = [it('z', 'sending', 'r2', { session: 'shared' }), it('a1', 'pending', 'r1', { session: 'shared' }), it('a2', 'pending', 'r1')];
        assert.deepEqual(ids(pickLaneStarts(blocked, on, target)), []);
    });

    test('QL-4: on — sessions', () => {
        const sameSession = [it('a', 'pending', 'r1', { session: 'work' }), it('b', 'pending', 'r2', { session: 'work' })];
        assert.deepEqual(ids(pickLaneStarts(sameSession, on, target)), ['a'], 'b waits for session work');
        assert.match(laneConflict(sameSession[1], [it('a', 'sending', 'r1', { session: 'work' })], on, target) ?? '', /session work is busy with a/);
        const three = [it('a', 'pending', 'r1', { session: 'work' }), it('b', 'pending', 'r2', { session: 'work' }), it('c', 'pending', 'r3')];
        assert.deepEqual(ids(pickLaneStarts(three, on, target)), ['a', 'c'], 'one item per session at a time');
        const marker = it('m', 'pending', 'r2', { processMove: { to: 'next' }, session: 'work' });
        assert.deepEqual(ids(pickLaneStarts([it('a', 'sending', 'r1', { session: 'work' }), marker], on, target)), ['m'], 'a marker sends no prompt');
    });

    test('QL-5: on — a held run', () => {
        const items = [it('a', 'pending', 'r1'), it('b', 'pending', 'r2')];
        const held = { heldRuns: ['r1'] };
        assert.deepEqual(ids(pickLaneStarts(items, held, target)), ['b']);
        assert.equal(isLaneHeld(items[0], held), true);
        assert.equal(isLaneHeld(items[1], held), false);
    });

    test('QL-6: the lane summaries', () => {
        const items = [it('a', 'sending', 'r2'), it('b', 'pending', 'r2'), it('c', 'pending'), it('d', 'sent', 'r9'), it('e', 'pending', 'r3')];
        assert.deepEqual(laneSummaries(items, ['default', 'r1', 'r2'], { heldRuns: ['r1'] }), [
            { run: 'default', sending: 0, pending: 1, held: false },
            { run: 'r1', sending: 0, pending: 0, held: true },
            { run: 'r2', sending: 1, pending: 1, held: false },
            { run: 'r3', sending: 0, pending: 1, held: false },
        ]);
    });

    test('QL-7: a held item keeps its lane waiting', () => {
        for (const held of ['todo-blocked', 'decision-needed']) {
            const items = [it('a', 'sent', 'r1'), it('b', held, 'r1'), it('c', 'pending', 'r1'), it('d', 'staged', 'r2'), it('e', 'pending', 'r2')];
            assert.deepEqual(ids(pickLaneStarts(items, on, target)), ['e'], `${held}: r1 waits behind b, r2 goes on`);
        }
    });

    test('QL-8: in front of a held item', () => {
        const items = [it('x', 'staged', 'r1'), it('a', 'pending', 'r1'), it('o', 'pending', 'r2'), it('b', 'decision-needed', 'r1'), it('c', 'pending', 'r1')];
        assert.deepEqual(ids(pickLaneStarts(items, on, target)), ['a', 'o'], 'a stands in front of b: it starts');
        assert.deepEqual([...itemsAheadOfHeld(items)].map(([h, a]) => [h, ids(a)]), [['b', ['a']]]);
        assert.deepEqual([...aheadOfHeldIds(items)], ['a'], 'not o: another lane');
        assert.equal(itemsAheadOfHeld([it('b', 'todo-blocked', 'r1'), it('c', 'pending', 'r1')]).size, 0, 'nothing in front');
    });

    test('QL-9: only the items in front of the first held item of a lane run first', () => {
        // tom_uam, 2026-12-28: 05m_wst* held at the lane's front, two pending walks, 13_rcy* held behind them.
        const items = [it('h1', 'todo-blocked'), it('p1', 'pending'), it('p2', 'pending'), it('h2', 'todo-blocked'), it('o', 'pending', 'r2'), it('q', 'pending', 'r2'), it('h3', 'decision-needed', 'r2')];
        assert.deepEqual(ids(pickLaneStarts(items, on, target)), ['o'], 'the default lane waits at h1; r2 starts o');
        assert.deepEqual([...itemsAheadOfHeld(items)].map(([h, a]) => [h, ids(a)]), [['h3', ['o', 'q']]], 'p1 and p2 stand behind h1: in front of nothing');
        assert.deepEqual([...aheadOfHeldIds(items)].sort(), ['o', 'q']);
        const context: Record<string, any> = {};
        vm.createContext(context);
        vm.runInContext(readFileSync(join(__dirname, '..', '..', '..', 'media', 'shared', 'queueEntryUtils.js'), 'utf-8'), context);
        assert.deepEqual(Object.keys(context.aheadOfHeldIds(items)).sort(), ['o', 'q'], 'the webview twin shows the same items first');
    });
});
