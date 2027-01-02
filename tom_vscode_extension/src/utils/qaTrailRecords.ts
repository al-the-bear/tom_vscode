/**
 * The Q&A trail of a quest, `_ai/quests/<quest>/question_and_answers/`, read and written through `tom_aiom_ts_api`'s
 * journals module: one YAML file per ask and per answer of tomAi_answerUser, kept as the archive of what was asked and
 * answered after the Q&A page has let the entry go.
 *
 * **One file per entry, one writer per file.** A file is named `<yyyymmdd_hhmmss>_<description>.qa.yaml` (local time;
 * the description from the title: letters, digits and `-`, at most {@link QA_TRAIL_DESCRIPTION_MAX} characters),
 * written by the host that asked or answered, and only that host rewrites it (an ask is completed in place once
 * answered). Another machine's file is never touched, so two machines never merge the same file.
 *
 * **An ask's file** is written when the ask opens (`status: open`) and completed when it resolves: `answered`, or
 * `closed` (timed out, cancelled, the panel closed) with what came back, who resolved it, when, and what the answer set
 * off (`answer.outcome`). An MD Browser ask keeps the document as it was shown (and, when it still exists, as it was
 * answered). **An answer's file** (tomAi_answerUser) holds the user's question quoted, the answer and the suggested
 * prompts and todos. **The limit** is the compact trail's, `trail.compact.maxEntries`: past it a host deletes its own
 * oldest files.
 *
 * The files' rules — the name, the exclusive create (`-2`, `-3`, … for a name taken), the schema line, the key order,
 * the atomic completion, the order records are read and pruned in — are the API's; this module addresses the trail by
 * the quest folder and answers records in their file form. The schema: `.tom/json-schema/ai/qa-trail.schema.json`.
 * vscode-free.
 */

import * as path from 'path';
import { parse as parseYaml } from 'yaml';

import * as api from 'tom_aiom_ts_api';

import { hostSlugOf } from './hostSlug';
import { pomContextForQuestFolder } from './pomContext';

/** The trail's folder in a quest folder. */
export const QA_TRAIL_FOLDER = api.QA_TRAIL_FOLDER;
/** A trail file's extension. */
export const QA_TRAIL_EXTENSION = api.QA_TRAIL_EXTENSION;
/** The `format` of a trail file. */
export const QA_TRAIL_FORMAT = 'tom-qa-trail';
export const QA_TRAIL_FORMAT_VERSION = 1;
/** The description part of a file name: at most this many characters. */
export const QA_TRAIL_DESCRIPTION_MAX = api.QA_TRAIL_DESCRIPTION_MAX;
/** An MD Browser ask's document is kept up to this many characters. */
export const QA_TRAIL_DOCUMENT_MAX = 200_000;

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

/** The context and quest of the quest folder [questFolder] (`<_ai>/quests/<quest>`), writing as [host]. */
const addressOf = (questFolder: string, host: string): { context: api.PomContext; quest: string } => pomContextForQuestFolder(questFolder, host);

/** The address of [questFolder] for a read; undefined for a folder outside `<_ai>/quests/` (it holds no trail). */
function readAddressOf(questFolder: string, host: string): { context: api.PomContext; quest: string } | undefined {
    try { return addressOf(questFolder, host); } catch { return undefined; }
}

/** The trail file [apiPath] (as the API names it, links resolved) under [questFolder] as the caller names it. */
const inTrailDir = (questFolder: string, apiPath: string): string => path.join(qaTrailDir(questFolder), path.basename(apiPath));

/** `yyyymmdd_hhmmss` of `date` in local time. */
export const qaTrailTimestamp = (date: Date): string => api.qaTrailTimestamp(date);

/** The description part of a name: letters, digits and `-` from `title`, at most {@link QA_TRAIL_DESCRIPTION_MAX}. */
export const qaTrailDescription = (title: string, fallback: string): string => api.qaTrailDescription(title, fallback);

/** The file name of an entry made at `time` with `title`; `n` > 1 for the n-th of the same name. */
export function qaTrailFileName(time: Date, title: string, kind: QaTrailKind, n = 1): string {
    return `${qaTrailTimestamp(time)}_${qaTrailDescription(title, kind)}${n > 1 ? `-${n}` : ''}${QA_TRAIL_EXTENSION}`;
}

