/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * Failures, stops and changes of a release todo through the real prompt queue (collab_execution 08_cex13;
 * services/releaseTodoControl.ts, tools/release-todo-control-tools.ts with its live ports, the release phase todos
 * queued by tomAi_queueReleaseTodo with the dialog stubbed). Only the transport is a stub: it plays the agent and
 * completes the todo each prompt names, or fails (an API refusal, not retried) where a test says so; the todo files,
 * the notification store and the agent messages are real (a sandbox).
 *
 *   RCQ-1 a failed walk in a manual lane: the item stays in error with its release failure marked, nothing behind it is
 *         sent; Cancel group — the group and its open todos cancelled, its Notify written with `outcome: cancelled`,
 *         the Wait released by it, the next phase walked
 *   RCQ-2 the process way, Retry: the failed prompt sent again, the item runs to its end
 *   RCQ-3 the process way, Cancel group: the running member ended and cancelled, the loop goes on to the next group
 *   RCQ-4 Pause / Resume of the release todo's lane; Abort while the phase hold waits — the unsent items removed, the
 *         release phase todo back to `group`, its record gone, the other quest's group untouched and its quest master
 *         told through its inbox (no window of it is open); a later queuing builds only what is not completed
 *   RCQ-5 a chosen process deleted before its item starts: the item fails without a retry, its record goes and the
 *         queuing dialog opens again
 *   RCQ-6 a release phase todo with only empty groups: no item, completed, and the release todo with it; the
 *         todo-file check has nothing left
 *   RCQ-7 a reload: the failed items marked again and the Waits and holds looked at again (startReleaseControlWatch)
 *   RCQ-8 plain groups end to end in a quest without releases: a group with the work type `group_main` runs through
 *         `group_main` → `todo_main`; the same group with `none` as a GROUP item walk
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as YAML from 'yaml';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'release-control-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';
const QUESTS = path.join(WS, '_ai', 'quests');
const REL = 'tom_uam@1.2.0';
const RUN = 'r1';
for (const q of [QUEST, 'q2']) {
    fs.mkdirSync(path.join(QUESTS, q), { recursive: true });
    fs.writeFileSync(path.join(QUESTS, q, `overview.${q}.md`), `# ${q}\n`);
}
fs.mkdirSync(path.join(SANDBOX, '.tom'), { recursive: true });
fs.writeFileSync(path.join(SANDBOX, '.tom', 'tom_root.yaml'), 'root: true\n');
fs.writeFileSync(path.join(SANDBOX, '.tom', 'tom_vscode_extension.json'), JSON.stringify({
    anthropic: {
        profiles: [{ id: 'sdk', name: 'SDK', systemPrompt: '', configurationId: 'c-sdk' }],
        configurations: [{ id: 'c-sdk', name: 'Agent SDK', model: 'claude-test', transport: 'agentSdk' }],
    },
}, null, 2));
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

const PROCESSES: Record<string, unknown> = {
    todo_main: { id: 'todo_main', categories: ['todo-execution'], input: { kind: 'todo' }, phases: [{ id: 'a', steps: [{ id: 's1', prompt: 'Do ${todo-id}.' }] }] },
    group_main: { id: 'group_main', categories: ['todo-execution'], input: { kind: 'group' }, phases: [{ id: 'a', steps: [{ id: 'todos', loop: { over: 'todos', process: 'todo_main' } }] }] },
    phase_main: { id: 'phase_main', categories: ['todo-execution'], input: { kind: 'release-todo' }, phases: [{ id: 'a', steps: [{ id: 'groups', loop: { over: 'groups', process: 'group_main' } }] }] },
    gone_main: { id: 'gone_main', categories: ['todo-execution'], input: { kind: 'release-todo' }, phases: [{ id: 'a', steps: [{ id: 'groups', loop: { over: 'groups', process: 'group_main' } }] }] },
};
const processDir = (id: string): string => path.join(WS, '_ai', 'processes', id);
for (const [id, def] of Object.entries(PROCESSES)) {
    fs.mkdirSync(processDir(id), { recursive: true });
    fs.writeFileSync(path.join(processDir(id), `${id}.process.yaml`), YAML.stringify(def));
}

