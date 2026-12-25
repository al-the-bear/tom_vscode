/**
 * Which rows of a todo list get their todo-process badge (02b_rcy3za, utils/todoProcessBadges.ts, applied by
 * handlers/questTodoPanel-handler.ts `_withQueueMarks` to every list the todo panel posts).
 *
 *   TPB-1 a list of the window's quest: each row its todo's badges
 *   TPB-2 a scoped list of several quests (`__all_quests__`, the QUEST TODOS views): the rows of the window's quest
 *         get theirs (their quest read from `<quest>/<file>`); a row of another quest none, even with the same id
 *   TPB-3 a list of another quest, the session list, the workspace file, a window without a quest: none
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { listGetsProcessBadges, rowProcessBadges, type ProcessBadge } from '../todoProcessBadges.js';

const badge: ProcessBadge = { process: 'todo_main', owner: '', text: 'Work › Work the todo', light: 'running', detail: '' };
const badges = new Map<string, ProcessBadge[]>([['a1', [badge]]]);

describe('todo process badges on the list rows', () => {
    test('TPB-1: a list of the window\'s quest', () => {
        assert.equal(listGetsProcessBadges('q1', 'q1'), true);
        assert.deepEqual(rowProcessBadges('q1', 'q1', { id: 'a1', sourceFile: 'todos.q1.todo.yaml' }, badges), [badge]);
        assert.equal(rowProcessBadges('q1', 'q1', { id: 'b2' }, badges), undefined, 'a todo without a process');
    });

    test('TPB-2: a scoped list of several quests', () => {
        assert.equal(listGetsProcessBadges('__all_quests__', 'q1'), true, 'the QUEST TODOS views send their scope as __all_quests__');
        assert.deepEqual(rowProcessBadges('__all_quests__', 'q1', { id: 'a1', sourceFile: 'q1/todos.q1.todo.yaml' }, badges), [badge]);
        assert.equal(rowProcessBadges('__all_quests__', 'q1', { id: 'a1', sourceFile: 'q2/todos.q2.todo.yaml' }, badges), undefined, 'another quest\'s todo of the same id');
        assert.equal(rowProcessBadges('__all_quests__', 'q1', { id: 'a1' }, badges), undefined, 'a row without its quest');
    });

    test('TPB-3: lists that get none', () => {
        for (const list of ['q2', '__session__', '__all_workspace__', '__invalid_quest__']) {
            assert.equal(listGetsProcessBadges(list, 'q1'), false, list);
            assert.equal(rowProcessBadges(list, 'q1', { id: 'a1', sourceFile: 'q1/todos.q1.todo.yaml' }, badges), undefined, list);
        }
        assert.equal(listGetsProcessBadges('q1', ''), false, 'a window without a quest');
    });
});
