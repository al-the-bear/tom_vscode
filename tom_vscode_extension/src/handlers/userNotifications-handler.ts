/**
 * @TOM INFO › USER NOTIFICATIONS (`tomAi.userNotifications`, vscimpb170):
 * everything directed at the user, from every window on this machine — asks
 * (questions, pickers, MD Browser asks, plans, tool approvals) open until
 * answered, tomAi_notifyUser messages, suggested subprocesses, process
 * decisions waiting, todos filed for the user and the queue holding for the
 * user. Read from the shared notification log (services/notificationLog.ts;
 * written by services/userNotificationEmitter.ts and the tools), one row per
 * event (utils/userNotifications.ts).
 *
 * **Dismiss** (a row, or every answered ask and notice) hides rows here only:
 * the dismissed ids are kept in one file beside the log, shared by every
 * window; the log is not changed, so NOTIFICATIONS still shows them. A click on
 * an open ask of this window opens it: the MD Browser of an MD Browser ask,
 * else the Q&A editor on it. A click on an answer (tomAi_answerUser)
 * opens it in the Q&A page. The view's badge counts the open asks; its bar
 * shows the Q&A page's new entries of the window's quest and opens the page.
 *
 * **Answered in the row** (vscimpb182, services/inlineAnswers.ts): an open
 * question or picker of any window shows its questions with their choices and
 * an answer field in its details (the queue editor's ask panel, media/shared),
 * and Send answers it — here directly, in another window through the request
 * channel under the real id; a todo waiting for decisions shows every
 * decision with a field (its answer so far) and its option letters, and the Q
 * and A editor's buttons: Save writes them into the todo's decisions (its status
 * stays), Reset todo / Answer done writes them and takes the todo out of
 * decision-needed, Skip and Delete todo act as there and dismiss the row.
 *
 * **Answer** (an open ask or a todo waiting for decisions, from any window):
 * an ask of this window opens where it is answered (the Q&A editor; its MD
 * Browser); an MD Browser ask of
 * another window brings that window to the front (its workspace opened again,
 * handlers/windowFront.ts) and has it bring the ask's panel forward (a
 * `revealAsk` request); another ask of another window the row cannot show (an
 * approval, a plan, a QuickPick on screen there) opens in the Q&A editor, which
 * lists every window's open asks and answers them there; a todo
 * waiting for decisions opens in the bottom panel's Quest TODO section (@WS),
 * its quest switched to the todo's — the sidebar's QUEST TODOS keeps its own view. **Continue the queue**
 * (a decision answered whose todo held a queue item) switches that run's
 * auto-send on, in its own window (services/windowRequests.ts). A row about a release (its todo's release, or a
 * release its quest has a release todo of named in its text, `releaseOfRow`) has **Release explorer**.
 *
 * **Pages** (the idea remote_control, part-notifications): each page is a {@link UserNotificationsSession} on a page
 * host — the side bar's view on the webview page host, every remote page of `userNotifications` on the remote page host
 * ({@link registerUserNotificationsRemote}: scope `machine`, the allow-list of utils/userNotifications.ts; an ask, an
 * answer, the Q&A tabs and a todo link lead to their remote pages; the master answers its own asks directly and other
 * windows' through `answerAsk`). **The read marker** (`user-seen.json` beside the dismissed set, shared by every
 * window): the rows a page in front has shown; a page marks the rows new to it until it leaves the front, and the Start
 * Page's summary line counts the unread ({@link currentUnreadCount}).
 */

import { TODO_REVEAL_COMMAND } from '../services/todoReveal';
import { handleRevealTodoMessage } from './handler_shared';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { registerGatedWebviewViewProvider } from './webviewViewGate';

