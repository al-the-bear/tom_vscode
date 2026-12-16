/**
 * Messages as queue items (collab_execution 07_cex2; the store: services/agentExchanges.ts, the delivery:
 * services/agentMessageDelivery.ts). Pure.
 *
 * - **A message item** is a queue item with `agentMessage` (entry file `agent-message`): an exchange's `ask`, `tell`
 *   or `wait`, an **event** (`from: extension`, with `data`; it opens no exchange), a supervisor's **reminder**, or a
 *   release master's **check** (`from: extension`, the quiet check of 09_cex2; never joined with an event). It
 *   is a message of the queue-position rule: at the front of its lane, behind the messages already waiting there.
 * - **The delivery rules** ({@link deliveryRule}), the first that applies: the addressee waits (in `tomAi_waitFor`):
 *   the wait returns with it (`waiting`); `urgent` and the addressee's turn takes a message while it runs (the Agent
 *   SDK): pushed into it (`urgent`); the addressee's quest has a window here: a message item (`queued`; in a turn, it
 *   runs when that turn ends, a paused run gets it on resume); no window of the quest: its inbox (`inbox`).
 * - **Its chat variables** while it is sent ({@link messageChatVariables}): `message-exchange-id`, `message-kind`,
 *   `message-from`, `message-group`, `message-data`.
 * - **Events of one release for one run** wait as one item ({@link combineEvents}): a new event joins the event item
 *   of the same release still waiting in that run.
 * - **The reminder** ({@link reminderExchanges}): the exchanges to a supervisor still unanswered after their delivery
 *   was handled; an exchange whose message item still waits is not listed (the item is its reminder).
 */

/* eslint-disable @typescript-eslint/naming-convention -- the entry file's YAML keys and the chat variables' names */
import type { AgentRunRef } from './agentGroups';

export type AgentMessageKind = 'ask' | 'tell' | 'wait' | 'event' | 'reminder' | 'deputy-question' | 'check';
export const AGENT_MESSAGE_KINDS: readonly AgentMessageKind[] = ['ask', 'tell', 'wait', 'event', 'reminder', 'deputy-question', 'check'];

/** What a message item carries. */
export interface AgentMessageMeta {
    kind: AgentMessageKind;
    /** `<quest>/<run>` of the sender, or `extension` for an event and a reminder. */
    from: string;
    /** The exchange it delivers (ask, tell, wait). */
    exchangeId?: string;
    group?: string;
    data?: unknown;
    /** An event's release (`<product>@<version>`): the events of one release for one run wait as one item. */
    release?: string;
    /** Events joined into this item. */
    events?: number;
    /** A reminder's exchanges. */
    exchanges?: string[];
    /** The message as written, without the head and the answer line the item's text adds ({@link messageText}). */
    body?: string;
}

export const EXTENSION_SENDER = 'extension';

/** A message item's entry as stored; undefined when it is none. */
export function parseAgentMessageMeta(raw: unknown): AgentMessageMeta | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { return undefined; }
    const r = raw as Record<string, unknown>;
    const kind = r.kind as AgentMessageKind;
    const from = typeof r.from === 'string' && r.from ? r.from : undefined;
    if (!AGENT_MESSAGE_KINDS.includes(kind) || !from) { return undefined; }
    const s = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
    const exchanges = Array.isArray(r.exchanges) ? r.exchanges.filter((x): x is string => typeof x === 'string') : undefined;
    return {
        kind, from,
        ...(s(r['exchange-id'] ?? r.exchangeId) ? { exchangeId: s(r['exchange-id'] ?? r.exchangeId) } : {}),
        ...(s(r.group) ? { group: s(r.group) } : {}),
        ...(r.data !== undefined ? { data: r.data } : {}),
        ...(s(r.release) ? { release: s(r.release) } : {}),
        ...(typeof r.events === 'number' && r.events > 1 ? { events: r.events } : {}),
        ...(exchanges?.length ? { exchanges } : {}),
        ...(typeof r.body === 'string' ? { body: r.body } : {}),
    };
}

/** The entry as written (`agent-message`). */
export function agentMessageMetaToYaml(m: AgentMessageMeta): Record<string, unknown> {
    return {
        kind: m.kind, from: m.from,
        ...(m.exchangeId ? { 'exchange-id': m.exchangeId } : {}),
        ...(m.group ? { group: m.group } : {}),
        ...(m.data !== undefined ? { data: m.data } : {}),
        ...(m.release ? { release: m.release } : {}),
        ...(m.events && m.events > 1 ? { events: m.events } : {}),
        ...(m.exchanges?.length ? { exchanges: [...m.exchanges] } : {}),
        ...(m.body !== undefined ? { body: m.body } : {}),
    };
}

