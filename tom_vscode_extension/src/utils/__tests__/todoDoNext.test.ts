/**
 * "Do next" on a member of a todo group (vscimpb159; src/utils/todoDoNext.ts).
 *
 *   DN-1 a prefix group, after the todo in progress: `<prefix>N<letter><rest>`, the first free letter (taken ones —
 *        archived included — passed), after an in-progress todo that has a letter itself; an open `Na` the letters
 *        cannot pass is named (`stillBefore`); the walk picks the moved todo next (collectPrefixTodos /
 *        pickNextTodoForIteration over the renamed todos)
 *   DN-2 a prefix group, to the front: `<prefix>(M-1)<letter><rest>`, `0<letter>` for number 1, the digit width kept;
 *        ids with a letter already (`ww_a_collab-2b`, `vscimpb66a_x`); number 0 refused
 *   DN-3 not offered: completed, cancelled, in progress, already next (after the in-progress one; first when none
 *        is), outside the prefix
 *   DN-4 a group todo: the member moves right after the first in-progress member, or before the first open member;
 *        another quest's member the same; not-found members count as closed; not offered as for a prefix
 *   DN-5 a running GROUP item picks the moved member next, its selection (checked set) kept
 *   DN-6 the list rows' flags: `do_next_prefix`, `do_next_members`; none on archived rows or other quests' lists
 */

/* eslint-disable @typescript-eslint/naming-convention -- the rows' snake_case fields */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { groupDoNextOrder, prefixDoNextOffered, prefixDoNextPlan, withDoNext, type DoNextSource } from '../todoDoNext.js';
import { collectPrefixTodos, pickNextTodoForIteration, type TodoIterationSource } from '../queueStep3Utils.js';
import { withSelectionFlags } from '../groupItemSelection.js';

const free = (taken: string[] = []) => (id: string): boolean => !taken.includes(id);
const rename = (todos: DoNextSource[], from: string, to: string): DoNextSource[] => todos.map((t) => (t.id === from ? { ...t, id: to } : t));