/** The trail folder of a quest folder. */
export function qaTrailDir(questFolder: string): string {
    return path.join(questFolder, QA_TRAIL_FOLDER);
}

/** The `$schema` line of a file in `dir`: the Tom root's schema, relative to the real file; undefined without a root. */
export const qaTrailSchemaLine = (dir: string): string | undefined => api.qaTrailSchemaLine(dir);

/** The text of a record's file: with `dir`, the schema line first. */
export function renderQaTrailRecord(record: QaTrailRecord, dir?: string): string {
    return api.renderQaTrail(record as unknown as Record<string, unknown>, dir ? api.qaTrailSchemaLine(dir) : undefined);
}

/** A record from a file's text; undefined when it is no trail record (another format, no id or host, no YAML). */
export function parseQaTrailRecord(text: string): QaTrailRecord | undefined {
    try {
        const v = parseYaml(text) as Partial<QaTrailRecord> | null;
        if (!v || typeof v !== 'object' || v.format !== QA_TRAIL_FORMAT || typeof v.id !== 'string' || typeof v.host !== 'string') { return undefined; }
        return v as QaTrailRecord;
    } catch {
        return undefined;
    }
}

/**
 * Write a new record into the trail of `questFolder`, as a file of its own (never over an existing one: a name taken
 * gets `-2`, `-3`, …), as the draft's host. Then that host's oldest files past `maxFiles` are deleted. Answers the
 * file's path.
 */
export function writeQaTrailRecord(questFolder: string, draft: QaTrailDraft, opts: { maxFiles?: number; now?: Date } = {}): string {
    const { context, quest } = addressOf(questFolder, draft.host);
    const written = api.writeQaTrailRecord(context, quest, { ...draft } as api.QaTrailDraft, {
        ...(opts.maxFiles !== undefined ? { maxFiles: opts.maxFiles } : {}),
        ...(opts.now ? { now: opts.now } : {}),
    });
    if (!written.ok) { throw new Error(`The Q&A trail record ${draft.id} was not written: ${written.error ?? written.code}`); }
    return inTrailDir(questFolder, written.path);
}

/** The file of entry `id` written by `host` in the trail of `questFolder`, if there is one. */
export function findQaTrailFile(questFolder: string, id: string, host: string): string | undefined {
    const at = readAddressOf(questFolder, host);
    const file = at ? api.findQaTrailFile(at.context, at.quest, id) : undefined;
    return file === undefined ? undefined : inTrailDir(questFolder, file);
}

/**
 * Complete the record of entry `id` written by `host`: `patch` merged over it and written back to the same file
 * atomically. Answers false when this host has no such file — another host's file is never rewritten.
 */
export function updateQaTrailRecord(questFolder: string, id: string, host: string, patch: Partial<QaTrailRecord>): boolean {
    const { context, quest } = addressOf(questFolder, host);
    return api.updateQaTrailRecord(context, quest, id, patch as Record<string, unknown>).ok;
}

/** Delete `host`'s oldest files past `maxFiles` (in the order they were written). Answers how many went. */
export function pruneQaTrail(questFolder: string, host: string, maxFiles: number): number {
    const { context, quest } = addressOf(questFolder, host);
    return api.pruneQaTrail(context, quest, maxFiles);
}

/** Every record of the trail of `questFolder` (every host's), oldest first; a file that is no record is skipped. */
export function readQaTrail(questFolder: string): QaTrailEntry[] {
    const at = readAddressOf(questFolder, hostSlugOf());
    const out: QaTrailEntry[] = [];
    for (const read of at ? api.readQaTrail(at.context, at.quest) : []) {
        if (read.record) { out.push({ ...(read.record.toJson() as unknown as QaTrailRecord), file: path.basename(read.path) }); }
    }
    return out;
}

/** The order of two trail file names: the order the records were written (`<desc>`, `<desc>-2`, …, `<desc>-10`). */
export const compareQaTrailFileNames = (a: string, b: string): number => api.compareQaTrailFileNames(a, b);

/** An MD Browser ask's document text, cut at {@link QA_TRAIL_DOCUMENT_MAX}. */
export function trailDocumentText(text: string): { text: string; truncated?: true } {
    return text.length > QA_TRAIL_DOCUMENT_MAX ? { text: text.slice(0, QA_TRAIL_DOCUMENT_MAX), truncated: true } : { text };
}
