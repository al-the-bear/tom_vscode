/**
 * Todos named from other quests, end to end in a quest pair (xqref1; utils/crossQuestTodos.ts,
 * services/crossQuestTodosLive.ts): quest `qa` (this window's) owns the group `ga` (members `m1`, `m2`) and the todo
 * `r1`; quest `qb` holds `ga` as a reference entry and blocks its `b1` on `qa/r1`; `qb`'s window (its state file,
 * alive) publishes a GROUP item over its reference entry, held at a lease wait while it runs `qa/m2`.
 *
 *   XQP-1 the tools: tomAi_getQuestTodo answers `cross_quest` — the group named by qb's reference entry and queued in
 *         qb/default (the item, its state and wait), its members through the group, the member run now marked; `r1`
 *         only referenced (blocks qb's `b1`): the marker without a queue state; a todo of nobody else none;
 *         tomAi_listQuestTodos marks the same todos
 *   XQP-2 the todo panel: the detail and the list rows carry the same marker
 *   XQP-3 queueing here asks first (the page host's confirmation, as the desk's dialog): a member of the group
 *         queued — Cancel queues nothing, Queue anyway queues it; a todo no other quest queues is not asked about
 *   XQP-4 tomAi_addQueueItem's live check: a GROUP item, a member and a `<prefix>*` walk over qa's ids are warned
 *         about, naming qb's item; a todo only referenced is not
 */

/* eslint-disable @typescript-eslint/naming-convention -- YAML keys */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { queueCoverageOf } from '../../utils/crossQuestTodos.js';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_270102_xqref1_pair-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'qa';
function put(rel: string, text: string): void {
    const abs = path.join(WS, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
}
// The sandbox is its own root: it lies under the real workspace's ztmp/, whose root marker the layout would find.
put('.tom/tom_root.yaml', 'version: 1\n');
put('.tom/tom_vscode_extension.json', JSON.stringify({ anthropic: { userMessageTemplates: [
    { id: 'execute-todo', name: 'Execute TODO', template: 'EXEC ${userMessage}' },
    { id: 'guide-user-action', name: 'Guide me', template: 'GUIDE ${userMessage}' },
] } }, null, 2));
put('_ai/quests/qa/overview.qa.md', '# QA\n');
put('_ai/quests/qa/todos.qa.todo.yaml', [
    'todos:',
    '  - id: ga', '    title: The group', '    description: a group', '    status: group', '    priority: medium', '    comprised_of: [m1, m2]',
    '  - id: m1', '    title: M1', '    description: member one', '    status: not-started', '    priority: medium',
    '  - id: m2', '    title: M2', '    description: member two', '    status: in-progress', '    priority: medium',
    '  - id: r1', '    title: R1', '    description: blocks b1', '    status: not-started', '    priority: medium',
    '  - id: p1', '    title: P1', '    description: nobody else', '    status: not-started', '    priority: medium', '',
].join('\n'));
put('_ai/quests/qb/overview.qb.md', '# QB\n');
put('_ai/quests/qb/todos.qb.todo.yaml', [
    'todos:',
    '  - id: ga', '    ref: qa/ga',
    '  - id: b1', '    title: B1', '    description: waits for qa/r1', '    status: not-started', '    priority: medium', '    blocked_by: [qa/r1]', '',
].join('\n'));
// qb's window, alive: its GROUP item over the reference entry, held while it runs qa/m2.
const QB_ITEMS = queueCoverageOf([{ id: 'i1', status: 'todo-blocked', run: 'default', repeatCount: 'group:qb/ga', repeatTodoId: 'qa/m2', processHold: { kind: 'lease-wait', text: 'waits for qa' } }], 'qb');
put('_ai/local/wb.window-state.json', JSON.stringify({
    windowId: 'wb', workspace: 'qb', activeQuest: 'qb', heartbeat: new Date(Date.now() + 3_600_000).toISOString(), status: [], queueTodos: QB_ITEMS,
}));
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };
(vscodeStub.stub as Record<string, unknown>).ThemeIcon = class { constructor(public id: string) { /* a codicon */ } };
(vscodeStub.stub as Record<string, unknown>).QuickPickItemKind = { Separator: -1, Default: 0 };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { ProcessStateStore } from '../../managers/processStateStore.js';
import { PromptQueueManager } from '../../managers/promptQueueManager.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../handler_shared.js';
import { __setProcessPickForTests, handleQuestTodoMessage, queueTodoWithFlow, setQuestTodoContext } from '../questTodoPanel-handler.js';
import { getQuestTodoImpl, listQuestTodosImpl } from '../../tools/quest-todo-tools.js';
import { livePromptQueueAccess, liveQuestTodoDeps } from '../../tools/chat-enhancement-tools.js';
import { registerLiveHostPorts } from '../hostPortsLive.js';
registerLiveHostPorts();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
(function start(): void {
    const storage = path.join(SANDBOX, 'storage');
    fs.mkdirSync(storage, { recursive: true });
    const memento = (): unknown => {
        const values = new Map<string, unknown>();
        return { get: (k: string, d?: unknown) => values.has(k) ? values.get(k) : d, update: async (k: string, v: unknown) => { if (v === undefined) { values.delete(k); } else { values.set(k, v); } }, keys: () => [...values.keys()], setKeysForSync: () => undefined };
    };
    const context = {
        subscriptions: [], extensionPath: EXT_ROOT, extensionUri: { fsPath: EXT_ROOT, scheme: 'file', path: EXT_ROOT },
        globalStorageUri: { fsPath: storage, scheme: 'file' }, storageUri: { fsPath: storage, scheme: 'file' }, logUri: { fsPath: storage, scheme: 'file' },
        globalStoragePath: storage, storagePath: storage, logPath: storage, globalState: memento(), workspaceState: memento(),
        asAbsolutePath: (rel: string) => path.join(EXT_ROOT, rel),
    };
    setExtensionPath(EXT_ROOT);
    TomAiConfiguration.init(context as never);
    ChatVariablesStore.init(context as never);
    ProcessStateStore.init(context as never);
    setQuestTodoContext(context as never);
})();

