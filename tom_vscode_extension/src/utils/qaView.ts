/**
 * The Q&A page's model (handlers/qaPanel-handler.ts), pure:
 *
 * - **Questions tab** ({@link questionEntries}): the entries of the Q&A
 *   journals of the chosen quests (utils/qaJournal.ts) — questions with their
 *   answers, the answers given with tomAi_answerUser, the process decisions —
 *   newest first. An answer given is joined to this machine's stored answer of
 *   the same id (utils/userAnswers.ts), which holds its suggested todos and
 *   prompts; a stored answer no journal names is listed too.
 * - **Decisions tab** ({@link decisionTodosOf}, {@link openDecisionTodos}): the
 *   todos of the chosen quests' live todo files waiting in decision-needed,
 *   newest first; a skipped one is left out unless a queue is held on it.
 * - **Deleting** ({@link isReadEntry}, {@link entriesToDelete},
 *   {@link withoutRemoved}): an entry deleted from the page is no longer
 *   listed on this machine (an open ask always is); an answered question and a
 *   process decision are read.
 * - **The filter** ({@link questsOfFilter}): the window's quest, the
 *   workspace's quests, or quests the user selects.
 * - **The counters** ({@link newCount}, {@link markShown}): an entry is new when
 *   its time is past the per-machine read marker of its quest and tab — the
 *   time up to which this machine has seen that tab's entries — and it is not
 *   answered.
 *
 * vscode-free.
 */

import { isArchivedTodoFile, isDeletedTodoFile } from './todoArchiveNames';
import { decisionOptionLetters, normaliseTodoDecisions } from './todoDecisions';
import type { EntryAction } from './entryActions';
import type { QaItem } from './qaJournal';
import type { UserAnswer } from './userAnswers';
import type { QaTrailEntry } from './qaTrail';

/**
 * `attention`: the Needs attention tab (needattn1; services/attentionStore.ts), machine-wide, with its own read marker.
 * `naArchive` / `todoArchive`: the NA Archive and the TODO Archive (relevt2, utils/qaArchive.ts).
 */
export type QaTab = 'questions' | 'answers' | 'decisions' | 'suggested' | 'attention' | 'naArchive' | 'todoArchive';
export type QaScope = 'current' | 'workspace' | 'selected' | 'all';

/** The tabs, in the page's order. */
export const QA_TABS: readonly QaTab[] = ['questions', 'answers', 'decisions', 'suggested', 'attention', 'naArchive', 'todoArchive'];

