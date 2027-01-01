/* eslint-disable @typescript-eslint/naming-convention -- the event kinds are the senders' `data.kind` values */
/**
 * Where a release event goes (relevt1), the rules the delivery (services/agentMessageDelivery.ts `placeEvent`)
 * applies, pure:
 *
 * - **Urgent kinds** ({@link URGENT_EVENT_KINDS}, each with its reason) get their own item at the front of the lane,
 *   behind a sending item and never before it; every other event waits for the work that runs anyway.
 * - **The digest** of a lane whose process is in progress: the events that reached no turn, collected in time order,
 *   repeated ones merged ({@link addToDigest}), at most {@link DIGEST_CAP} entries (older ones summarised by kind and
 *   count). The next prompt the process sends in the lane — or a quiet check, or a release-master item — carries it
 *   once as one block ({@link digestBlock}), *Release events since the last step*.
 * - **A burst** ({@link EVENT_BURST_MS}): events of one release arriving within the window form one item.
 */

/** The event kinds that get their own item at the front of the lane, and why (the event's `data.kind`). */
export const URGENT_EVENT_KINDS: Readonly<Record<string, string>> = {
    'release-item-failed': 'a failed member or release phase todo stops the release\'s walk until someone acts',
    'lease-stale': 'a stale lease holds work up, and only the user frees it',
    'window-gone': 'nothing of the quest runs until the user opens its window again',
    'partner-request': 'an owner asks this quest to run a member of its release: it waits for a decision',
    'dependency-group': 'an owner asks this quest to take a dependency group: it waits for a decision',
    'partner-answer': 'a partner holds a member of the release for the user to decide (only with action `hold`)',
};

/** Whether an event with `data` is urgent ({@link URGENT_EVENT_KINDS}). */
export function isUrgentEvent(data: unknown): boolean {
    const kind = eventKindOf(data);
    if (!kind || !(kind in URGENT_EVENT_KINDS)) { return false; }
    if (kind === 'partner-answer') { return (data as { action?: unknown }).action === 'hold'; }
    return true;
}

/** The kind an event's data names (`data.kind`), else undefined. */
export function eventKindOf(data: unknown): string | undefined {
    const kind = data && typeof data === 'object' && !Array.isArray(data) ? (data as { kind?: unknown }).kind : undefined;
    return typeof kind === 'string' && kind ? kind : undefined;
}

/** Events of one release arriving within this many ms form one item. */
export const EVENT_BURST_MS = 30_000;
/** The most entries a digest keeps; older ones are summarised by kind and count. */
export const DIGEST_CAP = 50;

export interface DigestEntry {
    /** The event's kind (`data.kind`), `event` when it names none. */
    kind: string;
    release?: string;
    text: string;
    /** When it first and last arrived (ISO). */
    first: string;
    last: string;
    /** How often it arrived (merged repeats). */
    count: number;
}

export interface ReleaseEventDigest {
    entries: DigestEntry[];
    /** Entries past the cap, by kind: how many. */
    older: Record<string, number>;
}

export const emptyDigest = (): ReleaseEventDigest => ({ entries: [], older: {} });

/** `digest` with the event added: a repeat (same kind, release and text) merged, the oldest past the cap summarised. */
export function addToDigest(digest: ReleaseEventDigest, event: { kind: string; release?: string; text: string; at: string }): ReleaseEventDigest {
    const entries = digest.entries.map((e) => ({ ...e }));
    const older = { ...digest.older };
    const text = event.text.trim();
    const same = entries.find((e) => e.kind === event.kind && e.release === event.release && e.text === text);
    if (same) {
        same.count += 1;
        same.last = event.at;
    } else {
        entries.push({ kind: event.kind, ...(event.release ? { release: event.release } : {}), text, first: event.at, last: event.at, count: 1 });
    }
    while (entries.length > DIGEST_CAP) {
        const dropped = entries.shift()!;
        older[dropped.kind] = (older[dropped.kind] ?? 0) + dropped.count;
    }
    return { entries, older };
}

/** Whether the digest holds anything. */
export const digestEmpty = (d: ReleaseEventDigest | undefined): boolean => !d || (!d.entries.length && !Object.keys(d.older).length);

/** The block a prompt carries: *Release events since the last step*, the events in time order; '' when empty. */
export function digestBlock(d: ReleaseEventDigest | undefined): string {
    if (!d || digestEmpty(d)) { return ''; }
    const lines = ['## Release events since the last step', ''];
    lines.push('What reached this lane while no turn could take it (in time order; repeated events merged). Take it into account in this step; nothing of it needs its own answer.', '');
    const olderKinds = Object.entries(d.older).sort(([a], [b]) => a.localeCompare(b));
    if (olderKinds.length) {
        lines.push(`Earlier, summarised: ${olderKinds.map(([k, c]) => `${c} × ${k}`).join(', ')}.`, '');
    }
    for (const e of [...d.entries].sort((a, b) => a.first.localeCompare(b.first))) {
        const when = e.count > 1 ? `${e.first} – ${e.last}, ${e.count} times` : e.first;
        lines.push(`### ${e.kind}${e.release ? ` (${e.release})` : ''} — ${when}`, '', e.text, '');
    }
    return lines.join('\n').trimEnd();
}

/** `text` with the digest block in front of it ('' digest: unchanged). */
export function withDigestBlock(text: string, d: ReleaseEventDigest | undefined): string {
    const block = digestBlock(d);
    return block ? `${block}\n\n---\n\n${text}` : text;
}
