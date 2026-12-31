/**
 * Walks over the release model's todos (collab_execution 01a_cex5) through the real queue and its dispatch; only the
 * transport is a stub, playing the agent.
 *
 *   TPW-1 a `<prefix>*` walk includes the reference entries whose ids match and walks each as its record: the prompt
 *         carries the record (from the other quest), the claim and the agent's writes reach the record's file; the walk
 *         then holds at a `failed` todo as at decision-needed, and the todos after it are not sent
 *   TPW-2 a GROUP walk of a group inside a release todo (derived membership, through a release phase todo) sets the
 *         chat variables `release` and `releaseTodoId` while its members run, and puts them back after
 */

/* eslint-disable @typescript-eslint/naming-convention -- YAML keys */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import YAML from 'yaml';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261208_01a_cex5_walks-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';
const OTHER = 'q2';
const QDIR = path.join(WS, '_ai', 'quests', QUEST);
const ODIR = path.join(WS, '_ai', 'quests', OTHER);
for (const d of [QDIR, ODIR]) { fs.mkdirSync(d, { recursive: true }); }
fs.writeFileSync(path.join(QDIR, `overview.${QUEST}.md`), '# Q1\n');
fs.mkdirSync(path.join(WS, '.tom'), { recursive: true });
fs.writeFileSync(path.join(WS, '.tom', 'tom_vscode_extension.json'), JSON.stringify({
    anthropic: {
        profiles: [{ id: 'sdk', name: 'SDK', systemPrompt: '', configurationId: 'c-sdk' }],
        configurations: [{ id: 'c-sdk', name: 'Agent SDK', model: 'claude-test', transport: 'agentSdk' }],
    },
}, null, 2));
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

fs.writeFileSync(path.join(QDIR, `todos.${QUEST}.todo.yaml`), YAML.stringify({ todos: [
    { id: 'wk1_x', title: 'walk one', description: 'x', status: 'not-started' },
    { id: 'wk2_x', ref: 'q2/wk2_x' },
    { id: 'wk3_x', title: 'walk three failed', description: 'x', status: 'failed' },
    { id: 'wk4_x', title: 'walk four', description: 'x', status: 'not-started' },
    { id: 'rel', title: 'the release', description: 'x', status: 'group', group_kind: 'release', release: 'p@1.0.0', product: 'p', comprised_of: ['ph'] },
    { id: 'ph', title: 'the phase', description: 'x', status: 'group', group_kind: 'release_phase', release_phase: 'build', comprised_of: ['grp'] },
    { id: 'grp', title: 'the group', description: 'x', status: 'group', comprised_of: ['g1_x'] },
    { id: 'g1_x', title: 'group member', description: 'x', status: 'not-started' },
] }));
fs.writeFileSync(path.join(ODIR, `todos.${OTHER}.todo.yaml`), YAML.stringify({ todos: [
    { id: 'wk2_x', title: 'the record in q2', description: 'The record. DONE WHEN done.', status: 'not-started' },
] }));

import { installVscodeStub } from './_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager, type QueuedPrompt } from '../../managers/promptQueueManager.js';
import { AnthropicHandler } from '../../handlers/anthropic-handler.js';
import { AskUserRegistry } from '../../services/askUserRegistry.js';
import { findTodoById, updateTodoFromJson } from '../../managers/questTodoManager.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { todoWalkValue } from '../../utils/queueStep3Utils.js';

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

const turns: Json[] = [];
let script: (opts: Json, n: number) => string = () => 'done';
handler.sendMessage = async (opts: Json) => {
    turns.push(opts);
    return { text: script(opts, turns.length), turnsUsed: 1, toolCallCount: 0 };
};
const promptOf = (opts: Json): string => String(opts.userText ?? opts.prompt ?? opts.userMessage ?? opts.text ?? JSON.stringify(opts));
const walkedIn = (opts: Json): string | undefined => /walk (\w+_x)/.exec(promptOf(opts))?.[1];
const recordInQ2 = (): Json => (YAML.parse(fs.readFileSync(path.join(ODIR, `todos.${OTHER}.todo.yaml`), 'utf8')) as Json).todos.find((t: Json) => t.id === 'wk2_x');

function reset(): void {
    queue().autoSendEnabled = false;
    AskUserRegistry.instance.cancel('reset');
    for (const i of [...queue().items]) { queue().remove(i.id); }
    turns.length = 0;
}
async function run(repeatCount: string): Promise<QueuedPrompt> {
    const item = await queue().enqueue({ originalText: 'walk ${repeatTodoId}', repeatCount, transport: 'anthropic', anthropicProfileId: 'sdk', session: 's-walks', deferSend: true, initialStatus: 'pending' } as never);
    queue().autoSendEnabled = true;
    await wait(900);
    return item;
}

describe('walks over the release model', () => {
    test('TPW-1: a prefix walk through a pointer, held at a failed todo', async () => {
        reset();
        let claimedInQ2 = '';
        script = (opts) => {
            const id = walkedIn(opts);
            if (id === 'wk2_x') { claimedInQ2 = String(recordInQ2().status); }
            if (id) { updateTodoFromJson(QUEST, id, { status: 'completed' } as never); }
            return `did ${id}`;
        };
        const item = await run('wk*');
        assert.deepEqual(turns.map(walkedIn), ['wk1_x', 'wk2_x'], 'wk2_x (a pointer) is walked; the walk holds at wk3_x (failed), wk4_x is not sent');
        assert.match(promptOf(turns[1]), /the record in q2/, 'the prompt carries the record');
        assert.equal(claimedInQ2, 'in-progress', 'the claim reached the record in q2');
        assert.equal(recordInQ2().status, 'completed', 'the agent\'s write through the pointer reached the record');
        assert.deepEqual((YAML.parse(fs.readFileSync(path.join(QDIR, `todos.${QUEST}.todo.yaml`), 'utf8')) as Json).todos.find((t: Json) => t.id === 'wk2_x'), { id: 'wk2_x', ref: 'q2/wk2_x' }, 'the pointer stays id and ref');
        assert.equal((queue().getById(item.id) as QueuedPrompt).status, 'decision-needed', 'held at the failed todo');
        assert.equal(findTodoById(QUEST, 'wk4_x')?.status, 'not-started');
    });

    test('TPW-2: a GROUP walk in a release sets release and releaseTodoId', async () => {
        reset();
        const seen: string[] = [];
        script = (opts) => {
            const store = ChatVariablesStore.instance;
            const id = walkedIn(opts);
            // The members' turns (the group's own start stage, 04_cex1, claims no todo and sets none).
            if (id) { seen.push(`${store.withRun('default', () => store.getRaw('release'))} ${store.withRun('default', () => store.getRaw('releaseTodoId'))}`); }
            if (id) { updateTodoFromJson(QUEST, id, { status: 'completed' } as never); }
            return 'ok';
        };
        await run(todoWalkValue('group', QUEST, 'grp'));
        assert.deepEqual(seen, ['p@1.0.0 q1/rel']);
        const store = ChatVariablesStore.instance;
        assert.ok(!store.withRun('default', () => store.getRaw('release')), 'put back after the walk');
    });
});
