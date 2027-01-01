/**
 * A walk held at a todo that waits for a published version (verblock1), through the real manager under the vscode
 * stub; pub.dev is a fake version fetcher, the transport a stub that plays the agent.
 *
 *   QVB-1 a `<prefix>*` walk reaches a todo blocked by `blocked_until` whose version is short: held (`todo-blocked`),
 *         its hold text naming the version and the time of the check; the version is published and a round of the
 *         version check releases the todo (its condition removed); the held items' recheck (the todo watcher's)
 *         releases the item and the walk goes on by itself
 *   QVB-2 the walk's own release: a todo still marked `blocked` whose version is known and met (no round has run
 *         yet) is set back to not-started by the walk and runs
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_270101_verblock1_queue-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';
const QDIR = path.join(WS, '_ai', 'quests', QUEST);
fs.mkdirSync(QDIR, { recursive: true });
// A root of its own, so nothing resolves to the real workspace.
fs.mkdirSync(path.join(SANDBOX, '.tom'), { recursive: true });
fs.writeFileSync(path.join(SANDBOX, '.tom', 'tom_root.yaml'), 'root: true\n');
fs.writeFileSync(path.join(QDIR, `overview.${QUEST}.md`), '# Q1\n');
// The configuration is the root's.
fs.writeFileSync(path.join(SANDBOX, '.tom', 'tom_vscode_extension.json'), JSON.stringify({
    anthropic: {
        profiles: [{ id: 'sdk', name: 'SDK', systemPrompt: '', configurationId: 'c-sdk' }],
        configurations: [{ id: 'c-sdk', name: 'Agent SDK', model: 'claude-test', transport: 'agentSdk' }],
    },
}, null, 2));
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;


import { installVscodeStub } from './_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager, type QueuedPrompt } from '../../managers/promptQueueManager.js';
import { AnthropicHandler } from '../../handlers/anthropic-handler.js';
import { AskUserRegistry } from '../../services/askUserRegistry.js';
import { findTodoById, todoFileFormOf, updateTodo } from '../../managers/questTodoManager.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { settleQueue } from './_queueWait.js';
import { fetchVersions, runVersionCheck, setVersionFetcherForTest } from '../../utils/todoBlockingCascade.js';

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
const handler = AnthropicHandler.instance as Json;
const originalSend = handler.sendMessage;
after(() => { handler.sendMessage = originalSend; });

/** Each turn: its options; `script(opts, n)` plays the agent and says the answer. */
const turns: Json[] = [];
let script: (opts: Json, n: number) => string = () => 'done';
handler.sendMessage = async (opts: Json) => {
    turns.push(opts);
    return { text: script(opts, turns.length), turnsUsed: 1, toolCallCount: 0 };
};
const todoOf = (id: string): Json => todoFileFormOf(findTodoById(QUEST, id));
const setStatus = (id: string, status: string): void => { updateTodo(QUEST, id, { status }); };
const todoIdIn = (text: string): string | undefined => /(\w+\d_x)/.exec(text)?.[1];
/** Write a todo file of the quest: `[id, status, blocked_until?]` per todo. */
function writeTodoFile(name: string, todos: Array<[string, string, string[]?]>): void {
    const text = todos.map(([id, status, until]) => [
        `  - id: ${id}`, `    title: todo ${id}`, `    description: do ${id}`, `    status: ${status}`, '    priority: medium', '    created: 2027-01-01',
        ...(until?.length ? ['    blocked_until:', ...until.map((c) => `      - "${c}"`)] : []),
    ].join('\n'));
    fs.writeFileSync(path.join(QDIR, `todos.${name}.${QUEST}.todo.yaml`), `todos:\n${text.join('\n')}\n`);
}

function reset(): void {
    queue().autoSendEnabled = false;
    AskUserRegistry.instance.cancel('reset');
    for (const i of [...queue().items]) { queue().remove(i.id); }
    turns.length = 0;
}
async function runWalk(prefix: string, opts: Record<string, unknown> = {}): Promise<QueuedPrompt> {
    const item = await queue().enqueue({ originalText: 'work on ${repeatTodoId}', repeatCount: `${prefix}*`, transport: 'anthropic', anthropicProfileId: 'sdk', session: `s-${prefix}`, deferSend: true, initialStatus: 'pending', ...opts } as never);
    queue().autoSendEnabled = true;
    await settleQueue();
    return item;
}
const live = (item: QueuedPrompt): QueuedPrompt => queue().getById(item.id) as QueuedPrompt;


describe('a walk held at a version-blocked todo', () => {
    test('setup', () => {
        queue().autoSendEnabled = false;
        queue().setDefaultTransport('anthropic', 'sdk');
    });
    script = (opts) => {
        const id = todoIdIn(String(opts.userText));
        if (id) { setStatus(id, 'completed'); }
        return `done ${id}`;
    };
    let published = '1.120.0';
    after(() => setVersionFetcherForTest(undefined));

    test('QVB-1: held, then released by a round of the version check', async () => {
        reset();
        setVersionFetcherForTest(async () => published);
        await fetchVersions(['tom_x']);
        writeTodoFile('va', [['va1_x', 'not-started'], ['va2_x', 'blocked', ['tom_x >= 1.121.0']], ['va3_x', 'not-started']]);
        const item = await runWalk('va');
        assert.deepEqual(turns.map((t) => todoIdIn(String(t.userText))), ['va1_x'], 'the todo before it ran');
        assert.equal(live(item).status, 'todo-blocked');
        assert.match(String(live(item).blockedOn), /^todo va2_x is blocked until tom_x ≥ 1\.121\.0 — now 1\.120\.0 ✗ \(checked \d\d:\d\d\)$/);
        assert.equal(live(item).holdPausedRun, true);
        published = '1.122.0';
        const round = await runVersionCheck(path.join(WS, '_ai', 'quests'), [QUEST], { fresh: true });
        assert.deepEqual(round.released.map((r) => r.id), ['va2_x']);
        assert.equal(todoOf('va2_x').status, 'not-started');
        assert.equal(todoOf('va2_x').blocked_until, undefined, 'the met condition left the list');
        queue().recheckHeldItems();
        await settleQueue();
        assert.deepEqual(turns.map((t) => todoIdIn(String(t.userText))), ['va1_x', 'va2_x', 'va3_x'], 'the walk went on by itself');
        assert.equal(live(item).status, 'sent');
    });

    test('QVB-2: the walk releases a met version-blocked todo itself', async () => {
        reset();
        published = '2.0.0';
        setVersionFetcherForTest(async () => published);
        await fetchVersions(['tom_y']);
        writeTodoFile('vb', [['vb1_x', 'blocked', ['tom_y >= 1.5.0']], ['vb2_x', 'not-started']]);
        const item = await runWalk('vb');
        assert.deepEqual(turns.map((t) => todoIdIn(String(t.userText))), ['vb1_x', 'vb2_x'], 'released before the pick, both ran');
        assert.equal(live(item).status, 'sent');
    });
});
