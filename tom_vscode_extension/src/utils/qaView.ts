/**
 * The Q&A page's model (handlers/qaPanel-handler.ts), pure:
 *
 * - **Questions tab** ({@link questionEntries}): the entries of the Q&A
 *   journals of the chosen quests (utils/qaJournal.ts) — questions with their
 *   answers, the answers given with tomAi_answerUser, the process decisions —
 *   newest first. An answer given is joined to this machine's stored answer of
 *   the same id (utils/userAnswers.ts), which holds its suggested todos and
 *   prompts; a stored answer no journal names is listed too.
 * - **Decisions tab** ({@link decisionEntries}): the `decisions` of the todos of
 *   the chosen quests (the live todo files and the archived ones): the open
 *   ones first, then the answered ones newest first.
 * - **The filter** ({@link questsOfFilter}): the window's quest, the
 *   workspace's quests, or quests the user selects.
 * - **The counters** ({@link newCount}, {@link markShown}): an entry is new when
 *   its time is past the per-machine read marker of its quest and tab — the
 *   time up to which this machine has seen that tab's entries.
 *
 * vscode-free.
 */

import { isArchivedTodoFile, isDeletedTodoFile } from './todoArchiveNames';
import { decisionOptionLetters, normaliseTodoDecisions } from './todoDecisions';
import type { QaItem } from './qaJournal';
import type { UserAnswer } from './userAnswers';
import type { QaTrailEntry } from './qaTrail';

export type QaTab = 'questions' | 'answers' | 'decisions';
export type QaScope = 'current' | 'workspace' | 'selected' | 'all';

/** The tabs, in the page's order. */
export const QA_TABS: readonly QaTab[] = ['questions', 'answers', 'decisions'];

/** A tab as it arrives from the page or a command; anything unknown is Questions. */
export function normaliseQaTab(raw: unknown): QaTab {
    return raw === 'answers' || raw === 'decisions' ? raw : 'questions';
}

export interface QaFilter {
    scope: QaScope;
    /** The quests of `selected`. */
    selected: string[];
}

export const DEFAULT_QA_FILTER: QaFilter = { scope: 'current', selected: [] };

/** A filter as it arrives from the page or a stored state; anything unknown is the default. */
export function normaliseQaFilter(raw: unknown): QaFilter {
    const r = (raw && typeof raw === 'object' ? raw : {}) as { scope?: unknown; selected?: unknown };
    const scope: QaScope = r.scope === 'workspace' || r.scope === 'selected' || r.scope === 'all' ? r.scope : 'current';
    const selected = Array.isArray(r.selected) ? [...new Set(r.selected.filter((q): q is string => typeof q === 'string' && q.length > 0))] : [];
    return { scope, selected };
}

/** The quests a filter shows: the current quest, the workspace's quests (the current one included), the selected ones that exist, or all. */
export function questsOfFilter(filter: QaFilter, current: string, workspace: readonly string[], all: readonly string[]): string[] {
    const exists = new Set(all);
    const withCurrent = (list: readonly string[]): string[] => [...new Set([...(current && current !== 'default' ? [current] : []), ...list])];
    switch (filter.scope) {
        case 'workspace': return withCurrent(workspace).filter((q) => exists.has(q) || q === current);
        case 'selected': return filter.selected.filter((q) => exists.has(q));
        case 'all': return [...all];
        default: return current && current !== 'default' ? [current] : [];
    }
}

/**
 * An ask open now in a window of this machine (the window's published asks,
 * services/windowRequests.ts; this window's own): answerable from the page.
 */
export interface QaLiveAsk {
    windowId: string;
    /** The interaction's id (a question's request id, a picker's, an MD Browser ask's). */
    id: string;
    kind: 'question' | 'picker' | 'mdBrowser';
    title: string;
    quest: string;
    run: string;
    /** Epoch ms it opened. */
    createdAt: number;
    /** What it asks, as the user-input panel renders it. */
    data: Record<string, unknown>;
    session?: string;
    queueItemId?: string;
}

/** What the Q&A trail (utils/qaTrail.ts) adds to an entry: the todo its item ran, and records no journal holds. */
export interface QaTrailInfo {
    id: string;
    quest: string;
    kind: 'question' | 'answer';
    todo?: string;
    /** The record as a journal item, for a record no journal holds. */
    item?: QaItem;
}