// ---------------------------------------------------------------------------
// Delivery
// ---------------------------------------------------------------------------

export type DeliveryHow = 'waiting' | 'urgent' | 'queued' | 'inbox';

/** Where the addressee stands, as the delivery reads it. */
export interface AddresseeState {
    /** A window of the addressee's quest is open on this machine (this one or another). */
    windowOpen: boolean;
    /** The addressee's turn waits in tomAi_waitFor. */
    waiting: boolean;
    /** The addressee's turn runs and takes a message while it runs (the Agent SDK). */
    runningTakesMessages: boolean;
}

/** The delivery rule that applies (the first of the list). */
export function deliveryRule(state: AddresseeState, urgent: boolean): DeliveryHow {
    if (!state.windowOpen) { return 'inbox'; }
    if (state.waiting) { return 'waiting'; }
    if (urgent && state.runningTakesMessages) { return 'urgent'; }
    return 'queued';
}

/** The tool an addressee answers an exchange with. */
export const ANSWER_TOOL = 'tomAi_answerAgent';

/** The text of a message item (and of a delivery into a wait or a running turn). */
export function messageText(meta: AgentMessageMeta, body: string): string {
    const kindText: Record<AgentMessageKind, string> = {
        ask: 'asks', tell: 'tells you', wait: 'waits for you', event: 'reports an event', reminder: 'reminds you', 'deputy-question': 'asks you to decide for the user', check: 'asks for a quiet check',
    };
    // A deputy question (07_cex4) carries its own instructions: what to decide and with which tool.
    if (meta.kind === 'deputy-question') { return `**Deputy question** (from the extension: you decide for the user)\n\n${body.trim()}`; }
    // A quiet check (09_cex2) carries its own instructions too: the one state call, then act or end.
    if (meta.kind === 'check') { return `**Quiet check**${meta.release ? ` of ${meta.release}` : ''} (from the extension)\n\n${body.trim()}`; }
    const head = meta.kind === 'event' || meta.kind === 'reminder'
        ? `**${meta.kind === 'event' ? `Event${meta.release ? ` of ${meta.release}` : ''}` : 'Reminder'}** (from the extension${meta.events && meta.events > 1 ? `, ${meta.events} events` : ''})`
        : `**Message** from ${meta.from} — ${kindText[meta.kind]}${meta.group ? ` (group ${meta.group})` : ''}, exchange ${meta.exchangeId ?? '?'}`;
    const how = meta.kind === 'ask' || meta.kind === 'wait'
        ? `Answer it with ${ANSWER_TOOL} {exchangeId: "${meta.exchangeId ?? ''}", text}; the sender ${meta.kind === 'wait' ? 'waits' : 'gets your answer'}.`
        : meta.kind === 'tell' ? 'It needs no answer.' : meta.kind === 'reminder' ? `Answer each with ${ANSWER_TOOL}.` : 'It opens no exchange: act on it as your role says.';
    return `${head}\n\n${body.trim()}\n\n${how}`;
}

