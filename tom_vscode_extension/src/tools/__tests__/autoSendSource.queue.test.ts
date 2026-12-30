/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * Every auto-send switch names its source (pausesrc1), through the real queue manager under the vscode stub; the
 * transport is a stub whose turn stays running until the test answers it, so an item of run `r1` is sending.
 *
 *   ASS-1 each caller kind switching `r1` off while its item is sending: the Tom Prompt Queue line
 *         `Run r1: autoSend=false (<source>)` and a USER NOTIFICATIONS `paused` entry naming the source, the running
 *         item finishing and the next one waiting — the Prompt Queue editor's button, Telegram, a `run-pause` control
 *         item (run for real: its id and lane), the release controls (pauseReleaseTodo for real), the Status Page, the
 *         `_ai` format check, lane creation; each caller's code passes exactly that source
 *   ASS-2 no notification when nothing of the run is sending, or for a transient switch (the manual lane, switched
 *         back in the same call); switching on names its source in the log too
 */
/**
 * The prompt quality assurance's engine pieces through the real queue manager (collab_execution 09_cex9), under the
 * vscode stub; the transport is a stub that plays the agent.
 *
 *   PQQ-1 *when reached*: a chat Send queued with its origin runs through the run's chat-prompt process — the item
 *         itself becomes the process item (one item only), its item process `when-reached`, its `prompt-origin-*`
 *         chat variables set while it runs, written to the queue file and read back
 *   PQQ-2 a queued prompt without an origin (an agent's, the queue editor's) gets one from the item when its prompt
 *         process starts: its run, profile, place `end`
 *   PQQ-3 `filed_by.item`: a todo filed in an item's turn names the item (the live filed_by context); a chat item's
 *         item process and origin are kept (the now path's chat item)
 *   PQQ-4 the now path on the host: the process's one step with the prompt as its input, sent in a fresh one-prompt
 *         session based on the panel's session (the run's session left unchanged, the fresh one discarded), the origin
 *         as the run's chat variables and on the chat item; a process of several steps goes the when-reached way
 */
/**
 * The work type applied when a queue item starts (collab_execution 05_cex3) through the real queue manager under the
 * vscode stub; the transport is a stub that plays the agent.
 *
 *   WTA-1 a TODO item in a run whose todo work type is a process runs as a process item on its todo
 *   WTA-2 a queued prompt in a run whose queued-prompt work type is a process runs through it on a prompt todo in the
 *         session todo list (never in the quest's todo file), erased once processed
 *   WTA-3 a pin: `none` sends the prompt as it is; a pinned process is taken over the run's
 *   WTA-4 an invalid work type stops the item with `error`
 *   WTA-5 the default lane looks nothing up: the prompt is sent as it is
 *   WTA-6 the header line until the item starts, and the pin written and read back
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import * as YAML from 'yaml';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261216_pausesrc1_autosend-')));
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

/** The processes of the sandbox. */
const PROCESSES: Record<string, unknown> = {
    todo_main: { id: 'todo_main', categories: ['todo-execution'], input: { kind: 'todo' }, phases: [{ id: 'a', steps: [{ id: 's1', prompt: 'One for ${todo-id}.' }, { id: 's2', prompt: 'Two for ${todo-id}.' }] }] },
    prompt_qa: { id: 'prompt_qa', categories: ['queued-prompt-execution', 'chat-prompt-execution'], input: { kind: 'prompt' }, phases: [{ id: 'a', steps: [{ id: 'check', prompt: 'QA check of the prompt.' }] }] },
};
for (const [id, def] of Object.entries(PROCESSES)) {
    fs.mkdirSync(path.join(WS, '_ai', 'processes', id), { recursive: true });
    fs.writeFileSync(path.join(WS, '_ai', 'processes', id, `${id}.process.yaml`), YAML.stringify(def));
}

