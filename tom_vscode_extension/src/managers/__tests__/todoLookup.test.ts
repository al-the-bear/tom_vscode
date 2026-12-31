/**
 * Finding one todo without materialising every todo file (todolookup1; managers/questTodoManager.ts `findTodoById`,
 * `findTodoByIdInFile`, `readAllTodos`). A quest's archive can be 15 MB (tom_core's): a lookup parsed and
 * cloned every file of the quest, archives included, each time, and froze the windows.
 *
 *   TLKP-1 lookups of live ids parse the live file once and never touch the archive; only the item returned is cloned
 *   TLKP-2 an archived id: the archive parsed once, later lookups parse nothing; one item cloned per lookup
 *   TLKP-3 a caller cannot change the todo another caller reads (the record is read-only); a pointer entry still
 *          answers its record
 *   TLKP-4 a changed live file is parsed again alone; a removed todo is not found
 *   TLKP-5 the shared read-only list: the todos without a clone
 *   TLKP-6 timing guard on a synthetic 15 MB archive: after its one parse, 500 lookups take well under a second
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const tmpRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'todo-lookup-')));
installVscodeStub({ workspaceFolders: [tmpRoot] });

import { clearTodoFileCache, findTodoById, findTodoByIdInFile, readAllTodos, todoLookupStats, ALL_TODO_FILES } from '../questTodoManager.js';

const Q = 'big';
const OTHER = 'rec';
const qDir = path.join(tmpRoot, '_ai', 'quests', Q);
const oDir = path.join(tmpRoot, '_ai', 'quests', OTHER);
fs.mkdirSync(qDir, { recursive: true });
fs.mkdirSync(oDir, { recursive: true });
const live = path.join(qDir, `todos.${Q}.todo.yaml`);
const archive = path.join(qDir, `todos-archived.${Q}.todo.yaml`);
const deleted = path.join(qDir, `todos-deleted.${Q}.todo.yaml`);

const entry = (id: string, status: string, extra = ''): string => `  - id: ${id}\n    title: Todo ${id}\n    status: ${status}\n${extra}`;
const NOTES = 'x'.repeat(6400);
const ARCHIVED = 2400;
function writeLive(titleOfL1 = 'Todo l1'): void {
    fs.writeFileSync(live, `todos:\n${entry('l1', 'not-started').replace('title: Todo l1', `title: ${titleOfL1}`)}${entry('l2', 'in-progress')}${entry('p1', 'not-started').replace(/    title: .*\n    status: .*\n/, `    ref: ${OTHER}/r1\n`)}`);
}
writeLive();
fs.writeFileSync(deleted, `todos:\n${entry('d1', 'cancelled')}`);
fs.writeFileSync(archive, `todos:\n${Array.from({ length: ARCHIVED }, (_, i) => entry(`a${i}`, 'completed', `    notes: |-\n      ${NOTES}\n`)).join('')}`);
fs.writeFileSync(path.join(oDir, `todos.${OTHER}.todo.yaml`), `todos:\n${entry('r1', 'not-started')}`);

/** The parses and cloned items one call costs. */
function costOf<T>(fn: () => T): { result: T; parses: number; cloned: number } {
    const before = todoLookupStats();
    const result = fn();
    const after = todoLookupStats();
    return { result, parses: after.parses - before.parses, cloned: after.clonedItems - before.clonedItems };
}

