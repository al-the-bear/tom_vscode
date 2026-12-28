/**
 * The queue marks and process badges of a todo list over several quests (rmcfollow1): utils/todoQueueMarks.ts
 * `todoQueueMarksByQuest` / `rowQuestOf` and utils/foreignProcessBadges.ts.
 *
 *   TMEQ-1 the rows grouped by the quest of their `<quest>/<file>` source, each group marked from its own quest's queue
 *          items only: an id queued in one quest does not mark the same id of another; a walk (`<prefix>*`) walks its
 *          own quest's open todos only; a row without a quest takes the fallback quest's items
 *   TMEQ-2 another quest's process badges: each `processes` entry's position with the light of its run as the quest's
 *          windows report it — waiting for user → needs-you, running / waiting on task → running, paused / waiting for
 *          event / interrupted → waiting, a failed last item → error, idle with pending items → waiting, else idle; a
 *          run no window lists is idle; no window open, idle and said; a completed process idle; each badge names its
 *          quest
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { rowQuestOf, todoQueueMarksByQuest, type QueueItemForMarks } from '../todoQueueMarks.js';
import { foreignProcessBadges, runStateLight, type ForeignTodoProcess } from '../foreignProcessBadges.js';
import type { RunActivityEntry } from '../runActivity.js';

const item = (id: string, pattern: string, run = 'default'): QueueItemForMarks => ({ id, status: 'pending', todoIdPattern: pattern, run });

describe('marks and badges for every quest a list shows', () => {
    test('TMEQ-1: each quest\'s marks from its own queue', () => {
        assert.equal(rowQuestOf({ sourceFile: 'q2/todos.q2.todo.yaml' }), 'q2');
        assert.equal(rowQuestOf({ sourceFile: 'todos.q1.todo.yaml' }), '');
        assert.equal(rowQuestOf({}), '');
        const rows = [
            { id: 'a1', status: 'not-started', sourceFile: 'q1/todos.q1.todo.yaml' },
            { id: 'same', status: 'not-started', sourceFile: 'q1/todos.q1.todo.yaml' },
            { id: 'same', status: 'not-started', sourceFile: 'q2/todos.q2.todo.yaml' },
            { id: 'w1', status: 'not-started', sourceFile: 'q2/todos.q2.todo.yaml' },
            { id: 'w2', status: 'completed', sourceFile: 'q2/todos.q2.todo.yaml' },
            { id: 'w3', status: 'not-started', sourceFile: 'q1/todos.q1.todo.yaml' },
            { id: 'loose', status: 'not-started' },
        ];
        const queues: Record<string, QueueItemForMarks[]> = {
            q1: [item('i1', 'a1'), item('i2', 'loose', 'lane1')],
            q2: [item('j1', 'same'), item('j2', 'w*', 'lane2')],
        };
        const asked: string[] = [];
        const marks = todoQueueMarksByQuest(rows, (q) => { asked.push(q); return queues[q] ?? []; }, 'q1');
        assert.deepEqual(asked.sort(), ['q1', 'q2'], 'each quest\'s queue read once');
        const of = (i: number): unknown => marks.get(rows[i]);
        assert.deepEqual(of(0), [{ number: 1, run: 'default' }], 'a1 by q1\'s queue');
        assert.equal(of(1), undefined, 'q1\'s `same` is not queued: q2\'s item names q2\'s todo');
        assert.deepEqual(of(2), [{ number: 1, run: 'default' }], 'q2\'s `same`');
        assert.deepEqual(of(3), [{ number: 1, run: 'lane2' }], 'q2\'s walk reaches q2\'s open w1');
        assert.equal(of(4), undefined, 'not a completed todo');
        assert.equal(of(5), undefined, 'q2\'s walk does not reach q1\'s w3');
        assert.deepEqual(of(6), [{ number: 1, run: 'lane1' }], 'a row without a quest: the fallback quest\'s queue');
    });

    test('TMEQ-2: another quest\'s process badges and lights', () => {
        const run = (r: string, state: RunActivityEntry['state'], extra: Partial<RunActivityEntry> = {}): RunActivityEntry => ({ run: r, state, pending: 0, ...extra });
        assert.deepEqual([
            runStateLight(run('a', 'waiting for user')), runStateLight(run('a', 'running')), runStateLight(run('a', 'waiting on task')),
            runStateLight(run('a', 'paused')), runStateLight(run('a', 'waiting for event')), runStateLight(run('a', 'interrupted')),
            runStateLight(run('a', 'idle')), runStateLight(run('a', 'idle', { pending: 2 })),
            runStateLight(run('a', 'idle', { failed: { item: 'x', title: 't', reason: 'r' } })), runStateLight(undefined),
        ], ['needs-you', 'running', 'running', 'waiting', 'waiting', 'waiting', 'idle', 'waiting', 'error', 'idle']);
        const processes: ForeignTodoProcess[] = [
            { todoId: 'z1', process: 'design', run: 'lane2', position: 'Draft › Write', completed: false },
            { todoId: 'z1', process: 'review', owner: 'bob', run: 'lane3', position: 'Check', completed: false },
            { todoId: 'z2', process: 'design', run: 'lane2', position: 'Done › End', completed: true },
        ];
        const windows = [{ runs: [run('lane2', 'waiting for user', { detail: 'an open question' })] }];
        const badges = foreignProcessBadges('q2', processes, windows);
        assert.deepEqual(badges.get('z1'), [
            { process: 'design', owner: '', text: 'Draft › Write · needs you', light: 'needs-you', detail: 'the run lane2 of q2: waiting for user — an open question', quest: 'q2' },
            { process: 'review', owner: 'bob', text: 'Check · idle', light: 'idle', detail: 'the run lane3 of q2 is idle', quest: 'q2' },
        ]);
        assert.deepEqual(badges.get('z2'), [{ process: 'design', owner: '', text: 'completed · idle', light: 'idle', detail: 'completed', quest: 'q2' }]);
        const closed = foreignProcessBadges('q2', processes.slice(0, 1), []);
        assert.deepEqual(closed.get('z1')![0], { process: 'design', owner: '', text: 'Draft › Write · idle', light: 'idle', detail: 'no window of q2 is open', quest: 'q2' });
    });
});