import { installVscodeStub } from './_vscode-stub.js';
/** What the Tom Prompt Queue channel was told. */
const logLines: string[] = [];
const vscodeStub = installVscodeStub({
    workspaceFolders: [WS],
    methodOverrides: { createOutputChannel: (name: string) => ({ name, append() {}, appendLine(l: string) { if (name === 'Tom Prompt Queue') { logLines.push(l); } }, clear() {}, show() {}, hide() {}, dispose() {} }) },
} as never);
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager, type QueuedPrompt } from '../../managers/promptQueueManager.js';
import { AnthropicHandler } from '../../handlers/anthropic-handler.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { configureNotificationLog, readNotificationEvents } from '../../services/notificationLog.js';
import { pauseReleaseTodo, type ReleaseControlPorts } from '../../services/releaseTodoControl.js';
import * as YAML2 from 'yaml';
import { settleQueue } from './_queueWait.js';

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

const turns: string[] = [];
const running: Array<() => void> = [];
handler.sendMessage = (opts: Json) => new Promise((resolve) => {
    turns.push(String(opts.userText));
    running.push(() => resolve({ text: 'done', turnsUsed: 1, toolCallCount: 0 }));
});
const live = (item: QueuedPrompt): QueuedPrompt => queue().getById(item.id) as QueuedPrompt;

const enqueue = (opts: Record<string, unknown>): Promise<QueuedPrompt> =>
    queue().enqueue({ run: 'r1', runIsExplicit: true, transport: 'anthropic', anthropicProfileId: 'sdk', deferSend: true, initialStatus: 'pending', ...opts } as never);


const NOTES = path.join(SANDBOX, 'notifications.jsonl');
configureNotificationLog(NOTES, { windowId: () => 'w-1', quest: () => QUEST, run: () => 'default', who: () => ({ kind: 'extension' }) } as never);
after(() => { configureNotificationLog(undefined, undefined); });
const SRC = (...p: string[]): string => fs.readFileSync(path.join(EXT_ROOT, 'src', ...p), 'utf8');
const paused = (): Array<{ title: string; details: string[]; item?: string }> => readNotificationEvents(NOTES)
    .filter((e: Json) => e.type === 'queueHolding' && e.user?.kind === 'paused')
    .map((e: Json) => ({ title: String(e.user.title), details: e.user.details ?? [], item: e.user.queueItemId }));

/** An item of r1 sending (its turn held), the log and notifications cleared. */
async function sendingInR1(): Promise<QueuedPrompt> {
    for (const r of running.splice(0)) { r(); }
    await settleQueue({ quietMs: 100 });
    for (const i of [...queue().items]) { queue().remove(i.id); }
    fs.rmSync(NOTES, { force: true });
    const item = await enqueue({ originalText: 'Long work' });
    queue().setRunAutoSend('r1', true, 'test');
    await settleQueue();
    assert.equal(live(item).status, 'sending', 'an item of r1 is sending');
    logLines.length = 0;
    return item;
}

/** `pause()` switches r1 off: the log line and the notification name `source` (or the source `pause` answers). */
async function expectNamed(expected: string, pause: () => void | string | Promise<void | string>): Promise<void> {
    const item = await sendingInR1();
    const source = (await pause()) || expected;
    await settleQueue({ quietMs: 100 });
    assert.ok(logLines.some((l) => l.endsWith(`Run r1: autoSend=false (${source})`)), `${source}: ${JSON.stringify(logLines)}`);
    // The run's own entry (another lane may pause too: a control item's lane is then empty, Auto-Pause).
    const note = paused().filter((n) => n.title.startsWith('Run r1 paused')).at(-1);
    assert.ok(note, `${source}: a USER NOTIFICATIONS entry`);
    assert.equal(note!.title, `Run r1 paused: ${source}`);
    assert.equal(note!.item, item.id);
    assert.deepEqual(note!.details, [`The running item ${item.id} finishes; the next item waits until the run is resumed.`]);
}

