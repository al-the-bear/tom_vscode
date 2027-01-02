/**
 * The **Q&A journal** of a quest: `qa.<host>.<quest>.md` at the quest folder's
 * top level, one file per host, tracked in `_ai` and written only by its host.
 * One block per event, appended in time order:
 *
 *   - `question` — a question put to the user (tomAi_askUser,
 *     tomAi_askUserPicker, tomAi_askInMdBrowser, the intercepted
 *     `AskUserQuestion`, a message written into a running or waiting turn):
 *     the asking session / run / queue item, the title, the questions and the
 *     choices offered. Written when it is asked.
 *   - `answer` — the user's answer to a question, naming the question's id in
 *     `questionId`: the text (the button, the pick, the words; a timeout, a
 *     dismissal, a closed panel as the tools report them) and what produced it.
 *     Written when it comes. A question is never rewritten: a question without
 *     an answer block is one still open (or one whose window went away).
 *   - `answerGiven` — an answer an agent gave with tomAi_answerUser: the title,
 *     the user's question when quoted, the Markdown answer, the suggested
 *     prompts and todos by label.
 *   - `decision` — a process decision (a decision step's jump, a reset, an
 *     aborted level, a move back, a follow-up process): what was decided and
 *     the details.
 *
 * The format. A block starts with a metadata line `<!-- qa {json} -->` (id,
 * kind, ISO time, host and the short fields); a readable heading and summary
 * line follow, then the free texts, each a `#### <label>` line followed by the
 * text quoted with `> `. Every line of a free text is quoted, so no line of a
 * question or an answer — a Markdown heading, a fenced code block, a line that
 * looks like a metadata line — can be read as the start of a block or a
 * section. The reader takes the metadata from the JSON and the texts from the
 * quoted sections; the heading and the summary line are for people.
 *
 * Every host's file of a quest read together, sorted by time, is the quest's
 * journal ({@link combineQaBlocks}).
 *
 * The format, the read that keeps the readable blocks (a block whose metadata
 * does not read is left out, the others are read) and the appends are
 * `tom_aiom_ts_api`'s journals module; this module answers the blocks in the
 * form the extension works with, addressed by the quest folder, and keeps what
 * is the extension's own: the combined view, the block ids, the process
 * decision's block. vscode-free: the paths come in as arguments.
 */

import * as path from 'path';

import * as api from 'tom_aiom_ts_api';

import { hostSlugOf } from './hostSlug';
import { pomContextForQuestFolder } from './pomContext';

export type QaBlockKind = 'question' | 'answer' | 'answerGiven' | 'decision';

/** One block of a Q&A journal, as written and as read back. */
export interface QaBlock {
    id: string;
    kind: QaBlockKind;
    /** ISO time of the event. */
    time: string;
    /** The host that wrote it (the file's host). */
    host: string;
    session?: string;
    run?: string;
    queueItemId?: string;
    /** `question`: the asking tool (an `answer` repeats it). */
    tool?: string;
    /** `question`, `answerGiven`, `decision`: the title (an `answer` repeats the question's). */
    title?: string;
    /** `question`: the questions, in order. */
    questions?: string[];
    /** `question`: the choices offered (button / item labels). */
    choices?: string[];
    /** `answer`: the question it answers. */
    questionId?: string;
    /** `answer`, `answerGiven`: the text. */
    answer?: string;
    /** `answer`: what produced it (`vscode`, `telegram`, `timeout`, `cancel`, …). */
    source?: string;
    /** `answerGiven`: the user's question, quoted. */
    userQuestion?: string;
    /** `answerGiven`: the answer's id in this machine's answer store. */
    answerId?: string;
    /** `answerGiven`: the suggested prompts, by label. */
    suggestedPrompts?: string[];
    /** `answerGiven`: the suggested todos, as `<id> — <title>`. */
    suggestedTodos?: string[];
    /** `decision`: the details (Markdown). */
    details?: string;
}

/** A question's answer, as the combined view attaches it. */
export interface QaReply {
    id: string;
    time: string;
    host: string;
    text: string;
    source?: string;
}

/** One entry of a quest's combined journal: a question (with its reply when there is one), an answer given or a decision. */
export interface QaItem extends QaBlock {
    kind: 'question' | 'answerGiven' | 'decision';
    reply?: QaReply;
    /** The quest whose journal it is in (set by the reader of several quests). */
    quest?: string;
}

/** The journal's file name for `host`. */
export function qaJournalFileName(quest: string, host: string): string {
    return `qa.${host}.${quest}.md`;
}

/** The host of a journal file name of `quest`, or undefined when the name is no journal of it. */
export function hostOfQaJournal(fileName: string, quest: string): string | undefined {
    const prefix = 'qa.';
    const suffix = `.${quest}.md`;
    if (!fileName.startsWith(prefix) || !fileName.endsWith(suffix)) { return undefined; }
    const host = fileName.slice(prefix.length, fileName.length - suffix.length);
    return host && !host.includes('.') ? host : undefined;
}

/** Preamble written once, when a host's journal file is created. */
export function qaJournalHeader(quest: string, host: string): string {
    return api.qaJournalHeader(quest, host);
}

let counter = 0;

