/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The revisioning mode (collab_execution 06_cex1) through the real queue manager under the vscode stub; the transport
 * is a stub that plays the agent.
 *
 *   REVMODEQ-1 the stop: a queued todo whose process does not work in its mode stops before its first prompt, with an
 *              error naming both modes; a process declaring no mode, or the unit's, runs
 *   REVMODEQ-2 inside a walk: the process started on each walked todo is checked against that todo's own mode
 *   REVMODEQ-3 a member's own mode: applied when it is queued alone, not when its group is queued
 *   REVMODEQ-4 a release-branch mode outside every release stops the unit before it starts, naming the missing
 *              release; inside a release (a release todo up its chain) it runs
 *   REVMODEQ-5 the chat variables `revisioning-mode` and `revisioning-mode-source`, and a `when:` on them (on the
 *              process's first step too: a queued process starts past the steps whose condition fails)
 *   REVMODEQ-6 tomAi_getRevisioningMode: the quest's mode as written and effective; with `todo` the unit's mode, its
 *              release and branch. tomAi_setRevisioningMode: the confirmed mode written to the quest's configuration
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import * as YAML from 'yaml';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261210_06_cex1_queue-')));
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

/** The processes of the sandbox: one for any mode, one for main, one for a release branch, one with `when:` on the mode. */
const PROCESSES: Record<string, unknown> = {
    todo_any: { id: 'todo_any', categories: ['todo-execution'], input: { kind: 'todo' }, phases: [{ id: 'a', steps: [{ id: 's1', prompt: 'Any for ${todo-id}.' }] }] },
    todo_main: { id: 'todo_main', categories: ['todo-execution'], input: { kind: 'todo' }, revisioning_mode: 'main', phases: [{ id: 'a', steps: [{ id: 's1', prompt: 'Main for ${todo-id}.' }] }] },
    todo_rel: { id: 'todo_rel', categories: ['todo-execution'], input: { kind: 'todo' }, revisioning_mode: ['releasebranch-strict', 'releasebranch-free'], phases: [{ id: 'a', steps: [{ id: 's1', prompt: 'Release for ${todo-id}.' }] }] },
    todo_when: {
        id: 'todo_when', categories: ['todo-execution'], input: { kind: 'todo' }, phases: [{ id: 'a', steps: [
            { id: 'onBranch', prompt: 'On a branch ${todo-id}.', when: { var: 'revisioning-mode', equals: 'releasebranch-strict' } },
            { id: 'onMain', prompt: 'On main ${todo-id}.', when: { var: 'revisioning-mode', equals: 'main' } },
        ] }],
    },
    group_any: { id: 'group_any', categories: ['todo-execution'], input: { kind: 'group' }, phases: [{ id: 'a', steps: [{ id: 'todos', loop: { over: 'todos', process: 'todo_any' } }] }] },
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
import { getRevisioningModeImpl, liveRevisioningModePorts, registerRevisioningModeVariables, setRevisioningModeImpl } from '../revisioning-mode-tools.js';
import { withTiming } from './_timing.js';
import { setQueueBranchCreator } from '../../services/queueBranches.js';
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
// A release unit's branches (06_cex3) come from a recording creator: the branches themselves are not this test's.
setQueueBranchCreator(async (plan) => ({ worktrees: { app: `/w/app@${plan.kind}-${plan.id}` }, refused: [] }));
after(() => { setQueueBranchCreator(undefined); });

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

describe('the revisioning mode in the queue', () => {
    test('setup', () => {
        queue().setDefaultTransport('anthropic', 'sdk');
        queue().setRunQueueSettings('r1', { workType: { todo: 'todo_any' } });
    });

    test('REVMODEQ-1: the stop on a mismatch', async () => {
        reset();
        writeQuestRevisioningMode(undefined, QUEST);
        writeTodos([{ id: 't1', status: 'not-started' }, { id: 't2', status: 'not-started' }, { id: 't3', status: 'not-started' }]);
        // The stopped item last: a lane holds after an error.
        const fits = await enqueue({ originalText: 'Do', repeatCount: 'todo:q1/t2', processChoice: 'explicit', workType: 'todo_main' });
        const any = await enqueue({ originalText: 'Do', repeatCount: 'todo:q1/t3', processChoice: 'explicit', workType: 'todo_any' });
        const misfit = await enqueue({ originalText: 'Do', repeatCount: 'todo:q1/t1', processChoice: 'explicit', workType: 'todo_rel' });
        await runLane(3000);
        assert.equal(live(misfit).status, 'error');
        assert.match(String(live(misfit).error), /todo_rel (works|runs) in the revisioning modes releasebranch-strict, releasebranch-free, (but the unit's mode is|not in the quest's) main/);
        assert.equal(turns.some((t) => /Release for t1/.test(t)), false, 'stopped before its first prompt');
        assert.ok(turns.some((t) => /Main for t2\./.test(t)), JSON.stringify(turns));
        assert.ok(turns.some((t) => /Any for t3\./.test(t)), 'a process declaring no mode runs in any');
        assert.notEqual(live(fits).status, 'error');
        assert.notEqual(live(any).status, 'error');
    });

    test('REVMODEQ-2: inside a walk', async () => {
        reset();
        writeTodos([{ id: 'w1', status: 'not-started' }, { id: 'w2', status: 'not-started' }]);
        await enqueue({ originalText: 'Walk ${repeatTodoId}', repeatCount: 'w*', todoIdPattern: 'w*', processChoice: 'explicit', workType: 'todo_rel' });
        await runLane(2500);
        const started = queue().items.filter((i) => i.process?.id === 'todo_rel');
        assert.ok(started.length >= 1, 'the walk started the process on a walked todo');
        assert.equal(started[0].status, 'error');
        assert.match(String(started[0].error), /todo_rel works in the revisioning modes releasebranch-strict, releasebranch-free, but the unit's mode is main/);
        assert.equal(turns.some((t) => /Release for w\d/.test(t)), false);
    });

    test('REVMODEQ-3: a member\'s own mode', async () => {
        reset();
        writeTodos([
            { id: 'g1', title: 'G', status: 'group', comprised_of: ['m1'] },
            { id: 'm1', status: 'not-started', revisioning_mode: 'releasebranch-free' },
        ]);
        const group = await enqueue({ originalText: 'Group', repeatCount: 'group:q1/g1', processChoice: 'explicit', workType: 'group_any' });
        await runLane(2500);
        assert.notEqual(live(group).status, 'error', String(live(group).error));
        assert.ok(turns.some((t) => /Any for m1\./.test(t)), 'the member\'s own mode is not applied inside its group');
        reset();
        writeTodos([{ id: 'm1', status: 'not-started', revisioning_mode: 'releasebranch-free' }]);
        const alone = await enqueue({ originalText: 'Alone', repeatCount: 'todo:q1/m1', processChoice: 'none', workType: 'none' });
        await runLane(1500);
        assert.equal(live(alone).status, 'error');
        assert.match(String(live(alone).error), /releasebranch-free \(from the todo m1\).*belongs to no release/);
    });

    test('REVMODEQ-4: a release-branch mode needs a release', async () => {
        reset();
        writeQuestRevisioningMode('releasebranch-strict', QUEST);
        try {
            writeTodos([
                { id: 't1', status: 'not-started' },
                { id: 'rel', title: 'Release 1.2.0', status: 'group', group_kind: 'release', release: 'app@1.2.0', comprised_of: ['t2'] },
                { id: 't2', status: 'not-started' },
            ]);
            const inside = await enqueue({ originalText: 'Inside', repeatCount: 'todo:q1/t2', processChoice: 'explicit', workType: 'todo_rel' });
            const outside = await enqueue({ originalText: 'Outside', repeatCount: 'todo:q1/t1', processChoice: 'explicit', workType: 'todo_rel' });
            await runLane(3000);
            assert.equal(live(outside).status, 'error');
            assert.match(String(live(outside).error), /releasebranch-strict \(the quest's\).*belongs to no release: no release todo up its chain and no release run queuing it/);
            assert.ok(turns.some((t) => /Release for t2\./.test(t)), JSON.stringify([turns, queue().items.map((i) => [i.status, i.error])]));
            assert.notEqual(live(inside).status, 'error', String(live(inside).error));
        } finally {
            writeQuestRevisioningMode(undefined, QUEST);
        }
    });

    test('REVMODEQ-5: the chat variables and a when: on them', async () => {
        reset();
        const values = ChatVariablesStore.instance.toTemplateValues();
        assert.equal(values['revisioning-mode'], 'main');
        assert.equal(values['revisioning-mode-source'], 'default');
        writeQuestRevisioningMode('releasebranch-free', QUEST);
        assert.deepEqual([ChatVariablesStore.instance.toTemplateValues()['revisioning-mode'], ChatVariablesStore.instance.toTemplateValues()['revisioning-mode-source']], ['releasebranch-free', 'quest']);
        writeQuestRevisioningMode(undefined, QUEST);
        writeTodos([{ id: 't1', status: 'not-started' }]);
        await enqueue({ originalText: 'Do', repeatCount: 'todo:q1/t1', processChoice: 'explicit', workType: 'todo_when' });
        await runLane(2500);
        assert.ok(turns.some((t) => /On main t1\./.test(t)), JSON.stringify(turns));
        assert.equal(turns.some((t) => /On a branch t1/.test(t)), false, JSON.stringify(turns));
    });

    test('REVMODEQ-6: tomAi_getRevisioningMode and tomAi_setRevisioningMode', async () => {
        writeQuestRevisioningMode('releasebranch-free', QUEST);
        try {
            writeTodos([
                { id: 'rel', title: 'Release 1.2.0', status: 'group', group_kind: 'release', release: 'app@1.2.0', comprised_of: ['t2'] },
                { id: 't2', status: 'not-started', revisioning_mode: 'featurebranch-free' },
            ]);
            const quest = JSON.parse(await withTiming('tomAi_getRevisioningMode:typical', async () => getRevisioningModeImpl(liveRevisioningModePorts(), {})));
            assert.deepEqual([quest.ok, quest.quest, quest.questMode, quest.written], [true, QUEST, 'releasebranch-free', 'releasebranch-free']);
            const unit = JSON.parse(getRevisioningModeImpl(liveRevisioningModePorts(), { todo: 't2' })).unit;
            assert.deepEqual([unit.todo, unit.kind, unit.mode, unit.source, unit.branch], ['t2', 'todo', 'releasebranch-free', 'quest', 'release/1.2.0']);
            assert.deepEqual(unit.ignored, [{ level: 'todo', id: 't2', value: 'featurebranch-free' }]);
            assert.deepEqual(unit.release, { version: '1.2.0', product: 'app', from: 'release-todo', name: 'rel' });
        } finally {
            writeQuestRevisioningMode(undefined, QUEST);
        }
        const unset = JSON.parse(getRevisioningModeImpl(liveRevisioningModePorts(), {}));
        assert.deepEqual([unset.questMode, unset.written], ['main', null]);
        // Set: the live reads and writes, the user's confirmation and the work types stubbed.
        const asked: string[] = [];
        const ports = { ...liveRevisioningModePorts(), confirm: async (m: string) => { asked.push(m); return true; }, modeChanged: async () => [], unfitting: () => [] };
        try {
            const set = JSON.parse(await withTiming('tomAi_setRevisioningMode:typical', () => setRevisioningModeImpl(ports, { mode: 'releasebranch-strict' })));
            assert.deepEqual([set.ok, set.mode, set.previous, set.changed], [true, 'releasebranch-strict', 'main', true]);
            assert.deepEqual(asked, [`Set the revisioning mode of quest ${QUEST} from main to releasebranch-strict?`]);
            assert.equal(JSON.parse(getRevisioningModeImpl(liveRevisioningModePorts(), {})).written, 'releasebranch-strict');
            assert.equal(JSON.parse(await setRevisioningModeImpl(ports, { mode: 'featurebranch-free' })).code, 'invalidMode');
        } finally {
            writeQuestRevisioningMode(undefined, QUEST);
        }
    });
});
