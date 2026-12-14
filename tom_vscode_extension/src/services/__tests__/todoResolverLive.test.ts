/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The live todo resolver reads each todo file once while it is unchanged (todolookup2; services/todoResolverLive.ts
 * `liveTodoSource`, utils/todoResolver.ts `TodoSource.todoEntries`). Every live caller builds a new resolver per call,
 * which parsed every todo file of each quest it touched — archives included — each time.
 *
 *   TRC-1 N resolvers over unchanged files parse each file once; a changed file alone is parsed again; a removed
 *         file is gone from the next resolver
 *   TRC-2 the entries handed out are frozen (a caller cannot change what the next resolver reads): a write throws,
 *         nested lists too; the resolution answers the same record, unchanged
 *   TRC-3 a file that does not parse is an `invalidEntry` finding, as before, and is not parsed again while unchanged
 *   TRC-4 a source without the pre-parsed read (a memory source) still resolves as before
 */

import test, { describe, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'todo-resolver-live-')));
installVscodeStub({ workspaceFolders: [ROOT] });

import { clearTodoSourceCache, liveTodoResolver, liveTodoSource, todoSourceStats } from '../todoResolverLive.js';
import { TodoResolver, memoryTodoSource } from '../../utils/todoResolver.js';

after(() => fs.rmSync(ROOT, { recursive: true, force: true }));
const write = (quest: string, name: string, text: string): string => {
    const file = path.join(ROOT, quest, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
};
const todos = (...items: string[]): string => `todos:\n${items.join('')}`;
const item = (id: string, extra = '', status = 'not-started'): string => `  - id: ${id}\n    title: T ${id}\n    status: ${status}\n${extra}`;

write('qa', 'todos.qa.todo.yaml', todos(item('a1'), item('g1', '    comprised_of: [a1, qb/b1]\n', 'group'), item('p1', '    ref: qb/b1\n')));
write('qa', 'todos-archived.qa.todo.yaml', todos(item('old1', '', 'completed')));
write('qb', 'todos.qb.todo.yaml', todos(item('b1', '    tags: [x, y]\n')));
/** Every todo file the resolvers below read. */
const FILES = 3;

/** The parses one call costs. */
function parsesOf<T>(fn: () => T): { result: T; parses: number } {
    const before = todoSourceStats().parses;
    const result = fn();
    return { result, parses: todoSourceStats().parses - before };
}

describe('the live todo resolver', () => {
    test('TRC-1: each unchanged file is parsed once', () => {
        clearTodoSourceCache();
        const first = parsesOf(() => liveTodoResolver(ROOT).resolve('qa', 'p1'));
        assert.equal(first.result.record?.entry.id, 'b1', 'the pointer resolves to its record');
        const { root } = liveTodoResolver(ROOT).members('qa', 'g1');
        assert.deepEqual(root.members.map((m) => m.resolution.record?.entry.id), ['a1', 'b1']);
        // Every file read now; N more resolvers parse nothing.
        parsesOf(() => { for (const q of ['qa', 'qb']) { liveTodoResolver(ROOT).liveEntries(q); liveTodoResolver(ROOT).resolve(q, 'old1'); } });
        const many = parsesOf(() => { for (let i = 0; i < 25; i++) { const r = liveTodoResolver(ROOT); r.resolve('qa', 'p1'); r.resolve('qa', 'old1'); r.liveEntries('qb'); } });
        assert.equal(many.parses, 0, 'unchanged files are not parsed again');
        assert.ok(todoSourceStats().parses <= FILES, `each file parsed at most once (${todoSourceStats().parses})`);
        // A changed file alone is parsed again.
        write('qb', 'todos.qb.todo.yaml', todos(item('b1', '    tags: [x, y]\n'), item('b2')));
        const changed = parsesOf(() => { const r = liveTodoResolver(ROOT); r.resolve('qa', 'p1'); r.resolve('qb', 'b2'); r.resolve('qa', 'old1'); });
        assert.equal(changed.parses, 1, 'the changed file, nothing else');
        assert.equal(liveTodoResolver(ROOT).resolve('qb', 'b2').record?.entry.id, 'b2');
        // A removed file is gone from the next resolver.
        fs.rmSync(path.join(ROOT, 'qa', 'todos-archived.qa.todo.yaml'));
        assert.equal(liveTodoResolver(ROOT).resolve('qa', 'old1').record, undefined);
        write('qa', 'todos-archived.qa.todo.yaml', todos(item('old1', '', 'completed')));
    });

    test('TRC-2: the shared entries are read-only', () => {
        clearTodoSourceCache();
        const record = liveTodoResolver(ROOT).resolve('qb', 'b1').record!;
        assert.ok(Object.isFrozen(record.entry));
        assert.throws(() => { (record.entry as Record<string, unknown>).status = 'completed'; }, TypeError);
        assert.throws(() => { (record.entry.tags as string[]).push('z'); }, TypeError, 'nested lists too');
        const again = liveTodoResolver(ROOT).resolve('qb', 'b1').record!;
        assert.equal(again.entry.status, 'not-started');
        assert.deepEqual(again.entry.tags, ['x', 'y']);
        // A copy is the caller's to change.
        const copy = { ...again.entry, status: 'completed' };
        assert.equal(copy.status, 'completed');
    });

    test('TRC-3: a file that does not parse', () => {
        clearTodoSourceCache();
        write('qc', 'todos.qc.todo.yaml', 'todos: [unclosed\n');
        const r = parsesOf(() => liveTodoResolver(ROOT).check(['qc']));
        assert.ok(r.result.some((f) => f.code === 'invalidEntry' && f.todo === 'qc/todos.qc.todo.yaml'), JSON.stringify(r.result));
        assert.equal(r.parses, 1);
        assert.equal(parsesOf(() => liveTodoResolver(ROOT).check(['qc'])).parses, 0, 'not parsed again while unchanged');
        fs.rmSync(path.join(ROOT, 'qc'), { recursive: true, force: true });
    });

    test('TRC-4: a source without the pre-parsed read', () => {
        const source = memoryTodoSource({ qa: { 'todos.qa.todo.yaml': todos(item('a1'), item('p1', '    ref: qb/b1\n')) }, qb: { 'todos.qb.todo.yaml': todos(item('b1')) } });
        assert.equal(source.todoEntries, undefined);
        assert.equal(new TodoResolver(source).resolve('qa', 'p1').record?.entry.id, 'b1');
        assert.equal(typeof liveTodoSource(ROOT).todoEntries, 'function');
    });
});
