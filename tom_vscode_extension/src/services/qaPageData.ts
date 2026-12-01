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
 * - Decisions: the todos with decisions of the quest's live `todos*.todo.yaml`
 *   files, one section per todo (managers/questTodoManager.ts).
 * - The read marker: `<global storage>/qa-read/<key of the _ai folder>.json`
 *   (services/userAnswersStore.ts qaReadMarkerFile), beside the answer store:
 *   per machine, outside git.
 */

import * as fs from 'fs';
import * as path from 'path';

import { WsPaths } from '../utils/workspacePaths';
import { hostSlugOf } from '../utils/hostSlug';
import { writeFileAtomic } from '../utils/atomicWrite';
import { listQuestIds, listTodoFiles, readTodoFile } from '../managers/questTodoManager';
import { readAnswers, type UserAnswer } from '../utils/userAnswers';
import {
    decisionTodosOf, markShown, newCount, normaliseQaMarker, questionEntries, questsOfFilter, sortDecisionTodos, tabOfEntry, trailItem,
    type QaDecisionTodo, type QaFilter, type QaLiveAsk, type QaQuestionEntry, type QaReadMarker, type QaTab, type QaTrailInfo,
} from '../utils/qaView';
import { readQaTrail } from '../utils/qaTrail';
import type { QaItem } from '../utils/qaJournal';
import { readQaItems } from './qaJournal';
import { answersDir, qaReadMarkerFile } from './userAnswersStore';
import { windowWorkspaceQuests } from './aiWorkspaceLive';

/** The quests a filter shows in this window. */
export function filterQuests(filter: QaFilter): string[] {
    const all = listQuestIds();
    let workspace: string[] = [];
    if (filter.scope === 'workspace') {
        try { workspace = windowWorkspaceQuests()?.quests ?? all; } catch { workspace = all; }
    }
    return questsOfFilter(filter, WsPaths.getWorkspaceQuestId(), workspace, all);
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

/** The Questions and Answers tabs' entries of the quests: the journals, the trail, this machine's answers, the asks open now. */
export function readQuestionEntries(quests: readonly string[]): QaQuestionEntry[] {
    let live: QaLiveAsk[] = [];
    try { live = liveAsksSource(); } catch { live = []; }
    return questionEntries(readJournalItems(quests), readStoredAnswers(), quests, hostSlugOf(), { live, trail: readTrailInfo(quests) });
}

/** The Decisions tab's todos of the quests: every todo with decisions in their live todo files, the waiting ones first. */
export function readDecisionTodos(quests: readonly string[]): QaDecisionTodo[] {
    const out: QaDecisionTodo[] = [];
    for (const quest of quests) {
        const folder = WsPaths.ai('quests', quest);
        if (!folder) { continue; }
        for (const file of listTodoFiles(quest, { showNormalFiles: true, showArchiveFiles: false })) {
            if (!file.startsWith('todos')) { continue; }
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

/** The "new" counters of the tabs for the quests (the entry points show them for the window's quest). */
export function qaNewCounts(quests: readonly string[], marker: QaReadMarker = readQaMarker()): { questions: number; answers: number; decisions: number } {
    const entries = readQuestionEntries(quests);
    return {
        questions: newCount(entries.filter((e) => tabOfEntry(e) === 'questions'), 'questions', marker),
        answers: newCount(entries.filter((e) => tabOfEntry(e) === 'answers'), 'answers', marker),
        decisions: newCount(readDecisionTodos(quests), 'decisions', marker),
    };
}
