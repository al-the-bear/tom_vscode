/**
 * The todo as the generated record (idea agentkit_and_om, 04c_agkit4): the record side of questTodoManager.ts.
 *
 *   QTR-1 every key of the definition maps to a record field and back (camelCase ↔ file key), checked on the
 *         conformance fixtures' largest todo file: each field the record holds has the key the file wrote
 *   QTR-2 an item read from a file becomes a record with its source file; keys the definition does not know, and a
 *         value it refuses, stay in `extra` (the todo never disappears); the item of a record reads as before
 *   QTR-3 record field changes become the file keys the writers take: nested records through their `toJson`,
 *         `null` a removal; an unknown field is refused
 *   QTR-4 the record readers and writers on a quest: create from fields, update by field, read by id and per file
 */

/* eslint-disable @typescript-eslint/naming-convention -- the todo file's keys are the subject of these cases */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parse } from 'yaml';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const WS = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'todo-record-')));
fs.mkdirSync(path.join(WS, '_ai', 'quests', 'rq'), { recursive: true });
installVscodeStub({ workspaceFolders: [WS] });
after(() => fs.rmSync(WS, { recursive: true, force: true }));

import { TodoRecord, TodoScope } from 'tom_aiom_ts';
import {
    createTodoRecord,
    findTodoRecordById,
    readTodoFileRecords,
    todoFileKeyOf,
    todoItemOf,
    todoRecordOf,
    todoUpdatesOf,
    updateTodoRecord,
    type QuestTodoItem,
} from '../questTodoManager.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
const FIXTURES = path.resolve(EXT, '..', '..', 'ai_build@api_migration', 'tom_ai_om', 'tom_aiom_conformance', 'fixtures', 'pom', 'todo');

describe('the todo record (questTodoManager)', () => {
    test('QTR-1 every key maps to a record field and back', () => {
        for (const key of TodoRecord.jsonKeys) {
            const field = key.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase());
            assert.equal(todoFileKeyOf(field), key, `${field} ↔ ${key}`);
        }
        const raw = parse(fs.readFileSync(path.join(FIXTURES, 'largest.todo.yaml'), 'utf8')) as { todos: Array<Record<string, unknown>> };
        let checked = 0;
        for (const entry of raw.todos) {
            let record: TodoRecord;
            try { record = TodoRecord.fromJson(entry); } catch { continue; }
            for (const [field, value] of Object.entries(record)) {
                if (value === undefined) { continue; }
                assert.ok(todoFileKeyOf(field) in entry, `${String(entry.id)}: ${field} has the key ${todoFileKeyOf(field)}`);
                checked++;
            }
        }
        assert.ok(checked > 50, `fields checked: ${checked}`);
    });

    test('QTR-2 an item as a record, unknown keys and refused values in extra', () => {
        const item = {
            id: 'r1', description: 'D', status: 'not-started', title: 'T',
            blocked_by: ['b1'], comprised_of: ['m1'], scope: { projects: ['p'] },
            _sourceFile: 'todos.rq.todo.yaml', recordQuest: 'other',
            _extra: { hand_written: 'kept', repeat_count: 'not a number' },
        } as unknown as QuestTodoItem;
        const rec = todoRecordOf(item);
        assert.ok(rec instanceof TodoRecord);
        assert.deepEqual([rec.id, rec.title, rec.blockedBy, rec.comprisedOf], ['r1', 'T', ['b1'], ['m1']]);
        assert.ok(rec.scope instanceof TodoScope);
        assert.deepEqual(rec.scope?.projects, ['p']);
        assert.equal(rec.sourceFile, 'todos.rq.todo.yaml');
        assert.equal(rec.recordQuest, 'other');
        assert.deepEqual(rec.extra, { hand_written: 'kept', repeat_count: 'not a number' }, 'an unknown key and a refused value are kept');
        assert.equal(todoRecordOf(item), rec, 'made once per item');
        const back = todoItemOf(rec);
        assert.deepEqual([back.id, back.title, back.blocked_by, back._sourceFile, back.recordQuest], ['r1', 'T', ['b1'], 'todos.rq.todo.yaml', 'other']);
        assert.equal((back as { _extra?: Record<string, unknown> })._extra?.hand_written, 'kept');
        const bare = todoRecordOf({ id: 'r2' } as unknown as QuestTodoItem);
        assert.deepEqual([bare.description, bare.status], ['', 'not-started'], 'the required fields defaulted as the item reader did');
    });

    test('QTR-3 record field changes as file keys', () => {
        assert.deepEqual(todoUpdatesOf({ blockedBy: ['x'], workType: 'none', title: null }), { blocked_by: ['x'], work_type: 'none', title: null });
        assert.deepEqual(todoUpdatesOf({ scope: new TodoScope({ projects: ['p1'] }) }), { scope: { projects: ['p1'] } }, 'a nested record as its file form');
        assert.deepEqual(todoUpdatesOf({}), {});
        assert.throws(() => todoUpdatesOf({ nonsense: 1 } as never), /"nonsense" is no field of the todo record/);
    });

    test('QTR-4 the record readers and writers', () => {
        const created = createTodoRecord('rq', { id: 'q1_alaa-x', description: 'Do x', status: 'not-started', blockedBy: ['q0'], userAction: true });
        assert.equal(created.sourceFile, 'todos.rq.todo.yaml');
        const text = fs.readFileSync(path.join(WS, '_ai', 'quests', 'rq', 'todos.rq.todo.yaml'), 'utf8');
        assert.match(text, /blocked_by:\n\s+- q0/);
        assert.match(text, /user_action: true/);
        const changed = updateTodoRecord('rq', 'q1_alaa-x', { status: 'blocked', blockedBy: null, notes: 'n' });
        assert.deepEqual([changed?.status, changed?.blockedBy, changed?.notes], ['blocked', undefined, 'n']);
        const found = findTodoRecordById('rq', 'q1_alaa-x');
        assert.deepEqual([found?.status, found?.userAction], ['blocked', true]);
        assert.deepEqual(readTodoFileRecords(path.join(WS, '_ai', 'quests', 'rq', 'todos.rq.todo.yaml')).map((t) => t.id), ['q1_alaa-x']);
        assert.equal(updateTodoRecord('rq', 'nope', { notes: 'x' }), undefined);
    });
});
