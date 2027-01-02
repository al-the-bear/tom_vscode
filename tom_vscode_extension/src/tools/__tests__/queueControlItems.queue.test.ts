/**
 * Control items in a real prompt queue (vscimpb187; src/utils/queueControlItems.ts, the manager's
 * `_runControlItem`, handlers/queueControlHost.ts): the manager under the vscode stub, a model turn that never
 * answers (a turn in flight), the other windows and the silence file through a stub host.
 *
 *   CQ-1 this window: run-interrupt holds the run's turn at its next hold point (soft, without the 15 s limit) and
 *        waits — `waiting for 1 run(s) to hold` — until it holds, then `sent` with its result and the run paused,
 *        RUNS saying `interrupted by q1/r1`; run-resume releases the held turn and switches auto-send on;
 *        run-pause / run-start switch it off and on; hard interrupt makes the turn `interrupted`, run-resume
 *        resends it; a run the window lacks is an error on the item; the item is never sent to a model
 *   CQ-2 another window (window-request stub): the request goes to the window holding the run; a run it lacks, a
 *        quest with no open window are errors on the item; an interrupt waits until that window's run holds
 *        (its state file's `busy`)
 *   CQ-3 interrupt all: every run of this window but the item's own and every run of every other window; the
 *        item's own run goes on to its next item
 *   CQ-4 silence and unsilence: every run with auto-send on but the silencing one is paused, a run the user had
 *        paused stays paused after the unsilence; timers, todo on_done and done notifications are staged and then
 *        released; the inbox waits; the silence file is written and removed, the other windows told; a failed
 *        item before the unsilence holds it (error) and the user is told the silence is still on
 *   CQ-5 notify: the placeholders of the item before it; each channel through the live host — auto and telegram
 *        to the quest's Telegram (fetch stubbed), vscode a notification, statusbar the status bar
 *   CQ-6 the queue editor's + Control item: the run targets offered (all runs for pause / interrupt, this window's
 *        runs but its own, the other windows' runs) and an item queued through the pick flow
 *
 * The kinds of vscimpb188 — the waiting ones hold no model turn, show what they wait for on the item and in RUNS
 * (`waiting for event`), and end when their status is changed by hand:
 *
 *   CQ-7  wait-todo: waits while the todo (this quest or another) is open, goes on once it is completed or
 *         cancelled (the todo file rewritten; the wait woken); an unknown todo is an error
 *   CQ-8  wait-run: waits while another run of this window has work, goes on once it is idle (a paused run with
 *         nothing left counts); an item of this window until it is sent; another window's run by its state
 *         (`running` → `idle`); its own run, an unknown run or quest are errors
 *   CQ-9  barrier: two lanes of this window wait for each other (`BARRIER phase2 1/2`) and go on together; with
 *         `count: 3` they wait for a third lane, another window's (its file), and a lane of a window that is gone
 *         is left out; the files say reached, then went on
 *   CQ-9b barrierheal1 — a lane keeps its file: three lanes wait (count 4), all three files are deleted, and the
 *         next poll of each writes its file again (reached, with the time kept on the item) — still 3/4, and a fourth
 *         lane releases all three; the sync alone writes `reached` for a waiting item; stopped while waiting and run
 *         again, the file stays (not reached while stopped) and keeps its time; an item queued as after a reload
 *         (`controlReachedAt` set) writes that time, and the entry file keeps `control-reached-at`; removing an item
 *         removes its file, every removal logged with its reason
 *   CQ-10 wait-time: waits until its time (`WAITING UNTIL …`), fixed when the lane reached it and kept on the item;
 *         RUNS says `waiting for event`; a status changed by hand abandons the wait (the status stays, the time
 *         is dropped)
 *   CQ-11 wait-user: the checkpoint opens once (USER NOTIFICATIONS through the host, with its channel) and waits for
 *         Continue (continueCheckpoint); a second Continue is refused; passed, it is closed
 *   CQ-12 the acting kinds through the host: set-variable (here in the item's run, another window's run), set-aspect
 *         and night-mode (here, every open window), proceed (here, another window), send-to-quest, heartbeat
 *         (no heartbeat runs here: the item's error says so; an entry file's legacy kind reads as it); a host refusal is the item's error; a run the
 *         target lacks is an error
 *   CQ-13 the + Control item menu queues the new kinds (wait-time from `30m`, a checkpoint with its channel)
 *   CQ-14 the other window's reply (vscimpb214): a run control item to another window stays `sending` — `waiting for
 *         window w-b to confirm` — until that window replies, and only then is `sent`, its answer saying `(its window
 *         confirmed)`; past the limit unanswered it shows `waiting for window w-b to take the request` and waits on;
 *         stopped by hand it withdraws the request; a refusal is the item's error; an acting kind (set-variable) to
 *         another window waits for its reply the same way; run again after this window's reload, an item waits for
 *         the requests it sent already when one was taken (no second Proceed), else withdraws and sends them afresh;
 *         the live host addresses a request to the window's quest
 *         when it is that quest's only window here (or the window is gone and the caller names its quest)
 *   CQ-15 Notify and Wait for notifications (08_cex8; the store a sandbox file): a Wait (`⏸ wait for built, tested
 *         (0 of 2)`, RUNS `waiting for event`) released by Notifies of another window's store on the same file; a Notify
 *         item writes its names by `<quest>/<run>` and is sent at once, a Wait reached after it is done at once, a Wait
 *         of another release does not see them; `timeoutMinutes` turns it to error with needs attention; run again
 *         after a reload it keeps the time its lane first reached it and finds a Notify made meanwhile; a Wait as a
 *         step's child holds the step's process-move marker until its name is in the store
 *   CQ-16 (ctrlstuck1) a silence item carried over a reload of its window: the replies it read before count (recorded on
 *         its requests), a taken request whose reply is gone counts as unknown after the bounded wait — `sent`, the
 *         result naming both; with every reply gone and its silence in force, `sent` at once with the unknown ones;
 *         each reply is recorded on its request the moment it is read; the body's rows and the report; the wait
 *         text names at most 3 windows, then `+N more`
 *   CQ-17 a silence lifted by hand while its silence item waits ends the item (`sent`, `…; lifted by hand at HH:MM`),
 *         its unanswered requests withdrawn, its lane going on; removing a sending control item withdraws its
 *         unanswered requests, the confirmation first saying what it did already (the silence in force)
 *   CQ-18 (silencecmd1) @T: Silence the Workspace with no run left working: the confirmation names what is held; every
 *         run with auto-send on is paused, this window's included; a timed request and an on_done follow-up are
 *         staged; the other windows told; the file records it as the command's (`by: command`, the item id `command`,
 *         no run), the banner *Silenced by you (command) since …*; Lift silence puts back exactly that, a run the
 *         user had paused stays paused; Escape at any question changes nothing
 *   CQ-19 with one run of this window left working, that run keeps sending; the banner names it; the silence survives
 *         a restart of the queue's silence (the file read back, the run still spared)
 *   CQ-20 hard cancels a running turn (interrupted); called while silenced, the command changes nothing, says who
 *         silenced and since when, and offers Lift silence, which lifts it
 *   CQ-22 the command is contributed beside the lift command (same category), registered by the control host, and
 *         the palette offers it while no silence is on (`!tomAi.workspaceSilenced`) and Lift while one is
 *   CQ-21 the failure notice (a failed item of the silencing run after the silence item) is raised for a silence
 *         item, never for a command silence; an unsilence item lifts a command silence as before
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'queue-control-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';
const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
/* eslint-disable @typescript-eslint/naming-convention -- config keys */
const CONFIG = JSON.stringify({
    anthropic: {
        apiKeyEnvVar: 'TOM_TEST_ANTHROPIC_KEY',
        profiles: [{ id: 'sdk', name: 'SDK', systemPrompt: '', configurationId: 'c-sdk' }],
        configurations: [{ id: 'c-sdk', name: 'Agent SDK', model: 'claude-test', transport: 'agentSdk' }],
    },
}, null, 2);
/* eslint-enable @typescript-eslint/naming-convention */
for (const [rel, text] of [[`_ai/quests/${QUEST}/overview.${QUEST}.md`, '# Q1\n'], ['.tom/tom_vscode_extension.json', CONFIG]]) {
    const abs = path.join(WS, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
}
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;
process.env.TOM_TEST_ANTHROPIC_KEY = 'test-key';

import { installVscodeStub } from './_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager, type ControlWindow, type QueuedPrompt, type QueueControlHost } from '../../managers/promptQueueManager.js';
import type { RequestHandle } from '../../services/windowRequests.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { AnthropicHandler } from '../../handlers/anthropic-handler.js';
import { SoftInterruptRegistry } from '../../services/softInterrupt.js';
import { configureWorkspaceSilence, readWorkspaceSilence, type WorkspaceSilence } from '../../services/workspaceSilence.js';
import { configureQueueBarriers, readBarrierParticipant, readBarrierParticipants, setBarrierRemovalLog, writeBarrierParticipant } from '../../services/queueBarriers.js';
import { getQueueFolder } from '../../storage/queueFileStorage.js';
import { runActivityEntries } from '../../utils/runActivity.js';
import { controlText, readStoredControl, validateQueueControl } from '../../utils/queueControlItems.js';
import { controlTargetPicks, liveQueueControlHost, pickAndQueueControlItem, requestTargetOf, runSilenceCommand, SILENCE_HOLDS, silenceFailures, type SilenceCommandPorts } from '../../handlers/queueControlHost.js';
import { COMMAND_SILENCE_ID, silenceBanner } from '../../services/workspaceSilence.js';
import { registerToolPorts } from '../toolPorts.js';
import { NotificationStore, setNotificationStore } from '../../services/notificationStore.js';
import { markerVerdict } from '../../utils/processMoveMarker.js';
import { settleQueue, wait } from './_queueWait.js';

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
        globalStorageUri: { fsPath: storage, scheme: 'file' }, storageUri: { fsPath: storage, scheme: 'file' },
        logUri: { fsPath: storage, scheme: 'file' }, globalStoragePath: storage, storagePath: storage, logPath: storage,
        globalState: memento(), workspaceState: memento(), asAbsolutePath: (rel: string) => path.join(EXT_ROOT, rel),
    } as never;
    setExtensionPath(EXT_ROOT);
    TomAiConfiguration.init(context);
    ChatVariablesStore.init(context);
    TimerEngine.init(context);
    PromptQueueManager.init(context);
})();
configureWorkspaceSilence(path.join(SANDBOX, 'windows'));
configureQueueBarriers(path.join(SANDBOX, 'windows'));

