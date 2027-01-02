/**
 * The workspace's todos (qr15; managers/questTodoManager.ts readWorkspaceTodos, readWorkspaceQuestTodos,
 * listWorkspaceTodoFiles; tomAi_listWorkspaceQuestTodos), in a sandbox whose `_ai` is a symlink onto a clone beside
 * the workspace folder, as on a machine where every workspace links the root's `_ai`.
 *
 *   WSTD-1 every quest under `_ai/quests/` is read through the symlink: its live todo files (a topic file too), not
 *          its archived or suggested siblings; `questId` is the quest folder, `sourceFile` the file in it
 *   WSTD-2 nothing stray: a `ztmp/` sandbox holding `_ai/quests/q1/todos.q1.todo.yaml` and a worktree's
 *          `fixtures/todo/*.todo.yaml` are not read
 *   WSTD-3 the manager's lists: the quest files relative to the workspace root (`_ai/quests/<quest>/<file>`, read back
 *          by workspaceTodoFilePath) and the root's `workspace.todo.yaml`
 *   WSTD-4 tomAi_listWorkspaceQuestTodos answers the quests' todos with `byQuest` per quest folder
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const sandbox = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-todos-')));
const ws = path.join(sandbox, 'ws');
const clone = path.join(sandbox, 'ai_clone');

/** A todo file holding the todos `ids`, for quest `quest`. */
function put(file: string, quest: string, ...ids: string[]): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `quest: ${quest}\ntodos:\n${ids.map((id) => `  - id: ${id}\n    description: ${id}\n    status: not-started\n`).join('')}`, 'utf-8');
}

put(path.join(clone, 'quests', 'qa', 'todos.qa.todo.yaml'), 'qa', 'qa1');
put(path.join(clone, 'quests', 'qa', 'todos-archived.qa.todo.yaml'), 'qa', 'qa9');
put(path.join(clone, 'quests', 'qb', 'todos.qb.todo.yaml'), 'qb', 'qb1');
put(path.join(clone, 'quests', 'qb', 'topic.qb.todo.yaml'), 'qb', 'qb2');
put(path.join(clone, 'quests', 'qb', 'todos-suggested.qb.todo.yaml'), 'qb', 'qb8');
fs.mkdirSync(ws, { recursive: true });
fs.symlinkSync(path.relative(ws, clone), path.join(ws, '_ai'));
put(path.join(ws, 'ztmp', 'vscode_extension_261113_vscimpb77_doublesubmit-x', 'ws', '_ai', 'quests', 'q1', 'todos.q1.todo.yaml'), 'q1', 'stray1');
put(path.join(ws, 'tom_ai', 'ai_build@api_migration', 'fixtures', 'todo', 'todos.f.todo.yaml'), 'f', 'stray2');
put(path.join(ws, 'workspace.todo.yaml'), 'workspace', 'w1');

installVscodeStub({ workspaceFolders: [ws] });

// Safe to import after the stub is wired into the resolver.
import { listWorkspaceTodoFiles, readWorkspaceQuestTodos, readWorkspaceTodos, workspaceTodoFilePath } from '../questTodoManager.js';
import { WORKSPACE_TODO_LIST_TOOL_NEW } from '../../tools/chat-enhancement-tools.js';

describe('the workspace todos (qr15)', () => {
    test('WSTD-1: every quest, through the _ai symlink, its live files only', () => {
        assert.ok(fs.lstatSync(path.join(ws, '_ai')).isSymbolicLink(), 'the fixture links _ai');
        const rows = readWorkspaceQuestTodos().map((r) => [r.questId, r.sourceFile, r.todo.id]);
        assert.deepEqual(rows, [
            ['qa', 'todos.qa.todo.yaml', 'qa1'],
            ['qb', 'todos.qb.todo.yaml', 'qb1'],
            ['qb', 'topic.qb.todo.yaml', 'qb2'],
        ]);
    });

    test('WSTD-2: nothing from ztmp/, fixtures or worktrees', () => {
        const ids = readWorkspaceTodos().map((t) => t.id);
        for (const stray of ['stray1', 'stray2', 'qa9', 'qb8']) { assert.ok(!ids.includes(stray), `${stray} is not read`); }
    });

    test('WSTD-3: the files relative to the workspace root, read back', () => {
        assert.deepEqual(listWorkspaceTodoFiles(), [
            '_ai/quests/qa/todos.qa.todo.yaml',
            '_ai/quests/qb/todos.qb.todo.yaml',
            '_ai/quests/qb/topic.qb.todo.yaml',
            'workspace.todo.yaml',
        ]);
        const todos = readWorkspaceTodos();
        assert.deepEqual(todos.map((t) => [t.id, t._sourceFile]), [
            ['qa1', '_ai/quests/qa/todos.qa.todo.yaml'],
            ['qb1', '_ai/quests/qb/todos.qb.todo.yaml'],
            ['qb2', '_ai/quests/qb/topic.qb.todo.yaml'],
            ['w1', 'workspace.todo.yaml'],
        ]);
        for (const rel of listWorkspaceTodoFiles()) { assert.ok(fs.existsSync(workspaceTodoFilePath(rel)), `${rel} resolves`); }
    });

    test('WSTD-4: the tool lists the quests\' todos by quest folder', async () => {
        const answer = JSON.parse(await WORKSPACE_TODO_LIST_TOOL_NEW.execute({}));
        assert.equal(answer.ok, true);
        assert.deepEqual(answer.byQuest, { qa: 1, qb: 2 });
        assert.deepEqual(answer.items.map((i: { questId: string; sourceFile: string; id: string }) => [i.questId, i.sourceFile, i.id]), [
            ['qa', 'todos.qa.todo.yaml', 'qa1'],
            ['qb', 'todos.qb.todo.yaml', 'qb1'],
            ['qb', 'topic.qb.todo.yaml', 'qb2'],
        ]);
    });
});
