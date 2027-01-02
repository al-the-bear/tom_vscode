/**
 * The Q&A editor (`@T: Questions and Answers`, `tomAi.showQuestionsAndAnswers`;
 * `tomAi.showAnswers` is its alias): an editor-area page with three tabs over
 * the quests a filter picks (the window's quest, the workspace's quests, all
 * quests, or quests the user selects), each with the list on the left, the
 * entry on the right and a search (vscimpb186):
 *
 * - **Questions** — the asks: the ones open now in any window of this machine
 *   first (answered right here: a question or picker with the queue editor's
 *   ask panel, through the request channel for another window's; an MD Browser
 *   ask brought to the front where it waits), then the answered ones from the
 *   journals and the Q&A trail, and the process decisions; newest first, each
 *   with its run and the todo its item ran. An answered question offers Send
 *   prompt / Give me more details to revise it.
 * - **Answers** — the answers of tomAi_answerUser, unread first: their question
 *   blocks, Send prompt and Give me more details (queued into the answer's
 *   quest and run), the suggested prompts and todos.
 *
 * Both lists carry **Delete read** and **Delete all** (asked first): the
 * entries the tab lists now (filter and search) leave the page on this
 * machine (services/qaPageData.ts, the dismissals beside the read marker) and
 * their stored answers leave the answer store; an ask still open stays, and
 * the Q&A journals keep every entry. Read is: an answered question and a
 * process decision always, a stored answer once read, anything else once the
 * read marker passed it. A stored answer's own **Delete** takes it off the
 * same way. A stored answer shows its suggested todos (**Add todo** creates
 * the record through the todo tool's own create with the answering agent's
 * `filed_by`) and prompts (**Copy** puts one on the clipboard). Every answer
 * given shows its question blocks (utils/answerPrompts.ts: the options as
 * buttons, the agent's answer marked, a text field each), a field for the
 * user's words, **Send prompt** and **Give me more details**: each fills its
 * template (`answer-tool-template`, `answer-more-details`) and queues it into
 * the answer's run — this window's queue for its own quest, the other quest's
 * window inbox otherwise (tomAi_sendItemToQuest's delivery).
 *
 * - **Decisions** (peqa1) — one foldable section per todo waiting in
 *   `decision-needed` in the quests' live todo files: what is left to answer.
 *   The todo's id, title, description summary, description and work
 *   analysis, then each decision with a field (option letters as buttons).
 *   An answer is written as the user types ({@link writeTodoDecision}: the
 *   decision only, never the status). **Reset todo / Answer done**
 *   ({@link releaseTodoDecisions}, questTodoManager.releaseDecisions) sets
 *   `not-started`, or `group` for a group todo, and the todo leaves the list
 *   at once; **Skip** ({@link skipTodoDecisions}) takes it off the list and
 *   leaves the todo as it is — it is back once a queue of this machine stops
 *   at it; **Delete todo** ({@link deleteDecisionTodo}, asked first) moves it
 *   to its file's `-deleted` sibling.
 *
 * - **Needs attention** (needattn1, handlers/qaAttention.ts) — what the user
 *   must act on, from every source of this machine: the machine-wide store
 *   `~/.tom/attention/` (services/attentionStore.ts) that scripts and
 *   tomAi_needsAttention write. Each item with its title, source, text and
 *   action buttons (`attentionAction` {id, action}) and Dismiss
 *   (`attentionDismiss` {id}); its new items counted from the store's own read
 *   marker. A new item is an `attention` event of USER NOTIFICATIONS
 *   (services/attentionNotices.ts, followed from activation).
 *
 * - **NA Archive** and **TODO Archive** (relevt2, utils/qaArchive.ts) — a
 *   Needs attention item (`archiveAttention` {id}) or a suggested todo
 *   (`archiveSuggested` {key}) moved there with a reminder picked from the
 *   list (1 h … 4 weeks, or none); each archive lists no reminder first, then
 *   the next reminder first, with Restore and Change reminder
 *   (`restoreArchived` / `changeReminder` {tab, key}). At the reminder the
 *   entry is back on its tab (services/qaArchiveReminders.ts, every window,
 *   whether the editor is open or not) and USER NOTIFICATIONS says so. An
 *   archived entry's rows are the live tabs' own (qaarcfull1), so each keeps
 *   every action, handled by the same messages; one that ends the entry takes
 *   its archive mark with it (the stores drop it on close, add and dismiss).
 *
 * Each tab counts its new entries from this machine's read marker
 * (services/qaPageData.ts); showing a tab marks its entries read. The page
 * follows the journals, the todo files and the answer store as they change
 * (`fs.watch`). A stored answer of this window goes to the notification log
 * as an `answer` event, which USER NOTIFICATIONS opens here.
 *
 * Each page is a {@link QaPageSession} on a page host (utils/pageHost.ts):
 * the editor panel on the webview page host, and every remote page of
 * `qaPanel` (the idea remote_control, part-qa; {@link registerQaPanelRemote})
 * on the remote page host — its allow-list, its URL parameters and its remote
 * state in utils/qaRemoteView.ts. A change of the stores is posted to every
 * page; on a remote page the outcomes are told, confirmations asked and the
 * pickers of Add todo, File into group and Send prompt shown through its host.
 */

import { PageTextAsks } from './pageTextAsk';
import { attachReloadBanner, handleReloadBannerMessage } from './reloadRound-handler';
import { handleFileLinkMessage, linkAnswerFiles } from '../services/answerFileLinksLive';
import { toolLog } from '../utils/toolLog';
import { handleRevealTodoMessage } from './handler_shared';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { stringify as stringifyYaml } from 'yaml';

import { bridgeLog, getExtensionPath, reportException } from './handler_shared.js';
import { loadWebviewHtml } from '../utils/webviewLoader';
import { instrumentWebviewMessages } from '../utils/webviewMessageInstrumentation';
import { debugLog } from '../utils/debugLogger';
import { renderQuestLogMarkdown } from '../utils/questLogMarkdown';
import {
    ANSWERS_WARN_LIMIT, answerFilePath, ANSWER_CLEANUP_LABELS, cleanupIds, countAnswers, deleteAnswers, markAnswerRead, markTodoAdded, readAnswer, readAnswers,
    type AnswerCleanup, type UserAnswer,
} from '../utils/userAnswers';
import { answersDir, onAnswerStored, qaDismissalsFile } from '../services/userAnswersStore';
import { emitNotifications, type NotificationDraft } from '../services/notificationLog';
import {
    addRecordOf, archiveSuggestedTodo, dismissSuggestedTodo, listSuggestedTodos, markSuggestionAdded, restoreSuggestedTodo, suggestionFilePath, type SuggestedTodoEntry,
} from '../managers/suggestedTodoStore';
import { archiveMark, compareArchived, REMINDER_CHOICES, reminderChoice, type ReminderChoice } from '../utils/qaArchive';
import { startQaArchiveReminders, type QaArchiveReminders } from '../services/qaArchiveReminders';
import { liveAddProblem } from '../tools/suggested-todo-tools';
import { addTodoWithPickers, type AddTodoResult } from './todoAddFlow';
import { pickPromptTarget, queuePromptInQuest, type PromptTarget, type RunSessionChoice } from './queueTargetPicker';
import { attentionArchiveRows, attentionNewCount, attentionRows, attentionWaitAsks, dismissAttentionItem, markAttentionRowsShown, performAttentionAction } from './qaAttention';
import { archiveAttentionItem, attentionAnswersDir, attentionClosedDir, attentionItemsDir, readAttentionEntry, restoreAttentionItem } from '../services/attentionStore';
import { watchAttentionStore } from '../services/attentionNotices';
import { BUILT_IN_ACTION_PREFIX, entryActionView, type EntryActionSet } from '../utils/entryActions';
import { answerSuggestionActionSet, decisionEntryActionSet, decisionItemActionSet, questionEntryActionSet, suggestionEntryActionSet } from '../utils/qaEntryActionSets';
import { addedOutcome, entryActionPorts, performEntryAction, type EntryActionContext, type EntryActionOutcome } from './entryActionRunner';
import { PromptQueueManager, resolveTemplateString } from '../managers/promptQueueManager';
import {
    ANSWER_MORE_DETAILS_TEMPLATE_ID, ANSWER_TOOL_TEMPLATE_ID, answerPromptText, answerQuestionBlocks, normalisePicks,
    type AnswerPromptKind, type AnswerPromptSource,
} from '../utils/answerPrompts';
import { WsPaths } from '../utils/workspacePaths';
import { deleteTodos, findTodoById, listQuestIds } from '../managers/questTodoManager';
import {
    DEFAULT_QA_FILTER, restoredQaView, type QaStoredView, entriesToDelete, isNewEntry, isOpenEntry, matchesDecisionSearch, newCount, normaliseQaFilter, normaliseQaTab, qaFilterLabel, tabEntries,
    type QaDecisionTodo, type QaFilter, type QaQuestionEntry, type QaTab,
} from '../utils/qaView';
import {
    filterQuests, markTabShown, readDecisionTodos, readQaMarker, readQuestionEntries, removeQaEntries, setHeldDecisionsSource, setLiveAsksSource,
    qaQuestChoiceList, unskipDecisionTodos,
} from '../services/qaPageData';
import { collectLiveAsks } from '../services/qaLiveAsks';
import { userInteractions } from '../services/userInteractions';
import { allLivePickers, onLivePickersChange } from '../services/livePickers';
import { listWindowInteractions, windowRequestsOwnWindow } from '../services/windowRequests';
import { answerRowAsk, revealRowMdAsk } from '../services/inlineAnswers';
import { loadAllWindowStates } from '../services/windowState';
import { entryWindowLinks, type EntryWindowLink, type EntryWindowSpec, type WindowLinkContext } from '../utils/qaWindowLinks';
import { isWindowAlive } from '../utils/windowHeartbeat';
import { bringWindowToFront, entryFrontWindowResolver, handleBringToFrontMessage } from './windowFront';
import type { PageConfirmRequest, PageHost, PickerPort } from '../utils/pageHost';
import { createWebviewPageHost } from './webviewPageHost';
import { confirmOn, remoteOf, say } from './pageFeedback';
import { registerRemotePage } from './remoteBridge-handler';
import { remoteActionRuns } from './remoteActionRun';
import { fileLinkTarget } from '../utils/answerFileLinks';
import {
    QA_NAVIGATE_TYPES, QA_REMOTE_MESSAGES, qaNavigateUrl, qaPageStart, remoteStateAdditions, type QaNavigateDeps, type QaPageStart,
} from '../utils/qaRemoteView';

/** The Q&A editor's command; {@link SHOW_ANSWERS_COMMAND} stays as its alias. */
export const SHOW_QA_COMMAND = 'tomAi.showQuestionsAndAnswers';
export const SHOW_ANSWERS_COMMAND = 'tomAi.showAnswers';
/**
 * The editor's tab title: short, because macOS puts the active editor's title first in the window title and a long
 * one hides the workspace's name in Mission Control, the Dock and ⌘-Tab (rmcfollow11).
 */
const PAGE_TITLE = 'Q&A';

let panel: vscode.WebviewPanel | undefined;
let watchers: fs.FSWatcher[] = [];
let watchedKey = '';
let debounce: ReturnType<typeof setTimeout> | undefined;
/** The folders followed now, with which of their files count (vscimpb216: the stamp check reads the same). */
let watchedTargets: WatchTarget[] = [];
/** The stamp of the followed folders the page was last posted at; the visible page's check compares against it. */
let postedStamp = '';
let stampTimer: ReturnType<typeof setInterval> | undefined;
/** How often a visible page checks the followed folders itself (vscimpb216). */
let stampCheckMs = 5000;
/** When the over-limit warning was last shown (once an hour at most). */
let lastLimitWarning = 0;

/** A stored answer as the page shows it: the answer rendered, each suggested todo's record as YAML. */
export function answerDetail(a: UserAnswer): Record<string, unknown> {
    return {
        id: a.id,
        title: a.title,
        at: a.at,
        quest: a.quest,
        run: a.run,
        ...(a.session ? { session: a.session } : {}),
        ...(a.queueItemId ? { queueItemId: a.queueItemId } : {}),
        ...(a.question ? { question: a.question } : {}),
        answerHtml: renderQuestLogMarkdown(linkAnswerFiles(a.answer)),
        blocks: answerQuestionBlocks(a.answer),
        ...(a.filedBy?.todo ? { todo: a.filedBy.todo } : {}),
        prompts: a.suggestedPrompts.map((p) => ({ label: p.label, text: p.text })),
        todos: a.suggestedTodos.map((t) => ({
            quest: t.quest,
            ...(t.file ? { file: t.file } : {}),
            id: t.todo.id,
            title: typeof t.todo.title === 'string' ? t.todo.title : '',
            record: stringifyYaml(t.todo, { lineWidth: 0 }),
            ...(t.addedId ? { addedId: t.addedId } : {}),
        })),
    };
}

