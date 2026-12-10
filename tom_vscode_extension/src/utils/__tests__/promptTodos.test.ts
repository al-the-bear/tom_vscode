/**
 * Prompt todos (collab_execution 05_cex3, utils/promptTodos.ts): a queued prompt run through a process lives in a todo
 * of its session's todo list, never in the quest's todo files, and is erased once processed.
 *
 *   PT-1 the id: `prompt_<date code>-<item id>`, recognised by its prefix
 *   PT-2 created in the session's todo list (the file made when missing, other todos kept), found again across files
 *   PT-3 the process's position written into its `processes`
 *   PT-4 erased; erasing again or from a missing file answers false
 */

import test, { describe, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parse } from 'yaml';

import { createPromptTodo, erasePromptTodo, findPromptTodo, isPromptTodoId, promptTodoId, writePromptTodoEntries } from '../promptTodos';

const EXT = path.join(__dirname, '..', '..', '..');
const SANDBOX = fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261209_05_cex3_prompttodos-'));
after(() => { fs.rmSync(SANDBOX, { recursive: true, force: true }); });

const NOW = new Date(2026, 11, 9, 14, 5);
const FILE = path.join(SANDBOX, 'history', 'host', 'sessions', 'default@chg1', 'session-todos.todo.yaml');
const OTHER = path.join(SANDBOX, 'history', 'host', 'sessions', 'other', 'session-todos.todo.yaml');

describe('prompt todos', () => {
    test('PROMPTTO-1: the id', () => {
        const id = promptTodoId('Q_1765/AbC', NOW);
        assert.match(id, /^prompt_[a-zäñößü]{4}-q-1765-abc$/);
        assert.equal(isPromptTodoId(id), true);
        assert.equal(isPromptTodoId('x1_abcd-thing'), false);
    });

    test('PROMPTTO-2: created in the session todo list and found again', () => {
        fs.mkdirSync(path.dirname(OTHER), { recursive: true });
        fs.writeFileSync(OTHER, 'todos:\n  - id: wt-1\n    title: a step\n    status: pending\n');
        const id = promptTodoId('item-1', NOW);
        const made = createPromptTodo(FILE, { id, prompt: 'Refactor the parser\nand test it', origin: 'queue item item-1', now: NOW });
        assert.equal(made.title, 'Prompt: Refactor the parser');
        assert.ok(fs.existsSync(FILE), 'the file is made');
        createPromptTodo(OTHER, { id: promptTodoId('item-2', NOW), prompt: 'second', origin: 'queue item item-2', now: NOW });
        const other = parse(fs.readFileSync(OTHER, 'utf8')) as { todos: Array<{ id: string }> };
        assert.deepEqual(other.todos.map((t) => t.id), ['wt-1', promptTodoId('item-2', NOW)], 'the other todos are kept');
        const found = findPromptTodo([OTHER, FILE], id);
        assert.equal(found?.file, FILE);
        assert.equal(found?.todo.description, 'Refactor the parser\nand test it');
        assert.equal(found?.todo.status, 'in-progress');
        assert.deepEqual(found?.todo.processes, []);
        assert.equal(findPromptTodo([OTHER, FILE], 'prompt_none'), undefined);
    });

    test('PROMPTTO-3: the process position written', () => {
        const id = promptTodoId('item-1', NOW);
        writePromptTodoEntries(FILE, id, [{ process: 'prompt_qa', run: 'chg1', position: { phase: 'check' }, status: 'running' }]);
        assert.deepEqual(findPromptTodo([FILE], id)?.todo.processes, [{ process: 'prompt_qa', run: 'chg1', position: { phase: 'check' }, status: 'running' }]);
        assert.throws(() => writePromptTodoEntries(FILE, 'prompt_none', []), /no prompt todo/);
    });

    test('PROMPTTO-4: erased', () => {
        const id = promptTodoId('item-1', NOW);
        assert.equal(erasePromptTodo(FILE, id), true);
        assert.equal(findPromptTodo([FILE], id), undefined);
        assert.equal(erasePromptTodo(FILE, id), false);
        assert.equal(erasePromptTodo(path.join(SANDBOX, 'missing.todo.yaml'), id), false);
    });
});
