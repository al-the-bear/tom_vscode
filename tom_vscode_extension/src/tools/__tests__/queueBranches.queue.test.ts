/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The queue acts on the revisioning mode (collab_execution 06_cex3; utils/branchPlan.ts, services/queueBranches.ts)
 * through the real queue manager under the vscode stub; the transport is a stub that plays the agent, the branches come
 * from a recording creator (the branch service itself: branches.test.ts).
 *
 *   QBR-1 a group and a single todo of a release in a release-branch mode: the release branch's worktrees before their
 *         first prompt, named by `branchWorktrees`, the `branches` aspect on the items; no merge todo or item
 *   QBR-2 a unit branch (the fixture kind) without a process: a group gets the merge todo as its last member (after its
 *         review todo) and walks it; a single todo gets a merge item right after it
 *   QBR-3 the same with a process: the group process walks the merge todo; the todo process's item gets a merge item
 *   QBR-4 `branches.autoMerge` off in the run's settings: no merge todo or item; off in a process's settings: none
 *         while it runs, and the run's own value after it
 *   QBR-5 the mode changed while an item runs and another waits: the running one keeps its branches, the waiting one
 *         starts on the main clones
 *   QBR-6 the `branches` aspect only on items that run on a branch; a unit whose branches cannot be made stops
 *   QBR-7 a `<prefix>*` walk: each todo is its own unit, with its own branch before its prompt and a merge item
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import * as YAML from 'yaml';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261210_06_cex3_queue-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';
const QDIR = path.join(WS, '_ai', 'quests', QUEST);
fs.mkdirSync(QDIR, { recursive: true });
fs.mkdirSync(path.join(SANDBOX, '.tom'), { recursive: true });
fs.writeFileSync(path.join(SANDBOX, '.tom', 'tom_root.yaml'), 'root: true\n');
fs.writeFileSync(path.join(QDIR, `overview.${QUEST}.md`), '# Q1\n');
fs.writeFileSync(path.join(SANDBOX, '.tom', 'tom_vscode_extension.json'), JSON.stringify({
    anthropic: {
        profiles: [{ id: 'sdk', name: 'SDK', systemPrompt: '', configurationId: 'c-sdk' }],
        configurations: [{ id: 'c-sdk', name: 'Agent SDK', model: 'claude-test', transport: 'agentSdk' }],
    },
}, null, 2));
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

/** The processes of the sandbox: a todo process, a group process walking its todos, one switching the automatic merge off. */
const PROCESSES: Record<string, unknown> = {
    todo_any: { id: 'todo_any', categories: ['todo-execution'], input: { kind: 'todo' }, phases: [{ id: 'a', steps: [{ id: 's1', prompt: 'Any for ${todo-id} in ${branchWorktrees}.' }] }] },
    group_any: { id: 'group_any', categories: ['todo-execution'], input: { kind: 'group' }, phases: [{ id: 'a', steps: [{ id: 'todos', loop: { over: 'todos', process: 'todo_any' } }] }] },
    group_own_merge: {
        id: 'group_own_merge', categories: ['todo-execution'], input: { kind: 'group' }, settings: { branches: { autoMerge: false } },
        phases: [{ id: 'a', steps: [{ id: 'todos', loop: { over: 'todos', process: 'todo_any' } }] }],
    },
};
for (const [id, def] of Object.entries(PROCESSES)) {
    fs.mkdirSync(path.join(WS, '_ai', 'processes', id), { recursive: true });
    fs.writeFileSync(path.join(WS, '_ai', 'processes', id, `${id}.process.yaml`), YAML.stringify(def));
}

import { installVscodeStub } from './_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager, type QueuedPrompt } from '../../managers/promptQueueManager.js';
import { writeQuestRevisioningMode } from '../../managers/extensionConfigStore.js';
import { registerRevisioningModeVariables } from '../revisioning-mode-tools.js';
import { updateTodo } from '../../managers/questTodoManager.js';
import { setQueueBranchCreator, type CreatedBranches } from '../../services/queueBranches.js';
import { processSettingsRuntime } from '../../services/processSettingsRuntime.js';
import { registerUnitBranchPlanner, type BranchPlan, type PlannedUnit } from '../../utils/branchPlan.js';
import { AnthropicHandler } from '../../handlers/anthropic-handler.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';