/**
 * A Questions-tab entry in the list. `front` resolves the window an open ask of another window waits in to the
 * window to bring to the front (a window reloaded since the ask: the live window of its quest; vscimpb208).
 */
function questionRow(e: QaQuestionEntry, isNew: boolean, front?: (windowId: string, quest?: string) => string): Record<string, unknown> {
    const i = e.item;
    return {
        key: e.key,
        kind: i.kind,
        time: i.time,
        host: i.host,
        quest: i.quest ?? '',
        title: i.title || i.tool || (i.kind === 'decision' ? 'Process decision' : 'Question'),
        ...(i.run ? { run: i.run } : {}),
        ...(e.todo ? { todo: e.todo } : {}),
        open: isOpenEntry(e),
        // A question with no answer whose ask is not open anywhere: its window went away.
        unanswered: i.kind === 'question' && !i.reply && !e.live,
        ...(e.live ? { liveKind: e.live.kind, liveId: e.live.id, otherWindow: e.live.windowId !== ownWindowId() } : {}),
        // The window to bring to the front for an ask waiting in another window (its `other window` link).
        ...(e.live && e.live.windowId !== ownWindowId() ? { frontWindow: front ? front(e.live.windowId, e.live.quest) : e.live.windowId } : {}),
        isNew,
        ...(e.stored ? { stored: true, unread: !e.stored.read } : {}),
    };
}

/** This window's id, as the request channel names it. */
function ownWindowId(): string {
    return windowRequestsOwnWindow() ?? `${vscode.env.sessionId.substring(0, 8)}_${vscode.env.machineId.substring(0, 8)}`;
}

/** Where an open ask waits, for the detail: this window or another (its quest). */
function liveDetail(e: QaQuestionEntry): Record<string, unknown> | undefined {
    const live = e.live;
    if (!live) { return undefined; }
    const mine = live.windowId === ownWindowId();
    return {
        live: {
            kind: live.kind, windowId: live.windowId, mine,
            // A waiting Needs-attention item is the machine's: answered here, whichever window shows it (needattn4).
            where: live.kind === 'attention' ? 'the Needs-attention store of this machine' : mine ? 'this window' : `the window of ${live.quest}`,
            // Another window's: the window to bring to the front (a reloaded one resolves to its quest's live window).
            ...(mine ? {} : { frontWindow: entryFrontWindowResolver(ownWindowId())(live.windowId, live.quest), quest: live.quest }),
        },
        // Its card (media/shared/interactionCards.js): the interaction as the retired user-input panel rendered it.
        interaction: {
            id: live.id, kind: live.kind, run: live.run, title: live.title, data: live.data, createdAt: live.createdAt,
            ...(live.session ? { session: live.session } : {}), ...(live.queueItemId ? { queueItemId: live.queueItemId } : {}),
        },
    };
}

/** The selected Questions-tab entry as the detail shows it. */
export function questionDetail(e: QaQuestionEntry): Record<string, unknown> {
    const i = e.item;
    const base = {
        key: e.key,
        kind: i.kind,
        title: i.title || i.tool || '',
        time: i.time,
        host: i.host,
        quest: i.quest ?? '',
        ...(i.session ? { session: i.session } : {}),
        ...(i.run ? { run: i.run } : {}),
        ...(i.queueItemId ? { queueItemId: i.queueItemId } : {}),
        ...(i.tool ? { tool: i.tool } : {}),
        ...(e.todo ? { todo: e.todo } : {}),
        ...(liveDetail(e) ?? {}),
        // Its buttons (qaactions1): the agent's, then the editor's own.
        actions: questionEntryActionSet(e).actions.map(entryActionView),
    };
    if (i.kind === 'answerGiven') {
        if (e.stored) { return { ...answerDetail(e.stored), ...base, stored: true }; }
        return {
            ...base,
            ...(i.userQuestion ? { question: i.userQuestion } : {}),
            answerHtml: renderQuestLogMarkdown(linkAnswerFiles(i.answer ?? '')),
            blocks: answerQuestionBlocks(i.answer ?? ''),
            promptLabels: i.suggestedPrompts ?? [],
            todoLabels: i.suggestedTodos ?? [],
        };
    }
    if (i.kind === 'decision') {
        return { ...base, detailsHtml: renderQuestLogMarkdown(i.details ?? '') };
    }
    return {
        ...base,
        questions: i.questions ?? [],
        choices: i.choices ?? [],
        reply: i.reply ? { text: i.reply.text, time: i.reply.time, host: i.reply.host, ...(i.reply.source ? { source: i.reply.source } : {}) } : null,
    };
}

/** This window's view of the machine's windows, for an entry's window links (qawinlink1). */
function liveWindowLinkContext(): WindowLinkContext {
    let states: ReturnType<typeof loadAllWindowStates> = [];
    try { states = loadAllWindowStates(); } catch { /* none readable: no window is open but this one */ }
    return { states, ownWindowId: ownWindowId(), ownQuest: WsPaths.getWorkspaceQuestId() || undefined, now: Date.now() };
}

/** A row with its window links (`windowLinks`, from its `windowSpec`), resolved against `ctx`. */
export function withWindowLinks(ctx: WindowLinkContext): <T extends { windowSpec?: EntryWindowSpec }>(row: T) => T & { windowLinks: EntryWindowLink[] } {
    return (row) => ({ ...row, windowLinks: row.windowSpec ? entryWindowLinks(row.windowSpec, ctx) : [] });
}

/** A Decisions-tab section: one todo with its main fields and its decisions (the texts rendered as Markdown). */
function decisionTodoView(t: QaDecisionTodo, isNew: boolean): Record<string, unknown> {
    return {
        key: t.key,
        quest: t.quest,
        todoId: t.todoId,
        title: t.title,
        status: t.status,
        isGroup: t.isGroup,
        descriptionSummary: t.descriptionSummary,
        descriptionHtml: t.description ? renderQuestLogMarkdown(t.description) : '',
        workAnalysisHtml: t.workAnalysis ? renderQuestLogMarkdown(t.workAnalysis) : '',
        decisions: t.decisions.map((d) => ({ ...d, neededHtml: d.needed ? renderQuestLogMarkdown(d.needed) : '', actions: (d.actions ?? []).map(entryActionView) })),
        waiting: t.waiting,
        editable: t.editable,
        time: t.time,
        isNew,
        actions: decisionEntryActionSet(t).actions.map(entryActionView),
        // Its window links (qawinlink1): its quest, and the quest that filed it when another.
        windowSpec: { concernsQuest: t.quest, ...(t.filedByQuest ? { fromQuest: t.filedByQuest } : {}) },
    };
}

/**
 * Why a suggested todo cannot be added as it is (sugcheck1): Add todo's own check on the record it will create; one
 * stored before the suggest check checked it this way can fail. Undefined when it can be added.
 */
function suggestionAddProblem(quest: string, entry: Pick<SuggestedTodoEntry, 'todo' | 'filedBy'>, file?: string): string | undefined {
    try { return liveAddProblem(quest, addRecordOf(entry), file); } catch (e) { return (e as Error).message; }
}

/**
 * A suggested todo Add todo cannot create as it is (sugcheck1): opened for editing instead of the pickers — the
 * suggestion file at its record, or the answer file holding it — with the reason. Then Add todo again. On a remote page
 * the reason is told: the file is fixed at the desk.
 */
async function openSuggestionForEditing(file: string, id: string, problem: string, host?: PageHost): Promise<void> {
    const remote = remoteOf(host);
    if (remote) { remote.notify('warning', `The suggested todo ${id} cannot be added as it is: ${problem} Fix it in ${path.basename(file)} at the desk, then Add todo again.`); return; }
    void vscode.window.showWarningMessage(`The suggested todo ${id} cannot be added as it is: ${problem} Fix it in the file opened, then Add todo again.`);
    try {
        const doc = await vscode.workspace.openTextDocument(file);
        const line = doc.getText().split('\n').findIndex((l) => l.includes(`id: ${id}`) || l.includes(`"id": "${id}"`));
        const at = new vscode.Position(Math.max(line, 0), 0);
        await vscode.window.showTextDocument(doc, { selection: new vscode.Range(at, at) });
    } catch (e) {
        void vscode.window.showErrorMessage(`The file ${file} could not be opened: ${(e as Error).message}`);
    }
}

/**
 * The Suggested todos tab (sugtodos1): every open suggestion of `quests` (managers/suggestedTodoStore.ts) and every
 * suggested todo of a stored answer for them not added yet, newest first; `query` narrows them (title, description,
 * id, quest, origin). Keys: `s|<quest>|<id>` for a suggestion, `a|<answer id>|<index>` for an answer's.
 */
const suggestionDescriptionHtml = (todo: Record<string, unknown>): string => (typeof todo.description === 'string' && todo.description ? renderQuestLogMarkdown(todo.description) : '');
const suggestionOriginOf = (filedBy?: Record<string, string>): Record<string, string> | undefined => (filedBy?.quest
    ? { quest: filedBy.quest, ...(filedBy.todo ? { todo: filedBy.todo } : {}), ...(filedBy.run ? { run: filedBy.run } : {}) } : undefined);

/** The row of stored suggestion `e`. */
function suggestionRow(e: SuggestedTodoEntry): Record<string, unknown> & { at: string } {
    const origin = suggestionOriginOf(e.filedBy);
    const addProblem = suggestionAddProblem(e.quest, e);
    return {
        key: `s|${e.quest}|${String(e.todo.id)}`, source: 'suggestion', quest: e.quest, id: String(e.todo.id),
        title: typeof e.todo.title === 'string' ? e.todo.title : '', descriptionHtml: suggestionDescriptionHtml(e.todo), at: e.at ?? '',
        ...(origin ? { origin } : {}), ...(e.reason ? { reason: e.reason } : {}), ...(addProblem ? { addProblem } : {}),
        ...(e.archive ? { archived: { ...e.archive } } : {}),
        actions: suggestionEntryActionSet(e).actions.map(entryActionView),
        // Its window links (qawinlink1): the quest that filed it, the quest it is suggested for.
        windowSpec: { ...(e.filedBy?.quest ? { fromQuest: e.filedBy.quest } : {}), concernsQuest: e.quest },
    };
}

/** Whether row `r` matches `query`: title, description, id, quest, origin, reason, answer title. */
function suggestionRowMatches(r: Record<string, unknown>, query: string): boolean {
    const q = query.trim().toLowerCase();
    return !q || [r.title, r.id, r.quest, r.descriptionHtml, JSON.stringify(r.origin ?? {}), r.reason, r.answerTitle]
        .some((v) => typeof v === 'string' && v.toLowerCase().includes(q));
}

/**
 * The TODO Archive tab (relevt2): the open suggestions of `quests` moved to the archive, no reminder first, then the
 * next reminder first; `query` narrows them as on the Suggested todos tab.
 */
export function suggestedArchiveRows(quests: readonly string[], query = ''): Array<Record<string, unknown>> {
    return listSuggestedTodos(quests, 'open')
        .filter((e) => !!e.archive)
        .sort((a, b) => compareArchived(a.archive!, b.archive!))
        .map(suggestionRow)
        .filter((r) => suggestionRowMatches(r, query));
}

export function suggestedRows(quests: readonly string[], query = ''): Array<Record<string, unknown>> {
    const rows: Array<Record<string, unknown> & { at: string }> = [];
    const descriptionHtml = suggestionDescriptionHtml;
    const originOf = suggestionOriginOf;
    // An archived suggestion is in the TODO Archive until its reminder (relevt2).
    for (const e of listSuggestedTodos(quests, 'open')) {
        if (!e.archive) { rows.push(suggestionRow(e)); }
    }
    const dir = answersDir();
    for (const a of dir ? readAnswers(dir) : []) {
        a.suggestedTodos.forEach((t, index) => {
            if (t.addedId || !quests.includes(t.quest)) { return; }
            const origin = originOf(a.filedBy) ?? { quest: a.quest, run: a.run };
            const addProblem = suggestionAddProblem(t.quest, { todo: t.todo, filedBy: a.filedBy }, t.file);
            rows.push({
                key: `a|${a.id}|${index}`, source: 'answer', quest: t.quest, id: String(t.todo.id),
                title: typeof t.todo.title === 'string' ? t.todo.title : '', descriptionHtml: descriptionHtml(t.todo), at: a.at,
                origin, answerId: a.id, answerTitle: a.title, ...(addProblem ? { addProblem } : {}),
                windowSpec: { fromQuest: origin.quest, concernsQuest: t.quest },
                actions: (answerSuggestionActionSet(a, index)?.actions ?? []).map(entryActionView),
            });
        });
    }
    return rows.filter((r) => suggestionRowMatches(r, query)).sort((x, y) => String(y.at).localeCompare(String(x.at)));
}

