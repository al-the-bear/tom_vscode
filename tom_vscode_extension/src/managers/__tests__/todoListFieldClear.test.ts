/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * An emptied list field from the todo panel's save (`[]`, media/questTodoPanel/main.js `qtFormList`) removes the field
 * from the todo file (questTodoManager `updateTodoInFile`); a todo that never had it is not rewritten for it
 * (utils/todoFormSave.ts `todoFormUnchanged` reads `[]` and absent as the same).
 *
 *   TLFC-1 `[]` for tags, dependencies, blocked_by, references and decisions: each field is gone from the file, and a
 *          re-read todo has none of them
 *   TLFC-2 a todo without these fields: a save sending `[]` for each and nothing else is unchanged (no write); with a
 *          changed title the write leaves the file without the fields, the rest byte for byte (the `updated` stamps aside)
 */

import { describe, test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-list-clear-'));
installVscodeStub({ workspaceFolders: [tmpRoot] });

import { findTodoByIdInFile, updateTodoFromJsonInFile, todoFileFormOf } from '../questTodoManager.js';
import { todoFormUnchanged } from '../../utils/todoFormSave.js';

const todoFile = path.join(tmpRoot, 'todos.lcquest.todo.yaml');

const FIXTURE = `quest: lcquest
todos:
  - id: full
    title: Full
    description: one of each
    status: not-started
    tags:
      - only-tag
    dependencies:
      - d1
    blocked_by:
      - tom_forge/officehost1_alxv-x
    references:
      - path: a.md
    decisions:
      - summary: s
        decision_needed: Which?
  - id: bare
    title: Bare
    description: no lists
    status: not-started
`;

const EMPTIED = { tags: [], dependencies: [], blocked_by: [], references: [], decisions: [] };

beforeEach(() => { fs.writeFileSync(todoFile, FIXTURE, 'utf8'); });
after(() => { try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* best effort */ } });

describe('an emptied list field from the todo panel', () => {
    test('TLFC-1: the last entry removed is gone from the file', () => {
        assert.ok(updateTodoFromJsonInFile(todoFile, 'full', { ...EMPTIED } as never));
        const text = fs.readFileSync(todoFile, 'utf8');
        const full = text.slice(text.indexOf('- id: full'), text.indexOf('- id: bare'));
        for (const k of Object.keys(EMPTIED)) { assert.doesNotMatch(full, new RegExp(`^\\s+${k}:`, 'm'), `${k} removed`); }
        const read = todoFileFormOf(findTodoByIdInFile(todoFile, 'full'))! as Record<string, unknown>;
        for (const k of Object.keys(EMPTIED)) { assert.ok(read[k] === undefined || (Array.isArray(read[k]) && (read[k] as unknown[]).length === 0), `${k} read back empty`); }
        assert.equal(read.title, 'Full', 'the rest kept');
    });

    test('TLFC-2: a todo that never had the fields is not rewritten for them', () => {
        const bare = todoFileFormOf(findTodoByIdInFile(todoFile, 'bare'))! as Record<string, unknown>;
        assert.equal(todoFormUnchanged(bare, { title: 'Bare', status: 'not-started', description: 'no lists', ...EMPTIED }), true, 'nothing to write');
        assert.equal(todoFormUnchanged(bare, { title: 'Bare 2', status: 'not-started', description: 'no lists', ...EMPTIED }), false);
        assert.ok(updateTodoFromJsonInFile(todoFile, 'bare', { title: 'Bare 2', ...EMPTIED } as never));
        const written = fs.readFileSync(todoFile, 'utf8').replace(/^\s*updated: "?\d{4}-\d{2}-\d{2}"?\n/gm, '') // quoted or not: the API's writer (tom_todo_model's format, accepted 2026-12-30 in 04a_agkit11) writes a date quoted;
        assert.equal(written, FIXTURE.replace('title: Bare\n', 'title: Bare 2\n'), 'only the title changed (beside the `updated` stamps)');
    });
});