import { installVscodeStub } from './_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { ProcessStateStore } from '../../managers/processStateStore.js';
import { PromptQueueManager, type QueuedPrompt } from '../../managers/promptQueueManager.js';
import { AnthropicHandler } from '../../handlers/anthropic-handler.js';
import { findTodoById, updateTodoFromJson } from '../../managers/questTodoManager.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { NotificationStore, setNotificationStore } from '../../services/notificationStore.js';
import { livePhaseHoldLook, setReleaseTodoQueueDialog, liveReleaseTodoQueuePorts } from '../release-todo-queue-tools.js';
import { queueReleaseTodo } from '../../services/releaseTodoQueueService.js';
import { releaseItemActionCommand, releaseTodoActionImpl, liveReleaseControlPorts, releaseTodoChecks, startReleaseControlWatch } from '../release-todo-control-tools.js';
import { startAgentMessages } from '../agentMessagesLive.js';
import type { QueueDialogAnswer, QueueDialogModel } from '../../utils/releaseTodoQueue.js';
import { wait } from './_queueWait.js';

const subscriptions: Array<{ dispose(): void }> = [];
const storage = path.join(SANDBOX, 'storage');
(function start(): void {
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
    ProcessStateStore.init(context);
})();
// The lanes the release phase todos and the plain group run in.
for (const run of ['r1', 'r2']) { ProcessStateStore.instance!.createRun(run, undefined, 'user', false); }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const queue = (): PromptQueueManager => PromptQueueManager.instance;
const store = new NotificationStore(path.join(storage, 'collab', 'notifications.jsonl'));
setNotificationStore(store);
queue().setPhaseHoldLook(livePhaseHoldLook);
const stopMessages = startAgentMessages(storage, 'w-test');
const stopWatch = startReleaseControlWatch();
// The queuing dialog, stubbed: it answers what the test sets, and counts its openings.
let dialogAnswer: QueueDialogAnswer | undefined = { workType: 'none', partners: {} };
const dialogs: QueueDialogModel[] = [];
setReleaseTodoQueueDialog(async (model) => { dialogs.push(model); return dialogAnswer; });

