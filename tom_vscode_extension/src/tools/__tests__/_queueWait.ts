/**
 * Waiting for the prompt queue in tests (testtiming2): wait until something holds, or until the queue settles,
 * instead of sleeping a fixed time. A fixed sleep costs its full time even when the lane is done in a few ms, and a
 * slower machine can make it too short.
 *
 * - `waitForQueue(predicate, {what})` polls every 10 ms until the predicate holds; past the timeout it fails naming
 *   what it waited for. A predicate that throws fails at once with its error.
 * - `settleQueue()` waits until the queue is quiet: nothing in its items changed for `quietMs` (300), or for
 *   `idleQuietMs` (50) once no item is sending and no run that sends has a pending item. A lane that keeps changing
 *   past the timeout (a lease retried forever) fails naming its items.
 * - `runLane(run)` switches the run's auto-send on and settles (`pauseAfter`: and switches it off again).
 * - `wait(ms)` is for the waits that check that something does NOT happen; keep them short (at most 200 ms).
 *
 * The queue manager is loaded when first needed, never at import: a test file installs its vscode stub first.
 */

import type { PromptQueueManager } from '../../managers/promptQueueManager.js';

/** A fixed wait: only for checking that something does not happen. */
export const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export interface WaitOptions {
    /** Fail after this long. Default 10 s. */
    timeoutMs?: number;
    /** What is waited for, named in the timeout's message. */
    what?: string;
    /** Poll interval. Default 10 ms. */
    pollMs?: number;
}

/** Poll until `predicate` holds; past the timeout, fail naming `what`. A predicate that throws fails at once. */
export async function waitForQueue(predicate: () => boolean, options: WaitOptions = {}): Promise<void> {
    const { timeoutMs = 10_000, what = 'the condition', pollMs = 10 } = options;
    const start = Date.now();
    for (;;) {
        let holds: boolean;
        try {
            holds = predicate();
        } catch (err) {
            throw new Error(`waitForQueue: checking ${what} threw: ${err instanceof Error ? err.message : String(err)}`);
        }
        if (holds) { return; }
        if (Date.now() - start >= timeoutMs) { throw new Error(`waitForQueue: timed out after ${timeoutMs} ms waiting for ${what}`); }
        await wait(pollMs);
    }
}

/** What `settleQueue` watches: a snapshot that changes while the queue works, and whether nothing is left to send. */
export interface QueueSettleSource {
    snapshot(): string;
    idle(): boolean;
}

export interface SettleOptions {
    /** How long nothing may change before the queue counts as settled. Default 300 ms. */
    quietMs?: number;
    /** The same once the queue is idle (nothing sending, nothing pending in a run that sends). Default 50 ms. */
    idleQuietMs?: number;
    /** Fail after this long. Default 15 s. */
    timeoutMs?: number;
    /** More state to watch, e.g. the scripted handler's turn count. */
    extra?: () => unknown;
    /** Default: the live PromptQueueManager. */
    source?: QueueSettleSource;
}

function liveQueue(): PromptQueueManager {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (require('../../managers/promptQueueManager.js') as typeof import('../../managers/promptQueueManager.js')).PromptQueueManager.instance;
}

/** The live queue as a settle source: every item in full, and idle when nothing sends or waits to be sent. */
export function liveQueueSource(): QueueSettleSource {
    return {
        snapshot: () => JSON.stringify(liveQueue().items),
        idle: () => {
            const q = liveQueue();
            return q.items.every((i) => i.status !== 'sending'
                && !(i.status === 'pending' && q.runQueueSettings(i.processRun?.run ?? i.run ?? 'default').autoSend));
        },
    };
}

/** Wait until the queue is quiet (see the header). */
export async function settleQueue(options: SettleOptions = {}): Promise<void> {
    const { quietMs = 300, idleQuietMs = 50, timeoutMs = 15_000, extra, source = liveQueueSource() } = options;
    const read = (): string => `${source.snapshot()}\u0000${extra ? JSON.stringify(extra()) : ''}`;
    const start = Date.now();
    let last = read();
    let since = Date.now();
    for (;;) {
        await wait(10);
        const now = read();
        if (now !== last) { last = now; since = Date.now(); }
        const quiet = Date.now() - since;
        if (quiet >= quietMs || (quiet >= idleQuietMs && source.idle())) { return; }
        if (Date.now() - start >= timeoutMs) {
            throw new Error(`settleQueue: the queue did not settle within ${timeoutMs} ms; it last changed ${quiet} ms ago: ${last.slice(0, 400)}`);
        }
    }
}

/** Switch the run's auto-send on and wait until the queue settles; with `pauseAfter`, switch it off again then. */
export async function runLane(run = 'r1', options: SettleOptions & { pauseAfter?: boolean } = {}): Promise<void> {
    liveQueue().setRunAutoSend(run, true, 'test');
    await settleQueue(options);
    if (options.pauseAfter) { liveQueue().setRunAutoSend(run, false, 'test'); }
}