import { reportException } from './handler_shared.js';
import { loadWebviewHtml } from '../utils/webviewLoader';
import { notificationLogFile, readNotificationEvents } from '../services/notificationLog';
import {
    USER_DISMISSED_FILE, USER_NOTIFICATIONS_NAVIGATE_TYPES, USER_NOTIFICATIONS_REMOTE_MESSAGES, USER_SEEN_FILE, addDismissed, addSeen, dismissibleAnsweredIds,
    notificationNavigateUrl, openAskCount, readDismissed, readSeen, releaseOfRow, unreadCount, unseenIds, userNotificationRows,
    type RowReleaseLookup, type UserNotificationRow,
} from '../utils/userNotifications';
import { userInteractions } from '../services/userInteractions';
import { SHOW_USER_INTERACTION_COMMAND } from './userInteractionPanel';
import { sendWindowRequest } from '../services/windowRequests';
import { otherControlWindows, requestTargetOf } from './queueControlHost';
import { qaNewCounts } from '../services/qaPageData';
import { answerRowAsk, answerRowDecisions, revealRowMdAsk, rowAskView, rowDecisions, type RowAskView, type RowDecision, type TodoAccess } from '../services/inlineAnswers';
import { findTodoById, listQuestIds, updateTodoFromJson } from '../managers/questTodoManager';
import { deleteDecisionTodo, deleteTodoConfirmation, promptTargetWhere, withPromptTarget, type PromptOrigin } from './qaPanel-handler';
import { releaseTodoDecisions, skipTodoDecisions } from '../services/todoDecisionAnswers';
import type { PageHost } from '../utils/pageHost';
import { createWebviewPageHost } from './webviewPageHost';
import { confirmOn, remoteOf, say } from './pageFeedback';
import { registerRemotePage } from './remoteBridge-handler';
import { WsPaths } from '../utils/workspacePaths';
import { bringWindowToFront, entryFrontWindowResolver, frontableWindows, handleBringToFrontMessage } from './windowFront';

export const USER_NOTIFICATIONS_VIEW_ID = 'tomAi.userNotifications';
/** The Q&A editor's command and its alias (handlers/qaPanel-handler.ts), by id: the two handlers do not import each other. */
const SHOW_QA_COMMAND = 'tomAi.showQuestionsAndAnswers';
const SHOW_ANSWERS_COMMAND = 'tomAi.showAnswers';
/** The dismissed set's file, beside the log. */
export { USER_DISMISSED_FILE };

/** The Q&A page's new entries of the window's quest, its open suggested todos and the machine's new Needs-attention items (its bar links them); none without a quest. */
function windowQaCounts(): { questions: number; answers: number; decisions: number; suggested: number; attention: number } {
    try {
        const quest = WsPaths.getWorkspaceQuestId();
        return quest && quest !== 'default' ? qaNewCounts([quest]) : { questions: 0, answers: 0, decisions: 0, suggested: 0, attention: 0 };
    } catch {
        return { questions: 0, answers: 0, decisions: 0, suggested: 0, attention: 0 };
    }
}

/** The quest, run and prompt of row `row`'s ask for its prompt button `index` (needattn2). */
export function rowPromptOrigin(row: Pick<UserNotificationRow, 'quest' | 'run'> & { ask?: RowAskView }): (index: number) => PromptOrigin | undefined {
    return (index) => {
        const data = row.ask?.data as { prompts?: Array<{ label?: string; text?: string }>; session?: unknown } | undefined;
        const p = data?.prompts?.[index];
        const quest = row.quest || WsPaths.getWorkspaceQuestId();
        const session = typeof data?.session === 'string' && data.session ? data.session : undefined;
        return { quest, run: row.run || 'default', ...(session ? { session } : {}), label: p?.label || p?.text?.split('\n')[0] || 'the prompt' };
    };
}

function thisWindowId(): string {
    return `${vscode.env.sessionId.substring(0, 8)}_${vscode.env.machineId.substring(0, 8)}`;
}

/** The dismissed set's path (beside the log), when the log is configured. */
export function userDismissedFile(): string | undefined {
    const log = notificationLogFile();
    return log ? path.join(path.dirname(log), USER_DISMISSED_FILE) : undefined;
}

/** The rows the view shows now. */
export function currentUserRows(): UserNotificationRow[] {
    const log = notificationLogFile();
    if (!log) { return []; }
    const dismissedFile = userDismissedFile();
    return userNotificationRows(readNotificationEvents(log), dismissedFile ? readDismissed(dismissedFile) : new Set());
}

