/**
 * SESSIONS — the @TOM sidebar view listing the active quest's named sessions
 * (above SESSION TODOS): every `<name>.session.json` of the quest's history
 * folder plus the implicit `default` (the prompt queue's) and `chat` (the
 * ANTHROPIC panel's) sessions, with base, lifetime, profile and model,
 * whether each has a conversation yet and when it was last used
 * (src/utils/sessionsViewRows.ts).
 *
 * - Add (title-bar icon, `tomAi.sessions.add`): the session picker's
 *   new-session path; the file is written at once.
 * - Trail and memory (row, a toggle): whether the session's turns go into the
 *   host trail `history/trail.<host>.md` and so into memory and the history
 *   (`contributesToTrailAndMemory` of its file; a session without a file is on).
 * - Reset (row): forget the conversation — its history (compacted blocks,
 *   rolling tail, accumulator) and its SDK session id — and keep base,
 *   lifetime, profile and its trails.
 * - Delete (row, confirmed, naming what goes): remove the session with its
 *   whole storage — `history/<host>/sessions/<name>/` (history, live trail,
 *   raw trail, tool results; the quest memory, `_ai/quests/<quest>/memory/`,
 *   stays); refused while another session is based on
 *   it. `default` and `chat` have no file: Delete removes their storage only.
 * - Remove unused sessions (title-bar icon, `tomAi.sessions.removeUnused`):
 *   a multi-picker of the named sessions nothing uses any more
 *   (src/utils/unusedSessions.ts: no queue item still to run, no process
 *   definition and no other session names them), those without a
 *   conversation ticked; the ticked ones are deleted like Delete does, after
 *   one confirmation.
 *
 * - The informed session `default@quest-keeper` (02_cex4, services/questKeeper.ts): its state — not read in,
 *   reading in, informed, read-in failed, compacting — with the read-in's summary, and **Inform now** (queues
 *   the read-in at the front of the hidden `quest-keeper` lane).
 *
 * The view refreshes when
 * this store writes or removes a session file, when the folder changes on
 * disk (another window), and when it becomes visible.
 *
 * View: `tomAi.sessions`. Assets: `media/sessionsView/`.
 */

import { wireQuestHintMessages } from './questHint-handler';
import * as fs from 'fs';
import * as vscode from 'vscode';
import { registerGatedWebviewViewProvider } from './webviewViewGate';

import { deleteSession, listSessions, onSessionsChanged, setContributesToTrailAndMemory, setSessionProfilePin } from '../services/agentSdkSessionStore';
import { lookupProfile, pinnedProfileOf, type ProfileSection } from '../utils/sessionSpecs';
import { loadSendToChatConfig } from '../utils/sendToChatConfig';
import { sessionRun } from '../utils/runSessions';
import { clearSessionConversation } from '../services/directSessionHistory';
import { hostHistoryFolder, removeSessionStorage } from '../services/sessionStorage';
import { sessionTodoCounts } from '../services/sessionTodoFiles';
import { readTodoFile } from '../managers/questTodoManager';
import { deleteSessionDetail } from '../utils/sessionSelection';
import { AnthropicHandler } from './anthropic-handler';
import { loadWebviewHtml } from '../utils/webviewLoader';
import { sessionRows } from '../utils/sessionsViewRows';
import { WsPaths } from '../utils/workspacePaths';
import { newSessionViaPicker, sessionsFolder } from './sessionPicker';
import { PromptQueueManager } from '../managers/promptQueueManager';
import { ProcessStateStore } from '../managers/processStateStore';
import { planUnusedSessions } from '../utils/unusedSessions';
import { isRunDefaultSession } from '../utils/runSessions';
import { KEEPER_SESSION, keeperView } from '../services/questKeeper';
import { questKeeper, readKeeperState } from '../services/questKeeperLive';

export const SESSIONS_VIEW_ID = 'tomAi.sessions';
export const ADD_SESSION_COMMAND = 'tomAi.sessions.add';
export const REMOVE_UNUSED_SESSIONS_COMMAND = 'tomAi.sessions.removeUnused';

/** Each session's todo counts (services/sessionTodoFiles.ts), by name. */
function todoCountsBySession(historyRoot: string): Record<string, { open: number; total: number }> {
    const out: Record<string, { open: number; total: number }> = {};
    for (const c of sessionTodoCounts(historyRoot, (file) => readTodoFile(file).map((t) => String(t.status ?? 'not-started')))) {
        out[c.session] = { open: c.open, total: c.total };
    }
    return out;
}

