/**
 * `decision-needed` is a stored status (pefix1).
 *
 * Into it by itself: a todo filed with an open decision, or one that gets a
 * new open decision. Out of it only explicitly: another status set by the user
 * or an agent, or `releaseDecisions` (the Q and A editor's Answer done).
 * Writing an answer into a decision never changes the status.
 */

import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-decision-status-'));
installVscodeStub({ workspaceFolders: [tmpRoot] });

// Safe to import after the stub is wired into the resolver.
import { createTodo, findTodoById, releaseDecisions, updateTodo } from '../questTodoManager.js';
import { answerTodoDecisions } from '../../utils/todoDecisions.js';
import type { QuestTodoItem } from '../questTodoManager.js';

const QUEST = 'dsquest';
const OPEN = [{ summary: 'Which store', decision_needed: 'Where? (a) file (b) db' }];
const ANSWERED = [{ summary: 'Which store', decision_needed: 'Where? (a) file (b) db', decision: '(a)' }];

function todo(id: string, fields: Record<string, unknown>): Omit<QuestTodoItem, '_sourceFile'> {
    return { id, title: id, description: id, ...fields } as unknown as Omit<QuestTodoItem, '_sourceFile'>;
}
function statusOf(id: string): string | undefined {
    return findTodoById(QUEST, id)?.status;
}

describe('decision-needed is a stored status', () => {
    after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

    test('QTDS-1: filing with an open decision sets the status', () => {
        createTodo(QUEST, todo('ds1_a', { decisions: OPEN }));
        createTodo(QUEST, todo('ds1_b', { status: 'not-started', decisions: OPEN }));
        createTodo(QUEST, todo('ds1_c', { status: 'blocked', decisions: OPEN }));
        createTodo(QUEST, todo('ds1_d', { status: 'not-started', decisions: ANSWERED }));
        assert.equal(statusOf('ds1_a'), 'decision-needed', 'no status given');
        assert.equal(statusOf('ds1_b'), 'decision-needed', 'not-started given');
        assert.equal(statusOf('ds1_c'), 'blocked', 'a blocked todo keeps its status');
        assert.equal(statusOf('ds1_d'), 'not-started', 'every decision answered');
    });

    test('QTDS-2: a new open decision sets the status', () => {
        createTodo(QUEST, todo('ds2_a', { status: 'not-started' }));
        updateTodo(QUEST, 'ds2_a', { decisions: OPEN } as Partial<QuestTodoItem>);
        assert.equal(statusOf('ds2_a'), 'decision-needed');
        createTodo(QUEST, todo('ds2_b', { status: 'not-started' }));
        updateTodo(QUEST, 'ds2_b', { decisions: OPEN, status: 'in-progress' } as Partial<QuestTodoItem>);
        assert.equal(statusOf('ds2_b'), 'in-progress', 'a status passed with it wins');
    });

    test('QTDS-3: answering keeps the status', () => {
        createTodo(QUEST, todo('ds3_a', { decisions: OPEN }));
        const update = answerTodoDecisions(findTodoById(QUEST, 'ds3_a')?.decisions, { 0: '(b) the db' });
        updateTodo(QUEST, 'ds3_a', update as Partial<QuestTodoItem>);
        assert.equal(statusOf('ds3_a'), 'decision-needed', 'every decision answered, the status stays');
    });

    test('QTDS-4: the explicit ways out', () => {
        createTodo(QUEST, todo('ds4_a', { decisions: ANSWERED, status: 'decision-needed' }));
        assert.deepEqual(releaseDecisions(QUEST, 'ds4_a'), { ok: true, status: 'not-started', changed: true });
        assert.equal(statusOf('ds4_a'), 'not-started');
        assert.deepEqual(releaseDecisions(QUEST, 'ds4_a'), { ok: true, status: 'not-started', changed: false }, 'not in the status: left as it is');

        createTodo(QUEST, todo('ds4_g', { decisions: ANSWERED, status: 'decision-needed', comprised_of: ['ds4_a'] }));
        assert.equal(releaseDecisions(QUEST, 'ds4_g').ok && statusOf('ds4_g'), 'group', 'a group todo goes back to group');

        createTodo(QUEST, todo('ds4_b', { decisions: OPEN }));
        updateTodo(QUEST, 'ds4_b', { status: 'in-progress' } as Partial<QuestTodoItem>);
        assert.equal(statusOf('ds4_b'), 'in-progress', 'a status set by hand or by an agent, even with a decision open');
    });
});