/** The live lookup of a row's release: the todo files (a quest's release todos read once per post). */
function liveRowReleaseLookup(): RowReleaseLookup {
    const cache = new Map<string, string[]>();
    return {
        todo: (quest, id) => {
            const release = findTodoById(quest, id)?.release;
            return release !== undefined ? { release } : undefined;
        },
        releases: (quest) => {
            if (!cache.has(quest)) {
                let list: string[] = [];
                try {
                    // eslint-disable-next-line @typescript-eslint/no-require-imports -- the resolver loads on use
                    const { liveTodoResolver } = require('../services/todoResolverLive') as typeof import('../services/todoResolverLive');
                    list = liveTodoResolver().liveEntries(quest).filter((t) => t.entry.group_kind === 'release' && typeof t.entry.release === 'string').map((t) => String(t.entry.release));
                } catch { list = []; }
                cache.set(quest, list);
            }
            return cache.get(quest)!;
        },
    };
}

/**
 * Open the ask of row `row` where it is answered, when it is this window's:
 * an MD Browser ask brings its panel forward, any other the Q&A editor on
 * its run. Answers whether it was opened.
 */
export async function openAskOfRow(row: Pick<UserNotificationRow, 'key' | 'windowId' | 'run' | 'kind'>, me = thisWindowId()): Promise<boolean> {
    if (!row.key || row.windowId !== me) { return false; }
    const interaction = userInteractions.get(row.key);
    if (!interaction) { return false; }
    if (interaction.kind === 'mdBrowser') {
        interaction.respond?.({});
        return true;
    }
    await vscode.commands.executeCommand(SHOW_USER_INTERACTION_COMMAND, { run: interaction.run, focusId: interaction.id });
    return true;
}

/**
 * Answer row `row` from this window: its ask (this window's where it waits, another window's as a stand-in
 * here), or its todo's decisions in the @TOM TODO side panel — `tomAi.todo.reveal` switches the panel to the todo's
 * quest, of any quest, and selects it (pefix7; the bottom panel's Quest TODO section shows the window's quest only).
 * Answers what happened, for a message.
 */
export async function answerRow(row: UserNotificationRow, me = thisWindowId()): Promise<{ ok: boolean; message?: string }> {
    if (row.todo) {
        const shown = await vscode.commands.executeCommand<boolean>(TODO_REVEAL_COMMAND, { quest: row.todo.quest, id: row.todo.id });
        return shown ? { ok: true } : { ok: false, message: `Todo ${row.todo.quest}/${row.todo.id} could not be shown in the @TOM TODO panel.` };
    }
    if (row.state !== 'open' || !row.key) { return { ok: false, message: 'This ask is no longer open.' }; }
    if (row.windowId === me) {
        return await openAskOfRow(row, me) ? { ok: true } : { ok: false, message: 'This ask is no longer open.' };
    }
    const label = row.quest || row.windowId;
    if (row.kind === 'mdBrowser') {
        // Its document is open in its window: that window comes to the front and brings the panel forward itself.
        const revealed = revealRowMdAsk(row);
        const front = await bringWindowToFront(row.windowId);
        if (!revealed && !front) { return { ok: false, message: `It waits in the MD Browser of ${label}, which could not be reached.` }; }
        return front ? { ok: true } : { ok: true, message: `Its panel is brought forward in ${label}; switch to that window (its workspace is not known to bring it to the front).` };
    }
    // Any other ask of another window: answered in the Q&A editor, which lists every window's open asks.
    await vscode.commands.executeCommand(SHOW_QA_COMMAND, { askId: row.key });
    return { ok: true, message: `Its ask from ${label} is open in the Q&A editor.` };
}

/** The live todo store, for a decision row's todo of any quest of this `_ai`. */
const liveTodos: TodoAccess = {
    find: (quest, id) => {
        const t = findTodoById(quest, id);
        // The service reads the decisions in their file form.
        return t ? { status: t.status, decisions: t.decisions?.map((d) => d.toJson()) } : undefined;
    },
    // The service decides the fields in their file form.
    update: (quest, id, fields) => updateTodoFromJson(quest, id, fields),
};