// What the panel hands the queue.
const enqueued: Json[] = [];
(PromptQueueManager as Json)._inst = {
    enqueue: async (o: Json) => { enqueued.push(o); return { id: `q${enqueued.length}`, status: 'staged', ...o }; },
    enqueueNext: async (o: Json) => { enqueued.push(o); return { id: `q${enqueued.length}`, status: 'pending', ...o }; },
    enqueueTop: async (o: Json) => { enqueued.push(o); return { id: `q${enqueued.length}`, status: 'staged', ...o }; },
    runQueueSettings: () => ({ defaultTransport: 'anthropic' }),
    sessionHolder: () => undefined,
    get defaultTransport() { return 'anthropic'; },
    items: [],
    onDidChange: () => ({ dispose: () => undefined }),
};
__setProcessPickForTests(async () => ({ choice: 'workType', remember: false }) as never);
after(() => {
    (PromptQueueManager as Json)._inst = undefined;
    __setProcessPickForTests(undefined as never);
    vscodeStub.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

const QUEUED = { quest: 'qb', run: 'default', item: 'i1', status: 'todo-blocked', waits: 'lease-wait: waits for qa' };

describe('todos named from other quests, in a quest pair', () => {
    test('XQP-1: the tools', async () => {
        const get = async (id: string): Promise<Json> => JSON.parse(await getQuestTodoImpl(liveQuestTodoDeps, { questId: QUEST, todoId: id })).todo;
        const ga = await get('ga');
        assert.deepEqual(ga.cross_quest.from, [{ quest: 'qb', how: 'ref', todo: 'ga' }]);
        assert.deepEqual(ga.cross_quest.queued, [QUEUED]);
        assert.equal(ga.cross_quest.text, 'Named from qb (reference entry) · queued in qb/default: item i1 TODO-BLOCKED (lease-wait: waits for qa)');
        assert.deepEqual((await get('m1')).cross_quest.from, [{ quest: 'qb', how: 'member', todo: 'ga', via: 'ga' }], 'a member, through its group');
        assert.deepEqual((await get('m2')).cross_quest.queued, [{ ...QUEUED, running: true }], 'the member the item runs now');
        const r1 = await get('r1');
        assert.deepEqual(r1.cross_quest, { from: [{ quest: 'qb', how: 'blocked_by', todo: 'b1' }], queued: [], text: 'Named from qb (blocks its b1)' }, 'only referenced: no queue state');
        assert.equal((await get('p1')).cross_quest, undefined);
        const list = JSON.parse(await listQuestTodosImpl(liveQuestTodoDeps, { questId: QUEST })).items as Json[];
        assert.deepEqual(list.filter((t) => t.cross_quest).map((t) => t.id), ['ga', 'm1', 'm2', 'r1']);
    });

    test('XQP-2: the todo panel', async () => {
        const posted: Json[] = [];
        const webview = { postMessage: async (m: Json) => { posted.push(JSON.parse(JSON.stringify(m))); return true; } };
        await handleQuestTodoMessage({ type: 'qtGetTodo', questId: QUEST, todoId: 'ga' }, webview as never);
        const detail = posted.find((m) => m.type === 'qtTodoDetail');
        assert.deepEqual(detail.todo.cross_quest.queued, [QUEUED]);
        await handleQuestTodoMessage({ type: 'qtGetTodos', questId: QUEST }, webview as never);
        const rows = posted.filter((m) => m.type === 'qtTodos').at(-1).todos as Json[];
        assert.deepEqual(rows.filter((r) => r.cross_quest).map((r) => r.id).sort(), ['ga', 'm1', 'm2', 'r1']);
        assert.match(rows.find((r) => r.id === 'r1').cross_quest.text, /^Named from qb \(blocks its b1\)$/);
    });

    test('XQP-3: queueing here asks first', async () => {
        const asked: Json[] = [];
        let answer = false;
        const port = {
            pick: async (req: Json) => req.items.find((i: Json) => !i.separator && i.active) ?? req.items.find((i: Json) => !i.separator),
            input: async () => undefined,
            confirm: async (req: Json) => { asked.push(req); return answer; },
        };
        const before = enqueued.length;
        const cancelled = await queueTodoWithFlow(QUEST, 'm1', 'default', undefined, port as never);
        assert.equal(asked.length, 1, JSON.stringify(cancelled));
        assert.match(asked[0].title, /^Another quest already has it queued: qb\/default item i1 \(TODO-BLOCKED, lease-wait: waits for qa\)\./);
        assert.equal(asked[0].confirmLabel, 'Queue anyway');
        assert.equal(enqueued.length, before, 'Cancel: nothing queued');
        answer = true;
        const queued = await queueTodoWithFlow(QUEST, 'm2', 'default', undefined, port as never);
        assert.ok('queued' in queued, JSON.stringify(queued));
        assert.equal(asked.length, 2);
        assert.equal(enqueued.at(-1).todoIdPattern, 'm2', 'Queue anyway: queued');
        await queueTodoWithFlow(QUEST, 'p1', 'default', undefined, port as never);
        assert.equal(asked.length, 2, 'a todo no other quest queues: not asked');
        assert.equal(enqueued.at(-1).todoIdPattern, 'p1');
    });

    test('XQP-4: tomAi_addQueueItem\'s live check', () => {
        const warn = livePromptQueueAccess.crossQuestWarning!;
        assert.match(warn('group:qa/ga', undefined) ?? '', /^Another quest already has it queued: qb\/default item i1 \(TODO-BLOCKED/);
        assert.match(warn('todo:qa/m1', 'm1') ?? '', /qb\/default item i1/);
        assert.match(warn('m*', undefined) ?? '', /qb\/default item i1/, 'a walk over qa\'s ids including a member');
        assert.equal(warn('todo:qa/r1', 'r1'), undefined, 'only referenced: nothing queued there');
        assert.equal(warn(undefined, undefined), undefined);
    });
});
