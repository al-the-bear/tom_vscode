/**
 * What a Web Push to the phone says (the idea remote_control, part-notifications, Push notifications):
 *
 * - **The push kind** of a notification event ({@link pushKindOf}, the section's table): a question, picker, tool
 *   approval or plan ask → `question`; an MD Browser ask → `mdBrowser`; a process decision waiting → `processDecision`;
 *   a decision-needed todo → `decisionTodo`; a Needs attention item → `attention`; a failed queue item or todo →
 *   `failed`; a checkpoint or a suggested process → `checkpoint`; the queue held otherwise → `queueHeld`; an answer →
 *   `answer`; a message, a suggested todo, a todo for your action → `message`; a run finished → `runFinished`. An ask
 *   closing, a queue or todo event: none.
 * - **The settings applied** ({@link pushAllowed}): push on, the kind switched on, a contact address set.
 * - **The entry** ({@link pushEntryOf}): the title, the first lines (Decisions DP-part-notifications-2: the real text),
 *   the tag (one entry never shown twice: the ask, the todo, the item or the event) and the URL of its remote page.
 * - **The coalescing** ({@link PushCoalescer}): per subscription at most one push every 10 s; what arrives meanwhile is
 *   sent as one push at the next slot ("3 things wait: …").
 * - **The payload** ({@link pushPayload}, {@link cutPushPayload}): `{v: 1, tag, title, body, url, open, openTags}` cut to
 *   fit one encrypted record (4 KB with the encryption's overhead).
 *
 * Pure and vscode-free. Tested in `__tests__/remotePushEvents.test.ts`.
 */

import type { NotificationEvent } from './notificationEvents';
import type { RemotePushKind, ResolvedRemoteControlSettings } from './sendToChatConfig';
import { machineUrl, tabUrl } from './remoteNav';

/** The kinds a push is urgent for (on by default: what waits for you). */
export const URGENT_PUSH_KINDS: readonly RemotePushKind[] = ['question', 'mdBrowser', 'processDecision', 'decisionTodo', 'attention', 'failed', 'checkpoint'];

/** The push kind of event `e`, or undefined when no push is about it. */
export function pushKindOf(e: NotificationEvent): RemotePushKind | undefined {
    const kind = e.user?.kind;
    switch (e.type) {
        case 'askOpened': return kind === 'mdBrowser' ? 'mdBrowser' : 'question';
        case 'decisionWaiting': return 'processDecision';
        case 'userTodo':
            if (kind === 'decision-needed') { return 'decisionTodo'; }
            if (kind === 'failed') { return 'failed'; }
            return 'message';
        case 'attention': return 'attention';
        case 'queueHolding':
            if (kind === 'error') { return 'failed'; }
            if (kind === 'checkpoint') { return 'checkpoint'; }
            if (kind === 'checkpoint-passed' || kind === 'resumed') { return undefined; }
            return 'queueHeld';
        case 'subprocessSuggested': return 'checkpoint';
        case 'answer': return 'answer';
        case 'userNotified':
        case 'todoSuggested': return 'message';
        case 'runFinished': return 'runFinished';
        default: return undefined;
    }
}

/** Whether a push of `kind` is sent under `settings`: push on, the kind on, a contact address set. */
export function pushAllowed(kind: RemotePushKind, settings: Pick<ResolvedRemoteControlSettings, 'push'>): boolean {
    return settings.push.enabled && settings.push.events[kind] === true && !!settings.push.contact;
}

/** One entry a push is about. */
export interface PushEntry {
    kind: RemotePushKind;
    tag: string;
    title: string;
    body: string;
    url: string;
}

/** How many lines of an entry's text a push carries. */
export const PUSH_BODY_LINES = 3;

/** The first lines of an entry's text, each trimmed. */
function firstLines(lines: readonly string[] | undefined, n = PUSH_BODY_LINES): string {
    return (lines ?? []).flatMap((l) => l.split('\n')).map((l) => l.trim()).filter(Boolean).slice(0, n).join('\n');
}

/** The entry event `e` of push kind `kind` is about: its title, first lines, tag and remote page. */
export function pushEntryOf(e: NotificationEvent, kind: RemotePushKind): PushEntry {
    const u = e.user;
    const title = u?.title || (e.item ? `${e.item.run}: ${e.item.preview}` : e.type);
    const body = firstLines(u?.details) || (e.item && !u ? e.item.preview : '');
    const todoKey = e.todo ? `${e.todo.quest}/${e.todo.id}` : undefined;
    const tag = (e.type === 'askOpened' && u?.key) ? `ask:${u.key}`
        : todoKey ? `todo:${todoKey}`
            : u?.queueItemId ? `item:${u.queueItemId}`
                : `event:${e.id}`;
    let url: string;
    if (e.type === 'askOpened' && u?.key) {
        url = tabUrl(e.windowId, kind === 'mdBrowser' ? 'markdownBrowser' : 'qaPanel', { ask: u.key });
    } else if (kind === 'decisionTodo' && todoKey) {
        url = machineUrl('qaPanel', { todo: todoKey });
    } else if (kind === 'attention') {
        url = machineUrl('qaPanel', { tab: 'attention', attention: u?.key ?? e.id });
    } else if (kind === 'failed' && e.type === 'queueHolding') {
        url = tabUrl(e.windowId, 'queueEditor', { run: e.run });
    } else {
        url = machineUrl('userNotifications', { row: e.id });
    }
    return { kind, tag, title, body, url };
}

