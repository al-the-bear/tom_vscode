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
 *   PA-1 (profui1) the quest default button on real files: the pick writes `anthropic.defaultProfileId` into the quest
 *        layer (`config/extension_config.<quest>.yaml`) and a run without its own default follows at once; a run with
 *        its own keeps it; none removes the key
 *   PA-2 *Reset all runs of this quest*: every run of the quest — standard runs and own, also one reading the start
 *        values — drops its own default
 *   PA-3 *all quests* with *Reset all runs*: a quest without an open window gets the default in its quest layer and its
 *        runs cleared in the queue settings file; with *Leave the runs* its runs stay; another quest's entries untouched
 *   PA-4 *all open windows*: the request is written to the other window's quest (the window requests), and a window
 *        that does not answer is named
 *   PA-5 the receiving window (`alignProfileHere`): its quest takes the default, its runs reset when asked, the runs
 *        reset in the reply
 */

/* eslint-disable @typescript-eslint/naming-convention -- queue-settings keys as written */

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
import { questConfigPath } from '../../managers/extensionConfigStore.js';
import { alignProfileDefaults, pickQuestDefaultProfile } from '../../services/profileSwitch.js';
import { alignProfileHere, askWindowLive, liveProfileSwitchPort } from '../../services/profileSwitchLive.js';
import { configureWindowRequests } from '../../services/windowRequests.js';
import { readQueueSettings, writeQueueSettings } from '../../storage/queueFileStorage.js';
import type { PickerPort } from '../../utils/pageHost.js';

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

