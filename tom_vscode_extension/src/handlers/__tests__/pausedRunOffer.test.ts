/**
 * Queuing into a paused run asks whether to start it (pausedrun1; handlers/pausedRunOffer.ts), through the real chat
 * panel provider, queue and pickers under the vscode stub.
 *
 *   PRO-1 the verdict: a paused run asks (Start the run first, Send just this one, Leave it paused); a running run asks
 *         nothing; a silenced workspace offers Lift silence, naming who silenced it and since when; a run held by a
 *         process names the hold and offers nothing
 *   PRO-2 the answers, a queue standing in: Start the run turns auto-send on; Send just this one sends only the item and
 *         keeps the run paused; Leave it paused and a dismissed question change nothing; Lift silence lifts it; a held
 *         run is only told
 *   PRO-3 every queuing place of the chat panel asks about its run and item: Save to Queue (the default run), Queue
 *         next, Queue on top, the person-icon buttons (the panel's run); a staged item asks nothing
 *   PRO-4 the busy-session choice Run next asks about the queued item; an ask's prompt button queued into its run asks
 *   PRO-5 every send-prompt button (queuePromptInQuest) asks with the page's picker (the phone's) when it came from a page
 *   PRO-6 on the real queue, answered through a page picker (the phone's): Leave it paused keeps the item pending; Send
 *         just this one sends only its item, the run paused; Start the run sets the run going, the waiting item sent too; a running
 *         run asks nothing; a silenced workspace asks to lift the silence and Lift silence lifts it
 */