/** Every quest's entries (an open ask of any window, answered from the page whatever the filter shows). */
function allQuestionEntries(): QaQuestionEntry[] {
    return readQuestionEntries(filterQuests({ scope: 'all', selected: [] }));
}

/** The tab counts the page shows. */
type QaCounts = Record<'questions' | 'answers' | 'decisions' | 'suggested' | 'attention' | 'naArchive' | 'todoArchive', number>;

/**
 * One Q&A page: the editor panel at the desk, or a remote page (the idea remote_control, part-qa) — its tab, filter,
 * search and selection, its state and its messages, served through its page host. Every page reads the same stores;
 * what one page does is posted to every page.
 */
export class QaPageSession {
    tab: QaTab = 'questions';
    filter: QaFilter = { ...DEFAULT_QA_FILTER };
    /** The open ask to select next (the Waiting-for-you commands, USER NOTIFICATIONS, `?ask`): its interaction id. */
    selectedAskId: string | undefined;
    /**
     * An open ask the page was opened on (USER NOTIFICATIONS' Answer, the Waiting-for-you commands) whose quest the
     * filter does not show — another quest's window asked it: it stays listed while it is open, so it can be answered
     * (pefix8).
     */
    pinnedAskId: string | undefined;
    /** The search of the Questions and Answers tabs (any case, in titles, texts, answers, quest, run, todo). */
    search = '';
    /** The selected entry of the Questions tab (`<quest>|<id>`), or a stored answer's id until it is resolved. */
    selectedKey: string | undefined;
    /** The stored answer the user marked unread while it is in view: not read again until another selection. */
    heldUnread: string | undefined;

    /**
     * `host` the page's host (the desk's is set while its panel is open); `opts.active` whether the page has the focus
     * (its shown tab is read then; a remote page always), `opts.onState` what follows a post (the panel's title).
     */
    constructor(public host: PageHost | undefined, private readonly opts: {
        active?: () => boolean;
        onState?: (state: Record<string, unknown>) => void;
        /**
         * The desk's stored view (rmcfollow12): `load` what it kept, `save` the tab and filter when they change. A remote
         * page has none: it starts from its URL and never writes the desk's view.
         */
        view?: { load(): QaStoredView | undefined; save(view: QaStoredView): void };
    } = {}) {}

    /** Whether the page is shown on a remote device. */
    get remote(): boolean { return remoteOf(this.host) !== undefined; }

    /** Back to the defaults, or to the tab and filter the desk stored (a new window starts there). */
    reset(): void {
        this.tab = 'questions';
        this.filter = { ...DEFAULT_QA_FILTER };
        this.selectedKey = undefined;
        this.selectedAskId = undefined;
        this.pinnedAskId = undefined;
        this.heldUnread = undefined;
        this.restoreView();
    }

    /** The tab and filter the desk stored, when it stored them (a new panel, a panel restored after a reload). */
    restoreView(): void {
        const stored = this.opts.view?.load();
        if (!stored) { return; }
        this.tab = stored.tab;
        this.filter = stored.filter;
    }

    /** The tab and filter kept for the next panel of this window and quest (the desk only). */
    private saveView(): void {
        this.opts.view?.save({ tab: this.tab, filter: { ...this.filter, selected: [...this.filter.selected] } });
    }

    /** Start where a remote page's URL says (utils/qaRemoteView.ts `qaPageStart`). */
    start(start: QaPageStart): void {
        this.tab = start.tab;
        this.filter = start.filter;
        this.selectedAskId = start.askId;
        this.selectedKey = start.selectedKey;
    }

    /**
     * The filter's entries, plus the open ask the page was opened on when the filter leaves its quest out (pefix8): it
     * is listed — and kept while it is open — instead of the selection falling back to the tab's first entry (an
     * answered question of this quest, which read as "already answered").
     */
    private withPinnedAsk(entries: QaQuestionEntry[]): QaQuestionEntry[] {
        const askId = this.selectedAskId ?? this.pinnedAskId;
        if (!askId || entries.some((e) => e.live?.id === askId)) {
            if (askId && !this.selectedAskId) { this.pinnedAskId = undefined; }
            return entries;
        }
        const outside = allQuestionEntries().find((e) => e.live?.id === askId);
        if (!outside) {
            if (this.pinnedAskId === askId) { this.pinnedAskId = undefined; }
            return entries;
        }
        this.pinnedAskId = askId;
        return [...entries, outside];
    }

    /** The page's state for its tab and filter; the entries of the shown tab are marked read (unless `markRead` is false). */
    state(opts: { markRead?: boolean } = {}): Record<string, unknown> {
        const { tab, filter, search } = this;
        const quests = filterQuests(filter);
        const entries = this.withPinnedAsk(readQuestionEntries(quests));
        const questions = tabEntries(entries, 'questions', search);
        const answers = tabEntries(entries, 'answers', search);
        const q = search.trim().toLowerCase();
        const decisions = readDecisionTodos(quests).filter((d) => !q || matchesDecisionSearch(d, q));
        const marker = readQaMarker();
        const counts: QaCounts = {
            questions: newCount(tabEntries(entries, 'questions'), 'questions', marker),
            answers: newCount(tabEntries(entries, 'answers'), 'answers', marker),
            decisions: newCount(decisions, 'decisions', marker),
            suggested: 0,
            attention: 0,
            naArchive: 0,
            todoArchive: 0,
        };
        const suggested = suggestedRows(quests, search);
        // Needs attention: the machine's open items, whatever the quest filter; new ones counted before the tab marks them read.
        const attention = attentionRows(search);
        counts.attention = attentionNewCount();
        // The tab counts its open suggestions (not the new ones): each waits for Add todo or Dismiss.
        counts.suggested = search.trim() ? suggestedRows(quests).length : suggested.length;
        // The archives (relevt2): what they hold, whatever the search shows.
        const naArchive = attentionArchiveRows(search);
        const todoArchive = suggestedArchiveRows(quests, search);
        counts.naArchive = search.trim() ? attentionArchiveRows().length : naArchive.length;
        counts.todoArchive = search.trim() ? suggestedArchiveRows(quests).length : todoArchive.length;
        // The selection: an open ask asked for by its id, the entry named (a key, or a stored answer's id), else the shown tab's first.
        if (this.selectedAskId) {
            const asked = entries.find((e) => e.live?.id === this.selectedAskId);
            if (asked) { this.selectedKey = asked.key; }
            this.selectedAskId = undefined;
        }
        const selectedKey = this.selectedKey;
        const inTab = tab === 'answers' ? answers : questions;
        const chosen = inTab.find((e) => e.key === selectedKey)
            ?? entries.find((e) => e.key === selectedKey && tabEntries([e], tab === 'answers' ? 'answers' : 'questions').length > 0)
            ?? inTab.find((e) => e.stored?.id === selectedKey)
            ?? inTab[0];
        const dir = answersDir();
        const stored = dir ? readAnswers(dir) : [];
        const front = entryFrontWindowResolver(ownWindowId());
        // The window links of the entries (qawinlink1), resolved once for the page.
        const links = withWindowLinks(liveWindowLinkContext());
        const selected = (tab === 'questions' || tab === 'answers') && chosen ? questionDetail(chosen) : null;
        const state = {
            type: 'state',
            tab,
            filter,
            currentQuest: WsPaths.getWorkspaceQuestId(),
            allQuests: listQuestIds(),
            // The Selected quests pick list (every quest with its short description, the workspace's first) and what the
            // filter line shows of a selection (vscimpb208): the page opens the list from these, without asking.
            questChoices: qaQuestChoiceList(),
            filterLabel: qaFilterLabel(filter),
            quests,
            counts,
            search,
            questions: questions.map((e) => questionRow(e, isNewEntry(e, 'questions', marker), front)),
            answers: answers.map((e) => questionRow(e, isNewEntry(e, 'answers', marker), front)),
            selected,
            // A decision todo named by the page's URL (`?todo`) is opened on the Decisions tab.
            ...(tab === 'decisions' && selectedKey && decisions.some((d) => d.key === selectedKey) ? { selectedDecision: selectedKey } : {}),
            decisions: decisions.map((e) => links(decisionTodoView(e, isNewEntry(e, 'decisions', marker)))),
            suggested: suggested.map(links),
            attention: attention.map(links),
            naArchive: naArchive.map(links),
            todoArchive: todoArchive.map(links),
            total: stored.length,
            unread: stored.filter((a) => !a.read).length,
            limit: ANSWERS_WARN_LIMIT,
            ...remoteStateAdditions(this.remote, selected, this.remote ? remoteActionRuns().views() : []),
        };
        if (opts.markRead !== false && tab === 'attention') { markAttentionRowsShown(attention); }
        if (opts.markRead !== false && (tab === 'questions' || tab === 'answers' || tab === 'decisions')) { markTabShown(tab, tab === 'questions' ? questions : tab === 'answers' ? answers : decisions); }
        return state;
    }

    /** Post the state to the page (nothing while it has no host); the followed folders follow the filter. */
    post(): void {
        const host = this.host;
        if (!host) { return; }
        try {
            const active = this.opts.active?.() ?? true;
            const state = this.state({ markRead: active });
            // The stored answer in view is read once the page has the focus (a page shown beside the user's work leaves it unread).
            const shown = state.selected as { key?: string; id?: string; stored?: boolean } | null;
            // A decision todo the URL named stays selected while it is listed.
            if (!state.selectedDecision) { this.selectedKey = shown?.key; }
            const dir = answersDir();
            if (dir && shown?.stored && shown.id && active && this.tab === 'answers' && shown.id !== this.heldUnread) {
                const before = readAnswer(dir, shown.id);
                if (before && !before.read) {
                    markAnswerRead(dir, shown.id);
                    state.answers = (state.answers as Array<Record<string, unknown>>).map((r) => (r.key === shown.key ? { ...r, unread: false } : r));
                    state.unread = Math.max(0, (state.unread as number) - 1);
                }
            }
            this.opts.onState?.(state);
            void host.post(state);
            rewatch();
            postedStamp = followedStamp(watchedTargets);
        } catch (error) {
            reportException('qa.post', error);
        }
    }

    /** Where a prompt goes, asked through this page's pickers (the remote's) or VS Code's. */
    private where = (quest: string, run: string, title: string, session?: string): Promise<PromptTarget | undefined> => answerPromptTarget.where(quest, run, title, session, remoteOf(this.host));

    /** After a change of the stores: every page posted, this one too when it is not among them (a page made on its own). */
    private refresh(): void {
        post();
        if (!sessions.has(this)) { this.post(); }
    }

