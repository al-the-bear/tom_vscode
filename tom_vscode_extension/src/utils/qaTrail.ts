/**
 * The Q&A trail of a quest: `_ai/quests/<quest>/question_and_answers/`, one
 * YAML file per ask and per answer of tomAi_answerUser, kept as the archive of
 * what was asked and answered after the Q&A page has let the entry go.
 *
 * **One file per entry, one writer per file.** A file is named
 * `<yyyymmdd_hhmmss>_<description>.qa.yaml` (local time; the description from
 * the title: letters, digits and `-`, at most {@link QA_TRAIL_DESCRIPTION_MAX}
 * characters), written by the host that asked or answered, and only that host
 * rewrites it (an ask is completed in place once answered). Another machine's
 * file is never touched, so two machines never merge the same file.
 *
 * **An ask's file** is written when the ask opens (`status: open`) and
 * completed when it resolves: `answered`, or `closed` (timed out, cancelled,
 * the panel closed) with what came back, who resolved it, when, and what the
 * answer set off (`answer.outcome`, e.g. the prompt a Finish review round
 * queued). An MD Browser ask keeps the document as it was shown (and, when it
 * still exists, as it was answered), since the document itself may be deleted.
 *
 * **An answer's file** (tomAi_answerUser) holds the user's question quoted,
 * the answer and the suggested prompts and todos.
 *
 * **The limit** is the compact trail's, `trail.compact.maxEntries`: past it a
 * host deletes its own oldest files (another host's files count for that
 * host).
 *
 * The schema: `.tom/json-schema/ai/qa-trail.schema.json`
 * (src/config/qa-trail.schema.json). {@link readQaTrail} is the reader the
 * Q&A page lists from.
 *
 * vscode-free.
 */

import * as fs from 'fs';
import * as path from 'path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { writeFileAtomic } from './atomicWrite';

/** The trail's folder in a quest folder. */
export const QA_TRAIL_FOLDER = 'question_and_answers';
/** A trail file's extension. */
export const QA_TRAIL_EXTENSION = '.qa.yaml';
/** The `format` of a trail file. */
export const QA_TRAIL_FORMAT = 'tom-qa-trail';
export const QA_TRAIL_FORMAT_VERSION = 1;
/** The description part of a file name: at most this many characters. */
export const QA_TRAIL_DESCRIPTION_MAX = 60;
/** An MD Browser ask's document is kept up to this many characters. */
export const QA_TRAIL_DOCUMENT_MAX = 200_000;
/** The schema, relative to the top `.tom`. */
export const QA_TRAIL_SCHEMA = 'json-schema/ai/qa-trail.schema.json';

export type QaTrailKind = 'question' | 'answer';
export type QaTrailStatus = 'open' | 'answered' | 'closed' | 'given';

/** How an ask was resolved. */
export interface QaTrailResolution {
    /** What came back, verbatim (a timeout's fallback included). */
    text: string;
    /** Who or what resolved it: `vscode`, `telegram`, `timeout`, `cancel`, `queue item`, … */
    by: string;
    /** ISO time. */
    at: string;
    /** What the answer set off: the prompt it queued, the process move. */
    outcome?: string;
}

/** One trail file's record. */
export interface QaTrailRecord {
    format: typeof QA_TRAIL_FORMAT;
    formatVersion: number;
    /** The entry's id: the Q&A journal's block id (`q-<request id>`, `g-…`). */
    id: string;
    kind: QaTrailKind;
    /** `open` / `answered` / `closed` for a question, `given` for an answer. */
    status: QaTrailStatus;
    quest: string;
    /** The host that wrote it, the only one that rewrites it. */
    host: string;
    run: string;
    session?: string;
    /** The todo the asking (answering) queue item ran, when it ran one. */
    todo?: string;
    queueItem?: string;
    /** The tool that asked or answered. */
    tool: string;
    /** ISO time it was asked (given). */
    time: string;
    title: string;
    /** A question's texts, in order (with their question blocks). */
    questions?: string[];
    /** A question's choices (button / item labels). */
    choices?: string[];
    /** An MD Browser ask's document: its path and text as shown, and as answered when it still existed. */
    document?: { path: string; text: string; answeredText?: string; truncated?: boolean };
    /** A question's resolution. */
    answer?: QaTrailResolution;
    /** An answer's: the user's question, quoted. */
    userQuestion?: string;
    /** An answer's text (Markdown). */
    text?: string;
    /** An answer's suggested prompts. */
    suggestedPrompts?: Array<{ label: string; text: string }>;
    /** An answer's suggested todos: `<quest>/<id> — <title>`. */
    suggestedTodos?: string[];
}

/** The fields a new record is written from (format and status are filled in). */
export type QaTrailDraft = Omit<QaTrailRecord, 'format' | 'formatVersion' | 'status'> & { status?: QaTrailStatus };

/** A record read from disk, with its file. */
export interface QaTrailEntry extends QaTrailRecord {
    /** The file name in the trail folder. */
    file: string;
}

const pad = (n: number, w = 2): string => String(n).padStart(w, '0');

