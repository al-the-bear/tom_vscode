/**
 * The run entry's `activity` and `failed` (utils/runActivity.ts) filled by the real queue manager under the vscode
 * stub, the Anthropic send stubbed (the remote control's run detail and run list).
 *
 *   RAF-1 while a run sends: the item's title, since when and the last activity line of its turn — a live-trail event
 *         of its session (written through a LiveTrailWriter of that session, source queue) reaches the item; an event
 *         of another session or of a chat send does not; the run's entry carries it
 *   RAF-2 after the item fails: the run's `failed` names the item, its title and its error; `activity` is gone
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261225_01_rmc4_activity-')));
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
import { AnthropicHandler } from '../../handlers/anthropic-handler.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { LiveTrailWriter } from '../../services/live-trail.js';
import { runActivityEntries, type RunActivityItem } from '../../utils/runActivity.js';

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
const handler = AnthropicHandler.instance as Json;
const originalSend = handler.sendMessage;
/** The running send: finish it with an answer or an error. */
let release: { answer(): void; fail(message: string): void } | undefined;
handler.sendMessage = () => new Promise((resolve, reject) => {
    release = {
        answer: () => resolve({ text: 'done', turnsUsed: 1, toolCallCount: 0 }),
        fail: (message: string) => reject(new Error(message)),
    };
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
async function until(what: string, ok: () => boolean, ms = 5000): Promise<void> {
    const end = Date.now() + ms;
    while (!ok()) {
        if (Date.now() > end) { throw new Error(`timed out waiting for ${what}`); }
        // The poll interval of this file's wait-until loop (the condition is checked above).
        await new Promise((r) => setTimeout(r, 10));
    }
}
const entry = () => runActivityEntries([{ run: 'default' }], queue().items as unknown as readonly RunActivityItem[], [], [])[0];

describe('the run entry filled by the queue', () => {
    test('RAF-1 and RAF-2: activity while sending, failed after it fails', async () => {
        queue().autoSendEnabled = false;
        const item = await queue().enqueue({ originalText: 'Build the parser\nin small steps', transport: 'anthropic', deferSend: true });
        await queue().setStatus(item.id, 'pending');
        queue().autoSendEnabled = true;
        void queue().sendNext();
        await until('the item sending', () => queue().getById(item.id)?.status === 'sending' && !!release);
        const session = queue().runningSessionOf(item.id);
        assert.ok(session, 'the item runs in a session');

        // A turn of its session: the tool call reaches the item.
        const own = new LiveTrailWriter(QUEST, 'live-trail.md', session);
        own.beginPrompt({ transport: 'agentSdk', config: 'c', userText: 'x', source: 'queue' });
        own.beginToolCall('tomAi_readFile', { filePath: 'a.ts' }, 't1');
        assert.equal(queue().getById(item.id)?.lastActivity?.line, 'tool tomAi_readFile');
        // Another session's queued turn, and a chat send in this session: not this item's.
        new LiveTrailWriter(QUEST, 'live-trail.md', 'elsewhere').beginPrompt({ transport: 'agentSdk', config: 'c', userText: 'y', source: 'queue' });
        const chat = new LiveTrailWriter(QUEST, 'live-trail.md', session);
        chat.beginPrompt({ transport: 'agentSdk', config: 'c', userText: 'z', source: 'chat' });
        chat.beginToolCall('tomAi_writeFile', {}, 't2');
        assert.equal(queue().getById(item.id)?.lastActivity?.line, 'tool tomAi_readFile', 'unchanged by another session or a chat send');

        const running = entry();
        assert.equal(running.activity?.item, item.id);
        assert.equal(running.activity?.title, 'Build the parser in small steps');
        assert.equal(running.activity?.since, queue().getById(item.id)?.sentAt);
        assert.equal(running.activity?.line, 'tool tomAi_readFile');
        assert.equal(running.failed, undefined);

        // The send fails (a refused request is not retried).
        release!.fail('400 invalid_request_error: the transport broke');
        await until('the item failed', () => queue().getById(item.id)?.status === 'error');
        const failed = entry();
        assert.equal(failed.activity, undefined, 'nothing sends any more');
        assert.equal(failed.failed?.item, item.id);
        assert.equal(failed.failed?.title, 'Build the parser in small steps');
        assert.match(failed.failed?.reason ?? '', /the transport broke/);
    });
});
