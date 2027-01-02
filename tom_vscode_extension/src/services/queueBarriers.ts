/**
 * The barriers of the prompt queue's control items (vscimpb188): a `barrier`
 * item is a named rendezvous — every lane holding a barrier item of that name,
 * in any open window of this machine, waits until all of them have reached
 * it (the rule: utils/queueControlItems.ts `barrierVerdict`).
 *
 * Machine-wide state, beside the window requests (services/windowRequests.ts):
 * `barriers/<name>/<windowId>~<itemId>.json`, one file per lane holding a
 * barrier item — written by the window holding it, read by every window
 * waiting at that name:
 *
 *   - not reached while earlier items of its run are still to go;
 *   - reached (with when) once it is its lane's next work;
 *   - released (with when) once it went on — kept a while so a slower lane
 *     of the same rendezvous still counts it, then removed.
 *
 * A file of a window that closed is left out by the readers (they know the
 * open windows) and removed once it is old.
 *
 * The holding window keeps its files true (barrierheal1): a lane waiting at
 * a barrier writes its file again on every poll when it is gone or no longer
 * says reached, so a deleted file heals within one poll; a file goes only when
 * its item leaves the barrier (removed, failed), never on an interrupt or a
 * hold it resumes from. Every removal is logged with its reason.
 *
 * vscode-free (fs).
 */

import * as fs from 'fs';
import * as path from 'path';

import type { BarrierParticipant } from '../utils/queueControlItems';

/** How long a released lane's file is kept (a slower lane of the same rendezvous still counts it). */
export const BARRIER_RELEASED_KEEP_MS = 10 * 60_000;

/** How old a file of a window that is not open any more must be before it is removed. */
export const BARRIER_STALE_MS = 2 * 60_000;

let rootDir: string | undefined;

/** Why a participant file was removed: the queue's sync, the item failed or was removed, a gone window, an old release. */
export type BarrierRemovalReason = 'sync' | 'error' | 'removed' | 'stale' | 'released-old';

let removalLog: ((message: string) => void) | undefined;

/** Where the removals are logged (the queue's `Tom Prompt Queue` channel); set by the queue. */
export function setBarrierRemovalLog(log: ((message: string) => void) | undefined): void {
    removalLog = log;
}

function logRemoval(name: string, file: string, reason: BarrierRemovalReason): void {
    removalLog?.(`Barrier ${name}: file ${path.basename(file)} removed (${reason})`);
}

/** The folder (the window requests' folder of the global storage); set at activation. */
export function configureQueueBarriers(dir: string | undefined): void {
    rootDir = dir;
}

function barrierDir(name: string): string | undefined {
    return rootDir ? path.join(rootDir, 'barriers', name) : undefined;
}

function participantFile(name: string, windowId: string, itemId: string): string | undefined {
    const dir = barrierDir(name);
    return dir ? path.join(dir, `${windowId}~${itemId}.json`) : undefined;
}

/** Write (or replace) the file of a lane holding barrier `name`. */
export function writeBarrierParticipant(name: string, p: BarrierParticipant): void {
    const file = participantFile(name, p.windowId, p.itemId);
    if (!file) { return; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(p, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, file);
}

/** The file of item `itemId` of window `windowId` at barrier `name`, if there is one. */
export function readBarrierParticipant(name: string, windowId: string, itemId: string): BarrierParticipant | undefined {
    const file = participantFile(name, windowId, itemId);
    if (!file) { return undefined; }
    try { return JSON.parse(fs.readFileSync(file, 'utf8')) as BarrierParticipant; } catch { return undefined; }
}

/** Remove the file of item `itemId` of window `windowId` at barrier `name`, logged with `reason`. */
export function removeBarrierParticipant(name: string, windowId: string, itemId: string, reason: BarrierRemovalReason): void {
    const file = participantFile(name, windowId, itemId);
    if (!file) { return; }
    try { fs.unlinkSync(file); } catch { return; /* not there */ }
    logRemoval(name, file, reason);
}

/**
 * Every lane's file at barrier `name`. Removed on the way: released lanes
 * older than {@link BARRIER_RELEASED_KEEP_MS}, and files of windows not in
 * `open` older than {@link BARRIER_STALE_MS} (by the file's time).
 */
export function readBarrierParticipants(name: string, open?: ReadonlySet<string>, now = Date.now()): BarrierParticipant[] {
    const dir = barrierDir(name);
    if (!dir) { return []; }
    let names: string[] = [];
    try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.json')); } catch { return []; }
    const out: BarrierParticipant[] = [];
    for (const n of names) {
        const file = path.join(dir, n);
        let p: BarrierParticipant | undefined;
        let mtime = now;
        try {
            p = JSON.parse(fs.readFileSync(file, 'utf8')) as BarrierParticipant;
            mtime = fs.statSync(file).mtimeMs;
        } catch { p = undefined; }
        if (!p || typeof p.windowId !== 'string' || typeof p.itemId !== 'string') { continue; }
        const releasedOld = p.releasedAt && now - Date.parse(p.releasedAt) > BARRIER_RELEASED_KEEP_MS;
        const gone = open && !open.has(p.windowId) && now - mtime > BARRIER_STALE_MS;
        if (releasedOld || gone) {
            try {
                fs.unlinkSync(file);
                logRemoval(name, file, releasedOld ? 'released-old' : 'stale');
            } catch { /* another reader removed it */ }
            continue;
        }
        out.push(p);
    }
    return out;
}

/** The barrier names window `windowId` holds files at (to drop those of items it no longer holds). */
export function barrierFilesOf(windowId: string): Array<{ name: string; itemId: string }> {
    if (!rootDir) { return []; }
    const base = path.join(rootDir, 'barriers');
    const out: Array<{ name: string; itemId: string }> = [];
    let names: string[] = [];
    try { names = fs.readdirSync(base); } catch { return []; }
    for (const name of names) {
        let files: string[] = [];
        try { files = fs.readdirSync(path.join(base, name)); } catch { continue; }
        for (const f of files) {
            const m = /^(.+)~(.+)\.json$/.exec(f);
            if (m && m[1] === windowId) { out.push({ name, itemId: m[2] }); }
        }
    }
    return out;
}