describe('every auto-send switch names its source', () => {
    test('setup', () => {
        queue().setDefaultTransport('anthropic', 'sdk');
        queue().setRunQueueSettings('r1', { workType: { todo: 'none', queuedPrompt: 'none', chatPrompt: 'none' } }, 'test');
    });

    test('ASS-1: each caller kind', async () => {
        // The Prompt Queue editor's button (also the RUNS and status-bar pause, which open it).
        assert.match(SRC('handlers', 'queueEditor-handler.ts'), /setRunQueueSettings\(run, \{ \[key\]: !qm\.runQueueSettings\(run\)\[key\] \}, `user: the Prompt Queue editor's \$\{key\} button`\)/);
        await expectNamed('user: the Prompt Queue editor\'s autoSend button', () => queue().setRunQueueSettings('r1', { autoSend: false }, 'user: the Prompt Queue editor\'s autoSend button'));
        // Telegram.
        const telegram = SRC('handlers', 'telegram-commands.ts');
        assert.match(telegram, /setRunAutoSend\(run, on, 'telegram: \/pause \(toggle\)'\)/);
        assert.match(telegram, /setRunAutoSend\(run, running, `telegram: \$\{running \? 'resume' : 'pause'\}`\)/);
        await expectNamed('telegram: pause', () => queue().setRunAutoSend('r1', false, 'telegram: pause'));
        // A run-pause control item, for real: queued in r2, pausing r1; the source names it and its lane.
        await expectNamed('run control pause by a control item', async () => {
            const control = await queue().enqueue({ originalText: '', control: { kind: 'run-pause', run: 'r1' }, run: 'r2', runIsExplicit: true, deferSend: true, initialStatus: 'pending' } as never);
            queue().setRunAutoSend('r2', true, 'test');
            await settleQueue();
            return `run control pause by control item ${control.id} in q1/r2`;
        });
        // The release controls, for real: pauseReleaseTodo on a release todo whose lane is r1.
        const record = YAML2.stringify({ way: 'manual', run: 'r1', release_todo: 'rel', lane: [] });
        const ports = { records: () => [{ phaseTodo: 'ph1', text: record }], setRunAutoSend: (r: string, on: boolean, source: string) => queue().setRunAutoSend(r, on, source) } as unknown as ReleaseControlPorts;
        await expectNamed('release control: pause of release todo q1/rel', () => { pauseReleaseTodo(ports, QUEST, 'rel'); });
        // The Status Page.
        assert.match(SRC('handlers', 'statusPage-handler.ts'), /setRunAutoSend\(undefined, action === 'setQueueOn', 'user: the Status Page\\'s queue switch'\)/);
        await expectNamed('user: the Status Page\'s queue switch', () => queue().setRunAutoSend('r1', false, 'user: the Status Page\'s queue switch'));
        // The _ai format check.
        assert.match(SRC('handlers', 'aiFormatCheck-handler.ts'), /setRunAutoSend\(run, false, 'the _ai format check: the workspace must be upgraded first'\)/);
        await expectNamed('the _ai format check: the workspace must be upgraded first', () => queue().setRunAutoSend('r1', false, 'the _ai format check: the workspace must be upgraded first'));
        // Lane creation (a tool or the lane dialog).
        assert.match(SRC('tools', 'laneCreationLive.ts'), /setRunQueueSettings\(run, patch, `lane creation of \$\{run\} \(by \$\{source\}\)`\)/);
        await expectNamed('lane creation of r1 (by agent)', () => queue().setRunQueueSettings('r1', { autoSend: false }, 'lane creation of r1 (by agent)'));
        // The resume request from another window names itself when it switches a run on.
        assert.match(SRC('extension.ts'), /setRunAutoSend\(run, true, 'a resume request from another window \(USER NOTIFICATIONS Continue\)'\)/);
    });

    test('ASS-2: no notification when nothing sends, or for a transient switch', async () => {
        await sendingInR1();
        queue().setRunAutoSend('r1', false, 'release manual lane: queuing the lane of ph1', { transient: true });
        assert.ok(logLines.some((l) => l.endsWith('Run r1: autoSend=false (release manual lane: queuing the lane of ph1)')), 'logged with its source');
        assert.equal(paused().length, 0, 'a transient switch notifies nobody');
        queue().setRunAutoSend('r1', true, 'release manual lane: queuing the lane of ph1', { transient: true });
        assert.ok(logLines.some((l) => l.endsWith('Run r1: autoSend=true (release manual lane: queuing the lane of ph1)')), 'switching on names its source too');
        assert.match(SRC('services', 'releaseManualLane.ts'), /setRunAutoSend\(run, false, source, \{ transient: true \}\)/);
        for (const r of running.splice(0)) { r(); }
        await settleQueue();
        for (const i of [...queue().items]) { queue().remove(i.id); }
        fs.rmSync(NOTES, { force: true });
        queue().setRunAutoSend('r1', false, 'telegram: pause');
        assert.equal(paused().length, 0, 'nothing sending: no notification');
    });
});