/** `yyyymmdd_hhmmss` of `date` in local time. */
export function qaTrailTimestamp(date: Date): string {
    return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

/** The description part of a name: letters, digits and `-` from `title`, at most {@link QA_TRAIL_DESCRIPTION_MAX}. */
export function qaTrailDescription(title: string, fallback: string): string {
    const slug = title
        .replace(/ß/g, 'ss')
        .normalize('NFKD').replace(/[̀-ͯ]/g, '')
        .replace(/[^A-Za-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, QA_TRAIL_DESCRIPTION_MAX)
        .replace(/-+$/, '');
    return slug || fallback;
}

/** The file name of an entry made at `time` with `title`; `n` > 1 for the n-th of the same name. */
export function qaTrailFileName(time: Date, title: string, kind: QaTrailKind, n = 1): string {
    return `${qaTrailTimestamp(time)}_${qaTrailDescription(title, kind)}${n > 1 ? `-${n}` : ''}${QA_TRAIL_EXTENSION}`;
}

/** The trail folder of a quest folder. */
export function qaTrailDir(questFolder: string): string {
    return path.join(questFolder, QA_TRAIL_FOLDER);
}

/**
 * The `$schema` line of a file in `dir`: the schema of the Tom root (the nearest folder above the file holding
 * `.tom/tom_root.yaml` — not a `.tom` above the root, such as `~/.tom`), relative to the **real** file. A trail is
 * written through a workspace folder's `_ai` symlink as well as through the real clone; the path from the real clone
 * is the one buildkit and an editor opening the clone resolve (qaschema1). Undefined without a root.
 */
export function qaTrailSchemaLine(dir: string): string | undefined {
    let real: string;
    try { real = fs.realpathSync(dir); } catch { real = path.resolve(dir); }
    let cur = real;
    for (;;) {
        if (fs.existsSync(path.join(cur, '.tom', 'tom_root.yaml'))) {
            const rel = path.relative(real, path.join(cur, '.tom', QA_TRAIL_SCHEMA)).split(path.sep).join('/');
            return `# yaml-language-server: $schema=${rel}`;
        }
        const parent = path.dirname(cur);
        if (parent === cur) { return undefined; }
        cur = parent;
    }
}

/** The text of a record's file. */
export function renderQaTrailRecord(record: QaTrailRecord, dir?: string): string {
    const head = dir ? qaTrailSchemaLine(dir) : undefined;
    const body = stringifyYaml(record, { lineWidth: 0, blockQuote: 'literal' });
    return `${head ? `${head}\n` : ''}${body}`;
}

/** A record from a file's text; undefined when it is no trail record. */
export function parseQaTrailRecord(text: string): QaTrailRecord | undefined {
    try {
        const v = parseYaml(text) as Partial<QaTrailRecord> | null;
        if (!v || typeof v !== 'object' || v.format !== QA_TRAIL_FORMAT || typeof v.id !== 'string' || typeof v.host !== 'string') { return undefined; }
        return v as QaTrailRecord;
    } catch {
        return undefined;
    }
}

/** Ids of the files this process wrote, so completing an ask finds its file without a scan. */
const written = new Map<string, string>();

const key = (dir: string, id: string): string => `${path.resolve(dir)}\0${id}`;

/**
 * Write a new record into the trail of `questFolder`, as a file of its own
 * (never over an existing one: a name taken gets `-2`, `-3`, …). Then the
 * host's oldest files past `maxFiles` are deleted. Answers the file's path.
 */
export function writeQaTrailRecord(questFolder: string, draft: QaTrailDraft, opts: { maxFiles?: number; now?: Date } = {}): string {
    const dir = qaTrailDir(questFolder);
    fs.mkdirSync(dir, { recursive: true });
    const record: QaTrailRecord = {
        format: QA_TRAIL_FORMAT,
        formatVersion: QA_TRAIL_FORMAT_VERSION,
        ...draft,
        status: draft.status ?? (draft.kind === 'answer' ? 'given' : 'open'),
    } as QaTrailRecord;
    const time = new Date(Number.isFinite(Date.parse(draft.time)) ? draft.time : (opts.now ?? new Date()).toISOString());
    const text = renderQaTrailRecord(orderedRecord(record), dir);
    for (let n = 1; ; n++) {
        const file = path.join(dir, qaTrailFileName(time, draft.title, draft.kind, n));
        try {
            fs.writeFileSync(file, text, { flag: 'wx' });
            written.set(key(dir, draft.id), file);
            if (opts.maxFiles !== undefined) { pruneQaTrail(questFolder, draft.host, opts.maxFiles); }
            return file;
        } catch (e) {
            if ((e as NodeJS.ErrnoException).code !== 'EEXIST') { throw e; }
        }
    }
}

/** The file of entry `id` written by `host` in the trail of `questFolder`, if there is one. */
export function findQaTrailFile(questFolder: string, id: string, host: string): string | undefined {
    const dir = qaTrailDir(questFolder);
    const known = written.get(key(dir, id));
    if (known && fs.existsSync(known)) { return known; }
    if (!fs.existsSync(dir)) { return undefined; }
    // Newest first: the ask being completed is usually among the last files.
    for (const name of listTrailFiles(dir).reverse()) {
        const rec = readRecord(path.join(dir, name));
        if (rec && rec.id === id && rec.host === host) { return path.join(dir, name); }
    }
    return undefined;
}

/**
 * Complete the record of entry `id` written by `host`: `patch` merged over it
 * and written back to the same file. Answers false when this host has no such
 * file — another host's file is never rewritten.
 */
export function updateQaTrailRecord(questFolder: string, id: string, host: string, patch: Partial<QaTrailRecord>): boolean {
    const file = findQaTrailFile(questFolder, id, host);
    if (!file) { return false; }
    const rec = readRecord(file);
    if (!rec || rec.host !== host) { return false; }
    const next = orderedRecord({ ...rec, ...patch, id: rec.id, host: rec.host, format: QA_TRAIL_FORMAT, formatVersion: rec.formatVersion });
    writeFileAtomic(file, renderQaTrailRecord(next, path.dirname(file)));
    return true;
}

/** Delete `host`'s oldest files past `maxFiles` (by name: the name starts with its time). Answers how many went. */
export function pruneQaTrail(questFolder: string, host: string, maxFiles: number): number {
    const dir = qaTrailDir(questFolder);
    if (!fs.existsSync(dir) || !(maxFiles >= 1)) { return 0; }
    const own = listTrailFiles(dir).filter((name) => readRecord(path.join(dir, name))?.host === host);
    const excess = own.length - Math.floor(maxFiles);
    let removed = 0;
    for (const name of own.slice(0, Math.max(0, excess))) {
        try { fs.unlinkSync(path.join(dir, name)); removed++; } catch { /* gone meanwhile */ }
    }
    return removed;
}

/** Every record of the trail of `questFolder` (every host's), oldest first. */
export function readQaTrail(questFolder: string): QaTrailEntry[] {
    const dir = qaTrailDir(questFolder);
    if (!fs.existsSync(dir)) { return []; }
    const out: QaTrailEntry[] = [];
    for (const name of listTrailFiles(dir)) {
        const rec = readRecord(path.join(dir, name));
        if (rec) { out.push({ ...rec, file: name }); }
    }
    return out.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : compareQaTrailFileNames(a.file, b.file)));
}