class SessionsViewProvider implements vscode.WebviewViewProvider {
    private view?: vscode.WebviewView;
    private watchers: fs.FSWatcher[] = [];
    private watchedFolder?: string;

    constructor(private readonly context: vscode.ExtensionContext) {
        const unsubscribe = onSessionsChanged(() => this.send());
        context.subscriptions.push({ dispose: () => { unsubscribe(); this.unwatch(); } });
    }

    resolveWebviewView(webviewView: vscode.WebviewView): void {
        this.view = webviewView;
        const extensionUri = this.context.extensionUri;
        webviewView.webview.options = {
            enableScripts: true,
            localResourceRoots: [
                vscode.Uri.joinPath(extensionUri, 'media'),
                vscode.Uri.joinPath(extensionUri, 'node_modules', '@vscode', 'codicons', 'dist'),
            ],
        };
        webviewView.webview.html = loadWebviewHtml(webviewView.webview, 'sessionsView', {
            init: {
                codiconsUri: webviewView.webview.asWebviewUri(
                    vscode.Uri.joinPath(extensionUri, 'node_modules', '@vscode', 'codicons', 'dist', 'codicon.css'),
                ).toString(),
            },
        });
        webviewView.webview.onDidReceiveMessage((msg) => void this.handle(msg), undefined, this.context.subscriptions);
        // The "no quest is open" banner (media/shared/questHint.js).
        this.context.subscriptions.push(wireQuestHintMessages(webviewView.webview));
        webviewView.onDidChangeVisibility(() => { if (webviewView.visible) { this.send(); } });
        // The informed session's state follows its read-in and compaction items (02_cex4).
        try {
            let timer: ReturnType<typeof setTimeout> | undefined;
            const sub = PromptQueueManager.instance.onDidChange(() => {
                if (timer || !webviewView.visible) { return; }
                timer = setTimeout(() => { timer = undefined; this.send(); }, 1000);
            });
            this.context.subscriptions.push(sub, { dispose: () => { if (timer) { clearTimeout(timer); } } });
        } catch { /* the queue is not started: the view refreshes on visibility */ }
        webviewView.onDidDispose(() => { this.unwatch(); this.view = undefined; });
    }

    /** Re-read the folder and post the rows; (re)watch the active quest's folder. */
    send(): void {
        if (!this.view) { return; }
        const quest = WsPaths.getWorkspaceQuestId();
        if (!quest) {
            void this.view.webview.postMessage({ type: 'state', quest: '', rows: [] });
            return;
        }
        const folder = sessionsFolder(quest);
        this.watch(folder);
        let rows: ReturnType<typeof sessionRows> = [];
        try { rows = sessionRows(listSessions(folder)); } catch { /* an unreadable folder lists nothing */ }
        // Each session's todos (its open and all), shown beside its name.
        const todos = todoCountsBySession(folder);
        // The informed session's state and summary (02_cex4).
        const keeper = keeperView(readKeeperState(folder), PromptQueueManager.instance.items);
        void this.view.webview.postMessage({
            type: 'state', quest,
            rows: rows.map((r) => ({ ...r, todos: todos[r.name], effectiveProfile: effectiveProfileOf(r.name), ...(r.name === KEEPER_SESSION ? { keeper } : {}) })),
        });
    }

    /**
     * Session files written by another window: watch this host's folder `history/<host>/` — their files are
     * `<name>.session.json`.
     */
    private watch(historyRoot: string): void {
        if (this.watchedFolder === historyRoot && this.watchers.length > 0) { return; }
        this.unwatch();
        for (const folder of [hostHistoryFolder(historyRoot)]) {
            if (!fs.existsSync(folder)) { continue; }
            try {
                const watcher = fs.watch(folder, (_event, file) => {
                    if (!file || String(file).endsWith('.session.json')) { this.send(); }
                });
                // A watcher can fail after it started (EMFILE): log it and live on the store's notifications.
                watcher.on('error', () => { this.unwatch(); });
                this.watchers.push(watcher);
                this.watchedFolder = historyRoot;
            } catch {
                /* the store's notifications and visibility still refresh the view */
            }
        }
    }

    private unwatch(): void {
        for (const w of this.watchers) { try { w.close(); } catch { /* already closed */ } }
        this.watchers = [];
        this.watchedFolder = undefined;
    }

