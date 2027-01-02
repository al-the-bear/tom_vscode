/**
 * What the Q&A page (handlers/qaPanel-handler.ts) and its entry points show,
 * read from disk: the entries of both tabs for a filter (utils/qaView.ts), the
 * per-machine read marker and the "new" counters.
 *
 * - Questions and Answers: every host's Q&A journal of each quest
 *   (services/qaJournal.ts readQaItems), the quest's Q&A trail
 *   (utils/qaTrail.ts: the todo of each entry, and records no journal holds),
 *   this machine's answer store (utils/userAnswers.ts) and the asks open now
 *   in any window of this machine ({@link setLiveAsksSource}).
 * - Decisions: the todos waiting in decision-needed of the quest's live
 *   `todos*.todo.yaml` files, one section per todo (managers/questTodoManager.ts),
 *   the skipped ones left out until the queue is held on them.
 * - The read marker: `<global storage>/qa-read/<key of the _ai folder>.json`
 *   (services/userAnswersStore.ts qaReadMarkerFile), beside the answer store:
 *   per machine, outside git.
 * - The dismissals beside it (`<key>.dismissed.json`, qaDismissalsFile): the
 *   entries deleted from the Questions and Answers tabs (the journals keep
 *   them; this machine no longer lists them) and the decisions skipped.
 */

import { listSuggestedTodos } from '../managers/suggestedTodoStore';
import * as fs from 'fs';
import * as path from 'path';

import { WsPaths } from '../utils/workspacePaths';
import { hostSlugOf } from '../utils/hostSlug';
import { isNewAttention, listAttentionItems, readAttentionSeen } from './attentionStore';
import { writeFileAtomic } from '../utils/atomicWrite';
import { listQuestIds, listTodoFiles, readTodoFile } from '../managers/questTodoManager';
import { readAnswers, type UserAnswer } from '../utils/userAnswers';
import {
    decisionTodosOf, markShown, newCount, normaliseQaDismissals, normaliseQaMarker, openDecisionTodos, questionEntries, questsOfFilter,
    qaQuestChoices, sortDecisionTodos, tabOfEntry, trailItem, withoutRemoved,
    type QaDecisionTodo, type QaQuestChoice, type QaDismissals, type QaFilter, type QaLiveAsk, type QaQuestionEntry, type QaReadMarker, type QaTab, type QaTrailInfo,
} from '../utils/qaView';
import { readQaTrail } from '../utils/qaTrail';
import type { QaItem } from '../utils/qaJournal';
import { readQaItems } from './qaJournal';
import { answersDir, qaDismissalsFile, qaReadMarkerFile } from './userAnswersStore';
import { windowWorkspaceQuests } from './aiWorkspaceLive';
import { readQuestShortDescription } from '../utils/aiWorkspace';

/** The quests a filter shows in this window. */
export function filterQuests(filter: QaFilter): string[] {
    const all = listQuestIds();
    let workspace: string[] = [];
    if (filter.scope === 'workspace') {
        try { workspace = windowWorkspaceQuests()?.quests ?? all; } catch { workspace = all; }
    }
    return questsOfFilter(filter, WsPaths.getWorkspaceQuestId(), workspace, all);
}

/** How long the Selected quests pick list is kept before it is read again (a new quest shows within it). */
const QUEST_CHOICES_TTL_MS = 30_000;
let questChoicesCache: { at: number; key: string; choices: QaQuestChoice[] } | undefined;

/**
 * The Selected quests pick list (vscimpb208): every quest folder with its short description, the workspace's quests
 * first (utils/qaView.ts qaQuestChoices). Only the folder listing, the workspace's list and each quest's
 * `short_description.<quest>.md` are read — no journal, no todo — and the result is kept for a while, so the page has it
 * with every state and opens the list at once.
 */
