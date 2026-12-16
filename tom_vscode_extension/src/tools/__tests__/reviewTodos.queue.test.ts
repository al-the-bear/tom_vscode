/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The review todo through the real queue manager (collab_execution 07_cex9; utils/reviewSetting.ts,
 * services/reviewTodos.ts), under the vscode stub with a transport stub that plays the agent.
 *
 *   QRV-1 a GROUP walk whose review is on: the review todo is appended as the group's last member when the walk
 *         starts, once, and walked last in the reviewer's session `reviewer@<run>`; the other members in the run's
 *   QRV-2 a single todo whose review is on: a review stage inside its item after the todo (walkstages1; no item of
 *         its own), as `code_reviewer`, in the reviewer's session, its answer a chip; with the review off none
 *   QRV-3 a group process's loop: the review todo appended when the loop enters the group and walked last in the
 *         reviewer's session; a process whose `settings.review` is `no_review` gets none for a group without its own
 *         value, and the run's own value is back after it
 *   QRV-4 a release todo's group is reviewed by default, its generated wrapper not
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import * as YAML from 'yaml';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261211_07_cex9_queue-')));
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

/** The processes of the sandbox: a todo process, a group process walking its todos, one switching the automatic merge off. */
const PROCESSES: Record<string, unknown> = {
    todo_any: { id: 'todo_any', categories: ['todo-execution'], input: { kind: 'todo' }, phases: [{ id: 'a', steps: [{ id: 's1', prompt: 'Any for ${todo-id} in ${branchWorktrees}.' }] }] },
    group_any: { id: 'group_any', categories: ['todo-execution'], input: { kind: 'group' }, phases: [{ id: 'a', steps: [{ id: 'todos', loop: { over: 'todos', process: 'todo_any' } }] }] },
    group_own_review: {
        id: 'group_own_review', categories: ['todo-execution'], input: { kind: 'group' }, settings: { review: 'no_review' },
        phases: [{ id: 'a', steps: [{ id: 'todos', loop: { over: 'todos', process: 'todo_any' } }] }],
    },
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
import { registerRevisioningModeVariables } from '../revisioning-mode-tools.js';
import { updateTodo } from '../../managers/questTodoManager.js';
import { AnthropicHandler } from '../../handlers/anthropic-handler.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { currentQueueRole } from '../../services/queueRoleContext.js';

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
    registerRevisioningModeVariables(context);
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
const sessions: string[] = [];
const roles: string[] = [];
handler.sendMessage = async (opts: Json) => {
    turns.push(String(opts.userText));
    sessions.push(String(opts.sessionKey ?? ''));
    roles.push(String(currentQueueRole()?.itemRole ?? ''));
    return { text: await script(String(opts.userText), turns.length), turnsUsed: 1, toolCallCount: 0 };
};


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
    sessions.length = 0;
    roles.length = 0;
}
async function runLane(ms = 600, run = 'r1'): Promise<void> {
    queue().setRunAutoSend(run, true, 'test');
    await wait(ms);
}
const enqueue = (opts: Record<string, unknown>): Promise<QueuedPrompt> =>
    queue().enqueue({ run: 'r1', runIsExplicit: true, transport: 'anthropic', anthropicProfileId: 'sdk', deferSend: true, initialStatus: 'pending', ...opts } as never);

/** The agent completes the todo a prompt names (its record's `id:`, or a process step's `Any for <id>`). */
function completeNamed(text: string): void {
    const id = /^id: (\S+)$/m.exec(text)?.[1] ?? /^Any for (\S+?)[ .]/.exec(text)?.[1];
    if (id) { try { updateTodo(QUEST, id, { status: 'completed' }); } catch { /* not a todo of the quest */ } }
}
const agent = (text: string): string => { completeNamed(text); return 'done'; };


const todoOf = (id: string): Json => (YAML.parse(fs.readFileSync(path.join(QDIR, `todos.${QUEST}.todo.yaml`), 'utf8')).todos as Json[]).find((t) => t.id === id);
const membersOf = (id: string): string[] => todoOf(id)?.comprised_of ?? [];
const sessionOf = (prefix: string): string | undefined => sessions[turns.findIndex((t) => t.startsWith(prefix))];

