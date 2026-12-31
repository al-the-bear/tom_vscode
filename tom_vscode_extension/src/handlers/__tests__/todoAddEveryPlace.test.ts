/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * Every Add todo of the UI asks the id and where the todo goes (addtodo1; handlers/todoAddFlow.ts), through the TODOS
 * panel's host (questTodoPanel-handler.ts) under the vscode stub, its QuickPick and input boxes answered as a person
 * would. The Q&A editor's two Add todo buttons are covered by suggestedTodoAdd.test.ts (SGA-1..9).
 *
 *   TAE-1 the new-todo form (qtCreateTodo): the id box prefilled with the form's id; the id typed there is the todo's;
 *         as it is: in the panel's file; the form's empty fields are no value; `qtCreated` names the todo
 *   TAE-2 the new-todo form, every placement: an id group (numbered before its finalizer), a group todo (a member), a
 *         new group todo (its id and title asked), a new prefix (numbered from 1)
 *   TAE-3 the new-todo form cancelled: in the id box or in the placement picker nothing is written and `qtCreated`
 *         says cancelled (the form keeps its content)
 *   TAE-4 Mass Add (qtMassCreate): no id box while every id is free; where they go asked once for all (into an id
 *         group: numbered in order); a taken id (in the quest, or by an earlier line) asks that one's id only;
 *         cancelled: nothing written
 */

