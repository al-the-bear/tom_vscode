/* eslint-disable @typescript-eslint/naming-convention -- field names are the todo schema's YAML keys (snake_case) */
/**
 * `estimate`, `claim_hold`, `claim_free` and `author` through tomAi_createQuestTodo / tomAi_updateQuestTodo
 * (todotools1), over the real todo manager (a fake store would accept any field and remove none).
 *
 *   QTEF-1 the input schemas: create names all four, update the first three (author records who created the todo)
 *   QTEF-2 create writes them, read back as fields; false flags are not written
 *   QTEF-3 update writes them and removes them with '' / false
 *   QTEF-4 refused with nothing written: a bad estimate (create and update), a flag that is no boolean, author on
 *          update
 */

import { after, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { installVscodeStub } from './_vscode-stub.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
const tmpRoot = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261216_todotools1_effort-')));
installVscodeStub({ workspaceFolders: [tmpRoot] });

import { createTodoFromJson, findTodoById, updateTodoFromJson, type TodoJson, todoFileFormOf } from '../../managers/questTodoManager.js';
import {
    CREATE_QUEST_TODO_TOOL, UPDATE_QUEST_TODO_TOOL, createQuestTodoImpl, updateQuestTodoImpl,
    type QuestTodoFull, type QuestTodoToolsDeps,
} from '../quest-todo-tools.js';

const QUEST = 'effortq';
const questDir = path.join(tmpRoot, '_ai', 'quests', QUEST);
const todoFile = path.join(questDir, `todos.${QUEST}.todo.yaml`);
const raw = (): string => (fs.existsSync(todoFile) ? fs.readFileSync(todoFile, 'utf8') : '');
const read = (id: string): Record<string, unknown> | undefined => todoFileFormOf(findTodoById(QUEST, id)) as Record<string, unknown> | undefined;

/** The tools over the real manager: what the live store forwards (chat-enhancement-tools.ts liveQuestTodoStore). */
const deps: QuestTodoToolsDeps = {
    store: {
        listFiles: () => [],
        listTodos: () => [],
        findById: (q, id) => todoFileFormOf(findTodoById(q, id)) as unknown as QuestTodoFull | undefined,
        create: (q, todo, file) => todoFileFormOf(createTodoFromJson(q, todo as unknown as TodoJson, file)) as unknown as QuestTodoFull,
        update: (q, id, updates) => todoFileFormOf(updateTodoFromJson(q, id, updates as Partial<TodoJson>)) as unknown as QuestTodoFull | undefined,
        move: () => undefined,
        delete: () => false,
    },
};

const call = async (fn: (d: QuestTodoToolsDeps, i: never) => Promise<string>, input: unknown): Promise<Record<string, unknown>> => JSON.parse(await fn(deps, input as never));

beforeEach(() => {
    fs.rmSync(questDir, { recursive: true, force: true });
    fs.mkdirSync(questDir, { recursive: true });
});
after(() => { try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* best effort */ } });

describe('estimate, the claim flags and author in the todo tools', () => {
    test('QTEF-1: the input schemas', () => {
        const todoProps = (CREATE_QUEST_TODO_TOOL.inputSchema as { properties: { todo: { properties: Record<string, { type: string; description: string }> } } }).properties.todo.properties;
        const updateProps = (UPDATE_QUEST_TODO_TOOL.inputSchema as { properties: { updates: { properties: Record<string, { type: string; description: string }> } } }).properties.updates.properties;
        assert.deepEqual(['estimate', 'claim_hold', 'claim_free', 'author'].map((k) => todoProps[k]?.type), ['string', 'boolean', 'boolean', 'string']);
        assert.deepEqual(['estimate', 'claim_hold', 'claim_free'].map((k) => updateProps[k]?.type), ['string', 'boolean', 'boolean']);
        assert.equal(updateProps.author, undefined, 'author is set on create only');
        assert.match(todoProps.estimate.description, /ISO-8601 duration/);
        assert.match(todoProps.claim_hold.description, /holds this todo's claims for its group/);
        assert.match(todoProps.claim_free.description, /releases everything its group holds/);
        assert.match(todoProps.author.description, /Who created the todo/);
    });

    test('QTEF-2: create writes them', async () => {
        const r = await call(createQuestTodoImpl, { questId: QUEST, todo: { id: 'e1', description: 'd', estimate: 'PT2H30M', claim_hold: true, claim_free: true, author: 'alexis' } });
        assert.equal(r.ok, true, JSON.stringify(r));
        const t = read('e1')!;
        assert.deepEqual([t.estimate, t.claim_hold, t.claim_free, t.author], ['PT2H30M', true, true, 'alexis']);
        for (const line of ['estimate: PT2H30M', 'claim_hold: true', 'claim_free: true', 'author: alexis']) { assert.match(raw(), new RegExp(line), line); }
        const plain = await call(createQuestTodoImpl, { questId: QUEST, todo: { id: 'e2', description: 'd', claim_hold: false, estimate: '' } });
        assert.equal(plain.ok, true, JSON.stringify(plain));
        const t2 = read('e2')!;
        assert.deepEqual([t2.estimate, t2.claim_hold], [undefined, undefined], 'false and "" write nothing');
    });

    test('QTEF-3: update writes and removes them', async () => {
        await call(createQuestTodoImpl, { questId: QUEST, todo: { id: 'u1', description: 'd' } });
        const set = await call(updateQuestTodoImpl, { questId: QUEST, todoId: 'u1', updates: { estimate: 'P1D', claim_hold: true, claim_free: true } });
        assert.equal(set.ok, true, JSON.stringify(set));
        assert.deepEqual(['estimate', 'claim_hold', 'claim_free'].map((k) => read('u1')![k]), ['P1D', true, true]);
        const cleared = await call(updateQuestTodoImpl, { questId: QUEST, todoId: 'u1', updates: { estimate: '', claim_hold: false, claim_free: false } });
        assert.equal(cleared.ok, true, JSON.stringify(cleared));
        assert.deepEqual(['estimate', 'claim_hold', 'claim_free'].map((k) => read('u1')![k]), [undefined, undefined, undefined]);
        assert.doesNotMatch(raw(), /estimate:|claim_hold|claim_free/);
    });

    test('QTEF-4: refused with nothing written', async () => {
        const bad = await call(createQuestTodoImpl, { questId: QUEST, todo: { id: 'b1', description: 'd', estimate: '2 hours' } });
        assert.equal(bad.ok, false);
        assert.match(String(bad.error), /estimate: "2 hours" is no ISO-8601 duration/);
        assert.equal(read('b1'), undefined, 'not created');
        await call(createQuestTodoImpl, { questId: QUEST, todo: { id: 'b2', description: 'd', estimate: 'PT1H' } });
        const before = raw();
        for (const updates of [{ notes: 'x', estimate: 'soon' }, { notes: 'x', claim_hold: 'yes' }, { notes: 'x', author: 'someone' }]) {
            const r = await call(updateQuestTodoImpl, { questId: QUEST, todoId: 'b2', updates });
            assert.equal(r.ok, false, JSON.stringify(updates));
            assert.equal(raw(), before, `nothing written for ${JSON.stringify(updates)}`);
        }
        const flag = await call(createQuestTodoImpl, { questId: QUEST, todo: { id: 'b3', description: 'd', claim_free: 'true' } });
        assert.match(String(flag.error), /claim_free: true or false/);
        const author = await call(updateQuestTodoImpl, { questId: QUEST, todoId: 'b2', updates: { author: 'x' } });
        assert.match(String(author.error), /`author` records who created the todo and is set on create only/);
    });
});