/** A row as the view gets it: an open ask it can answer inline (`ask`), a todo's open decisions (`decisions`). */
export type UserRowView = UserNotificationRow & { ask?: RowAskView; decisions?: RowDecision[] };

/** The rows with what each can answer in place. */
export function rowsWithAnswers(rows: UserNotificationRow[], me: string, todos: TodoAccess = liveTodos): UserRowView[] {
    return rows.map((r) => {
        if (r.state !== 'open') { return r; }
        if (r.todo) {
            const decisions = rowDecisions(r, todos);
            return decisions.length ? { ...r, decisions } : r;
        }
        const ask = rowAskView(r, me);
        return ask ? { ...r, ask } : r;
    });
}

/** Continue the queue row `row`'s todo held: its run's auto-send on, in its window. */
export async function continueQueueOfRow(row: UserNotificationRow, me = thisWindowId()): Promise<{ ok: boolean; message: string }> {
    const target = row.continueQueue;
    if (!target) { return { ok: false, message: 'No queue waits for this decision.' }; }
    if (target.windowId === me) {
        const queue = (await import('../managers/promptQueueManager.js')).PromptQueueManager.instance;
        queue.setRunAutoSend(target.run, true, 'user: Continue in USER NOTIFICATIONS');
        return { ok: true, message: `Run ${target.run} continues.` };
    }
    // By quest where it can be (vscimpb214): the request outlives a reload of that window.
    return sendWindowRequest(requestTargetOf(target.windowId, otherControlWindows(me), row.quest), { type: 'resumeRun', run: target.run })
        ? { ok: true, message: `Asked its window (${row.quest || target.windowId}) to continue run ${target.run}.` }
        : { ok: false, message: 'The request could not be written.' };
}

/** Continue the checkpoint (a `wait-user` control item) of row `row`, in its window. */
export async function continueCheckpointOfRow(row: UserNotificationRow, me = thisWindowId()): Promise<{ ok: boolean; message: string }> {
    const target = row.continueCheckpoint;
    if (!target) { return { ok: false, message: 'No checkpoint waits here.' }; }
    if (target.windowId === me) {
        const queue = (await import('../managers/promptQueueManager.js')).PromptQueueManager.instance;
        return queue.continueCheckpoint(target.itemId)
            ? { ok: true, message: `Checkpoint passed: run ${row.run} goes on.` }
            : { ok: false, message: 'The checkpoint is no longer waiting.' };
    }
    return sendWindowRequest(requestTargetOf(target.windowId, otherControlWindows(me), row.quest), { type: 'continueCheckpoint', itemId: target.itemId })
        ? { ok: true, message: `Asked its window (${row.quest || target.windowId}) to pass the checkpoint.` }
        : { ok: false, message: 'The request could not be written.' };
}

/** The decision answers a row posted: index → text (non-empty strings only). */
export function decisionAnswers(raw: unknown): Record<number, string> {
    const out: Record<number, string> = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { return out; }
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        if (/^\d+$/.test(k) && typeof v === 'string' && v.trim()) { out[Number(k)] = v; }
    }
    return out;
}

/** The Q&A counts of the page's bar. */
type QaCounts = ReturnType<typeof windowQaCounts>;

/** What a notifications page reads beside the rows: the window it answers for, the windows its icons bring forward, its bar's counts. */
export interface UserNotificationsEnv {
    /** "This window": the master on the remote (its asks answered directly, other windows' through `answerAsk`). */
    thisWindowId(): string;
    /** The windows a row's icon can bring to the front (none on the remote). */
    frontable(): string[];
    /** The Q&A page's new entries for the bar: the window's quest at the desk, every quest of the workspace on the remote. */
    qa(): QaCounts;
}

/** The side bar's environment: this window, the windows it can bring forward, its quest's Q&A counts. */
export const DESK_USER_NOTIFICATIONS_ENV: UserNotificationsEnv = { thisWindowId, frontable: () => frontableWindows(), qa: windowQaCounts };