const handler = AnthropicHandler.instance as Json;
const originalSend = handler.sendMessage;
const turns: string[] = [];
let failOn = new Set<string>();
let failOnce = new Set<string>();
handler.sendMessage = async (opts: Json) => {
    const text = String(opts.userText ?? '');
    turns.push(text);
    const id = /^Do (\S+)\.$/m.exec(text)?.[1] ?? /^id: (\S+)$/m.exec(text)?.[1];
    if (id && (failOn.has(id) || failOnce.has(id))) {
        failOnce.delete(id);
        throw new Error('400 invalid_request_error: the test refuses this prompt');
    }
    if (id && findTodoById(QUEST, id)) { updateTodoFromJson(QUEST, id, { status: 'completed' } as never); }
    return { text: `did ${id ?? 'it'}`, turnsUsed: 1, toolCallCount: 0 };
};
after(() => {
    handler.sendMessage = originalSend;
    stopWatch();
    stopMessages();
    setNotificationStore(undefined);
    for (const stop of [() => PromptQueueManager.instance.dispose(), () => TimerEngine.instance.dispose()]) {
        try { stop(); } catch { /* not started */ }
    }
    for (const s of subscriptions.splice(0)) { try { s.dispose(); } catch { /* already gone */ } }
    vscodeStub.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

const live = (id: string): QueuedPrompt | undefined => queue().getById(id) as QueuedPrompt | undefined;
const walked = (): string[] => turns.map((t) => /^Do (\S+)\.$/m.exec(t)?.[1] ?? /^id: (\S+)$/m.exec(t)?.[1] ?? '?').filter((x) => x !== '?');
async function until(what: string, cond: () => boolean, ms = 8000): Promise<void> {
    const end = Date.now() + ms;
    while (!cond()) {
        if (Date.now() > end) {
            throw new Error(`timed out waiting for ${what}: ${queue().items.filter((i) => i.run === RUN || i.run === 'r2').map((i) => `${i.id.slice(0, 6)} ${i.status}${i.error ? ` (${i.error.slice(0, 80)})` : ''}`).join('; ')} — walked ${JSON.stringify(walked())}`);
        }
        // The poll interval of this file's wait-until loop (the condition is checked above).
        await wait(20);
    }
}
const DW = 'Work on it.\n\nDONE WHEN done.';
const status = (id: string, quest = QUEST): string | undefined => findTodoById(quest, id)?.status;
const recordPath = (todo: string): string => path.join(QUESTS, QUEST, 'config', `release-todo-run.${todo}.yaml`);

/** The todo files: the release todo rel1 with ph4 (`phases`), own groups g1 (a1, a9), g2 (a2), g3 (a3), empty ge. */
function writeTodos(phases: string[][], q2: Json[] = []): void {
    const own: Json[] = [
        { id: 'rel1', title: 'Release 1.2.0', status: 'group', group_kind: 'release', release: REL, product: 'tom_uam', comprised_of: ['ph4'], phases: [['ph4']] },
        { id: 'ph4', title: 'Implementation', status: 'group', group_kind: 'release_phase', release_phase: 'phase4', comprised_of: [...new Set(phases.flat())], phases },
        { id: 'g1', title: 'Views', status: 'group', review: 'no_review', comprised_of: ['a1', 'a9'] },
        { id: 'a1', status: 'not-started', description: DW }, { id: 'a9', status: 'not-started', description: DW },
        { id: 'g2', title: 'Server', status: 'group', review: 'no_review', comprised_of: ['a2'] },
        { id: 'a2', status: 'not-started', description: DW },
        { id: 'ge', title: 'Empty', status: 'group', review: 'no_review', comprised_of: [] },
        { id: 'pg', title: 'A plain group', status: 'group', review: 'no_review', comprised_of: ['b1', 'b2'] },
        { id: 'b1', status: 'not-started', description: DW }, { id: 'b2', status: 'not-started', description: DW },
    ];
    fs.writeFileSync(path.join(QUESTS, QUEST, `todos.${QUEST}.todo.yaml`), YAML.stringify({ todos: own.map((t) => ({ priority: 'medium', created: '2026-12-14', ...t })) }));
    fs.writeFileSync(path.join(QUESTS, 'q2', 'todos.q2.todo.yaml'), YAML.stringify({ todos: q2 }));
}

function reset(): void {
    for (const run of [RUN, 'r2']) { queue().setRunAutoSend(run, false, 'test'); }
    for (const i of [...queue().items]) { queue().remove(i.id); }
    turns.length = 0;
    failOn = new Set();
    failOnce = new Set();
    dialogs.length = 0;
    dialogAnswer = { workType: 'none', partners: {} };
    fs.rmSync(path.join(QUESTS, QUEST, 'config'), { recursive: true, force: true });
    if (fs.existsSync(store.file)) { fs.rmSync(store.file); }
    queue().recheckPhaseHolds();
}

/** Queue ph4 in RUN through tomAi_queueReleaseTodo (the dialog stubbed), the run's auto-send on. */
async function queuePh4(): Promise<Json> {
    const r = await queueReleaseTodo(liveReleaseTodoQueuePorts(), { releasePhaseTodo: 'ph4', run: RUN }, { quest: QUEST });
    assert.equal(r.ok, true, JSON.stringify(r));
    queue().setRunQueueSettings(RUN, { autoSend: true, autoPause: false });
    void queue().sendNext();
    return r;
}
const record = (): Json => YAML.parse(fs.readFileSync(recordPath('ph4'), 'utf8'));
const slotItem = (key: string): string => (record().lane as Array<{ key: string; item: string }>).find((s) => s.key === key)!.item;

describe('failures, stops and changes of a release todo', () => {
    test('setup', () => { queue().setDefaultTransport('anthropic', 'sdk'); });

    test('RCQ-1: a failed walk and Cancel group in a manual lane', async () => {
        reset();
        writeTodos([['g1'], ['g2']]);
        failOn = new Set(['a1']);
        await queuePh4();
        const g1 = slotItem('group:q1/g1');
        await until('the walk failed', () => live(g1)?.status === 'error');
        assert.deepEqual(live(g1)!.releaseFailure, { phaseTodo: 'ph4', releaseTodo: 'rel1', way: 'manual', release: REL, member: 'q1/g1' });
        // A fixed wait on purpose: the check after it is that something does NOT happen in this time.
        await wait(150);
        assert.deepEqual(walked(), ['a1'], 'nothing behind it is sent');
        assert.equal(live(slotItem('notify:g1-ph4'))!.status, 'pending');
        const r = await releaseItemActionCommand({ itemId: g1, action: 'cancel-group' });
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.deepEqual([status('g1'), status('a1'), status('a9')], ['cancelled', 'cancelled', 'cancelled']);
        await until('the lane through', () => (record().lane as Array<{ item: string }>).every((s) => live(s.item)?.status === 'sent'));
        assert.deepEqual(store.list({ names: ['g1-ph4'] }).map((e) => e.data), [{ outcome: 'cancelled' }]);
        assert.deepEqual(walked(), ['a1', 'a2'], 'the next phase walked after the Wait');
    });

    test('RCQ-2: the process way, Retry', async () => {
        reset();
        writeTodos([['g1'], ['g2']]);
        dialogAnswer = { workType: 'phase_main', partners: {} };
        failOnce = new Set(['a1']);
        const q = await queuePh4();
        const item = String(q.item);
        await until('the process item failed', () => live(item)?.status === 'error');
        assert.equal(live(item)!.releaseFailure?.way, 'process');
        const r = await releaseItemActionCommand({ itemId: item, action: 'retry' });
        assert.equal(r.ok, true, JSON.stringify(r));
        await until('the item finished', () => live(item)?.status === 'sent');
        assert.deepEqual(walked(), ['a1', 'a1', 'a9', 'a2']);
        assert.equal(live(item)!.releaseFailure, undefined);
    });

    test('RCQ-3: the process way, Cancel group', async () => {
        reset();
        writeTodos([['g1'], ['g2']]);
        dialogAnswer = { workType: 'phase_main', partners: {} };
        failOn = new Set(['a1']);
        const q = await queuePh4();
        const item = String(q.item);
        await until('the process item failed', () => live(item)?.status === 'error');
        const r = await releaseItemActionCommand({ itemId: item, action: 'cancel-group' });
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal(r.member, 'q1/g1');
        await until('the item finished', () => live(item)?.status === 'sent');
        assert.deepEqual([status('g1'), status('a1'), status('a9')], ['cancelled', 'cancelled', 'cancelled']);
        assert.deepEqual(walked(), ['a1', 'a2'], 'the loop went on with the next group');
    });

    test('RCQ-4: Pause, Resume, Abort and a later queuing', async () => {
        reset();
        writeTodos([['g1', 'q2/dep'], ['g2']], [{ id: 'dep', title: 'Dependency', status: 'group', comprised_of: ['d1'] }, { id: 'd1', status: 'not-started' }]);
        await queuePh4();
        const hold = slotItem('hold:ph4#1');
        await until('the hold waits', () => live(hold)?.status === 'sending');
        const ports = liveReleaseControlPorts();
        assert.deepEqual(await releaseTodoActionImpl(ports, QUEST, { action: 'pause', releaseTodo: 'rel1' }), { ok: true, action: 'pause', runs: [RUN] });
        assert.equal(queue().runQueueSettings(RUN).autoSend, false);
        assert.deepEqual(await releaseTodoActionImpl(ports, QUEST, { action: 'resume', release: REL }), { ok: true, action: 'resume', runs: [RUN] });
        assert.equal(queue().runQueueSettings(RUN).autoSend, true);
        const lane = (record().lane as Array<{ key: string; item: string }>);
        const r = await releaseTodoActionImpl(ports, QUEST, { action: 'abort', releaseTodo: 'rel1' });
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.ok(lane.filter((s) => s.key !== 'group:q1/g1' && s.key !== 'notify:g1-ph4' && s.key !== 'wait:ph4#1').every((s) => !live(s.item)), 'the unsent items removed');
        assert.equal(status('ph4'), 'group');
        assert.equal(fs.existsSync(recordPath('ph4')), false);
        assert.deepEqual([status('dep', 'q2'), status('d1', 'q2')], ['group', 'not-started'], 'another quest\'s group untouched');
        assert.deepEqual(r.questsTold, ['q2']);
        await until('q2\'s inbox holds the message', () => inboxTexts().some((t) => /Release todo aborted/.test(t)), 3000);
        // The other quest's group completes; the later queuing builds only what is not completed.
        fs.writeFileSync(path.join(QUESTS, 'q2', 'todos.q2.todo.yaml'), YAML.stringify({ todos: [{ id: 'dep', status: 'completed', comprised_of: ['d1'] }, { id: 'd1', status: 'completed' }] }));
        queue().recheckPhaseHolds();
        turns.length = 0;
        await queuePh4();
        const again = record().lane as Array<{ key: string; item: string }>;
        assert.ok(!again.some((s) => s.key === 'group:q1/g1'), 'g1, completed, is not walked again');
        await until('the lane through', () => again.every((s) => live(s.item)?.status === 'sent'));
        assert.deepEqual(walked(), ['a2']);
    });

    test('RCQ-5: a chosen process deleted before its item starts', async () => {
        reset();
        writeTodos([['g1'], ['g2']]);
        dialogAnswer = { workType: 'gone_main', partners: {} };
        const r = await queueReleaseTodo(liveReleaseTodoQueuePorts(), { releasePhaseTodo: 'ph4', run: RUN }, { quest: QUEST });
        assert.equal(r.ok, true, JSON.stringify(r));
        const item = String(r.item);
        fs.rmSync(processDir('gone_main'), { recursive: true, force: true });
        // Not the queue: the process definitions are cached for 2 s (DEFINITIONS_TTL_MS, services/queuedProcessLive.ts), so this wait outlasts it.
        await wait(2100);
        dialogAnswer = undefined;
        queue().setRunQueueSettings(RUN, { autoSend: true, autoPause: false });
        void queue().sendNext();
        await until('the queuing dialog again', () => dialogs.length === 2);
        assert.equal(live(item), undefined, 'the item removed');
        assert.equal(fs.existsSync(recordPath('ph4')), false, 'the record gone');
        assert.equal(status('ph4'), 'group');
        assert.deepEqual(walked(), []);
    });

    test('RCQ-6: only empty groups — no item; the release todo completed', async () => {
        reset();
        writeTodos([['ge']]);
        const r = await queueReleaseTodo(liveReleaseTodoQueuePorts(), { releasePhaseTodo: 'ph4', run: RUN }, { quest: QUEST });
        assert.deepEqual([r.ok, r.nothingToRun, r.completed], [true, true, true]);
        assert.equal(dialogs.length, 0, 'no dialog: nothing to choose');
        assert.equal(queue().items.filter((i) => i.run === RUN).length, 0, 'no item');
        assert.equal(status('ph4'), 'completed');
        // The todo writer completes the release todo with its last member; the check finds nothing left to do.
        assert.equal(status('rel1'), 'completed');
        assert.deepEqual(releaseTodoChecks(liveReleaseControlPorts(), QUEST).completed, []);
    });

    test('RCQ-7: a reload marks the failed items again', async () => {
        reset();
        writeTodos([['g1'], ['g2']]);
        failOn = new Set(['a1']);
        await queuePh4();
        const g1 = slotItem('group:q1/g1');
        await until('the walk failed', () => live(g1)?.status === 'error');
        queue().setReleaseFailure(g1, undefined);
        const stop = startReleaseControlWatch();
        stop();
        assert.equal(live(g1)!.releaseFailure?.member, 'q1/g1', 'marked again at window start');
    });

    test('RCQ-8: plain groups end to end', async () => {
        reset();
        writeTodos([['g1']]);
        queue().setRunQueueSettings('r2', { workType: { todo: 'group_main' } } as never);
        const byProcess = await queue().enqueue({ originalText: 'Group ${repeatTodoId}', repeatCount: `group:${QUEST}/pg`, run: 'r2', runIsExplicit: true, processChoice: 'workType', transport: 'anthropic', anthropicProfileId: 'sdk', deferSend: true, initialStatus: 'pending' } as never);
        queue().setRunQueueSettings('r2', { autoSend: true, autoPause: false });
        void queue().sendNext();
        await until('the group process finished', () => queue().items.some((i) => i.run === 'r2' && i.process?.id === 'group_main' && i.status === 'sent') || live(byProcess.id)?.status === 'sent');
        assert.deepEqual(walked(), ['b1', 'b2'], 'group_main → todo_main');
        assert.ok(turns.every((t) => /^Do b\d\.$/.test(t.trim().split('\n')[0]) || /Do b\d\./.test(t)), 'the prompts of todo_main');
        // The same group with none: a GROUP item walk.
        for (const id of ['b1', 'b2']) { updateTodoFromJson(QUEST, id, { status: 'not-started' } as never); }
        updateTodoFromJson(QUEST, 'pg', { status: 'group' } as never);
        turns.length = 0;
        queue().setRunQueueSettings('r2', { workType: undefined } as never);
        const walk = await queue().enqueue({ originalText: 'Walk ${repeatTodoId}', repeatCount: `group:${QUEST}/pg`, run: 'r2', runIsExplicit: true, processChoice: 'none', workType: 'none', transport: 'anthropic', anthropicProfileId: 'sdk', deferSend: true, initialStatus: 'pending' } as never);
        void queue().sendNext();
        await until('the walk finished', () => live(walk.id)?.status === 'sent');
        assert.deepEqual(walked(), ['b1', 'b2']);
        assert.ok(turns.every((t) => /^Walk b\d/.test(t)), 'the walk\'s own prompt, no process');
        assert.equal(live(walk.id)!.process, undefined);
    });
});

/** The texts of the inbox files of this machine's queue folder. */
function inboxTexts(): string[] {
    const out: string[] = [];
    const walk = (dir: string): void => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) { walk(p); } else if (/inbox/i.test(e.name) || /inbox/i.test(dir)) { out.push(fs.readFileSync(p, 'utf8')); }
        }
    };
    walk(WS);
    return out;
}
