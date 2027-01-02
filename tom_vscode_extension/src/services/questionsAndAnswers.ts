/**
 * This window's writer and reader of the Q&A journal (utils/qaJournalBlocks.ts):
 * `_ai/quests/<quest>/qa.<host>.<quest>.md`, `<host>` this machine's
 * {@link hostSlugOf}.
 *
 * - {@link appendQuestionAsked}: a question as it is asked (the ask tools);
 * - {@link appendQuestionLogEntry}: the exchange as it resolves — the answer
 *   block naming the question written when it was asked, or, for a path that
 *   wrote nothing when it asked (the intercepted `AskUserQuestion`, a message
 *   into a running turn), the question and its answer together;
 * - {@link appendAnswerGiven}: an answer of tomAi_answerUser;
 * - {@link appendProcessDecision}: a process decision.
 *
 * The asking session, run and queue item come from the call's context when
 * the entry does not name them. Writing is best-effort: an ask blocks a
 * running prompt, and a journal that could fail the prompt it was recording
 * would be worse than no journal.
 *
 * {@link readQaItems} reads every host's journal of a quest.
 *
 * Each ask and each answer also leaves its file in the quest's Q&A trail
 * (utils/qaTrailRecords.ts, `question_and_answers/`): an ask's written when it opens
 * and completed when it resolves, an answer's when it is given. The trail's
 * limit and the todo the calling queue item runs come from
 * {@link configureQaTrail} (set at activation).
 */

import { WsPaths } from '../utils/workspacePaths';
import { hostSlugOf } from '../utils/hostSlug';
import {
    appendQaBlocks, combineQaBlocks, newQaId, processDecisionBlock, qaJournalHasBlock, readQaBlocks,
    type QaBlock, type QaItem,
} from '../utils/qaJournalBlocks';
import type { QuestionAskedEntry, QuestionLogEntry } from '../utils/questionsLogFormat';
import type { UserAnswer } from '../utils/userAnswers';
import { currentInteractionRun, currentQueueItemId } from './userWaits';
import { getActiveToolTrail } from './tool-trail';
import { COMPACT_TRAIL_DEFAULT_MAX_ENTRIES } from '../utils/compactTrailTrim';
import {
    readQaTrail, trailDocumentText, updateQaTrailRecord, writeQaTrailRecord,
    type QaTrailDraft, type QaTrailRecord,
} from '../utils/qaTrailRecords';

/** Where a write goes: the quest (default the window's), its folder (default under `_ai/quests/`), the host (default this machine's). */
export interface QaTarget {
    quest?: string;
    questFolder?: string;
    host?: string;
}

function resolveTarget(t: QaTarget = {}): { quest: string; folder: string; host: string } | undefined {
    const quest = t.quest || WsPaths.getWorkspaceQuestId();
    const folder = t.questFolder ?? WsPaths.ai('quests', quest);
    if (!quest || !folder) { return undefined; }
    return { quest, folder, host: t.host || hostSlugOf() };
}

/** The session, run and queue item of the calling turn. */
function callContext(): { session?: string; run: string; queueItemId?: string } {
    let session: string | undefined;
    try { session = getActiveToolTrail()?.session || undefined; } catch { session = undefined; }
    const queueItemId = currentQueueItemId();
    return { ...(session ? { session } : {}), run: currentInteractionRun(), ...(queueItemId ? { queueItemId } : {}) };
}

const iso = (ms: number): string => new Date(Number.isFinite(ms) ? ms : Date.now()).toISOString();

/** The question block's id of an ask's request id. */
export function questionBlockId(requestId: string): string {
    return `q-${requestId}`;
}

/** Where the Q&A trail gets its limit and the calling item's todo. */
export interface QaTrailConfig {
    /** `trail.compact.maxEntries`: the files a host keeps in a quest's trail. */
    maxFiles?: () => number;
    /** The todo the calling queue item runs, if any. */
    todo?: () => string | undefined;
}

let trailConfig: QaTrailConfig = {};

/** Set the Q&A trail's limit and todo source (activation); `{}` restores the defaults. */
export function configureQaTrail(config: QaTrailConfig): void {
    trailConfig = config;
}

function trailMaxFiles(): number {
    try {
        const n = trailConfig.maxFiles?.();
        return typeof n === 'number' && n >= 1 ? n : COMPACT_TRAIL_DEFAULT_MAX_ENTRIES;
    } catch {
        return COMPACT_TRAIL_DEFAULT_MAX_ENTRIES;
    }
}