/** A remote page's environment (the page has no window of its own): the master, no front icon, every quest's counts. */
export const REMOTE_USER_NOTIFICATIONS_ENV: UserNotificationsEnv = {
    thisWindowId,
    frontable: () => [],
    qa: () => {
        try { return qaNewCounts(listQuestIds()); } catch { return { questions: 0, answers: 0, decisions: 0, suggested: 0, attention: 0 }; }
    },
};

/** The read marker's path (beside the dismissed set), when the log is configured. */
export function userSeenFile(): string | undefined {
    const log = notificationLogFile();
    return log ? path.join(path.dirname(log), USER_SEEN_FILE) : undefined;
}

/** How many rows no notifications page in front has shown yet (the Start Page's "unread notifications"). */
export function currentUnreadCount(): number {
    const file = userSeenFile();
    return unreadCount(currentUserRows(), file ? readSeen(file) : new Set());
}

/** The event ids the log holds now (the id sets drop the others). */
function knownEventIds(): Set<string> {
    const log = notificationLogFile();
    return new Set(log ? readNotificationEvents(log).map((e) => e.id) : []);
}

/**
 * One notifications page (the idea remote_control, part-notifications): the side bar's view at the desk, or a remote
 * page — the rows, the watcher of the log's folder, the 300 ms debounce, `post()` to its page host and the page's
 * messages, every outcome told through pageFeedback.ts (the desk's VS Code notifications, the remote page's toasts and
 * dialogs). The read marker: the rows not seen yet are marked seen while the page is in front (`inFront`), and stay
 * marked new on this page until it leaves the front ({@link leftFront}).
 */
export class UserNotificationsSession {
    private watcher?: fs.FSWatcher;
    private debounce?: ReturnType<typeof setTimeout>;
    private stale = false;
    /** The rows this page showed as new while in front: marked new until the page leaves the front. */
    private readonly fresh = new Set<string>();

    /**
     * `opts.inFront`: whether the page is in front now (the side bar visible; a remote page open); `opts.onOpen`: the open
     * count after each read (the view's badge); `opts.openRow`: a row to show unfolded (`?row=<event id>`).
     */
    constructor(readonly host: PageHost, private readonly opts: { env: UserNotificationsEnv; inFront: () => boolean; onOpen?: (open: number) => void; openRow?: string }) {}

    /** Whether the page is shown on a remote device. */
    get remote(): boolean { return remoteOf(this.host) !== undefined; }

    /** Follow the log's folder: the log (replaced when cut), the dismissed set and the read marker live there. */
    start(): void {
        const file = notificationLogFile();
        if (!file || this.watcher) { return; }
        try {
            fs.mkdirSync(path.dirname(file), { recursive: true });
            const names = new Set([path.basename(file), USER_DISMISSED_FILE, USER_SEEN_FILE]);
            this.watcher = fs.watch(path.dirname(file), (_event, changed) => {
                if (!changed || names.has(String(changed))) { this.soon(); }
            });
            this.watcher.on('error', () => { this.watcher?.close(); this.watcher = undefined; });
            this.watcher.unref?.();
        } catch (error) {
            reportException('userNotifications.watch', error);
        }
    }

    dispose(): void {
        this.watcher?.close();
        this.watcher = undefined;
        if (this.debounce) { clearTimeout(this.debounce); this.debounce = undefined; }
    }

    /** Post again soon (another window's asks changed: their inline forms follow). */
    refresh(): void { this.soon(); }

    /** The page came to the front again: post when something changed while it was hidden. */
    shown(): void { if (this.stale) { this.post(); } }

    /** The page left the front: what it marked new is plain from now on (it has been seen). */
    leftFront(): void { this.fresh.clear(); }

