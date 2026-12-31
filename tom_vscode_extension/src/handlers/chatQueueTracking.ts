/**
 * Show a chat send in the prompt queue while it runs (status `chat`) and with
 * its answer once it ended (`chat-sent`): src/utils/chatQueueItems.ts. Both
 * chat send paths wrap their send in trackChatSend — the panel's Send
 * (chatPanel-handler) and runAnthropicSend (the editor's Send to Anthropic/LLM,
 * a todo's Send and Guide me, Telegram).
 *
 * A send ends one of three ways, and its item becomes `chat-sent` each time:
 * - its result (or its error) comes back;
 * - no result within its time limit: the send is cancelled and ends with
 *   {@link chatTimeoutError}. The limit is `anthropic.chatSendTimeoutMinutes`
 *   (default {@link CHAT_SEND_TIMEOUT_MINUTES}; 0: none), and it counts
 *   working time only — while the send waits for the user (a question, an
 *   approval, a plan, an MD Browser ask: userWaits.ts) the clock stands, so a
 *   guide-me session or a long ask never runs into it;
 * - the user removes its item from the queue (abandonChatSend): the send is
 *   cancelled and ends with {@link CHAT_REMOVED_ERROR};
 * - the user interrupts it hard from its entry (interruptChatSend, the queue's
 *   interrupt button once the soft interrupt found no hold point, or Hard
 *   interrupt now): cancelled, it ends with {@link CHAT_INTERRUPTED_ERROR}.
 * In each case trackChatSend returns (or throws), so the caller's `finally`
 * frees the chat send slot — a send that never reported back cannot hold it.
 *
 * The queue is only a display here: when it is not available the send runs
 * the same, unrecorded.
 */

import type { LiveTrailTokenCounts } from '../services/live-trail';
import { onUserWaitsChanged, queueItemsWaitingForUser, runAsQueueItem } from '../services/userWaits';

export interface TrackedChatSend {
    text: string;
    profileId?: string;
    session: string;
    /** Where the send came from: `panel`, `editor`, `todo panel`, … */
    source: string;
    /** The process run it ran in (the queue editor shows it in that run's tab); unset: `default`. */
    run?: string;
}

/** Whether chat item `id`'s send is running in this window (its approvals belong to it). */
export function isRunningChatItem(id: string | undefined): boolean {
    return !!id && running.has(id);
}

/** The error a chat send ends with when its item was removed while it ran. */
export const CHAT_REMOVED_ERROR = 'stopped: its entry was removed from the prompt queue';

/** The error a chat send ends with when the user interrupted it hard from its entry. */
export const CHAT_INTERRUPTED_ERROR = 'stopped: interrupted from its entry in the prompt queue';

/** The error a chat send ends with when it gets no result in time. */
export function chatTimeoutError(minutes: number): string {
    return `no result within ${minutes} minute${minutes === 1 ? '' : 's'} (a chat send's time limit): the send was stopped`;
}

/** The chat sends of this window that are running: item id → how to end them. */
const running = new Map<string, (error: string) => void>();

/** Whether the chat send of item `id` runs in this window. */
export function isChatSendActive(id: string): boolean {
    return running.has(id);
}

/** End the running chat send of item `id` (its entry was removed): answers whether one ran. */
export function abandonChatSend(id: string): boolean {
    const end = running.get(id);
    if (!end) { return false; }
    end(CHAT_REMOVED_ERROR);
    return true;
}

/** Stop the running chat send of item `id` (the hard interrupt): answers whether one ran. */
export function interruptChatSend(id: string): boolean {
    const end = running.get(id);
    if (!end) { return false; }
    end(CHAT_INTERRUPTED_ERROR);
    return true;
}

/** A chat send without a result is stopped after this long of working time, unless configured otherwise. */
export const CHAT_SEND_TIMEOUT_MINUTES = 240;

/**
 * The time limit of a chat send in minutes: `anthropic.chatSendTimeoutMinutes` when set (a whole number ≥ 0; 0: no
 * limit), else {@link CHAT_SEND_TIMEOUT_MINUTES}.
 */
export function chatSendTimeoutMinutes(configured: unknown): number {
    return typeof configured === 'number' && Number.isFinite(configured) && configured >= 0 ? Math.floor(configured) : CHAT_SEND_TIMEOUT_MINUTES;
}

