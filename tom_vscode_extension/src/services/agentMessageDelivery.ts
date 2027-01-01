/**
 * Delivering messages (collab_execution 07_cex2; the rules: utils/agentMessages.ts, the store:
 * services/agentExchanges.ts). Each window delivers the exchanges addressed to its quest's runs; the store is shared,
 * so the sender only opens the exchange, and the addressee's window, watching the store, delivers it.
 *
 * - **An exchange** ({@link AgentMessageDelivery.send}): opened in the store; when the addressee's quest is this
 *   window's it is delivered at once, when no window of that quest is open it goes to the quest's inbox (`inbox`; the
 *   window takes it as a message item when it starts), else the addressee's window delivers it from the store.
 * - **The rules** for an exchange delivered here: the addressee waits in tomAi_waitFor — the wait returns with it
 *   (`waiting`); `urgent` and its running turn takes a message (the Agent SDK) — pushed into it (`urgent`); else a
 *   message item at the front of its lane (`queued`: behind a sending item, never before it). A `tell` delivered into a wait or a turn is closed as handled;
 *   a `tell` item when its item was sent.
 * - **An event** ({@link AgentMessageDelivery.sendEvent}): from the extension, with data, opening no exchange; an event
 *   of a withdrawn release is dropped, one for another quest goes to its inbox and follows the same rules when that
 *   window takes it in. Here ({@link AgentMessageDelivery.placeEvent}, the rules in utils/releaseEventDigest.ts), the
 *   first that applies: into the lane's turn waiting in tomAi_waitFor (`waiting`); into its running turn that takes
 *   messages (`running`); an urgent kind its own item at the front of the lane (`queued`); into the lane's digest
 *   while a process is in progress there (`digest`: the next prompt of the process carries it once); else an item,
 *   the events of one release within {@link EVENT_BURST_MS} combined into one (`buffered` until the burst ends).
 * - **The reminder** ({@link AgentMessageDelivery.reminderTick}): every supervisor run of this window, the interval
 *   (minutes, 0 off) after the last reminder was handled, gets the exchanges to it still unanswered after their
 *   delivery was handled — into its wait, else as one reminder item, replaced while it waits, never stacked.
 *
 * vscode-free.
 */

import type { AgentExchangeStore, Exchange, ExchangeDraft } from './agentExchanges';
import { runText, type AgentRunRef } from '../utils/agentGroups';
import {
    combineEvents, deliveryRule, EXTENSION_SENDER, messageText, reminderDue, reminderExchanges, reminderText,
    type AgentMessageMeta, type DeliveryHow,
} from '../utils/agentMessages';
import { EVENT_BURST_MS, eventKindOf, isUrgentEvent } from '../utils/releaseEventDigest';

/** Where a coordinator places a message (tomAi_placeMessage): see {@link AgentMessageDelivery.placeMessage}. */
export type PlaceMode = 'auto' | 'turn' | 'nextPrompt' | 'front' | 'end';
export const PLACE_MODES: readonly PlaceMode[] = ['auto', 'turn', 'nextPrompt', 'front', 'end'];

/** How an event went: into a turn, an item (now, or at the burst's end), the lane's digest, the inbox, dropped. */
/** `taken`: a mechanism of the window took it instead ({@link AgentMessageDeliveryPorts.takeEvent}). */
export type EventDelivery = 'waiting' | 'running' | 'queued' | 'buffered' | 'digest' | 'inbox' | 'dropped' | 'taken';

/** The lane digests of this window (utils/releaseEventDigest.ts), kept across a reload by their port. */
export interface EventDigestPort {
    /** Whether lane `run` holds a digest now: a process is in progress there (its next prompt takes it). */
    holds(run: string): boolean;
    /** Add an event to the lane's digest. */
    add(run: string, event: { kind: string; release?: string; text: string; at: string }): void;
}

/** The queue of this window, as the delivery uses it. */
export interface DeliveryQueue {
    /** The item of `run` whose turn waits in tomAi_waitFor. */
    waitingItem(run: string): string | undefined;
    /** The item of `run` whose running turn takes a message. */
    runningTaker(run: string): string | undefined;
    /** A message into the waiting turn of item `id`; false when it no longer waits. */
    messageWaiting(id: string, text: string): boolean;
    /** A message into the running turn of item `id`; false when it cannot take it. */
    messageRunning(id: string, text: string): boolean;
    /** Queue a message item in `run` — `front`: at the front of its lane (behind a sending item), else at its end; answers its id. */
    enqueue(run: string, body: string, meta: AgentMessageMeta, opts?: { front?: boolean }): Promise<string>;
    /** The message items of `run` not yet sent. */
    waitingMessages(run: string): Array<{ id: string; agentMessage?: AgentMessageMeta }>;
    /** Replace the text of the waiting reminder item `id`. */
    replaceReminder(id: string, body: string, exchanges: readonly string[]): boolean;
}