    /** A message of the page (on the remote: one of its allow-list, utils/qaRemoteView.ts). */
    async onMessage(msg: Record<string, unknown>): Promise<void> {
        const host = this.host;
        try {
            // A todo id link: the todo in the @TOM TODO side panel (pefix6).
            if (handleRevealTodoMessage(msg)) { return; }
            // A file name of an answer (pefix9): *.md in the MD Browser, anything else in the editor.
            if (handleFileLinkMessage(msg)) { return; }
            // `open · other window` (vscimpb208): that window brought to the front, or a notice that it is gone. Only this
            // message waits for it: every other one is handled at once, as before.
            if (msg.type === 'bringToFront') { await handleBringToFrontMessage(msg); return; }
            if (INTERACTION_MESSAGES.includes(String(msg.type ?? ''))) {
                // A prompt button of an ask: where it is queued is asked here first (needattn2); cancelled, nothing is sent.
                if (typeof msg.promptIndex === 'number' && !(await withPromptTarget(msg, askPromptOrigin(String(msg.requestId ?? msg.id ?? '')), this.where))) { return; }
                const result = respondToInteraction(msg);
                if (!result.ok || result.message) {
                    say(host, result.ok ? 'status' : 'info', result.ok ? result.message! : result.message ?? 'The answer was not sent.');
                }
                soon();
                return;
            }
            const dir = answersDir();
            const id = typeof msg.id === 'string' ? msg.id : '';
            const index = typeof msg.index === 'number' ? msg.index : -1;
            switch (msg.type) {
                case 'ready': this.post(); return;
                case 'tab': this.tab = normaliseQaTab(msg.tab); this.saveView(); this.post(); return;
                case 'search': this.search = typeof msg.query === 'string' ? msg.query.slice(0, 200) : ''; this.post(); return;
                case 'answerAsk': {
                    // An open ask of any window answered here (the queue editor's ask panel's message).
                    const response = msg.response && typeof msg.response === 'object' ? msg.response as Record<string, unknown> : {};
                    const live = typeof msg.key === 'string' ? liveEntry(msg.key)?.live : undefined;
                    if (typeof response.promptIndex === 'number' && !(await withPromptTarget(response, live ? askPromptOrigin(live.id) : undefined, this.where))) { return; }
                    const result = answerLiveAsk(typeof msg.key === 'string' ? msg.key : '', response);
                    say(host, result.ok ? 'status' : 'warning', result.message);
                    soon();
                    return;
                }
                case 'showAsk': {
                    const result = await showLiveAsk(typeof msg.key === 'string' ? msg.key : '');
                    if (!result.ok || result.message) { say(host, result.ok ? 'info' : 'warning', result.message!); }
                    return;
                }
                case 'filter': this.filter = normaliseQaFilter(msg.filter); this.saveView(); this.post(); return;
                case 'select': this.selectedKey = typeof msg.key === 'string' ? msg.key : id; this.heldUnread = undefined; this.post(); return;
                case 'writeDecision': {
                    // As the user types (debounced in the page): the answer only, never the status.
                    const result = writeTodoDecision(String(msg.quest ?? ''), String(msg.todoId ?? ''), Number(msg.index), typeof msg.text === 'string' ? msg.text : '');
                    if (!result.ok) { say(host, 'warning', `The decision was not saved: ${result.error}`); this.post(); }
                    return;
                }
                case 'releaseDecisions': {
                    const result = releaseTodoDecisions(String(msg.quest ?? ''), String(msg.todoId ?? ''));
                    if (result.ok) {
                        say(host, 'status', result.changed ? `${String(msg.todoId)} is ${result.status} now.` : `${String(msg.todoId)} was not waiting for decisions.`);
                    } else {
                        say(host, 'error', result.error);
                        void host?.post({ type: 'decisionBack', key: `${String(msg.quest ?? '')}|${String(msg.todoId ?? '')}` });
                    }
                    this.refresh();
                    return;
                }
                case 'skipDecisions': {
                    const result = skipTodoDecisions(String(msg.quest ?? ''), String(msg.todoId ?? ''));
                    if (result.ok) {
                        say(host, 'status', `${String(msg.todoId)} skipped; it is back here when the queue stops at it.`);
                    } else {
                        say(host, 'error', result.error);
                        void host?.post({ type: 'decisionBack', key: `${String(msg.quest ?? '')}|${String(msg.todoId ?? '')}` });
                    }
                    this.refresh();
                    return;
                }
                case 'deleteTodo': {
                    const quest = String(msg.quest ?? '');
                    const todoId = String(msg.todoId ?? '');
                    if (!(await confirmOn(host, deleteTodoConfirmation(quest, todoId)))) { this.post(); return; }
                    const result = deleteDecisionTodo(quest, todoId);
                    if (result.ok) {
                        say(host, 'status', `${todoId} deleted (moved to ${result.file}).`);
                    } else {
                        say(host, 'error', `The todo was not deleted: ${result.error}`);
                    }
                    this.refresh();
                    return;
                }
                // Add todo, or Add and queue (`andQueue`, rmcfollow8).
                case 'addTodo': await addTodoOfAnswer(id, index, host, msg.andQueue === true); return;
                case 'addSuggested': {
                    // The Suggested todos tab: a suggestion (`s|<quest>|<id>`) or an answer's suggested todo (`a|<answer>|<index>`).
                    const [kind, a, b] = String(msg.key ?? '').split('|');
                    const andQueue = msg.andQueue === true;
                    if (kind === 's') { await addSuggestedTodoOfQuest(a, b, host, andQueue); } else if (kind === 'a') { await addTodoOfAnswer(a, Number(b), host, andQueue); }
                    return;
                }
                case 'dismissSuggested': await dismissSuggestion(String(msg.key ?? ''), host); return;
                // The archives (relevt2): an entry moved there with a reminder, restored, or its reminder changed.
                case 'archiveAttention': await archiveEntry('attention', String(msg.id ?? ''), host); this.refresh(); return;
                case 'archiveSuggested': await archiveEntry('suggestion', String(msg.key ?? ''), host); this.refresh(); return;
                case 'changeReminder': await archiveEntry(msg.tab === 'naArchive' ? 'attention' : 'suggestion', String(msg.key ?? ''), host); this.refresh(); return;
                case 'restoreArchived': restoreEntry(msg.tab === 'naArchive' ? 'attention' : 'suggestion', String(msg.key ?? ''), host); this.refresh(); return;
                case 'attentionAction': {
                    const r = await performAttentionAction(String(msg.id ?? ''), String(msg.action ?? ''), ownWindowId, host, { andQueue: msg.andQueue === true });
                    if (r.ok) { say(host, 'info', r.message); } else if (!r.cancelled) { say(host, 'warning', r.message); }
                    this.refresh();
                    return;
                }
                case 'entryAction': {
                    const r = await runQaEntryAction(String(msg.tab ?? ''), String(msg.key ?? ''), String(msg.action ?? ''), host, msg.andQueue === true);
                    if (r.ok) { say(host, 'info', r.message); } else if (!r.cancelled) { say(host, 'warning', r.message); }
                    this.refresh();
                    return;
                }
                case 'attentionStop': {
                    // Stop of a run started from a remote page: an interrupt, then a kill (handlers/remoteActionRun.ts).
                    if (!remoteActionRuns().stop(String(msg.id ?? ''))) { say(host, 'info', 'Nothing of this item runs any more.'); }
                    return;
                }
                case 'attentionDismiss': {
                    const r = dismissAttentionItem(String(msg.id ?? ''), ownWindowId);
                    if (!r.ok && r.message) { say(host, 'warning', r.message); }
                    this.refresh();
                    return;
                }
                case 'answerPrompt': {
                    const kind: AnswerPromptKind = msg.kind === 'details' ? 'details' : 'send';
                    const key = typeof msg.key === 'string' ? msg.key : '';
                    const result = await queueAnswerPrompt(kind, key, normalisePicks(msg.picks), typeof msg.userText === 'string' ? msg.userText : '', this);
                    // The card hears the outcome (qasend1): its buttons come back, a send shows its line and clears the words and picks.
                    void host?.post({ type: 'answerPromptResult', requestKey: key, cardKey: key, ok: result.ok, ...(result.ok ? { line: result.line, clear: true } : {}) });
                    if (result.ok) {
                        say(host, 'info', `${kind === 'send' ? 'Prompt' : 'Give me more details'} queued: ${result.where}.`);
                    } else if (!result.cancelled) {
                        say(host, 'error', `Nothing was queued: ${result.error}`);
                    }
                    return;
                }
                case 'sendSuggestedPrompt': {
                    const result = await sendSuggestedPrompt(id, index, host);
                    void host?.post({ type: 'answerPromptResult', requestKey: `suggested:${id}:${index}`, cardKey: typeof msg.key === 'string' ? msg.key : id, ok: result.ok, ...(result.ok ? { line: result.line } : {}) });
                    if (result.ok) {
                        say(host, 'info', `Prompt queued: ${result.where}.`);
                    } else if (!result.cancelled) {
                        say(host, 'error', `Nothing was queued: ${result.error}`);
                    }
                    return;
                }
                case 'copyPrompt': {
                    const prompt = dir ? readAnswer(dir, id)?.suggestedPrompts[index] : undefined;
                    if (!prompt) { return; }
                    await vscode.env.clipboard.writeText(prompt.text);
                    void vscode.window.showInformationMessage('Prompt copied. Send… queues it where you pick.');
                    return;
                }
                case 'copyRecord': {
                    const todo = dir ? readAnswer(dir, id)?.suggestedTodos[index] : undefined;
                    if (todo) { await vscode.env.clipboard.writeText(stringifyYaml(todo.todo, { lineWidth: 0 })); }
                    return;
                }
                case 'markUnread': if (dir) { markAnswerRead(dir, id, false); this.heldUnread = id; this.refresh(); } return;
                case 'delete': {
                    // A stored answer: it leaves the store and the page (the journal keeps its entry).
                    const entry = readQuestionEntries(filterQuests(this.filter)).find((e) => e.stored?.id === id || e.key === msg.key);
                    if (dir && id) { deleteAnswers(dir, [id]); }
                    if (entry && !entry.live) { removeQaEntries([entry.key]); }
                    this.refresh();
                    return;
                }
                case 'deleteRead': {
                    deleteTabEntries('read', msg.tab === 'answers' ? 'answers' : msg.tab === 'questions' ? 'questions' : undefined, this);
                    this.refresh();
                    return;
                }
                case 'deleteAll': {
                    const onTab = msg.tab === 'answers' ? 'answers' : msg.tab === 'questions' ? 'questions' : this.tab === 'answers' ? 'answers' : 'questions';
                    const count = entriesToDelete(tabEntries(readQuestionEntries(filterQuests(this.filter)), onTab, this.search), onTab, 'all', readQaMarker()).length;
                    if (!count) { return; }
                    const what = onTab === 'answers' ? 'answers' : 'questions';
                    const ok = await confirmOn(host, {
                        title: `Delete all ${count} ${what} listed?`,
                        text: `Read or not, they leave this page on this machine${onTab === 'answers' ? ' and its answer store' : ''}; an ask still open stays. The Q&A journals keep their entries.`,
                        confirmLabel: 'Delete all',
                    });
                    if (!ok) { return; }
                    deleteTabEntries('all', onTab, this);
                    this.refresh();
                    return;
                }
            }
        } catch (error) {
            reportException('qa.onMessage', error, { type: msg?.type });
            // A send that failed on the way still gives its card the buttons back (qasend1).
            const requestKey = msg?.type === 'answerPrompt' ? String(msg.key ?? '')
                : msg?.type === 'sendSuggestedPrompt' ? `suggested:${String(msg.id ?? '')}:${String(msg.index ?? '')}` : undefined;
            if (requestKey !== undefined) { void host?.post({ type: 'answerPromptResult', requestKey, cardKey: String(msg.key ?? msg.id ?? ''), ok: false }); }
        }
    }
}

/** Delete todo's confirmation (the Decisions tab). */
export function deleteTodoConfirmation(quest: string, todoId: string): PageConfirmRequest {
    return { title: `Delete todo ${todoId}?`, text: `It moves to the -deleted file of quest ${quest}, from where it can be restored.`, confirmLabel: 'Delete todo' };
}

/**
 * The tab title for `counts` with tab `shown` in view: `Q&A`, and one short count of what waits — the other tabs' new
 * entries (the shown tab is read now) and the open suggested todos — `Q&A (3)`; each tab names its own count.
 */
export function qaPanelTitle(counts: Omit<QaCounts, 'naArchive' | 'todoArchive'>, shown: string): string {
    const left = (['questions', 'answers', 'decisions', 'attention'] as const).filter((t) => t !== shown).reduce((n, t) => n + (counts[t] ?? 0), 0);
    const waiting = left + (counts.suggested ?? 0);
    return waiting ? `${PAGE_TITLE} (${waiting})` : PAGE_TITLE;
}

function updateTitle(state: Record<string, unknown>): void {
    if (!panel) { return; }
    panel.title = qaPanelTitle(state.counts as QaCounts, desk.tab);
}

/** The workspace state the desk's view is kept in (set at activation). */
let viewState: vscode.Memento | undefined;

/** The key of the desk's stored view: per window (workspace state) and quest. */
function viewKey(): string {
    return `tomAi.qaPage.view.${WsPaths.getWorkspaceQuestId() || 'default'}`;
}

/** The desk's stored view: its tab and filter (rmcfollow12), a filter of a quest that is gone back to the default. */
const DESK_VIEW = {
    load: (): QaStoredView | undefined => restoredQaView(viewState?.get(viewKey()), listQuestIds()),
    save: (view: QaStoredView): void => { void viewState?.update(viewKey(), view); },
};

/** The editor's page at the desk: its host is the panel's webview page host while the panel is open. */
const desk = new QaPageSession(undefined, { active: () => panel?.active === true, onState: updateTitle, view: DESK_VIEW });
/** Every page: the desk's and the remote pages open now. */
const sessions = new Set<QaPageSession>([desk]);

/** The pages shown now (the desk's while its panel is open, every remote page). */
function shownSessions(): QaPageSession[] {
    return [...sessions].filter((s) => s.host !== undefined);
}

/** The page's state at the desk (tests). */
export function qaState(opts: { markRead?: boolean } = {}): Record<string, unknown> {
    return desk.state(opts);
}

/** Post every page. */
function post(): void {
    for (const s of shownSessions()) { s.post(); }
}

function soon(): void {
    if (debounce) { clearTimeout(debounce); }
    debounce = setTimeout(() => { debounce = undefined; post(); }, 250);
}

/** A file whose change the page follows: a Q&A journal, a todo file. */
function followed(name: string | null | undefined): boolean {
    if (!name) { return true; }
    const n = String(name);
    return n.startsWith('qa.') || n.endsWith('.todo.yaml');
}

function closeWatchers(): void {
    for (const w of watchers) { try { w.close(); } catch { /* gone */ } }
    watchers = [];
    watchedKey = '';
    watchedTargets = [];
}

/** A folder the page follows, and which of its entries count (null: an event naming no file). */
interface WatchTarget { folder: string; accept: (name: string | null) => boolean }

