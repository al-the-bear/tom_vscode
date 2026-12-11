/**
 * Delivering messages (collab_execution 07_cex2, services/agentMessageDelivery.ts) over a real exchange store in a
 * scratch folder and a fake queue.
 *
 *   AMDL-1 each delivery rule: into a waiting turn; urgent into a running Agent SDK turn; urgent where the running turn
 *          takes no message (not the Agent SDK): a message item; not urgent: a message item; the store records how
 *   AMDL-2 the addressee's quest: here, delivered at once; another quest with an open window: left to that window
 *          (deliverPending there); no window: the quest's inbox
 *   AMDL-3 a tell: closed when handled — at once into a wait, when its item was sent
 *   AMDL-4 events: a message item here (no exchange), the inbox of another quest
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
    items: Array<{ id: string; run: string; body: string; meta: AgentMessageMeta }>;
    inbox: Array<{ quest: string; run: string; meta: AgentMessageMeta }>;
    state: { waiting?: string; taker?: string; takerAccepts: boolean; openQuests: string[]; minutes: number };
}

function fake(): Fake {
    const store = new AgentExchangeStore(path.join(SANDBOX, `s${++n}`), { now: () => clock });
    const f: Fake = {
        store, waits: {}, pushed: [], items: [], inbox: [],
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
            enqueue: async (run, body, meta) => { const id = `i${f.items.length + 1}`; f.items.push({ id, run, body, meta }); return id; },
            waitingMessages: (run) => f.items.filter((i) => i.run === run).map((i) => ({ id: i.id, agentMessage: i.meta })),
            replaceReminder: (id, body, exchanges) => { const i = f.items.find((x) => x.id === id)!; i.body = body; i.meta = { ...i.meta, exchanges: [...exchanges] }; return true; },
        },
        toInbox: (quest, run, _body, meta) => { f.inbox.push({ quest, run, meta }); },
        supervisorsHere: () => [S],
        reminderMinutes: () => f.state.minutes,
        now: () => clock,
    };
    return f;
}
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
        assert.deepEqual([here.delivered, f.items[0].meta], ['queued', { kind: 'event', from: 'extension', data: { phase: 1 }, release: 'tom_uam@1.2.0' }]);
        const away = await d.sendEvent({ quest: 'core', run: 'qm' }, 'pointer done', { release: 'tom_uam@1.2.0' });
        assert.equal(away.delivered, 'inbox');
        assert.equal(f.store.exchanges().length, 0, 'an event opens no exchange');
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
