/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's and the definitions' YAML keys */
/**
 * A queued process that runs from start to end without you (collab_execution 07_cex4, part autonomous-processes):
 * the real queue manager under the vscode stub, the transport a stub that plays every agent — the steps' agents, the
 * judge, the coordinator — through the real tools (tomAi_suggestSubprocess, tomAi_decideGate, tomAi_chooseSubprocess);
 * the automatic ask's runner a stub standing for the ask panel.
 *
 * The fixture process `auto_flow` (category todo-execution, on a group of two todos) passes through every kind of
 * decision:
 *   - a step with a prompt; a repeatable step (`maxIterations: 2`) whose repeat the judge declines;
 *   - a decision step in `user` mode, decided by the judge;
 *   - a loop over the group's two todos (each `todo_one`);
 *   - a step that suggests the subprocess `deep`, which the judge starts; `deep` hands its output back;
 *   - a gate without `decidedBy`, passed by the judge;
 *   - a gate with `userFirst: 1` and `deputy: coordinator`: the automatic ask first, then (the clock advanced) the
 *     coordinator's question as a message item in the quest master's lane, answered there;
 *   - a user-action step answered through the automatic ask.
 *
 *   AUTO-1 it reaches `completed` without Proceed; every move is recorded with who made it (agent, judge, coordinator,
 *          user); the deputies' reasons are in the Q and A journal; `deep`'s output is handed back
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import * as YAML from 'yaml';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261211_07_cex4_auto-')));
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
    auto_flow: { id: 'auto_flow', categories: ['todo-execution'], input: { kind: 'group' }, phases: [
        { id: 'a', steps: [
            { id: 's1', prompt: 'Plan the group.' },
            { id: 's2', prompt: 'Polish.', repeatable: true, maxIterations: 2 },
            { id: 'd1', decision: { mode: 'user', targets: [{ to: 'members', label: 'Go on to the members' }, { to: 's1', label: 'Back to planning' }] } },
            { id: 'members', loop: { over: 'todos', process: 'todo_one' } },
            { id: 'sug', prompt: 'Consider a deeper look.', subprocesses: ['deep'] },
        ], gate: { id: 'g1', prompt: 'Check the group.' } },
        { id: 'b', steps: [{ id: 'fin', prompt: 'Finish.' }], gate: { id: 'g2', prompt: 'Check the finish.', userFirst: 1, deputy: 'coordinator' } },
        { id: 'c', steps: [{ id: 'sign', userAction: true, description: 'Sign the group off.' }] },
    ] },
    todo_one: { id: 'todo_one', categories: ['todo-execution'], input: { kind: 'todo' }, phases: [{ id: 'a', steps: [{ id: 'do', prompt: 'Do ${todo-id}.' }] }] },
    deep: { id: 'deep', outputs: [{ name: 'finding', kind: 'document', value: 'deep/finding.md' }], phases: [{ id: 'a', steps: [{ id: 'look', prompt: 'Deep look.' }] }] },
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
import { ProcessStateStore } from '../../managers/processStateStore.js';
import { PromptQueueManager, type ProcessAskRunner, type QueuedPrompt } from '../../managers/promptQueueManager.js';
import { findTodoById, todoFileFormOf, updateTodo } from '../../managers/questTodoManager.js';
import { runAsQueueItem } from '../../services/userWaits.js';
import type { ProcessAskInput } from '../../services/processAsk.js';
import { CHOOSE_SUBPROCESS_TOOL, DECIDE_GATE_TOOL } from '../gate-judge-tools.js';
import { SUGGEST_SUBPROCESS_TOOL } from '../process-stack-tools.js';
import { AnthropicHandler } from '../../handlers/anthropic-handler.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { positionFromYaml } from '../../utils/processStateYaml.js';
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
    ProcessStateStore.init(context);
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


/** The ask runner stub: each ask recorded with a way to answer it. */
interface OpenStubAsk { item: string; input: ProcessAskInput; answer: (text: string) => void }
const asks: OpenStubAsk[] = [];
const runner: ProcessAskRunner = (item, input) => new Promise<string>((resolve) => { asks.push({ item: item.id, input, answer: resolve }); });
const click = (ask: OpenStubAsk, label: string): void => {
    const choice = ask.input.choices.find((c) => c.label === label)!;
    ask.answer(`The user clicked the choice "${choice.label}" (id ${choice.id}, answer).`);
};
/** The choices a deputy's question lists. */
const choicesIn = (text: string): string[] => text.split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2));
const reasons: string[] = [];