/** The folders the page follows now: the answer store, the dismissals, the filter's quest folders, the attention store. */
function watchTargets(): WatchTarget[] {
    const out: WatchTarget[] = [];
    const dir = answersDir();
    if (dir) {
        try { fs.mkdirSync(dir, { recursive: true }); } catch { /* no store */ }
        out.push({ folder: dir, accept: () => true });
    }
    // The dismissals: another window of this machine unskips a decision its queue is held on.
    const dismissals = qaDismissalsFile();
    if (dismissals) {
        try { fs.mkdirSync(path.dirname(dismissals), { recursive: true }); } catch { /* no store */ }
        out.push({ folder: path.dirname(dismissals), accept: (name) => !name || name === path.basename(dismissals) });
    }
    const quests = new Set(shownSessions().flatMap((x) => filterQuests(x.filter)));
    for (const q of quests) {
        const folder = WsPaths.ai('quests', q);
        if (folder && fs.existsSync(folder)) { out.push({ folder, accept: followed }); }
    }
    // The Needs attention store (machine-wide): new, answered and closed items.
    for (const folder of [attentionItemsDir(), attentionAnswersDir(), attentionClosedDir()]) {
        try { fs.mkdirSync(folder, { recursive: true }); } catch { continue; }
        out.push({ folder, accept: (name) => !name || !name.startsWith('.') });
    }
    return out.filter((t) => fs.existsSync(t.folder));
}

/**
 * The followed folders' state as one string (vscimpb216): each folder's mtime (a file written by rename, added or
 * removed) and every counted file's mtime and size (a file rewritten in place). It differs whenever another window
 * wrote a store the page shows, whether or not a watcher saw it.
 */
export function followedStamp(targets: readonly WatchTarget[]): string {
    const parts: string[] = [];
    for (const t of targets) {
        try {
            parts.push(`${t.folder}@${fs.statSync(t.folder).mtimeMs}`);
            for (const name of fs.readdirSync(t.folder).sort()) {
                if (!t.accept(name)) { continue; }
                try { const st = fs.statSync(path.join(t.folder, name)); if (st.isFile()) { parts.push(`${name}:${st.mtimeMs}:${st.size}`); } } catch { /* gone meanwhile */ }
            }
        } catch {
            parts.push(`${t.folder}@-`);
        }
    }
    return parts.join('|');
}

/**
 * Follow the folders of {@link watchTargets} with `fs.watch` (again when they change: the filter, a quest folder made
 * since). A watcher that fails is logged and every watcher is made again (vscimpb216: one closed on its `error` used to
 * stay closed, the page then missing what other windows wrote).
 */
function rewatch(): void {
    const targets = watchTargets();
    const key = targets.map((t) => t.folder).join('|');
    if (key === watchedKey && watchers.length) { return; }
    closeWatchers();
    watchedKey = key;
    watchedTargets = targets;
    for (const t of targets) {
        try {
            const w = fs.watch(t.folder, (_e, name) => { if (t.accept(name ? String(name) : null)) { soon(); } });
            w.on('error', (error) => {
                debugLog(`[qa] watcher of ${t.folder} failed: ${(error as Error).message}; following the folders again`, 'WARN', 'qa');
                try { w.close(); } catch { /* gone */ }
                // Made again with the next post, which runs now: the page reads the stores as they are.
                watchedKey = '';
                soon();
            });
            // Following files never keeps the process alive by itself (a test that opened the editor can end).
            w.unref();
            watchers.push(w);
        } catch (error) {
            reportException('qa.watch', error);
        }
    }
}

/**
 * While the page is visible, compare the followed folders' stamp every few seconds and post when it moved
 * (vscimpb216): a store another window wrote reaches the page even when `fs.watch` dropped the event (FSEvents
 * coalesces and drops under load) or a watcher is gone. Hidden, nothing is read; becoming visible posts.
 */
function checkStamp(): void {
    if (!(panel?.visible || shownSessions().some((x) => x.remote)) || debounce) { return; }
    if (followedStamp(watchedTargets) !== postedStamp) { post(); }
}

function startStampCheck(): void {
    if (stampTimer) { return; }
    stampTimer = setInterval(checkStamp, stampCheckMs);
    stampTimer.unref?.();
}

function stopStampCheck(): void {
    if (stampTimer) { clearInterval(stampTimer); stampTimer = undefined; }
}

/** Tests: the stamp check's interval (undefined: the default), and a watcher lost without a word. */
export function setQaStampCheckForTests(ms: number | undefined): void {
    stampCheckMs = ms ?? 5000;
    stopStampCheck();
    if (shownSessions().length) { startStampCheck(); }
}
export function dropQaWatchersForTests(): void {
    for (const w of watchers) { try { w.close(); } catch { /* gone */ } }
}
export function failQaWatchersForTests(): void {
    for (const w of [...watchers]) { w.emit('error', new Error('test')); }
}

/**
 * Show the Q&A editor: on the Answers tab at stored answer `id` when given;
 * on the Questions tab at the open ask `askId` (its interaction id) when given.
 */
export function showAnswers(opts: { id?: string; askId?: string; preserveFocus?: boolean; tab?: QaTab; decision?: string } = {}): void {
    // A new panel starts on the tab and filter the desk kept (rmcfollow12); what the call names wins.
    if (!panel) { desk.restoreView(); }
    if (opts.id) { desk.selectedKey = opts.id; desk.heldUnread = undefined; desk.tab = 'answers'; }
    if (opts.askId) { desk.selectedAskId = opts.askId; desk.tab = 'questions'; }
    if (opts.tab) { desk.tab = opts.tab; }
    // A decision todo (`<quest>|<todo id>`, qmemorder1): the Decisions tab with it selected.
    if (opts.decision) { desk.selectedKey = opts.decision; desk.tab = 'decisions'; }
    if (panel) {
        try {
            // Its own editor group (`undefined`), brought to the front of it; with preserveFocus the cursor stays.
            panel.reveal(undefined, opts.preserveFocus ?? false);
            desk.post();
            return;
        } catch (err) {
            // A panel disposed without its dispose event: a new one is made below.
            toolLog(`[qa] Answers page could not be revealed (${(err as Error).message}); opening a new one`);
            panel = undefined;
        }
    }
    const created = vscode.window.createWebviewPanel(
        QA_VIEW_TYPE,
        PAGE_TITLE,
        { viewColumn: vscode.ViewColumn.Active, preserveFocus: opts.preserveFocus ?? false },
        { ...panelOptions(), retainContextWhenHidden: true },
    );
    bindPanel(created);
}

/** The editor's view type (its panel serializer restores it after a window reload). */
export const QA_VIEW_TYPE = 'tomAiAnswers';

/** The page's webview options: its scripts, the media folder and the codicons. */
function panelOptions(): vscode.WebviewOptions {
    const extPath = getExtensionPath();
    return { enableScripts: true, localResourceRoots: extPath ? [vscode.Uri.file(path.join(extPath, 'media')), vscode.Uri.file(path.join(extPath, 'node_modules', '@vscode', 'codicons', 'dist'))] : undefined };
}

/**
 * Make `created` the desk's panel: its messages, its page host, its page and the watchers — a new panel and one
 * VS Code restored after a window reload alike.
 */
function bindPanel(created: vscode.WebviewPanel): void {
    const extPath = getExtensionPath();
    panel = created;
    // Its messages go to the debug log, as the retired user-input panel's did (the asks are answered here now).
    instrumentWebviewMessages(created.webview, {
        source: 'tomAiAnswers',
        log: (line) => debugLog(`webview message: ${line}`, 'INFO', 'webview.message'),
        report: (where, error, details) => reportException(`webview:${where}`, error, details),
    });
    const host = createWebviewPageHost(created);
    // A multi-line text asked in the page itself, in a text area (qmtextarea1): the quest master's instruction.
    const textAsks = new PageTextAsks((m) => created.webview.postMessage(m));
    host.askText = (request) => textAsks.ask(request);
    desk.host = host;
    created.webview.onDidReceiveMessage((msg: Record<string, unknown>) => {
        if (textAsks.answer(msg) || handleReloadBannerMessage(msg)) { return; }
        void desk.onMessage(msg);
    });
    // The reload round's banner (reloadready1): drawn by media/shared/reloadBanner.js.
    const reloadBanner = attachReloadBanner((m) => host.post(m as never));
    // Shown again — active, or visible in another group — the page reads the stores as they are now (vscimpb216).
    created.onDidChangeViewState(() => { if (created.visible) { desk.post(); } });
    created.onDidDispose(() => {
        textAsks.cancelAll();
        reloadBanner.dispose();
        if (panel === created) { panel = undefined; }
        if (desk.host === host) { desk.host = undefined; }
        pagesClosed();
    });
    try {
        const codicons = extPath ? created.webview.asWebviewUri(vscode.Uri.file(path.join(extPath, 'node_modules', '@vscode', 'codicons', 'dist', 'codicon.css'))).toString() : '';
        created.webview.html = loadWebviewHtml(created.webview, 'qaPanel', { init: { codiconsUri: codicons } });
    } catch (err) {
        bridgeLog(`[qa] Failed to render the page: ${(err as Error).message}`, 'ERROR');
    }
    rewatch();
    startStampCheck();
}

/** A page closed: with none shown any more, nothing is followed. */
function pagesClosed(): void {
    if (shownSessions().length) { rewatch(); return; }
    closeWatchers();
    stopStampCheck();
    if (debounce) { clearTimeout(debounce); debounce = undefined; }
}

/** How the Answers page took a stored answer (vscimpb191): opened, brought forward from a background tab, or updated in view. */
export type StoredAnswerShown = 'opened' | 'revealed' | 'updated' | 'failed';

/**
 * This window stored `answer` (tomAi_answerUser, Agent SDK and MCP alike): USER NOTIFICATIONS gets its row, and the
 * Answers page comes forward on it without taking the focus — opened on it when there is none, brought to the front of
 * its editor group and moved to it when it is hidden (a background tab, an editor group not shown); a page in view is
 * updated, the new answer listed unread at the top while the selection stays on what the user reads. Each step stands alone (a failing notification does not keep the page closed) and every case
 * is written to Tom Tool Log, so a page that did not show leaves a trace. Answers how the page took it.
 */
export function showStoredAnswer(answer: UserAnswer): StoredAnswerShown {
    const what = `answer stored (${answer.id})`;
    try {
        emitNotifications([answerNotificationDraft(answer)]);
        toolLog(`[qa] ${what} → USER NOTIFICATIONS told`);
    } catch (err) {
        toolLog(`[qa] ${what} → USER NOTIFICATIONS failed: ${(err as Error).message}`);
    }
    const before = panel;
    const wasVisible = before?.visible === true;
    let shown: StoredAnswerShown;
    try {
        if (wasVisible) {
            // In view: updated, the new answer listed unread at the top; the selection stays on what the user reads.
            desk.post();
        } else {
            showAnswers({ id: answer.id, preserveFocus: true });
        }
        shown = !before || panel !== before ? 'opened' : wasVisible ? 'updated' : 'revealed';
        toolLog(`[qa] ${what} → Answers page ${shown === 'opened' ? 'opened on it' : shown === 'revealed' ? 'revealed (it was hidden) on it' : 'updated (in view; listed unread)'}`);
    } catch (err) {
        shown = 'failed';
        toolLog(`[qa] ${what} → Answers page could not be shown: ${(err as Error).message}`);
    }
    void warnWhenOverLimit();
    return shown;
}

/** Tell the user what Add todo did; with `andQueue` (Add and queue, rmcfollow8) the todo filed is queued first. */
async function reportAdded(result: AddTodoResult, host?: PageHost, andQueue = false, ctx: EntryActionContext = {}): Promise<void> {
    if (!result.ok && result.cancelled) { return; }
    const outcome = await addedOutcome(result, ctx, entryActionPorts(ownWindowId, host), andQueue);
    say(host, outcome.ok ? 'info' : 'error', outcome.message);
}

/**
 * Add suggested todo `index` of stored answer `id` (the Answers tab's and the Suggested todos tab's Add todo): the id
 * and placement pickers (handlers/todoAddFlow.ts), filed as the answering agent filed it, marked added in the answer.
 */
export async function addTodoOfAnswer(id: string, index: number, host?: PageHost, andQueue = false): Promise<AddTodoResult | undefined> {
    const dir = answersDir();
    if (!dir) { return undefined; }
    const answer = readAnswer(dir, id);
    const suggestion = answer?.suggestedTodos[index];
    if (!answer || !suggestion) { say(host, 'error', 'This answer or its suggested todo is no longer stored.'); return undefined; }
    if (suggestion.addedId) { say(host, 'info', `Already added as ${suggestion.addedId}.`); return undefined; }
    const problem = suggestionAddProblem(suggestion.quest, { todo: suggestion.todo, filedBy: answer.filedBy }, suggestion.file);
    if (problem) { await openSuggestionForEditing(answerFilePath(dir, id), String(suggestion.todo.id ?? ''), problem, host); return { ok: false, error: problem }; }
    const result = await addTodoWithPickers({ quest: suggestion.quest, todo: suggestion.todo, ...(suggestion.file ? { file: suggestion.file } : {}), ...(answer.filedBy ? { filedBy: answer.filedBy } : {}) }, undefined, remoteOf(host));
    if (result.ok) { markTodoAdded(dir, id, index, result.todoId); }
    await reportAdded(result, host, andQueue, { quest: answer.quest, run: answer.run });
    post();
    return result;
}

