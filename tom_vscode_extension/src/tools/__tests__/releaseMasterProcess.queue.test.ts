/**
 * The message-handling process `release-master` (collab_execution 09_cex5) through the real queue manager under the
 * vscode stub: the workspace's `_ai/processes/release-master/` copied into a fixture quest, a release lane whose
 * queued-prompt work type is the process (as the release start sets it), the transport a stub that plays the agent.
 * Every item runs as `release_master` (the lane's coordinator role) through the process.
 *
 *   RMP-1 the process validates; it is a work type the release lane takes (category `release-master`)
 *   RMP-2 a release event (a failed release item): the buttons stay the user's, the event is the input
 *   RMP-3 a dependency event (a deadline at risk): the dependency update and the user's question
 *   RMP-4 a take-in offer (a release tagged on another line): the take-in suggested at the next step boundary
 *   RMP-5 a quiet check: one tomAi_getReleaseState call, its `message-kind` `check`
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import * as YAML from 'yaml';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const REAL_PROCESS = path.join(EXT_ROOT, '..', '..', '..', '_ai', 'processes', 'release-master');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261216_09_cex5_release-')));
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
// The workspace's process, as it is.
fs.cpSync(REAL_PROCESS, path.join(WS, '_ai', 'processes', 'release-master'), { recursive: true });

import { installVscodeStub } from './_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager, type QueuedPrompt } from '../../managers/promptQueueManager.js';
import { AnthropicHandler } from '../../handlers/anthropic-handler.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { validateProcessImpl } from '../process-write-tools.js';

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
const RUN = 'rel-app-1_2_0';
const queue = (): PromptQueueManager => PromptQueueManager.instance;
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const handler = AnthropicHandler.instance as Json;
const originalSend = handler.sendMessage;
after(() => { handler.sendMessage = originalSend; });

const turns: Array<{ text: string; kind?: string; from?: string; data?: string }> = [];
handler.sendMessage = async (opts: Json) => {
    turns.push({ text: String(opts.userText), kind: ChatVariablesStore.instance.customOf(RUN, 'message-kind'), from: ChatVariablesStore.instance.customOf(RUN, 'message-from'), data: ChatVariablesStore.instance.customOf(RUN, 'message-data') });
    return { text: 'handled', turnsUsed: 1, toolCallCount: 0 };
};
const live = (item: QueuedPrompt): QueuedPrompt => queue().getById(item.id) as QueuedPrompt;

function reset(): void {
    queue().setRunAutoSend(RUN, false, 'test');
    for (const i of [...queue().items]) { queue().remove(i.id); }
    turns.length = 0;
}
async function runLane(ms = 800): Promise<void> {
    queue().setRunAutoSend(RUN, true, 'test');
    await wait(ms);
    queue().setRunAutoSend(RUN, false, 'test');
}
const enqueue = (opts: Record<string, unknown>): Promise<QueuedPrompt> =>
    queue().enqueue({ run: RUN, runIsExplicit: true, transport: 'anthropic', anthropicProfileId: 'sdk', deferSend: true, initialStatus: 'pending', ...opts } as never);

const RELEASE = 'app@1.2.0';
const event = (text: string, data: Record<string, unknown>): Promise<QueuedPrompt> =>
    enqueue({ originalText: text, agentMessage: { kind: 'event', from: 'extension', release: RELEASE, data } });

/** One item through the lane: its single turn, its work type, its role. */
async function through(item: QueuedPrompt): Promise<{ text: string; kind?: string; data?: string }> {
    await runLane();
    assert.equal(turns.length, 1, JSON.stringify({ turns: turns.map((t) => t.text.slice(0, 80)), status: live(item).status, error: live(item).error }));
    assert.match(turns[0].text, /You are the \*\*release master\*\* of the release this lane runs/, 'the process\'s step');
    assert.equal(live(item).workTypeApplied, 'release-master');
    assert.equal(live(item).role, 'release_master', 'the lane\'s coordinator role');
    assert.equal(live(item).status, 'sent');
    return turns[0];
}

describe('the process release-master', () => {
    test('RMP-1: it validates; the release lane takes it', async () => {
        const yaml = fs.readFileSync(path.join(REAL_PROCESS, 'release-master.process.yaml'), 'utf8');
        const ai = path.join(EXT_ROOT, '..', '..', '..', '_ai');
        const deps = { workspaceRoot: WS, processesDir: path.join(ai, 'processes'), rolesDir: path.join(ai, 'roles'), write: () => ({ ok: false }) };
        const check = JSON.parse(await validateProcessImpl(deps, { yaml }));
        assert.equal(check.valid, true, JSON.stringify(check.findings));
        assert.deepEqual((YAML.parse(yaml) as Json).categories, ['release-master']);
        queue().setDefaultTransport('anthropic', 'sdk');
        queue().setRunQueueSettings(RUN, { workType: { todo: 'none', queuedPrompt: 'release-master', chatPrompt: 'none' } });
        assert.equal(queue().runQueueSettings(RUN).workType?.queuedPrompt, 'release-master');
    });

    test('RMP-2: a release event', async () => {
        reset();
        const t = await through(await event('**Release item failed** — the walk of q1/g2 of release phase todo q1/ph3 (app@1.2.0) failed: a turn failed.', { kind: 'release-item-failed', item: 'i9', phaseTodo: 'ph3' }));
        assert.match(t.text, /recommend \*\*Retry\*\*, \*\*Cancel group\*\* or \*\*Abort release todo\*\* — those stay the user's buttons/);
        assert.match(t.text, /the walk of q1\/g2 of release phase todo q1\/ph3/, 'the event is its input');
        assert.equal(t.kind, 'event');
        assert.equal(JSON.parse(t.data ?? '{}').kind, 'release-item-failed');
    });

    test('RMP-3: a dependency event', async () => {
        reset();
        const t = await through(await event('**Dependency deadline at risk** — app@1.2.0: the dependency change DEP-2 (byContract phase4: the release is at Phase 3, planned).', { kind: 'deadline-at-risk', key: 'DEP-2', release: RELEASE }));
        assert.match(t.text, /run the dependency update \(`tomAi_syncDependencies`/);
        assert.match(t.text, /you ask the user with `tomAi_askUser`, one question per feature/);
        assert.match(t.text, /the dependency change DEP-2/);
    });

    test('RMP-4: a take-in offer', async () => {
        reset();
        const t = await through(await event('app@1.1.3 was released on line 1.x. app@1.2.0 (line 1.x, phase2) can take it in.', { kind: 'releaseTagged', offer: 'takeIn', tagged: 'app@1.1.3', release: RELEASE }));
        assert.match(t.text, /suggest the subprocess `tom_specs_take_in` at the next step boundary \(`tomAi_suggestSubprocess`; never while a review is open\) — the user starts it or not/);
        assert.match(t.text, /app@1\.1\.3 was released on line 1\.x/);
    });

    test('RMP-5: a quiet check', async () => {
        reset();
        const item = await enqueue({ originalText: `**Quiet check** of the release ${RELEASE} (check 1): nothing reached you for a while.`, agentMessage: { kind: 'check', from: 'extension', release: RELEASE } });
        const t = await through(item);
        assert.equal(t.kind, 'check');
        assert.match(t.text, /\*\*Quiet check\*\* — `message-kind` `check`/);
        assert.match(t.text, /`tomAi_getReleaseState \{release, since\}` — once/);
    });
});