import test, { describe, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261216_addtodo1_')));
const WS = path.join(SANDBOX, 'ws');
const Q = 'qa';
fs.mkdirSync(path.join(SANDBOX, '.tom'), { recursive: true });
fs.writeFileSync(path.join(SANDBOX, '.tom', 'tom_root.yaml'), 'root: true\n');
fs.mkdirSync(path.join(WS, '.tom'), { recursive: true });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const inputs: Array<string | undefined> = [];
const vs = installVscodeStub({ workspaceFolders: [WS] });
const stub = vs.stub as Json;
stub.window.showInputBox = async () => inputs.shift();
stub.workspace.workspaceFile = { fsPath: path.join(WS, `${Q}.code-workspace`), scheme: 'file' };

import * as questTodo from '../../managers/questTodoManager.js';
import { handleQuestTodoMessage } from '../questTodoPanel-handler.js';
import { registerLiveHostPorts } from '../hostPortsLive.js';

registerLiveHostPorts();

const QFILE = path.join(WS, '_ai', 'quests', Q, `todos.${Q}.todo.yaml`);
const SIDE = `side.${Q}.todo.yaml`;
const seed = (id: string, extra: Record<string, unknown> = {}): void => {
    questTodo.createTodoFromJsonInFile(QFILE, { id, title: `T ${id}`, description: 'x', status: 'not-started', ...extra } as never);
};
seed('grp1_alaa-one');
seed('grp999_alaa-final');
seed('gtodo_alaa', { status: 'group', comprised_of: ['grp1_alaa-one'] });
questTodo.createTodoFromJsonInFile(path.join(WS, '_ai', 'quests', Q, SIDE), { id: 'side1_alaa', description: 'x', status: 'not-started' } as never);
after(() => { fs.rmSync(SANDBOX, { recursive: true, force: true }); });

const posted: Json[] = [];
const webview: Json = { postMessage: async (m: Json) => { posted.push(m); return true; } };
const tick = (ms = 15): Promise<void> => new Promise((r) => setTimeout(r, ms));
const boxes = (): Json[] => stub.window.__inputBoxes as Json[];
const lastBox = (): Json => boxes()[boxes().length - 1];
/** The QuickPicks shown, with the items each offered. */
const shownPicks: Json[][] = [];

/** Answer the placement picker with the item whose `placement` is `kind` (undefined: cancel), then later QuickPicks. */
function picks(kind: string | undefined, ...later: Array<(items: Json[]) => Json>): void {
    const queue = [(items: Json[]) => (kind ? items.find((i) => i.placement === kind) : undefined), ...later];
    stub.window.showQuickPick = async (items: Json[]) => { const list = await items; shownPicks.push(list); return (queue.shift() ?? (() => undefined))(list); };
}

/** The new-todo form's data as qtCollectFormData sends it (empty fields included). */
const form = (id: string, extra: Record<string, unknown> = {}): Json => ({
    id, title: `New ${id}`, description: `Do ${id}.`, status: 'not-started', priority: 'medium', role: '', profile: '', chat_variables: null,
    user_action: false, created: '2026-12-16', notes: undefined, scope: undefined, ...extra,
});

/** Post qtCreateTodo, accept the id box with `id` (undefined: as prefilled), and wait for the host. */
async function create(data: Json, id?: string, file = SIDE): Promise<Json> {
    posted.length = 0;
    const running = handleQuestTodoMessage({ type: 'qtCreateTodo', questId: Q, todo: data, file }, webview);
    await tick();
    const box = lastBox();
    const prefilled = box.value;
    box.__accept(id);
    await running;
    return { prefilled, created: posted.find((m) => m.type === 'qtCreated') };
}

describe('every Add todo asks the id and the placement', () => {
    test('TAE-1: the new-todo form, as it is', async () => {
        picks('asIs');
        const r = await create(form('new1_alaa-form'), 'new1_alnv-form');
        assert.equal(r.prefilled, 'new1_alaa-form', 'the form\'s id prefilled');
        assert.equal(r.created.success, true, JSON.stringify(r.created));
        assert.equal(r.created.todo.id, 'new1_alnv-form');
        const t = questTodo.todoFileFormOf(questTodo.findTodoById(Q, 'new1_alnv-form'))! as Record<string, unknown>;
        assert.equal(t._sourceFile, SIDE, 'as it is: the panel\'s file');
        assert.equal(t.title, 'New new1_alaa-form');
        for (const k of ['role', 'profile', 'chat_variables', 'user_action', 'notes', 'scope']) { assert.equal(t[k], undefined, k); }
        assert.equal(questTodo.findTodoById(Q, 'new1_alaa-form'), undefined, 'not under the prefilled id');
        assert.match(String(shownPicks[shownPicks.length - 1][0].description), new RegExp(`new1_alnv-form in ${SIDE.replace(/\./g, '\\.')}`));
    });

    test('TAE-2: every placement', async () => {
        picks('idGroup', (items) => items.find((i) => i.option?.prefix === 'grp'));
        assert.equal((await create(form('new2_alaa-g'))).created.todo.id, 'grp2_alaa-g');
        const ids = questTodo.readTodoFile(QFILE).map((t) => t.id);
        assert.equal(ids.indexOf('grp2_alaa-g'), ids.indexOf('grp999_alaa-final') - 1, 'before the finalizer');

        picks('groupTodo', (items) => items.find((i) => i.groupId === 'gtodo_alaa'));
        await create(form('new3_alaa-member'));
        assert.deepEqual(questTodo.findTodoById(Q, 'gtodo_alaa')!.comprisedOf, ['grp1_alaa-one', 'new3_alaa-member']);

        picks('newGroupTodo');
        inputs.push('fresh', 'A fresh group');
        await create(form('new4_alaa-first'));
        const group = questTodo.readAllTodos(Q).find((t) => t.id.startsWith('fresh_'))!;
        assert.deepEqual([group.status, group.title, group.comprisedOf], ['group', 'A fresh group', ['new4_alaa-first']]);

        picks('newPrefix');
        inputs.push('np');
        assert.equal((await create(form('new5_alaa-p'))).created.todo.id, 'np1_alaa-p');
    });

    test('TAE-3: cancelled', async () => {
        posted.length = 0;
        const before = fs.readFileSync(QFILE, 'utf8');
        const running = handleQuestTodoMessage({ type: 'qtCreateTodo', questId: Q, todo: form('new6_alaa-x'), file: SIDE }, webview);
        await tick();
        lastBox().hide();
        await running;
        assert.deepEqual(posted.find((m) => m.type === 'qtCreated'), { type: 'qtCreated', success: false, cancelled: true });
        picks(undefined);
        const r = await create(form('new7_alaa-x'));
        assert.deepEqual(r.created, { type: 'qtCreated', success: false, cancelled: true }, 'the placement picker dismissed');
        assert.equal(questTodo.findTodoById(Q, 'new6_alaa-x'), undefined);
        assert.equal(questTodo.findTodoById(Q, 'new7_alaa-x'), undefined);
        assert.equal(fs.readFileSync(QFILE, 'utf8'), before, 'nothing written');
    });

    test('TAE-4: Mass Add', async () => {
        const line = (id: string): Json => ({ id, title: `M ${id}`, priority: 'medium', description: `M ${id}`, status: 'not-started' });
        // Every id free: no id box; the placement once for all.
        const boxesBefore = boxes().length;
        const picksBefore = shownPicks.length;
        picks('idGroup', (items) => items.find((i) => i.option?.prefix === 'grp'));
        posted.length = 0;
        await handleQuestTodoMessage({ type: 'qtMassCreate', questId: Q, file: SIDE, todos: [line('mass1_alaa-a'), line('mass2_alaa-b')] }, webview);
        assert.equal(boxes().length, boxesBefore, 'no id asked');
        assert.equal(shownPicks.length - picksBefore, 2, 'the placement and its group, once');
        assert.match(String(shownPicks[picksBefore][0].description), /the 2 todos/);
        assert.deepEqual(posted.find((m) => m.type === 'qtMassCreated'), { type: 'qtMassCreated', success: true, count: 2 });
        const ids = questTodo.readTodoFile(QFILE).map((t) => t.id);
        assert.ok(ids.includes('grp3_alaa-a') && ids.includes('grp4_alaa-b'), ids.join(', '));
        // A taken id (in the quest) and a repeat within the lines: only those asked.
        picks('asIs');
        posted.length = 0;
        const running = handleQuestTodoMessage({ type: 'qtMassCreate', questId: Q, file: SIDE, todos: [line('side1_alaa'), line('mass3_alaa-c'), line('mass3_alaa-c')] }, webview);
        await tick();
        assert.equal(lastBox().value, 'side1_alaa', 'the taken one asked');
        lastBox().__accept('mass4_alaa-d');
        await tick();
        assert.equal(lastBox().value, 'mass3_alaa-c', 'the repeated one asked');
        lastBox().__accept('mass5_alaa-e');
        await running;
        assert.equal(posted.find((m) => m.type === 'qtMassCreated').count, 3);
        for (const id of ['mass4_alaa-d', 'mass3_alaa-c', 'mass5_alaa-e']) { assert.equal(questTodo.findTodoById(Q, id)?.sourceFile, SIDE, id); }
        // Cancelled: nothing written.
        const before = fs.readFileSync(path.join(WS, '_ai', 'quests', Q, SIDE), 'utf8');
        picks(undefined);
        posted.length = 0;
        await handleQuestTodoMessage({ type: 'qtMassCreate', questId: Q, file: SIDE, todos: [line('mass6_alaa-f')] }, webview);
        assert.deepEqual(posted.find((m) => m.type === 'qtMassCreated'), { type: 'qtMassCreated', success: false, cancelled: true, count: 0 });
        assert.equal(fs.readFileSync(path.join(WS, '_ai', 'quests', Q, SIDE), 'utf8'), before);
    });
});