/* eslint-disable @typescript-eslint/naming-convention -- chat-variable names */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_270102_pausedrun1_offer-')));
const WS = path.join(SANDBOX, 'ws');
const HOME = path.join(SANDBOX, 'home');
const QUEST = 'q1';
function put(rel: string, text: string): void {
    const abs = path.join(WS, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
}
put(`_ai/quests/${QUEST}/overview.${QUEST}.md`, '# Q1\n');
put('.tom/tom_vscode_extension.json', JSON.stringify({
    anthropic: { profiles: [{ id: 'p', name: 'P', systemPrompt: '', configurationId: 'c', isDefault: true }], configurations: [{ id: 'c', name: 'C', model: 'claude-test', transport: 'agentSdk' }] },
}));
fs.mkdirSync(HOME, { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [WS] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(WS, `${QUEST}.code-workspace`), scheme: 'file' };

import { ChatVariablesStore } from '../../managers/chatVariablesStore.js';
import { ProcessStateStore } from '../../managers/processStateStore.js';
import { TimerEngine } from '../../managers/timerEngine.js';
import { PromptQueueManager } from '../../managers/promptQueueManager.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { TrailService } from '../../services/trailService.js';
import { setExtensionPath } from '../handler_shared.js';
import { registerChatPanel } from '../chatPanel-handler.js';
import { AnthropicHandler } from '../anthropic-handler.js';
import { trackChatSend } from '../chatQueueTracking.js';
import { resolveBusySession, __setBusySessionPickForTests } from '../busySessionChoice.js';
import { queuePromptInQuest } from '../queueTargetPicker.js';
import { liveQueuePrompt } from '../askUser-handler.js';
import {
    PAUSED_RUN_ANSWERS, pausedRunQuestion, pausedRunVerdict, resolvePausedRun, setPausedRunOfferForTests,
    type PausedRunQueue, type PausedRunVerdict,
} from '../pausedRunOffer.js';
import type { PickerPort } from '../../utils/pageHost.js';
import { settleQueue } from '../../tools/__tests__/_queueWait.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const memento = (): unknown => {
    const values = new Map<string, unknown>();
    return { get: (k: string, d?: unknown) => values.has(k) ? values.get(k) : d, update: async (k: string, v: unknown) => { values.set(k, v); }, keys: () => [...values.keys()], setKeysForSync: () => undefined };
};
const subscriptions: Array<{ dispose?: () => unknown }> = [];
const storage = path.join(SANDBOX, 'storage');
fs.mkdirSync(storage, { recursive: true });
const context = {
    subscriptions, extensionPath: EXT, extensionUri: { fsPath: EXT, scheme: 'file' },
    globalStorageUri: { fsPath: storage, scheme: 'file' }, storageUri: { fsPath: storage, scheme: 'file' }, logUri: { fsPath: storage, scheme: 'file' },
    globalStoragePath: storage, storagePath: storage, logPath: storage, globalState: memento(), workspaceState: memento(),
    asAbsolutePath: (rel: string) => path.join(EXT, rel),
} as never;
setExtensionPath(EXT);
TomAiConfiguration.init(context);
TrailService.init(context);
ChatVariablesStore.init(context);
ProcessStateStore.init(context);
TimerEngine.init(context);
PromptQueueManager.init(context);
registerChatPanel(context);
// The model stands in: a send answers at once.
const handler = AnthropicHandler.instance as Json;
const originalSend = handler.sendMessage;
handler.sendMessage = async () => ({ text: 'done', turnsUsed: 1, toolCallCount: 0 });
after(() => {
    handler.sendMessage = originalSend;
    setPausedRunOfferForTests(undefined);
    for (const stop of [() => PromptQueueManager.instance.dispose(), () => TimerEngine.instance.dispose()]) {
        try { stop(); } catch { /* not started */ }
    }
    for (const s of subscriptions.splice(0)) { try { s.dispose?.(); } catch { /* already gone */ } }
    vscodeStub.restore();
    fs.rmSync(SANDBOX, { recursive: true, force: true });
});

const provider = (): Json => subscriptions.find((d) => d && (d as { constructor?: { name?: string } }).constructor?.name === 'ChatPanelViewProvider');
const queue = (): PromptQueueManager => PromptQueueManager.instance;

/** A queue standing in for the answers' tests. */
function fakeQueue(o: { autoSend?: boolean; silence?: PausedRunQueue['silence']; items?: PausedRunQueue['items'] } = {}): PausedRunQueue & { calls: string[] } {
    const calls: string[] = [];
    return {
        calls,
        runQueueSettings: () => ({ autoSend: o.autoSend ?? false }),
        silence: o.silence,
        items: o.items ?? [],
        setRunAutoSend: (run, on) => { calls.push(`autoSend ${run} ${on}`); },
        sendNow: async (id) => { calls.push(`sendNow ${id}`); },
        liftSilence: () => { calls.push('lift'); return { runs: 1, staged: 0 }; },
    };
}

/** The offers the places made, the live offer standing aside. */
function recordOffers(): Array<{ run: string; itemId: string; port?: PickerPort }> {
    const offers: Array<{ run: string; itemId: string; port?: PickerPort }> = [];
    setPausedRunOfferForTests(async (run, itemId, port) => { offers.push({ run, itemId, ...(port ? { port } : {}) }); return 'none'; });
    return offers;
}

/** A page's picker (the phone's) that answers `label`, and keeps what it was shown. */
function phonePicker(label: string | undefined): PickerPort & { shown: Array<{ title: string; labels: string[]; active?: string }> } {
    const shown: Array<{ title: string; labels: string[]; active?: string }> = [];
    return {
        shown,
        pick: async <T>(r: { title: string; items: Array<{ label: string; value?: T; active?: boolean }> }) => {
            shown.push({ title: r.title, labels: r.items.map((i) => i.label), ...(r.items.find((i) => i.active) ? { active: r.items.find((i) => i.active)!.label } : {}) });
            const row = r.items.find((i) => i.label === label);
            return row ? { label: row.label, value: row.value } : undefined;
        },
        input: async () => undefined,
        confirm: async () => false,
    } as never;
}

describe('queuing into a paused run', () => {
    test('PRO-1: the verdict', () => {
        assert.deepEqual(pausedRunVerdict(fakeQueue(), 'r2', 'i1'), { kind: 'paused', run: 'r2' });
        const paused = pausedRunQuestion({ kind: 'paused', run: 'r2' });
        assert.match(paused.text, /^Run r2 is paused\. Start it\?/);
        assert.deepEqual(paused.answers.map((a) => PAUSED_RUN_ANSWERS[a]), ['Start the run', 'Send just this one', 'Leave it paused'], 'Start the run first');
        assert.deepEqual(pausedRunVerdict(fakeQueue({ autoSend: true }), 'r2', 'i1'), { kind: 'none' }, 'a running run asks nothing');
        const silenced = pausedRunVerdict(fakeQueue({ silence: { by: 'command', quest: QUEST, run: '', itemId: 'command', since: '2027-01-02T09:00:00Z' } }), 'r2', 'i1') as Extract<PausedRunVerdict, { kind: 'silenced' }>;
        assert.equal(silenced.kind, 'silenced');
        const sq = pausedRunQuestion(silenced);
        assert.match(sq.text, /silenced \(with the command @T: Silence the Workspace, since 2027-01-02T09:00:00Z\)/);
        assert.deepEqual(sq.answers.map((a) => PAUSED_RUN_ANSWERS[a]), ['Lift silence', 'Leave it silenced'], 'no Start the run');
        const byItem = pausedRunVerdict(fakeQueue({ silence: { quest: QUEST, run: 'r9', itemId: 'sil1', since: 't' } }), 'r2', 'i1') as Extract<PausedRunVerdict, { kind: 'silenced' }>;
        assert.match(byItem.by, /the silence control item sil1 of run r9 \(quest q1\)/);
        const held = pausedRunVerdict(fakeQueue({ items: [
            { id: 'p1', status: 'todo-blocked', run: 'r2', process: { id: 'tom_specs', todo: 'rel1' }, processHold: { kind: 'phase-hold', text: 'phase 3 waits for gate G2' } },
            { id: 'p2', status: 'sending', run: 'r2', process: { id: 'change', todo: 't2' } },
            { id: 'x', status: 'todo-blocked', run: 'other', processHold: { kind: 'lease-wait', text: 'not this run' } },
        ] }), 'r2', 'i1') as Extract<PausedRunVerdict, { kind: 'held' }>;
        assert.deepEqual(held.holds, ['the process tom_specs on rel1 holds at a phase-hold: phase 3 waits for gate G2', 'the process change on t2 runs in the lane']);
        assert.deepEqual(pausedRunQuestion(held).answers, [], 'nothing that bypasses the hold');
        assert.match(pausedRunQuestion(held).text, /Run r2 is paused and held by a process: the process tom_specs on rel1 holds at a phase-hold/);
    });

    test('PRO-2: the answers', async () => {
        const run = async (q: ReturnType<typeof fakeQueue>, label: string | undefined) => {
            const told: string[] = [];
            const outcome = await resolvePausedRun({ queue: q, ask: async () => label, tell: (t) => { told.push(t); } }, 'r2', 'i1');
            return { outcome, calls: q.calls, told };
        };
        assert.deepEqual(await run(fakeQueue(), 'Start the run'), { outcome: 'started', calls: ['autoSend r2 true'], told: [] });
        assert.deepEqual(await run(fakeQueue(), 'Send just this one'), { outcome: 'sentOne', calls: ['sendNow i1'], told: [] }, 'the run stays paused');
        assert.deepEqual(await run(fakeQueue(), 'Leave it paused'), { outcome: 'left', calls: [], told: [] });
        assert.deepEqual(await run(fakeQueue(), undefined), { outcome: 'left', calls: [], told: [] }, 'dismissed: nothing changes');
        assert.deepEqual(await run(fakeQueue({ silence: { quest: QUEST, run: '', itemId: 'command', by: 'command', since: 't' } }), 'Lift silence'), { outcome: 'lifted', calls: ['lift'], told: [] });
        const held = await run(fakeQueue({ items: [{ id: 'p1', status: 'todo-blocked', run: 'r2', processHold: { kind: 'lease-wait', text: 'waits for tom_core' } }] }), 'Start the run');
        assert.equal(held.outcome, 'held');
        assert.deepEqual(held.calls, [], 'a held run is not started');
        assert.match(held.told[0], /held by a process: the item "p1" holds at a lease-wait: waits for tom_core/);
        assert.deepEqual(await run(fakeQueue({ autoSend: true }), 'Start the run'), { outcome: 'none', calls: [], told: [] });
    });

    test('PRO-3: the chat panel\'s queuing places', async () => {
        const offers = recordOffers();
        queue().autoSendEnabled = false;
        await provider()._handleAddToQueue('save to queue', '', '1', { transport: 'anthropic' }, { section: 'anthropic' });
        await provider()._handleAddToQueue('queue next', '', '1', { transport: 'anthropic', next: true }, { section: 'anthropic' });
        await provider()._handleAddToQueue('queue on top', '', '1', { transport: 'anthropic', top: true }, { section: 'anthropic' });
        await provider()._handleAddToQueue('the panel target', '', '1', { transport: 'anthropic', usePanelTarget: true, anthropicProfileId: 'p' }, { section: 'anthropic' });
        await provider()._handleAddToQueue('staged', '', '1', { transport: 'anthropic', staged: true }, { section: 'anthropic' });
        const byText = (t: string) => queue().items.find((i) => i.originalText === t)!;
        assert.deepEqual(offers.map((o) => [o.run, o.itemId]), [
            ['default', byText('save to queue').id], ['default', byText('queue next').id], ['default', byText('queue on top').id], ['default', byText('the panel target').id],
        ], 'each place asks about its run and item; a staged item asks nothing');
        for (const t of ['save to queue', 'queue next', 'queue on top', 'the panel target', 'staged']) { queue().remove(byText(t).id); }
    });

    test('PRO-4: the busy-session choice and an ask\'s prompt button', async () => {
        const offers = recordOffers();
        queue().autoSendEnabled = false;
        let finish!: () => void;
        const answer = new Promise<{ text: string }>((r) => { finish = () => r({ text: 'the answer' }); });
        const running = trackChatSend({ text: 'chat prompt', session: 'walk', source: 'panel' }, () => answer);
        await settleQueue({ quietMs: 100 });
        __setBusySessionPickForTests(async (choices) => choices.find((c) => c.kind === 'next'));
        try {
            const r = await resolveBusySession({ session: 'walk', send: { text: 'run next please' }, interactive: true, questId: QUEST });
            assert.equal(r.kind, 'queued');
        } finally {
            __setBusySessionPickForTests(async () => undefined);
            finish();
            await running;
        }
        const next = queue().items.find((i) => i.originalText === 'run next please')!;
        assert.deepEqual(offers.map((o) => [o.run, o.itemId]), [['default', next.id]]);
        queue().remove(next.id);
        await liveQueuePrompt({ requestId: 'rq', run: 'default' } as never, { label: 'Go on', text: 'the ask\'s prompt' } as never);
        const asked = queue().items.find((i) => i.originalText === 'the ask\'s prompt')!;
        assert.deepEqual(offers.at(-1), { run: 'default', itemId: asked.id });
        queue().remove(asked.id);
    });

    test('PRO-5: a send-prompt button, from a page', async () => {
        const offers = recordOffers();
        const port = phonePicker(undefined);
        const r = await queuePromptInQuest(QUEST, { run: 'default' }, 'from the phone', port);
        assert.equal(r.ok, true);
        const item = queue().items.find((i) => i.originalText === 'from the phone')!;
        assert.deepEqual(offers, [{ run: 'default', itemId: item.id, port }], 'the page\'s picker asks');
        await queuePromptInQuest(QUEST, { run: 'default' }, 'from the desk');
        assert.equal(offers.at(-1)?.port, undefined, 'at the desk: VS Code asks');
        for (const t of ['from the phone', 'from the desk']) { queue().remove(queue().items.find((i) => i.originalText === t)!.id); }
    });

    test('PRO-6: on the real queue, answered on the phone', async () => {
        setPausedRunOfferForTests(undefined);
        const q = queue();
        q.setRunAutoSend('default', false, 'test');
        const ask = async (label: string | undefined, text: string) => {
            const port = phonePicker(label);
            await queuePromptInQuest(QUEST, { run: 'default' }, text, port);
            await settleQueue({ quietMs: 200 });
            return { port, item: q.items.find((i) => i.originalText === text)! };
        };
        // Leave it paused: the item waits.
        const left = await ask('Leave it paused', 'leave me');
        assert.deepEqual(left.port.shown[0].labels, ['Start the run', 'Send just this one', 'Leave it paused']);
        assert.equal(left.port.shown[0].active, 'Start the run', 'Start the run preselected');
        assert.match(left.port.shown[0].title, /^Run default is paused\. Start it\?/);
        assert.equal(q.getById(left.item.id)?.status, 'pending');
        assert.equal(q.runQueueSettings('default').autoSend, false);
        // Send just this one: that item is sent, the run stays paused and the waiting item waits.
        const one = await ask('Send just this one', 'just me');
        await settleQueue({ quietMs: 300 });
        assert.equal(q.getById(one.item.id)?.status, 'sent');
        assert.equal(q.getById(left.item.id)?.status, 'pending', 'the run stays paused');
        assert.equal(q.runQueueSettings('default').autoSend, false);
        // Start the run: the run goes on — the waiting item and the new one are sent (then Auto-Pause stops the empty lane).
        const start = await ask('Start the run', 'start us');
        await settleQueue({ quietMs: 300 });
        assert.equal(q.getById(left.item.id)?.status, 'sent', 'the run went on');
        assert.equal(q.getById(start.item.id)?.status, 'sent');
        q.setRunAutoSend('default', true, 'test');
        // A running run asks nothing (the model holds its answer, so the run is still running when the offer looks).
        let answer!: () => void;
        const held = new Promise<void>((r) => { answer = r; });
        handler.sendMessage = async () => { await held; return { text: 'done', turnsUsed: 1, toolCallCount: 0 }; };
        const quietPort = phonePicker('Start the run');
        const queuing = queuePromptInQuest(QUEST, { run: 'default' }, 'no question', quietPort);
        await new Promise((r) => setTimeout(r, 200));
        assert.deepEqual(quietPort.shown, []);
        answer();
        await queuing;
        handler.sendMessage = async () => ({ text: 'done', turnsUsed: 1, toolCallCount: 0 });
        await settleQueue({ quietMs: 300 });
        // A silenced workspace: Lift silence.
        q.autoSendEnabled = false;
        q.startSilence({ run: 'default', itemId: 'sil-test', by: 'command' });
        assert.ok(q.silence, 'silenced');
        const lifted = await ask('Lift silence', 'while silenced');
        assert.deepEqual(lifted.port.shown[0].labels, ['Lift silence', 'Leave it silenced']);
        assert.match(lifted.port.shown[0].title, /The workspace is silenced \(with the command @T: Silence the Workspace/);
        assert.equal(q.silence, undefined, 'lifted');
        q.remove(lifted.item.id);
    });
});