    /** Post the rows (in front), else only the open count; rows not seen yet are marked seen. */
    post(): void {
        try {
            const rows = currentUserRows();
            const open = openAskCount(rows);
            this.opts.onOpen?.(open);
            if (!this.opts.inFront()) { this.stale = true; return; }
            this.stale = false;
            const seenFile = userSeenFile();
            const unseen = unseenIds(rows, seenFile ? readSeen(seenFile) : new Set());
            for (const id of unseen) { this.fresh.add(id); }
            if (seenFile && unseen.length) { addSeen(seenFile, unseen, knownEventIds()); }
            const env = this.opts.env;
            const me = env.thisWindowId();
            // `frontWindow`: the window a row's icon brings forward, the live one of its quest after a reload (vscimpb172a).
            const front = entryFrontWindowResolver(me);
            // `release`: the release a row is about, opened in the RELEASE EXPLORER (10_cex4).
            const releaseOf = liveRowReleaseLookup();
            const posted = rowsWithAnswers(rows, me).map((r) => {
                const release = r.release ?? releaseOfRow(r, releaseOf);
                return { ...r, frontWindow: front(r.windowId, r.quest), ...(release ? { release } : {}), ...(this.fresh.has(r.id) ? { unread: true } : {}) };
            });
            void this.host.post({
                type: 'state', rows: posted, open, unread: posted.filter((r) => r.unread).length, thisWindow: me, frontable: env.frontable(), qa: env.qa(),
                remote: this.remote, ...(this.opts.openRow ? { openRow: this.opts.openRow } : {}),
            });
        } catch (error) {
            reportException('userNotifications.post', error);
        }
    }

    private soon(): void {
        if (this.debounce) { clearTimeout(this.debounce); }
        this.debounce = setTimeout(() => { this.debounce = undefined; this.post(); }, 300);
    }

    private dismiss(ids: string[]): void {
        const file = userDismissedFile();
        if (!file || !ids.length) { return; }
        addDismissed(file, ids, knownEventIds());
        this.post();
    }

