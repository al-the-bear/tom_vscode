/* eslint-disable @typescript-eslint/naming-convention -- the digest's kinds are event `data.kind` values */
/**
 * Delivering messages (collab_execution 07_cex2, services/agentMessageDelivery.ts) over a real exchange store in a
 * scratch folder and a fake queue.
 *
 *   AMDL-1 each delivery rule: into a waiting turn; urgent into a running Agent SDK turn; urgent where the running turn
 *          takes no message (not the Agent SDK): a message item; not urgent: a message item; the store records how
 *   AMDL-2 the addressee's quest: here, delivered at once; another quest with an open window: left to that window
 *          (deliverPending there); no window: the quest's inbox
 *   AMDL-3 a tell: closed when handled — at once into a wait, when its item was sent
 *   AMDL-4 events: an item here (no exchange; at the burst's end), the inbox of another quest; an exchange item at the
 *          front of its lane
 *   AMDL-6 (relevt1) an event into the lane's waiting turn; into its running turn that takes messages (not urgent too)
 *   AMDL-7 while the lane's process is in progress and no turn takes it: the lane's digest; the next step's prompt
 *          carries it once (the stage hook), a second stage nothing; a stage that is no process prompt leaves it
 *   AMDL-8 an urgent kind: its own item at the front of the lane; the position rule puts a message behind a sending item,
 *          never before it; a partner answer is urgent only with `hold`
 *   AMDL-9 a burst: 25 events of one release within the burst window give one item (their texts and data combined); an
 *          event after the window starts a new item
 *   AMDL-10 the digest survives a reload: kept in its file, read by a new store; merged repeats; past the cap the oldest
 *          summarised by kind and count; the block lists the events in time order
 *   AMDL-11 the inbox path: an event another quest wrote into the inbox is placed by the same rules (the intake hook);
 *          the queue manager's wiring: the inbox intake and the stage digest
 *   AMDL-12 tomAi_placeMessage: each mode (turn, nextPrompt, front, end, auto) and its refusals (noTurn, noProcess,
 *          otherQuest, unknownRun, usageError); another quest's lane through its inbox
 *   AMDL-5 the reminder: after the interval, into the supervisor's wait, else one reminder item, replaced while it
 *          waits, never stacked; the next interval counts from the handled reminder; 0 turns it off
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { AgentExchangeStore } from '../agentExchanges';
import { AgentMessageDelivery, type AgentMessageDeliveryPorts } from '../agentMessageDelivery';
import type { AgentMessageMeta } from '../../utils/agentMessages';
import { addToDigestFile, readDigest, takeDigest } from '../releaseEventDigestStore';
import { intakeInboxEvent, setReleaseEventHooks, withStageDigest } from '../releaseEventHooks';
import { addToDigest, DIGEST_CAP, digestBlock, emptyDigest, EVENT_BURST_MS, isUrgentEvent, URGENT_EVENT_KINDS, withDigestBlock } from '../../utils/releaseEventDigest';
import { queueInsertIndex } from '../../utils/queuePositionRule';
import { placeMessageImpl, type PlaceMessageDeps } from '../../tools/message-placement-tools';
import { withTiming } from '../../tools/__tests__/_timing';

const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'tom-agent-delivery-'));
after(() => { fs.rmSync(SANDBOX, { recursive: true, force: true }); });

let n = 0;
let clock = new Date(2026, 11, 11, 10, 0, 0);
const A = { quest: 'uam', run: 'docs' };
const S = { quest: 'uam', run: 'quest-master' };

interface Fake {
    ports: AgentMessageDeliveryPorts;
    store: AgentExchangeStore;
    waits: Record<string, string[]>;
    pushed: string[];
    items: Array<{ id: string; run: string; body: string; meta: AgentMessageMeta; front?: boolean }>;
    /** The lane digests (file-backed in the sandbox) and the lanes whose process is in progress. */
    digestFolder: string;
    processLanes: Set<string>;
    inbox: Array<{ quest: string; run: string; meta: AgentMessageMeta }>;
    state: { waiting?: string; taker?: string; takerAccepts: boolean; openQuests: string[]; minutes: number };
}