describe('the profile defaults on real files (profui1)', () => {
    /** A picker answering the rows by value (undefined: Escape) and the confirmation with yes. */
    const picker = (answers: Array<string | undefined>): PickerPort => ({
        pick: async (req) => { const want = answers.shift(); return want === undefined ? undefined : req.items.find((r) => r.value === want) as never; },
        input: async () => undefined,
        confirm: async () => true,
    });
    const questLayer = (quest: string): string => (fs.existsSync(questConfigPath(quest)) ? fs.readFileSync(questConfigPath(quest), 'utf8') : '');
    const runsOf = (quest: string): Record<string, Record<string, unknown>> => (((readQueueSettings() as Record<string, unknown> | undefined)?.['runs-by-quest'] as Record<string, Record<string, Record<string, unknown>>> | undefined)?.[quest] ?? {});
    for (const q of ['q2', 'q3']) { fs.mkdirSync(path.join(WS, '_ai', 'quests', q), { recursive: true }); }

    test('PA-1: the quest default button', async () => {
        queue().resetRunProfiles();
        queue().setDefaultTransport('anthropic', 'sdk', undefined, 'own-run');
        const port = liveProfileSwitchPort(() => undefined);
        assert.equal(await pickQuestDefaultProfile(picker(['direct-p']), port), 'direct-p');
        assert.match(questLayer(QUEST), /defaultProfileId: direct-p/, 'written into the quest layer');
        assert.deepEqual(queue().runProfileChoice('default'), { id: 'direct-p', source: 'quest default' }, 'a run without its own follows at once');
        assert.deepEqual(queue().runProfileChoice('own-run'), { id: 'sdk', source: 'run' }, 'a run with its own keeps it');
        assert.equal(await pickQuestDefaultProfile(picker([undefined]), port), undefined);
        assert.match(questLayer(QUEST), /defaultProfileId: direct-p/, 'Escape writes nothing');
        assert.equal(await pickQuestDefaultProfile(picker(['']), port), '');
        assert.doesNotMatch(questLayer(QUEST), /defaultProfileId/, 'none removes the key');
        assert.deepEqual(queue().runProfileChoice('default'), { id: 'quest-p', source: 'quest default' }, 'back to the workspace layer\'s');
    });

    test('PA-2: reset all runs of this quest', async () => {
        queue().setDefaultTransport('anthropic', 'sdk', undefined, 'own-run');
        queue().setDefaultTransport('anthropic', 'sdk', undefined, 'planning');
        const port = liveProfileSwitchPort(() => undefined, { openWindowQuests: () => [] });
        assert.ok(port.runsToReset(QUEST).includes('own-run') && port.runsToReset(QUEST).includes('planning'));
        const result = await alignProfileDefaults(picker(['reset-runs']), port);
        assert.ok(result?.quests[0].runsReset.includes('own-run') && result.quests[0].runsReset.includes('planning'), JSON.stringify(result));
        assert.deepEqual(port.runsToReset(QUEST), [], 'no run of the quest names its own any more');
        assert.equal(queue().runProfileChoice('planning').source, 'quest default');
    });

    test('PA-3: all quests, with and without resetting their runs', async () => {
        const byQuest = { ...((readQueueSettings() as Record<string, unknown> | undefined)?.['runs-by-quest'] as Record<string, unknown> ?? {}),
            q2: { default: { 'default-anthropic-profile-id': 'sdk' } }, q3: { default: { 'default-anthropic-profile-id': 'sdk' } }, q9: { default: { 'default-anthropic-profile-id': 'keep' } } };
        writeQueueSettings({ 'runs-by-quest': byQuest } as never);
        const quests = ['q1', 'q2'];
        const port = liveProfileSwitchPort(() => undefined, { openWindowQuests: () => [], workspaceQuests: () => quests });
        assert.equal(await pickQuestDefaultProfile(picker(['direct-p']), port), 'direct-p');
        const leave = await alignProfileDefaults(picker(['all-quests', 'leave']), port);
        assert.deepEqual(leave?.quests.map((q) => [q.quest, q.via, q.runsReset]), [['q1', 'this window', []], ['q2', 'files', []]]);
        assert.match(questLayer('q2'), /defaultProfileId: direct-p/);
        assert.equal(runsOf('q2').default['default-anthropic-profile-id'], 'sdk', 'the runs left as they are');
        quests.push('q3');
        const reset = await alignProfileDefaults(picker(['all-quests', 'reset']), port);
        assert.deepEqual(reset?.quests.map((q) => [q.quest, q.via]), [['q1', 'this window'], ['q2', 'files'], ['q3', 'files']]);
        assert.match(questLayer('q3'), /defaultProfileId: direct-p/);
        assert.equal(runsOf('q2').default['default-anthropic-profile-id'], '', 'its runs cleared in the settings file');
        assert.equal(runsOf('q3').default['default-anthropic-profile-id'], '');
        assert.equal(runsOf('q9').default['default-anthropic-profile-id'], 'keep', 'another quest untouched');
    });

    test('PA-4: all open windows: the request, and a window that does not answer', async () => {
        const dir = path.join(SANDBOX, 'window-requests');
        configureWindowRequests(dir, 'win-own', QUEST);
        const port = liveProfileSwitchPort(() => undefined, {
            openWindowQuests: () => ['q2'],
            askWindow: (quest, id, reset) => askWindowLive(quest, id, reset, 300),
        });
        const result = await alignProfileDefaults(picker(['open-windows', 'reset']), port);
        assert.deepEqual(result?.notAnswered, ['q2'], 'named');
        const folder = path.join(dir, 'requests', '_quest', 'q2');
        const files = fs.readdirSync(folder).filter((f) => f.endsWith('.json'));
        assert.equal(files.length, 1, 'the request to q2\'s window');
        const request = JSON.parse(fs.readFileSync(path.join(folder, files[0]), 'utf8'));
        assert.deepEqual([request.type, request.profileId, request.resetRuns, request.reply], ['alignProfile', 'direct-p', true, true]);
        configureWindowRequests(undefined, undefined);
    });

    test('PA-5: the receiving window', () => {
        queue().setDefaultTransport('anthropic', 'sdk', undefined, 'r5');
        const answer = alignProfileHere('sdk', true, () => undefined);
        assert.equal(answer.ok, true);
        assert.ok((answer.data?.runsReset as string[]).includes('r5'));
        assert.match(questLayer(QUEST), /defaultProfileId: sdk/);
        assert.equal(alignProfileHere('gone', true, () => undefined).ok, false, 'an unknown profile');
    });
});