    /** A message of the page (on the remote: one of its allow-list, the navigating ones mapped by the bridge). */
    async onMessage(msg: { type?: string; id?: unknown; tab?: unknown; response?: unknown; answers?: unknown }): Promise<void> {
        const host = this.host;
        const me = this.opts.env.thisWindowId();
        try {
            if (msg.type === 'ready') { this.post(); return; }
            if (this.remote && msg.type && USER_NOTIFICATIONS_NAVIGATE_TYPES.includes(msg.type)) { say(host, 'warning', ONLY_AT_DESK_TEXT); return; }
            // A row's icon: its window to the front (vscimpb172).
            if (await handleBringToFrontMessage(msg)) { return; }
            // A todo id link: the todo in the @TOM TODO side panel (pefix6).
            if (handleRevealTodoMessage(msg)) { return; }
            if (msg.type === 'openQa') { await vscode.commands.executeCommand(SHOW_ANSWERS_COMMAND, { tab: msg.tab === 'decisions' || msg.tab === 'answers' || msg.tab === 'suggested' || msg.tab === 'attention' ? msg.tab : 'questions' }); return; }
            if (msg.type === 'dismiss' && typeof msg.id === 'string') { this.dismiss([msg.id]); return; }
            if (msg.type === 'dismissAnswered') { this.dismiss(dismissibleAnsweredIds(currentUserRows())); return; }
            if (msg.type === 'openReleaseExplorer') {
                const m = msg as { release?: unknown; quest?: unknown };
                if (typeof m.release === 'string') { await vscode.commands.executeCommand('tomAi.showReleaseExplorer', { release: m.release, ...(typeof m.quest === 'string' ? { quest: m.quest } : {}) }); }
                return;
            }
            if (msg.type === 'openAnswer' && typeof msg.id === 'string') {
                // An answer (tomAi_answerUser): shown in the Q&A page; the store is the machine's, so any window's answer opens.
                const row = currentUserRows().find((r) => r.id === msg.id);
                if (row?.key) { await vscode.commands.executeCommand(SHOW_ANSWERS_COMMAND, { id: row.key }); }
                return;
            }
            if (msg.type === 'answerInline' && typeof msg.id === 'string') {
                // The row's own answer of an ask: here, or sent to its window.
                const row = currentUserRows().find((r) => r.id === msg.id);
                if (!row) { return; }
                const response = msg.response && typeof msg.response === 'object' ? msg.response as Record<string, unknown> : {};
                // A prompt button of the ask: where it is queued is asked first (needattn2), on this page; cancelled, nothing is sent.
                if (typeof response.promptIndex === 'number' && !(await withPromptTarget(response, rowPromptOrigin({ ...row, ask: rowAskView(row, me) }), promptTargetWhere(remoteOf(host))))) { return; }
                const result = answerRowAsk(row, response, me);
                say(host, result.ok ? 'status' : 'warning', result.message);
                this.soon();
                return;
            }
            if (msg.type === 'answerDecisions' && typeof msg.id === 'string') {
                const row = currentUserRows().find((r) => r.id === msg.id);
                if (!row) { return; }
                const result = answerRowDecisions(row, decisionAnswers(msg.answers), liveTodos);
                say(host, result.ok ? 'info' : 'warning', result.message);
                this.soon();
                return;
            }
            if (msg.type === 'decisionsDone' && typeof msg.id === 'string') {
                // Reset todo / Answer done, as in the Q and A editor: the fields written first, then the todo leaves
                // decision-needed (its row is answered by that status change).
                const row = currentUserRows().find((r) => r.id === msg.id);
                if (!row?.todo) { return; }
                const answers = decisionAnswers(msg.answers);
                if (Object.keys(answers).length) {
                    const written = answerRowDecisions(row, answers, liveTodos);
                    if (!written.ok) { say(host, 'warning', written.message); this.soon(); return; }
                }
                const released = releaseTodoDecisions(row.todo.quest, row.todo.id);
                if (released.ok) {
                    say(host, 'status', released.changed ? `${row.todo.id} is ${released.status} now.` : `${row.todo.id} was not waiting for decisions.`);
                } else {
                    say(host, 'error', released.error);
                }
                this.soon();
                return;
            }
            if (msg.type === 'skipDecisions' && typeof msg.id === 'string') {
                // Skip, as in the Q and A editor: the todo stays as it is; the row is dismissed (it stays in NOTIFICATIONS).
                const row = currentUserRows().find((r) => r.id === msg.id);
                if (!row?.todo) { return; }
                const result = skipTodoDecisions(row.todo.quest, row.todo.id);
                if (!result.ok) { say(host, 'error', result.error); return; }
                say(host, 'status', `${row.todo.id} skipped; it is back when the queue stops at it.`);
                this.dismiss([row.id]);
                return;
            }
            if (msg.type === 'deleteDecisionTodo' && typeof msg.id === 'string') {
                // Delete todo, as in the Q and A editor: asks first (on this page); the todo moves to the -deleted file.
                const row = currentUserRows().find((r) => r.id === msg.id);
                if (!row?.todo) { return; }
                const { quest, id } = row.todo;
                if (!(await confirmOn(host, deleteTodoConfirmation(quest, id)))) { return; }
                const result = deleteDecisionTodo(row.todo.quest, row.todo.id);
                if (!result.ok) { say(host, 'error', `The todo was not deleted: ${result.error}`); return; }
                say(host, 'status', `${id} deleted (moved to ${result.file}).`);
                this.dismiss([row.id]);
                return;
            }
            if (msg.type === 'continueCheckpoint' && typeof msg.id === 'string') {
                // A checkpoint of the queue (vscimpb188): here, or sent to its window.
                const row = currentUserRows().find((r) => r.id === msg.id);
                if (!row) { return; }
                const result = await continueCheckpointOfRow(row, me);
                say(host, result.ok ? 'status' : 'warning', result.message);
                this.soon();
                return;
            }
            if ((msg.type === 'answer' || msg.type === 'continueQueue') && typeof msg.id === 'string') {
                const row = currentUserRows().find((r) => r.id === msg.id);
                if (!row) { return; }
                const result = msg.type === 'answer' ? await answerRow(row, me) : await continueQueueOfRow(row, me);
                if (result.message) { say(host, result.ok ? 'info' : 'warning', result.message); }
                return;
            }
            if (msg.type === 'openAsk' && typeof msg.id === 'string') {
                const row = currentUserRows().find((r) => r.id === msg.id);
                if (row && !await openAskOfRow(row, me)) {
                    say(host, 'info', row.windowId === me ? 'This ask is no longer open.' : `This ask waits in another window (${row.quest || row.windowId}).`);
                }
            }
        } catch (error) {
            reportException('userNotifications.onMessage', error, { type: msg?.type });
        }
    }
}

