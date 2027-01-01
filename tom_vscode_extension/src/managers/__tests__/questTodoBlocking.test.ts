/**
 * `blocking` through the todo manager's own writers: every path that writes a
 * todo file keeps the reverse of `blocked_by` in step
 * (tom_aiom_ts_api's blocking sync, through questTodoManager and utils/todoFileWrites.ts).
 *
 *   QBM-1 updating a todo's blocked_by writes the blocker's blocking; clearing it removes it again
 *   QBM-2 a todo created in another quest with `<quest>/<id>` in blocked_by appears as `<quest>/<id>`
 *   QBM-3 archiving the blocked todo removes it from the blocker's blocking
 *   QBM-4 the todo tools refuse `blocking` on create and update, naming the field to set instead
 *   QBM-5 a todo read back carries its blocking
 *   QBM-6 (todowrite1) a file with a reference entry another todo names in `blocked_by`: creating an unrelated todo
 *         in it leaves the reference entry exactly `id` and `ref` (its record carries the blocking) and the file
 *         passes the todo schema; a stray `blocking` written onto a reference entry before goes with the next write
 *         (the builder's, and a raw text write's sync). On the API-migration branch the sync is tom_aiom_ts_api's:
 *         `main`'s last step here (the YAML-node helper setBlocking never giving a reference entry a blocking) has no
 *         counterpart in the extension; the API pins the rule itself (its TADR-5 / TADR-6 and the conformance
 *         concept todo_quest_tree)
 */

/* eslint-disable @typescript-eslint/naming-convention -- `blocked_by` is the todo schema's YAML key */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-blocking-mgr-'));
installVscodeStub({ workspaceFolders: [tmpRoot] });

// Safe to import after the stub is wired into the resolver.
import { createTodoFromJson, findTodoById, moveTodoToSiblingByStatus, persistentTodoPath, updateTodoFromJson } from '../questTodoManager.js';
import { validateNoBlocking } from '../../tools/quest-todo-tools.js';
import { writeTodoFileText } from '../../utils/todoFileWrites.js';
import Ajv from 'ajv';
import { parse, stringify } from 'yaml';

/** The workspace's todo schema (tom_todo_model), as the _ai commit guard checks the files. */
const TODO_SCHEMA = path.join(__dirname, '..', '..', '..', '..', '..', '..', '_ai', 'schemas', 'yaml', 'todo.schema.json');

for (const q of ['qa', 'qb', 'qc', 'qd']) { fs.mkdirSync(path.join(tmpRoot, '_ai', 'quests', q), { recursive: true }); }