const subscriptions: Array<{ dispose(): void }> = [];
(function start(): void {
    const storage = path.join(SANDBOX, 'storage');
    fs.mkdirSync(storage, { recursive: true });
    const memento = (): unknown => {
        const values = new Map<string, unknown>();
        return { get: (k: string, d?: unknown) => values.has(k) ? values.get(k) : d, update: async (k: string, v: unknown) => { values.set(k, v); }, keys: () => [...values.keys()], setKeysForSync: () => undefined };
    };
    const context = {
        subscriptions, extensionPath: EXT_ROOT, extensionUri: { fsPath: EXT_ROOT, scheme: 'file' },
        globalStorageUri: { fsPath: storage, scheme: 'file' }, storageUri: { fsPath: storage, scheme: 'file' }, logUri: { fsPath: storage, scheme: 'file' },
        globalStoragePath: storage, storagePath: storage, logPath: storage, globalState: memento(), workspaceState: memento(),
        asAbsolutePath: (rel: string) => path.join(EXT_ROOT, rel),
    } as never;
    setExtensionPath(EXT_ROOT);
    TomAiConfiguration.init(context);
    ChatVariablesStore.init(context);
    TimerEngine.init(context);
    PromptQueueManager.init(context);
    registerRevisioningModeVariables(context);
})();
after(() => {
    for (const stop of [() => PromptQueueManager.instance.dispose(), () => TimerEngine.instance.dispose()]) {
        try { stop(); } catch { /* not started */ }
    }
    for (const s of subscriptions.splice(0)) { try { s.dispose(); } catch { /* already gone */ } }
    vscodeStub.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const queue = (): PromptQueueManager => PromptQueueManager.instance;
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const handler = AnthropicHandler.instance as Json;
const originalSend = handler.sendMessage;
after(() => { handler.sendMessage = originalSend; });

const turns: string[] = [];
let script: (text: string, n: number) => Promise<string> | string = () => 'done';
handler.sendMessage = async (opts: Json) => {
    turns.push(String(opts.userText));
    return { text: await script(String(opts.userText), turns.length), turnsUsed: 1, toolCallCount: 0 };
};
const live = (item: QueuedPrompt): QueuedPrompt => queue().getById(item.id) as QueuedPrompt;

/** Write the quest's todo file. */
function writeTodos(todos: Array<Record<string, unknown>>): void {
    fs.writeFileSync(path.join(QDIR, `todos.${QUEST}.todo.yaml`), YAML.stringify({ todos: todos.map((t) => ({ description: `do ${String(t.id)}`, priority: 'medium', created: '2026-12-09', ...t })) }));
}
function reset(): void {
    for (const f of fs.readdirSync(QDIR)) { if (/^todos-(archived|deleted)\./.test(f)) { fs.rmSync(path.join(QDIR, f)); } }
    for (const run of ['r1', 'default']) { queue().setRunAutoSend(run, false, 'test'); }
    for (const i of [...queue().items]) { queue().remove(i.id); }
    turns.length = 0;
    script = () => 'done';
}
async function runLane(ms = 600, run = 'r1'): Promise<void> {
    queue().setRunAutoSend(run, true, 'test');
    await wait(ms);
}
const enqueue = (opts: Record<string, unknown>): Promise<QueuedPrompt> =>
    queue().enqueue({ run: 'r1', runIsExplicit: true, transport: 'anthropic', anthropicProfileId: 'sdk', deferSend: true, initialStatus: 'pending', ...opts } as never);

/** The agent completes the todo a prompt names (its record's `id:`, or a process step's `Any for <id>`). */
function completeNamed(text: string): void {
    const id = /^id: (\S+)$/m.exec(text)?.[1] ?? /^Any for (\S+?)[ .]/.exec(text)?.[1];
    if (id) { try { updateTodo(QUEST, id, { status: 'completed' }); } catch { /* not a todo of the quest */ } }
}
const agent = (text: string): string => { completeNamed(text); return 'done'; };

const made: Array<{ plan: BranchPlan; unit: PlannedUnit }> = [];
let refuseAll = false;
setQueueBranchCreator(async (plan, unit): Promise<CreatedBranches> => {
    made.push({ plan, unit });
    if (refuseAll) { return { worktrees: {}, refused: [{ repository: 'app', code: 'notCloned', error: 'app is not cloned on this machine.' }] }; }
    return { worktrees: { app: `/w/app@${plan.kind}-${plan.id}` }, refused: [] };
});
after(() => { setQueueBranchCreator(undefined); });
// The fixture kind: a unit branch for every todo and group whose id starts with `fx`.
const unplan = registerUnitBranchPlanner((unit) => (unit.id?.startsWith('fx') ? { kind: 'fixture', id: unit.id, endsWithUnit: true, repositories: ['app'] } : undefined));
after(() => { unplan(); });

const todoOf = (id: string): Json => (YAML.parse(fs.readFileSync(path.join(QDIR, `todos.${QUEST}.todo.yaml`), 'utf8')).todos as Json[]).find((t) => t.id === id);
const membersOf = (id: string): string[] => todoOf(id)?.comprised_of ?? [];
const mergeItems = (): QueuedPrompt[] => queue().items.filter((i) => /has ended on its branch/.test(i.originalText ?? ''));

/** A release (release todo `rel`, app@1.2.0) holding the group `g1` (t1, t2) and the todo `t3`. */
const RELEASE = [
    // No review todo here (07_cex9: a release todo's groups are reviewed by default): these tests are about branches.
    { id: 'rel', title: 'Release 1.2.0', status: 'group', group_kind: 'release', release: 'app@1.2.0', review: 'no_review', comprised_of: ['g1', 't3'] },
    { id: 'g1', title: 'G1', status: 'group', comprised_of: ['t1', 't2'] },
    { id: 't1', status: 'not-started' }, { id: 't2', status: 'not-started' }, { id: 't3', status: 'not-started' },
];

describe('the queue acts on the revisioning mode', () => {
    test('setup', () => {
        queue().setDefaultTransport('anthropic', 'sdk');
    });

    test('QBR-1: a release\'s units work in the release worktree, without a merge step', async () => {
        reset();
        script = agent;
        made.length = 0;
        writeQuestRevisioningMode('releasebranch-strict', QUEST);
        try {
            writeTodos(RELEASE);
            const group = await enqueue({ originalText: 'Work ${repeatTodoId} in ${branchWorktrees}', repeatCount: 'group:q1/g1', processChoice: 'none', workType: 'none' });
            const single = await enqueue({ originalText: 'Work t3 in ${branchWorktrees}', repeatCount: 'todo:q1/t3', processChoice: 'none', workType: 'none' });
            await runLane(3000);
            assert.deepEqual(made.map((m) => [m.plan.kind, m.plan.id, m.plan.release, m.plan.endsWithUnit, m.unit.kind, m.unit.id]),
                [['release', '1.2.0', 'app@1.2.0', false, 'group', 'g1'], ['release', '1.2.0', 'app@1.2.0', false, 'todo', 't3']],
                'the group\'s members work on the group\'s branches: none made for them');
            const work = turns.filter((t) => t.startsWith('Work'));
            assert.deepEqual(work.map((t) => t.split(' in ')[0]), ['Work t1', 'Work t2', 'Work t3'], JSON.stringify(turns));
            for (const t of work) { assert.match(t, /\{"app":"\/w\/app@release-1\.2\.0"\}/, `branchWorktrees in ${t}`); }
            assert.deepEqual(live(group).branchWork?.worktrees, { app: '/w/app@release-1.2.0' });
            assert.equal(live(group).guidelines?.branches, 'on');
            assert.equal(live(single).guidelines?.branches, 'on');
            assert.deepEqual(membersOf('g1'), ['t1', 't2'], 'no merge todo inside a release');
            assert.deepEqual(mergeItems(), [], 'no merge item inside a release');
        } finally {
            writeQuestRevisioningMode(undefined, QUEST);
        }
    });

    test('QBR-2: a unit branch without a process: the merge todo and the merge item', async () => {
        reset();
        script = agent;
        made.length = 0;
        writeTodos([
            { id: 'fxg', title: 'FXG', status: 'group', comprised_of: ['fx1', 'fxr'] },
            { id: 'fx1', status: 'not-started' }, { id: 'fxr', status: 'not-started', review: 'review', title: 'Review fxg' },
            { id: 'fx2', status: 'not-started' },
        ]);
        const group = await enqueue({ originalText: 'Do ${repeatTodoId}', repeatCount: 'group:q1/fxg', processChoice: 'none', workType: 'none' });
        const single = await enqueue({ originalText: 'Do fx2', repeatCount: 'todo:q1/fx2', processChoice: 'none', workType: 'none' });
        await runLane(4000);
        const members = membersOf('fxg');
        assert.deepEqual(members.slice(0, 2), ['fx1', 'fxr']);
        assert.equal(members.length, 3, JSON.stringify(members));
        const mergeId = members[2];
        assert.match(mergeId, /^merge_[a-zäñößü]{4}-fxg$/);
        const mergeTodo = todoOf(mergeId);
        assert.deepEqual([mergeTodo.role, mergeTodo.tags], ['release_engineer', ['merge', 'merge-branch:fixture/fxg']]);
        assert.equal(live(group).branchWork?.mergeTodo, mergeId);
        assert.ok(turns.some((t) => t.includes(`Do ${mergeId}`)), `the group walks its merge todo last: ${JSON.stringify(turns)}`);
        const merge = mergeItems();
        assert.equal(merge.length, 1);
        assert.equal(merge[0].role, 'release_engineer');
        assert.match(merge[0].originalText ?? '', /The todo `fx2` has ended on its branch[\s\S]*tomAi_mergeBranch \{repository: "app", branch: "fixture\/fx2"\}/);
        assert.equal(live(single).branchWork?.mergeItem, merge[0].id);
        const order = queue().items.map((i) => i.id);
        assert.equal(order.indexOf(merge[0].id), order.indexOf(single.id) + 1, 'right after the todo\'s item');
        assert.ok(turns.some((t) => /The todo `fx2` has ended/.test(t)), 'the merge item ran after it');
    });

    test('QBR-3: a unit branch with a process', async () => {
        reset();
        script = agent;
        writeTodos([
            { id: 'fxg2', title: 'FXG2', status: 'group', comprised_of: ['fx3'] },
            { id: 'fx3', status: 'not-started' }, { id: 'fx4', status: 'not-started' },
        ]);
        const group = await enqueue({ originalText: 'Group', repeatCount: 'group:q1/fxg2', processChoice: 'explicit', workType: 'group_any' });
        await runLane(4000);
        const members = membersOf('fxg2');
        assert.equal(members.length, 2, JSON.stringify(members));
        assert.ok(turns.some((t) => t.startsWith(`Any for ${members[1]}`)), `the process walks the merge todo: ${JSON.stringify(turns)}`);
        assert.ok(turns.some((t) => t.includes('/w/app@fixture-fxg2')), 'its prompts name the worktree');
        assert.equal(live(group).guidelines?.branches, 'on');
        reset();
        script = agent;
        const single = await enqueue({ originalText: 'Todo', repeatCount: 'todo:q1/fx4', processChoice: 'explicit', workType: 'todo_any' });
        await runLane(3000);
        assert.ok(turns.some((t) => /^Any for fx4 in \{"app":"\/w\/app@fixture-fx4"\}/.test(t)), JSON.stringify(turns));
        assert.equal(mergeItems().length, 1);
        assert.equal(live(single).branchWork?.mergeItem, mergeItems()[0].id);
    });

    test('QBR-4: branches.autoMerge off', async () => {
        reset();
        script = agent;
        writeTodos([
            { id: 'fxg3', title: 'FXG3', status: 'group', comprised_of: ['fx5'] }, { id: 'fx5', status: 'not-started' }, { id: 'fx6', status: 'not-started' },
            { id: 'fxg4', title: 'FXG4', status: 'group', comprised_of: ['fx7'] }, { id: 'fx7', status: 'not-started' },
            { id: 'fxg5', title: 'FXG5', status: 'group', comprised_of: ['fx8'] }, { id: 'fx8', status: 'not-started' },
        ]);
        queue().setRunQueueSettings('r1', { branchesAutoMerge: false });
        try {
            await enqueue({ originalText: 'Do ${repeatTodoId}', repeatCount: 'group:q1/fxg3', processChoice: 'none', workType: 'none' });
            await enqueue({ originalText: 'Do fx6', repeatCount: 'todo:q1/fx6', processChoice: 'none', workType: 'none' });
            await runLane(3000);
            assert.deepEqual(membersOf('fxg3'), ['fx5'], 'no merge todo');
            assert.deepEqual(mergeItems(), [], 'no merge item');
        } finally {
            queue().setRunQueueSettings('r1', { branchesAutoMerge: true });
        }
        reset();
        script = agent;
        const own = await enqueue({ originalText: 'Group', repeatCount: 'group:q1/fxg4', processChoice: 'explicit', workType: 'group_own_merge' });
        await runLane(3000);
        assert.deepEqual(membersOf('fxg4'), ['fx7'], 'the process merges in its own way');
        assert.ok(['sent', 'done'].includes(String(live(own)?.status ?? 'sent')) || !live(own), String(live(own)?.status));
        assert.equal(processSettingsRuntime.value('r1', 'branches.autoMerge'), undefined, 'restored after the process');
        await enqueue({ originalText: 'Do ${repeatTodoId}', repeatCount: 'group:q1/fxg5', processChoice: 'none', workType: 'none' });
        await runLane(3000);
        assert.equal(membersOf('fxg5').length, 2, 'the run\'s own value again');
    });

    test('QBR-5: the mode changed with a running and a waiting item', async () => {
        reset();
        made.length = 0;
        writeQuestRevisioningMode('releasebranch-free', QUEST);
        try {
            writeTodos(RELEASE);
            script = (text) => {
                if (text.startsWith('First')) { writeQuestRevisioningMode('main', QUEST); }
                return agent(text);
            };
            const running = await enqueue({ originalText: 'First ${repeatTodoId} ${branchWorktrees}', repeatCount: 'group:q1/g1', processChoice: 'none', workType: 'none' });
            const waiting = await enqueue({ originalText: 'Then t3', repeatCount: 'todo:q1/t3', processChoice: 'none', workType: 'none' });
            await runLane(3000);
            const firsts = turns.filter((t) => t.startsWith('First'));
            assert.equal(firsts.length, 2, JSON.stringify(turns));
            for (const t of firsts) { assert.match(t, /app@release-1\.2\.0/, 'the running item keeps its branches after the change'); }
            assert.deepEqual(live(running).branchWork?.worktrees, { app: '/w/app@release-1.2.0' });
            assert.deepEqual(made.map((m) => m.unit.id), ['g1'], 'the waiting item made none');
            assert.deepEqual(live(waiting).branchWork, { preparedFor: 'todo:t3' });
            assert.equal(live(waiting).guidelines?.branches, undefined);
        } finally {
            writeQuestRevisioningMode(undefined, QUEST);
        }
    });

    test('QBR-6: the aspect only on branch items; branches that cannot be made stop the unit', async () => {
        reset();
        script = agent;
        writeTodos([{ id: 'm1', status: 'not-started' }, { id: 'fx9', status: 'not-started' }]);
        const onMain = await enqueue({ originalText: 'Main ${branchWorktrees}', repeatCount: 'todo:q1/m1', processChoice: 'none', workType: 'none' });
        await runLane(2000);
        assert.equal(live(onMain).guidelines?.branches, undefined);
        assert.ok(turns.length > 0 && turns.every((t) => !t.includes('/w/')), `no worktrees on main: ${JSON.stringify(turns)}`);
        assert.match(turns[0], /^Main\n/, 'branchWorktrees is empty on the main clones');
        refuseAll = true;
        try {
            const stopped = await enqueue({ originalText: 'Never', repeatCount: 'todo:q1/fx9', processChoice: 'none', workType: 'none' });
            await runLane(2000);
            assert.equal(live(stopped).status, 'error');
            assert.match(String(live(stopped).error), /fixture\/fx9 could not be made in any repository: app: notCloned/);
            assert.equal(turns.some((t) => t === 'Never'), false, 'stopped before its first prompt');
        } finally {
            refuseAll = false;
        }
    });

    test('QBR-7: a walk prepares each todo', async () => {
        reset();
        script = agent;
        made.length = 0;
        writeTodos([{ id: 'fxw1', status: 'not-started' }, { id: 'fxw2', status: 'not-started' }]);
        const walk = await enqueue({ originalText: 'Walk ${repeatTodoId} in ${branchWorktrees}', repeatCount: 'fxw*', todoIdPattern: 'fxw*', processChoice: 'none', workType: 'none' });
        await runLane(4000);
        assert.deepEqual(made.map((m) => [m.plan.kind, m.unit.id]), [['fixture', 'fxw1'], ['fixture', 'fxw2']]);
        assert.ok(turns.some((t) => /^Walk fxw1 in \{"app":"\/w\/app@fixture-fxw1"\}/.test(t)), JSON.stringify(turns));
        assert.ok(turns.some((t) => /^Walk fxw2 in \{"app":"\/w\/app@fixture-fxw2"\}/.test(t)), JSON.stringify(turns));
        assert.deepEqual(mergeItems().map((i) => /The todo `(\S+)`/.exec(i.originalText ?? '')?.[1]).sort(), ['fxw1', 'fxw2']);
        assert.equal(live(walk).branchWork?.preparedFor, 'todo:fxw2');
    });
});

