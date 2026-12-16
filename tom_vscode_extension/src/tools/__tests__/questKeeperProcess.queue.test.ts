/**
 * The message-handling process `quest-keeper` (collab_execution 09_cex3) through the real queue manager under the
 * vscode stub: the workspace's `_ai/processes/quest-keeper/` copied into a fixture quest, its standard lanes created as
 * the window's start creates them, the transport a stub that plays the agent.
 *
 *   QKP-1 the process validates; the fixture quest's `quest-keeper` run is created with it as its queued-prompt work
 *         type (the category's default process), its todos and chat prompts `none`
 *   QKP-2 a heartbeat item runs through it: one turn, the five points with the heartbeat's text as the input
 *   QKP-3 a deputy question (a message item) runs through it: one turn, its `message-*` chat variables set
 *   QKP-4 the informed session's bookkeeping (a read-in) goes as it is, never through the process
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import * as YAML from 'yaml';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const REAL_PROCESS = path.join(EXT_ROOT, '..', '..', '..', '_ai', 'processes', 'quest-keeper');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261216_09_cex3_keeper-')));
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
fs.cpSync(REAL_PROCESS, path.join(WS, '_ai', 'processes', 'quest-keeper'), { recursive: true });

import { installVscodeStub } from './_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager, type QueuedPrompt } from '../../managers/promptQueueManager.js';
import { AnthropicHandler } from '../../handlers/anthropic-handler.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { ensureStandardRunLanes } from '../../services/standardRunLanes.js';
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
const RUN = 'quest-keeper';
const queue = (): PromptQueueManager => PromptQueueManager.instance;
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const handler = AnthropicHandler.instance as Json;
const originalSend = handler.sendMessage;
after(() => { handler.sendMessage = originalSend; });

const turns: Array<{ text: string; kind?: string; from?: string }> = [];
handler.sendMessage = async (opts: Json) => {
    turns.push({ text: String(opts.userText), kind: ChatVariablesStore.instance.customOf(RUN, 'message-kind'), from: ChatVariablesStore.instance.customOf(RUN, 'message-from') });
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

describe('the process quest-keeper', () => {
    test('QKP-1: it validates, and the quest-keeper run is created with it', async () => {
        const yaml = fs.readFileSync(path.join(REAL_PROCESS, 'quest-keeper.process.yaml'), 'utf8');
        const ai = path.join(EXT_ROOT, '..', '..', '..', '_ai');
        const deps = { workspaceRoot: WS, processesDir: path.join(ai, 'processes'), rolesDir: path.join(ai, 'roles'), write: () => ({ ok: false }) };
        const check = JSON.parse(await validateProcessImpl(deps, { yaml }));
        assert.equal(check.valid, true, JSON.stringify(check.findings));
        assert.deepEqual((YAML.parse(yaml) as Json).categories, ['quest-keeper']);
        queue().setDefaultTransport('anthropic', 'sdk');
        const qm = queue();
        const lanes = ensureStandardRunLanes({
            hasRunSettings: (run) => qm.hasOwnRunSettings(run),
            runRole: (run) => qm.runQueueSettings(run).defaultRole,
            setRunSettings: (run, patch) => qm.setRunQueueSettings(run, patch),
            runWorkType: (run) => qm.runQueueSettings(run).workType,
            defaultProcessOf: (category) => (fs.existsSync(path.join(WS, '_ai', 'processes', category, `${category}.process.yaml`)) ? category : undefined),
            roleExists: () => false,
            sessionExists: () => true,
            createSession: () => ({ ok: true }),
        });
        assert.ok(lanes.lanes.includes(RUN), JSON.stringify(lanes));
        assert.deepEqual(qm.runQueueSettings(RUN).workType, { todo: 'none', queuedPrompt: 'quest-keeper', chatPrompt: 'none' });
        assert.equal(qm.runQueueSettings('quest-master').workType?.queuedPrompt, 'none', 'no quest-master process here yet');
    });

    test('QKP-2: a heartbeat', async () => {
        reset();
        const item = await enqueue({ originalText: 'This is the quest keeper\'s **heartbeat** for the quest `q1`.\n\nStatus check: 2 open decisions.', keeperKind: 'heartbeat' });
        await runLane();
        assert.equal(turns.length, 1, JSON.stringify({ turns: turns.map((t) => t.text.slice(0, 80)), status: live(item).status, error: live(item).error, applied: live(item).workTypeApplied, progress: live(item).processProgress }));
        const text = turns[0].text;
        assert.match(text, /You are the \*\*quest keeper\*\* of the quest `q1`/, 'the process\'s step');
        assert.match(text, /\*\*2\. Classify it\*\*/);
        assert.match(text, /Status check: 2 open decisions\./, 'the heartbeat is its input');
        assert.equal(live(item).workTypeApplied, 'quest-keeper');
        assert.equal(live(item).process?.id, 'quest-keeper');
        assert.equal(live(item).keeperKind, 'heartbeat', 'still the heartbeat for its listeners');
        assert.equal(live(item).status, 'sent');
    });

    test('QKP-3: a deputy question', async () => {
        reset();
        const item = await enqueue({
            originalText: 'The gate G2 of todo q1/t1 waits for a decision: pass or fail. Decide with tomAi_decideGate, with your reason.',
            agentMessage: { kind: 'deputy-question', from: 'extension', data: { todo: 'q1/t1', gate: 'G2' } },
        });
        await runLane();
        assert.equal(turns.length, 1);
        assert.match(turns[0].text, /\*\*Deputy question\*\* — `message-kind` is `deputy-question`/, 'the process\'s step');
        assert.match(turns[0].text, /The gate G2 of todo q1\/t1 waits for a decision/, 'the question is its input');
        assert.deepEqual([turns[0].kind, turns[0].from], ['deputy-question', 'extension'], 'its message-* variables while it runs');
        assert.equal(live(item).workTypeApplied, 'quest-keeper');
        assert.equal(live(item).status, 'sent');
    });

    test('QKP-4: the read-in goes as it is', async () => {
        reset();
        const item = await enqueue({ originalText: 'Read the quest in.', keeperKind: 'read-in' });
        await runLane();
        assert.equal(turns.length, 1);
        assert.doesNotMatch(turns[0].text, /You are the \*\*quest keeper\*\*/);
        assert.equal(live(item).process, undefined);
    });
});