export interface AgentMessageDeliveryPorts {
    store: Pick<AgentExchangeStore, 'exchanges' | 'open' | 'delivered' | 'close'>;
    /** This window's quest. */
    windowQuest(): string;
    /** A window of `quest` is open on this machine (this one included). */
    questWindowOpen(quest: string): boolean;
    queue: DeliveryQueue;
    /** Write a message item into `quest`'s inbox, for `run`. */
    toInbox(quest: string, run: string, body: string, meta: AgentMessageMeta): void;
    /** The runs of this window's quest that supervise a group. */
    supervisorsHere(): AgentRunRef[];
    /** The reminder interval in minutes; 0: off. */
    reminderMinutes(): number;
    now(): Date;
    /** The status of release `<product>@<version>` (its PRM's), when known: an event of a `withdrawn` release is dropped (09_cex2). */
    releaseStatus?(release: string): string | undefined;
    /**
     * A mechanism of the window that takes an event instead of placing it (relevt3: a dependency update the window runs
     * itself, services/dependencyAutoSync.ts); true when it took it. Absent: every event is placed.
     */
    takeEvent?(run: string, body: string, meta: AgentMessageMeta): boolean;
    /** The lane digests; absent: an event that reaches no turn is an item. */
    digest?: EventDigestPort;
    /** Run `fn` after `ms` (the burst's end); absent: a burst item goes when {@link AgentMessageDelivery.flushEvents} is called. */
    setTimer?(ms: number, fn: () => void): void;
    /** Combine a waiting event with the next one (e.g. merged dependency updates); default: one after the other. */
    combineEvents?(waiting: { meta: AgentMessageMeta; body: string }, next: { meta: AgentMessageMeta; body: string }): { meta: AgentMessageMeta; body: string };
}

const metaOf = (x: Exchange): AgentMessageMeta => ({
    kind: x.kind, from: runText(x.from), exchangeId: x.id, group: x.group, ...(x.data !== undefined ? { data: x.data } : {}),
});

export class AgentMessageDelivery {
    private readonly delivering = new Set<string>();
    /** The events of a burst not queued yet, per lane and release: combined into one item at the burst's end. */
    private readonly bursts = new Map<string, { run: string; meta: AgentMessageMeta; body: string; since: number }>();
    /** Per supervisor run: when its last reminder was handled (or the delivery started). */
    private readonly lastReminder = new Map<string, number>();
    private readonly startedAt: number;

    constructor(private readonly p: AgentMessageDeliveryPorts) {
        this.startedAt = p.now().getTime();
    }

    /** Open an exchange and deliver it where this window can; answers the exchange and how it went (`pending`: the addressee's window delivers it). */
    async send(draft: ExchangeDraft): Promise<{ exchange: Exchange; delivered: DeliveryHow | 'pending' }> {
        const exchange = this.p.store.open(draft);
        if (draft.to.quest === this.p.windowQuest()) {
            return { exchange, delivered: await this.deliver(exchange) ?? 'pending' };
        }
        if (!this.p.questWindowOpen(draft.to.quest)) {
            this.p.toInbox(draft.to.quest, draft.to.run, exchange.text, metaOf(exchange));
            this.p.store.delivered(exchange.id, 'inbox');
            return { exchange, delivered: 'inbox' };
        }
        return { exchange, delivered: 'pending' };
    }

    /** An event for `to` (from the extension, opening no exchange): placed here by the event rules, else the quest's inbox. */
    async sendEvent(to: AgentRunRef, body: string, opts: { data?: unknown; release?: string } = {}): Promise<{ delivered: EventDelivery; item?: string }> {
        // A withdrawn release coordinates nothing any more: its events go nowhere.
        if (opts.release && this.p.releaseStatus?.(opts.release) === 'withdrawn') { return { delivered: 'dropped' }; }
        const meta: AgentMessageMeta = { kind: 'event', from: EXTENSION_SENDER, ...(opts.data !== undefined ? { data: opts.data } : {}), ...(opts.release ? { release: opts.release } : {}) };
        if (to.quest === this.p.windowQuest()) { return this.placeEvent(to.run, body, meta); }
        this.p.toInbox(to.quest, to.run, body, meta);
        return { delivered: 'inbox' };
    }