export function qaQuestChoiceList(now = Date.now()): QaQuestChoice[] {
    // Keyed on the folder listing (a new or removed quest shows at once); the workspace's quests and the descriptions
    // are read on a miss only, and again after the cache's time.
    const all = listQuestIds();
    const key = all.join(',');
    if (questChoicesCache && questChoicesCache.key === key && now - questChoicesCache.at < QUEST_CHOICES_TTL_MS) { return questChoicesCache.choices; }
    let workspace: string[] = [];
    try { workspace = windowWorkspaceQuests()?.quests ?? []; } catch { workspace = []; }
    const questsDir = WsPaths.ai('quests');
    const describe = (quest: string): string | undefined => {
        if (!questsDir) { return undefined; }
        const text = readQuestShortDescription(questsDir, quest);
        return text ? text.replace(/\s+/g, ' ').trim().slice(0, 200) : undefined;
    };
    const choices = qaQuestChoices(all, workspace, describe);
    questChoicesCache = { at: now, key, choices };
    return choices;
}

/** The journal items of the quests. */
export function readJournalItems(quests: readonly string[]): QaItem[] {
    const out: QaItem[] = [];
    for (const quest of quests) {
        const folder = WsPaths.ai('quests', quest);
        if (folder) { out.push(...readQaItems(folder, quest)); }
    }
    return out;
}

/** This machine's stored answers. */
export function readStoredAnswers(): UserAnswer[] {
    const dir = answersDir();
    return dir ? readAnswers(dir) : [];
}

/** The Q&A trail of the quests: the todo of each record, and the record itself for one no journal holds. */
export function readTrailInfo(quests: readonly string[]): QaTrailInfo[] {
    const out: QaTrailInfo[] = [];
    for (const quest of quests) {
        const folder = WsPaths.ai('quests', quest);
        if (!folder) { continue; }
        try {
            for (const r of readQaTrail(folder)) {
                out.push({ id: r.id, quest, kind: r.kind, ...(r.todo ? { todo: r.todo } : {}), item: trailItem({ ...r, quest }) });
            }
        } catch { /* an unreadable trail shows nothing */ }
    }
    return out;
}

/** The asks open now (the Q&A editor sets the source: this window's and every other window's of this machine). */
let liveAsksSource: () => QaLiveAsk[] = () => [];

/** Set where the open asks come from (activation; tests). */
export function setLiveAsksSource(source: (() => QaLiveAsk[]) | undefined): void {
    liveAsksSource = source ?? (() => []);
}

/** The decision todos a queue is held on now (`<quest>|<todo id>`): a skipped one is listed again. */
let heldDecisionsSource: () => string[] = () => [];

/** Set where the held decision todos come from (activation: this window's queue; tests). */
export function setHeldDecisionsSource(source: (() => string[]) | undefined): void {
    heldDecisionsSource = source ?? (() => []);
}

/** The Questions and Answers tabs' entries of the quests: the journals, the trail, this machine's answers, the asks open now; the deleted ones left out. */
export function readQuestionEntries(quests: readonly string[]): QaQuestionEntry[] {
    let live: QaLiveAsk[] = [];
    try { live = liveAsksSource(); } catch { live = []; }
    const entries = questionEntries(readJournalItems(quests), readStoredAnswers(), quests, hostSlugOf(), { live, trail: readTrailInfo(quests) });
    return withoutRemoved(entries, readQaDismissals().removed);
}

/** The Decisions tab's todos of the quests: the todos waiting in decision-needed, the skipped ones left out unless a queue is held on them. */
export function readDecisionTodos(quests: readonly string[]): QaDecisionTodo[] {
    let held: string[] = [];
    try { held = heldDecisionsSource(); } catch { held = []; }
    return openDecisionTodos(readAllDecisionTodos(quests), readQaDismissals().skipped, new Set(held));
}

/**
 * Every todo with decisions in the quests' live todo files, the waiting ones first: every `*.todo.yaml` of the quest
 * folder — its own file, topic files, the session todo files — but the `-archived` / `-deleted` siblings and the
 * suggestion stores, the one scope of the todo panel and tomAi_listQuestTodos (`listTodoFiles`, qadecall1). Each todo
 * keeps the file it is in (`_sourceFile`); a reference entry holds no decisions of its own: its record's quest lists it.
 */
function readAllDecisionTodos(quests: readonly string[]): QaDecisionTodo[] {
    const out: QaDecisionTodo[] = [];
    for (const quest of quests) {
        const folder = WsPaths.ai('quests', quest);
        if (!folder) { continue; }
        for (const file of listTodoFiles(quest, { showNormalFiles: true, showArchiveFiles: false, showDeletedFiles: false, showSuggestedFiles: false })) {
            try {
                out.push(...decisionTodosOf(quest, readTodoFile(path.join(folder, file)).map((t) => ({ ...t, _sourceFile: file }))));
            } catch { /* an unreadable file shows nothing */ }
        }
    }
    return sortDecisionTodos(out);
}

