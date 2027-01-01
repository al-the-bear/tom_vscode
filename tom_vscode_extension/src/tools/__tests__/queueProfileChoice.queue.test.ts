/**
 * Which profile a queue item runs with and in which session (profkind1), through the real manager under the vscode
 * stub; the configuration has a quest default (`anthropic.defaultProfileId`) and a workspace default (`isDefault`).
 *
 *   PC-1 the precedence with its source: a run without its own default uses the quest default; a run's own default
 *        wins over it; an item's own profile over the run's; a session's pinned profile over the run's; a profile
 *        an older build wrote into a session by itself (not pinned) counts for nothing
 *   PC-2 nothing is refused for a kind change in the queue path: an item with a direct-API profile in a session that
 *        holds an Agent SDK conversation is queued and keeps its session
 *   PC-3 the runs reset to the quest default (the switch's reset): their own default profiles cleared, the runs then
 *        follow the quest default
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_270101_profkind1_queue-')));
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
        defaultProfileId: 'quest-p',
        profiles: [
            { id: 'sdk', name: 'SDK', systemPrompt: '', configurationId: 'c-sdk', isDefault: true },
            { id: 'quest-p', name: 'Quest default', systemPrompt: '', configurationId: 'c-sdk' },
            { id: 'direct-p', name: 'Direct', systemPrompt: '', configurationId: 'c-direct' },
        ],
        configurations: [
            { id: 'c-sdk', name: 'Agent SDK', model: 'claude-test', transport: 'agentSdk' },
            { id: 'c-direct', name: 'Direct', model: 'claude-test', transport: 'direct' },
        ],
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
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { createSession, readSession, recordSessionConversation, saveSessionId, sessionFilePath } from '../../services/agentSdkSessionStore.js';
import { TwoTierMemoryService } from '../../services/memory-service.js';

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

// No prompt is sent here: the handler only answers if something is.
handler.sendMessage = async () => ({ text: 'done', turnsUsed: 1, toolCallCount: 0 });

describe('the profile a prompt runs with', () => {
    const folder = (): string => TwoTierMemoryService.instance.agentSdkSessionsFolder(QUEST);

    test('PC-1: the precedence and its source', async () => {
        queue().autoSendEnabled = false;
        assert.deepEqual(queue().runProfileChoice('default'), { id: 'quest-p', source: 'quest default' });
        queue().setDefaultTransport('anthropic', 'direct-p', undefined, 'r1');
        assert.deepEqual(queue().runProfileChoice('r1'), { id: 'direct-p', source: 'run' });
        assert.deepEqual(queue().profileChoiceOf({ run: 'r1' } as never, 'default@r1', undefined, 'sdk'), { id: 'sdk', source: 'item' });
        createSession(folder(), 'pinned', { profile: { id: 'sdk' } });
        assert.deepEqual(queue().runProfileChoice('r1', 'pinned'), { id: 'sdk', source: 'pinned in session' });
        // A record of an older build: a profile written by itself, no pin decision.
        createSession(folder(), 'written-by-itself', {});
        const file = sessionFilePath(folder(), 'written-by-itself');
        fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), profileId: 'sdk' }));
        const rec = readSession(folder(), 'written-by-itself')!;
        assert.deepEqual([rec.profileId, rec.profilePinned], ['sdk', undefined]);
        assert.deepEqual(queue().runProfileChoice('r1', 'written-by-itself'), { id: 'direct-p', source: 'run' }, 'an unpinned session follows the run');
    });

    test('PC-2: no refusal for a kind change', async () => {
        createSession(folder(), 'walk', {});
        saveSessionId(folder(), 'walk', 'S-walk');
        recordSessionConversation(folder(), 'walk', 'sdk', 'sdk');
        const item = await queue().enqueue({ originalText: 'go on', transport: 'anthropic', anthropicProfileId: 'direct-p', session: 'walk', deferSend: true, initialStatus: 'staged' } as never);
        const live = queue().getById(item.id) as QueuedPrompt;
        assert.equal(live.session, 'walk', 'it keeps its session');
        assert.equal(live.anthropicProfileId, 'direct-p');
        assert.notEqual(live.status, 'error');
        queue().remove(item.id);
    });

    test('PC-3: the runs reset to the quest default', () => {
        queue().setDefaultTransport('anthropic', 'direct-p', undefined, 'r2');
        const reset = queue().resetRunProfiles();
        assert.ok(reset.includes('r1') && reset.includes('r2'), `reset: ${reset.join(', ')}`);
        assert.deepEqual(queue().runProfileChoice('r2'), { id: 'quest-p', source: 'quest default' });
        assert.deepEqual(queue().resetRunProfiles(), [], 'nothing left to reset');
    });
});
