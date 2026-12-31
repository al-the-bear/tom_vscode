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
 *
 * The place step every Add path shares (rmcfollow20; handlers/todoPlacement.ts askGroupPlace):
 *
 *   AIG-5 askGroupPlace: a member running now → Right after `<id> — <title>` (next, preselected) or At the end; a walk
 *         queued but not running, or running elsewhere → only At the end, the placeholder saying why; a group the
 *         queue does not walk → no question (the end); Escape → cancelled
 *   AIG-6 the regular Add todo (the panel's form, the Q&A editor's suggested todo: addTodoWithPickers) into a group
 *         todo with a running member: Next writes it right after the member, phase kept; At the end appends; Escape at
 *         the place writes nothing; no running member: no question, the end
 *   AIG-7 File into group (the `fileIntoGroup` entry action's preset group): the same place step
 *   AIG-8 Mass Add (fileTodosWithPickers) and Move into group todo (moveTodosIntoGroupTodo): several todos right after
 *         the running member, in their given order; a todo already a member stays where it is
 *   AIG-9 on the phone: Add into a running group from a remote session asks the place through the page's pickers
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
import { askGroupPlace, setGroupPlacePorts } from '../todoPlacement.js';
import { addTodoWithPickers, fileTodosWithPickers } from '../todoAddFlow.js';
import { moveTodosIntoGroupTodo } from '../questTodoPanel-handler.js';
import { createTodoFromJson } from '../../managers/questTodoManager.js';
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
            asked.push({ kind: 'pick', title: req.title, placeholder: req.placeholder, labels: req.items.map((i: Json) => (i.separator ? `-- ${i.label}` : i.label)), active: req.items.find((i: Json) => i.active)?.label });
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
        assert.deepEqual([place.labels, place.active], [['$(debug-step-over) Right after m1_x — M1 (next)', '$(list-ordered) At the end'], '$(debug-step-over) Right after m1_x — M1 (next)']);
        assert.deepEqual(findTodoById('q3', 'grp1_x')!.comprisedOf, ['m1_x', 'grp2_alßk-follow-up', 'm2_x'], 'right after the member the walk runs');
        assert.equal(findTodoById('q3', 'grp2_alßk-follow-up')!.description, 'Do it. DONE WHEN done.');

        const end = scriptedPort(['Build work', 'Last one', '', '=', 'At the end']);
        const r2 = await addTodoIntoRunningGroup('q3', ports(walking, 'm1_x'), end.port);
        assert.ok(r2.ok, JSON.stringify(r2));
        assert.deepEqual(findTodoById('q3', 'grp1_x')!.comprisedOf, ['m1_x', 'grp2_alßk-follow-up', 'm2_x', r2.todoId], 'At the end: appended');

        // Not walked now: no place asked, at the end.
        const quiet = scriptedPort(['Build work', 'Quiet one', '', '=']);
        const r3 = await addTodoIntoRunningGroup('q3', ports([]), quiet.port);
        assert.ok(r3.ok, JSON.stringify(r3));
        assert.equal(quiet.asked.length, 4, 'no place step');
        assert.equal(findTodoById('q3', 'grp1_x')!.comprisedOf!.at(-1), r3.todoId);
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

    test('AIG-5: the place step', async () => {
        createTodoFromJson('q3', { id: 'pgrp1_x', title: 'Phased', status: 'group', priority: 'medium', comprised_of: ['pa1_x', 'pb1_x'], phases: [['pa1_x'], ['pb1_x']] });
        for (const id of ['pa1_x', 'pb1_x']) { createTodoFromJson('q3', { id, title: id.toUpperCase(), status: 'not-started', priority: 'medium' }); }
        const sending: QueueItemForMarks[] = [{ id: 'i5', status: 'sending', repeatCount: 'group:q3/pgrp1_x' }];
        const asked = scriptedPort(['.']);
        assert.deepEqual(await askGroupPlace('q3', 'pgrp1_x', ['n1'], { port: asked.port, ports: ports(sending, 'pa1_x') }), { after: 'pa1_x' });
        assert.deepEqual(asked.asked[0].labels, ['$(debug-step-over) Right after pa1_x — PA1_X (next)', '$(list-ordered) At the end']);
        assert.equal(asked.asked[0].active, '$(debug-step-over) Right after pa1_x — PA1_X (next)', 'next preselected');
        assert.deepEqual(await askGroupPlace('q3', 'pgrp1_x', ['n1'], { port: scriptedPort(['At the end']).port, ports: ports(sending, 'pa1_x') }), {});
        assert.equal(await askGroupPlace('q3', 'pgrp1_x', ['n1'], { port: scriptedPort([undefined]).port, ports: ports(sending, 'pa1_x') }), undefined, 'Escape');
        const queued = scriptedPort(['.']);
        assert.deepEqual(await askGroupPlace('q3', 'pgrp1_x', ['n1'], { port: queued.port, ports: ports([{ id: 'i6', status: 'pending', repeatCount: 'group:q3/pgrp1_x' }]) }), {});
        assert.deepEqual(queued.asked[0].labels, ['$(list-ordered) At the end']);
        const elsewhere = scriptedPort(['.']);
        await askGroupPlace('q3', 'pgrp1_x', ['n1'], { port: elsewhere.port, ports: ports(sending) });
        assert.match(elsewhere.asked[0].placeholder, /another window/, 'running, its member unknown here');
        assert.match(queued.asked[0].placeholder, /queued .* not running/);
        const none = scriptedPort([]);
        assert.deepEqual(await askGroupPlace('q3', 'pgrp1_x', ['n1'], { port: none.port, ports: ports([]) }), {}, 'not walked: no question');
        assert.equal(none.asked.length, 0);
    });

    test('AIG-6: the regular Add todo', async () => {
        const sending: QueueItemForMarks[] = [{ id: 'i5', status: 'sending', repeatCount: 'group:q3/pgrp1_x' }];
        setGroupPlacePorts(ports(sending, 'pa1_x'));
        try {
            const next = scriptedPort(['=', 'Into a group todo', 'Phased', '.']);
            const r = await addTodoWithPickers({ quest: 'q3', todo: { id: 'add1_x', title: 'Added', description: 'd', status: 'not-started', priority: 'medium' } }, undefined, next.port);
            assert.ok(r.ok, JSON.stringify(r));
            assert.deepEqual(findTodoById('q3', 'pgrp1_x')!.comprisedOf, ['pa1_x', 'add1_x', 'pb1_x'], 'right after the running member');
            assert.deepEqual(findTodoById('q3', 'pgrp1_x')!.phases?.map((p) => p.value), [['pa1_x', 'add1_x'], ['pb1_x']], 'in its phase');
            assert.match(next.asked.at(-1).title, /its place in pgrp1_x/);
            const end = scriptedPort(['=', 'Into a group todo', 'Phased', 'At the end']);
            assert.ok((await addTodoWithPickers({ quest: 'q3', todo: { id: 'add2_x', title: 'Added 2', description: 'd', status: 'not-started', priority: 'medium' } }, undefined, end.port)).ok);
            assert.equal(findTodoById('q3', 'pgrp1_x')!.comprisedOf!.at(-1), 'add2_x');
            const before = ids('q3');
            const esc = scriptedPort(['=', 'Into a group todo', 'Phased', undefined]);
            assert.deepEqual(await addTodoWithPickers({ quest: 'q3', todo: { id: 'add3_x', title: 'No', description: 'd', status: 'not-started', priority: 'medium' } }, undefined, esc.port), { ok: false, cancelled: true });
            assert.deepEqual(ids('q3'), before, 'Escape at the place: nothing written');
            setGroupPlacePorts(ports([]));
            const quiet = scriptedPort(['=', 'Into a group todo', 'Phased']);
            assert.ok((await addTodoWithPickers({ quest: 'q3', todo: { id: 'add4_x', title: 'Quiet', description: 'd', status: 'not-started', priority: 'medium' } }, undefined, quiet.port)).ok);
            assert.equal(quiet.asked.length, 3, 'no running member: no place step');
            assert.equal(findTodoById('q3', 'pgrp1_x')!.comprisedOf!.at(-1), 'add4_x');
        } finally { setGroupPlacePorts(undefined); }
    });

    test('AIG-7: File into group', async () => {
        setGroupPlacePorts(ports([{ id: 'i5', status: 'sending', repeatCount: 'group:q3/grp1_x' }], 'm1_x'));
        try {
            const p = scriptedPort(['=', '.']);
            const r = await addTodoWithPickers({ quest: 'q3', todo: { id: 'fig1_x', title: 'Filed', description: 'd', status: 'not-started', priority: 'medium' } }, { groupTodo: true, group: 'grp1_x' }, p.port);
            assert.ok(r.ok, JSON.stringify(r));
            assert.equal(findTodoById('q3', 'grp1_x')!.comprisedOf![1], 'fig1_x', 'right after m1_x');
            assert.match(r.where, /right after m1_x/);
        } finally { setGroupPlacePorts(undefined); }
    });

    test('AIG-8: Mass Add and Move into group todo', async () => {
        createTodoFromJson('q3', { id: 'mgrp1_x', title: 'Mass', status: 'group', priority: 'medium', comprised_of: ['ma1_x', 'mb1_x'] });
        for (const id of ['ma1_x', 'mb1_x', 'mv1_x', 'mv2_x']) { createTodoFromJson('q3', { id, title: id, status: 'not-started', priority: 'medium' }); }
        setGroupPlacePorts(ports([{ id: 'i8', status: 'sending', repeatCount: 'group:q3/mgrp1_x' }], 'ma1_x'));
        try {
            const mass = scriptedPort(['Into a group todo', 'Mass', '.']);
            const r = await fileTodosWithPickers('q3', [{ id: 'mm1_x', title: 'one', description: 'one', status: 'not-started', priority: 'medium' }, { id: 'mm2_x', title: 'two', description: 'two', status: 'not-started', priority: 'medium' }], undefined, mass.port);
            assert.ok(r.ok, JSON.stringify(r));
            assert.deepEqual(findTodoById('q3', 'mgrp1_x')!.comprisedOf, ['ma1_x', 'mm1_x', 'mm2_x', 'mb1_x'], 'in their given order, right after the running member');
            const move = scriptedPort(['Mass', '.']);
            await moveTodosIntoGroupTodo('q3', ['mv1_x', 'mv2_x', 'mb1_x'], move.port);
            assert.deepEqual(findTodoById('q3', 'mgrp1_x')!.comprisedOf, ['ma1_x', 'mv1_x', 'mv2_x', 'mm1_x', 'mm2_x', 'mb1_x'], 'moved in order; mb1_x, already a member, stays where it is');
        } finally { setGroupPlacePorts(undefined); }
    });

    test('AIG-9: the place step on the phone', async () => {
        setGroupPlacePorts(ports([{ id: 'i9', status: 'sending', repeatCount: 'group:q3/grp1_x' }], 'm1_x'));
        try {
            const { port, asked } = scriptedPort(['Build work', 'Phone next', '', '=', '.']);
            const host: PageHost = {
                origin: { kind: 'remote', deviceId: 'd1', deviceName: 'iPhone' }, post: () => true, notify: () => undefined,
                pick: port.pick, input: port.input, confirm: port.confirm,
            };
            const r = createRemoteTodoSession(host, { questId: 'q3' }, {
                openQuests: () => ['q3'], watchTodos: () => undefined, every: () => ({ dispose: () => undefined }), seed: () => context.workspaceState,
            });
            await r.onMessage({ type: 'qtInitConfig', config: {} }, 1);
            await r.onMessage({ type: 'qtAddIntoRunningGroup', questId: 'q3' }, 1);
            assert.match(asked.at(-1).title, /its place in grp1_x/, 'the place asked through the page');
            const added = readAllTodos('q3').find((t) => t.title === 'Phone next')!;
            assert.equal(findTodoById('q3', 'grp1_x')!.comprisedOf![1], added.id, 'right after m1_x');
            r.dispose();
        } finally { setGroupPlacePorts(undefined); }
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
        assert.equal(findTodoById('q3', 'grp1_x')!.comprisedOf!.at(-1), added.id, 'a member of the group todo picked');
        assert.deepEqual(notes.at(-1), ['info', `Added ${added.id} to q3: a member of the group todo grp1_x.`]);
        r.dispose();
        vscodeStub.restore();
        fs.rmSync(SANDBOX, { recursive: true, force: true });
    });
});
