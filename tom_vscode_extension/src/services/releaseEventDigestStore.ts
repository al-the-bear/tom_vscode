/**
 * The lane digests of release events (relevt1; the rules: utils/releaseEventDigest.ts), kept as files so a reload does
 * not lose them: `<folder>/release-events.<quest>@<run>.json` (live: the machine-local `_ai/local/`), written
 * atomically. {@link takeDigest} hands a lane's digest over once and removes it.
 */

import * as fs from 'fs';
import * as path from 'path';

import { writeFileAtomic } from '../utils/atomicWrite';
import { addToDigest, digestEmpty, emptyDigest, type ReleaseEventDigest } from '../utils/releaseEventDigest';

/** The digest file of lane `run` of `quest`. */
export function digestFile(folder: string, quest: string, run: string): string {
    return path.join(folder, `release-events.${`${quest}@${run}`.replace(/[^A-Za-z0-9@._-]/g, '_')}.json`);
}

/** The lane's digest; undefined when it holds nothing (or does not read). */
export function readDigest(folder: string, quest: string, run: string): ReleaseEventDigest | undefined {
    try {
        const d = JSON.parse(fs.readFileSync(digestFile(folder, quest, run), 'utf8')) as ReleaseEventDigest;
        return Array.isArray(d.entries) && d.older && typeof d.older === 'object' && !digestEmpty(d) ? d : undefined;
    } catch { return undefined; }
}

/** Add an event to the lane's digest. */
export function addToDigestFile(folder: string, quest: string, run: string, event: { kind: string; release?: string; text: string; at: string }): void {
    const next = addToDigest(readDigest(folder, quest, run) ?? emptyDigest(), event);
    fs.mkdirSync(folder, { recursive: true });
    writeFileAtomic(digestFile(folder, quest, run), `${JSON.stringify(next, null, 2)}\n`);
}

/** The lane's digest, handed over once: the file is removed. Undefined when it held nothing. */
export function takeDigest(folder: string, quest: string, run: string): ReleaseEventDigest | undefined {
    const d = readDigest(folder, quest, run);
    if (d) { fs.rmSync(digestFile(folder, quest, run), { force: true }); }
    return d;
}

/** Put a digest back (a send that failed before the transport took it), merged with what came meanwhile. */
export function restoreDigest(folder: string, quest: string, run: string, taken: ReleaseEventDigest): void {
    const meanwhile = readDigest(folder, quest, run);
    let merged: ReleaseEventDigest = { entries: [...taken.entries], older: { ...taken.older } };
    for (const [k, c] of Object.entries(meanwhile?.older ?? {})) { merged.older[k] = (merged.older[k] ?? 0) + c; }
    for (const e of meanwhile?.entries ?? []) {
        for (let i = 0; i < e.count; i++) { merged = addToDigest(merged, { kind: e.kind, ...(e.release ? { release: e.release } : {}), text: e.text, at: i === 0 ? e.first : e.last }); }
    }
    fs.mkdirSync(folder, { recursive: true });
    writeFileAtomic(digestFile(folder, quest, run), `${JSON.stringify(merged, null, 2)}\n`);
}
