/**
 * Notifications by name (collab_execution 08_cex8): what a Notify writes and a Wait for notifications waits for. A
 * notification is a name that happened — `{name, at, by, release?, data?}` — kept in the machine's notification store
 * (services/notificationStore.ts). The rules here are pure:
 *
 * - {@link notificationNamesRefusal}: a name is letters, digits, `_`, `.`, `-` (as a barrier's), at most 120 chars.
 * - {@link waitState}: which of a Wait's names are in the store, and its text `⏸ wait for <names> (<k> of <n>)`.
 * - {@link pruneNotifications}: a release's names go once the release is over (its release todo ended or its release
 *   run removed); every other name is kept 30 days.
 */

/** One notification. */
export interface NotificationEntry {
    name: string;
    /** ISO time it was written. */
    at: string;
    /** Who wrote it: `<quest>/<run>`, `user`, or a tool. */
    by: string;
    /** The release (`<product>@<version>`) it belongs to. */
    release?: string;
    data?: unknown;
}

/** How long a name of no release is kept. */
export const GENERAL_NOTIFICATION_KEEP_DAYS = 30;

const NAME = /^[A-Za-z0-9_.-]{1,120}$/;

/** Why `names` cannot be notified or waited for, or undefined. */
export function notificationNamesRefusal(names: unknown): string | undefined {
    if (!Array.isArray(names) || !names.length) { return '`names` is a non-empty list of notification names.'; }
    const bad = names.filter((n) => typeof n !== 'string' || !NAME.test(n));
    if (bad.length) { return `A notification name is letters, digits, \`_\`, \`.\`, \`-\` (at most 120): ${bad.map((b) => JSON.stringify(b)).join(', ')}.`; }
    return undefined;
}

/** A store line as an entry, or undefined when it is none. */
export function parseNotificationLine(line: string): NotificationEntry | undefined {
    if (!line.trim()) { return undefined; }
    try {
        const r = JSON.parse(line) as Record<string, unknown>;
        if (typeof r.name !== 'string' || typeof r.at !== 'string' || typeof r.by !== 'string') { return undefined; }
        return {
            name: r.name, at: r.at, by: r.by,
            ...(typeof r.release === 'string' && r.release ? { release: r.release } : {}),
            ...(r.data !== undefined ? { data: r.data } : {}),
        };
    } catch { return undefined; }
}

/** What a Wait for notifications reads. */
export interface WaitState {
    found: string[];
    missing: string[];
    done: boolean;
    /** `⏸ wait for a, b (1 of 2)`. */
    text: string;
}

/** Which of `names` are in `entries` (scoped to `release` when given: a name of another release does not count). */
export function waitState(entries: readonly NotificationEntry[], names: readonly string[], release?: string): WaitState {
    const have = new Set(entries.filter((e) => !release || !e.release || e.release === release).map((e) => e.name));
    const found = names.filter((n) => have.has(n));
    const missing = names.filter((n) => !have.has(n));
    return { found, missing, done: missing.length === 0, text: `⏸ wait for ${names.join(', ')} (${found.length} of ${names.length})` };
}

/**
 * The entries kept: a release's entry while `releaseOver(release)` is false; an entry of no release for
 * {@link GENERAL_NOTIFICATION_KEEP_DAYS} days after it was written.
 */
export function pruneNotifications(entries: readonly NotificationEntry[], now: Date, releaseOver: (release: string) => boolean = () => false): NotificationEntry[] {
    const cutoff = now.getTime() - GENERAL_NOTIFICATION_KEEP_DAYS * 24 * 60 * 60_000;
    return entries.filter((e) => (e.release ? !releaseOver(e.release) : Date.parse(e.at) >= cutoff));
}