function fake(): Fake {
    const store = new AgentExchangeStore(path.join(SANDBOX, `s${++n}`), { now: () => clock });
    const f: Fake = {
        store, waits: {}, pushed: [], items: [], inbox: [], digestFolder: path.join(SANDBOX, `d${n}`), processLanes: new Set(),
        state: { takerAccepts: true, openQuests: [], minutes: 2 },
        ports: undefined as unknown as AgentMessageDeliveryPorts,
    };
    f.ports = {
        store,
        windowQuest: () => 'uam',
        questWindowOpen: (q) => q === 'uam' || f.state.openQuests.includes(q),
        queue: {
            waitingItem: () => f.state.waiting,
            runningTaker: () => f.state.taker,
            messageWaiting: (id, text) => { (f.waits[id] ??= []).push(text); return true; },
            messageRunning: (_id, text) => { if (!f.state.takerAccepts) { return false; } f.pushed.push(text); return true; },
            enqueue: async (run, body, meta, opts) => { const id = `i${f.items.length + 1}`; f.items.push({ id, run, body, meta, ...(opts?.front ? { front: true } : {}) }); return id; },
            waitingMessages: (run) => f.items.filter((i) => i.run === run).map((i) => ({ id: i.id, agentMessage: i.meta })),
            replaceReminder: (id, body, exchanges) => { const i = f.items.find((x) => x.id === id)!; i.body = body; i.meta = { ...i.meta, exchanges: [...exchanges] }; return true; },
        },
        toInbox: (quest, run, _body, meta) => { f.inbox.push({ quest, run, meta }); },
        supervisorsHere: () => [S],
        reminderMinutes: () => f.state.minutes,
        now: () => clock,
        digest: {
            holds: (run) => f.processLanes.has(run),
            add: (run, event) => addToDigestFile(f.digestFolder, 'uam', run, event),
        },
    };
    return f;
}

const REL_RUN = 'rel-tom_uam-1_2_0';
const REL = 'tom_uam@1.2.0';
const draft = (o: { kind?: 'ask' | 'tell' | 'wait'; to?: { quest: string; run: string }; urgent?: boolean; text?: string } = {}) =>
    ({ kind: o.kind ?? 'ask', from: A, to: o.to ?? S, group: 'default', groupQuest: 'uam', text: o.text ?? 'which version?', ...(o.urgent ? { urgent: true } : {}) });