// A model turn that never answers: the item stays `sending` with its answer in flight.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const handler = AnthropicHandler.instance as any;
const originalSend = handler.sendMessage;
handler.sendMessage = () => new Promise(() => undefined);

// The other windows of this machine and what they were asked.
let others: ControlWindow[] = [];
const requests: string[] = [];
const published: Array<WorkspaceSilence | undefined> = [];
const notified: Array<Record<string, unknown>> = [];
const host: QueueControlHost = {
    ownWindowId: () => 'w-own',
    windows: () => others,
    requestRunControl: (windowId, action, run, opts) => { requests.push(`${windowId} ${action} ${run}${opts.hard ? ' hard' : ''} by ${opts.by}`); return fakeRequest(windowId); },
    publishSilence: (silence) => {
        published.push(silence);
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        (require('../../services/workspaceSilence.js') as typeof import('../../services/workspaceSilence')).writeWorkspaceSilence(silence);
        return others.map((w) => fakeRequest(w.windowId));
    },
    // The other window's reply (vscimpb214): at once, unless `holdReplies` keeps it back (not taken).
    replyOf: (r) => (unanswered.has(r.id) || lostReplies.has(r.id) ? undefined : replyErrors.has(r.id) ? { ok: false, window: r.to, error: replyErrors.get(r.id), at: '' } : { ok: true, window: r.to, at: '' }),
    requestPending: (r) => unanswered.has(r.id),
    withdrawRequest: (r) => { withdrawn.push(r.id); unanswered.delete(r.id); },
    notify: async (input) => { notified.push({ ...input }); },
    holdTimeout: async () => 'wait',
    // The acting kinds (vscimpb188): what they asked of which window; `refuse` makes the next call fail.
    setChatVariable: async (windowId, run, name, value, by) => act(`${windowId || 'here'} set ${name}=${value} in ${run} by ${by}`, windowId),
    setAspectChoice: async (windowId, aspect, choice) => act(`${windowId || 'here'} aspect ${aspect}=${choice}`, windowId),
    setNightMode: async (windowId, on) => act(`${windowId || 'here'} night ${on ? 'on' : 'off'}`, windowId),
    proceed: async (windowId, run, by) => act(`${windowId || 'here'} proceed ${run} by ${by}`, windowId),
    sendToQuest: async (quest, send) => act(`send ${quest} ${JSON.stringify(send)}`),
    checkpoint: (info) => { checkpoints.push(`${info.open ? 'open' : 'passed'} ${info.itemId} ${info.text}${info.channel ? ` (${info.channel})` : ''}`); },
};
const acted: string[] = [];
const checkpoints: string[] = [];
let refuse: string | undefined;
async function act(what: string, windowId = ''): Promise<{ ok: true; request?: RequestHandle } | { ok: false; error: string }> {
    acted.push(what);
    if (refuse) { const error = refuse; refuse = undefined; return { ok: false, error }; }
    return windowId ? { ok: true, request: fakeRequest(windowId) } : { ok: true };
}
// The requests to other windows (vscimpb214): `holdReplies` leaves the next ones untaken; `replyErrors` refuses one.
let requestSeq = 0;
let holdReplies = false;
const unanswered = new Set<string>();
const replyErrors = new Map<string, string>();
/** Requests taken whose reply is gone (the reply file read before a reload, or swept). */
const lostReplies = new Set<string>();
const withdrawn: string[] = [];
function fakeRequest(windowId: string): RequestHandle {
    const id = `req${++requestSeq}`;
    if (holdReplies) { unanswered.add(id); }
    return { id, file: '', to: windowId, sentAt: Date.now() };
}

const queue = (): PromptQueueManager => PromptQueueManager.instance;
queue().setControlHost(host);
(queue() as unknown as { _controlPollMs: number })._controlPollMs = 10;

