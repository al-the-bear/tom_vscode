/**
 * Messages as queue items through the real queue manager (collab_execution 07_cex2), under the vscode stub. Only
 * the transport is a stub: a turn that is sent stays running until the test answers it.
 *
 *   AMQ-1 message items at the front of their lane, behind the messages already there (arrival order); their text
 *         names the sender and how to answer; the entry keeps `agent-message`
 *   AMQ-2 a long item with two messages during one prompt (DP-401): at its iteration boundary it steps aside, both
 *         messages run oldest first, each with its chat variables, then it goes on with its next iteration
 *   AMQ-3 events of one release for one run wait as one item; another release is an item of its own
 *   AMQ-4 a paused run gets its message on resume, before its other items
 *   AMQ-5 the closed-window inbox: an inbox file carries the message, and its window queues it as a message item
 *   AMQ-6 the coordinator's role (09_cex1): a release lane's message and event items run as `release_master`, the
 *         `quest-master` run's as `quest_master`; a role of the item's own is kept; another run's get none
 */

/* eslint-disable @typescript-eslint/naming-convention -- the entry file's YAML keys and the chat variables' names */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'queue-agent-messages-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';
const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
/* eslint-disable @typescript-eslint/naming-convention -- config keys */
const CONFIG = JSON.stringify({
    anthropic: {
        apiKeyEnvVar: 'TOM_TEST_ANTHROPIC_KEY',
        profiles: [{ id: 'sdk', name: 'SDK', systemPrompt: '', configurationId: 'c-sdk' }],
        configurations: [{ id: 'c-sdk', name: 'Agent SDK', model: 'claude-test', transport: 'agentSdk' }],
    },
}, null, 2);
for (const [rel, text] of [[`_ai/quests/${QUEST}/overview.${QUEST}.md`, '# Q1\n'], ['.tom/tom_vscode_extension.json', CONFIG]]) {
    const abs = path.join(WS, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
}
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;
process.env.TOM_TEST_ANTHROPIC_KEY = 'test-key';

import { installVscodeStub } from './_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager, type QueuedPrompt } from '../../managers/promptQueueManager.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { parseInboxItem, planInboxConversion, serializeInboxItem } from '../../utils/questInbox.js';
import type { AgentMessageMeta } from '../../utils/agentMessages.js';
import { AnthropicHandler } from '../../handlers/anthropic-handler.js';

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
        globalStorageUri: { fsPath: storage, scheme: 'file' }, storageUri: { fsPath: storage, scheme: 'file' },
        logUri: { fsPath: storage, scheme: 'file' }, globalStoragePath: storage, storagePath: storage, logPath: storage,
        globalState: memento(), workspaceState: memento(), asAbsolutePath: (rel: string) => path.join(EXT_ROOT, rel),
    } as never;
    setExtensionPath(EXT_ROOT);
    TomAiConfiguration.init(context);
    ChatVariablesStore.init(context);
    TimerEngine.init(context);
    PromptQueueManager.init(context);
})();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const handler = AnthropicHandler.instance as Json;
const originalSend = handler.sendMessage;
/** The turns sent (their text) and the ones running; a turn ends when the test answers it. */
const sent: string[] = [];
const running: Array<() => void> = [];
handler.sendMessage = (opts: Json) => new Promise((resolve) => {
    const text = String(opts.userText);
    sent.push(text);
    running.push(() => resolve({ text: `done: ${text.slice(0, 30)}`, turnsUsed: 1, toolCallCount: 0 }));
});
after(() => {
    handler.sendMessage = originalSend;
    for (const stop of [() => PromptQueueManager.instance.dispose(), () => TimerEngine.instance.dispose()]) {
        try { stop(); } catch { /* not started */ }
    }
    for (const s of subscriptions.splice(0)) { try { s.dispose(); } catch { /* already gone */ } }
    vscodeStub.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

const queue = (): PromptQueueManager => PromptQueueManager.instance;
const ids = (): string[] => queue().items.map((i) => i.id);
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
/** The oldest running turn answers. */
async function answer(): Promise<void> {
    const next = running.shift();
    assert.ok(next, 'a turn is running');
    next();
    await wait(250);
}
// The dispatcher is private: the test drives one iteration boundary itself.
const boundary = (item: QueuedPrompt): Promise<string> =>
    (queue() as unknown as { dispatchNextStageForSendingItem(i: QueuedPrompt): Promise<string> }).dispatchNextStageForSendingItem(item);

function clear(): void {
    for (const i of [...queue().items]) { queue().remove(i.id); }
    sent.length = 0;
    running.length = 0;
}

/** A walk-like loop of three iterations with its first iteration sent, and a pending item under it. */
async function loopWithOneIterationDone(): Promise<{ loop: QueuedPrompt; a: QueuedPrompt }> {
    clear();
    const loop = await queue().enqueue({ originalText: 'iteration', repeatCount: 3, transport: 'anthropic', deferSend: true });
    const a = await queue().enqueue({ originalText: 'later work', transport: 'anthropic', deferSend: true });
    loop.status = 'sending';
    loop.repeatIndex = 1;
    loop.startedAt = new Date().toISOString();
    loop.lastDispatched = { kind: 'main', expandedText: 'iteration', transport: 'anthropic', dispatchedAt: new Date().toISOString() } as QueuedPrompt['lastDispatched'];
    return { loop, a };
}
const ask = (id: string): AgentMessageMeta => ({ kind: 'ask', from: 'q1/docs', exchangeId: id, group: 'default', data: { about: id } });
const message = (id: string, text: string): Promise<QueuedPrompt> =>
    queue().enqueue({ originalText: text, agentMessage: ask(id), transport: 'anthropic', deferSend: true, initialStatus: 'pending' });
const variable = (key: string): string | undefined => ChatVariablesStore.instance.customOf('default', key);

describe('messages as queue items', () => {
    test('setup', () => {
        queue().autoSendEnabled = false;
        queue().setDefaultTransport('anthropic', 'sdk');
    });

    test('AMQ-1: front of the lane, arrival order', async () => {
        const { loop, a } = await loopWithOneIterationDone();
        const m1 = await message('x-1', 'Which version?');
        const m2 = await message('x-2', 'And the date?');
        assert.deepEqual(ids(), [loop.id, m1.id, m2.id, a.id], 'behind the running item, before the rest, in arrival order');
        assert.equal(m1.message, true);
        assert.match(m1.originalText, /^\*\*Message\*\* from q1\/docs — asks \(group default\), exchange x-1\n\nWhich version\?/);
        assert.equal(m1.agentMessage?.body, 'Which version?');
        const writer = (PromptQueueManager.prototype as unknown as { _queuedPromptToDoc(this: unknown, i: QueuedPrompt, q?: string, o?: number): Record<string, unknown> })._queuedPromptToDoc;
        const doc = writer.call(queue(), m1, QUEST, 1) as Json;
        const find = (v: Json): Json => {
            if (!v || typeof v !== 'object') { return undefined; }
            if ('agent-message' in v) { return v['agent-message']; }
            for (const x of Object.values(v)) { const r = find(x); if (r !== undefined) { return r; } }
            return undefined;
        };
        assert.deepEqual(JSON.parse(JSON.stringify(find(doc) ?? null)), { kind: 'ask', from: 'q1/docs', 'exchange-id': 'x-1', group: 'default', data: { about: 'x-1' }, body: 'Which version?' });
    });

    test('AMQ-2: a long item with two messages during one prompt', async () => {
        const { loop, a } = await loopWithOneIterationDone();
        const m1 = await message('x-3', 'first message');
        const m2 = await message('x-4', 'second message');
        queue().autoSendEnabled = true;
        try {
            assert.equal(await boundary(loop), 'paused', 'the long item steps aside after its prompt');
            assert.deepEqual(ids(), [m1.id, m2.id, loop.id, a.id], 'both messages in front of it, oldest first');
            await wait(250);
            assert.equal(queue().getById(m1.id)?.status, 'sending', 'the first message goes');
            assert.equal(variable('message-exchange-id'), 'x-3', 'with its chat variables');
            assert.equal(variable('message-kind'), 'ask');
            assert.equal(variable('message-from'), 'q1/docs');
            assert.equal(variable('message-data'), '{"about":"x-3"}');
            assert.equal(queue().getById(m1.id)?.workTypeApplied, undefined, 'a plain prompt: no work type looked up between the long item\'s prompts');
            await answer();
            assert.equal(queue().getById(m2.id)?.status, 'sending', 'then the second');
            assert.equal(variable('message-exchange-id'), 'x-4');
            await answer();
            const resumed = queue().getById(loop.id)!;
            assert.equal(resumed.status, 'sending', 'the long item goes on');
            assert.equal(resumed.repeatIndex, 2, 'with its next iteration');
            assert.equal(queue().getById(a.id)?.status, 'pending');
            assert.ok(sent.indexOf(sent.find((t) => t.includes('first message'))!) < sent.indexOf(sent.find((t) => t.includes('second message'))!));
        } finally {
            queue().autoSendEnabled = false;
        }
    });

    test('AMQ-3: events of one release combined', async () => {
        clear();
        const ev = (text: string, release: string, data: unknown): Promise<QueuedPrompt> =>
            queue().enqueue({ originalText: text, agentMessage: { kind: 'event', from: 'extension', release, data }, transport: 'anthropic', deferSend: true, initialStatus: 'pending' });
        const e1 = await ev('phase 1 done', 'app@1.2.0', { phase: 1 });
        const e2 = await ev('pointer x done', 'app@1.2.0', { pointer: 'x' });
        const e3 = await ev('phase 1 done', 'lib@2.0.0', { phase: 1 });
        assert.equal(e2.id, e1.id, 'the second event joins the waiting item of its release');
        assert.notEqual(e3.id, e1.id, 'another release: its own item');
        assert.equal(queue().items.length, 2);
        const joined = queue().getById(e1.id)!;
        assert.equal(joined.agentMessage?.events, 2);
        assert.deepEqual(joined.agentMessage?.data, [{ phase: 1 }, { pointer: 'x' }]);
        assert.match(joined.originalText, /^\*\*Event of app@1\.2\.0\*\* \(from the extension, 2 events\)\n\nphase 1 done\n\n---\n\npointer x done/);
    });

    test('AMQ-4: a paused run gets it on resume', async () => {
        clear();
        const a = await queue().enqueue({ originalText: 'waiting work', transport: 'anthropic', deferSend: true });
        const m = await message('x-5', 'while paused');
        assert.deepEqual(ids(), [m.id, a.id], 'at the front while the run is paused');
        queue().autoSendEnabled = true;
        try {
            await queue().sendNext();
            await wait(100);
            assert.equal(queue().getById(m.id)?.status, 'sending', 'resumed: the message goes first');
            assert.equal(queue().getById(a.id)?.status, 'pending');
        } finally {
            queue().autoSendEnabled = false;
        }
    });

    test('AMQ-6: message items run as their run\'s coordinator', async () => {
        clear();
        const to = (run: string, role?: string): Promise<QueuedPrompt> =>
            queue().enqueue({ originalText: `to ${run}`, agentMessage: { kind: 'event', from: 'extension', release: `${run}@1.0.0`, data: {} }, run, runIsExplicit: true, ...(role ? { role } : {}), transport: 'anthropic', deferSend: true, initialStatus: 'pending' });
        const release = await to('rel-app-1_2_0');
        const master = await to('quest-master');
        const other = await to('docs');
        const own = await to('rel-app-1_3_0', 'quest_keeper');
        assert.deepEqual([release.role, master.role, other.role, own.role], ['release_master', 'quest_master', undefined, 'quest_keeper']);
        const view = queue().roleViewOf(release, () => undefined);
        assert.deepEqual([view.role, view.from], ['release_master', 'item'], 'its own role, before any process step\'s');
        const work = await queue().enqueue({ originalText: 'work', run: 'rel-app-1_2_0', runIsExplicit: true, transport: 'anthropic', deferSend: true });
        assert.equal(work.role, undefined, 'a work item of the lane keeps the lane\'s own roles');
    });

    test('AMQ-5: the closed-window inbox', () => {
        const meta: AgentMessageMeta = { kind: 'tell', from: 'q2/qm', exchangeId: 'x-6', group: 'app@1.2.0' };
        const parsed = parseInboxItem(serializeInboxItem({ text: 'the lease is gone', run: 'r1', agentMessage: meta, from: { quest: 'q2', windowId: 'w', host: 'h', sentAt: 't' } }));
        assert.ok(parsed.ok);
        assert.deepEqual(parsed.ok && parsed.item.agentMessage, meta);
        const plan = planInboxConversion(parsed.ok ? parsed.item : (undefined as never), { profileExists: () => true, readSession: () => undefined, now: new Date(), token: 't', runExists: () => true } as never);
        assert.deepEqual([plan.enqueue.message, plan.enqueue.agentMessage], [true, meta], 'queued there as a message item, at the front of its lane');
    });
});