    private async handle(msg: { type: string; name?: string; value?: boolean }): Promise<void> {
        const quest = WsPaths.getWorkspaceQuestId();
        const folder = quest ? sessionsFolder(quest) : '';
        switch (msg.type) {
            case 'ready':
                this.send();
                break;
            case 'informNow': {
                const keeper = questKeeper();
                if (!keeper) { void vscode.window.showWarningMessage('The quest keeper runs only in a quest\'s window.'); break; }
                const result = await keeper.informNow();
                void vscode.window.showInformationMessage(result.queued
                    ? `Inform now: the read-in ${result.readInId} is queued at the front of the quest-keeper lane.`
                    : `Inform now: ${result.reason ?? 'nothing queued'}.`);
                this.send();
                break;
            }
            case 'trail':
                // The session's trail and memory contribution, on or off (its file; a session without one stays on).
                if (folder && msg.name && typeof msg.value === 'boolean') {
                    setContributesToTrailAndMemory(folder, msg.name, msg.value);
                    this.send();
                }
                break;
            case 'pin': {
                // The session's profile pin (profkind1): a pinned profile is the session's own; unpinned it follows the
                // run's and the quest's default.
                if (!folder || !msg.name) { break; }
                const section = loadSendToChatConfig()?.anthropic as ProfileSection | undefined;
                const current = pinnedProfileOf(listSessions(folder).find((r) => r.name === msg.name));
                const profiles = ((section?.profiles ?? []) as Array<{ id?: string; name?: string }>).filter((p) => p?.id);
                const picked = await vscode.window.showQuickPick([
                    { label: 'Not pinned', description: 'follows the run\'s and the quest\'s default profile', id: '' },
                    ...profiles.map((p) => ({ label: p.name || p.id!, description: `${p.id}${p.id === current ? ' · pinned now' : ''}`, id: p.id! })),
                ], { title: `Pin a profile to ${msg.name}`, placeHolder: current ? `Pinned: ${current}` : 'Not pinned now' });
                if (!picked) { break; }
                setSessionProfilePin(folder, msg.name, picked.id || undefined, picked.id ? lookupProfile(section, picked.id)?.model : undefined);
                this.send();
                break;
            }
            case 'reset':
                if (folder && msg.name === KEEPER_SESSION && questKeeper()) {
                    // The informed session reads itself in again (profkind1: "out of date" never means "uninformed").
                    const fresh = await questKeeper()!.startFresh();
                    AnthropicHandler.instance.clearSession(msg.name);
                    void vscode.window.showInformationMessage(fresh.queued ? `Reset: the quest keeper reads itself in again (${fresh.readInId}).` : `Reset: ${fresh.reason ?? 'the read-in is queued already'}.`);
                    this.send();
                    break;
                }
                if (folder && msg.name) {
                    // The conversation goes (history and SDK id, the history files kept aside); trails and memory stay.
                    clearSessionConversation(folder, msg.name);
                    AnthropicHandler.instance.clearSession(msg.name);
                    this.send();
                }
                break;
            case 'delete': {
                if (!folder || !msg.name || !quest) { break; }
                const open = todoCountsBySession(folder)[msg.name]?.open ?? 0;
                const answer = await vscode.window.showWarningMessage(
                    open > 0
                        ? `Delete the session "${msg.name}" and its ${open} open todo${open === 1 ? '' : 's'}?`
                        : `Delete the session "${msg.name}"?`,
                    { modal: true, detail: deleteSessionDetail(quest, msg.name, open) },
                    'Delete',
                );
                if (answer !== 'Delete') { break; }
                const result = deleteSession(folder, msg.name);
                if (!result.ok) { void vscode.window.showWarningMessage(result.error); this.send(); break; }
                AnthropicHandler.instance.clearSession(msg.name);
                removeSessionStorage(folder, msg.name);
                this.send();
                break;
            }
        }
    }
}

/** The profile session `name`'s next prompt runs with and where it comes from (profkind1); undefined when unknown. */
function effectiveProfileOf(name: string): { id?: string; source?: string } | undefined {
    try { return PromptQueueManager.instance.runProfileChoice(sessionRun(name), name); } catch { return undefined; }
}