after(() => {
    handler.sendMessage = originalSend;
    for (const stop of [() => PromptQueueManager.instance.dispose(), () => TimerEngine.instance.dispose()]) {
        try { stop(); } catch { /* not started */ }
    }
    for (const s of subscriptions.splice(0)) { try { s.dispose(); } catch { /* already gone */ } }
    configureWorkspaceSilence(undefined);
    vscodeStub.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

async function until(what: string, cond: () => boolean, ms = 4000): Promise<void> {
    const end = Date.now() + ms;
    while (!cond()) {
        if (Date.now() > end) { throw new Error(`timed out waiting for ${what}`); }
        // The poll interval of this file's wait-until loop (the condition is checked above).
        await wait(10);
    }
}
const byId = (id: string): QueuedPrompt => queue().items.find((i) => i.id === id)!;
function clear(): void {
    for (const i of [...queue().items]) { SoftInterruptRegistry.instance.clear(i.id); queue().remove(i.id); }
    for (const run of queue().knownRuns()) { queue().setRunAutoSend(run, false, 'test'); }
    requests.length = 0;
    published.length = 0;
    notified.length = 0;
    acted.length = 0;
    checkpoints.length = 0;
    refuse = undefined;
    others = [];
    holdReplies = false;
    unanswered.clear();
    replyErrors.clear();
    lostReplies.clear();
    withdrawn.length = 0;
    (queue() as unknown as { _carriedReplyMs: number })._carriedReplyMs = 60_000;
    (queue() as unknown as { _replyLateMs: number })._replyLateMs = 120_000;
}

/** Write todo file `todos.<quest>.todo.yaml` with `todos` (id → status). */
function writeTodos(quest: string, todos: Record<string, string>): void {
    const dir = path.join(WS, '_ai', 'quests', quest);
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(path.join(dir, `overview.${quest}.md`))) { fs.writeFileSync(path.join(dir, `overview.${quest}.md`), `# ${quest}\n`); }
    const body = Object.entries(todos).map(([id, status]) => `  - id: ${id}\n    title: Todo ${id}\n    status: ${status}\n`).join('');
    fs.writeFileSync(path.join(dir, `todos.${quest}.todo.yaml`), `todos:\n${body}`);
}

/** The RUNS entry of `run` as this window writes it. */
function runsEntry(run: string): { state: string; detail?: string; busy?: true } {
    return runActivityEntries([{ run }], queue().items as never, [], queue().heldRuns)[0];
}

/** A prompt in `run` whose turn is out (sending, its answer in flight). */
async function turnInFlight(run: string): Promise<QueuedPrompt> {
    const item = await queue().enqueue({ originalText: `work in ${run}`, run, initialStatus: 'pending', deferSend: true });
    queue().setRunAutoSend(run, true, 'test');
    await until(`${item.id} sending`, () => byId(item.id).status === 'sending' && byId(item.id).awaitingAnswer === true);
    return byId(item.id);
}

/** A control item queued at the end of `run` (auto-send on there): it runs when its lane reaches it. */
async function control(run: string, raw: Record<string, unknown>): Promise<QueuedPrompt> {
    const checked = validateQueueControl(raw);
    assert.ok(checked.ok, checked.ok ? '' : checked.error);
    const item = await queue().enqueue({ originalText: controlText(checked.control), control: checked.control, run, initialStatus: 'pending', deferSend: true });
    // Auto-Pause off: a lane whose next item is staged stays on, as the item's run does in use (its next item pending).
    queue().setRunQueueSettings(run, { autoSend: true, autoPause: false });
    void queue().sendNext();
    return item;
}
const done = (item: QueuedPrompt): Promise<void> => until(`${item.id} done`, () => byId(item.id).status === 'sent' || byId(item.id).status === 'error');

describe('control items in the prompt queue', () => {
    test('QCIQ-1: run control in this window', async () => {
        clear();
        const work = await turnInFlight('r2');
        const interrupt = await control('r1', { kind: 'run-interrupt', run: 'r2' });
        await until('the interrupt to wait', () => byId(interrupt.id).controlWait === 'waiting for 1 run(s) to hold: r2');
        assert.equal(byId(interrupt.id).status, 'sending');
        const soft = SoftInterruptRegistry.instance.stateOf(work.id);
        assert.ok(soft, 'a soft interrupt was requested');
        assert.equal(soft.unlimited, true, 'held at the next hold point without the 15 s limit');
        assert.ok(queue().heldRuns.includes('r2'), 'the run is paused');
        SoftInterruptRegistry.instance.markHeld(work.id, 'question');
        await done(interrupt);
        assert.equal(byId(interrupt.id).status, 'sent');
        assert.equal(byId(interrupt.id).answerText, 'interrupted run r2');
        assert.equal(queue().controlNotes.r2, 'interrupted by q1/r1');
        assert.equal(byId(work.id).status, 'sending', 'held, not cut');

        const resume = await control('r1', { kind: 'run-resume', run: 'r2' });
        await done(resume);
        assert.equal(byId(resume.id).answerText, 'resumed run r2');
        assert.ok(!queue().heldRuns.includes('r2'), 'auto-send on');
        assert.equal(queue().controlNotes.r2, undefined);

        const pause = await control('r1', { kind: 'run-pause', run: 'r2' });
        await done(pause);
        assert.equal(byId(pause.id).answerText, 'paused run r2');
        assert.ok(queue().heldRuns.includes('r2'));
        assert.equal(queue().controlNotes.r2, 'paused by q1/r1');
        const start = await control('r1', { kind: 'run-start', run: 'r2' });
        await done(start);
        assert.ok(!queue().heldRuns.includes('r2'));

        const hard = await control('r1', { kind: 'run-interrupt', run: 'r2', hard: true });
        await done(hard);
        assert.equal(byId(hard.id).status, 'sent');
        assert.equal(byId(work.id).status, 'interrupted', 'cancelled now');
        const again = await control('r1', { kind: 'run-resume', run: 'r2' });
        await done(again);
        await until('the interrupted item resent', () => byId(work.id).status === 'sending');

        const missing = await control('r1', { kind: 'run-pause', run: 'nope' });
        await done(missing);
        assert.equal(byId(missing.id).status, 'error');
        assert.match(String(byId(missing.id).error), /this window has no run "nope"/);
        assert.equal(byId(missing.id).lastDispatched, undefined, 'never sent to a model');
    });

    test('QCIQ-2: another window', async () => {
        clear();
        others = [{ windowId: 'w-b', quest: 'q2', runs: [{ run: 'main', busy: true }, { run: 'side' }] }];
        const pause = await control('r1', { kind: 'run-pause', quest: 'q2', run: 'main' });
        await done(pause);
        assert.equal(byId(pause.id).answerText, 'paused run main of q2 (its window confirmed)');
        assert.deepEqual(requests, ['w-b pause main by q1/r1']);
        const lacking = await control('r1', { kind: 'run-start', quest: 'q2', run: 'nope' });
        await done(lacking);
        assert.match(String(byId(lacking.id).error), /the window of "q2" has no run "nope"; its runs: main, side/);
        queue().remove(lacking.id); // an error holds the items after it in its run
        const closed = await control('r1', { kind: 'run-start', quest: 'q9', run: 'main' });
        await done(closed);
        assert.match(String(byId(closed.id).error), /no open window of quest "q9" on this machine/);
        queue().remove(closed.id);
        requests.length = 0;
        const interrupt = await control('r1', { kind: 'run-interrupt', quest: 'q2', run: 'main' });
        await until('waiting for the other window', () => /waiting for 1 run\(s\) to hold: main \(q2\)/.test(byId(interrupt.id).controlWait ?? ''));
        assert.deepEqual(requests, ['w-b interrupt main by q1/r1']);
        others = [{ windowId: 'w-b', quest: 'q2', runs: [{ run: 'main' }, { run: 'side' }] }];
        await done(interrupt);
        assert.equal(byId(interrupt.id).answerText, 'interrupted run main of q2 (its window confirmed)');
    });

    test('QCIQ-3: interrupt all spares the item\'s own run', async () => {
        clear();
        others = [{ windowId: 'w-b', quest: 'q2', runs: [{ run: 'main' }] }];
        await queue().enqueue({ originalText: 'staged in r3', run: 'r3', initialStatus: 'staged' });
        queue().setRunAutoSend('r3', true, 'test');
        const all = await control('r1', { kind: 'run-interrupt', run: '*' });
        const next = await queue().enqueue({ originalText: 'the reconcile prompt', run: 'r1', initialStatus: 'staged' });
        await done(all);
        assert.equal(byId(all.id).status, 'sent', String(byId(all.id).error));
        assert.match(String(byId(all.id).answerText), /^interrupted \d+ run\(s\) in 2 window\(s\) \(its window confirmed\)$/);
        assert.ok(queue().heldRuns.includes('r3'), 'another run of this window paused');
        assert.ok(!queue().heldRuns.includes('r1'), 'its own run goes on');
        assert.deepEqual(requests, ['w-b interrupt main by q1/r1']);
        assert.equal(byId(next.id).status, 'staged', 'the next item of its run is next in its lane');
    });

    test('QCIQ-4: silence and unsilence', async () => {
        clear();
        others = [{ windowId: 'w-b', quest: 'q2', runs: [{ run: 'main' }] }];
        for (const run of ['default', 'r3', 'r2']) { await queue().enqueue({ originalText: `idle in ${run}`, run, initialStatus: 'staged' }); }
        queue().setRunAutoSend('default', true, 'test');
        queue().setRunAutoSend('r3', true, 'test');
        queue().setRunAutoSend('r2', false, 'test'); // paused by the user before the silence
        const silence = await control('rec', { kind: 'silence' });
        const reconcile = await queue().enqueue({ originalText: 'the reconcile prompt', run: 'rec', initialStatus: 'staged' });
        const unsilence = await queue().enqueue({ originalText: controlText({ kind: 'unsilence' }), control: { kind: 'unsilence' }, run: 'rec', initialStatus: 'pending' });
        await done(silence);
        assert.equal(byId(silence.id).status, 'sent', String(byId(silence.id).error));
        assert.match(String(byId(silence.id).answerText), /^silenced the workspace: \d+ run\(s\) held in 2 window\(s\) \(its window confirmed\)$/);
        assert.equal(readWorkspaceSilence()?.run, 'rec', 'the silence file');
        assert.equal(published[0]?.itemId, silence.id);
        assert.equal(queue().silence?.quest, 'q1');
        assert.ok(queue().heldRuns.includes('default') && queue().heldRuns.includes('r3') && queue().heldRuns.includes('r2'));
        assert.ok(!queue().heldRuns.includes('rec'), 'the silencing run goes on');
        // Automatic sources are held: staged, released by the unsilence.
        const timed = await queue().enqueue({ originalText: 'a timer', type: 'timed', initialStatus: 'pending' });
        const onDone = await queue().enqueueNext({ originalText: 'an on_done', automatic: true });
        const doneNote = await queue().enqueue({ originalText: 'a done notification', notificationOf: 'x', initialStatus: 'pending' });
        assert.deepEqual([timed, onDone, doneNote].map((i) => byId(i.id).status), ['staged', 'staged', 'staged']);
        assert.equal(await queue().takeInbox(), 0, 'incoming items wait in the inbox');
        assert.equal(byId(unsilence.id).status, 'pending', 'waits for the reconcile');

        byId(reconcile.id).status = 'sent';
        await queue().sendNext();
        await done(unsilence);
        assert.equal(byId(unsilence.id).status, 'sent', String(byId(unsilence.id).error));
        assert.equal(queue().silence, undefined);
        assert.equal(readWorkspaceSilence(), undefined, 'the file removed');
        assert.equal(published.at(-1), undefined, 'the other windows told');
        assert.ok(!queue().heldRuns.includes('default') && !queue().heldRuns.includes('r3'), 'what it paused resumes');
        assert.ok(queue().heldRuns.includes('r2'), 'a run the user had paused stays paused');
        // Released: pending again, and a run with auto-send on starts its item at once.
        for (const i of [timed, onDone, doneNote]) { assert.ok(['pending', 'sending'].includes(byId(i.id).status), `${i.originalText}: ${byId(i.id).status}`); }

        // A failed reconcile: the unsilence is held, the user told the silence is still on.
        clear();
        const s2 = await control('rec', { kind: 'silence' });
        const failing = await queue().enqueue({ originalText: 'a reconcile that fails', run: 'rec', initialStatus: 'staged' });
        const lift = await queue().enqueue({ originalText: controlText({ kind: 'unsilence' }), control: { kind: 'unsilence' }, run: 'rec', initialStatus: 'pending' });
        await done(s2);
        byId(failing.id).status = 'error';
        byId(failing.id).error = 'exit 3, dirty work';
        await queue().sendNext();
        await done(lift);
        assert.equal(byId(lift.id).status, 'error');
        assert.match(String(byId(lift.id).error), new RegExp(`held: item ${failing.id} before it in run rec failed`));
        assert.ok(queue().silence, 'still silenced');
        assert.ok(notified.some((n) => n.title === 'The workspace is still silenced'), JSON.stringify(notified));
        queue().liftSilence();
        assert.equal(queue().silence, undefined);
    });

    test('QCIQ-5: notify', async () => {
        clear();
        const before = await queue().enqueue({ originalText: 'Build the binaries\nwith details', run: 'r1', initialStatus: 'staged' });
        const n = await queue().enqueue({
            originalText: 'notify', control: { kind: 'notify', text: '${quest}/${run}: ${itemTitle} — ${itemOutcome}', channel: 'telegram', urgency: 'warning', title: 'Done ${run}' },
            run: 'r1', initialStatus: 'pending',
        });
        byId(before.id).status = 'sent';
        queue().setRunAutoSend('r1', true, 'test');
        await queue().sendNext();
        await done(n);
        assert.equal(byId(n.id).status, 'sent', String(byId(n.id).error));
        assert.deepEqual(notified, [{ message: 'q1/r1: Build the binaries — done', title: 'Done r1', channel: 'telegram', urgency: 'warning' }]);
        assert.equal(byId(n.id).answerText, 'notified (telegram): q1/r1: Build the binaries — done');

        // Each channel through the live host (tomAi_notifyUser's channels), Telegram stubbed.
        const posts: string[] = [];
        const realFetch = globalThis.fetch;
        globalThis.fetch = (async (url: string) => { posts.push(String(url)); return { ok: true, status: 200 } as Response; }) as typeof fetch;
        registerToolPorts({ telegramNotifyTarget: () => ({ token: 'tok-1', chatId: 7 }) });
        try {
            const live = liveQueueControlHost('w-own');
            vscodeStub.spies.clear();
            for (const channel of ['auto', 'telegram', 'vscode', 'statusbar'] as const) {
                await live.notify({ message: `via ${channel}`, channel, urgency: 'info' });
            }
            assert.deepEqual(posts, ['https://api.telegram.org/bottok-1/sendMessage', 'https://api.telegram.org/bottok-1/sendMessage'], 'auto and telegram');
            assert.equal(vscodeStub.spies.byMethod('window.showInformationMessage').length, 1, 'vscode');
            assert.equal(vscodeStub.spies.byMethod('window.setStatusBarMessage').length, 1, 'statusbar');
        } finally {
            globalThis.fetch = realFetch;
        }
    });

    test('QCIQ-6: the queue editor\'s + Control item', async () => {
        clear();
        const windows: ControlWindow[] = [{ windowId: 'w-b', quest: 'q2', runs: [{ run: 'main' }] }];
        const labels = (kind: Parameters<typeof controlTargetPicks>[0]): string[] => controlTargetPicks(kind, 'r1', 'q1', ['default', 'r1', 'r2'], windows).map((p) => `${p.run}|${p.quest ?? ''}`);
        assert.deepEqual(labels('run-pause'), ['*|', 'default|', 'r2|', 'main|q2'], 'all runs, this window but its own run, the other windows');
        assert.deepEqual(labels('run-start'), ['default|', 'r1|', 'r2|', 'main|q2'], 'no all runs; its own run may be started');
        // The pick flow: kind, target, how — answered by the stubbed QuickPicks in order.
        const answers: unknown[] = [];
        const win = vscodeStub.stub.window as Record<string, unknown>;
        const realPick = win.showQuickPick;
        win.showQuickPick = async (items: Array<Record<string, unknown>>) => {
            const want = answers.shift();
            return items.find((i) => (typeof want === 'function' ? (want as (x: Record<string, unknown>) => boolean)(i) : false));
        };
        try {
            answers.push((i: Record<string, unknown>) => i.controlKind === 'run-interrupt', (i: Record<string, unknown>) => i.run === '*', (i: Record<string, unknown>) => i.hard === true);
            const id = await pickAndQueueControlItem('r1', 'w-own');
            assert.ok(id);
            assert.deepEqual(byId(id!).control, { kind: 'run-interrupt', run: '*', hard: true });
            assert.equal(byId(id!).originalText, '⛔ interrupt every run of every open window but this one (hard: cancelled now)');
            assert.equal(byId(id!).run, 'r1');
        } finally {
            win.showQuickPick = realPick;
        }
    });
});

describe('the further control kinds (vscimpb188)', () => {
    const waitText = (id: string, re: RegExp): Promise<void> => until(`${id} waits ${re}`, () => re.test(byId(id).controlWait ?? ''));

    test('QCIQ-7: wait-todo', async () => {
        clear();
        writeTodos(QUEST, { t1: 'in-progress' });
        writeTodos('q9', { x1: 'not-started' });
        const here = await control('r1', { kind: 'wait-todo', todo: 't1' });
        const there = await control('r2', { kind: 'wait-todo', todo: 'q9/x1' });
        await waitText(here.id, /^WAITING FOR TODO q1\/t1 \(in-progress\)$/);
        await waitText(there.id, /^WAITING FOR TODO q9\/x1 \(not-started\)$/);
        assert.equal(byId(here.id).status, 'sending');
        assert.deepEqual(runsEntry('r1'), { run: 'r1', state: 'waiting for event', detail: 'WAITING FOR TODO q1/t1 (in-progress)', pending: 0 } as never);
        writeTodos(QUEST, { t1: 'completed' });
        writeTodos('q9', { x1: 'cancelled' });
        queue().wakeControlWaits();
        await done(here);
        await done(there);
        assert.deepEqual([byId(here.id).status, byId(here.id).answerText], ['sent', 'todo q1/t1 is completed']);
        assert.equal(byId(there.id).answerText, 'todo q9/x1 is cancelled');
        const unknown = await control('r1', { kind: 'wait-todo', todo: 'nope' });
        await done(unknown);
        assert.equal(byId(unknown.id).error, 'no todo q1/nope');
    });

    test('QCIQ-8: wait-run', async () => {
        clear();
        const work = await turnInFlight('r2');
        const w = await control('r1', { kind: 'wait-run', run: 'r2' });
        await waitText(w.id, /^WAITING FOR RUN r2 \(running\)$/);
        byId(work.id).status = 'sent';
        queue().setRunAutoSend('r2', false, 'test');
        queue().wakeControlWaits();
        await done(w);
        assert.equal(byId(w.id).answerText, 'run r2 is idle', 'a paused run with nothing left is idle');
        // An item of this window.
        const staged = await queue().enqueue({ originalText: 'later', run: 'r3', initialStatus: 'staged' });
        const forItem = await control('r1', { kind: 'wait-run', item: staged.id });
        await waitText(forItem.id, new RegExp(`^WAITING FOR ITEM ${staged.id} \\(staged\\)$`));
        byId(staged.id).status = 'sent';
        queue().wakeControlWaits();
        await done(forItem);
        assert.equal(byId(forItem.id).answerText, `item ${staged.id} is sent`);
        // Another window's run, by its state file.
        others = [{ windowId: 'w-b', quest: 'q2', runs: [{ run: 'main', state: 'running' }] }];
        const remote = await control('r1', { kind: 'wait-run', run: 'main', quest: 'q2' });
        await waitText(remote.id, /^WAITING FOR RUN main \(q2\): running$/);
        others = [{ windowId: 'w-b', quest: 'q2', runs: [{ run: 'main', state: 'idle' }] }];
        queue().wakeControlWaits();
        await done(remote);
        assert.equal(byId(remote.id).answerText, 'run main of q2 is idle');
        for (const [raw, error] of [
            [{ kind: 'wait-run', run: 'r1' }, /cannot wait for its own run r1/],
            [{ kind: 'wait-run', run: 'zz' }, /this window has no run "zz"/],
            [{ kind: 'wait-run', run: 'main', quest: 'q7' }, /no open window of quest "q7"/],
        ] as Array<[Record<string, unknown>, RegExp]>) {
            const bad = await control('r1', raw);
            await done(bad);
            assert.match(String(byId(bad.id).error), error);
            queue().remove(bad.id);
        }
    });

    test('QCIQ-9: barrier', async () => {
        clear();
        // r2 has a staged item before its barrier: r1 reaches the barrier first and waits for r2.
        const before = await queue().enqueue({ originalText: 'r2 work', run: 'r2', initialStatus: 'staged' });
        // Without `count` a barrier waits for the lanes that hold one: r2's is queued before r1 reaches its own.
        const b2 = await control('r2', { kind: 'barrier', name: 'phase2' });
        const b1 = await control('r1', { kind: 'barrier', name: 'phase2' });
        await waitText(b1.id, /^BARRIER phase2 1\/2$/);
        const files = readBarrierParticipants('phase2');
        assert.deepEqual(files.map((p) => `${p.run}:${p.reached}`).sort(), ['r1:true', 'r2:false'], 'the lane still to come is waited for');
        byId(before.id).status = 'sent';
        await queue().sendNext();
        await done(b1);
        await done(b2);
        assert.equal(byId(b1.id).answerText, 'passed barrier phase2 (2 lane(s))');
        assert.equal(byId(b2.id).answerText, 'passed barrier phase2 (2 lane(s))');
        assert.ok(readBarrierParticipants('phase2').every((p) => !!p.releasedAt), 'both went on');

        // count 3: a lane of another window (alive) completes it; a gone window's lane is left out.
        clear();
        others = [{ windowId: 'w-b', quest: 'q2', runs: [{ run: 'main' }] }];
        writeBarrierParticipant('sync3', { windowId: 'w-gone', quest: 'q8', run: 'x', itemId: 'g1', reached: false });
        const c1 = await control('r1', { kind: 'barrier', name: 'sync3', count: 3 });
        const c2 = await control('r2', { kind: 'barrier', name: 'sync3', count: 3 });
        await waitText(c1.id, /^BARRIER sync3 2\/3$/);
        writeBarrierParticipant('sync3', { windowId: 'w-b', quest: 'q2', run: 'main', itemId: 'remote1', reached: true, reachedAt: new Date().toISOString() });
        queue().wakeControlWaits();
        await done(c1);
        await done(c2);
        assert.equal(byId(c1.id).answerText, 'passed barrier sync3 (3 lane(s))');
    });

    test('QCIQ-9b: a waiting lane keeps its file (barrierheal1)', async () => {
        clear();
        others = [{ windowId: 'w-b', quest: 'q2', runs: [{ run: 'main' }] }];
        const removals: string[] = [];
        setBarrierRemovalLog((m) => removals.push(m));
        const file = (id: string): string => path.join(SANDBOX, 'windows', 'barriers', 'heal4', `w-own~${id}.json`);
        try {
            // Three lanes wait for a fourth; all three files are deleted (the ai_runtime case): each poll writes its own back.
            const lanes = [await control('r1', { kind: 'barrier', name: 'heal4', count: 4 }), await control('r2', { kind: 'barrier', name: 'heal4', count: 4 }), await control('r3', { kind: 'barrier', name: 'heal4', count: 4 })];
            for (const l of lanes) { await waitText(l.id, /^BARRIER heal4 3\/4$/); }
            const reachedAt = lanes.map((l) => byId(l.id).controlReachedAt);
            assert.ok(reachedAt.every((t) => typeof t === 'string'), 'the time it reached is kept on the item');
            for (const l of lanes) { fs.unlinkSync(file(l.id)); }
            queue().wakeControlWaits();
            await until('every file written again', () => lanes.every((l) => readBarrierParticipant('heal4', 'w-own', l.id)?.reached === true));
            assert.deepEqual(lanes.map((l) => readBarrierParticipant('heal4', 'w-own', l.id)?.reachedAt), reachedAt, 'with the same time');
            queue().wakeControlWaits();
            for (const l of lanes) { await waitText(l.id, /^BARRIER heal4 3\/4$/); }
            // The sync alone writes the truth for a waiting item.
            fs.unlinkSync(file(lanes[0].id));
            (queue() as unknown as { _syncBarrierFiles(): void })._syncBarrierFiles();
            assert.deepEqual([readBarrierParticipant('heal4', 'w-own', lanes[0].id)?.reached, readBarrierParticipant('heal4', 'w-own', lanes[0].id)?.reachedAt], [true, reachedAt[0]]);
            writeBarrierParticipant('heal4', { windowId: 'w-b', quest: 'q2', run: 'main', itemId: 'remote4', reached: true, reachedAt: new Date().toISOString() });
            queue().wakeControlWaits();
            for (const l of lanes) { await done(l); }
            assert.deepEqual(lanes.map((l) => byId(l.id).answerText), Array(3).fill('passed barrier heal4 (4 lane(s))'));
            assert.ok(lanes.every((l) => !!readBarrierParticipant('heal4', 'w-own', l.id)?.releasedAt), 'each went on');

            // Stopped while waiting, then run again: the file stays, and keeps its time.
            clear();
            const s1 = await control('r1', { kind: 'barrier', name: 'heal2', count: 2 });
            await waitText(s1.id, /^BARRIER heal2 1\/2$/);
            const at = byId(s1.id).controlReachedAt;
            assert.deepEqual(queue().changeItemStatus(s1.id, 'staged'), { ok: true });
            await settleQueue({ quietMs: 100 });
            assert.equal(byId(s1.id).controlReachedAt, at, 'kept while stopped');
            assert.deepEqual(readBarrierParticipant('heal2', 'w-own', s1.id)?.reached, false, 'the file stays, not reached while stopped');
            assert.deepEqual(queue().changeItemStatus(s1.id, 'pending'), { ok: true });
            await waitText(s1.id, /^BARRIER heal2 1\/2$/);
            assert.deepEqual([readBarrierParticipant('heal2', 'w-own', s1.id)?.reached, readBarrierParticipant('heal2', 'w-own', s1.id)?.reachedAt], [true, at], 'reached again, the same time');
            const s2 = await control('r2', { kind: 'barrier', name: 'heal2', count: 2 });
            await done(s1);
            await done(s2);

            // As after a reload: the item carries the time it reached; its file says it, and its entry file keeps it.
            clear();
            const earlier = new Date(Date.now() - 60_000).toISOString();
            const checked = validateQueueControl({ kind: 'barrier', name: 'heal3', count: 2 });
            assert.ok(checked.ok);
            const carried = await queue().enqueue({ originalText: controlText(checked.control), control: checked.control, run: 'r1', initialStatus: 'staged', deferSend: true });
            byId(carried.id).controlReachedAt = earlier;
            queue().setRunQueueSettings('r1', { autoSend: true, autoPause: false });
            assert.deepEqual(queue().changeItemStatus(carried.id, 'pending'), { ok: true });
            await waitText(carried.id, /^BARRIER heal3 1\/2$/);
            assert.equal(readBarrierParticipant('heal3', 'w-own', carried.id)?.reachedAt, earlier);
            const entry = fs.readdirSync(getQueueFolder()!).filter((f) => f.endsWith('.entry.queue.yaml')).map((f) => fs.readFileSync(path.join(getQueueFolder()!, f), 'utf8')).find((t) => t.includes(carried.id));
            assert.match(String(entry), new RegExp(`control-reached-at: ['"]?${earlier.replace(/[.]/g, '\\.')}`), 'written to its entry file');

            // Removed: its file goes, logged with the reason.
            removals.length = 0;
            queue().remove(carried.id);
            await settleQueue({ quietMs: 100 });
            assert.equal(readBarrierParticipant('heal3', 'w-own', carried.id), undefined, 'removed with its item');
            assert.ok(removals.some((m) => m.includes(`w-own~${carried.id}.json removed (`)), `logged: ${removals.join(' | ')}`);
        } finally {
            setBarrierRemovalLog(undefined);
        }
    });

    test('QCIQ-10: wait-time', async () => {
        clear();
        const w = await control('r1', { kind: 'wait-time', minutes: 0.004 });
        await waitText(w.id, /^WAITING UNTIL \d\d:\d\d \(in \d+ s\)$/);
        assert.ok(byId(w.id).controlUntil, 'its time is fixed on the item');
        const entry = runsEntry('r1');
        assert.equal(entry.state, 'waiting for event');
        assert.match(String(entry.detail), /^WAITING UNTIL/);
        assert.equal(entry.busy, undefined, 'no model turn held');
        await done(w);
        assert.match(String(byId(w.id).answerText), /^waited until /);
        // Abandoned by hand: the status set stays, the time is dropped.
        const long = await control('r1', { kind: 'wait-time', at: '2099-01-01T00:00' });
        await waitText(long.id, /^WAITING UNTIL 2099-01-01 00:00/);
        assert.deepEqual(queue().changeItemStatus(long.id, 'staged'), { ok: true });
        await settleQueue({ quietMs: 100 });
        assert.equal(byId(long.id).status, 'staged');
        assert.equal(byId(long.id).controlUntil, undefined);
        assert.equal(byId(long.id).controlWait, undefined);
    });

    test('QCIQ-11: wait-user', async () => {
        clear();
        const c = await control('r1', { kind: 'wait-user', text: 'Check the reconcile log', channel: 'telegram' });
        await waitText(c.id, /^WAITING FOR YOU: Check the reconcile log — Continue here or in USER NOTIFICATIONS$/);
        assert.deepEqual(checkpoints, [`open ${c.id} Check the reconcile log (telegram)`]);
        assert.ok(byId(c.id).controlOpenedAt);
        assert.equal(queue().continueCheckpoint('nope'), false);
        assert.equal(queue().continueCheckpoint(c.id), true);
        await done(c);
        assert.equal(byId(c.id).answerText, 'you continued');
        assert.deepEqual(checkpoints, [`open ${c.id} Check the reconcile log (telegram)`, `passed ${c.id} Check the reconcile log (telegram)`]);
        assert.equal(queue().continueCheckpoint(c.id), false, 'no longer waiting');
    });

    test('QCIQ-12: the acting kinds', async () => {
        clear();
        others = [{ windowId: 'w-b', quest: 'q2', runs: [{ run: 'main' }, { run: 'default' }] }];
        const run = async (raw: Record<string, unknown>): Promise<QueuedPrompt> => { const i = await control('r1', raw); await done(i); return byId(i.id); };
        assert.equal((await run({ kind: 'set-variable', name: 'phase', value: 'two' })).answerText, 'set phase = "two" in run r1');
        assert.equal((await run({ kind: 'set-variable', name: 'phase', value: '', quest: 'q2', run: 'main' })).answerText, 'deleted phase in run main of q2 (its window confirmed)');
        assert.equal((await run({ kind: 'set-aspect', aspect: 'language', choice: 'de', quest: '*' })).answerText, 'guideline choice language = de in 2 window(s) (its window confirmed)');
        assert.equal((await run({ kind: 'night-mode', on: true })).answerText, 'night mode on in 1 window(s)');
        assert.equal((await run({ kind: 'proceed', run: 'main', quest: 'q2' })).answerText, 'proceeded run main of q2 (its window confirmed)');
        assert.equal((await run({ kind: 'send-to-quest', quest: 'q2', send: { text: 'hello', run: 'main' } })).answerText, 'sent to q2');
        assert.deepEqual(acted, [
            'here set phase=two in r1 by q1/r1',
            'w-b set phase= in main by q1/r1',
            'here aspect language=de',
            'w-b aspect language=de',
            'here night on',
            'w-b proceed main by q1/r1',
            'send q2 {"text":"hello","run":"main"}',
        ]);
        refuse = 'unknown aspect "nope"';
        const refused = await run({ kind: 'set-aspect', aspect: 'nope', choice: 'x' });
        assert.deepEqual([refused.status, refused.error], ['error', 'unknown aspect "nope"']);
        queue().remove(refused.id);
        const lacking = await run({ kind: 'proceed', run: 'zz' });
        assert.match(String(lacking.error), /this window has no run "zz"/);
        queue().remove(lacking.id);
        // The heartbeat now: no quest keeper's heartbeat runs in this test window, so the item says so.
        const beat = await run({ kind: 'heartbeat' });
        assert.deepEqual([beat.status, beat.error], ['error', 'the quest keeper\'s heartbeat runs only in a quest\'s window']);
        queue().remove(beat.id);
        assert.deepEqual(readStoredControl({ kind: 'quest-refresh' }, undefined).control, { kind: 'heartbeat' }, 'the legacy kind of an entry file');
    });

    test('QCIQ-13: the + Control item menu queues the new kinds', async () => {
        clear();
        const win = vscodeStub.stub.window as Record<string, unknown>;
        const [realPick, realInput] = [win.showQuickPick, win.showInputBox];
        const picks: Array<(i: Record<string, unknown>) => boolean> = [];
        const inputs: string[] = [];
        win.showQuickPick = async (items: Array<Record<string, unknown>>) => { const want = picks.shift(); return want ? items.find(want) : undefined; };
        win.showInputBox = async () => inputs.shift();
        try {
            picks.push((i) => i.controlKind === 'wait-time');
            inputs.push('30m');
            const t = await pickAndQueueControlItem('r1', 'w-own');
            assert.deepEqual(byId(t!).control, { kind: 'wait-time', minutes: 30 });
            picks.push((i) => i.controlKind === 'wait-user', (i) => i.channel === 'telegram');
            inputs.push('Look at the build');
            const c = await pickAndQueueControlItem('r1', 'w-own');
            assert.deepEqual(byId(c!).control, { kind: 'wait-user', text: 'Look at the build', channel: 'telegram' });
            picks.push((i) => i.controlKind === 'night-mode', (i) => i.quest === '*', (i) => i.on === false);
            const n = await pickAndQueueControlItem('r1', 'w-own');
            assert.deepEqual(byId(n!).control, { kind: 'night-mode', quest: '*', on: false });
        } finally {
            win.showQuickPick = realPick;
            win.showInputBox = realInput;
            for (const i of [...queue().items]) { queue().remove(i.id); }
        }
    });

    test('QCIQ-14: control items wait for the other window\'s reply', async () => {
        clear();
        others = [{ windowId: 'w-b', quest: 'q2', runs: [{ run: 'main' }] }];
        const waitText = (id: string, re: RegExp): Promise<void> => until(`${id} waits ${re}`, () => re.test(byId(id).controlWait ?? ''));
        // Not answered yet: the item waits, it is not sent.
        holdReplies = true;
        const resume = await control('r1', { kind: 'run-resume', quest: 'q2', run: 'main' });
        await waitText(resume.id, /^waiting for window w-b to confirm$/);
        assert.equal(byId(resume.id).status, 'sending', 'no success before the reply');
        // Past the limit: still waiting (decision 2), now saying the request was not taken.
        (queue() as unknown as { _replyLateMs: number })._replyLateMs = 0;
        await waitText(resume.id, /^waiting for window w-b to take the request$/);
        assert.equal(byId(resume.id).status, 'sending');
        // The window takes it and replies: sent, with the confirmation.
        unanswered.clear();
        await done(resume);
        assert.deepEqual([byId(resume.id).status, byId(resume.id).answerText], ['sent', 'resumed run main of q2 (its window confirmed)']);
        assert.deepEqual(withdrawn, [], 'an answered request is not withdrawn');

        // Stopped by hand while waiting: the request is withdrawn (it does not act later by surprise).
        const pause = await control('r1', { kind: 'run-pause', quest: 'q2', run: 'main' });
        await waitText(pause.id, /^waiting for window w-b to take the request$/);
        const pending = [...unanswered];
        assert.equal(pending.length, 1);
        assert.deepEqual(queue().changeItemStatus(pause.id, 'staged'), { ok: true });
        await until('the request withdrawn', () => withdrawn.length === 1);
        assert.deepEqual(withdrawn, pending);
        assert.equal(byId(pause.id).status, 'staged');
        queue().remove(pause.id);

        (queue() as unknown as { _replyLateMs: number })._replyLateMs = 120_000;
        // An acting kind to another window waits the same way.
        holdReplies = true;
        const setVar = await control('r1', { kind: 'set-variable', name: 'phase', value: 'three', quest: 'q2', run: 'main' });
        await waitText(setVar.id, /^waiting for window w-b to confirm$/);
        unanswered.clear();
        await done(setVar);
        assert.equal(byId(setVar.id).answerText, 'set phase = "three" in run main of q2 (its window confirmed)');

        // A refusal is the item's error.
        holdReplies = false;
        replyErrors.set(`req${requestSeq + 1}`, 'this window has no run "main"');
        const refused = await control('r1', { kind: 'run-start', quest: 'q2', run: 'main' });
        await done(refused);
        assert.equal(byId(refused.id).status, 'error');
        assert.equal(byId(refused.id).error, 'window w-b: this window has no run "main"');

        // Run again after this window's reload with the requests it had sent: one taken already — it waits for its reply
        // and sends nothing again; none taken — they are withdrawn and sent afresh.
        const again = async (taken: boolean): Promise<QueuedPrompt> => {
            const checked = validateQueueControl({ kind: 'proceed', quest: 'q2', run: 'main' });
            assert.ok(checked.ok);
            const i = await queue().enqueue({ originalText: controlText(checked.control), control: checked.control, run: 'r9', initialStatus: 'staged', deferSend: true });
            const old: RequestHandle = { id: `old-${taken}`, file: '', to: 'quest q2', sentAt: Date.now() };
            if (!taken) { unanswered.add(old.id); }
            byId(i.id).controlRequests = [old];
            queue().setRunQueueSettings('r9', { autoSend: true, autoPause: false });
            assert.deepEqual(queue().changeItemStatus(i.id, 'pending'), { ok: true });
            await done(i);
            return byId(i.id);
        };
        acted.length = 0;
        withdrawn.length = 0;
        const carried = await again(true);
        assert.equal(carried.answerText, '▶ proceed: the process of run main (q2) moves on: sent before this window was reloaded (its window confirmed)');
        assert.deepEqual(acted, [], 'not proceeded twice');
        assert.equal(carried.controlRequests, undefined);
        const resent = await again(false);
        assert.deepEqual(withdrawn, ['old-false']);
        assert.deepEqual(acted, ['w-b proceed main by q1/r9']);
        assert.equal(resent.answerText, 'proceeded run main of q2 (its window confirmed)');

        // Where the live host sends a request: the quest when it has one window here (or none: being reloaded).
        const wins: ControlWindow[] = [{ windowId: 'w-b', quest: 'q2', runs: [] }, { windowId: 'w-c', quest: 'q3', runs: [] }, { windowId: 'w-d', quest: 'q3', runs: [] }, { windowId: 'w-e', quest: 'default', runs: [] }];
        assert.deepEqual(requestTargetOf('w-b', wins), { quest: 'q2' });
        assert.equal(requestTargetOf('w-c', wins), 'w-c', 'two windows of q3: the window itself');
        assert.equal(requestTargetOf('w-e', wins), 'w-e', 'no quest');
        assert.deepEqual(requestTargetOf('w-gone', wins, 'q2'), { quest: 'q2' }, 'a reloaded window: by the quest its row names');
        assert.equal(requestTargetOf('w-gone', wins), 'w-gone');
    });
});

describe('Notify and Wait for notifications (08_cex8)', () => {
    const waitText = (id: string, re: RegExp): Promise<void> => until(`${id} waits ${re}`, () => re.test(byId(id).controlWait ?? ''));
    const storeFile = path.join(SANDBOX, 'storage', 'collab', 'notifications.jsonl');
    // This window's store and another window's, on the one file of the machine.
    const here = new NotificationStore(storeFile);
    const otherWindow = new NotificationStore(storeFile);
    setNotificationStore(here);
    after(() => setNotificationStore(undefined));

    test('QCIQ-15: Notify, Wait, the timeout, a reload and a Wait holding its step', async () => {
        clear();
        // A Wait released by a Notify in another window.
        const w = await control('r1', { kind: 'wait-notifications', names: ['built', 'tested'] });
        await waitText(w.id, /^⏸ wait for built, tested \(0 of 2\)$/);
        assert.equal(byId(w.id).status, 'sending');
        assert.deepEqual(runsEntry('r1'), { run: 'r1', state: 'waiting for event', detail: '⏸ wait for built, tested (0 of 2)', pending: 0 } as never);
        otherWindow.notify(['built'], 'q2/main');
        queue().wakeControlWaits();
        await waitText(w.id, /\(1 of 2\)$/);
        otherWindow.notify(['tested'], 'q2/main');
        queue().wakeControlWaits();
        await done(w);
        assert.deepEqual([byId(w.id).status, byId(w.id).answerText], ['sent', 'notified: built, tested']);

        // A Notify item: written by this quest and run, sent at once; a Wait reached after it is done at once.
        const n = await control('r2', { kind: 'notify-names', names: ['docs'], release: 'tom_uam@1.2.0', data: { pages: 3 } });
        await done(n);
        assert.deepEqual([byId(n.id).status, byId(n.id).answerText], ['sent', 'notified docs (tom_uam@1.2.0)']);
        assert.deepEqual(otherWindow.list({ names: ['docs'] }).map((e) => [e.by, e.release, e.data]), [['q1/r2', 'tom_uam@1.2.0', { pages: 3 }]]);
        const after1 = await control('r1', { kind: 'wait-notifications', names: ['docs'], release: 'tom_uam@1.2.0' });
        await done(after1);
        assert.equal(byId(after1.id).answerText, 'notified: docs');
        // Another release's Wait does not see it.
        const otherRelease = await control('r3', { kind: 'wait-notifications', names: ['docs'], release: 'tom_uam@1.3.0' });
        await waitText(otherRelease.id, /\(0 of 1\)$/);
        queue().remove(otherRelease.id);

        // The timeout: an error that needs attention.
        const t = await control('r1', { kind: 'wait-notifications', names: ['never'], timeoutMinutes: 0.003 });
        await done(t);
        assert.equal(byId(t.id).status, 'error');
        assert.equal(byId(t.id).error, 'timed out after 0.003 minute(s): still missing never (needs attention)');
        assert.equal(byId(t.id).needsAttention, 'waited 0.003 minute(s) for never');
        queue().remove(t.id);

        // A reload: run again, it keeps the time its lane first reached it (the timeout counts from then) and looks at
        // the store at once (a Notify while the window was away is found).
        const reload = async (raw: Record<string, unknown>, openedMsAgo: number): Promise<QueuedPrompt> => {
            const checked = validateQueueControl(raw);
            assert.ok(checked.ok);
            const i = await queue().enqueue({ originalText: controlText(checked.control), control: checked.control, run: 'r4', initialStatus: 'staged', deferSend: true });
            byId(i.id).controlOpenedAt = new Date(Date.now() - openedMsAgo).toISOString();
            queue().setRunQueueSettings('r4', { autoSend: true, autoPause: false });
            assert.deepEqual(queue().changeItemStatus(i.id, 'pending'), { ok: true });
            return byId(i.id);
        };
        const late = await reload({ kind: 'wait-notifications', names: ['away'], timeoutMinutes: 0.5 }, 60_000);
        await done(late);
        assert.match(String(byId(late.id).error), /^timed out after 0\.5 minute\(s\)/, 'the minute before the reload counts');
        queue().remove(late.id);
        otherWindow.notify(['away'], 'q2/main');
        const found = await reload({ kind: 'wait-notifications', names: ['away'], timeoutMinutes: 60 }, 60_000);
        await done(found);
        assert.deepEqual([byId(found.id).status, byId(found.id).answerText], ['sent', 'notified: away']);

        // A Wait as a child of a step holds it: the step's process-move marker waits while the Wait waits, and moves
        // once the name is in the store.
        const child = await control('r5', { kind: 'wait-notifications', names: ['ready'] });
        await waitText(child.id, /\(0 of 1\)$/);
        const step = { proceedId: 'p-1' } as never;
        const marker = { id: 'm-1', status: 'pending', processRun: step, processMove: { kind: 'proceed', label: 'Proceed', to: 'build/test' } } as never;
        const verdict = (): string => markerVerdict([{ ...byId(child.id), processRun: step }, marker], marker);
        assert.equal(verdict(), 'wait');
        otherWindow.notify(['ready'], 'q2/main');
        queue().wakeControlWaits();
        await done(child);
        assert.equal(verdict(), 'move');
    });
});

describe('control items over a reload (ctrlstuck1)', () => {
    /** A silence item of run `run` as a reload leaves it: `sending` before, its requests on record. */
    const carried = async (run: string, requests: Array<RequestHandle & { reply?: { ok: boolean; window: string; at: string } }>): Promise<QueuedPrompt> => {
        const checked = validateQueueControl({ kind: 'silence' });
        assert.ok(checked.ok);
        const i = await queue().enqueue({ originalText: controlText(checked.control), control: checked.control, run, initialStatus: 'staged', deferSend: true });
        byId(i.id).controlRequests = requests;
        queue().setRunQueueSettings(run, { autoSend: true, autoPause: false });
        assert.deepEqual(queue().changeItemStatus(i.id, 'pending'), { ok: true });
        return i;
    };
    const req = (id: string, to: string, reply?: string) => ({ id, file: '', to, sentAt: Date.now() - 5_000, ...(reply ? { reply: { ok: true, window: reply, at: '2026-12-31T14:40:20Z' } } : {}) });

    test('CQ-16: the replies kept over a reload, the unknown ones named, never waiting forever', async () => {
        clear();
        (queue() as unknown as { _carriedReplyMs: number })._carriedReplyMs = 150;
        // One reply read before the reload (recorded), one taken whose reply is gone, one taken whose reply is there.
        lostReplies.add('lost-1');
        const some = await carried('r16', [req('read-1', 'w-b', 'w-b'), req('lost-1', 'quest q3'), req('there-1', 'w-d')]);
        await done(some);
        assert.equal(byId(some.id).status, 'sent');
        assert.equal(byId(some.id).answerText, 'silenced the workspace: sent before this window was reloaded (2 windows confirmed, 1 unknown (reload))');
        assert.deepEqual(byId(some.id).controlReport?.map((e) => [e.to, e.state]), [['w-b', 'confirmed'], ['quest q3', 'unknown'], ['w-d', 'confirmed']]);
        assert.deepEqual(queue().controlProgressOf(some.id)?.map((r) => [r.label, r.state]), [['window w-b', 'confirmed'], ['the window of q3', 'unknown'], ['window w-d', 'confirmed']], 'the body lists them, also once done');
        assert.deepEqual(withdrawn, [], 'an unknown one is not withdrawn: it was taken');
        // Every reply gone, its silence in force: at once, without the bounded wait.
        (queue() as unknown as { _carriedReplyMs: number })._carriedReplyMs = 600_000;
        for (const id of ['gone-1', 'gone-2']) { lostReplies.add(id); }
        const checked = validateQueueControl({ kind: 'silence' });
        assert.ok(checked.ok);
        const gone = await carried('r16b', [req('gone-1', 'quest q2'), req('gone-2', 'quest q3')]);
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        (require('../../services/workspaceSilence.js') as typeof import('../../services/workspaceSilence')).writeWorkspaceSilence({ quest: 'q1', run: 'r16b', windowId: 'w-own', itemId: gone.id, since: new Date().toISOString() });
        queue().wakeControlWaits();
        await done(gone);
        assert.equal(byId(gone.id).answerText, 'silenced the workspace: sent before this window was reloaded (2 unknown (reload))');
        queue().liftSilence();
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        (require('../../services/workspaceSilence.js') as typeof import('../../services/workspaceSilence')).writeWorkspaceSilence(undefined);

        // A reply is recorded on its request the moment it is read; the wait names 3 windows and `+N more`.
        others = ['w-1', 'w-2', 'w-3', 'w-4', 'w-5'].map((windowId) => ({ windowId, quest: `q-${windowId}`, runs: [{ run: 'main' }] }));
        holdReplies = true;
        const silence = await control('r16c', { kind: 'silence' });
        await until('the wait text', () => /^waiting for window w-1, window w-2, window w-3 \+2 more to confirm$/.test(byId(silence.id).controlWait ?? ''));
        const first = byId(silence.id).controlRequests![0];
        unanswered.delete(first.id);
        await until('the first reply recorded', () => byId(silence.id).controlRequests?.find((r) => r.id === first.id)?.reply?.window === 'w-1');
        assert.equal(byId(silence.id).status, 'sending', 'the others still open');
        assert.deepEqual(queue().controlProgressOf(silence.id)?.map((r) => r.state), ['confirmed', 'untaken', 'untaken', 'untaken', 'untaken']);
        unanswered.clear();
        await done(silence);
        assert.match(byId(silence.id).answerText ?? '', /^silenced the workspace: \d+ run\(s\) held in 6 window\(s\) \(5 windows confirmed\)$/);
        queue().liftSilence();
    });

    test('CQ-17: lifted by hand, and removed while at work', async () => {
        clear();
        others = [{ windowId: 'w-b', quest: 'q2', runs: [{ run: 'main' }] }];
        holdReplies = true;
        const silence = await control('r17', { kind: 'silence' });
        const next = await queue().enqueue({ originalText: 'after the silence', run: 'r17', initialStatus: 'pending', deferSend: true });
        await until('waiting', () => /^waiting for window w-b to confirm$/.test(byId(silence.id).controlWait ?? ''));
        const open = [...unanswered];
        queue().liftSilence({ by: 'by hand' });
        assert.equal(byId(silence.id).status, 'sent', 'ended at once');
        assert.match(byId(silence.id).answerText ?? '', /^silenced the workspace; lifted by hand at \d\d:\d\d$/);
        await until('its request withdrawn', () => open.every((id) => withdrawn.includes(id)));
        assert.deepEqual(byId(silence.id).controlReport?.map((e) => e.state), ['withdrawn']);
        await until('its lane goes on', () => byId(next.id).status !== 'pending');

        // Removed while at work: the confirmation says what it did; its unanswered request is withdrawn.
        clear();
        others = [{ windowId: 'w-b', quest: 'q2', runs: [{ run: 'main' }] }];
        holdReplies = true;
        const again = await control('r17b', { kind: 'silence' });
        await until('waiting', () => /^waiting for window w-b to confirm$/.test(byId(again.id).controlWait ?? ''));
        assert.match(queue().controlRemovalNote(again.id) ?? '', /^0 of 1 window\(s\) confirmed; the 1 unanswered request\(s\) are withdrawn\. The workspace is silenced \(since .+\); removing the item does not lift it: use Lift silence\.$/);
        assert.equal(queue().controlRemovalNote(next.id), undefined, 'not a sending control item: no confirmation');
        const pending = [...unanswered];
        queue().remove(again.id);
        await until('withdrawn', () => pending.every((id) => withdrawn.includes(id)));
        queue().liftSilence();
    });

    /** The command's ports over this window's queue; `answers` picks the rows (a predicate per question; none: Escape). */
    function commandPorts(answers: Array<((row: { label: string; value: unknown }) => boolean) | undefined>, asked: string[][] = [], infos: string[] = []): SilenceCommandPorts {
        return {
            current: () => queue().silence,
            pick: async (title, placeholder, rows) => {
                asked.push([title, placeholder, ...rows.map((r) => `${r.label}${r.detail ? ` — ${r.detail}` : ''}`)]);
                const want = answers.shift();
                return want ? rows.find((r) => want(r))?.value : undefined;
            },
            runs: () => queue().knownRuns(),
            start: (input) => queue().startSilence(input),
            lift: () => ({ told: (host.publishSilence(undefined), others.length), ...queue().liftSilence({ by: 'by hand' }) }),
            info: (m) => { infos.push(m); },
        };
    }
    const yes = (r: { value: unknown }): boolean => r.value === true;
    const soft = (r: { value: unknown }): boolean => r.value === 'soft';
    const none = (r: { label: string }): boolean => r.label === 'None';

    test('QCIQ-18: the command, no run left working', async () => {
        clear();
        others = [{ windowId: 'w-b', quest: 'q2', runs: [{ run: 'main' }] }];
        for (const run of ['default', 'r3', 'r2']) { await queue().enqueue({ originalText: `idle in ${run}`, run, initialStatus: 'staged' }); }
        queue().setRunAutoSend('default', true, 'test');
        queue().setRunAutoSend('r3', true, 'test');
        queue().setRunAutoSend('r2', false, 'test'); // paused by the user before the silence
        // Escape at each question: nothing changes.
        for (let n = 0; n < 3; n++) {
            const answers = [yes, soft, none].slice(0, n);
            assert.equal(await runSilenceCommand(commandPorts([...answers, undefined])), 'cancelled', `escape at question ${n + 1}`);
            assert.equal(queue().silence, undefined);
            assert.equal(published.length, 0);
        }
        const asked: string[][] = [];
        const infos: string[] = [];
        assert.equal(await runSilenceCommand(commandPorts([yes, soft, none], asked, infos)), 'silenced');
        assert.ok(asked[0].some((l) => l.includes(SILENCE_HOLDS)), 'the confirmation says what is held');
        assert.match(SILENCE_HOLDS, /interrupted and paused.*timers, on_done follow-ups, done notifications and incoming items are held; the chat panels still send, with a warning/);
        assert.deepEqual(asked[1].slice(2), ['Hold them at their next hold point', 'Cancel them now']);
        assert.equal(asked[2][2], 'None', 'none is the first (default) answer');
        const file = readWorkspaceSilence()!;
        assert.deepEqual([file.by, file.itemId, file.run, file.quest, file.windowId], ['command', COMMAND_SILENCE_ID, '', 'q1', 'w-own']);
        assert.equal(published.length, 1, 'the other windows told');
        assert.match(silenceBanner(file), /^Silenced by you \(command\) since \d\d:\d\d$/);
        assert.match(infos[0], /^Silenced by you \(command\) since \d\d:\d\d: 2 window\(s\) told/);
        assert.ok(['default', 'r3', 'r2'].every((r) => queue().heldRuns.includes(r)), 'every run of this window held');
        const timed = await queue().enqueue({ originalText: 'a timer', type: 'timed', initialStatus: 'pending' });
        const onDone = await queue().enqueueNext({ originalText: 'an on_done', automatic: true });
        assert.deepEqual([timed, onDone].map((i) => byId(i.id).status), ['staged', 'staged']);
        // Lift silence: exactly what it switched off comes back.
        assert.equal(await runSilenceCommand(commandPorts([yes])), 'lifted', 'the command offers Lift silence while silenced');
        assert.equal(queue().silence, undefined);
        assert.equal(readWorkspaceSilence(), undefined);
        assert.ok(!queue().heldRuns.includes('default') && !queue().heldRuns.includes('r3'), 'what it paused resumes');
        assert.ok(queue().heldRuns.includes('r2'), 'a run the user had paused stays paused');
        for (const i of [timed, onDone]) { assert.ok(['pending', 'sending'].includes(byId(i.id).status), `${i.originalText}: ${byId(i.id).status}`); }
    });

    test('QCIQ-19: a run left working', async () => {
        clear();
        queue().setRunAutoSend('default', true, 'test');
        await queue().enqueue({ originalText: 'idle in rk', run: 'rk', initialStatus: 'staged' });
        assert.equal(await runSilenceCommand(commandPorts([yes, soft, (r) => r.label === 'rk'])), 'silenced');
        assert.equal(readWorkspaceSilence()?.run, 'rk');
        assert.match(silenceBanner(readWorkspaceSilence()!), /^Silenced by you \(command\) since \d\d:\d\d, q1\/rk left working$/);
        assert.ok(queue().heldRuns.includes('default'));
        const work = await turnInFlight('rk');
        assert.equal(byId(work.id).status, 'sending', 'the run left working keeps sending');
        // The silence read back at a restart spares the same run.
        queue().applySilence(readWorkspaceSilence()!, { sparedRun: 'rk' });
        assert.ok(!queue().heldRuns.includes('rk'));
        SoftInterruptRegistry.instance.clear(work.id);
        queue().liftSilence();
    });

    test('QCIQ-20: hard; already silenced', async () => {
        clear();
        const work = await turnInFlight('r5');
        assert.equal(await runSilenceCommand(commandPorts([yes, (r) => r.value === 'hard', none])), 'silenced');
        assert.equal(readWorkspaceSilence()?.hard, true);
        await until('cancelled', () => byId(work.id).status === 'interrupted');
        const before = JSON.stringify(readWorkspaceSilence());
        const infos: string[] = [];
        const asked: string[][] = [];
        assert.equal(await runSilenceCommand(commandPorts([(r) => r.value === false], asked, infos)), 'kept');
        assert.equal(asked[0][0], 'The workspace is silenced already');
        assert.match(asked[0][1], /^Silenced by you \(command\) since \d\d:\d\d — lift it\?$/, 'who silenced and since when');
        assert.equal(asked[0][2], '$(unmute) Lift silence', 'Lift silence offered');
        assert.equal(JSON.stringify(readWorkspaceSilence()), before, 'nothing changed');
        assert.match(infos[0], /stays silenced: Silenced by you \(command\)/);
        queue().liftSilence();
    });

    test('QCIQ-21: the failure notice; an unsilence item lifts it', async () => {
        clear();
        const items = [{ id: 's1', status: 'sent', run: 'rec' }, { id: 'f1', status: 'error', run: 'rec' }, { id: 'f2', status: 'error', run: 'other' }];
        const itemSilence = { quest: 'q1', run: 'rec', windowId: 'w-own', itemId: 's1', since: new Date().toISOString() };
        assert.deepEqual(silenceFailures(itemSilence, items, 'w-own', new Set()).map((i) => i.id), ['f1'], 'a silence item: its run\'s failure');
        assert.deepEqual(silenceFailures(itemSilence, items, 'w-other', new Set()), [], 'another window\'s silence');
        const commandSilence = { ...itemSilence, itemId: COMMAND_SILENCE_ID, by: 'command' as const };
        assert.deepEqual(silenceFailures(commandSilence, items, 'w-own', new Set()), [], 'a command silence: never');
        assert.deepEqual(silenceFailures({ ...commandSilence, run: '' }, [{ id: 'x', status: 'error' }], 'w-own', new Set()), [], 'nor a default-run error');
        // An unsilence item lifts a command silence as before.
        const idle = await queue().enqueue({ originalText: 'idle in rl', run: 'rl', initialStatus: 'staged' });
        assert.equal(await runSilenceCommand(commandPorts([yes, soft, (r) => r.label === 'rl'])), 'silenced');
        queue().remove(idle.id); // the run is known now; its lane holds only the unsilence item
        const lift = await control('rl', { kind: 'unsilence' });
        await done(lift);
        assert.equal(byId(lift.id).status, 'sent', String(byId(lift.id).error));
        assert.equal(queue().silence, undefined);
        assert.equal(readWorkspaceSilence(), undefined);
    });

    test('QCIQ-22: contributed, registered, offered by state', () => {
        const pkg = JSON.parse(fs.readFileSync(path.join(EXT_ROOT, 'package.json'), 'utf8')) as { contributes: { commands: Array<{ command: string; title: string; category?: string }>; menus: { commandPalette: Array<{ command: string; when?: string }> } } };
        const commands = pkg.contributes.commands;
        const silence = commands.findIndex((c) => c.command === 'tomAi.queue.silence');
        const lift = commands.findIndex((c) => c.command === 'tomAi.queue.liftSilence');
        assert.ok(silence >= 0 && lift === silence + 1, 'next to the lift command');
        assert.deepEqual([commands[silence].title, commands[silence].category], ['@T: Silence the Workspace', commands[lift].category]);
        const when = (c: string): string | undefined => pkg.contributes.menus.commandPalette.find((m) => m.command === c)?.when;
        assert.equal(when('tomAi.queue.silence'), '!tomAi.workspaceSilenced');
        assert.equal(when('tomAi.queue.liftSilence'), 'tomAi.workspaceSilenced');
        const hostSource = fs.readFileSync(path.join(EXT_ROOT, 'src', 'handlers', 'queueControlHost.ts'), 'utf8');
        assert.match(hostSource, /export const SILENCE_COMMAND = 'tomAi\.queue\.silence';/);
        assert.match(hostSource, /registerCommand\(SILENCE_COMMAND, /);
        assert.match(hostSource, /export const SILENCED_CONTEXT_KEY = 'tomAi\.workspaceSilenced';/);
    });
});