/** Add todo of open suggestion `id` of `quest`: the id and placement pickers, then the suggestion marked added. */
export async function addSuggestedTodoOfQuest(quest: string, id: string, host?: PageHost, andQueue = false): Promise<AddTodoResult | undefined> {
    const entry: SuggestedTodoEntry | undefined = listSuggestedTodos([quest], 'open').find((e) => e.todo.id === id);
    if (!entry) { say(host, 'error', `Quest ${quest} has no open suggestion ${id} any more.`); post(); return undefined; }
    const problem = suggestionAddProblem(quest, entry);
    if (problem) { await openSuggestionForEditing(suggestionFilePath(quest), id, problem, host); return { ok: false, error: problem }; }
    const result = await addTodoWithPickers({ quest, todo: entry.todo, ...(entry.filedBy ? { filedBy: entry.filedBy } : {}) }, undefined, remoteOf(host));
    if (result.ok) {
        const marked = markSuggestionAdded(quest, id, result.todoId);
        if (!marked.ok) { say(host, 'warning', `Todo ${result.todoId} was added, but the suggestion was not marked: ${marked.error}`); }
    }
    await reportAdded(result, host, andQueue, { quest, ...(entry.filedBy?.run ? { run: entry.filedBy.run } : {}) });
    post();
    return result;
}

/** Dismiss suggestion `key` of the Suggested todos tab, asking an optional reason first. */
export async function dismissSuggestion(key: string, host?: PageHost): Promise<boolean> {
    const [kind, a, b] = key.split('|');
    if (kind !== 's' || !a || !b) { return false; }
    const title = `Dismiss the suggested todo ${b} of ${a}`;
    const prompt = 'Why (optional; the suggesting agent can read it). It moves to the quest\'s todos-suggested-deleted file, recoverable.';
    const placeholder = 'e.g. already covered by another todo';
    const remote = remoteOf(host);
    const reason = remote
        ? await remote.input({ title, prompt, placeholder })
        : await vscode.window.showInputBox({ title, prompt, placeHolder: placeholder });
    if (reason === undefined) { return false; }
    const r = dismissSuggestedTodo(a, b, reason);
    if (!r.ok) { say(host, 'error', `Not dismissed: ${r.error}`); } else { say(host, 'status', `suggestion ${b} dismissed.`); }
    post();
    return r.ok;
}

/** The archives' reminders in this window (set at activation): looked at again after an archive of this window. */
let archiveReminders: QaArchiveReminders | undefined;

/** The reminder picker (relevt2): the choices in the user's order, on a remote page through its host. */
export async function pickReminder(host: PageHost | undefined, title: string): Promise<ReminderChoice | undefined> {
    const remote = remoteOf(host);
    if (remote) {
        const r = await remote.pick<string>({ title, placeholder: 'Show it again in …', items: REMINDER_CHOICES.map((c) => ({ label: c.label, value: c.id })) });
        return r?.value ? reminderChoice(r.value) : undefined;
    }
    const r = await vscode.window.showQuickPick(REMINDER_CHOICES.map((c) => ({ label: c.label, id: c.id })), { title, placeHolder: 'Show it again in …' });
    return r ? reminderChoice(r.id) : undefined;
}

/**
 * Move an entry to its archive with the reminder picked (relevt2): a Needs attention item by its id (`attention`), a
 * suggestion by its key `s|<quest>|<id>` (`suggestion`). An entry already there gets the new reminder (Change
 * reminder). Answers whether it was archived; a cancelled picker changes nothing.
 */
export async function archiveEntry(kind: 'attention' | 'suggestion', key: string, host?: PageHost, now: () => Date = () => new Date()): Promise<boolean> {
    let label = key;
    let quest = '';
    let id = key;
    if (kind === 'attention') {
        const e = readAttentionEntry(key);
        if (!e || e.closed || e.item.mode === 'wait') { say(host, 'warning', 'This item is no longer open.'); return false; }
        label = e.item.title;
    } else {
        const [k, a, b] = key.split('|');
        if (k !== 's' || !a || !b) { say(host, 'warning', 'Only a stored suggestion can be archived; an answer\'s suggested todo is added or left.'); return false; }
        [quest, id, label] = [a, b, b];
    }
    const choice = await pickReminder(host, `Archive: ${label}`);
    if (!choice) { return false; }
    const mark = archiveMark(choice, now());
    const ok = kind === 'attention' ? archiveAttentionItem(id, mark, now()) : archiveSuggestedTodo(quest, id, mark).ok;
    if (!ok) { say(host, 'error', `Not archived: ${label} is no longer open.`); return false; }
    const where = kind === 'attention' ? 'the NA Archive' : 'the TODO Archive';
    say(host, 'status', `${label}: in ${where}${mark.remindAt ? `, back ${new Date(mark.remindAt).toLocaleString()}` : ', no reminder'}.`);
    archiveReminders?.reschedule();
    post();
    return true;
}

/** Restore an archived entry to its tab now (relevt2). */
export function restoreEntry(kind: 'attention' | 'suggestion', key: string, host?: PageHost): boolean {
    let ok: boolean;
    if (kind === 'attention') {
        ok = restoreAttentionItem(key);
    } else {
        const [k, a, b] = key.split('|');
        ok = k === 's' && !!a && !!b && restoreSuggestedTodo(a, b).ok;
    }
    if (!ok) { say(host, 'warning', 'It is no longer in the archive.'); } else { say(host, 'status', kind === 'attention' ? 'Back in Needs attention.' : 'Back in Suggested todos.'); }
    archiveReminders?.reschedule();
    post();
    return ok;
}

/** What saving an answer to a todo decision did. */
export type SaveDecisionResult = { ok: true; status?: string } | { ok: false; error: string };

// The answers to a todo's decisions (write, Answer done, Skip) are shared with the todos page: services/todoDecisionAnswers.ts.
export { releaseTodoDecisions, skipTodoDecisions, writeTodoDecision } from '../services/todoDecisionAnswers';
import { releaseTodoDecisions, skipTodoDecisions, writeTodoDecision } from '../services/todoDecisionAnswers';

/**
 * Delete todo (the Decisions tab): todo `todoId` of quest `quest` moves to the `-deleted` sibling of its file
 * (recoverable, as tomAi_deleteQuestTodos does). A completed todo is refused: it is archived, not deleted.
 */
export function deleteDecisionTodo(quest: string, todoId: string): { ok: true; file: string } | { ok: false; error: string } {
    const todo = findTodoById(quest, todoId);
    const file = todo?._sourceFile ? WsPaths.ai('quests', quest, todo._sourceFile) : undefined;
    if (!todo || !file) { return { ok: false, error: `Todo ${quest}/${todoId} was not found.` }; }
    const result = deleteTodos(file, [todoId]);
    if (result.error) { return { ok: false, error: result.error }; }
    if (!result.moved.includes(todoId)) { return { ok: false, error: result.skipped.find((x) => x.id === todoId)?.reason ?? `Todo ${todoId} was not deleted.` }; }
    return { ok: true, file: path.basename(result.targetFile ?? file) };
}

/**
 * Delete read (`read`) or Delete all (`all`) of the Questions or Answers tab: the entries it lists now (the filter
 * and the search) leave the page on this machine — never an ask still open — and their stored answers leave the
 * answer store. The Q&A journals keep their entries. Answers how many went.
 */
export function deleteTabEntries(which: 'read' | 'all', onTab?: 'questions' | 'answers', page: QaPageSession = desk): number {
    const tabOf = onTab ?? (page.tab === 'answers' ? 'answers' : 'questions');
    const listed = tabEntries(readQuestionEntries(filterQuests(page.filter)), tabOf, page.search);
    const gone = entriesToDelete(listed, tabOf, which, readQaMarker());
    if (!gone.length) { return 0; }
    const dir = answersDir();
    const stored = gone.flatMap((e) => (e.stored ? [e.stored.id] : []));
    if (dir && stored.length) { deleteAnswers(dir, stored); }
    removeQaEntries(gone.map((e) => e.key));
    return gone.length;
}

/** A queue is held on decision todos `held` (`<quest>|<todo id>`): the skipped ones among them are back on the page. */
export function unskipHeldDecisions(held: readonly string[]): string[] {
    const back = held.length ? unskipDecisionTodos(held) : [];
    if (back.length) { refreshQaPage(); }
    return back;
}

/** The decision todos this window's queue is held on (`<quest>|<todo id>`). */
function heldDecisionKeys(): string[] {
    try {
        return PromptQueueManager.instance.holdingItems().flatMap((h) => (h.decisionTodo ? [`${h.decisionTodo.quest}|${h.decisionTodo.id}`] : []));
    } catch {
        // No queue in this window yet.
        return [];
    }
}

/**
 * Where the Q&A page's send-prompt buttons go (needattn2, sendwhere1): asked first — Send to default (the answer's
 * quest and run) or the quest, its run and session (handlers/queueTargetPicker.ts pickPromptTarget) —, then queued
 * there; and the template's body by id.
 */
export interface AnswerPromptTarget {
    /**
     * Ask where a prompt goes, `quest` and `run` the default; undefined when the user cancels. The choice's `quest`
     * is the quest picked (unset: the default).
     */
    where(quest: string, run: string, title: string, session?: string, port?: PickerPort): Promise<PromptTarget | undefined>;
    /** Queue `text` into `choice` (run and session) of quest `quest`; where it went (with the queue item when it is this window's), or why not. */
    queue(quest: string, choice: RunSessionChoice, text: string, port?: PickerPort): Promise<{ ok: true; where: string; itemId?: string } | { ok: false; error: string }>;
    /** The template's body in the store, undefined when it is not there (the built-in one applies). */
    template(id: string): string | undefined;
    /** The status of this window's queue item `id`, undefined when it is gone (qasend1: the repeat check). */
    itemStatus?(id: string): string | undefined;
    /** Ask the user to confirm `message` (modal, or `port`'s dialog); false when he declines. */
    confirm?(message: string, port?: PickerPort): Promise<boolean>;
}

/** What one send of an answer card queued (qasend1): the prompt's text and its queue item. */
interface QueuedFromAnswer { text: string; itemId: string }

/** Per answer (its id): the prompts queued from it while this window runs, for the repeat check. */
const queuedFromAnswers = new Map<string, QueuedFromAnswer[]>();

/** A queue item of these statuses has been sent (or is out of the queue's hands): a repeat of it asks nothing. */
const SENT_OR_DONE = new Set(['sent', 'error', 'chat-sent']);

/**
 * Whether `text`, already queued from answer `answerId` and not yet sent, may be queued again (qasend1): the user
 * confirms `This prompt is already queued (item <id>, <status>). Queue it again?`; true when nothing is pending.
 */
async function repeatAllowed(answerId: string, text: string, port?: PickerPort): Promise<boolean> {
    for (const q of queuedFromAnswers.get(answerId) ?? []) {
        if (q.text !== text) { continue; }
        const status = answerPromptTarget.itemStatus?.(q.itemId);
        if (!status || SENT_OR_DONE.has(status)) { continue; }
        const go = await (answerPromptTarget.confirm ?? (async () => true))(`This prompt is already queued (item ${q.itemId}, ${status}). Queue it again?`, port);
        if (!go) { return false; }
        break;
    }
    return true;
}

/** Remember what a send queued from answer `answerId`. */
function rememberQueued(answerId: string, text: string, itemId: string | undefined): void {
    if (!itemId) { return; }
    queuedFromAnswers.set(answerId, [...(queuedFromAnswers.get(answerId) ?? []), { text, itemId }]);
}

/** Forget what was queued from answers (tests). */
export function resetQueuedFromAnswers(): void { queuedFromAnswers.clear(); }

/** The line the card shows once a send is queued: `Sent to <run> / <session> at hh:mm (queue item <id>)`, or where it went. */
export function sentLine(choice: RunSessionChoice, at: Date, itemId: string | undefined, where: string): string {
    const hh = String(at.getHours()).padStart(2, '0');
    const mm = String(at.getMinutes()).padStart(2, '0');
    return `Sent to ${choice.run} / ${choice.session ?? 'the run\'s queue session'} at ${hh}:${mm} (${itemId ? `queue item ${itemId}` : where})`;
}

