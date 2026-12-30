/**
 * "Add into a running / queued group" (handlers/todoAddIntoGroup.ts, rmcfollow4): the flow on real todo files in a
 * sandbox, its questions through a fake picker port, and the phone's message through a remote todo session.
 *
 *   AIG-1 an id group a `<prefix>*` walk will walk: picked from "In the queue", the title, the description (empty:
 *         the title) and the suggested id (the group's next free number, the date code, the title's slug); the todo is
 *         created not-started in the group's numbering
 *   AIG-2 a group todo whose walk runs one of its members now: the place asked, Next preselected; Next puts the todo
 *         right after that member in `comprised_of`; At the end appends it; a group todo not walked asks no place
 *   AIG-3 Escape at any step writes nothing; a quest with no group todo and no walk answers why
 *   AIG-4 on the phone: `qtAddIntoRunningGroup` is on the remote's allow-list; sent from a remote session it asks
 *         every step through the page's pickers and files the todo into the group todo picked, a toast saying where
 */

/* eslint-disable @typescript-eslint/naming-convention -- todo YAML keys */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261230_rmcfollow4_addgroup-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
function put(rel: string, text: string): void {
    const abs = path.join(WS, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
}
put('.tom/tom_root.yaml', 'version: 1\n');
put('_ai/quests/q3/overview.q3.md', '# Q3\n');
put('_ai/quests/q3/todos.q3.todo.yaml', [
    'todos:',
    '  - id: grp1_x', '    title: Build work', '    status: group', '    priority: medium', '    comprised_of:', '      - m1_x', '      - m2_x',
    '  - id: m1_x', '    title: M1', '    status: in-progress', '    priority: medium',
    '  - id: m2_x', '    title: M2', '    status: not-started', '    priority: medium',
    '  - id: wk1_x', '    title: W1', '    status: completed', '    priority: medium',
    '  - id: wk2_x', '    title: W2', '    status: not-started', '    priority: medium',
    '',
].join('\n'));
put('_ai/quests/q4/overview.q4.md', '# Q4\n');
put('_ai/quests/q4/todos.q4.todo.yaml', 'todos:\n  - id: plain\n    title: Plain\n    status: not-started\n');
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, 'q3.code-workspace'), scheme: 'file' };

import { setExtensionPath } from '../handler_shared.js';
import { findTodoById, readAllTodos } from '../../managers/questTodoManager.js';
import { createRemoteTodoSession, setQuestTodoContext } from '../questTodoPanel-handler.js';
import { addTodoIntoRunningGroup, type AddIntoGroupPorts } from '../todoAddIntoGroup.js';
import { QUEST_TODO_REMOTE_MESSAGES } from '../../utils/questTodoRemote.js';
import type { PageHost, PageNotifyLevel, PickerPort } from '../../utils/pageHost.js';
import type { QueueItemForMarks } from '../../utils/todoQueueMarks.js';
import { registerLiveHostPorts } from '../hostPortsLive.js';
registerLiveHostPorts();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const memento = (): Json => {
    const values = new Map<string, unknown>();
    return { get: (k: string, d?: unknown) => (values.has(k) ? values.get(k) : d), update: async (k: string, v: unknown) => { if (v === undefined) { values.delete(k); } else { values.set(k, v); } }, keys: () => [...values.keys()], setKeysForSync: () => undefined };
};
const context: Json = { subscriptions: [], extensionPath: EXT_ROOT, extensionUri: { fsPath: EXT_ROOT, scheme: 'file', path: EXT_ROOT }, globalState: memento(), workspaceState: memento() };
setExtensionPath(EXT_ROOT);
setQuestTodoContext(context);

/**
 * A picker port answering from a script: a pick by label start (`.`: the preselected row), a text input by its value
 * (`=`: the prefilled value, as Enter takes it); undefined cancels. Every request recorded.
 */
function scriptedPort(script: Array<string | undefined>): { port: PickerPort; asked: Json[] } {
    const asked: Json[] = [];
    const port: PickerPort = {
        pick: async (req: Json) => {
            asked.push({ kind: 'pick', title: req.title, labels: req.items.map((i: Json) => (i.separator ? `-- ${i.label}` : i.label)), active: req.items.find((i: Json) => i.active)?.label });
            const a = script.shift();
            if (a === undefined) { return undefined; }
            return a === '.' ? req.items.find((i: Json) => i.active) : req.items.find((i: Json) => !i.separator && String(i.label).includes(a));
        },
        input: async (req: Json) => {
            asked.push({ kind: 'input', title: req.title, value: req.value });
            const a = script.shift();
            if (a === undefined) { return undefined; }
            return a === '=' ? req.value : a;
        },
        confirm: async () => true,
    };
    return { port, asked };
}

const ports = (items: QueueItemForMarks[], running?: string): AddIntoGroupPorts => ({
    queueItems: () => items,
    runningMember: () => running,
    dateCode: () => 'alßk',
});
const ids = (quest: string): string[] => readAllTodos(quest).map((t) => t.id);