    /**
     * Place an event in lane `run` of this window by the event rules (see the module comment): this window's own
     * events and those it takes in from its inbox alike.
     */
    async placeEvent(run: string, body: string, meta: AgentMessageMeta): Promise<{ delivered: EventDelivery; item?: string }> {
        // A dependency update this window runs itself (relevt3): the release master hears of it only when it needs it.
        if (this.p.takeEvent?.(run, body, meta)) { return { delivered: 'taken' }; }
        const text = messageText(meta, body);
        const waitingItem = this.p.queue.waitingItem(run);
        if (waitingItem && this.p.queue.messageWaiting(waitingItem, text)) { return { delivered: 'waiting', item: waitingItem }; }
        const taker = this.p.queue.runningTaker(run);
        if (taker && this.p.queue.messageRunning(taker, text)) { return { delivered: 'running', item: taker }; }
        if (isUrgentEvent(meta.data)) { return { delivered: 'queued', item: await this.p.queue.enqueue(run, body, meta, { front: true }) }; }
        if (this.p.digest?.holds(run)) {
            this.p.digest.add(run, { kind: eventKindOf(meta.data) ?? 'event', ...(meta.release ? { release: meta.release } : {}), text: body, at: this.p.now().toISOString() });
            return { delivered: 'digest' };
        }
        return this.toBurst(run, body, meta);
    }

    /**
     * Place a message in lane `run` of this window as a coordinator chose (tomAi_placeMessage): `auto` the event rules
     * ({@link placeEvent}); `turn` into the lane's waiting or running turn only; `nextPrompt` into the lane's digest
     * (the next prompt of its process carries it); `front` / `end` an item at the front (behind a sending item) or the
     * end of the lane. Answers `refused` with the reason when the chosen place is not there (nothing placed).
     */
    async placeMessage(run: string, body: string, meta: AgentMessageMeta, mode: PlaceMode): Promise<{ delivered: EventDelivery; item?: string } | { refused: 'noTurn' | 'noProcess'; error: string }> {
        if (mode === 'auto') { return this.placeEvent(run, body, meta); }
        if (mode === 'turn') {
            const text = messageText(meta, body);
            const waitingItem = this.p.queue.waitingItem(run);
            if (waitingItem && this.p.queue.messageWaiting(waitingItem, text)) { return { delivered: 'waiting', item: waitingItem }; }
            const taker = this.p.queue.runningTaker(run);
            if (taker && this.p.queue.messageRunning(taker, text)) { return { delivered: 'running', item: taker }; }
            return { refused: 'noTurn', error: `No turn of run ${run} waits in tomAi_waitFor or takes a message while it runs; choose nextPrompt, front or end.` };
        }
        if (mode === 'nextPrompt') {
            if (!this.p.digest?.holds(run)) { return { refused: 'noProcess', error: `No process is in progress in run ${run}, so no next prompt of it would carry the message; choose front or end.` }; }
            this.p.digest.add(run, { kind: eventKindOf(meta.data) ?? 'message', ...(meta.release ? { release: meta.release } : {}), text: body, at: this.p.now().toISOString() });
            return { delivered: 'digest' };
        }
        return { delivered: 'queued', item: await this.p.queue.enqueue(run, body, meta, { front: mode === 'front' }) };
    }

    /** An event joins its release's burst in lane `run`; a burst ended meanwhile goes first. */
    private async toBurst(run: string, body: string, meta: AgentMessageMeta): Promise<{ delivered: EventDelivery; item?: string }> {
        const now = this.p.now().getTime();
        const key = `${run}\u0000${meta.release ?? ''}`;
        const open = this.bursts.get(key);
        if (open && now - open.since < EVENT_BURST_MS) {
            const joined = (this.p.combineEvents ?? combineEvents)({ meta: open.meta, body: open.body }, { meta, body });
            open.meta = joined.meta;
            open.body = joined.body;
            return { delivered: 'buffered' };
        }
        if (open) { await this.flushBurst(key); }
        this.bursts.set(key, { run, meta, body, since: now });
        this.p.setTimer?.(EVENT_BURST_MS, () => { void this.flushBurst(key); });
        return { delivered: 'buffered' };
    }

    /** Queue the burst `key` as one item (at the end of its lane). */
    private async flushBurst(key: string): Promise<string | undefined> {
        const b = this.bursts.get(key);
        if (!b) { return undefined; }
        this.bursts.delete(key);
        return this.p.queue.enqueue(b.run, b.body, b.meta);
    }

