/**
 * The workspace silence (vscimpb187): a `silence` control item — or the
 * command **@T: Silence the Workspace** (silencecmd1) — silences every open
 * window of this machine for a reconcile (or a binary build), an `unsilence`
 * item — or **Lift silence** in a window's Prompt Queue or RUNS, or the command
 * **@T: Lift the Workspace Silence** — lifts it.
 *
 * Machine-wide state, beside the window requests (services/windowRequests.ts):
 *
 *   - `silence.json` — the silence while it is on: who set it (quest, run,
 *     window, item) and since when. A window opened while it is on silences
 *     itself at start; the file is removed when the silence is lifted. A
 *     silence the user set with the command has `by: command`, the item id
 *     {@link COMMAND_SILENCE_ID} and, as `run`, the run left working — empty
 *     when none is ({@link sparedRunOf}).
 *   - `silence-restore/<quest>.json` — what the silence switched off in the
 *     queue of quest `<quest>` (the runs whose auto-send it turned off, the
 *     items it staged): exactly what lifting it puts back, so a run the user
 *     had paused stays paused. Kept on disk so a reload in between loses
 *     nothing.
 *
 * vscode-free (fs).
 */

import * as fs from 'fs';
import * as path from 'path';

/** The item id of a silence the user set with the command (no queue item matches it). */
export const COMMAND_SILENCE_ID = 'command';

/** Who silenced the workspace, and since when. */
export interface WorkspaceSilence {
    quest: string;
    /** The run left working (the silence item's run); '' for a command silence that left none. */
    run: string;
    windowId: string;
    /** The silence item; {@link COMMAND_SILENCE_ID} for the command's. */
    itemId: string;
    /** `command`: the user set it with @T: Silence the Workspace. */
    by?: 'command';
    /** ISO time. */
    since: string;
    /** The running turns were cancelled, not held. */
    hard?: boolean;
}

/** What a silence switched off in one quest's queue. */
export interface SilenceRestore {
    /** The runs whose auto-send it switched off (those on before). */
    runs: string[];
    /** The items it staged (queued automatically while silenced). */
    staged: string[];
}

let rootDir: string | undefined;

/** The folder (the window requests' folder of the global storage); set at activation. */
export function configureWorkspaceSilence(dir: string | undefined): void {
    rootDir = dir;
}

function silenceFile(): string | undefined {
    return rootDir ? path.join(rootDir, 'silence.json') : undefined;
}

function restoreFile(quest: string): string | undefined {
    return rootDir ? path.join(rootDir, 'silence-restore', `${quest || 'default'}.json`) : undefined;
}

function writeAtomic(file: string, text: string): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now().toString(36)}.tmp`;
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, file);
}

function parseSilence(raw: unknown): WorkspaceSilence | undefined {
    if (typeof raw !== 'object' || raw === null) { return undefined; }
    const r = raw as Record<string, unknown>;
    const str = (k: string): string => (typeof r[k] === 'string' ? r[k] as string : '');
    if (!str('since') || !str('itemId')) { return undefined; }
    const command = r.by === 'command';
    return {
        quest: str('quest'), run: str('run') || (command ? '' : 'default'), windowId: str('windowId'), itemId: str('itemId'), since: str('since'),
        ...(command ? { by: 'command' as const } : {}), ...(r.hard === true ? { hard: true } : {}),
    };
}

/** Whether the user set the silence with the command (not a silence item). */
export function isCommandSilence(silence: WorkspaceSilence): boolean {
    return silence.by === 'command';
}

/** The run the silence leaves working in its own window, if any ('' of a command silence: none). */
export function sparedRunOf(silence: WorkspaceSilence): string | undefined {
    return silence.run ? silence.run : undefined;
}

/** The silence that is on, if any. */
export function readWorkspaceSilence(): WorkspaceSilence | undefined {
    const file = silenceFile();
    if (!file) { return undefined; }
    try { return parseSilence(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { return undefined; }
}

/** Record the silence (`undefined`: lifted, the file removed). Answers whether it was written. */
export function writeWorkspaceSilence(silence: WorkspaceSilence | undefined): boolean {
    const file = silenceFile();
    if (!file) { return false; }
    try {
        if (silence) { writeAtomic(file, `${JSON.stringify(silence, null, 2)}\n`); } else { fs.rmSync(file, { force: true }); }
        return true;
    } catch { return false; }
}

/** What the silence switched off in `quest`'s queue (empty when nothing). */
export function readSilenceRestore(quest: string): SilenceRestore {
    const file = restoreFile(quest);
    try {
        const raw = file ? JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<SilenceRestore> : {};
        const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
        return { runs: strings(raw.runs), staged: strings(raw.staged) };
    } catch { return { runs: [], staged: [] }; }
}

/** Record what the silence switched off in `quest`'s queue (empty: the record removed). */
export function writeSilenceRestore(quest: string, restore: SilenceRestore): void {
    const file = restoreFile(quest);
    if (!file) { return; }
    try {
        if (!restore.runs.length && !restore.staged.length) { fs.rmSync(file, { force: true }); return; }
        writeAtomic(file, `${JSON.stringify({ runs: [...new Set(restore.runs)], staged: [...new Set(restore.staged)] }, null, 2)}\n`);
    } catch { /* best effort: lifting then puts back what is in memory */ }
}

/**
 * The banner every window shows while silenced: `Silenced by <quest>/<run> since <time>`; the command's
 * `Silenced by you (command) since <time>`, with `, <quest>/<run> left working` when it left one.
 */
export function silenceBanner(silence: WorkspaceSilence, now: Date = new Date()): string {
    const at = new Date(silence.since);
    const time = Number.isNaN(at.getTime()) ? silence.since
        : at.toDateString() === now.toDateString() ? at.toTimeString().slice(0, 5) : `${at.toISOString().slice(0, 10)} ${at.toTimeString().slice(0, 5)}`;
    if (isCommandSilence(silence)) {
        return `Silenced by you (command) since ${time}${silence.run ? `, ${silence.quest || '?'}/${silence.run} left working` : ''}`;
    }
    return `Silenced by ${silence.quest || '?'}/${silence.run} since ${time}`;
}