/**
 * The order of two trail file names: the order the records were written. A name taken in the same second gets
 * `-2`, `-3`, … ({@link writeQaTrailRecord}), so `<desc>` comes before `<desc>-2` and `<desc>-9` before `<desc>-10`;
 * other names compare by code points (the name starts with its time stamp).
 */
export function compareQaTrailFileNames(a: string, b: string): number {
    const stem = (n: string): string => (n.endsWith(QA_TRAIL_EXTENSION) ? n.slice(0, -QA_TRAIL_EXTENSION.length) : n);
    const sa = stem(a);
    const sb = stem(b);
    if (sa === sb) { return 0; }
    // Why: the stems, not the names — `-` sorts before the extension's `.`, which put `<desc>-2` first.
    const counter = (s: string): { base: string; n: number } | undefined => {
        const m = /^(.*)-(\d+)$/.exec(s);
        return m ? { base: m[1], n: Number(m[2]) } : undefined;
    };
    const ca = counter(sa);
    const cb = counter(sb);
    if (cb && cb.base === sa && cb.n >= 2) { return -1; }
    if (ca && ca.base === sb && ca.n >= 2) { return 1; }
    if (ca && cb && ca.base === cb.base && ca.n !== cb.n) { return ca.n - cb.n; }
    return sa < sb ? -1 : 1;
}

/** An MD Browser ask's document text, cut at {@link QA_TRAIL_DOCUMENT_MAX}. */
export function trailDocumentText(text: string): { text: string; truncated?: true } {
    return text.length > QA_TRAIL_DOCUMENT_MAX ? { text: text.slice(0, QA_TRAIL_DOCUMENT_MAX), truncated: true } : { text };
}

function listTrailFiles(dir: string): string[] {
    try {
        return fs.readdirSync(dir).filter((n) => n.endsWith(QA_TRAIL_EXTENSION)).sort(compareQaTrailFileNames);
    } catch {
        return [];
    }
}

function readRecord(file: string): QaTrailRecord | undefined {
    try { return parseQaTrailRecord(fs.readFileSync(file, 'utf8')); } catch { return undefined; }
}

const ORDER: Array<keyof QaTrailRecord> = [
    'format', 'formatVersion', 'id', 'kind', 'status', 'quest', 'host', 'run', 'session', 'todo', 'queueItem', 'tool', 'time', 'title',
    'questions', 'choices', 'document', 'answer', 'userQuestion', 'text', 'suggestedPrompts', 'suggestedTodos',
];

/** The record with its keys in a fixed order and no undefined values. */
function orderedRecord(record: QaTrailRecord): QaTrailRecord {
    const out: Record<string, unknown> = {};
    for (const k of ORDER) {
        const v = record[k];
        if (v !== undefined && !(Array.isArray(v) && v.length === 0)) { out[k] = v; }
    }
    return out as unknown as QaTrailRecord;
}