describe('add into a running or queued group', () => {
    test('AIG-1: an id group the queue will walk', async () => {
        const { port, asked } = scriptedPort(['wk*', 'Fix the parser', '', '=']);
        const r = await addTodoIntoRunningGroup('q3', ports([{ id: 'i1', status: 'pending', repeatCount: 'wk*' }]), port);
        assert.deepEqual(r, { ok: true, todoId: 'wk3_alßk-fix-the-parser', quest: 'q3', where: 'in the id group wk* (queued, #1 run default)' });
        assert.deepEqual(asked[0].labels, ['-- In the queue', '$(debug-continue) wk*', '-- Group todos', '$(folder-library) Build work']);
        assert.equal(asked[0].active, '$(debug-continue) wk*');
        assert.deepEqual(asked.map((a) => a.title.replace(/^.* — /, '')), ['the group', 'the title', 'the description', 'its id']);
        assert.equal(asked[3].value, 'wk3_alßk-fix-the-parser', 'the suggested id: the next free number');
        const todo = findTodoById('q3', 'wk3_alßk-fix-the-parser')!;
        assert.deepEqual([todo.title, todo.description, todo.status, todo.priority], ['Fix the parser', 'Fix the parser', 'not-started', 'medium'], 'an empty description: the title');
    });

    test('AIG-2: a group todo whose walk runs a member', async () => {
        const walking: QueueItemForMarks[] = [{ id: 'i2', status: 'sending', repeatCount: 'group:q3/grp1_x' }];
        const next = scriptedPort(['Build work', 'Follow-up', 'Do it. DONE WHEN done.', '=', '.']);
        const r = await addTodoIntoRunningGroup('q3', ports(walking, 'm1_x'), next.port);
        assert.ok(r.ok, JSON.stringify(r));
        assert.equal(r.todoId, 'grp2_alßk-follow-up', 'the group todo\'s own id group');
        assert.equal(r.where, 'a member of the group todo grp1_x, right after m1_x');
        const place = next.asked[4];
        assert.match(place.title, /— its place in grp1_x$/);
        assert.deepEqual([place.labels, place.active], [['$(debug-step-over) Next — right after m1_x', '$(list-ordered) At the end of the group'], '$(debug-step-over) Next — right after m1_x']);
        assert.deepEqual(findTodoById('q3', 'grp1_x')!.comprised_of, ['m1_x', 'grp2_alßk-follow-up', 'm2_x'], 'right after the member the walk runs');
        assert.equal(findTodoById('q3', 'grp2_alßk-follow-up')!.description, 'Do it. DONE WHEN done.');

        const end = scriptedPort(['Build work', 'Last one', '', '=', 'At the end']);
        const r2 = await addTodoIntoRunningGroup('q3', ports(walking, 'm1_x'), end.port);
        assert.ok(r2.ok, JSON.stringify(r2));
        assert.deepEqual(findTodoById('q3', 'grp1_x')!.comprised_of, ['m1_x', 'grp2_alßk-follow-up', 'm2_x', r2.todoId], 'At the end: appended');

        // Not walked now: no place asked, at the end.
        const quiet = scriptedPort(['Build work', 'Quiet one', '', '=']);
        const r3 = await addTodoIntoRunningGroup('q3', ports([]), quiet.port);
        assert.ok(r3.ok, JSON.stringify(r3));
        assert.equal(quiet.asked.length, 4, 'no place step');
        assert.equal(findTodoById('q3', 'grp1_x')!.comprised_of!.at(-1), r3.todoId);
    });

    test('AIG-3: Escape writes nothing; no group at all', async () => {
        const before = ids('q3');
        for (const script of [[undefined], ['wk*', undefined], ['wk*', 'T', undefined], ['wk*', 'T', '', undefined]]) {
            const { port } = scriptedPort([...script]);
            assert.deepEqual(await addTodoIntoRunningGroup('q3', ports([{ id: 'i1', status: 'pending', repeatCount: 'wk*' }]), port), { ok: false, cancelled: true }, JSON.stringify(script));
        }
        const group = scriptedPort(['Build work', 'T', '', '=', undefined]);
        assert.deepEqual(await addTodoIntoRunningGroup('q3', ports([{ id: 'i2', status: 'sending', repeatCount: 'group:q3/grp1_x' }], 'm1_x'), group.port), { ok: false, cancelled: true }, 'Escape at the place');
        assert.deepEqual(ids('q3'), before, 'nothing written');
        const none = await addTodoIntoRunningGroup('q4', ports([]), scriptedPort([]).port);
        assert.deepEqual(none, { ok: false, error: 'Quest q4 has no group todo, and its queue walks no group: add the todo with Add.' });
    });

    test('AIG-4: on the phone', async () => {
        assert.ok(QUEST_TODO_REMOTE_MESSAGES.includes('qtAddIntoRunningGroup'), 'on the remote\'s allow-list');
        const { port, asked } = scriptedPort(['Build work', 'From the phone', 'Typed on the phone.', '=']);
        const notes: Array<[PageNotifyLevel, string]> = [];
        const host: PageHost = {
            origin: { kind: 'remote', deviceId: 'd1', deviceName: 'iPhone' },
            post: () => true,
            notify: (level, text) => { notes.push([level, text]); },
            pick: port.pick, input: port.input, confirm: port.confirm,
        };
        const r = createRemoteTodoSession(host, { questId: 'q3' }, {
            openQuests: () => ['q3'], watchTodos: () => undefined, every: () => ({ dispose: () => undefined }), seed: () => context.workspaceState,
        });
        await r.onMessage({ type: 'qtInitConfig', config: {} }, 1);
        await r.onMessage({ type: 'qtAddIntoRunningGroup', questId: 'q3' }, 1);
        assert.equal(asked.length, 4, JSON.stringify(asked.map((a) => a.title)));
        const added = readAllTodos('q3').find((t) => t.title === 'From the phone');
        assert.ok(added, 'filed from the phone');
        assert.equal(added.description, 'Typed on the phone.');
        assert.equal(findTodoById('q3', 'grp1_x')!.comprised_of!.at(-1), added.id, 'a member of the group todo picked');
        assert.deepEqual(notes.at(-1), ['info', `Added ${added.id} to q3: a member of the group todo grp1_x.`]);
        r.dispose();
        vscodeStub.restore();
        fs.rmSync(SANDBOX, { recursive: true, force: true });
    });
});