/** One entry of the Questions or Answers tab. */
export interface QaQuestionEntry {
    /** `<quest>|<id>`: unique across the quests shown. */
    key: string;
    item: QaItem;
    /** This machine's stored answer of an answer given, when it has it. */
    stored?: UserAnswer;
    /** The ask open now (an open question of any window). */
    live?: QaLiveAsk;
    /** The todo the asking (answering) item ran, when known (the trail, a stored answer's filed_by). */
    todo?: string;
}

/** The tab an entry belongs to: an answer given is an Answers entry, a question or a process decision a Questions entry. */
export function tabOfEntry(e: QaQuestionEntry): 'questions' | 'answers' {
    return e.item.kind === 'answerGiven' ? 'answers' : 'questions';
}

/** Whether an entry waits for the user: an ask open now. */
export function isOpenEntry(e: QaQuestionEntry): boolean {
    return e.live !== undefined;
}

const ms = (time: string | undefined): number => {
    const t = Date.parse(time ?? '');
    return Number.isFinite(t) ? t : 0;
};

/** Newest first by time; equal times keep their order. */
function newestFirst<T>(list: readonly T[], timeOf: (x: T) => string | undefined): T[] {
    return list.map((x, i) => ({ x, i, t: ms(timeOf(x)) })).sort((a, b) => (b.t - a.t) || a.i - b.i).map((e) => e.x);
}

/** A stored answer as a journal entry (one no journal names: given before the journal recorded answers, or on a host whose journal is not here). */
export function storedAnswerItem(a: UserAnswer, host: string): QaItem {
    return {
        id: `store-${a.id}`,
        kind: 'answerGiven',
        time: a.at,
        host,
        quest: a.quest,
        ...(a.session ? { session: a.session } : {}),
        run: a.run,
        ...(a.queueItemId ? { queueItemId: a.queueItemId } : {}),
        tool: 'tomAi_answerUser',
        title: a.title,
        answerId: a.id,
        ...(a.question ? { userQuestion: a.question } : {}),
        answer: a.answer,
        suggestedPrompts: a.suggestedPrompts.map((p) => p.label),
        suggestedTodos: a.suggestedTodos.map((s) => String(s.todo.id)),
    };
}

/**
 * The Questions tab's entries, newest first: the journal items of `quests`
 * (each carrying its `quest`), every answer given joined to its stored answer,
 * and the stored answers of those quests no journal names (as of `host`).
 */
export function questionEntries(
    items: readonly QaItem[],
    stored: readonly UserAnswer[],
    quests: readonly string[],
    host: string,
    extra: { live?: readonly QaLiveAsk[]; trail?: readonly QaTrailInfo[] } = {},
): QaQuestionEntry[] {
    const shown = new Set(quests);
    const byId = new Map(stored.map((a) => [a.id, a]));
    const trailById = new Map((extra.trail ?? []).map((t) => [`${t.quest}|${t.id}`, t]));
    const named = new Set<string>();
    const keys = new Set<string>();
    const out: QaQuestionEntry[] = [];
    const todoOf = (key: string, a?: UserAnswer): string | undefined => trailById.get(key)?.todo ?? a?.filedBy?.todo;
    for (const item of items) {
        if (!item.quest || !shown.has(item.quest)) { continue; }
        const a = item.kind === 'answerGiven' && item.answerId ? byId.get(item.answerId) : undefined;
        if (item.answerId) { named.add(item.answerId); }
        const key = `${item.quest}|${item.id}`;
        keys.add(key);
        const todo = todoOf(key, a);
        out.push({ key, item, ...(a ? { stored: a } : {}), ...(todo ? { todo } : {}) });
    }
    // The trail's records no journal here holds (another host's journal not pulled yet).
    for (const t of extra.trail ?? []) {
        const key = `${t.quest}|${t.id}`;
        if (!t.item || keys.has(key) || !shown.has(t.quest)) { continue; }
        if (t.item.answerId && named.has(t.item.answerId)) { continue; }
        if (t.item.answerId) { named.add(t.item.answerId); }
        keys.add(key);
        const a = t.item.answerId ? byId.get(t.item.answerId) : undefined;
        out.push({ key, item: { ...t.item, quest: t.quest }, ...(a ? { stored: a } : {}), ...(t.todo ? { todo: t.todo } : {}) });
    }
    for (const a of stored) {
        if (named.has(a.id) || !shown.has(a.quest)) { continue; }
        const item = storedAnswerItem(a, host);
        out.push({ key: `${a.quest}|${item.id}`, item, stored: a, ...(a.filedBy?.todo ? { todo: a.filedBy.todo } : {}) });
    }
    // The asks open now: joined to the question the journal (or the trail) wrote when it was asked, else listed as they are.
    for (const live of extra.live ?? []) {
        if (!shown.has(live.quest)) { continue; }
        const key = `${live.quest}|q-${live.id}`;
        const known = out.find((e) => e.key === key);
        if (known) { known.live = live; continue; }
        out.push({
            key,
            live,
            item: {
                id: `q-${live.id}`, kind: 'question', time: new Date(live.createdAt).toISOString(), host: '', quest: live.quest, run: live.run,
                ...(live.session ? { session: live.session } : {}), ...(live.queueItemId ? { queueItemId: live.queueItemId } : {}),
                tool: live.kind === 'picker' ? 'tomAi_askUserPicker' : live.kind === 'mdBrowser' ? 'tomAi_askInMdBrowser' : 'tomAi_askUser',
                title: live.title, questions: Array.isArray(live.data.questions) ? (live.data.questions as unknown[]).map(String) : [],
            },
        });
    }
    return newestFirst(out, (e) => e.item.time);
}

