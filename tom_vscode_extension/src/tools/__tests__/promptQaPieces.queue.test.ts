/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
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
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261216_09_cex9_promptqa-')));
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
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager, type QueuedPrompt } from '../../managers/promptQueueManager.js';
import { AnthropicHandler } from '../../handlers/anthropic-handler.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { liveTodoFiledByContext } from '../../handlers/todoFiledByLive.js';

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
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const handler = AnthropicHandler.instance as Json;
const originalSend = handler.sendMessage;
after(() => { handler.sendMessage = originalSend; });

const turns: string[] = [];
let script: (text: string, n: number) => Promise<string> | string = () => 'done';
handler.sendMessage = async (opts: Json) => {
    turns.push(String(opts.userText));
    return { text: await script(String(opts.userText), turns.length), turnsUsed: 1, toolCallCount: 0 };
};
const live = (item: QueuedPrompt): QueuedPrompt => queue().getById(item.id) as QueuedPrompt;

function reset(): void {
    for (const f of fs.readdirSync(QDIR)) { if (/^todos-(archived|deleted)\./.test(f)) { fs.rmSync(path.join(QDIR, f)); } }
    for (const run of ['r1', 'default']) { queue().setRunAutoSend(run, false, 'test'); }
    for (const i of [...queue().items]) { queue().remove(i.id); }
    turns.length = 0;
    script = () => 'done';
}
async function runLane(ms = 600, run = 'r1'): Promise<void> {
    queue().setRunAutoSend(run, true, 'test');
    await wait(ms);
}
const enqueue = (opts: Record<string, unknown>): Promise<QueuedPrompt> =>
    queue().enqueue({ run: 'r1', runIsExplicit: true, transport: 'anthropic', anthropicProfileId: 'sdk', deferSend: true, initialStatus: 'pending', ...opts } as never);


const v = (key: string): string | undefined => ChatVariablesStore.instance.customOf('r1', key);
const SRC = (...p: string[]): string => fs.readFileSync(path.join(EXT_ROOT, 'src', ...p), 'utf8');

describe('the prompt quality assurance pieces (queue)', () => {
    test('setup', () => {
        queue().setDefaultTransport('anthropic', 'sdk');
        queue().setRunQueueSettings('r1', { workType: { todo: 'none', queuedPrompt: 'prompt_qa', chatPrompt: 'prompt_qa' } });
    });

    test('PQQ-1: when reached', async () => {
        reset();
        let during: Record<string, string | undefined> = {};
        script = () => { during = { mode: v('prompt-origin-mode'), place: v('prompt-origin-place'), run: v('prompt-origin-run'), session: v('prompt-origin-session'), profile: v('prompt-origin-profile') }; return 'handled'; };
        const item = await enqueue({
            originalText: 'Fix the parser', workTypeCategory: 'chatPrompt', fromChatPanel: 'anthropic',
            promptOrigin: { run: 'r1', session: 'chat@r1', profile: 'sdk', mode: 'when-reached', place: 'next' },
        });
        await runLane();
        assert.equal(turns.length, 1, JSON.stringify(turns));
        assert.match(turns[0], /The prompt to work on:\n\nFix the parser/);
        assert.match(turns[0], /QA check of the prompt\./);
        assert.equal(queue().items.filter((i) => i.originalText === 'Fix the parser').length, 1, 'one item only');
        assert.equal(live(item).process?.id, 'prompt_qa', 'the item itself is the process item');
        assert.deepEqual(live(item).itemProcess, { process: 'prompt_qa', mode: 'when-reached' });
        assert.deepEqual(during, { mode: 'when-reached', place: 'next', run: 'r1', session: 'chat@r1', profile: 'sdk' }, 'its origin while it runs');
        const writer = (PromptQueueManager.prototype as unknown as { _queuedPromptToDoc(this: unknown, i: QueuedPrompt, q?: string, o?: number): Record<string, Json> })._queuedPromptToDoc;
        const doc = JSON.stringify(writer.call(queue(), live(item), QUEST, 1));
        assert.match(doc, /"prompt-origin":\{"run":"r1","mode":"when-reached","session":"chat@r1","profile":"sdk","place":"next"\}/);
        assert.match(doc, /"item-process":\{"process":"prompt_qa","mode":"when-reached"\}/);
    });

    test('PQQ-2: an origin from the item', async () => {
        reset();
        const item = await enqueue({ originalText: 'Refactor the store' });
        await runLane();
        assert.equal(turns.length, 1);
        assert.deepEqual(live(item).itemProcess, { process: 'prompt_qa', mode: 'when-reached' });
        assert.equal(live(item).promptOrigin?.run, 'r1');
        assert.equal(live(item).promptOrigin?.place, 'end');
        assert.equal(live(item).promptOrigin?.profile, 'sdk');
    });

    test('PQQ-3: filed_by.item and the chat item', async () => {
        reset();
        let filedItem: string | undefined;
        script = () => { filedItem = liveTodoFiledByContext().item; return 'filed'; };
        const item = await enqueue({ originalText: 'File the work' });
        await runLane();
        assert.equal(filedItem, item.id, 'a todo filed in its turn names the item');
        const chatId = (queue() as unknown as { addChatItem(s: Record<string, unknown>): string }).addChatItem({ text: 'Now prompt', session: 'chat~fresh-1', source: 'panel', run: 'r1' });
        queue().setItemProcess(chatId, { process: 'prompt_qa', mode: 'now' }, { run: 'r1', session: 'chat~fresh-1@r1', baseSession: 'chat@r1', fresh: true, mode: 'now' });
        const chat = queue().getById(chatId)!;
        assert.deepEqual([chat.itemProcess, chat.promptOrigin?.baseSession, chat.promptOrigin?.fresh], [{ process: 'prompt_qa', mode: 'now' }, 'chat@r1', true]);
    });

    test('PQQ-4: the now path on the host', () => {
        const panel = SRC('handlers', 'chatPanel-handler.ts');
        assert.match(panel, /if \(message\.processMode !== 'when-reached'\)/, 'now unless when reached');
        assert.match(panel, /singleStepPrompt\(liveProcessDefinitions\(\)\.get\(chat\.process\)\)/, 'the process\'s one step');
        assert.match(panel, /promptInputBlock\(String\(message\.text \?\? ''\), expanded\)[\s\S]{0,200}?, true, \{/, 'with the prompt as its input, fresh');
        assert.match(panel, /createTemporarySession\(\{[\s\S]*?\}, targetSession, 'fresh'\)/, 'a one-prompt session based on the panel\'s session');
        assert.match(panel, /if \(freshSession\) \{ discardSessionCompletely\(folder, quest, freshSession\); \}/, 'discarded: the run\'s session is not touched');
        assert.match(panel, /\.setItemProcess\(chatItemId, \{ process: chatProcess\.process, mode: 'now' \}, processOrigin\)/, 'on its chat item');
        assert.match(panel, /setCustomBulk\(promptOriginVariables\(processOrigin\), 'agent'\)/, 'the run\'s chat variables');
        assert.match(panel, /promptOrigin: this\._promptOrigin\('when-reached', 'next'/, 'Send when reached: next');
        assert.match(panel, /promptOrigin: this\._promptOrigin\('when-reached', next \? 'next' : top \? 'top' : 'end'/, 'the queue buttons: their place');
    });
});
