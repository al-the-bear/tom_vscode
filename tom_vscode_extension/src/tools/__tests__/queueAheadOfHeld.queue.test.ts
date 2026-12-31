/**
 * Items in front of a held item (pefix2a), through the real manager and its real dispatch; only the transport is a
 * stub that plays the agent.
 *
 *   AH-1 a GROUP walk held at a decision-needed member: an item queued at the top runs (the run's auto-send, which
 *        the hold switched off, is lent and recorded); after it the walk is the head again, runs its gate, holds
 *        again while the todo is decision-needed (auto-send off again); once the todo leaves the status it goes on
 *        at the same todo
 *   AH-2 a GROUP walk held at a blocked member: an item sent next (Send next) runs and completes the blocker; after
 *        it the walk's gate releases it and the walk goes on at the same todo
 *   AH-3 moving an item in front: Send next and the up arrow place a pending item before a held one; an item
 *        sending (waiting in an ask) is not overtaken — the item moved to the front waits until it is done
 *   AH-4 (rmcfollow17) a held GROUP walk moved down below a pending item: that item runs first (the run's auto-send
 *        lent), then the walk holds again; moved to the top while an item sends, it is placed right after it, and
 *        once that item is done it holds the lane again (the loan ended, the pending item behind it waits); its walk
 *        position is kept throughout
 */

/* eslint-disable @typescript-eslint/naming-convention -- YAML keys */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261201_pefix2a_ahead-')));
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

fs.writeFileSync(path.join(QDIR, `todos.${QUEST}.todo.yaml`), `todos:
  - id: grpa1_x
    title: the decision group
    status: group
    comprised_of:
      - da1_x
      - da2_x
      - da3_x
  - id: da1_x
    title: decision walk one
    status: not-started
  - id: da2_x
    title: decision walk two
    status: decision-needed
    decisions:
      - summary: which one
        decision_needed: (a) or (b)
  - id: da3_x
    title: decision walk three
    status: not-started
  - id: grpb1_x
    title: the blocked group
    status: group
    comprised_of:
      - db1_x
      - db2_x
  - id: db1_x
    title: blocked walk one
    status: blocked
    blocked_by:
      - blk1_x
  - id: db2_x
    title: blocked walk two
    status: not-started
  - id: blk1_x
    title: the blocker
    status: not-started
  - id: grpc1_x
    title: the moved group
    status: group
    comprised_of:
      - dc1_x
      - dc2_x
  - id: dc1_x
    title: moved walk one
    status: not-started
  - id: dc2_x
    title: moved walk two
    status: decision-needed
    decisions:
      - summary: which one
        decision_needed: (a) or (b)
`);

import { installVscodeStub } from './_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager, type QueuedPrompt } from '../../managers/promptQueueManager.js';
import { AnthropicHandler } from '../../handlers/anthropic-handler.js';
import { AskUserRegistry } from '../../services/askUserRegistry.js';
import { findTodoById, updateTodoFromJson, todoFileFormOf } from '../../managers/questTodoManager.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { todoWalkValue } from '../../utils/queueStep3Utils.js';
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

const turns: Json[] = [];
let script: (opts: Json, n: number) => string = () => 'done';
handler.sendMessage = async (opts: Json) => {
    turns.push(opts);
    return { text: script(opts, turns.length), turnsUsed: 1, toolCallCount: 0 };
};
const todoOf = (id: string): Json => todoFileFormOf(findTodoById(QUEST, id));
const setStatus = (id: string, status: string): void => { updateTodoFromJson(QUEST, id, { status } as never); };
const promptOf = (opts: Json): string => String(opts.userText ?? opts.prompt ?? opts.userMessage ?? opts.text ?? JSON.stringify(opts));
const walkedIn = (opts: Json): string | undefined => /walk (\w+_x)/.exec(promptOf(opts))?.[1] ?? /\bother (\w+)/.exec(promptOf(opts))?.[1];

