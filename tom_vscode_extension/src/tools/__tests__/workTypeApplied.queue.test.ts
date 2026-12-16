/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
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
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261209_05_cex3_worktype-')));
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
    prompt_qa: { id: 'prompt_qa', categories: ['queued-prompt-execution'], input: { kind: 'prompt' }, phases: [{ id: 'a', steps: [{ id: 'check', prompt: 'QA check of the prompt.' }] }] },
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
import { findTodoById } from '../../managers/questTodoManager.js';
import { AnthropicHandler } from '../../handlers/anthropic-handler.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';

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

/** Write the quest's todo file. */
function writeTodos(todos: Array<Record<string, unknown>>): void {
    fs.writeFileSync(path.join(QDIR, `todos.${QUEST}.todo.yaml`), YAML.stringify({ todos: todos.map((t) => ({ description: `do ${String(t.id)}`, priority: 'medium', created: '2026-12-09', ...t })) }));
}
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
/** Every todo id in the quest's session todo lists on this machine. */
function sessionTodoIds(): string[] {
    const ids: string[] = [];
    const walk = (dir: string): void => {
        if (!fs.existsSync(dir)) { return; }
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) { walk(p); } else if (e.name === 'session-todos.todo.yaml') {
                ids.push(...((YAML.parse(fs.readFileSync(p, 'utf8')) as Json)?.todos ?? []).map((t: Json) => String(t.id)));
            }
        }
    };
    walk(path.join(QDIR, 'history'));
    return ids;
}
const enqueue = (opts: Record<string, unknown>): Promise<QueuedPrompt> =>
    queue().enqueue({ run: 'r1', runIsExplicit: true, transport: 'anthropic', anthropicProfileId: 'sdk', deferSend: true, initialStatus: 'pending', ...opts } as never);


describe('the work type at an item\'s start', () => {
    test('setup', () => {
        queue().setDefaultTransport('anthropic', 'sdk');
        queue().setRunQueueSettings('r1', { workType: { todo: 'todo_main', queuedPrompt: 'prompt_qa' } });
    });

    test('WTA-1: a TODO item runs as a process item', async () => {
        reset();
        writeTodos([{ id: 't1', title: 'Todo one', status: 'not-started' }]);
        const item = await enqueue({ originalText: 'Do ${repeatTodoId}', repeatCount: 'todo:q1/t1' });
        await runLane();
        assert.deepEqual(turns.map((t) => /(One|Two) for t1/.exec(t)?.[0]), ['One for t1', 'Two for t1'], JSON.stringify(turns));
        assert.equal(live(item).workTypeApplied, 'todo_main');
        assert.deepEqual(live(item).process, { id: 'todo_main', todo: 'q1/t1' });
        assert.equal(live(item).status, 'sent');
    });

    test('WTA-2: a queued prompt runs through the queued-prompt process on a prompt todo', async () => {
        reset();
        writeTodos([{ id: 't1', status: 'not-started' }]);
        let during: string[] = [];
        script = () => { during = sessionTodoIds(); return 'checked'; };
        const item = await enqueue({ originalText: 'Refactor the parser' });
        await runLane();
        assert.equal(turns.length, 1, JSON.stringify(turns));
        assert.match(turns[0], /QA check of the prompt\./);
        assert.match(turns[0], /Refactor the parser/, 'the prompt is the process\'s input');
        assert.equal(live(item).workTypeApplied, 'prompt_qa');
        assert.match(live(item).process?.todo ?? '', /^q1\/prompt_/);
        assert.equal(during.filter((id) => id.startsWith('prompt_')).length, 1, 'in the session todo list while it runs');
        assert.equal(findTodoById(QUEST, live(item).process!.todo.slice(3)), undefined, 'never in the quest\'s todo files');
        assert.deepEqual(sessionTodoIds().filter((id) => id.startsWith('prompt_')), [], 'erased once processed');
        assert.equal(live(item).status, 'sent');
    });

    test('WTA-3: a pin', async () => {
        reset();
        const plain = await enqueue({ originalText: 'Just do it', workType: 'none' });
        await runLane();
        assert.equal(turns.length, 1);
        assert.match(turns[0], /Just do it/);
        assert.doesNotMatch(turns[0], /The prompt to work on/, 'not through the run\'s queued-prompt process');
        assert.equal(live(plain).workTypeApplied, 'none');
        assert.equal(live(plain).process, undefined);
    });

    test('WTA-4: an invalid work type', async () => {
        reset();
        writeTodos([{ id: 't1', status: 'not-started' }]);
        queue().setRunQueueSettings('r1', { workType: { todo: 'gone', queuedPrompt: 'prompt_qa' } });
        const item = await enqueue({ originalText: 'Do ${repeatTodoId}', repeatCount: 'todo:q1/t1' });
        await runLane();
        queue().setRunQueueSettings('r1', { workType: { todo: 'todo_main', queuedPrompt: 'prompt_qa' } });
        assert.equal(turns.length, 0);
        assert.equal(live(item).status, 'error');
        assert.match(String(live(item).error ?? ''), /gone/);
    });

    test('WTA-5: the default lane', async () => {
        reset();
        queue().setRunQueueSettings('default', { workType: { queuedPrompt: 'prompt_qa' } });
        const item = await enqueue({ originalText: 'Plain prompt', run: 'default' });
        await runLane(600, 'default');
        queue().setRunQueueSettings('default', { workType: undefined });
        assert.equal(turns.length, 1);
        assert.match(turns[0], /Plain prompt/);
        assert.equal(live(item).process, undefined);
        assert.equal(live(item).workTypeApplied, undefined);
    });

    test('WTA-6: the header line and the pin', async () => {
        reset();
        writeTodos([{ id: 't1', status: 'not-started' }]);
        const item = await enqueue({ originalText: 'Do ${repeatTodoId}', repeatCount: 'todo:q1/t1', initialStatus: 'staged' });
        assert.equal(queue().workTypeLineOf(live(item)), 'work type: todo_main (run)');
        assert.equal(queue().updateItemWorkType(item.id, 'none'), true);
        assert.equal(queue().workTypeLineOf(live(item)), 'work type: none (pin)');
        (queue() as unknown as { persist(): void }).persist();
        assert.equal(live(item).workType, 'none');
        assert.equal(queue().updateItemWorkType(item.id, ''), true);
        assert.equal(live(item).workType, undefined);
    });
});