/** The agents: each turn by its text. */
async function agent(text: string): Promise<string> {
    const self = queue().items.find((i) => i.status === 'sending' && (i.expandedText === text || i.originalText === text || text.includes(i.originalText.slice(0, 60))));
    const asSelf = <T>(fn: () => Promise<T>): Promise<T> => runAsQueueItem(self!.id, fn, self!.run ?? 'r1');
    if (/decides for the user\*\*/.test(text) || /Deputy question/.test(text)) {
        assert.ok(self, `the deputy's item is sending: ${text.slice(0, 80)}`);
        if (/which suggested subprocess/.test(text)) {
            reasons.push('deep is worth it');
            return asSelf(async () => String(await CHOOSE_SUBPROCESS_TOOL.execute({ process: 'deep', reason: 'deep is worth it' })));
        }
        const choices = choicesIn(text);
        const choice = choices.find((c) => /^Gate passed/.test(c)) ?? choices.find((c) => /^Go on/.test(c)) ?? choices.find((c) => !/^Repeat/.test(c)) ?? choices[0];
        const reason = /coordinator/.test(text) ? 'the coordinator saw the finish through' : `the judge took ${choice}`;
        reasons.push(reason);
        return asSelf(async () => String(await DECIDE_GATE_TOOL.execute({ choice, reason })));
    }
    // The member's work: the agent completes it (a group process holds at its end while a member is open, groupopen1).
    const member = /\bDo (t\d+)\./.exec(text)?.[1];
    if (member) { updateTodo(QUEST, member, { status: 'completed' }); }
    if (/Consider a deeper look/.test(text)) {
        const r = JSON.parse(String(await asSelf(async () => SUGGEST_SUBPROCESS_TOOL.execute({ suggestions: [{ process: 'deep', reason: 'needs a closer look', followUp: 'go-on' }] }))));
        assert.equal(r.ok, true, JSON.stringify(r));
    }
    return 'done';
}

