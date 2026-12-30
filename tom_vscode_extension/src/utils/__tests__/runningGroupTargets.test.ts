/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys */
/**
 * "Add into a running / queued group" (utils/runningGroupTargets.ts, rmcfollow4).
 *
 *   RGT-1 the groups the queue walks, in queue order (the default run first, then the runs by name, each by its
 *         queue editor number): `<prefix>*` walks and GROUP items, running or queued; a finished item, a TODO item,
 *         a GROUP item of another quest and a second item of the same group are left out; then the quest's other
 *         group todos by title, not a release, release phase or candidates group
 *   RGT-2 the pick: "In the queue" and "Group todos" under separators, running and queued marked, the first preselected
 *   RGT-3 the suggested id: the group's next free number below the finalizers, the date code, the title's slug
 *   RGT-4 the place in a group todo: right after the member named, else at the end; in that member's phase; a member
 *         already there stays
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { insertMember, runningGroupPickItems, runningGroupTargets, suggestedTodoId, titleSlug, type GroupTodoForTargets } from '../runningGroupTargets.js';
import type { QueueItemForMarks } from '../todoQueueMarks.js';

const TODOS: GroupTodoForTargets[] = [
    { id: 'g_alpha', title: 'Zeta work', status: 'group', comprised_of: ['a1', 'a2'] },
    { id: 'g_beta', title: 'Beta work', status: 'group', comprised_of: ['b1'] },
    { id: 'g_gamma', title: 'Alpha work', status: 'group', comprised_of: [] },
    { id: 'rel1', title: 'Release', status: 'group', group_kind: 'release', comprised_of: ['ph'] },
    { id: 'ph', title: 'Phase', status: 'group', group_kind: 'release_phase', comprised_of: [] },
    { id: 'cand', title: 'Candidates', status: 'group', group_kind: 'candidates', comprised_of: [] },
    { id: 'a1', status: 'not-started' },
];

const ITEMS: QueueItemForMarks[] = [
    { id: 'i1', status: 'pending', run: 'r2', repeatCount: 'dsa*' },
    { id: 'i2', status: 'sending', repeatCount: 'group:q/g_alpha' },
    { id: 'i3', status: 'pending', repeatCount: 'wk*' },
    { id: 'i4', status: 'sent', repeatCount: 'old*' },
    { id: 'i5', status: 'pending', repeatCount: 'todo:q/a1' },
    { id: 'i6', status: 'pending', repeatCount: 'group:other/g_beta' },
    { id: 'i7', status: 'staged', repeatCount: 'group:q/g_alpha' },
    { id: 'i8', status: 'pending', run: 'r1', repeatCount: 'group:q/g_beta' },
];

describe('add into a running or queued group', () => {
    test('RGT-1: the targets, in queue order', () => {
        const targets = runningGroupTargets('q', ITEMS, TODOS);
        assert.deepEqual(targets.map((t) => (t.kind === 'prefix' ? `${t.prefix}*` : t.id)), ['g_alpha', 'wk*', 'g_beta', 'dsa*', 'g_gamma']);
        assert.deepEqual(targets[0], { kind: 'groupTodo', id: 'g_alpha', title: 'Zeta work', members: 2, queue: { itemId: 'i2', number: 1, run: 'default', running: true } });
        assert.deepEqual(targets[1], { kind: 'prefix', prefix: 'wk', queue: { itemId: 'i3', number: 2, run: 'default', running: false } });
        assert.deepEqual(targets[2], { kind: 'groupTodo', id: 'g_beta', title: 'Beta work', members: 1, queue: { itemId: 'i8', number: 1, run: 'r1', running: false } }, 'run r1 before r2');
        assert.deepEqual(targets[4], { kind: 'groupTodo', id: 'g_gamma', title: 'Alpha work', members: 0 }, 'then the other group todos, by title');
        assert.deepEqual(runningGroupTargets('q', [], TODOS).map((t) => (t.kind === 'groupTodo' ? t.id : '')), ['g_gamma', 'g_beta', 'g_alpha'], 'nothing queued: the group todos by title');
        assert.deepEqual(runningGroupTargets('q', [], []), []);
    });

    test('RGT-2: the pick', () => {
        const items = runningGroupPickItems(runningGroupTargets('q', ITEMS, TODOS));
        assert.deepEqual(items.map((i) => (i.separator ? `-- ${i.label}` : i.label)), [
            '-- In the queue', '$(play-circle) Zeta work', '$(debug-continue) wk*', '$(debug-continue) Beta work', '$(debug-continue) dsa*',
            '-- Group todos', '$(folder-library) Alpha work',
        ]);
        assert.equal(items[1].description, 'g_alpha · 2 members · running · #1 run default');
        assert.equal(items[2].description, 'id group · queued · #2 run default');
        assert.equal(items[6].description, 'g_gamma · 0 members');
        assert.deepEqual(items.filter((i) => i.active).map((i) => i.label), ['$(play-circle) Zeta work'], 'the first one preselected');
        assert.deepEqual(runningGroupPickItems(runningGroupTargets('q', [], TODOS)).filter((i) => i.active).map((i) => i.label), ['$(folder-library) Alpha work']);
    });

    test('RGT-3: the suggested id', () => {
        const [, wk] = runningGroupTargets('q', ITEMS, TODOS);
        assert.equal(suggestedTodoId(wk, 'Fix the Parser — now!', 'alßk', ['wk1_x', 'wk3_y', 'wk999_final', 'other7']), 'wk4_alßk-fix-the-parser-now');
        assert.equal(suggestedTodoId({ kind: 'groupTodo', id: 'rel1_akpt-release', members: 0 }, 'A', 'alßk', ['rel1_akpt-release', 'rel2_x']), 'rel3_alßk-a', 'a group todo: its own id group');
        const gamma = runningGroupTargets('q', [], TODOS)[0];
        assert.equal(suggestedTodoId(gamma, 'x', 'alßk', ['todo1_y']), 'todo2_alßk-x', 'an id with no number belongs to no id group: todo');
        assert.equal(titleSlug('  ***  '), 'todo');
        assert.equal(titleSlug('A'.repeat(60)).length, 40);
    });

    test('RGT-4: the place in a group todo', () => {
        assert.deepEqual(insertMember({ comprisedOf: ['a', 'b', 'c'] }, 'n', 'b'), { comprisedOf: ['a', 'b', 'n', 'c'] });
        assert.deepEqual(insertMember({ comprisedOf: ['a', 'b'] }, 'n'), { comprisedOf: ['a', 'b', 'n'] });
        assert.deepEqual(insertMember({ comprisedOf: ['a', 'b'] }, 'n', 'gone'), { comprisedOf: ['a', 'b', 'n'] }, 'not a member: at the end');
        assert.deepEqual(insertMember({ comprisedOf: ['a', 'b', 'c'], phases: [['a'], ['b', 'c']] }, 'n', 'b'), { comprisedOf: ['a', 'b', 'n', 'c'], phases: [['a'], ['b', 'n', 'c']] });
        assert.deepEqual(insertMember({ comprisedOf: ['a', 'b'], phases: [['a'], ['b']] }, 'n'), { comprisedOf: ['a', 'b', 'n'], phases: [['a'], ['b']] }, 'no member named: in no phase (the last one takes it)');
        assert.deepEqual(insertMember({ comprisedOf: ['a', 'n'] }, 'n', 'a'), { comprisedOf: ['a', 'n'] }, 'already a member');
    });
});