function reset(): void {
    queue().autoSendEnabled = false;
    AskUserRegistry.instance.cancel('reset');
    for (const i of [...queue().items]) { queue().remove(i.id); }
    turns.length = 0;
}
async function run(repeatCount: string, opts: Record<string, unknown> = {}): Promise<QueuedPrompt> {
    const item = await queue().enqueue({ originalText: 'walk ${repeatTodoId}', repeatCount, transport: 'anthropic', anthropicProfileId: 'sdk', session: 's-items', deferSend: true, initialStatus: 'pending', ...opts } as never);
    queue().autoSendEnabled = true;
    await settleQueue();
    return item;
}
const live = (item: QueuedPrompt): QueuedPrompt => queue().getById(item.id) as QueuedPrompt;


const runAutoSend = (): boolean => queue().runQueueSettings().autoSend;

describe('items in front of a held item', () => {
    test('AH-1: in front of a decision-needed hold', async () => {
        reset();
        let autoSendInTurn: boolean | undefined;
        script = (opts) => {
            const id = walkedIn(opts);
            if (id === 'job1') { autoSendInTurn = runAutoSend(); }
            if (id && id.endsWith('_x')) { setStatus(id, 'completed'); }
            return `did ${id}`;
        };
        const walk = await run(todoWalkValue('group', QUEST, 'grpa1_x'));
        assert.deepEqual(turns.map(walkedIn), ['da1_x'], 'held at da2_x');
        assert.equal(live(walk).status, 'decision-needed');
        assert.equal(live(walk).holdPausedRun, true);
        assert.equal(runAutoSend(), false, 'the hold switched the run off');

        await queue().enqueue({ originalText: 'other job1', transport: 'anthropic', anthropicProfileId: 'sdk', session: 's-other', deferSend: true, initialStatus: 'pending', position: 0 } as never);
        await settleQueue();
        assert.deepEqual(turns.map(walkedIn), ['da1_x', 'job1'], 'the item in front ran');
        assert.equal(autoSendInTurn, true, 'the run sent it: auto-send lent');
        assert.equal(live(walk).status, 'decision-needed', 'held again: the todo is still decision-needed');
        assert.equal(live(walk).holdLentAutoSend, undefined, 'the loan is over');
        assert.equal(runAutoSend(), false, 'auto-send off again: the hold had switched it off');
        assert.equal(live(walk).repeatTodoId, 'da1_x', 'the walk position kept');

        updateTodoFromJson(QUEST, 'da2_x', { decisions: [{ summary: 'which one', decision_needed: '(a) or (b)', decision: '(a)' }] } as never);
        queue().recheckHeldItems();
        await settleQueue();
        assert.equal(live(walk).status, 'decision-needed', 'answering alone does not release it (pefix1)');
        setStatus('da2_x', 'not-started');
        queue().recheckHeldItems();
        await settleQueue();
        assert.deepEqual(turns.map(walkedIn), ['da1_x', 'job1', 'da2_x', 'da3_x'], 'goes on at the same todo');
        assert.equal(live(walk).status, 'sent');
    });

    test('AH-2: in front of a todo-blocked hold, the blocker done meanwhile', async () => {
        reset();
        script = (opts) => {
            const id = walkedIn(opts);
            if (id === 'job2') { setStatus('blk1_x', 'completed'); }
            if (id && id.endsWith('_x')) { setStatus(id, 'completed'); }
            return `did ${id}`;
        };
        const walk = await run(todoWalkValue('group', QUEST, 'grpb1_x'));
        assert.equal(turns.length, 0);
        assert.equal(live(walk).status, 'todo-blocked');
        assert.equal(runAutoSend(), false);
        const next = await queue().enqueueNext({ originalText: 'other job2', transport: 'anthropic', anthropicProfileId: 'sdk', session: 's-other', deferSend: true } as never);
        assert.ok(queue().items.indexOf(live(next)) < queue().items.indexOf(live(walk)), 'Send next puts it in front of the held item');
        await settleQueue();
        assert.deepEqual(turns.map(walkedIn), ['job2', 'db1_x', 'db2_x'], 'the item in front, then the walk at the same todo');
        assert.equal(live(walk).status, 'sent');
        assert.equal(todoOf('grpb1_x').status, 'completed');
    });

    test('AH-3: moving in front; an item sending is not overtaken', async () => {
        reset();
        let release: () => void = () => undefined;
        const asking = new Promise<void>((r) => { release = r; });
        handler.sendMessage = async (opts: Json) => {
            turns.push(opts);
            if (walkedIn(opts) === 'ask') { await asking; }
            return { text: 'done', turnsUsed: 1, toolCallCount: 0 };
        };
        try {
            const asker = await queue().enqueue({ originalText: 'other ask', transport: 'anthropic', anthropicProfileId: 'sdk', session: 's-other', deferSend: true, initialStatus: 'pending' } as never);
            queue().autoSendEnabled = true;
            await settleQueue();
            assert.equal(live(asker).status, 'sending', 'waiting in its turn (an ask)');
            const later = await queue().enqueue({ originalText: 'other later', transport: 'anthropic', anthropicProfileId: 'sdk', session: 's-later', deferSend: true, initialStatus: 'pending' } as never);
            queue().move(later.id, 'front');
            await settleQueue();
            assert.equal(live(later).status, 'pending', 'not sent beside the item in its turn');
            assert.deepEqual(turns.map(walkedIn), ['ask']);
            release();
            await settleQueue();
            assert.deepEqual(turns.map(walkedIn), ['ask', 'later']);
        } finally {
            handler.sendMessage = async (opts: Json) => { turns.push(opts); return { text: script(opts, turns.length), turnsUsed: 1, toolCallCount: 0 }; };
        }
    });

    test('AH-4: a held walk moved down, then back to the top', async () => {
        reset();
        let release: () => void = () => undefined;
        const asking = new Promise<void>((r) => { release = r; });
        handler.sendMessage = async (opts: Json) => {
            turns.push(opts);
            const id = walkedIn(opts);
            if (id === 'slow') { await asking; }
            if (id && id.endsWith('_x')) { setStatus(id, 'completed'); }
            return { text: `did ${id}`, turnsUsed: 1, toolCallCount: 0 };
        };
        try {
            const walk = await run(todoWalkValue('group', QUEST, 'grpc1_x'));
            assert.deepEqual(turns.map(walkedIn), ['dc1_x'], 'held at dc2_x');
            assert.equal(live(walk).status, 'decision-needed');
            assert.equal(runAutoSend(), false, 'the hold switched the run off');
            const slow = await queue().enqueue({ originalText: 'other slow', transport: 'anthropic', anthropicProfileId: 'sdk', session: 's-other', deferSend: true, initialStatus: 'pending' } as never);
            const later = await queue().enqueue({ originalText: 'other after', transport: 'anthropic', anthropicProfileId: 'sdk', session: 's-later', deferSend: true, initialStatus: 'pending' } as never);
            await settleQueue();
            assert.deepEqual(turns.map(walkedIn), ['dc1_x'], 'behind the held walk: they wait');

            queue().move(walk.id, 'down');
            await settleQueue();
            assert.deepEqual(turns.map(walkedIn), ['dc1_x', 'slow'], 'the item now in front runs first');
            assert.equal(live(slow).status, 'sending');
            assert.equal(live(walk).status, 'decision-needed', 'the walk keeps its hold');
            assert.equal(live(walk).holdLentAutoSend, true, 'the run\'s auto-send lent');

            queue().move(walk.id, 'down');
            queue().move(walk.id, 'front');
            const order = queue().items.map((i) => i.id);
            assert.deepEqual([order.indexOf(slow.id), order.indexOf(walk.id), order.indexOf(later.id)], [0, 1, 2], 'to the top: right after the item sending');
            release();
            await settleQueue();
            assert.deepEqual(turns.map(walkedIn), ['dc1_x', 'slow'], 'the walk holds the lane again: the item behind it waits');
            assert.equal(live(walk).status, 'decision-needed');
            assert.equal(live(walk).holdLentAutoSend, undefined, 'the loan is over');
            assert.equal(runAutoSend(), false, 'auto-send off again');
            assert.equal(live(later).status, 'pending');
            assert.equal(live(walk).repeatTodoId, 'dc1_x', 'the walk position kept');
            queue().remove(later.id);
        } finally {
            handler.sendMessage = async (opts: Json) => { turns.push(opts); return { text: script(opts, turns.length), turnsUsed: 1, toolCallCount: 0 }; };
        }
    });
});
