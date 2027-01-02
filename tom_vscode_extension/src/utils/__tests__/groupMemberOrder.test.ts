/**
 * The order of a group todo's members (rmcfollow22; utils/groupMemberOrder.ts), pure.
 *
 *   GMO-1 Sort: blocking members first, then priority (high, medium, low, none), ties in the current order
 *   GMO-2 Sort: a low-priority blocker stays before its high-priority dependant (a dependency chain)
 *   GMO-3 Sort: `blocked_by` as `<quest>/<id>` and as a plain id, and `dependencies`, all count
 *   GMO-4 Sort: inside each phase, never across; the phases follow
 *   GMO-5 Sort: a cycle keeps its members' order and is reported
 *   GMO-6 Sort: the done part (completed, cancelled, in progress) and the running member never move; nothing before the
 *         anchor moves
 *   GMO-7 Move to top: right after the anchor; with afterBlocking past the open blocking members; with no anchor the
 *         start of the group; refused for a closed, in-progress or running member
 *   GMO-8 Move to top: a member waiting for a member further down lands right after it, noted
 *   GMO-9 Remove completed members (archived ones too; an unresolved or unknown member stays); the release kinds
 *         refused; the movable members
 *   GMO-10 a running GROUP walk picks the member moved to the top next, its selection (checked set) kept
 *   GMO-11 (qmemorder1) Remove one member: the rest keep their order and phases; no member refused
 */

/* eslint-disable @typescript-eslint/naming-convention -- `blocked_by` is the todo schema's YAML key */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { groupOrderRefusal, movableMembers, moveToTop, removeCompleted, removeMember, sortMembers, type OrderMember } from '../groupMemberOrder.js';
import { pickNextTodoForIteration, type TodoIterationSource } from '../queueStep3Utils.js';
import { withSelectionFlags } from '../groupItemSelection.js';

const Q = 'q1';
const m = (ref: string, extra: Partial<OrderMember> = {}): OrderMember => ({ ref, status: 'not-started', ...extra });
const order = (members: OrderMember[]): { comprisedOf: string[] } => ({ comprisedOf: members.map((x) => x.ref) });

