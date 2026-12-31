/**
 * The fields the todo detail form edits beyond the core ones (tododetail1), written through the manager's
 * update path (`updateTodo`, the form's save): read back as fields — never as leftovers — and removed when the
 * form empties them.
 *
 *   QTFF-1 `estimate` (an ISO-8601 duration), `claim_hold` / `claim_free` (flags, written only as true), `author`:
 *          written, read back as fields (the queue's leases read `claim_hold` / `claim_free` off the todo), kept by
 *          a move's builder, removed by '' / false; a bad estimate is refused with nothing written
 *   QTFF-2 `blocked_until`, `remind_target`, `remind_prompt`: written, read back, removed by null / ''
 */

/* eslint-disable @typescript-eslint/naming-convention -- field names are the todo schema's YAML keys (snake_case) */
import { describe, test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
const tmpRoot = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261216_tododetail1_fields-')));
installVscodeStub({ workspaceFolders: [tmpRoot] });

import { createTodoFromJson, findTodoById, moveTodo, updateTodoFromJson, todoFileFormOf } from '../questTodoManager.js';

const QUEST = 'formq';
const questDir = path.join(tmpRoot, '_ai', 'quests', QUEST);
const todoFile = path.join(questDir, `todos.${QUEST}.todo.yaml`);
const raw = (): string => fs.readFileSync(todoFile, 'utf8');
const read = (id: string): Record<string, unknown> => todoFileFormOf(findTodoById(QUEST, id)) as Record<string, unknown>;

beforeEach(() => {
    fs.rmSync(questDir, { recursive: true, force: true });
    fs.mkdirSync(questDir, { recursive: true });
});
after(() => { try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* best effort */ } });

describe('the detail form\'s fields through the manager', () => {
    test('QTFF-1: estimate, the claim flags, author', () => {
        createTodoFromJson(QUEST, { id: 'f1', description: 'd', status: 'not-started', author: 'alexis' } as never);
        updateTodoFromJson(QUEST, 'f1', { estimate: 'PT2H30M', claim_hold: true, claim_free: true } as never);
        const t = read('f1');
        assert.deepEqual([t.estimate, t.claim_hold, t.claim_free, t.author], ['PT2H30M', true, true, 'alexis']);
        assert.equal((t._extra as Record<string, unknown> | undefined)?.claim_hold, undefined, 'read as fields, not as leftovers');
        assert.match(raw(), /estimate: PT2H30M/);
        assert.match(raw(), /claim_hold: true/);
        // A move rebuilds the todo from what was read: the fields travel.
        const other = `side.${QUEST}.todo.yaml`;
        moveTodo(QUEST, 'f1', other);
        const moved = fs.readFileSync(path.join(questDir, other), 'utf8');
        for (const line of ['estimate: PT2H30M', 'claim_hold: true', 'claim_free: true', 'author: alexis']) { assert.match(moved, new RegExp(line), line); }
        moveTodo(QUEST, 'f1', `todos.${QUEST}.todo.yaml`);
        // Emptied in the form: removed.
        updateTodoFromJson(QUEST, 'f1', { estimate: '', claim_hold: false, claim_free: false } as never);
        const cleared = read('f1');
        assert.deepEqual([cleared.estimate, cleared.claim_hold, cleared.claim_free], [undefined, undefined, undefined]);
        assert.doesNotMatch(raw(), /estimate:|claim_hold|claim_free/);
        // Not a duration: refused, nothing written.
        const before = raw();
        assert.throws(() => updateTodoFromJson(QUEST, 'f1', { notes: 'x', estimate: '2 hours' } as never), /estimate must be an ISO-8601 duration/);
        assert.equal(raw(), before);
    });

    test('QTFF-2: blocked_until, remind_target, remind_prompt', () => {
        createTodoFromJson(QUEST, { id: 'f2', description: 'd', status: 'not-started' } as never);
        updateTodoFromJson(QUEST, 'f2', { blocked_until: ['tom_build_base >= 2.4.0'], remind_target: 'tom_uam/default', remind_prompt: 'Look at it.' } as never);
        const t = read('f2');
        assert.deepEqual([t.blocked_until, t.remind_target, t.remind_prompt], [['tom_build_base >= 2.4.0'], 'tom_uam/default', 'Look at it.']);
        updateTodoFromJson(QUEST, 'f2', { blocked_until: null, remind_target: '', remind_prompt: '' } as never);
        const cleared = read('f2');
        assert.deepEqual([cleared.blocked_until, cleared.remind_target, cleared.remind_prompt], [undefined, undefined, undefined]);
        assert.doesNotMatch(raw(), /blocked_until|remind_target|remind_prompt/);
    });
});