/** A tab as it arrives from the page or a command; anything unknown is Questions. */
export function normaliseQaTab(raw: unknown): QaTab {
    return typeof raw === 'string' && (QA_TABS as readonly string[]).includes(raw) ? raw as QaTab : 'questions';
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

/** The tab and filter the desk's Q&A editor keeps over a window reload (rmcfollow12). */
export interface QaStoredView {
    tab: QaTab;
    filter: QaFilter;
}

/**
 * The stored view as the page takes it back: the tab and the filter normalised; a filter naming a quest that no
 * longer exists (not in `knownQuests`) falls back to the default filter. Undefined when nothing usable is stored.
 */
export function restoredQaView(raw: unknown, knownQuests: readonly string[]): QaStoredView | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { return undefined; }
    const r = raw as { tab?: unknown; filter?: unknown };
    const filter = normaliseQaFilter(r.filter);
    const gone = filter.selected.some((q) => !knownQuests.includes(q));
    return { tab: normaliseQaTab(r.tab), filter: gone ? { ...DEFAULT_QA_FILTER } : filter };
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
    /** `attention`: a Needs-attention item someone waits on (`mode: wait`, needattn4), answered with its actions. */
    kind: 'question' | 'picker' | 'mdBrowser' | 'approval' | 'plan' | 'attention';
    title: string;
    quest: string;
    run: string;
    /** Epoch ms it opened. */
    createdAt: number;
    /** What it asks, as its card renders it (media/shared/interactionCards.js). */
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
        // A window without a quest still shows its asks: the user is the one who has to answer them.
        if (!shown.has(live.quest) && live.quest && live.quest !== 'default') { continue; }
        const key = `${live.quest}|q-${live.id}`;
        const known = out.find((e) => e.key === key);
        if (known) { known.live = live; continue; }
        out.push({
            key,
            live,
            item: {
                id: `q-${live.id}`, kind: 'question', time: new Date(live.createdAt).toISOString(), host: '', quest: live.quest, run: live.run,
                ...(live.session ? { session: live.session } : {}), ...(live.queueItemId ? { queueItemId: live.queueItemId } : {}),
                tool: live.kind === 'picker' ? 'tomAi_askUserPicker' : live.kind === 'mdBrowser' ? 'tomAi_askInMdBrowser' : live.kind === 'approval' ? 'tool approval' : live.kind === 'plan' ? 'plan proposal'
                    : live.kind === 'attention' ? String((live.data.source as { script?: string } | undefined)?.script ?? 'a waiting script') : 'tomAi_askUser',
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
    /** The work analysis an agent wrote on the todo, when present. */
    work_analysis?: string;
    /** A group todo's members (status `group`). */
    comprised_of?: unknown;
    /** The file it is in (its archived sibling for an archived todo). */
    _sourceFile?: string;
    /** Who filed it: its quest is the window a decision todo comes from (qawinlink1). */
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
    filed_by?: { quest?: string };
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

/** One decision of a todo in the Decisions tab. */
export interface QaTodoDecision {
    index: number;
    summary: string;
    needed?: string;
    decision?: string;
    /** The option letters the decision text offers, `(a)`, `(b)` … */
    options: string[];
    /** Its buttons (qaactions1): an `answer` one writes its label as the decision. */
    actions?: EntryAction[];
}

/**
 * A todo with decisions as the Decisions tab shows it (peqa1): one foldable
 * section per todo, its main fields on top, each decision with a field.
 */
export interface QaDecisionTodo {
    /** `<quest>|<todo id>`. */
    key: string;
    quest: string;
    todoId: string;
    title: string;
    status: string;
    /** A group todo (`comprised_of`): Answer done sets it back to `group`. */
    isGroup: boolean;
    /** The description's first paragraph, short. */
    descriptionSummary: string;
    description?: string;
    workAnalysis?: string;
    decisions: QaTodoDecision[];
    /** In `decision-needed`: its section is open, Answer done releases it. */
    waiting: boolean;
    /** Answers may be changed (not in progress, completed or cancelled); else read-only. */
    editable: boolean;
    /** The date it is ordered and counted by. */
    time: string;
    /** The quest that filed it (`filed_by.quest`), when it is another (qawinlink1: its `from` window link). */
    filedByQuest?: string;
}

/** The statuses in which a todo's decisions are read-only. */
const DECISIONS_READ_ONLY = new Set(['in-progress', 'completed', 'cancelled']);

/** The first paragraph of `text`, at most `max` characters. */
function firstParagraph(text: string | undefined, max = 240): string {
    const para = (text ?? '').trim().split(/\n\s*\n/)[0].replace(/\s+/g, ' ').trim();
    return para.length > max ? `${para.slice(0, max - 1)}…` : para;
}

/** The todos of `quest` with decisions, from its live todo files (archived and deleted ones left out). */
export function decisionTodosOf(quest: string, todos: readonly QaTodoInput[]): QaDecisionTodo[] {
    const out: QaDecisionTodo[] = [];
    for (const t of todos) {
        const file = t._sourceFile ?? '';
        if (file && (isDeletedTodoFile(file) || isArchivedTodoFile(file))) { continue; }
        const decisions = normaliseTodoDecisions(t.decisions);
        if (!decisions) { continue; }
        const status = t.status ?? 'not-started';
        const description = typeof t.description === 'string' && t.description.trim() ? t.description.trim() : undefined;
        const workAnalysis = typeof t.work_analysis === 'string' && t.work_analysis.trim() ? t.work_analysis.trim() : undefined;
        out.push({
            key: `${quest}|${t.id}`,
            quest,
            todoId: t.id,
            title: (t.title ?? description ?? '').split('\n')[0].trim(),
            status,
            isGroup: Array.isArray(t.comprised_of) && t.comprised_of.length > 0,
            descriptionSummary: firstParagraph(description),
            ...(description ? { description } : {}),
            ...(workAnalysis ? { workAnalysis } : {}),
            decisions: decisions.map((d, index) => ({
                index, summary: d.summary,
                ...(d.decision_needed ? { needed: d.decision_needed } : {}),
                ...(d.decision ? { decision: d.decision } : {}),
                options: decisionOptionLetters(d.decision_needed),
                ...(d.actions?.length ? { actions: d.actions } : {}),
            })),
            waiting: status === 'decision-needed',
            editable: !DECISIONS_READ_ONLY.has(status),
            time: String(t.updated ?? t.created ?? ''),
            ...(t.filed_by?.quest && t.filed_by.quest !== quest ? { filedByQuest: t.filed_by.quest } : {}),
        });
    }
    return out;
}

/** The Decisions tab's order: the todos waiting in decision-needed first, then the rest; each newest first. */
export function sortDecisionTodos(list: readonly QaDecisionTodo[]): QaDecisionTodo[] {
    const sorted = newestFirst(list, (e) => e.time);
    return [...sorted.filter((e) => e.waiting), ...sorted.filter((e) => !e.waiting)];
}

/** Whether a decision todo matches the search `query` (its id, title, quest, texts and answers; any case). */
export function matchesDecisionSearch(t: QaDecisionTodo, query: string): boolean {
    const q = query.trim().toLowerCase();
    if (!q) { return true; }
    return [t.todoId, t.title, t.quest, t.description, t.workAnalysis, ...t.decisions.flatMap((d) => [d.summary, d.needed, d.decision])]
        .some((x) => typeof x === 'string' && x.toLowerCase().includes(q));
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

/** An entry of any tab. */
type QaAnyEntry = QaQuestionEntry | QaDecisionEntry | QaDecisionTodo;

/** The quest and time of an entry of any tab. */
function questAndTime(e: QaAnyEntry): { quest: string; t: number } {
    return 'item' in e ? { quest: e.item.quest ?? '', t: ms(e.item.time) } : { quest: e.quest, t: ms(e.time) };
}

/**
 * Whether a Questions-tab entry is settled by itself: a question with its answer, a process decision taken. It is read
 * whatever the marker says: the user gave the answer, nothing in it is new to them.
 */
function isAnswered(e: QaAnyEntry): boolean {
    return 'item' in e && !e.live && ((e.item.kind === 'question' && !!e.item.reply) || e.item.kind === 'decision');
}

/** Whether an entry is new: not answered, and its time is past its quest's marker of `tab` (no marker: every entry is new). */
export function isNewEntry(e: QaAnyEntry, tab: QaTab, marker: QaReadMarker): boolean {
    if (isAnswered(e)) { return false; }
    const { quest, t } = questAndTime(e);
    const seen = marker[quest]?.[tab];
    return seen === undefined || t > seen;
}

/** How many entries of `tab` are new. */
export function newCount(entries: ReadonlyArray<QaAnyEntry>, tab: QaTab, marker: QaReadMarker): number {
    return entries.filter((e) => isNewEntry(e, tab, marker)).length;
}

/** The marker after the entries of `tab` were shown: each quest's time moved up to its newest entry shown. */
export function markShown(marker: QaReadMarker, entries: ReadonlyArray<QaAnyEntry>, tab: QaTab): QaReadMarker {
    const next: QaReadMarker = Object.fromEntries(Object.entries(marker).map(([q, v]) => [q, { ...v }]));
    for (const e of entries) {
        const { quest, t } = questAndTime(e);
        if (!quest) { continue; }
        const tabs = next[quest] ?? (next[quest] = {});
        if (tabs[tab] === undefined || t > (tabs[tab] as number)) { tabs[tab] = t; }
    }
    return next;
}

/**
 * Whether a Questions- or Answers-tab entry is read, so Delete read takes it: never an ask open now; an answered
 * question and a process decision always; a stored answer when it was read; anything else once the marker passed it.
 */
export function isReadEntry(e: QaQuestionEntry, tab: 'questions' | 'answers', marker: QaReadMarker): boolean {
    if (e.live) { return false; }
    if (isAnswered(e)) { return true; }
    if (e.stored) { return e.stored.read; }
    return !isNewEntry(e, tab, marker);
}

/**
 * What the Q&A page of this machine no longer lists (services/qaPageData.ts): the Questions- and Answers-tab entries
 * deleted (`removed`, by entry key) and the decision todos skipped (`skipped`, by `<quest>|<todo id>`), each with the
 * time (ms) it was done.
 */
export interface QaDismissals {
    removed: Record<string, number>;
    skipped: Record<string, number>;
}

/** Dismissals as read from their file; anything else is none. */
export function normaliseQaDismissals(raw: unknown): QaDismissals {
    const map = (v: unknown): Record<string, number> => {
        const out: Record<string, number> = {};
        if (!v || typeof v !== 'object' || Array.isArray(v)) { return out; }
        for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
            if (k && typeof n === 'number' && Number.isFinite(n)) { out[k] = n; }
        }
        return out;
    };
    const r = (raw && typeof raw === 'object' ? raw : {}) as { removed?: unknown; skipped?: unknown };
    return { removed: map(r.removed), skipped: map(r.skipped) };
}

/** The entries the page lists: the deleted ones left out — never an ask open now, which waits for an answer. */
export function withoutRemoved(entries: readonly QaQuestionEntry[], removed: Readonly<Record<string, number>>): QaQuestionEntry[] {
    return entries.filter((e) => e.live !== undefined || removed[e.key] === undefined);
}

/** The entries Delete read (`read`) or Delete all (`all`) takes out of a tab's list: never an ask open now. */
export function entriesToDelete(entries: readonly QaQuestionEntry[], tab: 'questions' | 'answers', which: 'read' | 'all', marker: QaReadMarker): QaQuestionEntry[] {
    return entries.filter((e) => !e.live && (which === 'all' || isReadEntry(e, tab, marker)));
}

/**
 * The Decisions tab's todos: the ones waiting in decision-needed — what is left to answer (a todo released with
 * Answer done leaves the list) — without the skipped ones, unless the queue is held on it (`held`, keys): then it is
 * back.
 */
export function openDecisionTodos(todos: readonly QaDecisionTodo[], skipped: Readonly<Record<string, number>>, held: ReadonlySet<string>): QaDecisionTodo[] {
    return todos.filter((t) => t.waiting && (skipped[t.key] === undefined || held.has(t.key)));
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


/** The most characters the filter line shows of the selected quests (vscimpb208). */
export const QA_FILTER_LABEL_MAX = 50;

/**
 * What the filter line shows beside the choice (vscimpb208): nothing for the current quest, the workspace's quests or
 * all quests (the choice says it); for selected quests their names, cut to {@link QA_FILTER_LABEL_MAX} characters with
 * an ellipsis, the full list as the tooltip.
 */
export function qaFilterLabel(filter: QaFilter): { text: string; title: string } {
    if (filter.scope !== 'selected') { return { text: '', title: '' }; }
    const full = filter.selected.join(', ');
    if (!full) { return { text: 'none chosen', title: 'No quest is chosen: choose them in the list' }; }
    const text = full.length > QA_FILTER_LABEL_MAX ? `${full.slice(0, QA_FILTER_LABEL_MAX - 1).trimEnd()}…` : full;
    return { text, title: full };
}

/** One quest of the Selected quests pick list: its id, its short description, whether the workspace lists it. */
export interface QaQuestChoice {
    id: string;
    description: string;
    workspace: boolean;
}

/**
 * The Selected quests pick list (vscimpb208): every quest folder, the workspace's quests first, each group by id, with
 * its short description. Built from the folder names and `describe` alone — never from a quest's journals or todos —
 * so it is at hand at once.
 */
export function qaQuestChoices(all: readonly string[], workspace: readonly string[], describe: (quest: string) => string | undefined): QaQuestChoice[] {
    const listed = new Set(workspace);
    const byId = (a: string, b: string): number => a.localeCompare(b);
    const ordered = [...all.filter((q) => listed.has(q)).sort(byId), ...all.filter((q) => !listed.has(q)).sort(byId)];
    return ordered.map((id) => ({ id, description: describe(id) ?? '', workspace: listed.has(id) }));
}