function trailTodo(): string | undefined {
    try { return trailConfig.todo?.() || undefined; } catch { return undefined; }
}

/** A trail document from an entry's, cut to the trail's limit. */
function trailDocument(doc: { path: string; text: string } | undefined): QaTrailRecord['document'] {
    if (!doc) { return undefined; }
    const { text, truncated } = trailDocumentText(doc.text);
    return { path: doc.path, text, ...(truncated ? { truncated } : {}) };
}

/** Write a new trail file (best-effort, like the journal). */
function trailWrite(folder: string, draft: QaTrailDraft): void {
    try { writeQaTrailRecord(folder, draft, { maxFiles: trailMaxFiles() }); } catch { /* best effort */ }
}

function write(target: QaTarget | undefined, blocks: (host: string) => QaBlock[]): string | undefined {
    try {
        const t = resolveTarget(target);
        if (!t) { return undefined; }
        return appendQaBlocks(t.folder, t.quest, t.host, blocks(t.host));
    } catch {
        return undefined; // Best-effort — never fail the prompt over its own journal.
    }
}

/** A question as it is asked: its journal block and its trail file. */
export function appendQuestionAsked(entry: QuestionAskedEntry, target?: QaTarget): void {
    const ctx = callContext();
    const session = entry.session ?? ctx.session;
    const run = entry.run ?? ctx.run;
    const queueItemId = entry.queueItemId ?? ctx.queueItemId;
    write(target, (host) => [{
        id: questionBlockId(entry.requestId),
        kind: 'question',
        time: iso(entry.askedAt),
        host,
        session,
        run,
        queueItemId,
        tool: entry.tool,
        ...(entry.title ? { title: entry.title } : {}),
        questions: [...entry.questions],
        ...(entry.choices?.length ? { choices: [...entry.choices] } : {}),
    }]);
    const t = resolveTarget(target);
    if (!t) { return; }
    trailWrite(t.folder, {
        id: questionBlockId(entry.requestId),
        kind: 'question',
        quest: t.quest,
        host: t.host,
        run,
        ...(session ? { session } : {}),
        ...trailTodoField(),
        ...(queueItemId ? { queueItem: queueItemId } : {}),
        tool: entry.tool,
        time: iso(entry.askedAt),
        title: entry.title || firstLine(entry.questions) || entry.tool,
        questions: [...entry.questions],
        ...(entry.choices?.length ? { choices: [...entry.choices] } : {}),
        ...(entry.document ? { document: trailDocument(entry.document) } : {}),
    });
}

/**
 * A resolved exchange: the answer block, naming the question written when it
 * was asked; without one, the question block and the answer block together.
 * The trail: the ask's file completed (this host's), or written whole when
 * there is none.
 */
export function appendQuestionLogEntry(entry: QuestionLogEntry, target?: QaTarget): void {
    const t = resolveTarget(target);
    if (!t) { return; }
    const ctx = callContext();
    const run = entry.run ?? ctx.run;
    const asked = entry.requestId ? questionBlockId(entry.requestId) : undefined;
    const known = asked ? qaJournalHasBlock(t.folder, t.quest, t.host, asked) : false;
    const questionId = asked ?? newQaId('q', new Date(entry.askedAt));
    write({ ...t, questFolder: t.folder }, (host) => {
        const blocks: QaBlock[] = [];
        if (!known) {
            blocks.push({
                id: questionId,
                kind: 'question',
                time: iso(entry.askedAt),
                host,
                session: entry.session ?? ctx.session,
                run,
                queueItemId: entry.queueItemId ?? ctx.queueItemId,
                tool: entry.tool,
                ...(entry.title ? { title: entry.title } : {}),
                questions: [...entry.questions],
                ...(entry.choices?.length ? { choices: [...entry.choices] } : {}),
            });
        }
        blocks.push({
            id: newQaId('a', new Date(entry.answeredAt)),
            kind: 'answer',
            time: iso(entry.answeredAt),
            host,
            run,
            tool: entry.tool,
            ...(entry.title ? { title: entry.title } : {}),
            questionId,
            source: entry.source,
            answer: entry.answer,
        });
        return blocks;
    });
    const resolution = {
        text: entry.answer,
        by: entry.source,
        at: iso(entry.answeredAt),
        ...(entry.outcome ? { outcome: entry.outcome } : {}),
    };
    const status = CLOSING_SOURCES.has(entry.source) ? 'closed' as const : 'answered' as const;
    try {
        const patch: Partial<QaTrailRecord> = { status, answer: resolution };
        if (entry.document) {
            const doc = trailDocument(entry.document)!;
            patch.document = { ...(existingDocument(t.folder, questionId, t.host) ?? { path: doc.path, text: doc.text }), answeredText: doc.text };
        }
        if (updateQaTrailRecord(t.folder, questionId, t.host, patch)) { return; }
    } catch { /* write it whole below */ }
    const session = entry.session ?? ctx.session;
    const queueItemId = entry.queueItemId ?? ctx.queueItemId;
    trailWrite(t.folder, {
        id: questionId,
        kind: 'question',
        status,
        quest: t.quest,
        host: t.host,
        run,
        ...(session ? { session } : {}),
        ...trailTodoField(),
        ...(queueItemId ? { queueItem: queueItemId } : {}),
        tool: entry.tool,
        time: iso(entry.askedAt),
        title: entry.title || firstLine(entry.questions) || entry.tool,
        questions: [...entry.questions],
        ...(entry.choices?.length ? { choices: [...entry.choices] } : {}),
        ...(entry.document ? { document: trailDocument(entry.document) } : {}),
        answer: resolution,
    });
}

