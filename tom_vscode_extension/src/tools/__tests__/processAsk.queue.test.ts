/**
 * Queued processes that run on their own (collab_execution 05_cex4) through the real queue manager under the vscode
 * stub; the transport is a stub that plays the agent, the judge answers through the process tools' live deps, and
 * the automatic ask's runner is a stub standing for the ask panel of this or another window.
 *
 *   QAUTO-1 auto-proceed: a process item moves on after each answer; a gate decided by the judge goes on without you;
 *           a gate decided by you opens the automatic ask (a process-ask record on the item and in its entry file,
 *           the gate's options as choices, nothing preselected, no prompts beside Send answers) and the lane waits
 *   QAUTO-2 the answer (from another window: the stubbed runner) takes the option, the item goes on to the end; every
 *           move in the todo's entry names who made it (agent, judge, user)
 *   QAUTO-3 an answer that names no option asks again; a decision taken elsewhere closes the ask, its late answer is
 *           ignored
 *   QAUTO-4 a reload with the ask open: the record survives in the entry file, the new window opens the ask again
 *           and its answer is taken
 */

/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import * as YAML from 'yaml';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261210_05_cex4_ask-')));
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
    two_gates: { id: 'two_gates', categories: ['todo-execution'], input: { kind: 'todo' }, phases: [
        { id: 'a', steps: [{ id: 's1', prompt: 'Work.' }], gate: { id: 'g1', decidedBy: 'agent' } },
        { id: 'b', steps: [{ id: 't1', prompt: 'Review.' }], gate: { id: 'g2', decidedBy: 'user' } },
        { id: 'c', steps: [{ id: 'u', prompt: 'Ship.' }] },
    ] },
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
import { PromptQueueManager, type ProcessAskRunner, type QueuedPrompt } from '../../managers/promptQueueManager.js';
import { findTodoById, todoFileFormOf } from '../../managers/questTodoManager.js';
import { liveTodoProcessModeDeps } from '../todoProcessMode.js';
import { runAsQueueItem } from '../../services/userWaits.js';
import type { ProcessAskInput } from '../../services/processAsk.js';
import { AnthropicHandler } from '../../handlers/anthropic-handler.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { positionFromYaml } from '../../utils/processStateYaml.js';
import { runLane, settleQueue, wait } from './_queueWait.js';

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
let script: (text: string, n: number) => Promise<string> | string = () => 'done';
handler.sendMessage = async (opts: Json) => {
    turns.push(String(opts.userText));
    return { text: await script(String(opts.userText), turns.length), turnsUsed: 1, toolCallCount: 0 };
};
const live = (item: QueuedPrompt): QueuedPrompt => queue().getById(item.id) as QueuedPrompt;
const entryOf = (todo: string, process: string): Json => (todoFileFormOf(findTodoById(QUEST, todo))?.processes ?? []).find((e: Json) => e.process === process);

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
async function processItem(todo: string, process = 'todo_main', opts: Record<string, unknown> = {}): Promise<QueuedPrompt> {
    return queue().enqueue({ originalText: '', process: { id: process, todo }, run: 'r1', runIsExplicit: true, transport: 'anthropic', anthropicProfileId: 'sdk', deferSend: true, initialStatus: 'pending', ...opts } as never);
}


/** The ask runner stub: each ask recorded with a way to answer it (a click on an option, or any text). */
interface OpenStubAsk { item: string; input: ProcessAskInput; answer: (text: string) => void }
const asks: OpenStubAsk[] = [];
const runner: ProcessAskRunner = (item, input) => new Promise<string>((resolve) => { asks.push({ item: item.id, input, answer: resolve }); });
const click = (ask: OpenStubAsk, label: string): void => {
    const choice = ask.input.choices.find((c) => c.label === label)!;
    ask.answer(`The user clicked the choice "${choice.label}" (id ${choice.id}, answer).`);
};
const moves = (todo: string): Array<[string, string]> => ((entryOf(todo, 'two_gates')?.history ?? []) as Json[])
    .filter((h) => h.by).map((h) => [String(h.by), (positionFromYaml(h.position)?.levels ?? []).map((l) => `${l.phase}/${l.step}`).join('>')]);

