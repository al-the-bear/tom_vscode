/**
 * When a run's queue is done (the idea remote_control, part-notifications: the `runFinished` event): the queue manager
 * hands every state of its items to {@link RunFinishTracker.observe}, which answers the runs whose lane went from sending
 * to empty in that step — an item went from `sending` to `sent` and nothing of the run is sending, pending or held any
 * more. A pause (pending items left), an error, a held item (decision-needed, todo-blocked, interrupted, waiting, retry)
 * is no finish; nor is an item deleted while sending. Chat sends (`chat`, `chat-sent`) are no run's queue work.
 *
 * Each finish carries the number of items sent since the run became busy and the last item's preview.
 *
 * Pure and vscode-free. Tested in `__tests__/runFinishTracker.test.ts`.
 */

import { itemRun } from './queueLanes';

/** What the tracker reads of an item. */
export interface TrackedItem {
    id: string;
    status: string;
    run?: string;
    processRun?: { run?: string };
    originalText?: string;
}

/** A run whose queue is done. */
export interface RunFinish {
    run: string;
    /** Items sent since the run became busy. */
    sent: number;
    /** The last item's preview (its text's first line, cut) and id. */
    lastPreview: string;
    lastItemId: string;
}

/** Statuses that keep a run from being done: waiting to be sent, or held for someone. */
const NOT_DONE = new Set(['sending', 'pending', 'error', 'waiting', 'retry', 'decision-needed', 'todo-blocked', 'interrupted']);
const CHAT = new Set(['chat', 'chat-sent']);
const SENT = 'sent';

/** The first line of a text, cut to `max` characters. */
export function previewOf(text: string | undefined, max = 80): string {
    const line = (text ?? '').split('\n').find((l) => l.trim())?.trim() ?? '';
    return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** Follows the queue's states and answers the runs that finished. */
export class RunFinishTracker {
    /** The items sending at the last observation, by id: their run. */
    private sending = new Map<string, string>();
    /** Per busy run: items sent since it became busy, and the last one's preview. */
    private busy = new Map<string, { sent: number; lastPreview: string; lastItemId: string }>();

    observe(items: readonly TrackedItem[]): RunFinish[] {
        const byId = new Map(items.map((i) => [i.id, i]));
        const finishedNow = new Set<string>();
        for (const [id, run] of this.sending) {
            const now = byId.get(id);
            if (now?.status === SENT) {
                const b = this.busy.get(run) ?? { sent: 0, lastPreview: '', lastItemId: '' };
                b.sent++;
                b.lastPreview = previewOf(now.originalText) || id;
                b.lastItemId = id;
                this.busy.set(run, b);
                finishedNow.add(run);
            }
        }
        this.sending = new Map(items.filter((i) => i.status === 'sending' && !CHAT.has(i.status)).map((i) => [i.id, itemRun(i)]));
        for (const run of this.sending.values()) {
            if (!this.busy.has(run)) { this.busy.set(run, { sent: 0, lastPreview: '', lastItemId: '' }); }
        }
        const out: RunFinish[] = [];
        for (const run of finishedNow) {
            const open = items.some((i) => itemRun(i) === run && NOT_DONE.has(i.status));
            if (open) { continue; }
            const b = this.busy.get(run)!;
            out.push({ run, sent: b.sent, lastPreview: b.lastPreview, lastItemId: b.lastItemId });
            this.busy.delete(run);
        }
        return out;
    }
}