describe('a queued process that runs on its own', () => {
    test('setup', async () => {
        await ProcessStateStore.ready;
        queue().setDefaultTransport('anthropic', 'sdk');
        queue().setProcessAskRunner(runner);
        // The judge: an item in the asking lane (the step's child) that sends the deputy's question.
        queue().setProcessJudgeHook(async (owner, _position, _choices, question) => {
            const judge = await queue().enqueue({ originalText: question ?? `Judge ${owner.id}`, run: 'r1', runIsExplicit: true, transport: 'anthropic', anthropicProfileId: 'sdk', deferSend: true, initialStatus: 'pending' } as never);
            return judge.id;
        });
        handler.sendMessage = async (opts: Json) => {
            const text = String(opts.userText);
            turns.push(text);
            return { text: await agent(text), turnsUsed: 1, toolCallCount: 0 };
        };
    });

    test('AUTO-1: through every kind of decision without Proceed', async () => {
        fs.writeFileSync(path.join(QDIR, `todos.${QUEST}.todo.yaml`), YAML.stringify({ todos: [
            { id: 'g1', title: 'The group', status: 'group', comprised_of: ['t1', 't2'], description: 'g', priority: 'medium', created: '2026-12-11' },
            { id: 't1', title: 'One', status: 'not-started', description: 't1', priority: 'medium', created: '2026-12-11' },
            { id: 't2', title: 'Two', status: 'not-started', description: 't2', priority: 'medium', created: '2026-12-11' },
        ] }));
        for (const run of ['r1', 'quest-master']) { queue().setRunAutoSend(run, true, 'test'); }
        const item = await queue().enqueue({ originalText: '', process: { id: 'auto_flow', todo: 'g1' }, run: 'r1', runIsExplicit: true, transport: 'anthropic', anthropicProfileId: 'sdk', deferSend: false, initialStatus: 'pending' } as never);
        // Up to the second gate: you have the first minute.
        for (let i = 0; i < 60 && live(item).processProgress?.judge?.status !== 'user-first'; i++) { await settleQueue({ quietMs: 100 }); }
        const state = () => JSON.stringify({ error: live(item).error, warning: (live(item) as Json).warning, status: live(item).status, hold: live(item).processHold, judge: live(item).processProgress?.judge, turns: turns.map((t) => t.slice(0, 50)), at: entryOf('g1', 'auto_flow')?.position });
        assert.equal(live(item).processProgress?.judge?.status, 'user-first', state());
        assert.ok(turns.some((t) => /Plan the group\./.test(t)) && turns.some((t) => /Do t1\./.test(t)) && turns.some((t) => /Do t2\./.test(t)) && turns.some((t) => /Deep look\./.test(t)), state());
        assert.equal(turns.filter((t) => /Polish\./.test(t)).length, 1, 'the judge declined the repeat');
        const firstAsk = asks.find((a) => a.item === item.id)!;
        assert.ok(firstAsk, 'the automatic ask is open for you first');
        assert.match(firstAsk.input.questions[0], /answered by the coordinator in \d+ min unless you answer/);
        // The clock advanced past your minute: the coordinator decides.
        const held = live(item);
        held.processProgress = { ...held.processProgress!, judge: { ...held.processProgress!.judge!, until: new Date(Date.now() - 1000).toISOString() } };
        (queue() as unknown as { _scheduleUserFirst(i: QueuedPrompt, at: number): void })._scheduleUserFirst(held, Date.now());
        for (let i = 0; i < 60 && !asks.some((a) => a.item === item.id && /Sign the group off/.test(a.input.questions[0])); i++) { await settleQueue({ quietMs: 100 }); }
        assert.ok(turns.some((t) => /Deputy question/.test(t) && /the coordinator decides for the user/.test(t)), state());
        assert.ok(queue().items.some((i) => i.run === 'quest-master' && i.agentMessage?.kind === 'deputy-question'), 'the coordinator\'s question went to the quest master\'s lane');
        // The user step: answered through the automatic ask.
        const sign = asks.find((a) => a.item === item.id && /Sign the group off/.test(a.input.questions[0]))!;
        assert.ok(sign, state());
        click(sign, 'Done');
        for (let i = 0; i < 40 && live(item).status !== 'sent'; i++) { await settleQueue({ quietMs: 100 }); }
        assert.equal(live(item).status, 'sent', state());
        const entry = entryOf('g1', 'auto_flow');
        assert.ok(positionFromYaml(entry.position)?.levels[0].completed, 'completed without Proceed');
        const by = ((entry.history ?? []) as Json[]).map((h) => String(h.by ?? ''));
        for (const who of ['agent', 'judge', 'coordinator', 'user']) { assert.ok(by.includes(who), `a move by ${who}: ${by.join(', ')}`); }
        const levels = positionFromYaml(entry.position)!.levels;
        assert.ok(JSON.stringify(levels).includes('deep/finding.md'), 'deep handed its output back');
        const journal = (dir: string): string => fs.readdirSync(dir, { withFileTypes: true }).map((d) => (d.isDirectory() ? journal(path.join(dir, d.name)) : /\.(md|ya?ml)$/.test(d.name) ? fs.readFileSync(path.join(dir, d.name), 'utf8') : '')).join('\n');
        const all = journal(QDIR);
        for (const reason of ['the judge took', 'the coordinator saw the finish through']) { assert.ok(all.includes(reason), `the reason "${reason}" is in the Q and A journal`); }
    });
});