/** A new block id: sortable by time, unique per process and call. */
export function newQaId(prefix: string, now: Date = new Date()): string {
    return `${prefix}${now.getTime().toString(36)}-${process.pid.toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

/** One line of text for a title. */
function oneLine(text: string | undefined, max = 160): string {
    const t = (text ?? '').replace(/\s+/g, ' ').trim();
    return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** One appendable block, ending in a blank line. */
export function formatQaBlock(b: QaBlock): string {
    return api.formatQaJournalEntry({ ...b });
}

/** A journal entry as a block: its fields in the block's form, an empty list left out. */
function blockOf(entry: { toJson(): unknown }): QaBlock {
    const b = { ...(entry.toJson() as Record<string, unknown>) } as unknown as QaBlock;
    if (!b.host) { b.host = ''; }
    return b;
}

/** The blocks of one journal file, in file order; text before the first block and broken metadata lines are skipped. */
export function parseQaJournal(text: string): QaBlock[] {
    return api.parseQaJournalText(text, '', []).map(blockOf);
}

/**
 * The combined journal of the blocks of every host: each answer attached to
 * its question (the last one wins), an answer whose question is in no file
 * kept as a question of its own; sorted by time, oldest first (stable).
 */
export function combineQaBlocks(blocks: readonly QaBlock[]): QaItem[] {
    const items: QaItem[] = [];
    const byId = new Map<string, QaItem>();
    for (const b of blocks) {
        if (b.kind === 'answer') { continue; }
        const item = { ...b } as QaItem;
        items.push(item);
        byId.set(b.id, item);
    }
    for (const b of blocks) {
        if (b.kind !== 'answer') { continue; }
        const reply: QaReply = { id: b.id, time: b.time, host: b.host, text: b.answer ?? '', ...(b.source ? { source: b.source } : {}) };
        const question = b.questionId ? byId.get(b.questionId) : undefined;
        if (question && question.kind === 'question') {
            if (!question.reply || question.reply.time <= reply.time) { question.reply = reply; }
            continue;
        }
        const { answer: _a, source: _s, questionId: _q, ...rest } = b;
        items.push({ ...rest, id: b.questionId ?? b.id, kind: 'question', reply });
    }
    return sortQaItems(items);
}

/** Oldest first by time; equal times keep their order. */
export function sortQaItems<T extends { time: string }>(items: readonly T[]): T[] {
    return items.map((item, i) => ({ item, i, t: Date.parse(item.time) }))
        .sort((a, b) => ((Number.isFinite(a.t) ? a.t : 0) - (Number.isFinite(b.t) ? b.t : 0)) || a.i - b.i)
        .map((x) => x.item);
}

/**
 * A process decision block from a decision entry as the process code formats
 * it (`## <ISO time> — <what was decided>`, then its bullet lines): the
 * heading's time and text, the rest as the details.
 */
export function processDecisionBlock(entry: string, opts: { host: string; run?: string; id?: string; now?: Date }): QaBlock {
    const lines = entry.replace(/\r\n/g, '\n').replace(/^\n+/, '').split('\n');
    const head = /^##\s+(\S+)\s+—\s+(.*)$/.exec(lines[0] ?? '');
    const now = opts.now ?? new Date();
    const time = head && Number.isFinite(Date.parse(head[1])) ? new Date(Date.parse(head[1])).toISOString() : now.toISOString();
    const title = head ? head[2].trim() : oneLine(lines[0]);
    const details = lines.slice(1).join('\n').trim();
    return {
        id: opts.id ?? newQaId('d', now),
        kind: 'decision',
        time,
        host: opts.host,
        ...(opts.run ? { run: opts.run } : {}),
        title,
        details,
    };
}

// ---------------------------------------------------------------------------
// The files, through the API (the quest folder comes in)
// ---------------------------------------------------------------------------

/** The context of the quest folder [questFolder] (`<_ai>/quests/<quest>`, named by [quest]), writing as [host]. */
const contextOf = (questFolder: string, quest: string, host: string): api.PomContext => pomContextForQuestFolder(questFolder, host, quest).context;

/** Append blocks to the host's journal of the quest, creating it (with its header) the first time. Answers the file. */
export function appendQaBlocks(questFolder: string, quest: string, host: string, blocks: readonly QaBlock[]): string {
    const written = api.appendQaJournalEntries(contextOf(questFolder, quest, host), quest, blocks.map((b) => ({ ...b })));
    if (!written.ok) { throw new Error(`The Q&A journal blocks were not written: ${written.error ?? written.code}`); }
    return path.join(questFolder, path.basename(written.path));
}

/** Whether the host's journal holds a block with id `id`. */
export function qaJournalHasBlock(questFolder: string, quest: string, host: string, id: string): boolean {
    let context: api.PomContext;
    try { context = contextOf(questFolder, quest, host); } catch { return false; }
    return api.readQaJournal(context, quest, host).entries.some((e) => e.id === id);
}

/** The blocks of every host's journal of the quest. */
export function readQaBlocks(questFolder: string, quest: string): QaBlock[] {
    const out: QaBlock[] = [];
    let context: api.PomContext;
    // A folder outside `<_ai>/quests/` holds no journal.
    try { context = contextOf(questFolder, quest, hostSlugOf()); } catch { return out; }
    for (const [host, read] of api.readQaJournals(context, quest)) {
        for (const e of read.entries) { const b = blockOf(e); out.push({ ...b, host: b.host || host }); }
    }
    return out;
}