describe('delivering messages', () => {
    test('AMDL-1: each delivery rule', async () => {
        const f = fake();
        const d = new AgentMessageDelivery(f.ports);
        f.state.waiting = 'w1';
        const w = await d.send(draft({ urgent: true }));
        assert.equal(w.delivered, 'waiting', 'a waiting turn first, urgent or not');
        assert.match(f.waits.w1[0], /exchange x-261211-1/);
        f.state.waiting = undefined;
        f.state.taker = 't1';
        const u = await d.send(draft({ urgent: true }));
        assert.equal(u.delivered, 'urgent', 'urgent into the running Agent SDK turn');
        assert.equal(f.pushed.length, 1);
        f.state.takerAccepts = false;
        const refused = await d.send(draft({ urgent: true }));
        assert.equal(refused.delivered, 'queued', 'the turn took it not after all: an item');
        f.state.taker = undefined;
        const off = await d.send(draft({ urgent: true }));
        assert.equal(off.delivered, 'queued', 'urgent, not on the Agent SDK: an item, and delivered says so');
        const plain = await d.send(draft());
        assert.equal(plain.delivered, 'queued');
        assert.deepEqual(f.items.map((i) => [i.run, i.meta.kind, i.meta.exchangeId]), [['quest-master', 'ask', 'x-261211-3'], ['quest-master', 'ask', 'x-261211-4'], ['quest-master', 'ask', 'x-261211-5']], 'items in arrival order');
        assert.deepEqual(f.store.exchanges().map((x) => x.delivered?.how), ['waiting', 'urgent', 'queued', 'queued', 'queued']);
    });

    test('AMDL-2: the addressee\'s quest', async () => {
        const here = fake();
        const elsewhere = { quest: 'core', run: 'qm' };
        here.state.openQuests = ['core'];
        const d = new AgentMessageDelivery(here.ports);
        const left = await d.send(draft({ to: elsewhere }));
        assert.equal(left.delivered, 'pending', 'another window delivers it');
        assert.equal(here.items.length, 0);
        // That window, on the same store, delivers it when the store changes.
        const there = fake();
        const thereDelivery = new AgentMessageDelivery({ ...there.ports, store: here.store, windowQuest: () => 'core' });
        assert.deepEqual(await thereDelivery.deliverPending(), [left.exchange.id]);
        assert.deepEqual(there.items.map((i) => [i.run, i.meta.exchangeId]), [['qm', left.exchange.id]]);
        assert.deepEqual(await thereDelivery.deliverPending(), [], 'once');
        here.state.openQuests = [];
        const closed = await d.send(draft({ to: { quest: 'sqm', run: 'qm' } }));
        assert.equal(closed.delivered, 'inbox', 'no window of the quest: its inbox');
        assert.deepEqual(here.inbox.map((i) => [i.quest, i.run, i.meta.kind, i.meta.exchangeId]), [['sqm', 'qm', 'ask', closed.exchange.id]]);
        assert.equal(here.store.exchange(closed.exchange.id)?.delivered?.how, 'inbox', 'recorded: no window delivers it again');
        assert.equal(here.store.exchange(closed.exchange.id)?.state, 'open', 'the exchange stays open');
    });

    test('AMDL-3: a tell is closed when handled', async () => {
        const f = fake();
        const d = new AgentMessageDelivery(f.ports);
        f.state.waiting = 'w1';
        const intoWait = await d.send(draft({ kind: 'tell' }));
        assert.equal(f.store.exchange(intoWait.exchange.id)?.closed?.reason, 'handled', 'into a wait: handled at once');
        f.state.waiting = undefined;
        const item = await d.send(draft({ kind: 'tell' }));
        assert.equal(f.store.exchange(item.exchange.id)?.state, 'open', 'its item still waits');
        d.itemFinished('quest-master', f.items[0].meta, 'error');
        assert.equal(f.store.exchange(item.exchange.id)?.state, 'open', 'an item in error keeps it open');
        d.itemFinished('quest-master', f.items[0].meta, 'done');
        assert.equal(f.store.exchange(item.exchange.id)?.closed?.reason, 'handled', 'its item was sent');
        const asked = await d.send(draft());
        d.itemFinished('quest-master', f.items[1].meta, 'done');
        assert.equal(f.store.exchange(asked.exchange.id)?.state, 'open', 'an ask stays open until it is answered');
    });

    test('AMDL-4: events', async () => {
        const f = fake();
        const d = new AgentMessageDelivery(f.ports);
        const here = await d.sendEvent({ quest: 'uam', run: 'rel-tom_uam-1_2_0' }, 'phase done', { data: { phase: 1 }, release: 'tom_uam@1.2.0' });
        assert.equal(here.delivered, 'buffered', 'held for the burst window');
        assert.equal(f.items.length, 0);
        await d.flushEvents();
        assert.deepEqual([f.items[0].meta, f.items[0].front], [{ kind: 'event', from: 'extension', data: { phase: 1 }, release: 'tom_uam@1.2.0' }, undefined], 'an item at the end of the lane');
        const away = await d.sendEvent({ quest: 'core', run: 'qm' }, 'pointer done', { release: 'tom_uam@1.2.0' });
        assert.equal(away.delivered, 'inbox');
        assert.equal(f.store.exchanges().length, 0, 'an event opens no exchange');
        // An exchange that becomes an item goes to the front of its lane.
        await d.send(draft({ to: S }));
        assert.equal(f.items.at(-1)?.front, true, 'a message item at the front of its lane');
    });

    test('AMDL-6: an event into the lane\'s turn', async () => {
        const f = fake();
        const d = new AgentMessageDelivery(f.ports);
        f.state.waiting = 'w1';
        const waiting = await d.sendEvent({ quest: 'uam', run: REL_RUN }, 'member done', { data: { kind: 'flow-status' }, release: REL });
        assert.deepEqual([waiting.delivered, waiting.item], ['waiting', 'w1']);
        assert.match(f.waits.w1[0], /member done/);
        f.state.waiting = undefined;
        f.state.taker = 'r1';
        const running = await d.sendEvent({ quest: 'uam', run: REL_RUN }, 'phase finished', { data: { kind: 'phase-finished' }, release: REL });
        assert.deepEqual([running.delivered, running.item], ['running', 'r1'], 'not urgent, still into the running turn that takes messages');
        assert.match(f.pushed[0], /phase finished/);
        f.state.takerAccepts = false;
        f.processLanes.add(REL_RUN);
        assert.equal((await d.sendEvent({ quest: 'uam', run: REL_RUN }, 'later', { release: REL })).delivered, 'digest', 'a turn that takes none: the next rule');
        assert.equal(f.items.length, 0, 'no item');
    });

    test('AMDL-7: the digest at a user step, carried once by the next step', async () => {
        const f = fake();
        const d = new AgentMessageDelivery(f.ports);
        f.processLanes.add(REL_RUN);
        for (const [kind, text] of [['flow-status', 'DEP-3 filed'], ['phase-finished', 'phase 2 of ph done'], ['flow-status', 'DEP-3 filed']]) {
            assert.equal((await d.sendEvent({ quest: 'uam', run: REL_RUN }, text, { data: { kind }, release: REL })).delivered, 'digest');
            clock = new Date(clock.getTime() + 1000);
        }
        assert.equal(f.items.length, 0, 'no item while the process waits at the review');
        setReleaseEventHooks({ stageDigest: (item, text) => withDigestBlock(text, takeDigest(f.digestFolder, 'uam', item.run!)) });
        try {
            assert.equal(withStageDigest({ run: REL_RUN, ofProcess: false }, 'a plain prompt'), 'a plain prompt', 'a prompt that is no process prompt leaves it');
            const step = withStageDigest({ run: REL_RUN, ofProcess: true }, 'Do step 02 Iteration.');
            assert.match(step, /^## Release events since the last step/);
            assert.match(step, /### flow-status \(tom_uam@1\.2\.0\) — [^\n]*, 2 times\n\nDEP-3 filed/, 'repeated ones merged');
            assert.match(step, /phase 2 of ph done/);
            assert.ok(step.indexOf('DEP-3 filed') < step.indexOf('phase 2 of ph done'), 'in time order');
            assert.ok(step.endsWith('Do step 02 Iteration.'), 'the step\'s own prompt after it');
            assert.equal(withStageDigest({ run: REL_RUN, ofProcess: true }, 'Next stage.'), 'Next stage.', 'carried once');
            // A release-master event item takes it too; a plain message does not.
            await d.sendEvent({ quest: 'uam', run: REL_RUN }, 'lease renewed', { release: REL });
            assert.equal(withStageDigest({ run: REL_RUN, ofProcess: false, agentMessage: { kind: 'tell', from: 'q/r' } }, 'A tell.'), 'A tell.');
            assert.match(withStageDigest({ run: REL_RUN, ofProcess: false, agentMessage: { kind: 'event', from: 'extension' } }, 'An event.'), /lease renewed/);
        } finally {
            setReleaseEventHooks({});
        }
    });

    test('AMDL-8: an urgent kind at the front of the lane', async () => {
        const f = fake();
        const d = new AgentMessageDelivery(f.ports);
        f.processLanes.add(REL_RUN);
        const r = await d.sendEvent({ quest: 'uam', run: REL_RUN }, 'item failed', { data: { kind: 'release-item-failed', item: 'i9' }, release: REL });
        assert.deepEqual([r.delivered, f.items[0].front], ['queued', true], 'its own item, at the front');
        for (const k of Object.keys(URGENT_EVENT_KINDS)) {
            assert.equal(isUrgentEvent({ kind: k, ...(k === 'partner-answer' ? { action: 'hold' } : {}) }), true, k);
            assert.ok(URGENT_EVENT_KINDS[k].length > 10, `${k}: its reason`);
        }
        assert.equal(isUrgentEvent({ kind: 'partner-answer', action: 'queue' }), false, 'a member queued is no urgent matter');
        assert.equal(isUrgentEvent({ kind: 'flow-status' }), false);
        // The position rule: a message goes behind a sending item, never before it.
        const lane = (id: string, status: string, extra: Record<string, unknown> = {}) => ({ id, status, run: REL_RUN, ...extra }) as never;
        const items = [lane('s', 'sending'), lane('p1', 'pending'), lane('p2', 'pending')];
        assert.equal(queueInsertIndex(items, lane('m', 'pending', { message: true }), { message: true }), 1, 'after the sending item, before the first pending');
    });

    test('AMDL-9: a burst is one item', async () => {
        const f = fake();
        const timers: Array<() => void> = [];
        const d = new AgentMessageDelivery({ ...f.ports, setTimer: (_ms, fn) => { timers.push(fn); } });
        for (let i = 1; i <= 25; i++) {
            assert.equal((await d.sendEvent({ quest: 'uam', run: REL_RUN }, `DEP-${i} filed`, { data: { kind: 'dependency-update', entry: `DEP-${i}` }, release: REL })).delivered, 'buffered');
            clock = new Date(clock.getTime() + 300);
        }
        assert.equal(f.items.length, 0, 'nothing queued during the burst');
        assert.equal(timers.length, 1, 'one timer for the burst');
        timers[0]();
        await new Promise((r) => setImmediate(r));
        assert.equal(f.items.length, 1, 'one item');
        assert.equal(f.items[0].meta.events, 25);
        assert.equal((f.items[0].meta.data as unknown[]).length, 25);
        assert.match(f.items[0].body, /DEP-1 filed[\s\S]*DEP-25 filed/);
        // After the window: a new burst.
        clock = new Date(clock.getTime() + EVENT_BURST_MS + 1);
        await d.sendEvent({ quest: 'uam', run: REL_RUN }, 'later', { release: REL });
        await d.flushEvents();
        assert.equal(f.items.length, 2);
    });

    test('AMDL-10: the digest survives a reload', () => {
        const folder = path.join(SANDBOX, 'reload');
        addToDigestFile(folder, 'uam', REL_RUN, { kind: 'flow-status', release: REL, text: 'DEP-1 filed', at: '2026-12-30T08:49:11Z' });
        addToDigestFile(folder, 'uam', REL_RUN, { kind: 'flow-status', release: REL, text: 'DEP-1 filed', at: '2026-12-30T08:49:12Z' });
        // A reload: nothing in memory, the file read again.
        const kept = readDigest(folder, 'uam', REL_RUN)!;
        assert.deepEqual(kept.entries.map((e) => [e.kind, e.text, e.count, e.first, e.last]), [['flow-status', 'DEP-1 filed', 2, '2026-12-30T08:49:11Z', '2026-12-30T08:49:12Z']]);
        assert.ok(takeDigest(folder, 'uam', REL_RUN));
        assert.equal(readDigest(folder, 'uam', REL_RUN), undefined, 'taken once');
        // The cap: the oldest summarised by kind and count.
        let d = emptyDigest();
        for (let i = 0; i < DIGEST_CAP + 3; i++) { d = addToDigest(d, { kind: i < 3 ? 'flow-status' : 'phase-finished', text: `e${i}`, at: `2026-12-30T09:${String(i).padStart(2, '0')}:00Z` }); }
        assert.equal(d.entries.length, DIGEST_CAP);
        assert.deepEqual(d.older, { 'flow-status': 3 });
        assert.match(digestBlock(d), /Earlier, summarised: 3 × flow-status\./);
        assert.equal(digestBlock(emptyDigest()), '');
    });

    test('AMDL-11: the inbox path follows the same rules', async () => {
        const f = fake();
        const d = new AgentMessageDelivery(f.ports);
        f.processLanes.add(REL_RUN);
        setReleaseEventHooks({ inboxIntake: async (run, body, meta) => { await d.placeEvent(run, body, meta); return true; } });
        try {
            const meta = { kind: 'event' as const, from: 'extension', data: { kind: 'dependency-changed' }, release: REL };
            assert.equal(await intakeInboxEvent(REL_RUN, 'a provider changed its group', meta), true);
            assert.equal(readDigest(f.digestFolder, 'uam', REL_RUN)?.entries[0].text, 'a provider changed its group', 'into the lane\'s digest, as here');
            f.state.waiting = 'w7';
            await intakeInboxEvent(REL_RUN, 'again', meta);
            assert.match(f.waits.w7[0], /again/, 'into the waiting turn, as here');
            f.state.waiting = undefined;
            await intakeInboxEvent(REL_RUN, 'stale lease', { ...meta, data: { kind: 'lease-stale' } });
            assert.equal(f.items.at(-1)?.front, true, 'an urgent kind at the front, as here');
            assert.equal(await intakeInboxEvent(REL_RUN, 'a question', { kind: 'ask', from: 'core/quest-master' }), false, 'an exchange is queued as it is');
        } finally {
            setReleaseEventHooks({});
        }
        assert.equal(await intakeInboxEvent(REL_RUN, 'x', { kind: 'event', from: 'extension' }), false, 'no delivery registered: the queue takes it as it is');
        // The queue manager's wiring (it imports vscode: its source is read).
        const src = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', 'managers', 'promptQueueManager.ts'), 'utf8');
        assert.match(src, /if \(inbox\.agentMessage\?\.kind === 'event'\) \{[\s\S]{0,240}await intakeInboxEvent\(run, inbox\.text, inbox\.agentMessage\)/, 'the inbox intake');
        assert.match(src, /withStageDigest\(\{ run: itemRun\(stageItem\), ofProcess: !!\(stageItem\.processRun \|\| stageItem\.process\)[\s\S]{0,400}userText: sentText,/, 'the stage digest before the transport');
        const live = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', 'tools', 'agentMessagesLive.ts'), 'utf8');
        assert.match(live, /opts\?\.front \? \{ message: true \}/, 'the front position reaches the queue');
    });

    test('AMDL-12: tomAi_placeMessage', async () => {
        const f = fake();
        const d = new AgentMessageDelivery(f.ports);
        const deps: PlaceMessageDeps = { windowQuest: () => 'uam', delivery: d, runExists: (r) => r === REL_RUN || r === 'quest-master', caller: () => 'uam/quest-master' };
        const place = async (input: Record<string, unknown>) => JSON.parse(await placeMessageImpl(deps, { run: REL_RUN, text: 'note', ...input } as never)) as Record<string, unknown>;
        assert.equal((await place({ mode: 'turn' })).code, 'noTurn');
        assert.equal((await place({ mode: 'nextPrompt' })).code, 'noProcess');
        f.state.taker = 'r2';
        assert.deepEqual([(await place({ mode: 'turn' })).delivered], ['running']);
        f.state.taker = undefined;
        f.processLanes.add(REL_RUN);
        assert.equal((await place({ mode: 'nextPrompt', text: 'for the next step' })).delivered, 'digest');
        assert.equal(readDigest(f.digestFolder, 'uam', REL_RUN)?.entries.at(-1)?.text, 'for the next step');
        const front = JSON.parse(await withTiming('tomAi_placeMessage:typical', () => placeMessageImpl(deps, { run: REL_RUN, text: 'note', mode: 'front' }))) as Record<string, unknown>;
        assert.deepEqual([front.delivered, f.items.at(-1)?.front, f.items.at(-1)?.meta.from], ['queued', true, 'uam/quest-master']);
        await place({ mode: 'end' });
        assert.equal(f.items.at(-1)?.front, undefined);
        assert.equal((await place({ mode: 'auto' })).delivered, 'digest', 'auto: the event rules');
        assert.equal((await place({ quest: 'core', mode: 'front' })).code, 'otherQuest');
        assert.equal((await place({ quest: 'core', run: 'quest-master' })).delivered, 'inbox');
        assert.equal(f.inbox.at(-1)?.quest, 'core');
        assert.equal((await place({ run: 'nope' })).code, 'unknownRun');
        assert.equal((await place({ mode: 'sideways' })).code, 'usageError');
        assert.equal((await place({ text: '' })).code, 'usageError');
    });

    test('AMDL-5: the reminder', async () => {
        const f = fake();
        clock = new Date(2026, 11, 11, 10, 0, 0);
        const d = new AgentMessageDelivery(f.ports);
        await d.send(draft({ text: 'first?' }));
        await d.send(draft({ text: 'second?' }));
        assert.deepEqual(await d.reminderTick(), [], 'not yet: the interval has not passed');
        clock = new Date(clock.getTime() + 3 * 60_000);
        assert.deepEqual(await d.reminderTick(), [], 'both items still wait: they are their own reminders');
        f.items.length = 0; // their items were sent (handled), the asks still unanswered
        const first = await d.reminderTick();
        assert.deepEqual(first.map((r) => [r.action, r.exchanges]), [['queued', ['x-261211-1', 'x-261211-2']]]);
        const reminder = f.items[0];
        assert.equal(reminder.meta.kind, 'reminder');
        f.store.answer('x-261211-1', S, 'done');
        const again = await d.reminderTick();
        assert.deepEqual(again.map((r) => [r.action, r.exchanges]), [['replaced', ['x-261211-2']]], 'replaced while it waits');
        assert.equal(f.items.length, 1, 'never stacked');
        f.items.length = 0;
        d.itemFinished('quest-master', reminder.meta, 'done');
        assert.deepEqual(await d.reminderTick(), [], 'the next interval counts from the handled reminder');
        clock = new Date(clock.getTime() + 2 * 60_000);
        f.state.waiting = 'w9';
        const intoWait = await d.reminderTick();
        assert.deepEqual(intoWait.map((r) => r.action), ['wait'], 'a waiting supervisor gets it in its wait');
        assert.match(f.waits.w9[0], /x-261211-2/);
        f.state.waiting = undefined;
        f.state.minutes = 0;
        clock = new Date(clock.getTime() + 60 * 60_000);
        assert.deepEqual(await d.reminderTick(), [], '0: off');
    });
});