/** Asked with pickPromptTarget; this window's queue for its own quest, the other quest's inbox otherwise. */
export const liveAnswerPromptTarget: AnswerPromptTarget = {
    where: (quest, run, title, session, port) => pickPromptTarget({ quest: quest || WsPaths.getWorkspaceQuestId(), run, ...(session ? { session } : {}) }, title, port ? { port } : {}),
    queue: (quest, choice, text, port) => queuePromptInQuest(quest, choice, text, port),
    template: (id) => resolveTemplateString(id),
    itemStatus: (id) => PromptQueueManager.instance.getById(id)?.status,
    confirm: async (message, port) => (port
        ? port.confirm({ title: message, text: 'It is queued again as a new item.', confirmLabel: 'Queue again' })
        : (await vscode.window.showWarningMessage(message, { modal: true }, 'Queue again')) === 'Queue again'),
};

let answerPromptTarget: AnswerPromptTarget = liveAnswerPromptTarget;

/** Replace where the page's answer prompts go (tests); undefined restores the live target. */
export function setAnswerPromptTarget(target: AnswerPromptTarget | undefined): void {
    answerPromptTarget = target ?? liveAnswerPromptTarget;
}

/** The answer of the Questions-tab entry `key` (or a stored answer's id) that a prompt is made from. */
function answerSourceOf(key: string, page: QaPageSession): AnswerPromptSource | undefined {
    const entries = readQuestionEntries(filterQuests(page.filter));
    const e = entries.find((x) => x.key === key) ?? entries.find((x) => x.stored?.id === key);
    if (!e) { return undefined; }
    if (e.item.kind === 'question' && e.item.reply) {
        // An answered question revised: the questions and the answer given are what the prompt is about.
        const i = e.item;
        return {
            id: i.id,
            title: i.title || i.tool || 'Question',
            answer: [...(i.questions ?? []).map((t, n) => `${n + 1}. ${t}`), '', `Answer (${i.reply!.source ?? 'user'}): ${i.reply!.text}`].join('\n'),
            quest: i.quest ?? WsPaths.getWorkspaceQuestId(),
            run: i.run ?? 'default',
            ...(e.todo ? { todo: e.todo } : {}),
        };
    }
    if (e.item.kind !== 'answerGiven') { return undefined; }
    const a = e.stored;
    const todo = e.todo ?? a?.filedBy?.todo;
    const i = e.item;
    return {
        id: a?.id ?? i.answerId ?? i.id,
        title: a?.title ?? i.title ?? '',
        answer: a?.answer ?? i.answer ?? '',
        quest: a?.quest ?? i.quest ?? WsPaths.getWorkspaceQuestId(),
        run: a?.run ?? i.run ?? 'default',
        ...(todo ? { todo } : {}),
    };
}

/**
 * Send prompt (`send`) or Give me more details (`details`) of the answer
 * `key`: its template filled with the answer, the picks and the user's words,
 * queued where the user picks — run and session of the answer's quest, the
 * answer's run preselected (needattn2). `cancelled` when he cancels the pick.
 */
export async function queueAnswerPrompt(
    kind: AnswerPromptKind,
    key: string,
    picks: Record<string, { letter?: string; text?: string }>,
    userText: string,
    page: QaPageSession = desk,
): Promise<{ ok: true; where: string; text: string; line: string; itemId?: string } | { ok: false; error: string; cancelled?: true }> {
    const source = answerSourceOf(key, page);
    const port = remoteOf(page.host);
    if (!source) { return { ok: false, error: 'this answer is no longer listed.' }; }
    const body = answerPromptTarget.template(kind === 'send' ? ANSWER_TOOL_TEMPLATE_ID : ANSWER_MORE_DETAILS_TEMPLATE_ID);
    const text = answerPromptText(kind, source, picks, userText, body);
    // The same prompt queued from this answer and not sent yet: asked first (qasend1).
    if (!(await repeatAllowed(source.id, text, port))) { return { ok: false, error: 'cancelled', cancelled: true }; }
    const choice = await answerPromptTarget.where(source.quest, source.run, kind === 'send' ? 'Send prompt' : 'Give me more details', undefined, port);
    if (!choice) { return { ok: false, error: 'cancelled', cancelled: true }; }
    const queued = await answerPromptTarget.queue(choice.quest ?? source.quest, choice, text, port);
    if (!queued.ok) { return queued; }
    rememberQueued(source.id, text, queued.itemId);
    return { ok: true, where: queued.where, text, line: sentLine(choice, new Date(), queued.itemId, queued.where), ...(queued.itemId ? { itemId: queued.itemId } : {}) };
}

/**
 * Send suggested prompt `index` of stored answer `id` (needattn2): queued where the user picks — run and session of
 * the answer's quest, the answer's run preselected. `cancelled` when he cancels the pick.
 */
export async function sendSuggestedPrompt(id: string, index: number, host?: PageHost): Promise<{ ok: true; where: string; line: string; itemId?: string } | { ok: false; error: string; cancelled?: true }> {
    const dir = answersDir();
    const answer = dir ? readAnswer(dir, id) : undefined;
    const prompt = answer?.suggestedPrompts[index];
    if (!answer || !prompt) { return { ok: false, error: 'this answer or its suggested prompt is no longer stored.' }; }
    const port = remoteOf(host);
    if (!(await repeatAllowed(id, prompt.text, port))) { return { ok: false, error: 'cancelled', cancelled: true }; }
    const choice = await answerPromptTarget.where(answer.quest, answer.run || 'default', `Send the suggested prompt "${prompt.label}"`, undefined, port);
    if (!choice) { return { ok: false, error: 'cancelled', cancelled: true }; }
    const queued = await answerPromptTarget.queue(choice.quest ?? answer.quest, choice, prompt.text, port);
    if (!queued.ok) { return queued; }
    rememberQueued(id, prompt.text, queued.itemId);
    return { ok: true, where: queued.where, line: sentLine(choice, new Date(), queued.itemId, queued.where), ...(queued.itemId ? { itemId: queued.itemId } : {}) };
}

/** An entry's action set and what follows a done click (qaactions1): the tab it is on and its key. */
interface ResolvedEntry {
    set: EntryActionSet;
    /** The open ask an `answer` action answers (the entry's key). */
    liveKey?: string;
    /** A decision an `answer` action answers: its label is written as the decision. */
    decision?: { quest: string; todoId: string; index: number };
    /** A todo added by the editor's own File into group: the suggestion is marked added (the error when it could not be). */
    added?: (todoId: string) => string | undefined;
}

function resolveEntry(entryTab: string, key: string): ResolvedEntry | undefined {
    if (entryTab === 'decisions') {
        // `<todo key>#<index>`: one decision's own actions; the todo's key alone: the editor's actions on the todo.
        const hash = key.lastIndexOf('#');
        const todoKey = hash >= 0 ? key.slice(0, hash) : key;
        const t = readDecisionTodos(listQuestIds()).find((d) => d.key === todoKey);
        if (!t) { return undefined; }
        if (hash < 0) { return { set: decisionEntryActionSet(t) }; }
        const index = Number(key.slice(hash + 1));
        const set = decisionItemActionSet(t, index);
        return set ? { set, decision: { quest: t.quest, todoId: t.todoId, index } } : undefined;
    }
    if (entryTab === 'suggested') {
        const [kind, a, b] = key.split('|');
        if (kind === 's') {
            const e = listSuggestedTodos([a], 'open').find((x) => String(x.todo.id) === b);
            return e ? { set: suggestionEntryActionSet(e), added: (todoId) => { const r = markSuggestionAdded(a, b, todoId); return r.ok ? undefined : r.error; } } : undefined;
        }
        const dir = answersDir();
        const answer = kind === 'a' && dir ? readAnswer(dir, a) : undefined;
        const set = answer ? answerSuggestionActionSet(answer, Number(b)) : undefined;
        return set && dir ? { set, added: (todoId) => { markTodoAdded(dir, a, Number(b), todoId); return undefined; } } : undefined;
    }
    const entries = allQuestionEntries();
    const e = entries.find((x) => x.key === key) ?? entries.find((x) => x.stored?.id === key);
    return e ? { set: questionEntryActionSet(e), ...(e.live?.kind === 'question' ? { liveKey: e.key } : {}) } : undefined;
}

/**
 * Run action `actionId` of entry `key` on tab `entryTab` (qaactions1: the Questions, Answers, Decisions and Suggested
 * todos tabs; Needs attention runs through qaAttention.ts): handlers/entryActionRunner.ts with the entry's quest and run
 * preselected. An `answer` answers the entry's open ask with its label; a todo filed by the editor's own File into
 * group marks the suggestion added.
 */
export async function runQaEntryAction(entryTab: string, key: string, actionId: string, host?: PageHost, andQueue = false): Promise<EntryActionOutcome> {
    const resolved = resolveEntry(entryTab, key);
    const action = resolved?.set.actions.find((a) => a.id === actionId);
    if (!resolved || !action) { return { ok: false, message: 'This entry or its action is no longer listed.' }; }
    const outcome = await performEntryAction(action, resolved.set.ctx, entryActionPorts(ownWindowId, host), undefined, { andQueue });
    if (outcome.ok && outcome.answered && resolved.decision) {
        const d = resolved.decision;
        const r = writeTodoDecision(d.quest, d.todoId, d.index, action.label);
        return r.ok ? { ok: true, answered: true, message: `Decided: ${action.label}.` } : { ok: false, message: `The decision was not written: ${r.error}` };
    }
    if (outcome.ok && outcome.answered) {
        const live = resolved.liveKey ? liveEntry(resolved.liveKey)?.live : undefined;
        if (!live) { return { ok: false, message: 'This question is no longer open: there is nothing to answer.' }; }
        const r = answerLiveAsk(resolved.liveKey!, { type: 'submit', requestId: live.id, text: action.label });
        return r.ok ? { ok: true, answered: true, message: `Answered: ${action.label}.` } : { ok: false, message: r.message };
    }
    if (outcome.ok && outcome.todoId && action.id.startsWith(BUILT_IN_ACTION_PREFIX) && resolved.added) {
        let error: string | undefined;
        try { error = resolved.added(outcome.todoId); } catch (e) { error = (e as Error).message; }
        if (error) { return { ok: true, message: `${outcome.message} The suggestion was not marked added: ${error}` }; }
    }
    return outcome;
}

/** The open ask of entry `key`, when it is open now. */
function liveEntry(key: string): QaQuestionEntry | undefined {
    // Any quest's: an ask of another quest's window is answered here whatever the filter shows (pefix8).
    return allQuestionEntries().find((e) => e.key === key && e.live);
}

/** Answer the open ask of entry `key` with `response`: here, or in its window through the request channel. */
export function answerLiveAsk(key: string, response: Record<string, unknown>): { ok: boolean; message: string } {
    const live = liveEntry(key)?.live;
    if (!live) { return { ok: false, message: 'This ask is no longer open; your answer was not sent.' }; }
    return answerRowAsk({ state: 'open', key: live.id, windowId: live.windowId, quest: live.quest }, response, ownWindowId());
}

/** Show the open MD Browser ask of entry `key` where it waits: its panel here, or its window and panel brought to the front. */
export async function showLiveAsk(key: string): Promise<{ ok: boolean; message?: string }> {
    const live = liveEntry(key)?.live;
    if (!live) { return { ok: false, message: 'This ask is no longer open.' }; }
    if (live.windowId === ownWindowId()) {
        const interaction = userInteractions.get(live.id);
        if (!interaction?.respond) { return { ok: false, message: 'This ask is no longer open.' }; }
        interaction.respond({ type: 'reveal', id: live.id });
        return { ok: true };
    }
    const revealed = revealRowMdAsk({ key: live.id, windowId: live.windowId });
    const front = await bringWindowToFront(live.windowId);
    if (!revealed && !front) { return { ok: false, message: `The window of ${live.quest} could not be reached.` }; }
    return front ? { ok: true } : { ok: true, message: `Its document is brought forward in the window of ${live.quest}; switch to that window.` };
}

/** Show the editor again soon (an ask opened or closed in any window). */
export function refreshQaPage(): void {
    if (shownSessions().length) { soon(); }
}

/** The asks open now in the windows of this machine (services/qaLiveAsks.ts), from the live sources. */
export function liveAsksNow(): ReturnType<typeof collectLiveAsks> {
    const now = Date.now();
    const states = loadAllWindowStates();
    // The waiting Needs-attention items (needattn4): questions of the machine, answered in any window.
    let waiting: ReturnType<typeof collectLiveAsks> = [];
    try { waiting = attentionWaitAsks(ownWindowId()); } catch { waiting = []; }
    return [...waiting, ...collectLiveAsks({
        me: { windowId: ownWindowId(), quest: WsPaths.getWorkspaceQuestId() },
        ownViews: () => userInteractions.views(),
        ownPickers: () => allLivePickers(),
        otherWindows: () => listWindowInteractions(),
        questOf: (windowId) => {
            const st = states.find((x) => x.windowId === windowId);
            return st && isWindowAlive(st, now) && st.activeQuest ? st.activeQuest : undefined;
        },
    })];
}

