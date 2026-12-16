/**
 * The message-handling process `quest-master` (collab_execution 09_cex4) through the real queue manager under the
 * vscode stub: the workspace's `_ai/processes/quest-master/` copied into a fixture quest, its standard lanes created as
 * the window's start creates them, the transport a stub that plays the agent.
 *
 *   QMP-1 the process validates; the fixture quest's `quest-master` run is created with it as its queued-prompt work
 *         type (the category's default process)
 *   QMP-2 an integration request (an owner's partner request, an event item) runs through it: the five points with the
 *         request as the input, the integration branch (tomAi_acceptPartnerMember), its `message-*` variables set
 *   QMP-3 a question from another quest's quest master (an `ask` message) runs through it: answered with
 *         tomAi_answerAgent, escalation to the user only
 *   QMP-4 a conflict between two releases of the quest runs through it: both releases read, each release master told
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import * as YAML from 'yaml';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const REAL_PROCESS = path.join(EXT_ROOT, '..', '..', '..', '_ai', 'processes', 'quest-master');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261216_09_cex4_master-')));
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
fs.cpSync(REAL_PROCESS, path.join(WS, '_ai', 'processes', 'quest-master'), { recursive: true });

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
const RUN = 'quest-master';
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

describe('the process quest-master', () => {
    test('QMP-1: it validates, and the quest-master run is created with it', async () => {
        const yaml = fs.readFileSync(path.join(REAL_PROCESS, 'quest-master.process.yaml'), 'utf8');
        const ai = path.join(EXT_ROOT, '..', '..', '..', '_ai');
        const deps = { workspaceRoot: WS, processesDir: path.join(ai, 'processes'), rolesDir: path.join(ai, 'roles'), write: () => ({ ok: false }) };
        const check = JSON.parse(await validateProcessImpl(deps, { yaml }));
        assert.equal(check.valid, true, JSON.stringify(check.findings));
        assert.deepEqual((YAML.parse(yaml) as Json).categories, ['quest-master']);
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
        assert.deepEqual(qm.runQueueSettings(RUN).workType, { todo: 'none', queuedPrompt: 'quest-master', chatPrompt: 'none' });
    });

    test('QMP-2: an integration request', async () => {
        reset();
        const data = { kind: 'partner-request', owner: 'core', release: 'app@1.2.0', releaseTodo: 'rel120', member: 'g4', pointer: 'g4' };
        const item = await enqueue({
            originalText: '**Partner request** — the release app@1.2.0 of core placed its group g4 in this quest (pointer g4): run it here.',
            agentMessage: { kind: 'event', from: 'extension', release: 'app@1.2.0', data },
        });
        await runLane();
        assert.equal(turns.length, 1, JSON.stringify({ turns: turns.map((t) => t.text.slice(0, 80)), status: live(item).status, error: live(item).error }));
        const text = turns[0].text;
        assert.match(text, /You are the \*\*quest master\*\* of the quest `q1`/, 'the process\'s step');
        assert.match(text, /\*\*Integration request\*\* — `message-data` has `kind: partner-request`/);
        assert.match(text, /tomAi_acceptPartnerMember \{pointer, action: "queue", run\}/);
        assert.match(text, /placed its group g4 in this quest/, 'the request is its input');
        assert.equal(turns[0].kind, 'event');
        assert.deepEqual(JSON.parse(turns[0].data ?? '{}'), data, 'its data while it runs');
        assert.equal(live(item).workTypeApplied, 'quest-master');
        assert.equal(live(item).status, 'sent');
    });

    test('QMP-3: a question from another quest', async () => {
        reset();
        const item = await enqueue({
            originalText: 'Does q1 still plan to keep the v1 login API after 2.0?',
            agentMessage: { kind: 'ask', from: 'web/quest-master', exchangeId: 'x-7', group: 'default' },
        });
        await runLane();
        assert.equal(turns.length, 1);
        assert.match(turns[0].text, /\*\*Question across quests\*\*/);
        assert.match(turns[0].text, /tomAi_answerAgent \{exchangeId: "<message-exchange-id>", text\}/);
        assert.match(turns[0].text, /escalate to the user with the ask tools — never to another quest's other runs/);
        assert.match(turns[0].text, /keep the v1 login API after 2\.0/);
        assert.deepEqual([turns[0].kind, turns[0].from], ['ask', 'web/quest-master']);
        assert.equal(live(item).workTypeApplied, 'quest-master');
    });

    test('QMP-4: a conflict between two releases', async () => {
        reset();
        const item = await enqueue({
            originalText: 'The releases app@1.3.0 (line 1.x) and app@2.0.0 (line 2.x) both change the tenant export; 2.0.0 waits on a take-in of 1.3.0.',
            agentMessage: { kind: 'tell', from: 'q1/rel-app-2_0_0', exchangeId: 'x-8', group: 'app@2.0.0' },
        });
        await runLane();
        assert.equal(turns.length, 1);
        assert.match(turns[0].text, /\*\*Conflict between releases\*\*/);
        assert.match(turns[0].text, /tell each release master what to change[\s\S]*tomAi_updateReleaseTodo/);
        assert.match(turns[0].text, /in the release todo's notes when one release is concerned/);
        assert.match(turns[0].text, /both change the tenant export/);
        assert.equal(live(item).workTypeApplied, 'quest-master');
        assert.equal(live(item).status, 'sent');
    });
});