/** What a desk-only message answers on the remote (the bridge maps the navigating ones before they get here). */
const ONLY_AT_DESK_TEXT = 'only at the desk';

/** Every notifications page open now: the side bar's and the remote pages. */
const sessions = new Set<UserNotificationsSession>();

/** The side bar's view: one session on the webview page host. */
class UserNotificationsViewProvider implements vscode.WebviewViewProvider {
    private session?: UserNotificationsSession;

    constructor(private readonly context: vscode.ExtensionContext) {}

    resolveWebviewView(view: vscode.WebviewView): void {
        const ext = this.context.extensionUri;
        view.webview.options = {
            enableScripts: true,
            localResourceRoots: [vscode.Uri.joinPath(ext, 'media'), vscode.Uri.joinPath(ext, 'node_modules', '@vscode', 'codicons', 'dist')],
        };
        const codiconsUri = view.webview.asWebviewUri(vscode.Uri.joinPath(ext, 'node_modules', '@vscode', 'codicons', 'dist', 'codicon.css'));
        view.webview.html = loadWebviewHtml(view.webview, 'userNotifications', { init: { codiconsUri: codiconsUri.toString() } });
        const session = new UserNotificationsSession(createWebviewPageHost(view), {
            env: DESK_USER_NOTIFICATIONS_ENV,
            inFront: () => view.visible,
            // The badge follows even while the view is hidden.
            onOpen: (open) => { view.badge = open ? { value: open, tooltip: `${open} waiting for your answer` } : undefined; },
        });
        this.session = session;
        sessions.add(session);
        view.webview.onDidReceiveMessage((msg) => { void session.onMessage(msg); });
        session.start();
        view.onDidChangeVisibility(() => { if (view.visible) { session.shown(); } else { session.leftFront(); } });
        view.onDidDispose(() => {
            sessions.delete(session);
            session.dispose();
            if (this.session === session) { this.session = undefined; }
        });
        session.post();
    }
}

/** Show the rows again on every notifications page (any window's open asks changed). */
export function refreshUserNotifications(): void {
    for (const s of sessions) { s.refresh(); }
}

/**
 * The notifications page on the remote (part-notifications): panel `userNotifications`, scope `machine`, the allow-list
 * of utils/userNotifications.ts; an ask, an answer, the Q&A tabs and a todo link lead to their remote pages, the
 * release explorer and bringing a window forward are only at the desk. `?row=<event id>` opens on that row unfolded.
 */
export function registerUserNotificationsRemote(context: { subscriptions: Array<{ dispose(): void }> }): void {
    const rowOf = (m: Record<string, unknown>): UserNotificationRow | undefined => (typeof m.id === 'string' ? currentUserRows().find((r) => r.id === m.id) : undefined);
    context.subscriptions.push(registerRemotePage({
        panelId: 'userNotifications',
        scope: 'machine',
        messages: USER_NOTIFICATIONS_REMOTE_MESSAGES,
        navigate: Object.fromEntries(USER_NOTIFICATIONS_NAVIGATE_TYPES.map((t) => [t, (m: Record<string, unknown>) => notificationNavigateUrl(m, rowOf(m))])),
        compose: () => ({ init: { codiconsUri: '/vendor/codicon.css' } }),
        createSession(host, ctx) {
            const session = new UserNotificationsSession(host, { env: REMOTE_USER_NOTIFICATIONS_ENV, inFront: () => true, ...(ctx.page.params.row ? { openRow: ctx.page.params.row } : {}) });
            sessions.add(session);
            session.start();
            return {
                onMessage: (message) => session.onMessage(message),
                dispose: () => { sessions.delete(session); session.dispose(); },
            };
        },
    }));
}

/** Register the USER NOTIFICATIONS view of @TOM INFO and its remote page. */
export function registerUserNotificationsView(context: vscode.ExtensionContext): void {
    const provider = new UserNotificationsViewProvider(context);
    context.subscriptions.push(registerGatedWebviewViewProvider(USER_NOTIFICATIONS_VIEW_ID, provider, { webviewOptions: { retainContextWhenHidden: true } }));
    registerUserNotificationsRemote(context);
}