/** Whether entry `e` matches the search `query` (any case; in its title, texts, answer, quest, run, todo); an empty query matches all. */
export function matchesQaSearch(e: QaQuestionEntry, query: string): boolean {
    const q = query.trim().toLowerCase();
    if (!q) { return true; }
    const i = e.item;
    const hay = [i.title, i.tool, ...(i.questions ?? []), ...(i.choices ?? []), i.answer, i.userQuestion, i.reply?.text, i.details, i.quest, i.run, e.todo, e.stored?.answer, e.stored?.question]
        .filter((x): x is string => typeof x === 'string').join('\n').toLowerCase();
    return hay.includes(q);
}

/**
 * A tab's list: the entries of `tab` that match `query`, the open asks (Questions)
 * or the unread answers (Answers) first, then the rest; each part newest first.
 */
export function tabEntries(entries: readonly QaQuestionEntry[], tab: 'questions' | 'answers', query = ''): QaQuestionEntry[] {
    const shown = newestFirst(entries.filter((e) => tabOfEntry(e) === tab && matchesQaSearch(e, query)), (e) => e.item.time);
    const first = (e: QaQuestionEntry): boolean => (tab === 'questions' ? isOpenEntry(e) : !!e.stored && !e.stored.read);
    return [...shown.filter(first), ...shown.filter((e) => !first(e))];
}

/** A todo as the Decisions tab reads it (a QuestTodoItem, or a raw record of a todo file). */
export interface QaTodoInput {
    id: string;
    title?: string;
    description?: string;
    status?: string;
    decisions?: unknown;
    created?: string;
    updated?: string;
    completed_date?: string;
    /** The file it is in (its archived sibling for an archived todo). */
    _sourceFile?: string;
}

/** One decision of a todo, as the Decisions tab shows it. */
export interface QaDecisionEntry {
    /** `<quest>|<todo id>|<index>`. */
    key: string;
    quest: string;
    todoId: string;
    todoTitle: string;
    todoStatus: string;
    /** The todo is in an archived todo file. */
    archived: boolean;
    index: number;
    summary: string;
    needed?: string;
    decision?: string;
    /** No decision yet, on a todo still to be done: answerable in place. */
    open: boolean;
    /** The date the entry is ordered and counted by: the completion date, else the last update, else the creation. */
    time: string;
    /** The option letters the decision text offers, `(a)`, `(b)` … */
    options: string[];
}

const DONE = new Set(['completed', 'cancelled']);

/** The Decisions tab's entries of `todos` of `quest` (the live and archived todo files; deleted ones are left out). */
export function decisionEntriesOf(quest: string, todos: readonly QaTodoInput[]): QaDecisionEntry[] {
    const out: QaDecisionEntry[] = [];
    for (const t of todos) {
        const file = t._sourceFile ?? '';
        if (file && isDeletedTodoFile(file)) { continue; }
        const decisions = normaliseTodoDecisions(t.decisions);
        if (!decisions) { continue; }
        const archived = !!file && isArchivedTodoFile(file);
        const status = t.status ?? 'not-started';
        decisions.forEach((d, index) => {
            const open = !d.decision && !archived && !DONE.has(status);
            out.push({
                key: `${quest}|${t.id}|${index}`,
                quest,
                todoId: t.id,
                todoTitle: (t.title ?? t.description ?? '').split('\n')[0].trim(),
                todoStatus: status,
                archived,
                index,
                summary: d.summary,
                ...(d.decision_needed ? { needed: d.decision_needed } : {}),
                ...(d.decision ? { decision: d.decision } : {}),
                open,
                time: String(t.completed_date ?? t.updated ?? t.created ?? ''),
                options: decisionOptionLetters(d.decision_needed),
            });
        });
    }
    return out;
}

