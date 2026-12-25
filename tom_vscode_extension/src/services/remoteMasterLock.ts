/**
 * The remote control's master lock `~/.tom/remote/master.lock` (the idea remote_control, part-server, The master):
 * `{windowId, pid, quest, heartbeat}`, held by the one window of the machine that runs the Remote Server.
 *
 * - {@link RemoteMasterLock.take}: a window of the master quest takes the lock when there is none, when the lock is
 *   its own, or when the holder is gone — its heartbeat older than {@link REMOTE_LOCK_STALE_MS} or its process no
 *   longer running (the crash case of the same quest). A live lock of another window is refused ("the master runs
 *   in another window"), and so is a live lock of another quest: there is no takeover by another quest (Decisions
 *   BP-1).
 * - {@link RemoteMasterLock.beat}: the holder's heartbeat, every {@link REMOTE_LOCK_HEARTBEAT_MS}; false when the
 *   lock is no longer its own.
 * - {@link RemoteMasterLock.release}: removes the lock when it is its own.
 * - {@link RemoteMasterLock.read} / {@link remoteLockLive}: what another window's Status Page shows (who the master
 *   is and whether it is up).
 *
 * The folder is `0700`, the file `0600`, written with `.tmp` + rename; the first take of a free lock is an exclusive
 * create, so two windows starting together cannot both win. Vscode-free. Tested in `__tests__/remoteMasterLock.test.ts`.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/** The lock's heartbeat interval (ms). */
export const REMOTE_LOCK_HEARTBEAT_MS = 30_000;
/** A heartbeat older than this marks the holder gone (ms). */
export const REMOTE_LOCK_STALE_MS = 90_000;
/** The lock file's name in the remote folder. */
export const REMOTE_LOCK_FILE = 'master.lock';

/** The remote control's machine-wide folder, `~/.tom/remote/`. */
export function remoteFolder(home: string = os.homedir()): string {
    return path.join(home, '.tom', 'remote');
}

/** The lock's content. */
export interface RemoteMasterLockState {
    windowId: string;
    pid: number;
    quest: string;
    /** ISO time of the last heartbeat. */
    heartbeat: string;
}

/** Who takes the lock. */
export interface RemoteLockOwner {
    windowId: string;
    pid: number;
    quest: string;
}

/** The answer of a take. */
export type RemoteLockTake =
    | { taken: true; takenOver?: RemoteMasterLockState }
    | { taken: false; holder: RemoteMasterLockState; reason: 'otherWindow' | 'otherQuest'; message: string };

/** Whether a process is running (signal 0: exists; EPERM: exists under another user). */
export function processAlive(pid: number): boolean {
    if (!Number.isInteger(pid) || pid <= 0) { return false; }
    try {
        process.kill(pid, 0);
        return true;
    } catch (e) {
        return (e as NodeJS.ErrnoException).code === 'EPERM';
    }
}

/** Whether a lock's holder is up: its heartbeat fresh and its process running. */
export function remoteLockLive(state: RemoteMasterLockState, now: number = Date.now(), alive: (pid: number) => boolean = processAlive): boolean {
    const beat = Date.parse(state.heartbeat);
    return Number.isFinite(beat) && now - beat <= REMOTE_LOCK_STALE_MS && alive(state.pid);
}

function isLockState(value: unknown): value is RemoteMasterLockState {
    const v = value as Partial<RemoteMasterLockState> | null;
    return !!v && typeof v === 'object' && typeof v.windowId === 'string' && !!v.windowId && typeof v.pid === 'number'
        && typeof v.quest === 'string' && typeof v.heartbeat === 'string';
}

/** The master lock in a folder (default `~/.tom/remote/`). */
export class RemoteMasterLock {
    readonly file: string;

    constructor(
        readonly folder: string = remoteFolder(),
        private readonly alive: (pid: number) => boolean = processAlive,
    ) {
        this.file = path.join(folder, REMOTE_LOCK_FILE);
    }

    /** The lock as written, or undefined (none, or not a lock). */
    read(): RemoteMasterLockState | undefined {
        try {
            const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')) as unknown;
            return isLockState(parsed) ? parsed : undefined;
        } catch {
            return undefined;
        }
    }

    /** Whether the lock is `owner`'s (same window and process). */
    isOwnedBy(owner: Pick<RemoteLockOwner, 'windowId' | 'pid'>): boolean {
        const state = this.read();
        return !!state && state.windowId === owner.windowId && state.pid === owner.pid;
    }

    /** Take the lock for `owner` (see the module comment). */
    take(owner: RemoteLockOwner, now: Date = new Date()): RemoteLockTake {
        this.ensureFolder();
        const state: RemoteMasterLockState = { ...owner, heartbeat: now.toISOString() };
        if (this.createExclusive(state)) { return { taken: true }; }
        const holder = this.read();
        if (holder && holder.windowId === owner.windowId && holder.pid === owner.pid) {
            this.write(state);
            return { taken: true };
        }
        if (holder && remoteLockLive(holder, now.getTime(), this.alive)) {
            return holder.quest === owner.quest
                ? { taken: false, holder, reason: 'otherWindow', message: `the master runs in another window (window ${holder.windowId}, process ${holder.pid})` }
                : { taken: false, holder, reason: 'otherQuest', message: `the quest ${holder.quest} holds the remote control (window ${holder.windowId}); there is no takeover by another quest` };
        }
        // Gone (or not a lock): taken over. Written, then read back: of two windows taking over at once, the last
        // rename wins and the other sees a lock that is not its own.
        this.write(state);
        const after = this.read();
        if (!after || after.windowId !== owner.windowId || after.pid !== owner.pid) {
            const winner = after ?? state;
            return { taken: false, holder: winner, reason: winner.quest === owner.quest ? 'otherWindow' : 'otherQuest', message: `the master runs in another window (window ${winner.windowId})` };
        }
        return holder ? { taken: true, takenOver: holder } : { taken: true };
    }

    /** The holder's heartbeat: false (nothing written) when the lock is not `owner`'s any more. */
    beat(owner: RemoteLockOwner, now: Date = new Date()): boolean {
        if (!this.isOwnedBy(owner)) { return false; }
        this.write({ ...owner, heartbeat: now.toISOString() });
        return true;
    }

    /** Remove the lock when it is `owner`'s; true when it was removed. */
    release(owner: Pick<RemoteLockOwner, 'windowId' | 'pid'>): boolean {
        if (!this.isOwnedBy(owner)) { return false; }
        try { fs.unlinkSync(this.file); return true; } catch { return false; }
    }

    private ensureFolder(): void {
        fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    }

    /** Create the lock only when there is none; false when one exists. */
    private createExclusive(state: RemoteMasterLockState): boolean {
        try {
            const fd = fs.openSync(this.file, 'wx', 0o600);
            try { fs.writeSync(fd, JSON.stringify(state, null, 2) + '\n'); } finally { fs.closeSync(fd); }
            return true;
        } catch (e) {
            if ((e as NodeJS.ErrnoException).code === 'EEXIST') { return false; }
            throw e;
        }
    }

    private write(state: RemoteMasterLockState): void {
        this.ensureFolder();
        const tmp = `${this.file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 });
        fs.renameSync(tmp, this.file);
    }
}