/** Several entries as one push: one entry as it is; more as "N things wait" with their titles. */
export function combineEntries(entries: readonly PushEntry[]): PushEntry {
    if (entries.length === 1) { return entries[0]; }
    const urgent = entries.find((e) => URGENT_PUSH_KINDS.includes(e.kind)) ?? entries[0];
    return {
        kind: urgent.kind,
        tag: 'tom-remote-several',
        title: `${entries.length} things wait`,
        body: entries.slice(0, 5).map((e) => `• ${e.title}`).join('\n') + (entries.length > 5 ? `\n… and ${entries.length - 5} more` : ''),
        url: machineUrl('userNotifications'),
    };
}

/** The payload a push carries. */
export interface PushPayload {
    v: 1;
    tag: string;
    title: string;
    body: string;
    url: string;
    /** The open asks and decisions (the app badge). */
    open: number;
    /** The tags still open (the service worker closes shown notifications whose tag is not among them). */
    openTags: string[];
}

/** The payload of `entry` with the open count and tags. */
export function pushPayload(entry: PushEntry, open: number, openTags: readonly string[]): PushPayload {
    return { v: 1, tag: entry.tag, title: entry.title, body: entry.body, url: entry.url, open, openTags: [...openTags] };
}

/** The most plaintext bytes one encrypted record of 4096 bytes holds (the header, the tag and the delimiter off). */
export const PUSH_PAYLOAD_MAX_BYTES = 3900;

/** The payload as JSON, cut to `max` bytes: the open tags first, then the body, then the title. */
export function cutPushPayload(payload: PushPayload, max = PUSH_PAYLOAD_MAX_BYTES): string {
    const p: PushPayload = { ...payload, openTags: [...payload.openTags] };
    const size = (): number => Buffer.byteLength(JSON.stringify(p), 'utf8');
    while (size() > max && p.openTags.length) { p.openTags.pop(); }
    const shorten = (key: 'body' | 'title'): void => {
        while (size() > max && p[key].length > 1) {
            const keep = Math.max(1, Math.floor(p[key].length * 0.8) - 1);
            p[key] = `${p[key].slice(0, keep)}…`;
        }
    };
    shorten('body');
    shorten('title');
    return JSON.stringify(p);
}

/** At most one push per subscription in this time (ms). */
export const PUSH_SLOT_MS = 10_000;

/**
 * Per subscription: at most one push every {@link PUSH_SLOT_MS}. {@link add} answers the entries to send now (the first
 * after a quiet slot), else holds the entry for the next slot and answers when it is due; {@link take} hands out what
 * is held once its slot has come. One entry held per tag (a newer one of the same tag replaces it).
 */
export class PushCoalescer {
    private readonly lastSent = new Map<string, number>();
    private readonly held = new Map<string, PushEntry[]>();

    constructor(private readonly slotMs = PUSH_SLOT_MS) {}

    add(subscription: string, entry: PushEntry, now: number): { send?: PushEntry[]; dueAt?: number } {
        const last = this.lastSent.get(subscription);
        const waiting = this.held.get(subscription) ?? [];
        if (!waiting.length && (last === undefined || now - last >= this.slotMs)) {
            this.lastSent.set(subscription, now);
            return { send: [entry] };
        }
        this.held.set(subscription, [...waiting.filter((e) => e.tag !== entry.tag), entry]);
        return { dueAt: (last ?? now) + this.slotMs };
    }

    /** What is held for `subscription` once its slot has come (else nothing). */
    take(subscription: string, now: number): PushEntry[] {
        const waiting = this.held.get(subscription) ?? [];
        const last = this.lastSent.get(subscription) ?? 0;
        if (!waiting.length || now - last < this.slotMs) { return []; }
        this.held.delete(subscription);
        this.lastSent.set(subscription, now);
        return waiting;
    }

    /** The subscriptions with something held. */
    waiting(): string[] {
        return [...this.held.keys()];
    }

    /** Forget a subscription (deleted). */
    forget(subscription: string): void {
        this.held.delete(subscription);
        this.lastSent.delete(subscription);
    }
}

/** The tag of an open row of USER NOTIFICATIONS (the open asks and decisions), as {@link pushEntryOf} tags its entry. */
export function openRowTag(row: { key?: string; todo?: { quest: string; id: string }; type: string; id: string }): string {
    if (row.todo) { return `todo:${row.todo.quest}/${row.todo.id}`; }
    if (row.type === 'askOpened' && row.key) { return `ask:${row.key}`; }
    return `event:${row.id}`;
}