    /** Queue every open burst now (the timer's work; tests and a window closing call it). Answers the items. */
    async flushEvents(): Promise<string[]> {
        const out: string[] = [];
        for (const key of [...this.bursts.keys()]) {
            const id = await this.flushBurst(key);
            if (id) { out.push(id); }
        }
        return out;
    }

    /** Deliver every open exchange to this window's quest that is not delivered yet (the store changed, the window started). */
    async deliverPending(): Promise<string[]> {
        const quest = this.p.windowQuest();
        const out: string[] = [];
        for (const x of this.p.store.exchanges()) {
            if (x.state !== 'open' || x.delivered || x.to.quest !== quest) { continue; }
            if (await this.deliver(x)) { out.push(x.id); }
        }
        return out;
    }

    /** Deliver exchange `x` to its addressee in this window by the first rule that applies. */
    private async deliver(x: Exchange): Promise<DeliveryHow | undefined> {
        if (this.delivering.has(x.id)) { return undefined; }
        this.delivering.add(x.id);
        try {
            const meta = metaOf(x);
            const text = messageText(meta, x.text);
            const waitingItem = this.p.queue.waitingItem(x.to.run);
            const taker = this.p.queue.runningTaker(x.to.run);
            const rule = deliveryRule({ windowOpen: true, waiting: !!waitingItem, runningTakesMessages: !!taker }, x.urgent);
            let how: DeliveryHow = rule;
            if (rule === 'waiting' && !this.p.queue.messageWaiting(waitingItem!, text)) { how = 'queued'; }
            if (rule === 'urgent' && !this.p.queue.messageRunning(taker!, text)) { how = 'queued'; }
            if (how === 'queued') { await this.p.queue.enqueue(x.to.run, x.text, meta, { front: true }); }
            this.p.store.delivered(x.id, how);
            // A tell handed into a wait or a running turn is handled with it.
            if (x.kind === 'tell' && how !== 'queued') { this.p.store.close(x.id, 'handled'); }
            return how;
        } finally {
            this.delivering.delete(x.id);
        }
    }

    /** A message item of this window finished: a `tell` sent is handled; a reminder handled starts the next interval. */
    itemFinished(run: string, meta: AgentMessageMeta | undefined, outcome: 'done' | 'error'): void {
        if (!meta || outcome !== 'done') { return; }
        if (meta.kind === 'tell' && meta.exchangeId) { this.p.store.close(meta.exchangeId, 'handled'); }
        if (meta.kind === 'reminder') { this.lastReminder.set(run, this.p.now().getTime()); }
    }

    /** The reminders due now; answers per supervisor run what happened. */
    async reminderTick(): Promise<Array<{ run: string; action: 'wait' | 'queued' | 'replaced'; exchanges: string[] }>> {
        const minutes = this.p.reminderMinutes();
        const nowMs = this.p.now().getTime();
        const out: Array<{ run: string; action: 'wait' | 'queued' | 'replaced'; exchanges: string[] }> = [];
        if (minutes <= 0) { return out; }
        const exchanges = this.p.store.exchanges();
        for (const sup of this.p.supervisorsHere()) {
            if (!reminderDue(this.lastReminder.get(sup.run) ?? this.startedAt, nowMs, minutes)) { continue; }
            const waiting = this.p.queue.waitingMessages(sup.run);
            const waitingIds = new Set(waiting.map((w) => w.agentMessage?.exchangeId).filter((x): x is string => !!x));
            const list = reminderExchanges(exchanges, sup, waitingIds);
            if (!list.length) { continue; }
            const ids = list.map((x) => x.id);
            const body = reminderText(list);
            const meta: AgentMessageMeta = { kind: 'reminder', from: EXTENSION_SENDER, exchanges: ids };
            const waitItem = this.p.queue.waitingItem(sup.run);
            if (waitItem && this.p.queue.messageWaiting(waitItem, messageText(meta, body))) {
                this.lastReminder.set(sup.run, nowMs);
                out.push({ run: sup.run, action: 'wait', exchanges: ids });
                continue;
            }
            const pending = waiting.find((w) => w.agentMessage?.kind === 'reminder');
            if (pending) {
                this.p.queue.replaceReminder(pending.id, body, ids);
                out.push({ run: sup.run, action: 'replaced', exchanges: ids });
                continue;
            }
            await this.p.queue.enqueue(sup.run, body, meta, { front: true });
            out.push({ run: sup.run, action: 'queued', exchanges: ids });
        }
        return out;
    }
}
