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
import { USER_DISMISSED_FILE, addDismissed, dismissibleAnsweredIds, openAskCount, readDismissed, releaseOfRow, userNotificationRows, type RowReleaseLookup, type UserNotificationRow } from '../utils/userNotifications';
import { userInteractions } from '../services/userInteractions';
import { SHOW_USER_INTERACTION_COMMAND } from './userInteractionPanel';
import { sendWindowRequest } from '../services/windowRequests';
import { otherControlWindows, requestTargetOf } from './queueControlHost';
import { qaNewCounts } from '../services/qaPageData';
import { answerRowAsk, answerRowDecisions, revealRowMdAsk, rowAskView, rowDecisions, type RowAskView, type RowDecision, type TodoAccess } from '../services/inlineAnswers';
import { findTodoById, updateTodo } from '../managers/questTodoManager';
import { deleteDecisionTodo, releaseTodoDecisions, skipTodoDecisions, withPromptTarget, type PromptOrigin } from './qaPanel-handler';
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
            const t = findTodoById(quest, id) as unknown as { release?: unknown } | undefined;
            return t && typeof t.release === 'string' ? { release: t.release } : undefined;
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
    find: (quest, id) => findTodoById(quest, id),
    update: (quest, id, fields) => updateTodo(quest, id, fields as Parameters<typeof updateTodo>[2]),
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
        const { PromptQueueManager } = await import('../managers/promptQueueManager.js');
        PromptQueueManager.instance.setRunAutoSend(target.run, true, 'user: Continue in USER NOTIFICATIONS');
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
        const { PromptQueueManager } = await import('../managers/promptQueueManager.js');
        return PromptQueueManager.instance.continueCheckpoint(target.itemId)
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

class UserNotificationsViewProvider implements vscode.WebviewViewProvider {
    private view?: vscode.WebviewView;
    private watcher?: fs.FSWatcher;
    private debounce?: ReturnType<typeof setTimeout>;
    private stale = false;

    constructor(private readonly context: vscode.ExtensionContext) {}

    /** Post again soon (another window's asks changed: their inline forms follow). */
    refresh(): void { this.soon(); }

    resolveWebviewView(view: vscode.WebviewView): void {
        this.view = view;
        const ext = this.context.extensionUri;
        view.webview.options = {
            enableScripts: true,
            localResourceRoots: [vscode.Uri.joinPath(ext, 'media'), vscode.Uri.joinPath(ext, 'node_modules', '@vscode', 'codicons', 'dist')],
        };
        const codiconsUri = view.webview.asWebviewUri(vscode.Uri.joinPath(ext, 'node_modules', '@vscode', 'codicons', 'dist', 'codicon.css'));
        view.webview.html = loadWebviewHtml(view.webview, 'userNotifications', { init: { codiconsUri: codiconsUri.toString() } });
        view.webview.onDidReceiveMessage((msg) => { void this.onMessage(msg); });
        this.watch();
        view.onDidChangeVisibility(() => { if (view.visible && this.stale) { this.post(); } });
        view.onDidDispose(() => {
            this.view = undefined;
            this.watcher?.close();
            this.watcher = undefined;
            if (this.debounce) { clearTimeout(this.debounce); }
        });
        this.post();
    }

    /** Post the rows; the badge follows even while the view is hidden. */
    post(): void {
        if (!this.view) { return; }
        try {
            const rows = currentUserRows();
            const open = openAskCount(rows);
            this.view.badge = open ? { value: open, tooltip: `${open} waiting for your answer` } : undefined;
            if (!this.view.visible) { this.stale = true; return; }
            this.stale = false;
            // `frontable`: the windows a row's icon can bring to the front (vscimpb172).
            // `frontWindow`: the window a row's icon brings forward, the live one of its quest after a reload (vscimpb172a).
            const front = entryFrontWindowResolver(thisWindowId());
            // `release`: the release a row is about, opened in the RELEASE EXPLORER (10_cex4).
            const releaseOf = liveRowReleaseLookup();
            void this.view.webview.postMessage({ type: 'state', rows: rowsWithAnswers(rows, thisWindowId()).map((r) => {
                const release = r.release ?? releaseOfRow(r, releaseOf);
                return { ...r, frontWindow: front(r.windowId, r.quest), ...(release ? { release } : {}) };
            }), open, thisWindow: thisWindowId(), frontable: frontableWindows(), qa: windowQaCounts() });
        } catch (error) {
            reportException('userNotifications.post', error);
        }
    }

    private soon(): void {
        if (this.debounce) { clearTimeout(this.debounce); }
        this.debounce = setTimeout(() => { this.debounce = undefined; this.post(); }, 300);
    }

    /** Watch the log's folder: the log (replaced when cut) and the dismissed set live there. */
    private watch(): void {
        const file = notificationLogFile();
        if (!file) { return; }
        try {
            fs.mkdirSync(path.dirname(file), { recursive: true });
            const names = new Set([path.basename(file), USER_DISMISSED_FILE]);
            this.watcher = fs.watch(path.dirname(file), (_event, changed) => {
                if (!changed || names.has(String(changed))) { this.soon(); }
            });
            this.watcher.on('error', () => { this.watcher?.close(); this.watcher = undefined; });
        } catch (error) {
            reportException('userNotifications.watch', error);
        }
    }

    private dismiss(ids: string[]): void {
        const file = userDismissedFile();
        const log = notificationLogFile();
        if (!file || !log || !ids.length) { return; }
        addDismissed(file, ids, new Set(readNotificationEvents(log).map((e) => e.id)));
        this.post();
    }

