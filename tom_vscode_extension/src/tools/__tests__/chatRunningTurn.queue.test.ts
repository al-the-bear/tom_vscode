/**
 * A running chat send's turn is controlled by its chat entry's id as a sending item's is (rmcfollow7), through the
 * real queue manager, trackChatSend (handlers/chatQueueTracking.ts), the real SoftInterruptRegistry and
 * WaitForRegistry under the vscode stub. The chat send's run is scripted: its tool results pass the registry's hold
 * point from inside the send (it runs as its chat entry, `runAsQueueItem`), as the real transports' hold points do.
 *
 *   CRT-1 the soft interrupt reaches the chat send by its entry id: the next tool result is held (the run's
 *         auto-send untouched); Cancel interruption lets the turn go on; the send ends `chat-sent` with its answer
 *   CRT-2 no hold point within the wait: the chat send is stopped (cancelled, `chat-sent` with
 *         CHAT_INTERRUPTED_ERROR); a second press waits without a limit, a third stops it; the tab's button (no id)
 *         takes the run's running chat send
 *   CRT-3 a wait in tomAi_waitFor: shown (waitForOf), counts as held, takes a message (messageWaitingItem) and is
 *         interrupted (interruptWaitFor) — the chat entry stays a chat entry, no step back
 *   CRT-4 the background wait of a send made through AnthropicHandler.sendMessage: the chat entry's hooks are added
 *         (withChatTurnHooks, called by sendMessageOwned; a send with hooks of its own or a queue send keeps its own), the wait is shown on the entry and prolonged — Keep waiting, Wait without limit — and
 *         takes a message, each reaching the send's own control; it is cleared when the send ends
 *   CRT-5 a message into the running prompt: the Agent SDK query running in the chat send's session takes it
 *         (runningSessionOf, canMessageRunningItem, messageRunningItem)
 *   CRT-6 the host's views: hasRunningTurn and the wait views on a running chat entry, none once it ended; an ended
 *         chat entry takes no interrupt and no message
 */

/* eslint-disable @typescript-eslint/naming-convention -- config keys */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261230_rmcfollow7_chatturn-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';
const QDIR = path.join(WS, '_ai', 'quests', QUEST);
fs.mkdirSync(QDIR, { recursive: true });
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