describe('Do next', () => {
    test('TDN-1: a prefix group, after the todo in progress', () => {
        const todos: DoNextSource[] = [
            { id: 'vscimpb10_aa-done', status: 'completed' },
            { id: 'vscimpb11_ab-running', status: 'in-progress' },
            { id: 'vscimpb12_ac-next', status: 'not-started' },
            { id: 'vscimpb13_ad-later', status: 'not-started' },
        ];
        const all = todos.map((t) => t.id);
        const plan = prefixDoNextPlan('vscimpb', 'vscimpb13_ad-later', todos, free(all));
        assert.deepEqual(plan, { ok: true, newId: 'vscimpb11a_ad-later', place: 'after', relativeTo: 'vscimpb11_ab-running', stillBefore: [] });
        const renamed = rename(todos, 'vscimpb13_ad-later', 'vscimpb11a_ad-later');
        assert.deepEqual(collectPrefixTodos('vscimpb', renamed).map((e) => e.id), ['vscimpb10_aa-done', 'vscimpb11_ab-running', 'vscimpb11a_ad-later', 'vscimpb12_ac-next']);
        assert.equal(pickNextTodoForIteration('vscimpb*', renamed)?.id, 'vscimpb11a_ad-later', 'the walk takes it next');

        // a taken letter (an archived todo) is passed
        const p2 = prefixDoNextPlan('vscimpb', 'vscimpb13_ad-later', todos, free([...all, 'vscimpb11a_ad-later']));
        assert.equal(p2?.ok && p2.newId, 'vscimpb11b_ad-later');
        // the todo in progress has a letter itself: the new one sorts after it
        const lettered = rename(todos, 'vscimpb11_ab-running', 'vscimpb11a_ab-running');
        assert.equal((prefixDoNextPlan('vscimpb', 'vscimpb13_ad-later', lettered, free(lettered.map((t) => t.id))) as { newId: string }).newId, 'vscimpb11b_ad-later');
        // an open `11a…` sorting after it: `11a` with the moved todo's rest still goes first
        const later = [...todos, { id: 'vscimpb11a_ae-open', status: 'not-started' }];
        const p3 = prefixDoNextPlan('vscimpb', 'vscimpb13_ad-later', later, free(later.map((t) => t.id)));
        assert.deepEqual(p3 && p3.ok ? [p3.newId, p3.stillBefore] : p3, ['vscimpb11a_ad-later', []]);
        // an open `11a…` sorting before every free id: the letters cannot pass it, and it is named
        const blocked = [...todos, { id: 'vscimpb11a_aa-open', status: 'not-started' }];
        const p4 = prefixDoNextPlan('vscimpb', 'vscimpb13_ad-later', blocked, free(blocked.map((t) => t.id)));
        assert.deepEqual(p4 && p4.ok ? [p4.newId, p4.stillBefore] : p4, ['vscimpb11a_ad-later', ['vscimpb11a_aa-open']]);
    });

    test('TDN-2: a prefix group, to the front', () => {
        const todos: DoNextSource[] = [
            { id: 'vscimpb5_aa-done', status: 'completed' },
            { id: 'vscimpb7_ab-first', status: 'not-started' },
            { id: 'vscimpb9_ac-moved', status: 'blocked' },
        ];
        assert.deepEqual(prefixDoNextPlan('vscimpb', 'vscimpb9_ac-moved', todos, free()), { ok: true, newId: 'vscimpb6a_ac-moved', place: 'front', relativeTo: 'vscimpb7_ab-first', stillBefore: [] });
        const one = [{ id: 'qr1_x', status: 'not-started' }, { id: 'qr3_y', status: 'not-started' }];
        assert.equal((prefixDoNextPlan('qr', 'qr3_y', one, free()) as { newId: string }).newId, 'qr0a_y', 'number 1: 0<letter>');
        assert.equal(pickNextTodoForIteration('qr*', rename(one, 'qr3_y', 'qr0a_y'))?.id, 'qr0a_y');
        const padded = [{ id: 'cl007_x', status: 'not-started' }, { id: 'cl009_y', status: 'not-started' }];
        assert.equal((prefixDoNextPlan('cl', 'cl009_y', padded, free()) as { newId: string }).newId, 'cl006a_y', 'the digit width kept');
        const collab = [{ id: 'ww_a_collab-1', status: 'not-started' }, { id: 'ww_a_collab-2b', status: 'not-started' }];
        assert.equal((prefixDoNextPlan('ww_a_collab-', 'ww_a_collab-2b', collab, free()) as { newId: string }).newId, 'ww_a_collab-0a', 'a letter already: replaced');
        const sixty = [{ id: 'vscimpb60_y', status: 'in-progress' }, { id: 'vscimpb61_z', status: 'not-started' }, { id: 'vscimpb66a_x', status: 'not-started' }];
        assert.equal((prefixDoNextPlan('vscimpb', 'vscimpb66a_x', sixty, free()) as { newId: string }).newId, 'vscimpb60a_x');
        const zero = [{ id: 'z0_a', status: 'not-started' }, { id: 'z1_b', status: 'not-started' }];
        assert.match((prefixDoNextPlan('z', 'z1_b', zero, free()) as { reason: string }).reason, /number 0/);
    });

    test('TDN-3: not offered', () => {
        const todos: DoNextSource[] = [
            { id: 'p1_a', status: 'completed' },
            { id: 'p2_b', status: 'in-progress' },
            { id: 'p3_c', status: 'not-started' },
            { id: 'p4_d', status: 'cancelled' },
            { id: 'p5_e', status: 'not-started' },
        ];
        const offered = (id: string, list = todos): boolean => prefixDoNextOffered('p', id, list);
        assert.deepEqual(['p1_a', 'p2_b', 'p3_c', 'p4_d', 'p5_e'].map((id) => offered(id)), [false, false, false, false, true], 'closed, in progress and already next are not');
        const none = todos.map((t) => (t.status === 'in-progress' ? { ...t, status: 'not-started' } : t));
        assert.deepEqual(['p2_b', 'p3_c', 'p5_e'].map((id) => offered(id, none)), [false, true, true], 'none in progress: the first open one is next');
        assert.equal(prefixDoNextOffered('q', 'p5_e', todos), false, 'outside the prefix');
        assert.equal(prefixDoNextPlan('p', 'p3_c', todos, free()), undefined);
    });

    test('TDN-4: a group todo', () => {
        const members = [
            { ref: 'a', status: 'completed' },
            { ref: 'b', status: 'in-progress' },
            { ref: 'c', status: 'not-started' },
            { ref: 'other/d', status: 'not-started' },
            { ref: 'gone' },
            { ref: 'e', status: 'decision-needed' },
        ];
        assert.deepEqual(groupDoNextOrder(members, 'e'), ['a', 'b', 'e', 'c', 'other/d', 'gone']);
        assert.deepEqual(groupDoNextOrder(members, 'other/d'), ['a', 'b', 'other/d', 'c', 'gone', 'e'], 'another quest\'s member the same');
        assert.equal(groupDoNextOrder(members, 'c'), undefined, 'already next');
        assert.equal(groupDoNextOrder(members, 'b'), undefined, 'in progress');
        assert.equal(groupDoNextOrder(members, 'a'), undefined, 'completed');
        assert.equal(groupDoNextOrder(members, 'gone'), undefined, 'not found');
        const idle = members.map((m) => (m.status === 'in-progress' ? { ...m, status: 'completed' } : m));
        assert.deepEqual(groupDoNextOrder(idle, 'e'), ['a', 'b', 'e', 'c', 'other/d', 'gone'], 'none in progress: before the first open member');
    });

    test('TDN-5: a running GROUP item takes the moved member next', () => {
        const todos = (order: string[]): TodoIterationSource[] => [
            { id: 'g', status: 'group', comprisedOf: order },
            { id: 'a', status: 'completed' }, { id: 'b', status: 'in-progress' }, { id: 'c', status: 'not-started' }, { id: 'e', status: 'not-started' },
        ];
        const selection = { checked: ['c', 'e'], unchecked: [] };
        const before = ['a', 'b', 'c', 'e'];
        assert.equal(pickNextTodoForIteration('group:q/g', withSelectionFlags(todos(before), selection, new Set(['a'])))?.id, 'c', 'before: c');
        const after = groupDoNextOrder(before.map((ref) => ({ ref, status: todos(before).find((t) => t.id === ref)!.status })), 'e')!;
        assert.deepEqual(after, ['a', 'b', 'e', 'c']);
        assert.equal(pickNextTodoForIteration('group:q/g', withSelectionFlags(todos(after), selection, new Set(['a'])))?.id, 'e', 'the next pick reads the new order');
        assert.deepEqual(selection, { checked: ['c', 'e'], unchecked: [] }, 'the selection is untouched');
    });

    test('TDN-6: the list rows\' flags', () => {
        const live: DoNextSource[] = [{ id: 'p1_a', status: 'in-progress' }, { id: 'p2_b', status: 'not-started' }, { id: 'p3_c', status: 'not-started' }];
        const rows = [
            { id: 'p1_a', status: 'in-progress', sourceFile: 'todos.q.todo.yaml' },
            { id: 'p2_b', status: 'not-started', sourceFile: 'todos.q.todo.yaml' },
            { id: 'p3_c', status: 'not-started', sourceFile: 'todos.q.todo.yaml' },
            { id: 'p4_d', status: 'not-started', sourceFile: 'todos-archived.q.todo.yaml' },
            { id: 'grp1', status: 'group', sourceFile: 'todos.q.todo.yaml', group_members: [
                { ref: 'p1_a', status: 'in-progress', found: true }, { ref: 'p2_b', status: 'not-started', found: true }, { ref: 'p3_c', status: 'not-started', found: true },
            ] },
        ];
        const out = withDoNext(rows, () => 'q', () => live);
        assert.deepEqual(out.map((r) => r.do_next_prefix === true), [false, false, true, false, false]);
        assert.deepEqual(out[4].do_next_members, ['p3_c']);
        assert.deepEqual(withDoNext(rows, () => undefined, () => live).map((r) => 'do_next_prefix' in r || 'do_next_members' in r), [false, false, false, false, false], 'no quest: none');
    });
});