    private async onMessage(msg: { type?: string; id?: unknown; tab?: unknown; response?: unknown; answers?: unknown }): Promise<void> {
        try {
            if (msg.type === 'ready') { this.post(); return; }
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
                // A prompt button of the ask: where it is queued is asked here first (needattn2); cancelled, nothing is sent.
                if (typeof response.promptIndex === 'number' && !(await withPromptTarget(response, rowPromptOrigin({ ...row, ask: rowAskView(row, thisWindowId()) })))) { return; }
                const result = answerRowAsk(row, response, thisWindowId());
                void (result.ok ? vscode.window.setStatusBarMessage(`Tom AI: ${result.message}`, 4000) : vscode.window.showWarningMessage(result.message));
                this.soon();
                return;
            }
            if (msg.type === 'answerDecisions' && typeof msg.id === 'string') {
                const row = currentUserRows().find((r) => r.id === msg.id);
                if (!row) { return; }
                const result = answerRowDecisions(row, decisionAnswers(msg.answers), liveTodos);
                void (result.ok ? vscode.window.showInformationMessage(result.message) : vscode.window.showWarningMessage(result.message));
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
                    if (!written.ok) { void vscode.window.showWarningMessage(written.message); this.soon(); return; }
                }
                const released = releaseTodoDecisions(row.todo.quest, row.todo.id);
                if (released.ok) {
                    void vscode.window.setStatusBarMessage(released.changed ? `Tom AI: ${row.todo.id} is ${released.status} now.` : `Tom AI: ${row.todo.id} was not waiting for decisions.`, 4000);
                } else {
                    void vscode.window.showErrorMessage(released.error);
                }
                this.soon();
                return;
            }
            if (msg.type === 'skipDecisions' && typeof msg.id === 'string') {
                // Skip, as in the Q and A editor: the todo stays as it is; the row is dismissed (it stays in NOTIFICATIONS).
                const row = currentUserRows().find((r) => r.id === msg.id);
                if (!row?.todo) { return; }
                const result = skipTodoDecisions(row.todo.quest, row.todo.id);
                if (!result.ok) { void vscode.window.showErrorMessage(result.error); return; }
                void vscode.window.setStatusBarMessage(`Tom AI: ${row.todo.id} skipped; it is back when the queue stops at it.`, 4000);
                this.dismiss([row.id]);
                return;
            }
            if (msg.type === 'deleteDecisionTodo' && typeof msg.id === 'string') {
                // Delete todo, as in the Q and A editor: asks first; the todo moves to the -deleted file.
                const row = currentUserRows().find((r) => r.id === msg.id);
                if (!row?.todo) { return; }
                const { quest, id } = row.todo;
                const ok = await vscode.window.showWarningMessage(`Delete todo ${id}?`, { modal: true, detail: `It moves to the -deleted file of quest ${quest}, from where it can be restored.` }, 'Delete todo');
                if (ok !== 'Delete todo') { return; }
                const result = deleteDecisionTodo(row.todo.quest, row.todo.id);
                if (!result.ok) { void vscode.window.showErrorMessage(`The todo was not deleted: ${result.error}`); return; }
                void vscode.window.setStatusBarMessage(`Tom AI: ${id} deleted (moved to ${result.file}).`, 4000);
                this.dismiss([row.id]);
                return;
            }
            if (msg.type === 'continueCheckpoint' && typeof msg.id === 'string') {
                // A checkpoint of the queue (vscimpb188): here, or sent to its window.
                const row = currentUserRows().find((r) => r.id === msg.id);
                if (!row) { return; }
                const result = await continueCheckpointOfRow(row);
                void (result.ok ? vscode.window.setStatusBarMessage(`Tom AI: ${result.message}`, 4000) : vscode.window.showWarningMessage(result.message));
                this.soon();
                return;
            }
            if ((msg.type === 'answer' || msg.type === 'continueQueue') && typeof msg.id === 'string') {
                const row = currentUserRows().find((r) => r.id === msg.id);
                if (!row) { return; }
                const result = msg.type === 'answer' ? await answerRow(row) : await continueQueueOfRow(row);
                if (result.message) { void (result.ok ? vscode.window.showInformationMessage(result.message) : vscode.window.showWarningMessage(result.message)); }
                return;
            }
            if (msg.type === 'openAsk' && typeof msg.id === 'string') {
                const row = currentUserRows().find((r) => r.id === msg.id);
                if (row && !await openAskOfRow(row)) {
                    void vscode.window.showInformationMessage(row.windowId === thisWindowId() ? 'This ask is no longer open.' : `This ask waits in another window (${row.quest || row.windowId}).`);
                }
            }
        } catch (error) {
            reportException('userNotifications.onMessage', error, { type: msg?.type });
        }
    }
}

let activeProvider: UserNotificationsViewProvider | undefined;

/** Show the rows again (any window's open asks changed); nothing before the view is registered. */
export function refreshUserNotifications(): void {
    activeProvider?.refresh();
}

/** Register the USER NOTIFICATIONS view of @TOM INFO. */
export function registerUserNotificationsView(context: vscode.ExtensionContext): void {
    const provider = new UserNotificationsViewProvider(context);
    activeProvider = provider;
    context.subscriptions.push(registerGatedWebviewViewProvider(USER_NOTIFICATIONS_VIEW_ID, provider, { webviewOptions: { retainContextWhenHidden: true } }));
}
