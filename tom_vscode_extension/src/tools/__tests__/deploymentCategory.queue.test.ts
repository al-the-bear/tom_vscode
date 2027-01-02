/**
 * The process category `deployment` (tom_deploy dpvsx1): Tom Deploy's processes — a project's setup and the setup
 * and run of each target, input `todo`, category `deployment` (or `x-deployment`, which the generated ones carry
 * until tom_deploy dpfound24) — run as process items in hidden lanes `deploy-…` and are shown in the DEPLOY AND
 * PUBLISH view only. Through the real process store and queue (nothing reaches a model).
 *
 *   DPC-1 the store: runs() keeps every lane (the tools and the lane checks read it); shownRuns() — the PROCESS view's
 *         run list and the Runs list — leaves out the `deploy-…` lanes and the deployment processes in other lanes;
 *         todoProcesses() — the PROCESS view's todo picker — lists no deployment process
 *   DPC-2 the queue: tomAi_addQueueItem takes a staged process item of a deployment process on a todo in a `deploy-…`
 *         lane (both category names); not in `default`, not on a group
 *   DPC-3 the Prompt Queue leaves out the items of a `deploy-…` lane and the process items of a deployment process
 *   DPC-4 the Runs list (the window's state file) names no `deploy-…` lane
 *   DPC-5 the work-type picker offers no deployment process
 */

/* eslint-disable @typescript-eslint/naming-convention -- YAML keys */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'deployment-category-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';
const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');