/** The Decisions tab's order: the open decisions first, then the answered ones; each newest first. */
export function sortDecisionEntries(entries: readonly QaDecisionEntry[]): QaDecisionEntry[] {
    const sorted = newestFirst(entries, (e) => e.time);
    return [...sorted.filter((e) => e.open), ...sorted.filter((e) => !e.open)];
}

/** The read marker of this machine: per quest, per tab, the time (ms) up to which the entries were seen. */
export type QaReadMarker = Record<string, Partial<Record<QaTab, number>>>;

/** A marker as read from its file; anything else is the empty marker. */
export function normaliseQaMarker(raw: unknown): QaReadMarker {
    const out: QaReadMarker = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { return out; }
    for (const [quest, v] of Object.entries(raw as Record<string, unknown>)) {
        if (!v || typeof v !== 'object') { continue; }
        const tabs: Partial<Record<QaTab, number>> = {};
        for (const tab of QA_TABS) {
            const n = (v as Record<string, unknown>)[tab];
            if (typeof n === 'number' && Number.isFinite(n)) { tabs[tab] = n; }
        }
        out[quest] = tabs;
    }
    return out;
}

/** The quest and time of an entry of either tab. */
function questAndTime(e: QaQuestionEntry | QaDecisionEntry): { quest: string; t: number } {
    return 'item' in e ? { quest: e.item.quest ?? '', t: ms(e.item.time) } : { quest: e.quest, t: ms(e.time) };
}

/** Whether an entry is new: its time is past its quest's marker of `tab` (no marker: every entry is new). */
export function isNewEntry(e: QaQuestionEntry | QaDecisionEntry, tab: QaTab, marker: QaReadMarker): boolean {
    const { quest, t } = questAndTime(e);
    const seen = marker[quest]?.[tab];
    return seen === undefined || t > seen;
}

/** How many entries of `tab` are new. */
export function newCount(entries: ReadonlyArray<QaQuestionEntry | QaDecisionEntry>, tab: QaTab, marker: QaReadMarker): number {
    return entries.filter((e) => isNewEntry(e, tab, marker)).length;
}

/** The marker after the entries of `tab` were shown: each quest's time moved up to its newest entry shown. */
export function markShown(marker: QaReadMarker, entries: ReadonlyArray<QaQuestionEntry | QaDecisionEntry>, tab: QaTab): QaReadMarker {
    const next: QaReadMarker = Object.fromEntries(Object.entries(marker).map(([q, v]) => [q, { ...v }]));
    for (const e of entries) {
        const { quest, t } = questAndTime(e);
        if (!quest) { continue; }
        const tabs = next[quest] ?? (next[quest] = {});
        if (tabs[tab] === undefined || t > (tabs[tab] as number)) { tabs[tab] = t; }
    }
    return next;
}

/** A trail record as a journal item (for a record no journal here holds). */
export function trailItem(r: QaTrailEntry): QaItem {
    const base = {
        id: r.id, time: r.time, host: r.host, quest: r.quest, run: r.run,
        ...(r.session ? { session: r.session } : {}), ...(r.queueItem ? { queueItemId: r.queueItem } : {}), tool: r.tool, title: r.title,
    };
    if (r.kind === 'answer') {
        return { ...base, kind: 'answerGiven', ...(r.userQuestion ? { userQuestion: r.userQuestion } : {}), answer: r.text ?? '', suggestedPrompts: (r.suggestedPrompts ?? []).map((p) => p.label), suggestedTodos: r.suggestedTodos ?? [] };
    }
    return {
        ...base, kind: 'question', questions: r.questions ?? [], ...(r.choices?.length ? { choices: r.choices } : {}),
        ...(r.answer ? { reply: { id: `${r.id}-a`, time: r.answer.at, host: r.host, text: r.answer.text, source: r.answer.by } } : {}),
    };
}