import { installVscodeStub } from './_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager } from '../../managers/promptQueueManager.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { AnthropicHandler, withChatTurnHooks } from '../../handlers/anthropic-handler.js';
import { CHAT_INTERRUPTED_ERROR, trackChatSend } from '../../handlers/chatQueueTracking.js';
import { SoftInterruptRegistry, type HoldRelease } from '../../services/softInterrupt.js';
import { WaitForRegistry } from '../../services/waitForRegistry.js';
import { registerLiveQuery } from '../../services/agentSdkLiveInputs.js';
import { currentQueueItemId } from '../../services/userWaits.js';
import { backgroundWaitViewOf, hasRunningTurn, softInterruptViewOf, waitForViewOf } from '../../handlers/queueEditor-handler.js';
import type { BackgroundWaitControl, BackgroundWaitState } from '../../utils/backgroundWait.js';
import { settleQueue, wait, waitForQueue } from './_queueWait.js';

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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const soft = SoftInterruptRegistry.instance;
const handler = AnthropicHandler.instance as Json;
const originalOwned = handler.sendMessageOwned;
after(() => {
    handler.sendMessageOwned = originalOwned;
    for (const stop of [() => PromptQueueManager.instance.dispose(), () => TimerEngine.instance.dispose()]) {
        try { stop(); } catch { /* not started */ }
    }
    for (const s of subscriptions.splice(0)) { try { s.dispose(); } catch { /* already gone */ } }
    vscodeStub.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

const queue = (): PromptQueueManager => PromptQueueManager.instance;
const entry = (id: string): Json => queue().getById(id) as Json;

/** A scripted chat send: its entry id once made, its tool calls, how it ends, and how it ended. */
interface ChatTurn {
    id: string;
    cancelled: boolean;
    tool(name: string, result: string): Promise<HoldRelease>;
    waitFor(reason: string): Promise<Json>;
    end(text: string): void;
    result: Promise<{ text: string } | { error: string }>;
}

async function startChat(session = 'chat'): Promise<ChatTurn> {
    soft.timeoutMs = 15_000;
    let end!: (text: string) => void;
    let itemId = '';
    const turn = { cancelled: false } as ChatTurn;
    const ran = new Promise<{ text: string }>((resolve) => { end = (text) => resolve({ text }); });
    turn.end = end;
    turn.result = trackChatSend({ text: 'hello', session, source: 'panel' }, async () => {
        itemId = currentQueueItemId() ?? '';
        return ran;
    }, { cancel: () => { turn.cancelled = true; }, onChatItem: (id) => { turn.id = id; } })
        .then((r) => ({ text: r.text }), (e: Error) => ({ error: e.message }));
    await waitForQueue(() => !!itemId, { what: 'the chat send to run' });
    assert.equal(itemId, turn.id, 'the send runs as its chat entry');
    turn.tool = (name, result) => soft.holdAt(turn.id, name, result);
    turn.waitFor = (reason) => WaitForRegistry.instance.wait({ reason, until: new Date(Date.now() + 600_000).toISOString(), since: new Date().toISOString() } as never, turn.id);
    return turn;
}

describe('a running chat entry — its turn by its entry id', () => {
    test('CRT-1: the soft interrupt holds the next tool result; Cancel interruption lets it go on', async () => {
        queue().autoSendEnabled = false;
        const chat = await startChat();
        assert.equal(entry(chat.id).status, 'chat');
        assert.equal(queue().hasRunningTurn(chat.id), true);
        assert.equal(queue().interruptActiveItemForContinuation(chat.id), true);
        assert.equal(soft.stateOf(chat.id)?.heldAt, undefined, 'requested, not held yet');
        let released: HoldRelease | undefined;
        void chat.tool('Bash', 'built').then((r) => { released = r; });
        // A fixed wait on purpose: the check after it is that something does NOT happen in this time.
        await wait(50);
        assert.equal(released, undefined, 'the tool result is held');
        assert.equal(soft.stateOf(chat.id)?.tool, 'Bash');
        assert.equal(typeof soft.stateOf(chat.id)?.heldAt, 'number');
        assert.equal(queue().autoSendEnabled, false, 'no run paused or resumed for a chat send');
        assert.equal(queue().cancelSoftInterrupt(chat.id), true);
        await waitForQueue(() => released !== undefined, { what: 'the hold released' });
        assert.deepEqual(released, {});
        chat.end('done');
        assert.deepEqual(await chat.result, { text: 'done' });
        assert.equal(entry(chat.id).status, 'chat-sent');
        assert.equal(soft.stateOf(chat.id), undefined);
    });

    test('CRT-2: no hold point — the send is stopped; the second press waits without a limit, the third stops it', async () => {
        const timed = await startChat();
        soft.timeoutMs = 120;
        queue().interruptActiveItemForContinuation(timed.id);
        assert.deepEqual(await timed.result, { error: CHAT_INTERRUPTED_ERROR });
        assert.equal(timed.cancelled, true, 'the send was cancelled');
        assert.equal(entry(timed.id).status, 'chat-sent');
        assert.equal(entry(timed.id).error, CHAT_INTERRUPTED_ERROR);

        const pressed = await startChat();
        soft.timeoutMs = 120;
        // The tab's button: no id, the run's running chat send.
        assert.equal(queue().interruptActiveItemForContinuation(undefined, 'default'), true);
        assert.equal(queue().interruptActiveItemForContinuation(pressed.id), true, 'second press');
        assert.equal(soft.stateOf(pressed.id)?.unlimited, true, 'waits without a limit');
        await settleQueue({ quietMs: 250 });
        assert.equal(entry(pressed.id).status, 'chat', 'no stop by the timer');
        assert.equal(queue().interruptActiveItemForContinuation(pressed.id), true, 'third press');
        assert.deepEqual(await pressed.result, { error: CHAT_INTERRUPTED_ERROR });
        assert.equal(queue().interruptActiveItemForContinuation(pressed.id), false, 'an ended chat entry takes no interrupt');
    });

    test('CRT-3: a wait in tomAi_waitFor — shown, held, a message, interrupted', async () => {
        const chat = await startChat();
        const outcomes: Json[] = [];
        void chat.waitFor('pub.dev limit').then((o) => outcomes.push(o));
        await waitForQueue(() => queue().waitForOf(chat.id) !== undefined, { what: 'the wait shown on the chat entry' });
        assert.equal(queue().waitForOf(chat.id)?.reason, 'pub.dev limit');
        assert.equal(waitForViewOf(entry(chat.id))?.reason, 'pub.dev limit', 'the host\'s view');
        queue().interruptActiveItemForContinuation(chat.id);
        assert.equal(soft.stateOf(chat.id)?.tool, 'tomAi_waitFor', 'a waiting turn counts as held');
        assert.equal(queue().cancelSoftInterrupt(chat.id), true);
        assert.equal(queue().canMessageWaitingItem(chat.id), true);
        assert.deepEqual(queue().messageWaitingItem(chat.id, 'go on'), { ok: true, into: 'waitFor' });
        await waitForQueue(() => outcomes.length === 1, { what: 'the wait answered with the message' });
        assert.equal(outcomes[0], 'message', 'the wait returned with the message');
        assert.equal(queue().waitMessagesOf(chat.id).at(-1)?.text, 'go on');
        void chat.waitFor('again').then((o) => outcomes.push(o));
        await waitForQueue(() => queue().waitForOf(chat.id)?.reason === 'again', { what: 'the second wait' });
        assert.equal(queue().interruptWaitFor(chat.id), true);
        await waitForQueue(() => outcomes.length === 2, { what: 'the wait interrupted' });
        assert.equal(outcomes[1], 'interrupted');
        assert.equal(entry(chat.id).status, 'chat', 'a chat entry stays: no step back');
        chat.end('done');
        await chat.result;
    });

    test('CRT-4: the background wait of a send through AnthropicHandler.sendMessage — shown, prolonged, a message', async () => {
        const calls: string[] = [];
        let finish!: () => void;
        const source = fs.readFileSync(path.join(EXT_ROOT, 'src', 'handlers', 'anthropic-handler.ts'), 'utf8');
        assert.match(source.slice(source.indexOf('private async sendMessageOwned(')), /^[\s\S]{0,1500}options = withChatTurnHooks\(options\);/, 'sendMessageOwned adds the hooks');
        handler.sendMessageOwned = async (sent: Json) => {
            const own = () => undefined;
            assert.equal(withChatTurnHooks({ ...sent, onBackgroundWait: own }).onBackgroundWait, own, 'a send\'s own hooks are kept');
            assert.equal(withChatTurnHooks({ ...sent, source: 'queue' }).onBackgroundWait, undefined, 'a queue send brings its own');
            const opts: Json = withChatTurnHooks(sent);
            const state: BackgroundWaitState = { since: new Date().toISOString(), limitMinutes: 360, items: [{ id: 'b1', kind: 'task', description: 'npm test' }] } as never;
            const control: BackgroundWaitControl = {
                waitWithoutLimit: () => calls.push('waitWithoutLimit'),
                keepWaiting: () => calls.push('keepWaiting'),
                stop: () => calls.push('stop'),
                message: (text) => { calls.push(`message:${text}`); return { answer: Promise.resolve('ok') }; },
            };
            opts.onBackgroundWaitControl(control);
            opts.onBackgroundWait(state);
            await new Promise<void>((resolve) => { finish = resolve; });
            opts.onBackgroundWait(undefined);
            opts.onBackgroundWaitControl(undefined);
            return { text: 'answered', turnsUsed: 1, toolCallCount: 0 };
        };
        let id = '';
        const result = trackChatSend({ text: 'hi', session: 'chat', source: 'panel' },
            () => AnthropicHandler.instance.sendMessage({ userText: 'hi', profile: { id: 'sdk', name: 'SDK' } as never, configuration: {} as never, tools: [], sessionKey: 'chat' } as never),
            { onChatItem: (i) => { id = i; } });
        await waitForQueue(() => !!id && queue().backgroundWaitOf(id) !== undefined, { what: 'the background wait shown on the chat entry' });
        assert.equal(backgroundWaitViewOf(entry(id))?.limit, '6 h', 'the host\'s view');
        assert.equal(queue().keepWaitingForBackground(id), true);
        assert.equal(queue().waitWithoutLimit(id), true);
        assert.equal(queue().canMessageWaitingItem(id), true);
        assert.deepEqual(queue().messageWaitingItem(id, 'how far?'), { ok: true, into: 'background' });
        assert.deepEqual(calls, ['keepWaiting', 'waitWithoutLimit', 'message:how far?']);
        finish();
        assert.equal((await result).text, 'answered');
        assert.equal(entry(id).status, 'chat-sent');
        assert.equal(queue().backgroundWaitOf(id), undefined, 'cleared when the send ended');
        assert.equal(queue().keepWaitingForBackground(id), false);
        handler.sendMessageOwned = originalOwned;
    });

    test('CRT-5: a message into the running prompt of the chat send\'s session', async () => {
        const pushed: string[] = [];
        const unregister = registerLiveQuery('chatx', { closed: false, push: (text) => { pushed.push(text); return { uuid: 'u1', answer: Promise.resolve('noted') }; } });
        try {
            const chat = await startChat('chatx');
            assert.equal(queue().runningSessionOf(chat.id), 'chatx');
            assert.equal(queue().canMessageRunningItem(chat.id), true);
            const r = queue().messageRunningItem(chat.id, 'also check the docs');
            assert.ok(r.ok, JSON.stringify(r));
            assert.equal(await r.answer, 'noted');
            assert.deepEqual(pushed, ['also check the docs']);
            chat.end('done');
            await chat.result;
            assert.equal(queue().messageRunningItem(chat.id, 'late').ok, false, 'an ended chat entry takes no message');
            assert.equal(queue().canMessageRunningItem(chat.id), false);
        } finally { unregister(); }
    });

    test('CRT-6: the host\'s views', async () => {
        const chat = await startChat();
        queue().interruptActiveItemForContinuation(chat.id);
        assert.equal(hasRunningTurn(entry(chat.id)), true);
        assert.equal(softInterruptViewOf(entry(chat.id))?.phase, 'requested');
        assert.equal(queue().cancelSoftInterrupt(chat.id), true);
        chat.end('done');
        await chat.result;
        assert.equal(hasRunningTurn(entry(chat.id)), false);
        assert.equal(softInterruptViewOf(entry(chat.id)), undefined);
        assert.equal(hasRunningTurn({ id: 'x', status: 'chat' } as never), false, 'a chat entry not running here');
    });
});