function put(rel: string, text: string): void {
    const abs = path.join(WS, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
}
const processYaml = (id: string, category: string): string => [
    `id: ${id}`, `name: ${id}`, 'categories:', `  - ${category}`, 'input:', '  kind: todo', 'phases:',
    '  - id: p1', '    steps:', '      - id: s1', '        prompt: Do it.', '',
].join('\n');
put(`_ai/quests/${QUEST}/overview.${QUEST}.md`, '# Q1\n');
put('_ai/processes/deploy_project_setup/deploy_project_setup.process.yaml', processYaml('deploy_project_setup', 'deployment'));
put('_ai/processes/deploy_setup_fake-deployment/deploy_setup_fake-deployment.process.yaml', processYaml('deploy_setup_fake-deployment', 'x-deployment'));
put('_ai/processes/main/main.process.yaml', processYaml('main', 'todo-execution'));
put(`_ai/quests/${QUEST}/todos.${QUEST}.todo.yaml`, [
    `quest: ${QUEST}`, 'todos:',
    '  - id: t1', '    title: A target of the sample', '    description: x', '    status: not-started',
    '  - id: g1', '    title: A group', '    description: x', '    status: group', '    comprised_of: [t1]', '',
].join('\n'));
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

import { installVscodeStub } from './_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { ProcessStateStore } from '../../managers/processStateStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager } from '../../managers/promptQueueManager.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { EMPTY_PROCESS_STATE } from '../../utils/processDefinition.js';
import { createProcessTodo } from '../../managers/todoProcessPositions.js';
import { ADD_TO_PROMPT_QUEUE_TOOL as ADD_QUEUE_ITEM_TOOL } from '../chat-enhancement-tools.js';
import { buildQueueEditorState, queueShowsItem } from '../../handlers/queueEditor-handler.js';
import { collectWindowActivity } from '../../handlers/windowActivity-handler.js';
import { fittingTodoProcesses, fittingWorkTypes } from '../../utils/workType.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const subscriptions: Array<{ dispose(): void }> = [];
let context: Json;
(function start(): void {
    const storage = path.join(SANDBOX, 'storage');
    fs.mkdirSync(storage, { recursive: true });
    const memento = (): unknown => {
        const values = new Map<string, unknown>();
        return { get: (k: string, d?: unknown) => values.has(k) ? values.get(k) : d, update: async (k: string, v: unknown) => { values.set(k, v); }, keys: () => [...values.keys()], setKeysForSync: () => undefined };
    };
    context = {
        subscriptions, extensionPath: EXT_ROOT, extensionUri: { fsPath: EXT_ROOT, scheme: 'file' },
        globalStorageUri: { fsPath: storage, scheme: 'file' }, storageUri: { fsPath: storage, scheme: 'file' }, logUri: { fsPath: storage, scheme: 'file' },
        globalStoragePath: storage, storagePath: storage, logPath: storage, globalState: memento(), workspaceState: memento(),
        asAbsolutePath: (rel: string) => path.join(EXT_ROOT, rel),
    };
    setExtensionPath(EXT_ROOT);
    TomAiConfiguration.init(context);
    ChatVariablesStore.init(context);
    ProcessStateStore.init(context);
    TimerEngine.init(context);
    PromptQueueManager.init(context);
})();
after(() => {
    for (const stop of [() => PromptQueueManager.instance.dispose(), () => TimerEngine.instance.dispose()]) {
        try { stop(); } catch { /* not started */ }
    }
    for (const s of subscriptions.splice(0)) { try { s.dispose(); } catch { /* already gone */ } }
    vscodeStub.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

const store = (): ProcessStateStore => ProcessStateStore.instance!;
const queue = (): PromptQueueManager => PromptQueueManager.instance;
const carry = (process: string, lane: string, second: number): void => {
    createProcessTodo(QUEST, { process, lane, levels: [{ ...EMPTY_PROCESS_STATE, process, phase: 'p1', step: 's1' }], now: new Date(Date.UTC(2027, 0, 1, 10, 0, second)), at: '2027-01-01' });
};

describe('the process category deployment', () => {
    test('setup: a deployment process in a deploy- lane, one in a lane of its own, a todo process beside it', async () => {
        await ProcessStateStore.ready;
        queue().autoSendEnabled = false;
        assert.equal(store().activeQuest, QUEST);
        carry('deploy_project_setup', 'deploy-sample', 1);
        carry('deploy_setup_fake-deployment', 'work', 2);
        carry('main', 'work', 3);
        store().reload();
    });

    test('DPC-1: runs() keeps every lane, shownRuns() and todoProcesses() leave Tom Deploy out', () => {
        assert.ok(store().runs().some((r) => r.run === 'deploy-sample'), 'the tools and lane checks see the lane');
        assert.equal(store().runs().find((r) => r.run === 'deploy-sample')?.process, 'deploy_project_setup', 'a deploy lane shows its last moved process there');
        const shown = store().shownRuns();
        assert.ok(!shown.some((r) => r.run.startsWith('deploy-')), JSON.stringify(shown.map((r) => r.run)));
        const work = shown.find((r) => r.run === 'work');
        assert.ok(work, 'the lane of its own stays');
        assert.equal(work!.process, 'main', 'its deployment process is not the one shown');
        assert.equal(work!.todos, 1, 'nor counted');
        assert.deepEqual(store().todoProcesses().map((t) => t.process), ['main'], 'the PROCESS view\'s todo picker');
    });

    test('DPC-2: tomAi_addQueueItem takes a staged process item of a deployment process on a todo', async () => {
        for (const id of ['deploy_setup_fake-deployment', 'deploy_project_setup']) {
            const answer = JSON.parse(await ADD_QUEUE_ITEM_TOOL.execute({ process: { id, todo: 't1' }, run: 'deploy-sample' } as never));
            assert.equal(answer.ok, true, JSON.stringify(answer));
            const item = queue().getById(answer.id)!;
            assert.equal(item.status, 'staged', 'staged, as the DEPLOY AND PUBLISH view queues it');
            queue().remove(item.id);
        }
        const inDefault = JSON.parse(await ADD_QUEUE_ITEM_TOOL.execute({ process: { id: 'deploy_project_setup', todo: 't1' }, run: 'default' } as never));
        assert.equal(inDefault.ok, false);
        assert.match(JSON.stringify(inDefault), /runs no process/);
        const onGroup = JSON.parse(await ADD_QUEUE_ITEM_TOOL.execute({ process: { id: 'deploy_project_setup', todo: 'g1' }, run: 'deploy-sample' } as never));
        assert.equal(onGroup.ok, false);
        assert.match(JSON.stringify(onGroup), /works on a todo, but g1 is a group/);
    });

    test('DPC-3: the Prompt Queue leaves out Tom Deploy\'s items and lanes', async () => {
        const inDeployLane = JSON.parse(await ADD_QUEUE_ITEM_TOOL.execute({ process: { id: 'deploy_project_setup', todo: 't1' }, run: 'deploy-sample' } as never));
        const elsewhere = JSON.parse(await ADD_QUEUE_ITEM_TOOL.execute({ process: { id: 'deploy_setup_fake-deployment', todo: 't1' }, run: 'work' } as never));
        const plain = JSON.parse(await ADD_QUEUE_ITEM_TOOL.execute({ text: 'an ordinary prompt', run: 'work' } as never));
        for (const a of [inDeployLane, elsewhere, plain]) { assert.equal(a.ok, true, JSON.stringify(a)); }
        assert.equal(queueShowsItem(queue().getById(inDeployLane.id)!), false, 'an item of a deploy- lane');
        assert.equal(queueShowsItem(queue().getById(elsewhere.id)!), false, 'a deployment process item in another lane');
        assert.equal(queueShowsItem(queue().getById(plain.id)!), true);
        const state = buildQueueEditorState() as Json;
        const ids = (state.items as Json[]).map((i) => i.id);
        assert.ok(ids.includes(plain.id));
        assert.ok(!ids.includes(inDeployLane.id) && !ids.includes(elsewhere.id), JSON.stringify(ids));
        const lanes = JSON.stringify(state.lanes ?? state.runQueueSettings ?? {});
        assert.ok(!lanes.includes('deploy-sample'), `no lane tab: ${lanes}`);
        for (const a of [inDeployLane, elsewhere, plain]) { queue().remove(a.id); }
    });

    test('DPC-4: the Runs list names no deploy- lane', () => {
        const activity = collectWindowActivity(context) as Json;
        const runs = ((activity.runs ?? []) as Json[]).map((r) => r.run);
        assert.ok(runs.includes('work'), JSON.stringify(runs));
        assert.ok(!runs.some((r: string) => r.startsWith('deploy-')), JSON.stringify(runs));
    });

    test('DPC-5: the work-type picker offers no deployment process', () => {
        const processes = [...store().definitions().values()];
        assert.deepEqual(fittingWorkTypes('todo', 'work', { processes }), ['main']);
        assert.deepEqual(fittingTodoProcesses({ processes }).todo, ['main']);
    });
});