/** The configured limit, read from the configuration (the default when it cannot be read). */
function configuredTimeoutMinutes(): number {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { loadSendToChatConfig } = require('../utils/sendToChatConfig') as typeof import('../utils/sendToChatConfig');
        return chatSendTimeoutMinutes(loadSendToChatConfig()?.anthropic?.chatSendTimeoutMinutes);
    } catch { return CHAT_SEND_TIMEOUT_MINUTES; }
}

/**
 * A timer of `ms` working time that stands while `paused()` holds: started now, it fires `fire` once the time ran
 * outside the pauses. `onChange` subscribes to the changes of `paused()` and answers the unsubscribe. Answers the stop.
 */
export function pausableTimer(ms: number, fire: () => void, paused: () => boolean, onChange: (listener: () => void) => () => void): () => void {
    let left = ms;
    let startedAt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = (): void => {
        startedAt = Date.now();
        timer = setTimeout(() => { timer = undefined; stop(); fire(); }, left);
    };
    const hold = (): void => {
        if (!timer) { return; }
        clearTimeout(timer);
        timer = undefined;
        left = Math.max(0, left - (Date.now() - startedAt));
    };
    const unsubscribe = onChange(() => { if (paused()) { hold(); } else if (!timer && left > 0) { run(); } });
    const stop = (): void => { if (timer) { clearTimeout(timer); timer = undefined; } left = 0; unsubscribe(); };
    if (!paused()) { run(); }
    return stop;
}

interface ChatQueue {
    addChatItem(o: TrackedChatSend): string;
    completeChatItem(id: string, r: { answerText?: string; error?: string; usage?: LiveTrailTokenCounts }): void;
}

export async function trackChatSend<T extends { text?: string; usage?: LiveTrailTokenCounts }>(
    send: TrackedChatSend,
    run: () => Promise<T>,
    opts?: {
        /** Cancel the send (the panel's Stop): called when it is ended by timeout or removal, with its chat item id. */
        cancel?: (chatItemId?: string) => void;
        /** Instead of the configured time limit (tests); 0: none. */
        timeoutMs?: number;
        /** The chat item the send is shown as, once made (an assist notes its closing answer on it). */
        onChatItem?: (id: string) => void;
    },
): Promise<T> {
    let queue: ChatQueue | undefined;
    let id: string | undefined;
    try {
        queue = (await import('../managers/promptQueueManager.js')).PromptQueueManager.instance as unknown as ChatQueue;
        id = queue.addChatItem(send);
        opts?.onChatItem?.(id);
    } catch {
        queue = undefined;
    }
    const minutes = opts?.timeoutMs !== undefined ? Math.max(1, Math.round(opts.timeoutMs / 60_000)) : configuredTimeoutMinutes();
    const timeoutMs = opts?.timeoutMs ?? minutes * 60_000;
    let stopTimer: (() => void) | undefined;
    // Ended from outside: by the timeout or by removing the entry.
    const ended = new Promise<never>((_, reject) => {
        const end = (error: string): void => {
            try { opts?.cancel?.(id); } catch { /* the send is abandoned either way */ }
            reject(new Error(error));
        };
        // Working time only: the clock stands while the send's item waits for the user.
        if (timeoutMs > 0) {
            stopTimer = pausableTimer(timeoutMs, () => end(chatTimeoutError(minutes)),
                () => !!id && queueItemsWaitingForUser().has(id), onUserWaitsChanged);
        }
        if (id) { running.set(id, end); }
    });
    ended.catch(() => undefined);
    try {
        // The send runs as its chat item, in its run: a question or approval it waits for shows on the item and
        // is keyed by the run (vscimpb81).
        const result = await Promise.race([runAsQueueItem(id, run, send.run || 'default'), ended]);
        if (queue && id) { queue.completeChatItem(id, { answerText: result.text, usage: result.usage }); }
        return result;
    } catch (e) {
        if (queue && id) { queue.completeChatItem(id, { error: e instanceof Error ? e.message : String(e) }); }
        throw e;
    } finally {
        stopTimer?.();
        if (id) { running.delete(id); }
    }
}