describe('blocking through the todo manager', () => {
    test('QBM-1: updating blocked_by writes and clears the blocker\'s blocking', () => {
        createTodoFromJson('qa', { id: 'blocker', description: 'b', status: 'not-started' });
        createTodoFromJson('qa', { id: 'waits', description: 'w', status: 'not-started' });
        updateTodoFromJson('qa', 'waits', { blocked_by: ['blocker'] });
        assert.deepEqual(findTodoById('qa', 'blocker')?.blocking, ['waits']);
        updateTodoFromJson('qa', 'waits', { blocked_by: [] });
        assert.equal(findTodoById('qa', 'blocker')?.blocking, undefined);
        updateTodoFromJson('qa', 'waits', { blocked_by: ['blocker'] });
    });

    test('QBM-2: a blocker across quests', () => {
        createTodoFromJson('qb', { id: 'far', description: 'f', status: 'not-started', blocked_by: ['qa/blocker'] });
        assert.deepEqual(findTodoById('qa', 'blocker')?.blocking, ['qb/far', 'waits']);
    });

    test('QBM-3: archiving the blocked todo removes it', () => {
        updateTodoFromJson('qa', 'waits', { status: 'completed' });
        moveTodoToSiblingByStatus(persistentTodoPath('qa'), 'waits');
        assert.deepEqual(findTodoById('qa', 'blocker')?.blocking, ['qb/far']);
    });

    test('QBM-4: the tools refuse blocking', () => {
        const message = validateNoBlocking({ blocking: ['x'] });
        assert.ok(message && /blocked_by/.test(message));
        assert.equal(validateNoBlocking({ blocked_by: ['x'] }), undefined);
        assert.equal(validateNoBlocking(undefined), undefined);
    });

    test('QBM-5: read back', () => {
        const text = fs.readFileSync(persistentTodoPath('qa'), 'utf8');
        assert.match(text, /- id: blocker[\s\S]*blocking:\n\s+- qb\/far/);
    });

    test('QBM-6: a reference entry named in blocked_by stays id and ref when the file is written', () => {
        const validate = new Ajv({ allErrors: true, strict: false }).compile(JSON.parse(fs.readFileSync(TODO_SCHEMA, 'utf8')));
        const schemaErrors = (file: string): string => {
            const ok = validate(parse(fs.readFileSync(file, 'utf8')));
            return ok ? '' : JSON.stringify(validate.errors?.slice(0, 5));
        };
        createTodoFromJson('qd', { id: 'rec1', description: 'the record', status: 'not-started' });
        const qc = persistentTodoPath('qc');
        const pointer = '  - id: rec1\n    ref: qd/rec1\n';
        const waits = '  - id: w1\n    description: waits for the record\n    status: blocked\n    blocked_by:\n      - rec1\n';
        fs.writeFileSync(qc, `todos:\n${pointer}${waits}`, 'utf8');
        createTodoFromJson('qc', { id: 'new1', description: 'an unrelated todo', status: 'not-started' });
        const entries = (parse(fs.readFileSync(qc, 'utf8')) as { todos: Array<Record<string, unknown>> }).todos;
        assert.deepEqual(entries.find((t) => t.id === 'rec1'), { id: 'rec1', ref: 'qd/rec1' }, 'the reference entry unchanged');
        assert.ok(fs.readFileSync(qc, 'utf8').includes(pointer), 'its text unchanged');
        assert.equal(schemaErrors(qc), '', 'the file passes the todo schema');
        // A stray blocking written onto the reference entry before (an older writer) goes with the next write.
        fs.writeFileSync(qc, fs.readFileSync(qc, 'utf8').replace(pointer, `${pointer}    blocking:\n      - w1\n`), 'utf8');
        assert.notEqual(schemaErrors(qc), '', 'the stray blocking fails the schema');
        createTodoFromJson('qc', { id: 'new2', description: 'another todo', status: 'not-started' });
        const after = (parse(fs.readFileSync(qc, 'utf8')) as { todos: Array<Record<string, unknown>> }).todos;
        assert.deepEqual(after.find((t) => t.id === 'rec1'), { id: 'rec1', ref: 'qd/rec1' }, 'the stray blocking removed');
        assert.equal(schemaErrors(qc), '');
        // A stray already in the file before an unrelated raw text write (a rename, a move): it goes after it, too.
        const damaged = parse(fs.readFileSync(qc, 'utf8')) as { todos: Array<Record<string, unknown>> };
        damaged.todos.find((t) => t.id === 'rec1')!.blocking = ['w1'];
        fs.writeFileSync(qc, stringify(damaged), 'utf8');
        assert.notEqual(schemaErrors(qc), '', 'the stray is in the file');
        const raw = parse(fs.readFileSync(qc, 'utf8')) as { todos: Array<Record<string, unknown>> };
        raw.todos.push({ id: 'new3', description: 'written as text', status: 'not-started' });
        writeTodoFileText(qc, stringify(raw));
        assert.deepEqual((parse(fs.readFileSync(qc, 'utf8')) as { todos: Array<Record<string, unknown>> }).todos.find((t) => t.id === 'rec1'), { id: 'rec1', ref: 'qd/rec1' }, 'removed after a raw write');
        assert.equal(schemaErrors(qc), '');
    });
});