describe('finding one todo', () => {
    test('TLKP-1: live ids never touch the archive', () => {
        clearTodoFileCache();
        const first = costOf(() => findTodoById(Q, 'l1'));
        assert.equal(first.result?.title, 'Todo l1');
        assert.equal(first.parses, 1, 'the live file alone');
        assert.equal(first.cloned, 1, 'the item returned alone');
        const many = costOf(() => { for (let i = 0; i < 50; i++) { findTodoById(Q, i % 2 ? 'l1' : 'l2'); } });
        assert.equal(many.parses, 0);
        assert.equal(many.cloned, 50);
    });

    test('TLKP-2: an archived id parses the archive once', () => {
        clearTodoFileCache();
        const first = costOf(() => findTodoById(Q, 'a1234'));
        assert.equal(first.result?.status, 'completed');
        assert.match(String(first.result?.sourceFile), /todos-archived\.big\.todo\.yaml$/);
        assert.ok(first.parses <= 3, `each file parsed at most once (${first.parses})`);
        assert.equal(first.cloned, 1);
        const again = costOf(() => { for (let i = 0; i < 100; i++) { findTodoById(Q, `a${i}`); } });
        assert.equal(again.parses, 0, 'unchanged files are not parsed again');
        assert.equal(again.cloned, 100, 'one item cloned per lookup, never the archive');
        assert.equal(costOf(() => findTodoById(Q, 'd1')).result?.status, 'cancelled', 'the deleted file is reached too');
        assert.equal(findTodoById(Q, 'nope'), undefined);
    });

    test('TLKP-3: the caller\'s own item; a pointer answers its record', () => {
        clearTodoFileCache();
        const a = findTodoById(Q, 'l1')!;
        assert.throws(() => { (a as { title?: string }).title = 'changed by a caller'; }, TypeError, 'a read-only record');
        assert.equal(findTodoById(Q, 'l1')!.title, 'Todo l1');
        const inFile = findTodoByIdInFile(live, 'l2')!;
        assert.throws(() => { (inFile as { status: string }).status = 'completed'; }, TypeError, 'a read-only record');
        assert.equal(findTodoByIdInFile(live, 'l2')!.status, 'in-progress');
        const p = findTodoById(Q, 'p1')!;
        assert.deepEqual([p.id, p.ref, p.recordQuest, p.title], ['p1', `${OTHER}/r1`, OTHER, 'Todo r1']);
    });

    test('TLKP-4: a changed live file is parsed again alone', () => {
        clearTodoFileCache();
        findTodoById(Q, 'a1');
        writeLive('Renamed');
        const after = costOf(() => findTodoById(Q, 'l1'));
        assert.equal(after.result?.title, 'Renamed');
        assert.equal(after.parses, 1, 'the archive is not parsed again');
        assert.equal(costOf(() => findTodoById(Q, 'a5')).parses, 0);
        fs.writeFileSync(live, `todos:\n${entry('l2', 'in-progress')}`);
        assert.equal(findTodoById(Q, 'l1'), undefined, 'a removed todo is not found');
        writeLive();
    });

    test('TLKP-5: the shared list', () => {
        clearTodoFileCache();
        readAllTodos(Q);
        const shared = costOf(() => readAllTodos(Q, ALL_TODO_FILES));
        assert.equal(shared.result.length, 3 + 1 + ARCHIVED);
        assert.equal(shared.cloned, 0, 'no clone');
        assert.deepEqual(shared.result.filter((t) => t.id === 'l2'), readAllTodos(Q).filter((t) => t.id === 'l2'));
        // One reader (04c_agkit7): the live files' records are the shared, read-only ones too, never copied.
        const live = costOf(() => readAllTodos(Q));
        assert.equal(live.cloned, 0, 'no copy of the live files either');
        assert.equal(live.result.find((t) => t.id === 'l2'), readAllTodos(Q).find((t) => t.id === 'l2'), 'the same record every call');
        assert.ok(Object.isFrozen(live.result[0]), 'read-only');
    });

    test('TLKP-6: timing guard on a 15 MB archive', () => {
        assert.ok(fs.statSync(archive).size > 15_000_000, 'a 15 MB archive');
        clearTodoFileCache();
        findTodoById(Q, 'a0');
        const started = process.hrtime.bigint();
        for (let i = 0; i < 500; i++) { findTodoById(Q, `a${(i * 7) % ARCHIVED}`); findTodoById(Q, 'l1'); }
        const ms = Number(process.hrtime.bigint() - started) / 1e6;
        assert.ok(ms < 1000, `1000 lookups after the one parse took ${ms.toFixed(0)} ms`);
    });
});
