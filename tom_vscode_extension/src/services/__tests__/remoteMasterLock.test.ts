/**
 * The remote control's master lock (src/services/remoteMasterLock.ts) in a scratch folder.
 *
 *   RML-1 take a free lock (folder 0700, file 0600), its content; take it again (the same window); release
 *   RML-2 a fresh lock of another window of the same quest refused, of another quest refused (no takeover)
 *   RML-3 a stale lock taken over: an old heartbeat, a gone process (the crash case of the same quest)
 *   RML-4 the heartbeat keeps it; a lock taken by another window is no longer beaten or released by the first
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { REMOTE_LOCK_STALE_MS, RemoteMasterLock, processAlive, remoteFolder, remoteLockLive } from '../remoteMasterLock.js';

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'remote-lock-')));
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));
let n = 0;
const folder = (): string => path.join(SANDBOX, `r${++n}`, '.tom', 'remote');
const T0 = new Date('2026-12-25T12:00:00.000Z');
const later = (ms: number): Date => new Date(T0.getTime() + ms);
const A = { windowId: 'wA', pid: 101, quest: 'al_the_bear' };
const B = { windowId: 'wB', pid: 202, quest: 'al_the_bear' };
const OTHER = { windowId: 'wC', pid: 303, quest: 'vscode_extension' };
/** Every pid alive except those listed. */
const aliveExcept = (...gone: number[]) => (pid: number): boolean => !gone.includes(pid);

describe('the master lock', () => {
    test('RML-1: take, again, release', () => {
        const f = folder();
        const lock = new RemoteMasterLock(f, aliveExcept());
        assert.deepEqual(lock.take(A, T0), { taken: true });
        assert.deepEqual(lock.read(), { ...A, heartbeat: T0.toISOString() });
        if (process.platform !== 'win32') {
            assert.equal(fs.statSync(f).mode & 0o777, 0o700);
            assert.equal(fs.statSync(lock.file).mode & 0o777, 0o600);
        }
        assert.deepEqual(lock.take(A, later(1000)), { taken: true }, 'its own lock');
        assert.equal(lock.read()?.heartbeat, later(1000).toISOString());
        assert.equal(lock.release(B), false, 'not B\'s');
        assert.equal(lock.release(A), true);
        assert.equal(lock.read(), undefined);
        assert.equal(remoteFolder('/home/u'), path.join('/home/u', '.tom', 'remote'));
    });

    test('RML-2: a live lock refused', () => {
        const lock = new RemoteMasterLock(folder(), aliveExcept());
        lock.take(A, T0);
        const same = lock.take(B, later(10_000));
        assert.equal(same.taken, false);
        assert.equal(!same.taken && same.reason, 'otherWindow');
        assert.match(!same.taken ? same.message : '', /the master runs in another window/);
        const other = lock.take(OTHER, later(10_000));
        assert.equal(!other.taken && other.reason, 'otherQuest');
        assert.match(!other.taken ? other.message : '', /no takeover by another quest/);
        assert.equal(lock.read()?.windowId, 'wA');
    });

    test('RML-3: a stale lock taken over', () => {
        const lock = new RemoteMasterLock(folder(), aliveExcept());
        lock.take(A, T0);
        const over = lock.take(B, later(REMOTE_LOCK_STALE_MS + 1));
        assert.equal(over.taken, true);
        assert.equal(over.taken && over.takenOver?.windowId, 'wA');
        assert.equal(lock.read()?.windowId, 'wB');
        const gone = new RemoteMasterLock(folder(), aliveExcept(101));
        gone.take(A, T0);
        assert.equal(gone.take(B, later(5000)).taken, true, 'its process is gone');
        // A damaged file is no lock.
        const damaged = new RemoteMasterLock(folder(), aliveExcept());
        fs.mkdirSync(damaged.folder, { recursive: true });
        fs.writeFileSync(damaged.file, '{not json');
        assert.equal(damaged.take(A, T0).taken, true);
        assert.equal(remoteLockLive({ ...A, heartbeat: T0.toISOString() }, later(REMOTE_LOCK_STALE_MS).getTime(), aliveExcept()), true);
        assert.equal(remoteLockLive({ ...A, heartbeat: 'never' }, T0.getTime(), aliveExcept()), false);
        assert.equal(processAlive(process.pid), true);
        assert.equal(processAlive(-1), false);
    });

    test('RML-4: the heartbeat', () => {
        const lock = new RemoteMasterLock(folder(), aliveExcept());
        lock.take(A, T0);
        assert.equal(lock.beat(A, later(30_000)), true);
        assert.equal(lock.read()?.heartbeat, later(30_000).toISOString());
        // B takes it over after A stopped beating; A notices.
        assert.equal(lock.take(B, later(30_000 + REMOTE_LOCK_STALE_MS + 1)).taken, true);
        assert.equal(lock.beat(A, later(200_000)), false);
        assert.equal(lock.release(A), false);
        assert.equal(lock.read()?.windowId, 'wB');
    });
});
