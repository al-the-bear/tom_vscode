/**
 * TODO and GROUP items, the pure parts (vscimpb127).
 *
 *   TW-1 parseTodoWalk: `<prefix>*`, `todo:<quest>/<id>`, `group:<quest>/<id>`; anything else is no walk
 *   TW-2 collectWalkTodos: a TODO item's one todo; a GROUP item's members in comprised_of order, this quest's only,
 *        numbered 1, 2, …; a prefix as before
 *   TW-3 the walk rules apply: pick, decision hold, user-action pass, empty reasons; the series count
 *   TW-6 a TODO item over a group todo sends the group todo itself (status `group`, not its members); a prefix
 *        or GROUP walk never sends a group todo; completed, it is done
 *   TW-4 deriveQueueItemKind / parseQueueItemKind
 *   TW-5 todoQueueItemSpec: walk value, id pattern, refusals; the TODO item's text from the walk prompt
 *   TW-7 a GROUP item over a reference to another quest's group lists the record's members in that quest as
 *        `<quest>/<id>` (a third quest's member and a placed one are not walked); with no workable member its empty
 *        reason names the reference; a `<prefix>*` that finds only groups (own or references) names the GROUP items
 *        to queue; a prefix walk never takes a `<quest>/<id>` source; the item's todo id pattern names the reference
 *        and the members its walk runs
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
    collectWalkTodos, emptyTodoIterationReason, parseTodoWalk, pickNextTodoForIteration, planMainStageDispatch, resolveTodoPrefixRepeatCount, todoWalkValue,
    type TodoIterationSource,
} from '../queueStep3Utils.js';
import { deriveQueueItemKind, parseQueueItemKind } from '../queueItemKind.js';
import { TODO_ITEM_TEXT, todoItemPromptText, todoQueueItemSpec } from '../todoQueueItems.js';
import { BUILTIN_GROUP_PROMPT } from '../groupPrompts.js';

const TODOS: TodoIterationSource[] = [
    { id: 'g1', status: 'group', comprisedOf: ['m3', 'q/m1', 'other/x', 'm2', 'm3', 'gone'] },
    { id: 'm1', status: 'not-started', title: 'one' },
    { id: 'm2', status: 'decision-needed' },
    { id: 'm3', status: 'not-started', userAction: true },
    { id: 's1', status: 'not-started' },
];

describe('TODO and GROUP walks', () => {
    test('TW-1: parseTodoWalk', () => {
        assert.deepEqual(parseTodoWalk('dsa*'), { kind: 'prefix', prefix: 'dsa' });
        assert.deepEqual(parseTodoWalk('todo:q/s1'), { kind: 'todo', quest: 'q', id: 's1' });
        assert.deepEqual(parseTodoWalk(' group:q/g1 '), { kind: 'group', quest: 'q', id: 'g1' });
        for (const v of [3, '3', 'myVar', 'todo:s1', 'group:/g1', 'todo:q/', '*', undefined]) { assert.equal(parseTodoWalk(v), undefined, String(v)); }
        assert.equal(todoWalkValue('group', 'q', 'g1'), 'group:q/g1');
    });

    test('TW-2: collectWalkTodos', () => {
        assert.deepEqual(collectWalkTodos({ kind: 'todo', quest: 'q', id: 's1' }, TODOS).map((e) => [e.id, e.index]), [['s1', 1]]);
        assert.deepEqual(collectWalkTodos({ kind: 'todo', quest: 'q', id: 'nope' }, TODOS), []);
        assert.deepEqual(collectWalkTodos({ kind: 'group', quest: 'q', id: 'g1' }, TODOS).map((e) => [e.id, e.index]), [['m3', 1], ['m1', 2], ['m2', 3]],
            'comprised_of order; q/m1 is this quest\'s; other/x, a repeat and a missing member are left out');
        assert.deepEqual(collectWalkTodos({ kind: 'prefix', prefix: 'm' }, TODOS).map((e) => e.id), ['m1', 'm2', 'm3']);
    });

    test('TW-3: the walk rules', () => {
        assert.equal(pickNextTodoForIteration('todo:q/s1', TODOS)?.id, 's1');
        // The user's m3 is passed; m1 is next, then the decision on m2 holds the walk.
        const plan = planMainStageDispatch('group:q/g1', 0, 3, TODOS);
        assert.equal(plan.mode, 'todo');
        assert.equal(plan.mode === 'todo' && plan.todo.id, 'm1');
        assert.deepEqual(plan.mode === 'todo' && plan.waitingForUser?.map((t) => t.id), ['m3']);
        const afterM1 = TODOS.map((t) => (t.id === 'm1' ? { ...t, status: 'completed' } : t));
        assert.equal(planMainStageDispatch('group:q/g1', 1, 3, afterM1).mode, 'decision-needed');
        assert.equal(emptyTodoIterationReason('todo:q/s1', TODOS, 'q'), undefined);
        assert.match(emptyTodoIterationReason('todo:q/nope', TODOS, 'q')!, /has no todo "nope"/);
        assert.match(emptyTodoIterationReason('todo:other/s1', TODOS, 'q')!, /is a todo of quest "other"/);
        assert.match(emptyTodoIterationReason('group:q/s1', TODOS, 'q')!, /has no member in quest "q"/);
        assert.match(emptyTodoIterationReason('todo:q/s1', TODOS.map((t) => ({ ...t, status: 'completed' })), 'q')!, /none of the 1 todo of todo s1/);
        assert.equal(resolveTodoPrefixRepeatCount('group:q/g1', TODOS), 3, 'a group counts its walked members');
        assert.equal(resolveTodoPrefixRepeatCount('todo:q/s1', TODOS), 1);
        assert.equal(resolveTodoPrefixRepeatCount('m*', ['m1', 'm7']), 7, 'ids still work for a prefix');
    });

    test('TW-6: a TODO item over a group todo', () => {
        const [entry] = collectWalkTodos({ kind: 'todo', quest: 'q', id: 'g1' }, TODOS);
        assert.equal(entry.status, 'group');
        assert.equal(entry.groupAsTodo, true);
        assert.equal(pickNextTodoForIteration('todo:q/g1', TODOS)?.id, 'g1');
        assert.equal(emptyTodoIterationReason('todo:q/g1', TODOS, 'q'), undefined);
        const plan = planMainStageDispatch('todo:q/g1', 0, 1, TODOS);
        assert.equal(plan.mode === 'todo' && plan.todo.id, 'g1');
        const withGroup: TodoIterationSource[] = [...TODOS, { id: 'g2', status: 'group', comprisedOf: ['g1'] }];
        assert.ok(!collectWalkTodos({ kind: 'prefix', prefix: 'g' }, withGroup).some((e) => e.groupAsTodo), 'a prefix walk marks none');
        assert.equal(pickNextTodoForIteration('g*', withGroup), undefined, 'a prefix walk never sends a group todo');
        assert.equal(pickNextTodoForIteration('group:q/g2', withGroup), undefined, 'nor does a GROUP walk over a group member');
        const done = TODOS.map((t) => (t.id === 'g1' ? { ...t, status: 'completed' } : t));
        assert.equal(pickNextTodoForIteration('todo:q/g1', done), undefined);
        assert.match(emptyTodoIterationReason('todo:q/g1', done, 'q')!, /1 completed/);
    });

    test('TW-4: the item kind', () => {
        const cases: Array<[Record<string, unknown>, string]> = [
            [{ repeatCount: 'todo:q/a' }, 'todo'], [{ repeatCount: 'group:q/g' }, 'group'], [{ repeatCount: 'dsa*' }, 'prefix'],
            [{ repeatCount: 3 }, 'iteration'], [{ repeatCount: '4' }, 'iteration'], [{ repeatCount: 'myCount' }, 'iteration'],
            [{ repeatCount: 1 }, 'prompt'], [{}, 'prompt'], [{ status: 'chat' }, 'chat'], [{ status: 'chat-sent', repeatCount: 3 }, 'chat'],
        ];
        for (const [item, kind] of cases) { assert.equal(deriveQueueItemKind(item), kind, JSON.stringify(item)); }
        assert.equal(parseQueueItemKind('group'), 'group');
        assert.equal(parseQueueItemKind('walk'), undefined);
    });

    test('TW-5: todoQueueItemSpec', () => {
        assert.deepEqual(todoQueueItemSpec('todo', 'q', 's1', { id: 's1' }), { ok: true, kind: 'todo', quest: 'q', id: 's1', repeatCount: 'todo:q/s1', todoIdPattern: 's1' });
        const g = todoQueueItemSpec('group', 'q', 'g1', { id: 'g1', status: 'group', comprised_of: ['m3', 'q/m1', 'other/x', 'm3'] });
        assert.equal(g.ok && g.todoIdPattern, 'g1,m3,m1');
        assert.match((todoQueueItemSpec('group', 'q', 's1', { id: 's1', status: 'not-started' }) as { error: string }).error, /no todo group/);
        assert.match((todoQueueItemSpec('todo', 'q', 'x', undefined) as { error: string }).error, /has no todo "x"/);
        assert.match((todoQueueItemSpec('todo', 'default', 'x', { id: 'x' }) as { error: string }).error, /no quest is open/);
        assert.doesNotMatch(todoItemPromptText(BUILTIN_GROUP_PROMPT), /of this group walk/);
        assert.match(todoItemPromptText(BUILTIN_GROUP_PROMPT), /Do the quest todo \$\{repeatTodoId\} — \$\{repeatTodoTitle\}\. Its complete record/);
        assert.match(TODO_ITEM_TEXT, /\$\{repeatTodoId\}/);
    });
    test('TW-7: a reference to another quest\'s group', () => {
        // In quest a: the reference dep (its record in r: m1, m2, a third quest's t/x, m3 placed by r in partner p).
        const todos: TodoIterationSource[] = [
            { id: 'dep', status: 'group', recordQuest: 'r', comprisedOf: ['r/m1', 'r/m2', 't/x', 'r/m3'] },
            { id: 'r/m1', status: 'not-started', title: 'first' },
            { id: 'r/m2', status: 'not-started', title: 'second' },
            { id: 'r/m3', status: 'not-started', partnerQuest: 'p' },
            { id: 'x', quest: 't', status: 'not-started' },
            { id: 'dep7_own', status: 'not-started' },
        ];
        const walk = parseTodoWalk(todoWalkValue('group', 'a', 'dep'))!;
        assert.deepEqual(collectWalkTodos(walk, todos).map((e) => `${e.index}:${e.id}:${e.status}`), ['1:r/m1:not-started', '2:r/m2:not-started']);
        assert.equal(pickNextTodoForIteration(todoWalkValue('group', 'a', 'dep'), todos)?.id, 'r/m1');
        assert.equal(emptyTodoIterationReason(todoWalkValue('group', 'a', 'dep'), todos, 'a'), undefined, 'it has work');

        // No workable member: only the third quest's and the placed one.
        const none: TodoIterationSource[] = [
            { id: 'dep', status: 'group', recordQuest: 'r', comprisedOf: ['t/x', 'r/m3'] },
            { id: 'r/m3', status: 'not-started', partnerQuest: 'p' },
            { id: 'x', quest: 't', status: 'not-started' },
        ];
        assert.match(emptyTodoIterationReason(todoWalkValue('group', 'a', 'dep'), none, 'a') ?? '',
            /the group "dep" \(a reference to r\/dep\) has no member in quest "a" or "r" this walk runs/);
        const done: TodoIterationSource[] = [
            { id: 'dep', status: 'group', recordQuest: 'r', comprisedOf: ['r/m1'] },
            { id: 'r/m1', status: 'completed' },
        ];
        assert.match(emptyTodoIterationReason(todoWalkValue('group', 'a', 'dep'), done, 'a') ?? '', /none of the 1 todo of group dep in quest "a" is open \(1 completed\)/);

        // The item's todo id pattern (the todo panel's queued marks): the reference and the members its walk runs.
        const spec = todoQueueItemSpec('group', 'a', 'dep', { id: 'dep', status: 'group', comprised_of: ['m1', 't/x', 'r/m2', 'a/own'], recordQuest: 'r' }); // eslint-disable-line @typescript-eslint/naming-convention -- the todo schema's YAML key
        assert.deepEqual(spec.ok && [spec.repeatCount, spec.todoIdPattern], ['group:a/dep', 'dep,r/m1,r/m2,own']);

        // A prefix walk: its own series only, never a `<quest>/<id>` source.
        assert.deepEqual(collectWalkTodos(parseTodoWalk('r*')!, todos).map((e) => e.id), []);
        // Found only groups: the reference dep7 and an own group dep8.
        const groupsOnly: TodoIterationSource[] = [
            { id: 'dep7_ref', status: 'group', recordQuest: 'r', comprisedOf: ['r/m1'] },
            { id: 'r/m1', status: 'not-started' },
        ];
        assert.equal(emptyTodoIterationReason('dep*', groupsOnly, 'a'),
            'Nothing to iterate over: "dep*" in quest "a" found only the group `dep7_ref` (a group, run as a GROUP item): queue `group:a/dep7_ref` instead.');
        const twoGroups: TodoIterationSource[] = [...groupsOnly, { id: 'dep8_own', status: 'group', comprisedOf: ['y'] }];
        assert.match(emptyTodoIterationReason('dep*', twoGroups, 'a') ?? '',
            /found only the groups `dep7_ref`, `dep8_own` \(groups, each run as a GROUP item\): queue `group:a\/dep7_ref`, `group:a\/dep8_own` instead\./);
    });
});
