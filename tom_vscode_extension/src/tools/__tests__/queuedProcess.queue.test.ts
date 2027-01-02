/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The process item (collab_execution 04_cex4: utils/processItem.ts, services/queuedProcessService.ts) through the real
 * queue manager under the vscode stub; the transport is a stub that plays the agent.
 *
 *   QPI-1 start and end: the todo's `processes` entry is written at the first position marked `queuedBy: <item>`,
 *         each step's prompt is sent with the todo's fields, the entry moves after every answer, and at the end it
 *         keeps its completed position without the mark; the item is sent, its progress counts the prompts
 *   QPI-2 the `default` lane runs no process: the item is refused, naming the other lanes; a process that does not
 *         fit its todo (a todo process on a group) is refused
 *   QPI-3 two process items in one lane run one after the other; run-busy: the todo's process driven by another open
 *         item holds the item (`process-hold` run-busy) until that item is gone, then it takes the process over
 *   QPI-4 a stale `queuedBy` (no queue item of that id) is cleared at window start
 *   QPI-5 a child: an item a prompt queues without a position runs before the next prompt (the slot); with an explicit
 *         position it is an ordinary item and runs after the process; a message runs in the slot too
 *   QPI-6 a user-decided gate holds the item (ask-user) until the decision is taken (decideProcessItem)
 *   QPI-7 Abort: the entry the item created is removed; one it continued goes back to where it was; removing a
 *         started process item aborts it the same way
 *   QPI-8 resuming from the todo's entry: an item whose own progress is lost continues at the entry's position
 *   QPI-9 the run controls: paused after the running prompt (auto-send off), the item holds in `sending` at the next
 *         position and goes on when the run resumes
 *   QPI-10 a loop over a group's todos runs each member's process as a nested level of the group's entry
 *   QPI-11 a manual GROUP item in the default lane walks as before
 *   QPI-12 (qslotloop1) a second process item of the lane queued as a message while the first runs (two quest-keeper
 *          what-changed prompts back to back): the first never steps aside for it (it would be held run-busy at once
 *          and sent straight back), both run to the end in order, the first's history has no "between prompts" record
 *   QPW-1 a single todo through a group process: a wrapper `auto_<date code>-<todo>` is filed around it in its file
 *         (generated, not reviewed, its one member), the item runs on it (`process.wraps` the todo), the member's
 *         process nested; `todogroup-pseudo` true and the todo count 1 for the conditions; at the end the wrapper is
 *         completed with its member and archived with it
 *   QPW-2 a group queued directly runs without a wrapper (two levels: group → todo), `todogroup-pseudo` false
 *   QPW-3 a release-todo process is refused for a plain group or todo: no release todo is generated
 *   QPW-4 removed before its first prompt: the wrapper goes to the -deleted sibling, its member taken out; removed
 *         after it: the member stays, the wrapper is cancelled
 *   QPS-1 the settings of its process apply at run level while the item runs — a fixture switch's mechanism (review)
 *         and the what-changed triggers (whatChanged.finishedTodo off in that run only); the lease switch (its
 *         mechanism the queue's, 06_cex5); the header line; each apply and restore in the notification log; restored at
 *         the end
 *   QPS-2 restored when the item is aborted and when it is removed; re-applied on reload from the items still open,
 *         dropped from an item that ended
 *   QPW-5 a todo already in a group is wrapped for the run only, its group unchanged; a todo completed before the
 *         start ends the item without prompts and without a wrapper
 *   QPW-6 the wrapper takes over the todo's review flag (08_cex14): `review: review` gets the built-in review todo as
 *         the wrapper's last member, walked last; a todo without a flag (no run or quest setting) gets none
 *   QPD-1 (dpvsx1) a Tom Deploy process — category `deployment`, or `x-deployment` as the generated ones carry it —
 *         with input todo: its process item staged on a todo in a lane `deploy-…` or another lane is accepted (a
 *         group refused) and runs there; the Prompt Queue shows neither item; it is no todo work type (the store's
 *         lists: deploymentCategory.queue.test.ts)
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import * as YAML from 'yaml';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261209_04_cex4_queue-')));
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
    gated: { id: 'gated', categories: ['todo-execution'], input: { kind: 'todo' }, phases: [
        { id: 'a', steps: [{ id: 's1', prompt: 'Work.' }], gate: { id: 'g', prompt: 'Check.', decidedBy: 'user' } },
        { id: 'b', steps: [{ id: 't', prompt: 'Ship.' }] },
    ] },
    group_main: { id: 'group_main', categories: ['todo-execution'], input: { kind: 'group' }, phases: [{ id: 'a', steps: [{ id: 'todos', loop: { over: 'todos', process: 'todo_main' } }] }] },
    set_proc: { id: 'set_proc', categories: ['todo-execution'], input: { kind: 'todo' }, settings: { review: 'no_review', leases: 'off', whatChanged: { finishedTodo: false } }, phases: [{ id: 'a', steps: [{ id: 's1', prompt: 'Set one ${todo-id}.' }, { id: 's2', prompt: 'Set two ${todo-id}.' }] }] },
    phase_main: { id: 'phase_main', categories: ['todo-execution'], input: { kind: 'release-todo' }, phases: [{ id: 'a', steps: [{ id: 'groups', loop: { over: 'groups', process: 'group_main' } }] }] },
    // Tom Deploy's processes (dpvsx1): a generated one still on `x-deployment`, a hand-made one on `deployment`.
    'deploy_setup_fake-deployment': { id: 'deploy_setup_fake-deployment', categories: ['x-deployment'], input: { kind: 'todo' }, phases: [{ id: 'a', steps: [{ id: 's1', prompt: 'Set up ${todo-id}.' }] }] },
    deploy_release: { id: 'deploy_release', categories: ['deployment'], input: { kind: 'todo' }, phases: [{ id: 'a', steps: [{ id: 's1', prompt: 'Release ${todo-id}.' }] }] },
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
import { archiveTodos, findTodoById, readAllTodos, updateTodo } from '../../managers/questTodoManager.js';
import { ALL_TODO_FILES } from '../../utils/todoArchiveNames.js';
import { processSettingsRuntime } from '../../services/processSettingsRuntime.js';
import { WHAT_CHANGED_APPLIER, whatChangedSettings } from '../../handlers/whatChangedLive.js';
import { readNotificationEvents, configureNotificationLog } from '../../services/notificationLog.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { positionFromYaml } from '../../utils/processStateYaml.js';
import { runLane, settleQueue, wait } from './_queueWait.js';
import { queueShowsItem } from '../../handlers/queueEditor-handler.js';
import { workTypeInvalid } from '../../utils/workType.js';
import { validateProcessDefinition, type ProcessDefinition } from '../../utils/processDefinition.js';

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
const entryOf = (todo: string, process: string): Json => (findTodoById(QUEST, todo)?.processes ?? []).find((e: Json) => e.process === process);
const stackOf = (todo: string, process: string) => {
    const e = entryOf(todo, process);
    return e ? positionFromYaml(e.position) : undefined;
};
const where = (todo: string, process: string): string => {
    const s = stackOf(todo, process);
    if (!s) { return 'none'; }
    return s.levels.map((l) => `${l.process}:${l.phase}/${l.step}${l.decision ? ' (decision)' : ''}${l.completed ? ' (completed)' : ''}`).join(' > ');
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
}
async function processItem(todo: string, process = 'todo_main', opts: Record<string, unknown> = {}): Promise<QueuedPrompt> {
    return queue().enqueue({ originalText: '', process: { id: process, todo }, run: 'r1', runIsExplicit: true, transport: 'anthropic', anthropicProfileId: 'sdk', deferSend: true, initialStatus: 'pending', ...opts } as never);
}

describe('the process item', () => {
    test('setup', () => {
        queue().setDefaultTransport('anthropic', 'sdk');
    });

    test('QPI-1: start and end', async () => {
        reset();
        writeTodos([{ id: 't1', title: 'Todo one', status: 'not-started' }]);
        const item = await processItem('t1');
        assert.equal(live(item).originalText, '', 'the main prompt text stays empty');
        const seen: string[] = [];
        script = () => { seen.push(`${where('t1', 'todo_main')} by ${stackOf('t1', 'todo_main')?.queuedBy === item.id ? 'the item' : '?'}`); return 'ok'; };
        await runLane();
        assert.equal(turns.length, 2);
        assert.match(turns[0], /One for t1\./, 'the step\'s prompt with the todo\'s field');
        assert.match(turns[1], /Two for t1\./);
        assert.deepEqual(seen, ['todo_main:a/s1 by the item', 'todo_main:a/s2 by the item'], 'the entry moves after every answer, marked by the item');
        assert.equal(where('t1', 'todo_main'), 'todo_main:a/s2 (completed)');
        assert.equal(stackOf('t1', 'todo_main')?.queuedBy, undefined, 'the mark is gone at the end');
        assert.equal(entryOf('t1', 'todo_main').run, 'r1', 'the entry names its lane');
        assert.equal(live(item).status, 'sent');
        assert.deepEqual([live(item).processProgress?.status, live(item).processProgress?.prompts], ['finished', 2]);
    });

    test('QPI-2: refusals', async () => {
        reset();
        writeTodos([{ id: 't1', status: 'not-started' }, { id: 'g1', status: 'group', comprised_of: ['t1'] }]);
        await assert.rejects(processItem('t1', 'todo_main', { run: 'default' }), /the lane "default" runs no process/);
        await assert.rejects(processItem('g1'), /works on a todo, but g1 is a group/);
        await assert.rejects(processItem('nope'), /no todo "nope"/);
        await assert.rejects(processItem('t1', 'missing'), /no process "missing"/);
        assert.equal(queue().items.length, 0);
    });

    test('QPI-3: two process items in one lane; run-busy', async () => {
        reset();
        writeTodos([{ id: 't1', status: 'not-started' }, { id: 't2', status: 'not-started' }]);
        await processItem('t1');
        await processItem('t2');
        await runLane();
        assert.deepEqual(turns.map((t) => /(One|Two) for (t\d)/.exec(t)!.slice(1).join(' ')), ['One t1', 'Two t1', 'One t2', 'Two t2'], 'one after the other');

        reset();
        writeTodos([{ id: 't1', status: 'not-started' }]);
        const other = await queue().enqueue({ originalText: 'other', run: 'r1', runIsExplicit: true, deferSend: true, initialStatus: 'staged' } as never);
        updateTodo(QUEST, 't1', { processes: [{ process: 'todo_main', run: 'r1', position: { levels: [{ process: 'todo_main', phase: 'a', phaseIteration: 1, step: 's2', stepIteration: 1, substep: '', substepIteration: 1 }], queuedBy: other.id } }] } as never);
        const item = await processItem('t1');
        await runLane();
        assert.equal(turns.length, 0, 'nothing is sent');
        assert.equal(live(item).status, 'todo-blocked');
        assert.equal(live(item).processHold?.kind, 'run-busy');
        assert.match(live(item).processHold!.text, new RegExp(`driven by the item ${other.id}`));
        queue().remove(other.id);
        await queue().sendNext();
        await settleQueue();
        assert.deepEqual(turns.map((t) => /(One|Two) for/.exec(t)![1]), ['Two'], 'taken over where the process stood');
        assert.equal(live(item).status, 'sent');
        assert.equal(where('t1', 'todo_main'), 'todo_main:a/s2 (completed)');
    });

    test('QPI-4: a stale mark is cleared at window start', () => {
        reset();
        writeTodos([{ id: 't1', status: 'not-started', processes: [{ process: 'todo_main', run: 'r1', position: { levels: [{ process: 'todo_main', phase: 'a', phaseIteration: 1, step: 's1', stepIteration: 1, substep: '', substepIteration: 1 }], queuedBy: 'gone-item' } }] }]);
        (queue() as Json)._clearStaleProcessMarks();
        assert.equal(stackOf('t1', 'todo_main')?.queuedBy, undefined);
        assert.equal(where('t1', 'todo_main'), 'todo_main:a/s1', 'the position stays');
    });

    test('QPI-5: a child, an explicit position and a message', async () => {
        reset();
        writeTodos([{ id: 't1', status: 'not-started' }]);
        const item = await processItem('t1');
        script = async (text) => {
            if (/One for/.test(text)) {
                await queue().enqueue({ originalText: 'child work', run: 'r1', runIsExplicit: true, initialStatus: 'pending', deferSend: true } as never);
                await queue().enqueue({ originalText: 'ordinary work', run: 'r1', runIsExplicit: true, initialStatus: 'pending', deferSend: true, position: 9999 } as never);
                await queue().enqueue({ originalText: 'a message', run: 'r1', runIsExplicit: true, initialStatus: 'pending', deferSend: true, message: true } as never);
            }
            return 'ok';
        };
        await runLane();
        const short = turns.map((t) => (/One for|Two for|child work|ordinary work|a message/.exec(t)?.[0] ?? t));
        assert.deepEqual(short, ['One for', 'child work', 'a message', 'Two for', 'ordinary work']);
        const child = queue().items.find((i) => i.originalText === 'child work')!;
        assert.equal(child.processChild?.item, item.id, 'the child names its process item');
        assert.equal(queue().items.find((i) => i.originalText === 'ordinary work')!.processChild, undefined);
        assert.equal(live(item).status, 'sent');
    });

    test('QPI-6: a user-decided gate', async () => {
        reset();
        writeTodos([{ id: 't1', status: 'not-started' }]);
        const item = await processItem('t1', 'gated');
        await runLane();
        assert.equal(turns.length, 2, 'the step and the gate\'s prompt');
        assert.equal(live(item).status, 'todo-blocked');
        assert.equal(live(item).processHold?.kind, 'ask-user');
        assert.match(live(item).processHold!.text, /the gate to decide — .*Gate passed/);
        await queue().sendNext();
        // A fixed wait on purpose: the check after it is that something does NOT happen in this time.
        await wait(200);
        assert.equal(live(item).status, 'todo-blocked', 'an open ask is not released by a drain');
        assert.deepEqual(queue().decideProcessItem(item.id, 'nonsense').ok, false);
        const decided = queue().decideProcessItem(item.id, 'gate-passed');
        assert.equal(decided.ok, true);
        await settleQueue();
        assert.ok(turns[2], `no third prompt: ${JSON.stringify({ status: live(item).status, hold: live(item).processHold, error: live(item).error, where: where('t1', 'gated') })}`);
        assert.match(turns[2], /Ship\./);
        assert.equal(live(item).status, 'sent');
        assert.equal(where('t1', 'gated'), 'gated:b/t (completed)');
    });

    test('QPI-7: Abort and removal', async () => {
        reset();
        writeTodos([{ id: 't1', status: 'not-started' }]);
        const item = await processItem('t1', 'gated');
        await runLane();
        assert.equal(live(item).processHold?.kind, 'ask-user');
        const aborted = queue().abortProcessItem(item.id);
        assert.deepEqual(aborted, { ok: true, entry: 'removed' }, 'the entry it created goes');
        assert.equal(entryOf('t1', 'gated'), undefined);
        assert.equal(live(item).status, 'sent');
        assert.equal(live(item).processProgress?.status, 'aborted');

        reset();
        const before = { levels: [{ process: 'todo_main', phase: 'a', phaseIteration: 1, step: 's1', stepIteration: 1, substep: '', substepIteration: 1 }] };
        writeTodos([{ id: 't1', status: 'not-started', processes: [{ process: 'gated', run: 'r1', position: { levels: [{ process: 'gated', phase: 'a', phaseIteration: 1, step: 's1', stepIteration: 1, substep: '', substepIteration: 1 }] } }] }]);
        const cont = await processItem('t1', 'gated');
        await runLane();
        assert.equal(live(cont).processHold?.kind, 'ask-user');
        queue().remove(cont.id);
        assert.equal(where('t1', 'gated'), 'gated:a/s1', 'removing it set the entry back to where it found it');
        assert.equal(stackOf('t1', 'gated')?.queuedBy, undefined);
        assert.ok(before);
    });

    test('QPI-8: resuming from the todo\'s entry', async () => {
        reset();
        writeTodos([{ id: 't1', status: 'not-started' }]);
        const item = await processItem('t1');
        script = (text) => {
            if (/One for/.test(text)) { queue().setRunAutoSend('r1', false, 'test'); }
            return 'ok';
        };
        await runLane();
        assert.equal(turns.length, 1);
        // The item's own progress is lost (a reload of an older queue file): the todo's entry carries the position.
        const l = live(item);
        l.processProgress = { status: 'running', prompts: 0, levels: [] };
        l.status = 'pending';
        l.awaitingAnswer = false;
        await runLane();
        assert.equal(turns.length, 2);
        assert.match(turns[1], /Two for t1/, 'it continues at the entry\'s position');
        assert.equal(live(item).status, 'sent');
    });

    test('QPI-9: paused after the running prompt, resumed', async () => {
        reset();
        writeTodos([{ id: 't1', status: 'not-started' }]);
        const item = await processItem('t1');
        script = (text) => {
            if (/One for/.test(text)) { queue().setRunAutoSend('r1', false, 'test'); }
            return 'ok';
        };
        await runLane();
        assert.equal(turns.length, 1, 'the running prompt finished; nothing more went out');
        assert.equal(live(item).status, 'sending', 'held in sending (paused)');
        assert.equal(where('t1', 'todo_main'), 'todo_main:a/s2');
        script = () => 'ok';
        await runLane();
        assert.equal(turns.length, 2);
        assert.equal(live(item).status, 'sent');
    });

    test('QPI-10: a loop over a group\'s todos', async () => {
        reset();
        writeTodos([
            { id: 'g1', status: 'group', comprised_of: ['m1', 'm2'] },
            { id: 'm1', status: 'not-started' }, { id: 'm2', status: 'not-started' },
        ]);
        const nested: string[] = [];
        script = (text) => {
            nested.push(where('g1', 'group_main'));
            const id = /Two for (m\d)/.exec(text)?.[1];
            if (id) { updateTodo(QUEST, id, { status: 'completed' } as never); }
            return 'ok';
        };
        const item = await processItem('g1', 'group_main');
        await runLane();
        assert.deepEqual(turns.map((t) => /(One|Two) for (m\d)/.exec(t)!.slice(1).join(' ')), ['One m1', 'Two m1', 'One m2', 'Two m2']);
        assert.equal(nested[0], 'group_main:a/todos > todo_main:a/s1', 'the member\'s process is a nested level of the group\'s entry');
        assert.equal(live(item).status, 'sent');
        assert.equal(where('g1', 'group_main'), 'group_main:a/todos (completed)');
        assert.equal(entryOf('m1', 'todo_main'), undefined, 'the member todos carry no entry of their own');
    });

    test('QPI-12: a process item queued as a message does not take the slot of the running one', async () => {
        reset();
        writeTodos([{ id: 't1', status: 'not-started' }, { id: 't2', status: 'not-started' }]);
        let second: QueuedPrompt | undefined;
        script = async (text) => {
            if (/One for t1/.test(text) && !second) { second = await processItem('t2', 'todo_main', { message: true }); }
            return 'ok';
        };
        const first = await processItem('t1');
        await runLane('r1', { timeoutMs: 8000 } as never);
        assert.deepEqual(turns.map((t) => /(One|Two) for (t\d)/.exec(t)?.slice(1).join(' ') ?? t.slice(0, 40)), ['One t1', 'Two t1', 'One t2', 'Two t2'], 'both to the end, in order');
        assert.equal(live(first).status, 'sent');
        assert.equal(live(second!).status, 'sent');
        assert.deepEqual((live(first).processProgress?.history ?? []).filter((h) => h.kind === 'slot'), [], 'no step-aside recorded');
    });

    test('QPI-11: a manual GROUP item in the default lane walks as before', async () => {
        reset();
        writeTodos([
            { id: 'g1', status: 'group', comprised_of: ['wa1_x', 'wa2_x'] },
            { id: 'wa1_x', status: 'not-started' }, { id: 'wa2_x', status: 'not-started' },
        ]);
        script = (text) => {
            const id = /(wa\d_x)/.exec(text)?.[1];
            if (id) { updateTodo(QUEST, id, { status: 'completed' } as never); }
            return 'ok';
        };
        await queue().enqueue({ originalText: 'work on ${repeatTodoId}', repeatCount: `group:${QUEST}/g1`, run: 'default', transport: 'anthropic', anthropicProfileId: 'sdk', deferSend: true, initialStatus: 'pending' } as never);
        queue().setRunAutoSend('default', true, 'test');
        await settleQueue();
        assert.deepEqual(turns.map((t) => /(wa\d_x)/.exec(t)?.[1]).filter(Boolean), ['wa1_x', 'wa2_x'], JSON.stringify(queue().items.map((i) => [i.status, i.error, i.run, i.repeatCount])));
    });

    const all = (): Json[] => readAllTodos(QUEST, ALL_TODO_FILES) as Json[];
    const wrapperOf = (todo: string): Json => all().find((t) => t.generated === true && (t.comprised_of ?? []).includes(todo));
    const anyWrapper = (): Json[] => all().filter((t) => /^auto_/.test(t.id));

    test('QPW-1: a single todo through a group process', async () => {
        reset();
        writeTodos([{ id: 't1', title: 'Todo one', status: 'not-started' }]);
        let wrapperAtFirst: Json;
        script = (text) => {
            wrapperAtFirst ??= wrapperOf('t1');
            if (/Two for t1/.test(text)) { updateTodo(QUEST, 't1', { status: 'completed' } as never); }
            return 'ok';
        };
        const item = await processItem('t1', 'group_main');
        await runLane();
        assert.deepEqual(turns.map((t) => /(One|Two) for (t\d)/.exec(t)!.slice(1).join(' ')), ['One t1', 'Two t1']);
        assert.match(wrapperAtFirst.id, /^auto_[a-zäñößü]{4}-t1$/, 'filed before the first prompt');
        assert.deepEqual([wrapperAtFirst.status, wrapperAtFirst.comprised_of, wrapperAtFirst.generated, wrapperAtFirst.review, wrapperAtFirst._sourceFile],
            ['group', ['t1'], true, undefined, `todos.${QUEST}.todo.yaml`], 'no review flag: the levels above decide (08_cex14)');
        assert.deepEqual(live(item).process, { id: 'group_main', todo: `${QUEST}/${wrapperAtFirst.id}`, wraps: `${QUEST}/t1` });
        const entry = entryOf(wrapperAtFirst.id, 'group_main');
        assert.deepEqual(entry.variables, { 'todogroup-pseudo': 'true', 'todogroup-todo-count': '1' });
        assert.equal(where(wrapperAtFirst.id, 'group_main'), 'group_main:a/todos (completed)');
        assert.equal(findTodoById(QUEST, wrapperAtFirst.id)!.status, 'completed', 'completed with its member');
        assert.equal(live(item).status, 'sent');
        // Archived with its member.
        archiveTodos(path.join(QDIR, `todos.${QUEST}.todo.yaml`), ['t1']);
        const archived = YAML.parse(fs.readFileSync(path.join(QDIR, `todos-archived.${QUEST}.todo.yaml`), 'utf8')).todos.map((t: Json) => t.id).sort();
        assert.deepEqual(archived, [wrapperAtFirst.id, 't1'].sort());
    });

    test('QPW-2: a group queued directly, no wrapper', async () => {
        reset();
        writeTodos([{ id: 'g1', status: 'group', comprised_of: ['m1', 'm2'] }, { id: 'm1', status: 'not-started' }, { id: 'm2', status: 'not-started' }]);
        script = (text) => {
            const id = /Two for (m\d)/.exec(text)?.[1];
            if (id) { updateTodo(QUEST, id, { status: 'completed' } as never); }
            return 'ok';
        };
        const item = await processItem('g1', 'group_main');
        await runLane();
        assert.equal(turns.length, 4);
        assert.deepEqual(anyWrapper(), []);
        assert.deepEqual(live(item).process, { id: 'group_main', todo: 'g1' });
        assert.deepEqual(entryOf('g1', 'group_main').variables, { 'todogroup-pseudo': 'false', 'todogroup-todo-count': '2' });
    });

    test('QPW-3: a release-todo process on a group or a todo is refused', async () => {
        reset();
        writeTodos([{ id: 't1', status: 'not-started' }, { id: 'g1', status: 'group', comprised_of: ['t1'] }]);
        await assert.rejects(processItem('t1', 'phase_main'), /no release todo is generated around it — a release todo and its release phase todos are filed only by the release-todo tools \(tomAi_createReleaseTodo\)/);
        await assert.rejects(processItem('g1', 'phase_main'), /phase_main works on a release phase todo, and g1 is a group/);
        assert.deepEqual(anyWrapper(), []);
    });

    test('QPW-4: removal before and after the first prompt', async () => {
        reset();
        // Held at its member (decision-needed) before any prompt: the wrapper is there, nothing was sent.
        writeTodos([{ id: 't1', status: 'decision-needed' }]);
        const held = await processItem('t1', 'group_main');
        await runLane();
        assert.equal(turns.length, 0);
        assert.equal(live(held).status, 'todo-blocked', JSON.stringify({ answer: live(held).answerText, error: live(held).error, process: live(held).process, hold: live(held).processHold }));
        const w1 = wrapperOf('t1');
        assert.ok(w1, 'filed');
        queue().remove(held.id);
        const deleted = YAML.parse(fs.readFileSync(path.join(QDIR, `todos-deleted.${QUEST}.todo.yaml`), 'utf8')).todos.find((t: Json) => t.id === w1.id);
        assert.ok(deleted, 'moved to the -deleted sibling');
        assert.deepEqual(deleted.comprised_of ?? [], [], 'its member taken out');
        assert.equal(findTodoById(QUEST, 't1')!.status, 'decision-needed', 'the todo itself unchanged');

        reset();
        writeTodos([{ id: 't2', status: 'not-started' }]);
        script = (text) => { if (/One for t2/.test(text)) { queue().setRunAutoSend('r1', false, 'test'); } return 'ok'; };
        const later = await processItem('t2', 'group_main');
        await runLane();
        assert.equal(turns.length, 1);
        const w2 = wrapperOf('t2');
        queue().remove(later.id);
        assert.equal(findTodoById(QUEST, w2.id)!.status, 'cancelled', 'the wrapper is cancelled');
        assert.ok(findTodoById(QUEST, 't2'), 'the member stays');
    });

    test('QPW-6: the wrapper takes over the todo\'s review flag', async () => {
        // `review: review` on the todo: the wrapper is reviewed, its loop gets the built-in review todo as its last member.
        reset();
        writeTodos([{ id: 't1', title: 'Todo one', status: 'not-started', review: 'review' }]);
        script = (text) => { const id = /Two for (\S+)\./.exec(text)?.[1]; if (id) { updateTodo(QUEST, id, { status: 'completed' } as never); } return 'ok'; };
        await processItem('t1', 'group_main');
        await runLane();
        const reviewed = wrapperOf('t1');
        assert.equal(reviewed.review, 'review', 'the todo\'s flag taken over');
        assert.equal(reviewed.comprised_of.length, 2, JSON.stringify(reviewed.comprised_of));
        assert.equal(reviewed.comprised_of[0], 't1');
        const reviewTodo = findTodoById(QUEST, reviewed.comprised_of[1]);
        assert.ok(reviewTodo && /review/.test(String(reviewTodo.id)), 'the built-in review todo, last');
        assert.ok(turns.some((t) => t.includes(String(reviewTodo!.id))), 'the loop walked it');
        // No flag, nothing set in the run or the quest: no review todo.
        reset();
        writeTodos([{ id: 't2', title: 'Todo two', status: 'not-started' }]);
        await processItem('t2', 'group_main');
        await runLane();
        const plain = wrapperOf('t2');
        assert.equal(plain.review, undefined);
        assert.deepEqual(plain.comprised_of, ['t2'], 'no review todo added');
    });

    test('QPW-5: a todo already in a group; a todo completed before the start', async () => {
        reset();
        writeTodos([{ id: 'g0', status: 'group', comprised_of: ['t1'] }, { id: 't1', status: 'not-started' }]);
        script = (text) => { if (/Two for t1/.test(text)) { updateTodo(QUEST, 't1', { status: 'completed' } as never); } return 'ok'; };
        const inGroup = await processItem('t1', 'group_main');
        await runLane();
        assert.equal(turns.length, 2, JSON.stringify({ status: live(inGroup).status, answer: live(inGroup).answerText, error: live(inGroup).error, process: live(inGroup).process, hold: live(inGroup).processHold }));
        assert.ok(wrapperOf('t1'), 'wrapped for this run');
        assert.deepEqual(findTodoById(QUEST, 'g0')!.comprised_of, ['t1'], 'its real group unchanged');

        reset();
        writeTodos([{ id: 't3', status: 'completed' }]);
        const done = await processItem('t3', 'group_main');
        await runLane();
        assert.equal(turns.length, 0, 'no prompts');
        assert.equal(live(done).status, 'sent');
        assert.match(live(done).answerText ?? '', /Nothing to run: q1\/t3 is completed already/);
        assert.equal(wrapperOf('t3'), undefined, 'no wrapper');
    });

    const fixtureReview: string[] = [];
    const unregisterReview = processSettingsRuntime.register('review', { apply: (run, v) => fixtureReview.push(`apply ${run} ${String(v)}`), restore: (run, rest) => fixtureReview.push(`restore ${run} ${String(rest)}`) });
    const unregisterWhatChanged = processSettingsRuntime.register('whatChanged', WHAT_CHANGED_APPLIER);
    after(() => { unregisterReview(); unregisterWhatChanged(); });

    test('QPS-1: settings apply while the item runs, and go back at its end', async (t) => {
        reset();
        fixtureReview.length = 0;
        const logFile = path.join(SANDBOX, 'notifications.jsonl');
        configureNotificationLog(logFile, { windowId: 'w-test', quest: () => QUEST, run: () => 'r1', who: () => ({ kind: 'extension' }) as never });
        t.after(() => configureNotificationLog(undefined, undefined));
        writeTodos([{ id: 't1', status: 'not-started' }]);
        const during: Json[] = [];
        script = () => {
            during.push({
                review: processSettingsRuntime.value('r1', 'review'),
                leases: processSettingsRuntime.value('r1', 'leases'),
                finishedTodo: whatChangedSettings(QUEST, 'r1').finishedTodo,
                otherRun: whatChangedSettings(QUEST, 'r2').finishedTodo,
                header: (queue().items.find((i) => i.process?.id === 'set_proc')?.processSettings),
            });
            return 'ok';
        };
        const item = await processItem('t1', 'set_proc');
        await runLane();
        assert.equal(turns.length, 2);
        assert.equal(during[0].review, 'no_review', 'the fixture switch at run level');
        assert.equal(during[0].leases, 'off', 'the lease switch at run level (06_cex5)');
        assert.equal(during[0].finishedTodo, false, 'the what-changed trigger off in that run');
        assert.equal(during[0].otherRun, true, 'another run keeps its own');
        assert.deepEqual(during[0].header.applied, ['review', 'leases', 'whatChanged']);
        assert.deepEqual(fixtureReview, ['apply r1 no_review', 'restore r1 undefined']);
        assert.equal(processSettingsRuntime.value('r1', 'review'), undefined, 'restored at the end');
        assert.equal(whatChangedSettings(QUEST, 'r1').finishedTodo, true);
        assert.equal(live(item).processSettings, undefined);
        const logged = readNotificationEvents(logFile).filter((e) => e.type === 'processSettings').map((e) => e.who.label);
        assert.deepEqual(logged, [
            'process settings applied: review no_review, leases off, whatChanged: finishedTodo off',
            'process settings restored (ended): review no_review, leases off, whatChanged: finishedTodo off',
        ]);
    });

    test('QPS-2: abort, removal and reload', async () => {
        reset();
        fixtureReview.length = 0;
        writeTodos([{ id: 't1', status: 'not-started' }, { id: 't2', status: 'not-started' }]);
        script = (text) => { if (/Set one/.test(text)) { queue().setRunAutoSend('r1', false, 'test'); } return 'ok'; };
        const a = await processItem('t1', 'set_proc');
        await runLane();
        assert.equal(processSettingsRuntime.value('r1', 'review'), 'no_review', 'paused mid-process: still applied');
        assert.match(JSON.stringify(live(a).processSettings), /"run":"r1"/);
        queue().abortProcessItem(a.id);
        assert.equal(processSettingsRuntime.value('r1', 'review'), undefined, 'aborted: restored');

        reset();
        script = (text) => { if (/Set one/.test(text)) { queue().setRunAutoSend('r1', false, 'test'); } return 'ok'; };
        const b = await processItem('t2', 'set_proc');
        await runLane();
        assert.equal(processSettingsRuntime.value('r1', 'review'), 'no_review');
        // A reload: the runtime starts empty; the open item carries its settings and applies them again.
        processSettingsRuntime.clear();
        assert.equal(processSettingsRuntime.value('r1', 'review'), undefined);
        (queue() as Json)._reapplyProcessSettings();
        assert.equal(processSettingsRuntime.value('r1', 'review'), 'no_review', 're-applied on reload');
        assert.equal(whatChangedSettings(QUEST, 'r1').finishedTodo, false);
        queue().remove(b.id);
        assert.equal(processSettingsRuntime.value('r1', 'review'), undefined, 'removed: restored');
        assert.equal(whatChangedSettings(QUEST, 'r1').finishedTodo, true);
        assert.deepEqual(fixtureReview.filter((c) => c.startsWith('restore')).length >= 2, true);
        // An item that ended keeps no settings: a reload drops them.
        const ended = { id: 'ended-1', status: 'sent', processSettings: { run: 'r1', settings: { review: 'no_review' }, applied: ['review'], at: '' } };
        (queue() as Json)._items.push(ended);
        (queue() as Json)._reapplyProcessSettings();
        assert.equal(processSettingsRuntime.value('r1', 'review'), undefined);
        assert.equal((ended as Json).processSettings, undefined);
        (queue() as Json)._items = (queue() as Json)._items.filter((i: Json) => i !== ended);
    });

    test('QPD-1: Tom Deploy processes: queued in a hidden lane, shown nowhere here', async () => {
        reset();
        writeTodos([{ id: 'dt1', title: 'Set up the fake deployment', status: 'not-started' }, { id: 'dt2', title: 'Release it', status: 'not-started' }, { id: 'dg', status: 'group', comprised_of: ['dt1'] }]);
        const lane = 'deploy-fake';
        const setup = await processItem('dt1', 'deploy_setup_fake-deployment', { run: lane, initialStatus: 'staged' });
        assert.equal(live(setup).status, 'staged', 'x-deployment: accepted, staged');
        const release = await processItem('dt2', 'deploy_release', { run: 'r1', initialStatus: 'staged' });
        assert.equal(live(release).status, 'staged', 'deployment: accepted');
        await assert.rejects(processItem('dg', 'deploy_release', { run: lane }), /works on a todo, but dg is a group/);
        // Neither item in the Prompt Queue; an ordinary item is.
        const definitionOf = (id: string): ProcessDefinition | undefined => validateProcessDefinition(PROCESSES[id]).definition;
        assert.deepEqual([queueShowsItem(live(setup), definitionOf), queueShowsItem(live(release), definitionOf)], [false, false]);
        const plain = await queue().enqueue({ originalText: 'plain', run: 'r1', initialStatus: 'staged' } as never);
        assert.equal(queueShowsItem(live(plain), definitionOf), true);
        queue().remove(plain.id);
        // Run them: their todos carry the processes, which no PROCESS view list shows.
        live(setup).status = 'pending';
        live(release).status = 'pending';
        await runLane(lane);
        await runLane('r1');
        assert.equal(entryOf('dt1', 'deploy_setup_fake-deployment').run, lane);
        assert.equal(entryOf('dt2', 'deploy_release').run, 'r1');
        // No todo work type: the picker's check refuses them.
        const checked = ['deploy_setup_fake-deployment', 'deploy_release'].map((id) => validateProcessDefinition(PROCESSES[id]));
        assert.deepEqual(checked.map((c) => c.errors), [[], []], 'both definitions valid');
        const processes = checked.map((c) => c.definition!);
        for (const p of processes) { assert.match(workTypeInvalid(p.id, 'todo', undefined, { processes })!, /is no todo-execution process/, p.id); }
    });
});