/** An answer of tomAi_answerUser: its journal block and its trail file. */
export function appendAnswerGiven(a: UserAnswer, target?: QaTarget): void {
    const suggestedTodos = a.suggestedTodos.map((s) => `${String(s.todo.id)}${typeof s.todo.title === 'string' && s.todo.title ? ` — ${s.todo.title}` : ''}`);
    const id = newQaId('g', new Date(a.at));
    write({ quest: a.quest, ...target }, (host) => [{
        id,
        kind: 'answerGiven',
        time: a.at,
        host,
        ...(a.session ? { session: a.session } : {}),
        run: a.run,
        ...(a.queueItemId ? { queueItemId: a.queueItemId } : {}),
        tool: 'tomAi_answerUser',
        title: a.title,
        answerId: a.id,
        ...(a.question ? { userQuestion: a.question } : {}),
        answer: a.answer,
        suggestedPrompts: a.suggestedPrompts.map((p) => p.label),
        suggestedTodos,
    }]);
    const t = resolveTarget({ quest: a.quest, ...target });
    if (!t) { return; }
    const todo = a.filedBy?.todo || trailTodo();
    trailWrite(t.folder, {
        id,
        kind: 'answer',
        quest: t.quest,
        host: t.host,
        run: a.run,
        ...(a.session ? { session: a.session } : {}),
        ...(todo ? { todo } : {}),
        ...(a.queueItemId ? { queueItem: a.queueItemId } : {}),
        tool: 'tomAi_answerUser',
        time: a.at,
        title: a.title,
        ...(a.question ? { userQuestion: a.question } : {}),
        text: a.answer,
        suggestedPrompts: a.suggestedPrompts.map((p) => ({ label: p.label, text: p.text })),
        suggestedTodos: a.suggestedTodos.map((s, i) => `${s.quest}/${suggestedTodos[i]}`),
    });
}

/** The sources that end an ask without an answer from the user. */
const CLOSING_SOURCES = new Set(['timeout', 'cancel', 'closed']);

function trailTodoField(): { todo?: string } {
    const todo = trailTodo();
    return todo ? { todo } : {};
}

function firstLine(questions: readonly string[]): string {
    return (questions[0] ?? '').split('\n')[0].trim();
}

/** The document the ask's trail file kept when it opened. */
function existingDocument(folder: string, id: string, host: string): QaTrailRecord['document'] {
    try {
        return readQaTrail(folder).find((r) => r.id === id && r.host === host)?.document;
    } catch {
        return undefined;
    }
}

/**
 * A process decision, from its entry as the process code formats it (`## <ISO
 * time> — <what was decided>` and its bullets).
 */
export function appendProcessDecision(entry: string, opts: QaTarget & { run?: string } = {}): void {
    write(opts, (host) => [processDecisionBlock(entry, { host, ...(opts.run ? { run: opts.run } : {}) })]);
}

/** The combined journal of quest `quest` (folder `questFolder`): every host's blocks, oldest first. */
export function readQaItems(questFolder: string, quest: string): QaItem[] {
    return combineQaBlocks(readQaBlocks(questFolder, quest)).map((i) => ({ ...i, quest }));
}