describe('group member order', () => {
    test('GMO-1: blocking first, then priority, stable', () => {
        const ms = [m('a', { priority: 'low' }), m('b', { priority: 'high' }), m('c'), m('d', { priority: 'medium', blocking: true }), m('e', { priority: 'high' }), m('f', { priority: 'low', blocking: true })];
        const r = sortMembers(order(ms), ms, { quest: Q });
        assert.deepEqual(r.comprisedOf, ['d', 'f', 'b', 'e', 'a', 'c']);
        assert.equal(r.changed, true);
        assert.equal(sortMembers({ comprisedOf: r.comprisedOf }, ms, { quest: Q }).changed, false, 'sorted again: unchanged');
    });

    test('GMO-2: a low-priority blocker stays before its high-priority dependant', () => {
        const ms = [m('x', { priority: 'medium' }), m('blk', { priority: 'low' }), m('dep', { priority: 'high', dependencies: ['blk'] })];
        assert.deepEqual(sortMembers(order(ms), ms, { quest: Q }).comprisedOf, ['x', 'blk', 'dep']);
        // The blocker that blocks is taken first among the free ones.
        const ms2 = [m('x', { priority: 'high' }), m('blk', { priority: 'low', blocking: true }), m('dep', { priority: 'high', blocked_by: ['blk'] })];
        assert.deepEqual(sortMembers(order(ms2), ms2, { quest: Q }).comprisedOf, ['blk', 'x', 'dep']);
    });

    test('GMO-3: blocked_by in both forms', () => {
        const ms = [m('a', { priority: 'low' }), m('b', { priority: 'high', blocked_by: [`${Q}/a`] }), m('c', { priority: 'low' }), m('d', { priority: 'high', blocked_by: ['c'] })];
        assert.deepEqual(sortMembers(order(ms), ms, { quest: Q }).comprisedOf, ['a', 'b', 'c', 'd']);
        // Another quest's member names its blockers by its own quest.
        const foreign = [m('q2/x', { priority: 'low' }), m('q2/y', { priority: 'high', blocked_by: ['x'] })];
        assert.deepEqual(sortMembers(order(foreign), foreign, { quest: Q }).comprisedOf, ['q2/x', 'q2/y']);
    });

    test('GMO-4: phases kept', () => {
        const ms = [m('p1a', { priority: 'low' }), m('p1b', { priority: 'high' }), m('p2a', { priority: 'low' }), m('p2b', { priority: 'high' })];
        const r = sortMembers({ comprisedOf: ['p1a', 'p1b', 'p2a', 'p2b'], phases: [['p1a', 'p1b'], ['p2a', 'p2b']] }, ms, { quest: Q });
        assert.deepEqual(r.comprisedOf, ['p1b', 'p1a', 'p2b', 'p2a']);
        assert.deepEqual(r.phases, [['p1b', 'p1a'], ['p2b', 'p2a']]);
    });

    test('GMO-5: a cycle keeps its order and is reported', () => {
        const ms = [m('a', { priority: 'low', dependencies: ['b'] }), m('b', { priority: 'high', dependencies: ['a'] }), m('c', { priority: 'high' })];
        const r = sortMembers(order(ms), ms, { quest: Q });
        assert.deepEqual(r.comprisedOf, ['c', 'a', 'b']);
        assert.deepEqual(r.cycle, ['a', 'b']);
        assert.match(r.notes[0], /a, b wait for each other/);
    });

    test('GMO-6: the done part and the running member stay', () => {
        const ms = [m('o0', { priority: 'high' }), m('c1', { status: 'completed' }), m('run', { status: 'not-started' }), m('l', { priority: 'low' }), m('ip', { status: 'in-progress' }), m('h', { priority: 'high' }), m('x', { status: 'cancelled' }), m('h2', { priority: 'high' })];
        const r = sortMembers(order(ms), ms, { quest: Q, running: 'run' });
        assert.deepEqual(r.comprisedOf, ['o0', 'c1', 'run', 'h', 'ip', 'h2', 'x', 'l'], 'after the running member the open ones fill the open places; ip and x stay');
        // No running member: the anchor is the last in progress, else the last completed.
        const ms2 = [m('c1', { status: 'completed' }), m('l', { priority: 'low' }), m('c2', { status: 'completed' }), m('h', { priority: 'high' }), m('m', { priority: 'medium' })];
        assert.deepEqual(sortMembers(order(ms2), ms2, { quest: Q }).comprisedOf, ['c1', 'l', 'c2', 'h', 'm'], 'l before the last completed does not move');
    });

    test('GMO-7: Move to top', () => {
        const ms = [m('c1', { status: 'completed' }), m('ip', { status: 'in-progress' }), m('b1', { blocking: true }), m('b2', { blocking: true }), m('n1'), m('n2'), m('t')];
        const top = moveToTop(order(ms), ms, 't', { quest: Q });
        assert.ok(!('refused' in top));
        assert.deepEqual(top.comprisedOf, ['c1', 'ip', 't', 'b1', 'b2', 'n1', 'n2'], 'right after the anchor (in progress)');
        const after = moveToTop(order(ms), ms, 't', { quest: Q, afterBlocking: true });
        assert.ok(!('refused' in after));
        assert.deepEqual(after.comprisedOf, ['c1', 'ip', 'b1', 'b2', 't', 'n1', 'n2'], 'after the blocking members at the top');
        const none = [m('a'), m('b'), m('c')];
        const first = moveToTop(order(none), none, 'c', { quest: Q });
        assert.ok(!('refused' in first));
        assert.deepEqual(first.comprisedOf, ['c', 'a', 'b'], 'no anchor: the start of the group');
        const running = moveToTop(order(ms), ms, 'n2', { quest: Q, running: 'b1' });
        assert.ok(!('refused' in running));
        assert.deepEqual(running.comprisedOf, ['c1', 'ip', 'b1', 'n2', 'b2', 'n1', 't'], 'right after the member running now');
        for (const [ref, opts] of [['c1', {}], ['ip', {}], ['b1', { running: 'b1' }]] as Array<[string, { running?: string }]>) {
            assert.ok('refused' in moveToTop(order(ms), ms, ref, { quest: Q, ...opts }), ref);
        }
    });

    test('GMO-8: a member waiting for a member further down lands after it', () => {
        const ms = [m('a'), m('b'), m('blk'), m('c'), m('t', { blocked_by: ['blk'] })];
        const r = moveToTop(order(ms), ms, 't', { quest: Q });
        assert.ok(!('refused' in r));
        assert.deepEqual(r.comprisedOf, ['a', 'b', 'blk', 't', 'c']);
        assert.equal(r.placedAfter, 'blk');
        assert.deepEqual(r.notes, ['placed after blk, which it depends on']);
        // A completed blocker does not hold it.
        const done = [m('a'), m('blk', { status: 'completed' }), m('t', { blocked_by: ['blk'] })];
        const r2 = moveToTop(order(done), done, 't', { quest: Q });
        assert.ok(!('refused' in r2));
        assert.deepEqual(r2.comprisedOf, ['a', 'blk', 't'], 'after the anchor (the completed blk)');
    });

    test('GMO-9: remove completed; release kinds refused; movable members', () => {
        const ms = [m('a', { status: 'completed' }), m('b'), m('c', { status: 'cancelled' }), m('d', { status: 'completed' })];
        const r = removeCompleted({ comprisedOf: ['a', 'b', 'c', 'd'], phases: [['a', 'b'], ['c', 'd']] }, ms);
        assert.deepEqual([r.comprisedOf, r.phases, r.removed, r.changed], [['b', 'c'], [['b'], ['c']], ['a', 'd'], true]);
        assert.equal(removeCompleted({ comprisedOf: ['b'] }, [m('b')]).changed, false);
        // An unresolved member (its todo found nowhere) and a member not given stay; an archived one leaves (vexremcomp).
        const mixed = [m('gone', { status: 'completed', unresolved: true }), m('ar', { status: 'in-progress', archived: true }), m('ü1'), m('cß', { status: 'completed' })];
        const r3 = removeCompleted({ comprisedOf: ['gone', 'ar', 'ü1', 'unknown', 'cß'] }, mixed);
        assert.deepEqual([r3.comprisedOf, r3.removed], [['gone', 'ü1', 'unknown'], ['ar', 'cß']]);
        assert.match(groupOrderRefusal('release_phase') ?? '', /release phase/);
        assert.equal(groupOrderRefusal(undefined), undefined);
        assert.deepEqual(movableMembers(order(ms), ms, 'b'), [], 'only b is open, and it runs');
        assert.deepEqual(movableMembers(order(ms), ms), ['b']);
    });

    test('GMO-10: a running GROUP walk takes the moved member next', () => {
        const todos = (comprisedOf: string[]): TodoIterationSource[] => [
            { id: 'g', status: 'group', comprisedOf },
            { id: 'a', status: 'completed' }, { id: 'b', status: 'in-progress' }, { id: 'c', status: 'not-started' }, { id: 'e', status: 'not-started' },
        ];
        const selection = { checked: ['c', 'e'], unchecked: [] };
        const before = ['a', 'b', 'c', 'e'];
        assert.equal(pickNextTodoForIteration('group:q/g', withSelectionFlags(todos(before), selection, new Set(['a'])))?.id, 'c', 'before: c');
        const ms = todos(before).slice(1).map((t) => m(t.id, { status: t.status }));
        const moved = moveToTop({ comprisedOf: before }, ms, 'e', { quest: Q });
        assert.ok(!('refused' in moved));
        assert.deepEqual(moved.comprisedOf, ['a', 'b', 'e', 'c']);
        assert.equal(pickNextTodoForIteration('group:q/g', withSelectionFlags(todos(moved.comprisedOf), selection, new Set(['a'])))?.id, 'e', 'the next pick reads the new order');
        assert.deepEqual(selection, { checked: ['c', 'e'], unchecked: [] }, 'the selection is untouched');
    });

    test('GMO-11: remove one member', () => {
        const r = removeMember({ comprisedOf: ['a', 'b', 'c'], phases: [['a', 'b'], ['c']] }, 'b');
        assert.ok(!('refused' in r));
        assert.deepEqual([r.comprisedOf, r.phases, r.changed], [['a', 'c'], [['a'], ['c']], true]);
        assert.deepEqual(removeMember({ comprisedOf: ['a'] }, 'x'), { refused: 'x is no member of the group' });
    });
});
