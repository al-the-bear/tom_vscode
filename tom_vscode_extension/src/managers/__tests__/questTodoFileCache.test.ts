/**
 * The parse cache of `readTodoFile` (questTodoManager.ts).
 *
 * The queue editor's state asks for the same todo files many times per build
 * (`findTodoById` per item and stage); parsing a todo file of thousands of
 * lines each time blocked the extension host for seconds. The file is parsed
 * once per version (its stat), and every caller gets its own copies.
 *
 *   TFC-1 a second read of an unchanged file does not parse again and returns equal todos
 *   TFC-2 a changed file is read again (same size included: mtime / inode decide)
 *   TFC-3 a caller changing the returned todos changes nothing for the next caller: the records are read-only, a change
 *         is refused where it is made
 *   TFC-4 a removed file reads as no todos; a recreated one is read again
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-cache-'));
installVscodeStub({ workspaceFolders: [tmpRoot] });

import { readTodoFile, clearTodoFileCache } from '../questTodoManager.js';

const file = path.join(tmpRoot, 'todos.cache.todo.yaml');
const yamlOf = (title: string) => `todos:\n  - id: a1\n    title: ${title}\n    status: not-started\n    tags: [x]\n`;

function writeWithTime(text: string, seconds: number): void {
    fs.writeFileSync(file, text);
    const t = new Date(Date.UTC(2026, 0, 1, 0, 0, seconds));
    fs.utimesSync(file, t, t);
}

describe('readTodoFile cache', () => {
    test('TFC-1: an unchanged file is parsed once', () => {
        clearTodoFileCache();
        writeWithTime(yamlOf('one'), 1);
        const first = readTodoFile(file);
        const started = process.hrtime.bigint();
        for (let i = 0; i < 200; i++) { readTodoFile(file); }
        const second = readTodoFile(file);
        assert.equal(first[0].title, 'one');
        assert.deepEqual(second, first);
        assert.notEqual(second, first, 'a new array each call');
        assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 2000, '200 reads of an unchanged file stay cheap');
    });

    test('TFC-2: a changed file is read again', () => {
        clearTodoFileCache();
        writeWithTime(yamlOf('one'), 1);
        assert.equal(readTodoFile(file)[0].title, 'one');
        writeWithTime(yamlOf('two'), 2);
        assert.equal(readTodoFile(file)[0].title, 'two', 'same size, other mtime');
        fs.renameSync(file, file + '.old');
        fs.writeFileSync(file + '.new', yamlOf('six'));
        fs.renameSync(file + '.new', file);
        fs.rmSync(file + '.old');
        assert.equal(readTodoFile(file)[0].title, 'six', 'replaced by rename');
    });

    test('TFC-3: the returned todos are the caller\'s own', () => {
        clearTodoFileCache();
        writeWithTime(yamlOf('one'), 3);
        const a = readTodoFile(file);
        // The records are shared and read-only (04c_agkit7): the change is refused, not made on a copy.
        assert.throws(() => { (a[0] as { title?: string }).title = 'changed'; }, TypeError);
        assert.throws(() => { (a[0].tags as string[]).push('y'); }, TypeError);
        const b = readTodoFile(file);
        assert.equal(b[0].title, 'one');
        assert.deepEqual(b[0].tags, ['x']);
    });

    test('TFC-4: a removed file reads as none, a recreated one again', () => {
        clearTodoFileCache();
        writeWithTime(yamlOf('one'), 4);
        assert.equal(readTodoFile(file).length, 1);
        fs.rmSync(file);
        assert.deepEqual(readTodoFile(file), []);
        writeWithTime(yamlOf('back'), 4);
        assert.equal(readTodoFile(file)[0].title, 'back');
    });
});