describe('the review todo in the queue', () => {
    test('setup', () => {
        queue().setDefaultTransport('anthropic', 'sdk');
    });

    test('QRV-1: a GROUP walk', async () => {
        reset();
        script = agent;
        writeTodos([
            { id: 'g1', title: 'G1', status: 'group', review: 'review', comprised_of: ['t1', 't2'] },
            { id: 't1', status: 'not-started' }, { id: 't2', status: 'not-started' },
        ]);
        await enqueue({ originalText: 'Do ${repeatTodoId}', repeatCount: 'group:q1/g1', processChoice: 'none', workType: 'none' });
        await runLane(4000);
        const members = membersOf('g1');
        assert.equal(members.length, 3, JSON.stringify(members));
        const review = members[2];
        assert.match(review, /^t3_[a-zäñößü]{4}-review1-g1$/);
        assert.deepEqual([todoOf(review).review_round, todoOf(review).role, todoOf(review).tags], [1, 'code_reviewer', ['review']]);
        const work = turns.filter((t) => t.startsWith('Do '));
        assert.deepEqual(work.map((t) => t.split('\n')[0]), ['Do t1', 'Do t2', `Do ${review}`], JSON.stringify(turns));
        assert.equal(sessionOf(`Do ${review}`), 'reviewer@r1', 'the review todo in the reviewer\'s session');
        assert.equal(sessionOf('Do t1'), 'default@r1', 'the members in the run\'s');
        assert.ok(fs.existsSync(path.join(SANDBOX, 'storage')), 'storage');
        // Walked again: the review todo is there (completed by the agent) — a new walk adds the next round only after
        // a review, which 07_cex10's verdict files; an open one is never added twice.
        reset();
        script = () => 'done';
        writeTodos([
            { id: 'g1', title: 'G1', status: 'group', review: 'review', comprised_of: ['t1', 't2', 'rv'] },
            { id: 't1', status: 'completed' }, { id: 't2', status: 'not-started' }, { id: 'rv', status: 'not-started', review_round: 1, tags: ['review'] },
        ]);
        await enqueue({ originalText: 'Do ${repeatTodoId}', repeatCount: 'group:q1/g1', processChoice: 'none', workType: 'none' });
        await runLane(1500);
        assert.deepEqual(membersOf('g1'), ['t1', 't2', 'rv'], 'an open review todo: none added');
    });

    test('QRV-2: a single todo', async () => {
        reset();
        script = agent;
        writeTodos([{ id: 's1', status: 'not-started', review: 'review' }, { id: 's2', status: 'not-started' }]);
        const single = await enqueue({ originalText: 'Do s1', repeatCount: 'todo:q1/s1', processChoice: 'none', workType: 'none' });
        await runLane(3000);
        assert.deepEqual(queue().items.map((i) => i.id), [single.id], 'no review item of its own');
        assert.equal(turns.length, 2, JSON.stringify(turns));
        assert.ok(turns[0].startsWith('Do s1') && turns[1].startsWith('**Review** — the todo s1'), 'the todo, then its review');
        const done = queue().getById(single.id)!;
        assert.equal(done.status, 'sent');
        const stage = done.walkStageRuns?.find((r) => r.kind === 'review');
        assert.ok(stage, JSON.stringify(done.walkStageRuns));
        assert.deepEqual([stage!.role, stage!.session, stage!.answerText, !!stage!.answeredAt], ['code_reviewer', 'reviewer@r1', 'done', true]);
        assert.match(stage!.text, /review: on, from the todo/);
        assert.equal(sessionOf('**Review**'), 'reviewer@r1');
        assert.equal(roles[turns.findIndex((t) => t.startsWith('**Review**'))], 'code_reviewer', 'as the reviewer');
        assert.equal(sessionOf('Do s1'), 'default@r1', 'the todo in the run\'s session');
        reset();
        script = agent;
        await enqueue({ originalText: 'Do s2', repeatCount: 'todo:q1/s2', processChoice: 'none', workType: 'none' });
        await runLane(2000);
        assert.equal(turns.filter((t) => t.startsWith('**Review**')).length, 0, 'review off: no review');
        assert.equal(queue().items[0].walkStageRuns, undefined);
    });

    test('QRV-3: a group process\'s loop', async () => {
        reset();
        script = agent;
        writeTodos([
            { id: 'pg', title: 'PG', status: 'group', review: 'review', comprised_of: ['p1'] },
            { id: 'p1', status: 'not-started' },
        ]);
        await enqueue({ originalText: 'Group', repeatCount: 'group:q1/pg', processChoice: 'explicit', workType: 'group_any' });
        await runLane(4000);
        const members = membersOf('pg');
        assert.equal(members.length, 2, JSON.stringify(members));
        assert.match(members[1], /^p2_[a-zäñößü]{4}-review1-pg$/);
        assert.ok(turns.some((t) => t.startsWith(`Any for ${members[1]}`)), `the loop walks it last: ${JSON.stringify(turns)}`);
        assert.equal(sessionOf(`Any for ${members[1]}`), 'reviewer@r1');
        assert.equal(sessionOf('Any for p1'), 'default@r1');
        // A process switching the review off: the group without a value of its own gets none.
        reset();
        script = agent;
        queue().setRunQueueSettings('r1', { review: 'review' } as never);
        try {
            writeTodos([{ id: 'og', title: 'OG', status: 'group', comprised_of: ['o1'] }, { id: 'o1', status: 'not-started' }]);
            await enqueue({ originalText: 'Group', repeatCount: 'group:q1/og', processChoice: 'explicit', workType: 'group_own_review' });
            await runLane(3500);
            assert.deepEqual(membersOf('og'), ['o1'], 'the process\'s no_review over the run\'s review');
            assert.equal(queue().runQueueSettings('r1').review, 'review', 'the run\'s own value stays');
        } finally {
            queue().setRunQueueSettings('r1', { review: undefined } as never);
        }
    });

    test('QRV-4: a release todo\'s group, and a generated wrapper', async () => {
        reset();
        script = agent;
        writeTodos([
            { id: 'rel', title: 'Release', status: 'group', group_kind: 'release', release: 'app@1.0.0', comprised_of: ['rg', 'wg'] },
            { id: 'rg', title: 'RG', status: 'group', comprised_of: ['r1t'] }, { id: 'r1t', status: 'not-started' },
            { id: 'wg', title: 'WG', status: 'group', generated: true, comprised_of: ['w1t'] }, { id: 'w1t', status: 'not-started' },
        ]);
        await enqueue({ originalText: 'Do ${repeatTodoId}', repeatCount: 'group:q1/rg', processChoice: 'none', workType: 'none' });
        await enqueue({ originalText: 'Do ${repeatTodoId}', repeatCount: 'group:q1/wg', processChoice: 'none', workType: 'none' });
        await runLane(4000);
        assert.equal(membersOf('rg').length, 2, `reviewed by default: ${JSON.stringify(membersOf('rg'))}`);
        assert.deepEqual(membersOf('wg'), ['w1t'], 'a generated wrapper: not reviewed');
    });
});
