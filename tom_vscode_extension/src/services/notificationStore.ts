/**
 * The notification store (collab_execution 08_cex8; the rules: utils/notificationNames.ts): `collab/notifications.jsonl`
 * in the extension's global storage, beside the exchanges — one notification per line, written under the notification
 * log's lock scheme (services/notificationLog.ts `withFileLock`), shared by every window of the machine. A Notify
 * appends its names; a Wait for notifications reads them on every look (the file is re-read only when it changed), so
 * a Notify in another window releases it, and a Notify that came first is found.
 *
 * vscode-free (fs).
 */

import * as fs from 'fs';
import * as path from 'path';

import { withFileLock } from './notificationLog';
import { parseNotificationLine, pruneNotifications, type NotificationEntry } from '../utils/notificationNames';

export class NotificationStore {
    private cache?: { mtimeMs: number; size: number; entries: NotificationEntry[] };

    constructor(readonly file: string, private readonly now: () => Date = () => new Date()) {}

    /** Every notification, oldest first (re-read only when the file changed). */
    entries(): NotificationEntry[] {
        let stat: fs.Stats;
        try { stat = fs.statSync(this.file); } catch { return []; }
        if (this.cache && this.cache.mtimeMs === stat.mtimeMs && this.cache.size === stat.size) { return this.cache.entries; }
        let text = '';
        try { text = fs.readFileSync(this.file, 'utf8'); } catch { return []; }
        const entries = text.split('\n').map(parseNotificationLine).filter((e): e is NotificationEntry => !!e);
        this.cache = { mtimeMs: stat.mtimeMs, size: stat.size, entries };
        return entries;
    }

    /** Append `names` (one entry each) by `by`, under the lock. Answers the entries written. */
    notify(names: readonly string[], by: string, opts: { release?: string; data?: unknown } = {}): NotificationEntry[] {
        const at = this.now().toISOString();
        const written = names.map((name) => ({ name, at, by, ...(opts.release ? { release: opts.release } : {}), ...(opts.data !== undefined ? { data: opts.data } : {}) }));
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        withFileLock(this.file, () => {
            fs.appendFileSync(this.file, written.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8');
        });
        this.cache = undefined;
        return written;
    }

    /** The notifications of `release` and / or named `names`. */
    list(filter: { release?: string; names?: readonly string[] } = {}): NotificationEntry[] {
        return this.entries().filter((e) => (!filter.release || e.release === filter.release) && (!filter.names?.length || filter.names.includes(e.name)));
    }

    /** Remove what is no longer kept (utils/notificationNames.ts `pruneNotifications`), under the lock. Answers how many went. */
    prune(releaseOver: (release: string) => boolean = () => false): number {
        if (!fs.existsSync(this.file)) { return 0; }
        let removed = 0;
        withFileLock(this.file, () => {
            const all = fs.readFileSync(this.file, 'utf8').split('\n').map(parseNotificationLine).filter((e): e is NotificationEntry => !!e);
            const kept = pruneNotifications(all, this.now(), releaseOver);
            removed = all.length - kept.length;
            if (removed) {
                const tmp = `${this.file}.${process.pid}.tmp`;
                fs.writeFileSync(tmp, kept.map((e) => JSON.stringify(e)).join('\n') + (kept.length ? '\n' : ''), 'utf8');
                fs.renameSync(tmp, this.file);
            }
        });
        this.cache = undefined;
        return removed;
    }

    /** Remove every notification of `release` now (its release todo ended, or its release run was removed). */
    removeRelease(release: string): number {
        return this.prune((r) => r === release);
    }
}

let store: NotificationStore | undefined;

/** The window's store: `<globalStorage>/collab/notifications.jsonl`; set at activation. */
export function configureNotificationStore(globalStorage: string | undefined): NotificationStore | undefined {
    store = globalStorage ? new NotificationStore(path.join(globalStorage, 'collab', 'notifications.jsonl')) : undefined;
    return store;
}

/** The configured store (undefined before activation, and in tests that set none). */
export function notificationStore(): NotificationStore | undefined { return store; }

/** For tests: use `s` as the store. */
export function setNotificationStore(s: NotificationStore | undefined): void { store = s; }
