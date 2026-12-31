/**
 * A group never finishes while members are open (groupopen1), through the real manager and its real dispatch; only
 * the transport is a stub that plays the agent (it completes the todo it is sent, unless told to leave it open).
 *
 *   GO-1 a GROUP walk with a user-action member, a member unchecked by hand and a member that ends needing attention
 *        holds at its end (`todo-blocked`, `groupOpen` with each reason): no group end is sent, the item after it in
 *        its lane is not sent, a wait-run control item waiting for it keeps waiting, a Needs attention entry lists
 *        the open members; completing them lets the walk send its group end and finish, the group completed
 *   GO-2 a member added to the group during the walk is walked before the end
 *   GO-3 Accept with open members (the user's): the walk finishes and sends its group end, the open members are
 *        written into the group's notes, the group stays `group`; the editor's held actions offer only it
 *   GO-4 the user's todo the walk may not pass: a user-action member a later member depends on holds the walk at it;
 *        once it is done the walk goes on
 *   GO-5 a process item over a group (its loop over todos) holds at its end (`group-open`) while a member is open;
 *        completing it lets the process finish
 *   GO-6 a `<prefix>*` walk whose todos belong to a group holds while one of them is open (the user's), and the group
 *        is not completed
 */

/* eslint-disable @typescript-eslint/naming-convention -- YAML keys */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import * as YAML from 'yaml';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261231_groupopen1_queue-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';
const QDIR = path.join(WS, '_ai', 'quests', QUEST);
fs.mkdirSync(QDIR, { recursive: true });
fs.writeFileSync(path.join(QDIR, `overview.${QUEST}.md`), '# Q1\n');
fs.mkdirSync(path.join(WS, '.tom'), { recursive: true });
fs.writeFileSync(path.join(WS, '.tom', 'tom_vscode_extension.json'), JSON.stringify({
    anthropic: {
        profiles: [{ id: 'sdk', name: 'SDK', systemPrompt: '', configurationId: 'c-sdk' }],
        configurations: [{ id: 'c-sdk', name: 'Agent SDK', model: 'claude-test', transport: 'agentSdk' }],
    },
}, null, 2));
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