/** Whether the editor is open (the user-input commands, tests). */
export function qaPanelOpen(): boolean {
    return panel !== undefined;
}

/**
 * The quest, run and prompt of open ask `id` for its prompt button `index` (needattn2): this window's interaction, or
 * another window's from the open asks it publishes.
 */
function askPromptOrigin(id: string): ((index: number) => PromptOrigin | undefined) | undefined {
    if (!id) { return undefined; }
    const own = userInteractions.get(id);
    const live = allQuestionEntries().find((e) => e.live?.id === id)?.live;
    const data = (own?.data ?? live?.data ?? {}) as { prompts?: Array<{ label?: string; text?: string }>; session?: unknown };
    const quest = live?.quest ?? WsPaths.getWorkspaceQuestId();
    const run = own?.run ?? live?.run ?? 'default';
    const session = typeof data.session === 'string' && data.session ? data.session : undefined;
    return (index) => {
        const p = data.prompts?.[index];
        return p ? { quest, run, ...(session ? { session } : {}), label: p.label || p.text?.split('\n')[0] || 'the prompt' } : undefined;
    };
}

/** Where an ask's prompt button sends by default (its quest, run and session) and its label. */
export interface PromptOrigin { quest: string; run: string; session?: string; label: string }

/**
 * An ask's answer that carries a prompt button's click (`promptIndex`): where the prompt is queued is asked here —
 * Send to default (the ask's quest and run) or the quest, run and session (sendwhere1) — and added as `promptTarget`
 * (`{quest, run, session?, newSession?}`), which the asking window queues into: its own queue, or the picked quest's
 * inbox. Answers false when the user cancels (nothing is sent); true for any other answer.
 */
export async function withPromptTarget(
    response: Record<string, unknown>,
    origin: ((index: number) => PromptOrigin | undefined) | undefined,
    where: (quest: string, run: string, title: string, session?: string) => Promise<PromptTarget | undefined> = (quest, run, title, session) => answerPromptTarget.where(quest, run, title, session),
): Promise<boolean> {
    if (typeof response.promptIndex !== 'number' || !origin) { return true; }
    const o = origin(response.promptIndex);
    if (!o) { return true; }
    const choice = await where(o.quest, o.run, `Answer and queue "${o.label}"`, o.session);
    if (!choice) { return false; }
    response.promptTarget = { quest: o.quest, ...choice };
    return true;
}

/** Where an ask's prompt goes, asked through `port`'s pickers (a remote page's) or VS Code's: withPromptTarget's `where`. */
export function promptTargetWhere(port?: PickerPort): (quest: string, run: string, title: string, session?: string) => Promise<PromptTarget | undefined> {
    return (quest, run, title, session) => answerPromptTarget.where(quest, run, title, session, port);
}

/** {@link withPromptTarget} for open ask `askId` of any window (the queue editor's ask panel, sendwhere1). */
export function withAskPromptTarget(response: Record<string, unknown>, askId: string): Promise<boolean> {
    return withPromptTarget(response, askPromptOrigin(askId));
}

/** Close the editor (the user-input entry points' disposal, as the retired panel closed with them). */
export function closeQaPanel(): void {
    panel?.dispose();
}

/** The messages an open ask's card posts (the retired user-input panel's): a question's by its request id, the others' by id. */
const QUESTION_MESSAGES = ['submit', 'answers', 'choice', 'moreDetails'];
const INTERACTION_MESSAGES = [...QUESTION_MESSAGES, 'approval', 'plan', 'picker', 'reveal'];

/**
 * Answer an open ask with the message its card posted: this window's
 * interaction (or QuickPick) directly, another window's through the request
 * channel under its id; a reveal brings an MD Browser ask forward where it
 * waits. Answers what happened, for a message.
 */
export function respondToInteraction(msg: Record<string, unknown>): { ok: boolean; message?: string } {
    const type = String(msg.type ?? '');
    const id = QUESTION_MESSAGES.includes(type) ? String(msg.requestId ?? '') : String(msg.id ?? '');
    if (!id) { return { ok: false, message: 'The ask could not be named.' }; }
    const own = userInteractions.get(id);
    if (own && !own.proxyOf) {
        if (!own.respond) { return { ok: false, message: 'This ask cannot be answered here.' }; }
        own.respond(msg);
        return { ok: true };
    }
    const live = allQuestionEntries().find((e) => e.live?.id === id)?.live;
    if (live && live.windowId === ownWindowId()) {
        // A QuickPick on screen here.
        return answerRowAsk({ state: 'open', key: id, windowId: live.windowId, quest: live.quest }, msg, ownWindowId());
    }
    if (live) {
        if (type === 'reveal') {
            // Its window brings the document forward; this one only asks (the window comes to the front meanwhile).
            void showLiveAsk(`${live.quest}|q-${id}`).then((r) => { if (!r.ok && r.message) { void vscode.window.showWarningMessage(r.message); } });
            return { ok: true };
        }
        return answerRowAsk({ state: 'open', key: id, windowId: live.windowId, quest: live.quest }, msg, ownWindowId());
    }
    return { ok: false, message: 'That question was already closed; your answer was not sent.' };
}

/** The `answer` event of a stored answer (USER NOTIFICATIONS, NOTIFICATIONS). */
export function answerNotificationDraft(a: UserAnswer): NotificationDraft {
    return {
        type: 'answer',
        run: a.run,
        user: {
            kind: 'answer',
            key: a.id,
            title: a.title,
            details: [
                ...(a.question ? [`Question: ${a.question}`] : []),
                ...a.answer.split('\n').slice(0, 12),
                ...(a.suggestedTodos.length ? [`${a.suggestedTodos.length} suggested todo(s): ${a.suggestedTodos.map((t) => t.todo.id).join(', ')}`] : []),
                ...(a.suggestedPrompts.length ? [`${a.suggestedPrompts.length} suggested prompt(s)`] : []),
            ],
            ...(a.session ? { session: a.session } : {}),
            ...(a.queueItemId ? { queueItemId: a.queueItemId } : {}),
        },
    };
}

/** Past the limit: offer to delete old stored answers (at most once an hour per window). */
export async function warnWhenOverLimit(now: number = Date.now()): Promise<void> {
    const dir = answersDir();
    if (!dir) { return; }
    const count = countAnswers(dir);
    if (count <= ANSWERS_WARN_LIMIT || now - lastLimitWarning < 3_600_000) { return; }
    lastLimitWarning = now;
    const labels = Object.values(ANSWER_CLEANUP_LABELS);
    const picked = await vscode.window.showWarningMessage(`${count} answers are stored (more than ${ANSWERS_WARN_LIMIT}). Delete old ones?`, ...labels);
    const cleanup = (Object.keys(ANSWER_CLEANUP_LABELS) as AnswerCleanup[]).find((k) => ANSWER_CLEANUP_LABELS[k] === picked);
    if (!cleanup) { return; }
    const gone = deleteAnswers(dir, cleanupIds(readAnswers(dir), cleanup));
    void vscode.window.showInformationMessage(`${gone} answer(s) deleted; ${countAnswers(dir)} left. The Q&A journals keep their entries.`);
    post();
}

/** The page's tab and filter back to their defaults, the stored view forgotten (tests). */
export function resetQaPage(): void {
    void viewState?.update(viewKey(), undefined);
    desk.reset();
}

/** The live state a remote page's navigating messages read: where an open ask waits, a file link's target. */
function liveQaNavigateDeps(): QaNavigateDeps {
    return {
        askWindow: ({ key, id }) => {
            const live = allQuestionEntries().find((e) => e.live && (key ? e.key === key : e.live.id === id))?.live;
            return live ? { windowId: live.windowId, askId: live.id } : undefined;
        },
        fileOf: (href) => {
            const abs = fileLinkTarget(href);
            return abs ? vscode.workspace.asRelativePath(abs, false) : undefined;
        },
    };
}

/**
 * The Q&A editor's remote page (the idea remote_control, part-qa): panel `qaPanel`, scope `machine`, the allow-list of
 * utils/qaRemoteView.ts; an MD Browser ask, a todo link and a Markdown file lead to their remote pages, the rest of what
 * opens something in VS Code answers "only at the desk". Each page is a {@link QaPageSession} started where its URL
 * says (`?tab`, `?ask`, `?answer`, `?todo`, `?attention`, `?quest`).
 */
export function registerQaPanelRemote(context: { subscriptions: Array<{ dispose(): void }> }): void {
    context.subscriptions.push(registerRemotePage({
        panelId: 'qaPanel',
        scope: 'machine',
        messages: QA_REMOTE_MESSAGES,
        navigate: Object.fromEntries(QA_NAVIGATE_TYPES.map((t) => [t, (m: Record<string, unknown>) => qaNavigateUrl(m, liveQaNavigateDeps())])),
        compose: () => ({ init: { codiconsUri: '/vendor/codicon.css' } }),
        createSession(host, ctx) {
            const session = new QaPageSession(host);
            session.start(qaPageStart(ctx.page.windowId, ctx.window?.quest, ctx.page.params));
            sessions.add(session);
            // The Needs attention runs started from any remote page are posted to every remote page open.
            remoteActionRuns().watchAll(host);
            rewatch();
            startStampCheck();
            return {
                onMessage: (message) => session.onMessage(message),
                dispose: () => { remoteActionRuns().unwatch(host); sessions.delete(session); session.host = undefined; pagesClosed(); },
            };
        },
    }));
}

/** At activation: the command, and what follows an answer this window stored. */
export function initQaPanel(context: vscode.ExtensionContext): void {
    viewState = context.workspaceState;
    const show = (arg?: { id?: string; askId?: string; tab?: QaTab }): boolean => {
        showAnswers({ ...(arg?.id ? { id: arg.id } : {}), ...(arg?.askId ? { askId: arg.askId } : {}), ...(arg?.tab ? { tab: normaliseQaTab(arg.tab) } : {}) });
        return true;
    };
    setLiveAsksSource(liveAsksNow);
    setHeldDecisionsSource(heldDecisionKeys);
    // The queue stops at a skipped decision todo: it is back in the Decisions tab (and stays there). The queue is
    // made later in the activation than the page.
    let queueSubscription: { dispose(): void } | undefined;
    let disposed = false;
    void PromptQueueManager.whenReady().then((queue) => {
        if (disposed) { return; }
        queueSubscription = queue.onDidChange(() => { unskipHeldDecisions(heldDecisionKeys()); });
        unskipHeldDecisions(heldDecisionKeys());
    });
    context.subscriptions.push(
        vscode.commands.registerCommand(SHOW_QA_COMMAND, show),
        // The old Answers editor's command, kept as an alias: it opens the Answers tab unless told otherwise
        // (USER NOTIFICATIONS, keybindings, scripts); the old Waiting-for-you commands open the Questions tab
        // (handlers/userInteractionPanel.ts).
        vscode.commands.registerCommand(SHOW_ANSWERS_COMMAND, (arg?: { id?: string; askId?: string; tab?: QaTab }) => show({ tab: 'answers', ...(arg ?? {}) })),
        // This window's asks open and close: the Questions tab follows (other windows: refreshQaPage, extension.ts).
        { dispose: userInteractions.onChange(() => refreshQaPage()) },
        { dispose: onLivePickersChange(() => refreshQaPage()) },
        { dispose: () => setLiveAsksSource(undefined) },
        { dispose: () => { disposed = true; setHeldDecisionsSource(undefined); queueSubscription?.dispose(); } },
        { dispose: onAnswerStored((answer) => { showStoredAnswer(answer); }) },
        // The Needs attention store: a new item of any source is an `attention` event of USER NOTIFICATIONS (once per
        // machine) and refreshes the page.
        watchAttentionStore((drafts) => emitNotifications(drafts), () => refreshQaPage()),
        // The archives' reminders (relevt2): what is due comes back to its tab, in every window, open editor or not.
        (() => {
            archiveReminders = startQaArchiveReminders({
                quests: () => { try { return listQuestIds(); } catch { return []; } },
                now: () => new Date(),
                changed: () => refreshQaPage(),
                emit: (drafts) => emitNotifications(drafts),
            });
            return { dispose: () => { archiveReminders?.dispose(); archiveReminders = undefined; } };
        })(),
        { dispose: () => { panel?.dispose(); } },
        // After a window reload VS Code hands the editor's tab back (rmcfollow12): it becomes the desk's panel again,
        // on the tab and filter the desk kept; a second one (the page was opened meanwhile) is closed.
        vscode.window.registerWebviewPanelSerializer(QA_VIEW_TYPE, {
            async deserializeWebviewPanel(restored: vscode.WebviewPanel): Promise<void> {
                if (panel) { restored.dispose(); return; }
                restored.webview.options = panelOptions();
                desk.restoreView();
                bindPanel(restored);
            },
        }),
    );
    registerQaPanelRemote(context);
}