/** This machine's read marker. */
export function readQaMarker(): QaReadMarker {
    const file = qaReadMarkerFile();
    if (!file) { return {}; }
    try { return normaliseQaMarker(JSON.parse(fs.readFileSync(file, 'utf-8'))); } catch { return {}; }
}

/** This machine's dismissals: the entries deleted from the page, the decisions skipped. */
export function readQaDismissals(): QaDismissals {
    const file = qaDismissalsFile();
    if (!file) { return normaliseQaDismissals(undefined); }
    try { return normaliseQaDismissals(JSON.parse(fs.readFileSync(file, 'utf-8'))); } catch { return normaliseQaDismissals(undefined); }
}

/** Change this machine's dismissals with `change`; false when there is no store (before activation, no `_ai`). */
function updateQaDismissals(change: (d: QaDismissals) => boolean): boolean {
    const file = qaDismissalsFile();
    if (!file) { return false; }
    const d = readQaDismissals();
    if (!change(d)) { return true; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeFileAtomic(file, `${JSON.stringify(d, null, 2)}\n`);
    return true;
}

/** Delete entries `keys` from the Questions and Answers tabs of this machine (the journals keep them). */
export function removeQaEntries(keys: readonly string[], now: number = Date.now()): boolean {
    return updateQaDismissals((d) => {
        const fresh = keys.filter((k) => d.removed[k] === undefined);
        for (const k of fresh) { d.removed[k] = now; }
        return fresh.length > 0;
    });
}

/** Skip decision todo `key` (`<quest>|<todo id>`): it leaves the Decisions tab, the todo stays as it is. */
export function skipDecisionTodo(key: string, now: number = Date.now()): boolean {
    return updateQaDismissals((d) => {
        if (d.skipped[key] !== undefined) { return false; }
        d.skipped[key] = now;
        return true;
    });
}

/** The decision todos `keys` are skipped no longer (the queue is held on them); answers the ones that were. */
export function unskipDecisionTodos(keys: readonly string[]): string[] {
    const was: string[] = [];
    updateQaDismissals((d) => {
        for (const k of keys) {
            if (d.skipped[k] !== undefined) { delete d.skipped[k]; was.push(k); }
        }
        return was.length > 0;
    });
    return was;
}

/** Mark the entries of `tab` shown: the marker moves up to the newest of each quest. */
export function markTabShown(tab: QaTab, entries: ReadonlyArray<QaQuestionEntry | QaDecisionTodo>): void {
    const file = qaReadMarkerFile();
    if (!file || !entries.length) { return; }
    const before = readQaMarker();
    const after = markShown(before, entries, tab);
    if (JSON.stringify(before) === JSON.stringify(after)) { return; }
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        writeFileAtomic(file, `${JSON.stringify(after, null, 2)}\n`);
    } catch { /* the marker is a convenience */ }
}

/**
 * The "new" counters of the tabs for the quests (the entry points show them for the window's quest), the open
 * suggested todos (sugtodos1: each waits for the user, read or not) and the machine's new Needs-attention items
 * (needattn1: of every quest and script).
 */
export function qaNewCounts(quests: readonly string[], marker: QaReadMarker = readQaMarker()): { questions: number; answers: number; decisions: number; suggested: number; attention: number } {
    const entries = readQuestionEntries(quests);
    let suggested = 0;
    try { suggested = listSuggestedTodos(quests, 'open').length; } catch { suggested = 0; }
    let attention = 0;
    // The Needs attention tab's new items: the notify ones (a waiting item is a question, needattn4).
    try { const seen = readAttentionSeen(); attention = listAttentionItems().filter((e) => e.item.mode !== 'wait' && isNewAttention(e.item, seen)).length; } catch { attention = 0; }
    return {
        questions: newCount(entries.filter((e) => tabOfEntry(e) === 'questions'), 'questions', marker),
        answers: newCount(entries.filter((e) => tabOfEntry(e) === 'answers'), 'answers', marker),
        decisions: newCount(readDecisionTodos(quests), 'decisions', marker),
        suggested,
        attention,
    };
}