const PROCESSES: Record<string, unknown> = {
    todo_any: { id: 'todo_any', categories: ['todo-execution'], input: { kind: 'todo' }, phases: [{ id: 'a', steps: [{ id: 's1', prompt: 'walk ${todo-id} in the process.' }] }] },
    group_any: { id: 'group_any', categories: ['todo-execution'], input: { kind: 'group' }, phases: [{ id: 'a', steps: [{ id: 'todos', loop: { over: 'todos', process: 'todo_any' } }] }] },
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
import { AskUserRegistry } from '../../services/askUserRegistry.js';
import { findTodoById, updateTodo } from '../../managers/questTodoManager.js';
import { listAttentionItems as listAttentionEntries } from '../../services/attentionStore.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { todoWalkValue } from '../../utils/queueStep3Utils.js';
import { validateQueueControl } from '../../utils/queueControlItems.js';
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

/** What each send was: `Group end`, the walked todo, or `other`. */
const sends: string[] = [];
/** Todos the agent leaves open when it is sent them. */
const leaveOpen = new Set<string>();
/** Run once when the agent is sent `id`. */
const onSend = new Map<string, () => void>();
const promptOf = (opts: Json): string => String(opts.userText ?? opts.prompt ?? opts.userMessage ?? opts.text ?? JSON.stringify(opts));
handler.sendMessage = async (opts: Json) => {
    const text = promptOf(opts);
    const head = /\*\*(Group start|Group end|Todo finished)\*\*/.exec(text)?.[1];
    const walked = /walk (\w+_x)/.exec(text)?.[1];
    sends.push(head ?? walked ?? 'other');
    if (walked) {
        onSend.get(walked)?.();
        onSend.delete(walked);
        if (!leaveOpen.has(walked)) { updateTodo(QUEST, walked, { status: 'completed' } as never); }
    }
    return { text: 'done', turnsUsed: 1, toolCallCount: 0 };
};

const todo = (id: string): Json => findTodoById(QUEST, id);
const setStatus = (id: string, status: string): void => { updateTodo(QUEST, id, { status } as never); };
const live = (item: QueuedPrompt): QueuedPrompt => queue().getById(item.id) as QueuedPrompt;
const walkedOnly = (): string[] => sends.filter((s) => s !== 'Group start' && s !== 'Todo finished');

function writeTodos(todos: Array<Record<string, unknown>>): void {
    fs.writeFileSync(path.join(QDIR, `todos.${QUEST}.todo.yaml`), YAML.stringify({ todos: todos.map((t) => ({ description: `do ${String(t.id)}`, priority: 'medium', created: '2026-12-31', ...t })) }));
}
function reset(): void {
    queue().autoSendEnabled = false;
    AskUserRegistry.instance.cancel('reset');
    for (const i of [...queue().items]) { queue().remove(i.id); }
    sends.length = 0;
    leaveOpen.clear();
    onSend.clear();
}
async function walk(repeatCount: string, opts: Record<string, unknown> = {}): Promise<QueuedPrompt> {
    const item = await queue().enqueue({ originalText: 'walk ${repeatTodoId}', repeatCount, transport: 'anthropic', anthropicProfileId: 'sdk', session: 's-go', deferSend: true, initialStatus: 'pending', ...opts } as never);
    queue().autoSendEnabled = true;
    await settleQueue();
    return item;
}
const listAttentionItems = (): Json[] => listAttentionEntries().map((e) => e.item);
const recheck = async (): Promise<void> => { queue().recheckHeldItems(); await settleQueue(); };
const GROUP_END = { finished_prompt: 'Close the group.' };

describe('a group never finishes while members are open', () => {
    test('GO-1: held at its end; nothing after it released; completing the members finishes it', async () => {
        reset();
        writeTodos([
            { id: 'g1_x', title: 'G1', status: 'group', comprised_of: ['m1_x', 'm2_x', 'm3_x', 'm4_x'], on_done: GROUP_END },
            { id: 'm1_x', status: 'not-started' },
            { id: 'm2_x', status: 'not-started', user_action: true },
            { id: 'm3_x', status: 'not-started' },
            { id: 'm4_x', status: 'not-started' },
        ]);
        leaveOpen.add('m4_x');
        const item = await queue().enqueue({ originalText: 'walk ${repeatTodoId}', repeatCount: todoWalkValue('group', QUEST, 'g1_x'), transport: 'anthropic', anthropicProfileId: 'sdk', session: 's-go', deferSend: true, walkContinuations: 0 } as never);
        assert.ok(queue().setGroupSelection(item.id, { member: 'm3_x', checked: false }), 'm3 unchecked by hand');
        live(item).status = 'pending';
        // After it in its lane: a control item; in another run: a wait-run for it.
        const after1 = await queue().enqueue({ originalText: 'set x', control: (validateQueueControl({ kind: 'set-variable', name: 'go_x', value: '1' }) as Json).control, initialStatus: 'pending', deferSend: true } as never);
        const waitFor = await queue().enqueue({ originalText: 'wait', control: (validateQueueControl({ kind: 'wait-run', item: item.id }) as Json).control, run: 'r2', initialStatus: 'pending', deferSend: true } as never);
        queue().setRunQueueSettings('r2', { autoSend: true, autoPause: false });
        queue().autoSendEnabled = true;
        await settleQueue();
        assert.deepEqual(walkedOnly(), ['m1_x', 'm4_x'], 'm2 (the user\'s) and m3 (unchecked) passed');
        assert.equal(live(item).status, 'todo-blocked', 'held at its end');
        assert.deepEqual(live(item).groupOpen?.members.map((m) => `${m.id}:${m.reason}`), ['m2_x:user action', 'm3_x:unchecked by hand', 'm4_x:needs attention']);
        assert.match(live(item).blockedOn ?? '', /^g1_x has open members: m2_x \(user action\), m3_x \(unchecked by hand\), m4_x \(needs attention\)$/);
        assert.equal(sends.includes('Group end'), false, 'no group end');
        assert.equal(todo('g1_x').status, 'group');
        assert.equal(live(after1).status, 'pending', 'the item after it in its lane is not sent');
        assert.notEqual(live(waitFor).status, 'sent', 'the wait-run control item keeps waiting');
        const entry = listAttentionItems().find((a) => a.title.includes(item.id));
        assert.ok(entry, 'a Needs attention entry');
        assert.match(entry!.text, /- m2_x \(user action\)\n- m3_x \(unchecked by hand\)\n- m4_x \(needs attention\)/);
        assert.deepEqual(entry!.actions.map((a: Json) => a.label), ['Accept with open members', 'Leave it held']);
        assert.deepEqual(queue().blockedItemActions(item.id), { canSkip: false, canRunAnyway: false, canAcceptOpen: true });

        // Two done, one still open: still held, its list follows.
        setStatus('m2_x', 'completed');
        setStatus('m4_x', 'completed');
        await recheck();
        assert.equal(live(item).status, 'todo-blocked');
        assert.deepEqual(live(item).groupOpen?.members.map((m) => m.id), ['m3_x']);
        // The last one done (cancelled counts): released — then group end, the group completed, the item sent.
        setStatus('m3_x', 'cancelled');
        await recheck();
        assert.equal(live(item).status, 'pending', 'released');
        // m4 ending needs attention switched the run off (as any walk's needs attention does): the user resumes it.
        queue().autoSendEnabled = true;
        await settleQueue();
        assert.equal(live(item).status, 'sent', JSON.stringify(sends));
        assert.ok(sends.includes('Group end'), 'the group end once the members are done');
        assert.equal(live(item).groupOpen, undefined);
        assert.equal(todo('g1_x').status, 'completed');
        assert.equal(listAttentionItems().some((a) => a.title.includes(item.id)), false, 'its entry closed');
        queue().setRunQueueSettings('r2', { autoSend: false });
    });

    test('GO-2: a member added during the walk is walked', async () => {
        reset();
        writeTodos([
            { id: 'g2_x', title: 'G2', status: 'group', comprised_of: ['a1_x', 'a2_x'] },
            { id: 'a1_x', status: 'not-started' }, { id: 'a2_x', status: 'not-started' }, { id: 'a3_x', status: 'not-started' },
        ]);
        onSend.set('a2_x', () => updateTodo(QUEST, 'g2_x', { comprised_of: ['a1_x', 'a2_x', 'a3_x'] } as never));
        const item = await walk(todoWalkValue('group', QUEST, 'g2_x'));
        assert.deepEqual(walkedOnly(), ['a1_x', 'a2_x', 'a3_x']);
        assert.equal(live(item).status, 'sent');
        assert.equal(todo('g2_x').status, 'completed');
    });

    test('GO-3: Accept with open members', async () => {
        reset();
        writeTodos([
            { id: 'g3_x', title: 'G3', status: 'group', comprised_of: ['b1_x', 'b2_x'], notes: 'Earlier note.', on_done: GROUP_END },
            { id: 'b1_x', status: 'not-started' }, { id: 'b2_x', status: 'not-started', user_action: true },
        ]);
        const item = await walk(todoWalkValue('group', QUEST, 'g3_x'));
        assert.equal(live(item).status, 'todo-blocked');
        assert.equal(queue().acceptGroupOpen('nope').ok, false);
        const r = queue().acceptGroupOpen(item.id);
        assert.deepEqual([r.ok, r.open?.map((m) => m.id)], [true, ['b2_x']]);
        await settleQueue();
        assert.equal(live(item).status, 'sent', 'it finishes');
        assert.ok(sends.includes('Group end'), 'with its group end');
        assert.equal(todo('g3_x').status, 'group', 'the group stays open');
        assert.match(todo('g3_x').notes, /^Earlier note\.\n\n\d{4}-\d{2}-\d{2}: the walk \S+ was accepted with open members \(the group stays open\): b2_x \(user action\)\.$/);
        assert.equal(live(item).groupOpenAccepted, true);
    });

    test('GO-4: a user-action member a later member depends on holds the walk', async () => {
        reset();
        writeTodos([
            { id: 'g4_x', title: 'G4', status: 'group', comprised_of: ['c1_x', 'u1_x', 'c2_x', 'c3_x'] },
            { id: 'c1_x', status: 'not-started' },
            { id: 'u1_x', status: 'not-started', user_action: true },
            { id: 'c2_x', status: 'not-started' },
            { id: 'c3_x', status: 'not-started', dependencies: ['u1_x'] },
        ]);
        const item = await walk(todoWalkValue('group', QUEST, 'g4_x'));
        assert.deepEqual(walkedOnly(), ['c1_x'], 'not past the user\'s todo c3 depends on');
        assert.equal(live(item).status, 'todo-blocked');
        assert.equal(live(item).blockedTodo, 'u1_x');
        assert.match(live(item).blockedOn ?? '', /todo u1_x is the user's own \(user action\) and c3_x depends on it/);
        setStatus('u1_x', 'completed');
        await recheck();
        assert.deepEqual(walkedOnly(), ['c1_x', 'c2_x', 'c3_x']);
        assert.equal(live(item).status, 'sent');
    });

    test('GO-5: a process item over a group holds at its end', async () => {
        reset();
        writeTodos([
            { id: 'g5_x', title: 'G5', status: 'group', comprised_of: ['p1_x', 'p2_x'] },
            { id: 'p1_x', status: 'not-started' }, { id: 'p2_x', status: 'not-started', user_action: true },
        ]);
        const item = await walk(todoWalkValue('group', QUEST, 'g5_x'), { processChoice: 'explicit', workType: 'group_any' });
        const held = queue().items.find((i) => i.groupOpen);
        assert.ok(held, `an item holds with open members: ${JSON.stringify(queue().items.map((i) => [i.id, i.status, i.blockedOn]))}`);
        assert.equal(held!.status, 'todo-blocked');
        assert.deepEqual(held!.groupOpen?.members.map((m) => `${m.id}:${m.reason}`), ['p2_x:user action']);
        assert.equal(todo('g5_x').status, 'group');
        setStatus('p2_x', 'completed');
        await recheck();
        assert.equal(queue().items.some((i) => i.groupOpen), false, 'the hold is over');
        assert.equal(live(item).status, 'sent');
        assert.equal(todo('g5_x').status, 'completed');
    });

    test('GO-6: a prefix walk of group members holds while one is open', async () => {
        reset();
        writeTodos([
            { id: 'pg_x', title: 'PG', status: 'group', comprised_of: ['px1_x', 'px2_x'] },
            { id: 'px1_x', status: 'not-started' }, { id: 'px2_x', status: 'not-started', user_action: true },
        ]);
        const item = await walk('px*');
        assert.deepEqual(walkedOnly(), ['px1_x']);
        assert.equal(live(item).status, 'todo-blocked');
        assert.deepEqual([live(item).groupOpen?.group, live(item).groupOpen?.members.map((m) => m.id), live(item).groupOpen?.groups], ['px*', ['px2_x'], [`${QUEST}/pg_x`]]);
        assert.equal(todo('pg_x').status, 'group', 'not completed while px2 is open');
        setStatus('px2_x', 'completed');
        await recheck();
        assert.equal(live(item).status, 'sent');
        assert.equal(todo('pg_x').status, 'completed');
    });
});