describe('queued processes that run on their own', () => {
    test('setup', () => {
        queue().setDefaultTransport('anthropic', 'sdk');
        queue().setProcessAskRunner(runner);
        // The judge of an agent-decided gate: an item in the lane whose turn decides through the process tools.
        queue().setProcessJudgeHook(async (owner) => {
            const judge = await queue().enqueue({ originalText: `Judge ${owner.id}`, run: 'r1', runIsExplicit: true, transport: 'anthropic', anthropicProfileId: 'sdk', deferSend: true, initialStatus: 'pending' } as never);
            return judge.id;
        });
    });

    test('QAUTO-1: auto-proceed, the judge, the automatic ask', async () => {
        reset();
        asks.length = 0;
        writeTodos([{ id: 't1', status: 'not-started' }]);
        const item = await processItem('t1', 'two_gates');
        script = async (text) => {
            const m = /^Judge (\S+)/.exec(text);
            if (m) {
                const judge = queue().items.find((i) => i.originalText === text)!;
                const r = await runAsQueueItem(judge.id, async () => liveTodoProcessModeDeps()!.decide(m[1], 'gate-passed'), 'r1');
                assert.equal(r.ok, true, JSON.stringify(r));
            }
            return 'done';
        };
        await runLane();
        assert.ok(turns.includes('Work.') || turns.some((t) => /Work\./.test(t)), JSON.stringify(turns));
        assert.ok(turns.some((t) => /Review\./.test(t)), 'the judged gate let it go on without you');
        assert.equal(turns.some((t) => /Ship\./.test(t)), false, 'the user\'s gate holds');
        assert.deepEqual([live(item).status, live(item).processHold?.kind], ['todo-blocked', 'ask-user']);
        assert.equal(asks.length, 1, 'the extension asked itself');
        const ask = asks[0];
        assert.equal(ask.item, item.id);
        assert.match(ask.input.title, new RegExp(`two_gates on t1 \\(item ${item.id}\\)`));
        assert.ok(ask.input.choices.length >= 2 && ask.input.choices.every((c) => c.kind === 'answer' && !c.selected && !(c as Json).edit), 'its options, nothing chosen for you');
        assert.equal((ask.input as Json).prompts, undefined, 'no hand-over prompts');
        assert.equal(live(item).openAsk?.tool, 'process-ask');
        (queue() as unknown as { persist(): void }).persist();
        const file = fs.readdirSync(path.join(WS, '_ai', 'queue')).map((f) => path.join(WS, '_ai', 'queue', f)).find((f) => new RegExp(`^\\s*id: ['"]?${item.id}['"]?$`, 'm').test(fs.readFileSync(f, 'utf8')))!;
        assert.match(fs.readFileSync(file, 'utf8'), /tool: process-ask/);
        await queue().sendNext();
        await settleQueue({ quietMs: 100 });
        assert.equal(live(item).status, 'todo-blocked', 'the lane waits for the ask');
    });

    test('QAUTO-2: the answer from another window takes the option', async () => {
        const item = queue().items.find((i) => i.process?.id === 'two_gates')!;
        const options = asks[0].input.choices.map((c) => c.label);
        click(asks[0], options[0]);
        await settleQueue();
        assert.ok(turns.some((t) => /Ship\./.test(t)), JSON.stringify({ turns, status: live(item).status, hold: live(item).processHold }));
        assert.equal(live(item).status, 'sent');
        assert.equal(live(item).openAsk, undefined, 'the record goes with the answer');
        const by = moves('t1');
        assert.ok(by.some(([b]) => b === 'agent'), JSON.stringify(by));
        assert.deepEqual(by.filter(([b]) => b !== 'agent').map(([b]) => b), ['judge', 'user'], 'the judge decided g1, you g2');
    });

    test('QAUTO-3: no option asks again; decided elsewhere closes the ask', async () => {
        reset();
        asks.length = 0;
        writeTodos([{ id: 't2', status: 'not-started' }]);
        const item = await processItem('t2', 'two_gates');
        script = async (text) => {
            const m = /^Judge (\S+)/.exec(text);
            if (m) {
                const judge = queue().items.find((i) => i.originalText === text)!;
                await runAsQueueItem(judge.id, async () => liveTodoProcessModeDeps()!.decide(m[1], 'gate-passed'), 'r1');
            }
            return 'done';
        };
        await runLane();
        assert.equal(asks.length, 1);
        asks[0].answer('The answers, numbered like the questions:\n1. I am not sure yet');
        await settleQueue({ quietMs: 100 });
        assert.equal(asks.length, 2, 'asked again');
        assert.equal(live(item).status, 'todo-blocked');
        const decided = queue().decideProcessItem(item.id, asks[1].input.choices[0].label, 'agent');
        assert.equal(decided.ok, true);
        assert.equal(live(item).openAsk, undefined, 'the ask closes');
        click(asks[1], asks[1].input.choices[1].label);
        await settleQueue();
        assert.equal(asks.length, 2, 'the late answer is ignored');
        assert.deepEqual(moves('t2').filter(([b]) => b !== 'agent').map(([b]) => b), ['judge'], 'g2 decided by the agent, no user move');
    });

    test('QAUTO-4: a reload with the ask open', async () => {
        reset();
        asks.length = 0;
        writeTodos([{ id: 't3', status: 'not-started' }]);
        const item = await processItem('t3', 'two_gates');
        script = async (text) => {
            const m = /^Judge (\S+)/.exec(text);
            if (m) {
                const judge = queue().items.find((i) => i.originalText === text)!;
                await runAsQueueItem(judge.id, async () => liveTodoProcessModeDeps()!.decide(m[1], 'gate-passed'), 'r1');
            }
            return 'done';
        };
        await runLane();
        assert.equal(asks.length, 1);
        const before = asks[0];
        // The reload: the window's runner goes, its open asks with it; the new window installs its runner.
        queue().setProcessAskRunner(undefined);
        (queue() as unknown as { _processAsksOpen: Set<string> })._processAsksOpen.clear();
        assert.equal(live(item).openAsk?.tool, 'process-ask', 'the record survives');
        queue().setProcessAskRunner(runner);
        assert.equal(asks.length, 2, 'the ask is opened again');
        assert.deepEqual(asks[1].input, before.input);
        click(asks[1], asks[1].input.choices[0].label);
        await settleQueue();
        assert.ok(turns.some((t) => /Ship\./.test(t)));
        assert.equal(live(item).status, 'sent');
        before.answer('The user clicked the choice "x" (id option-2, answer).');
        // A fixed wait on purpose: the check after it is that something does NOT happen in this time.
        await wait(100);
        assert.equal(live(item).status, 'sent', 'the old window\'s answer changes nothing');
    });
});