/** Register the SESSIONS view and its add command. */
export function registerSessionsView(context: vscode.ExtensionContext): void {
    const provider = new SessionsViewProvider(context);
    context.subscriptions.push(
        registerGatedWebviewViewProvider(SESSIONS_VIEW_ID, provider, {
            webviewOptions: { retainContextWhenHidden: true },
        }),
        vscode.commands.registerCommand(ADD_SESSION_COMMAND, async () => {
            const quest = WsPaths.getWorkspaceQuestId();
            if (!quest) {
                void vscode.window.showWarningMessage('Sessions belong to a quest: there is no active quest.');
                return;
            }
            await newSessionViaPicker(quest);
            provider.send();
        }),
        vscode.commands.registerCommand(REMOVE_UNUSED_SESSIONS_COMMAND, async () => {
            await removeUnusedSessions();
            provider.send();
        }),
    );
}

/**
 * Offer the quest's unused sessions in a multi-picker and delete the ticked
 * ones with their storage. Refuses when the queue or the process definitions
 * cannot be read: without them a session in use could look unused.
 */
async function removeUnusedSessions(): Promise<void> {
    const quest = WsPaths.getWorkspaceQuestId();
    if (!quest) {
        void vscode.window.showWarningMessage('Sessions belong to a quest: there is no active quest.');
        return;
    }
    let queue: PromptQueueManager;
    try { queue = PromptQueueManager.instance; } catch {
        void vscode.window.showWarningMessage('The prompt queue is not loaded yet, so it is unknown which sessions it still uses. Try again in a moment.');
        return;
    }
    const processes = ProcessStateStore.instance;
    if (!processes) {
        void vscode.window.showWarningMessage('The process definitions are not loaded yet, so it is unknown which sessions they name. Try again in a moment.');
        return;
    }
    // Why: a run's sessions (`<session>@<run>`) are kept while their run exists; without the runs they would look unused.
    const runs = processes.runs().map((r) => r.run);
    if (runs.length === 0) {
        void vscode.window.showWarningMessage('The quest\'s process runs could not be read, so it is unknown which run sessions are in use. Try again in a moment.');
        return;
    }
    const folder = sessionsFolder(quest);
    const plan = planUnusedSessions({
        rows: sessionRows(listSessions(folder)),
        queueItems: queue.items,
        queueDefaultSession: queue.defaultAgentSdkSession,
        processes: [...processes.definitions().values()],
        runs,
    });
    const namedKept = plan.kept.filter((k) => !isRunDefaultSession(k.name) && k.name !== 'chat');
    if (plan.offered.length === 0) {
        void vscode.window.showInformationMessage(`No unused sessions in ${quest}.` +
            (namedKept.length ? ` In use: ${namedKept.map((k) => `${k.name} (${k.reason})`).join('; ')}.` : ''));
        return;
    }
    const picked = await vscode.window.showQuickPick(
        plan.offered.map((o) => ({ label: o.name, description: o.detail, picked: o.preselected })),
        {
            canPickMany: true,
            title: `Remove unused sessions — ${quest}`,
            placeHolder: 'Tick the sessions to delete (those without a conversation are ticked)' +
                (namedKept.length ? `; kept because in use: ${namedKept.map((k) => k.name).join(', ')}` : ''),
            ignoreFocusOut: true,
        },
    );
    if (!picked || picked.length === 0) { return; }
    const names = picked.map((p) => p.label);
    const todoCounts = todoCountsBySession(folder);
    const withTodos = names.filter((n) => (todoCounts[n]?.open ?? 0) > 0).map((n) => `${n} (${todoCounts[n].open} open)`);
    const answer = await vscode.window.showWarningMessage(
        `Delete ${names.length} session${names.length === 1 ? '' : 's'}?`,
        {
            modal: true,
            detail: `${names.join(', ')}\n\nEach goes with its whole storage: history, trails, tool results and its session todos. The quest memory stays.`
                + (withTodos.length ? `\n\nWith open todos: ${withTodos.join(', ')}.` : ''),
        },
        'Delete',
    );
    if (answer !== 'Delete') { return; }
    const failed: string[] = [];
    for (const name of names) {
        const result = deleteSession(folder, name);
        if (!result.ok) { failed.push(result.error); continue; }
        AnthropicHandler.instance.clearSession(name);
        removeSessionStorage(folder, name);
    }
    const deleted = names.length - failed.length;
    if (failed.length > 0) {
        void vscode.window.showWarningMessage(`Deleted ${deleted} session${deleted === 1 ? '' : 's'}; not deleted: ${failed.join(' ')}`);
    } else {
        void vscode.window.showInformationMessage(`Deleted ${deleted} session${deleted === 1 ? '' : 's'} of ${quest}.`);
    }
}