/** The chat variables of a message item while it is sent. */
export function messageChatVariables(meta: AgentMessageMeta): Record<string, string> {
    return {
        'message-exchange-id': meta.exchangeId ?? '',
        'message-kind': meta.kind,
        'message-from': meta.from,
        'message-group': meta.group ?? '',
        'message-data': meta.data === undefined ? '' : JSON.stringify(meta.data),
    };
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

/** A waiting event item as the combining reads it. */
export interface WaitingEventItem {
    id: string;
    run: string;
    status: string;
    agentMessage?: AgentMessageMeta;
}

/** The event item of `release` still waiting in `run` that a new event joins; undefined: queue a new one. */
export function eventItemToJoin<T extends WaitingEventItem>(items: readonly T[], run: string, release: string | undefined): T | undefined {
    if (!release) { return undefined; }
    return items.find((i) => i.run === run && i.status === 'pending' && i.agentMessage?.kind === 'event' && i.agentMessage.release === release);
}

/** An event joined to the waiting event item: the texts one after another, the data as a list, the count. */
export function combineEvents(waiting: { meta: AgentMessageMeta; body: string }, next: { meta: AgentMessageMeta; body: string }): { meta: AgentMessageMeta; body: string } {
    const count = (waiting.meta.events ?? 1) + 1;
    const asList = (m: AgentMessageMeta): unknown[] => (m.events && m.events > 1 && Array.isArray(m.data) ? m.data : m.data === undefined ? [] : [m.data]);
    const data = [...asList(waiting.meta), ...(next.meta.data === undefined ? [] : [next.meta.data])];
    return {
        meta: { ...waiting.meta, events: count, ...(data.length ? { data } : {}) },
        body: `${waiting.body.trim()}\n\n---\n\n${next.body.trim()}`,
    };
}

// ---------------------------------------------------------------------------
// The reminder
// ---------------------------------------------------------------------------

/** An exchange as the reminder reads it. */
export interface ReminderExchange {
    id: string;
    to: AgentRunRef;
    from: AgentRunRef;
    kind: 'ask' | 'tell' | 'wait';
    state: 'open' | 'answered' | 'closed';
    text: string;
    group: string;
    delivered?: { how: DeliveryHow; at: string };
}

/**
 * The exchanges to `supervisor` the reminder lists: open asks and waits whose delivery was handled — delivered, and
 * no message item of theirs still waiting (`waitingItems`: the exchange ids of the lane's waiting message items).
 */
export function reminderExchanges(exchanges: readonly ReminderExchange[], supervisor: AgentRunRef, waitingItems: ReadonlySet<string>): ReminderExchange[] {
    return exchanges.filter((x) => x.state === 'open' && x.kind !== 'tell' && x.to.quest === supervisor.quest && x.to.run === supervisor.run
        && !!x.delivered && !waitingItems.has(x.id));
}

/** The reminder item's text. */
export function reminderText(list: readonly ReminderExchange[]): string {
    return [
        `${list.length} exchange${list.length === 1 ? '' : 's'} to you ${list.length === 1 ? 'is' : 'are'} still unanswered:`,
        '',
        ...list.map((x) => `- ${x.id} (${x.kind}, group ${x.group}) from ${x.from.quest}/${x.from.run}: ${x.text.split('\n')[0].slice(0, 160)}`),
    ].join('\n');
}

/** Whether a reminder is due: the interval (minutes; 0 = off) since the last reminder was handled, or since the start. */
export function reminderDue(sinceMs: number, nowMs: number, intervalMinutes: number): boolean {
    return intervalMinutes > 0 && nowMs - sinceMs >= intervalMinutes * 60_000;
}

/** The reminder interval in minutes from the configuration: a number ≥ 0, else the default 2. */
export const DEFAULT_REMINDER_MINUTES = 2;
export function reminderMinutesOf(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : DEFAULT_REMINDER_MINUTES;
}

// ---------------------------------------------------------------------------
// Inside a long item (DP-401)
// ---------------------------------------------------------------------------

/** A queue item as the between-prompts rules read it. */
export interface SlotQueueItem {
    id: string;
    status: string;
    run?: string;
    message?: boolean;
    startedAt?: string;
}

/**
 * At a long item's iteration boundary (a walk, a repeat count): every message of its lane that came in, oldest first —
 * they run before its next iteration, each as a plain prompt. None before the first iteration went out or when no
 * iteration is left.
 */
export function messagesBetweenIterations<T extends SlotQueueItem>(laneItems: readonly T[], loop: T, sentIterations: number, moreLeft: boolean): T[] {
    if (sentIterations < 1 || !moreLeft) { return []; }
    return laneItems.filter((i) => i !== loop && i.message === true && i.status === 'pending');
}

/**
 * Whether `item`, a message, runs between the prompts of a long item of its lane: the lane's next item after the
 * messages in front of it is a long item that has begun (`isLong`) and stepped aside for them. Such a message goes as
 * a plain prompt, without its lane's work type.
 */
export function messageInLongItemSlot<T extends SlotQueueItem>(laneItems: readonly T[], item: T, isLong: (i: T) => boolean): boolean {
    if (!item.message) { return false; }
    const at = laneItems.indexOf(item);
    if (at < 0) { return false; }
    const next = laneItems.slice(at + 1).find((i) => !(i.message === true && i.status === 'pending'));
    return !!next && next.status === 'pending' && !!next.startedAt && isLong(next);
}
