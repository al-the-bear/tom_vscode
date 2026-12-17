/**
 * The issue views of @TOM TODO (collab_execution 11_cex1; the design `_ai/quests/build_tom/issues_in_quests.md` § 9),
 * each a webview on the issue panel engine (`media/issueViews/`, `media/shared/issueEngine.js`), for the window's quest:
 *
 * - **INCOMING ISSUES** (`tomAi.incomingIssues`): the open reports of the quest's incoming repositories not yet taken
 *   in, read through the GitHub issue provider in batches with a cache; a repository that cannot be read is greyed.
 * - **ACCEPTED ISSUES** (`tomAi.acceptedIssues`): the quest's issue items from its issue files, the archive on request.
 * - **ISSUE VERIFICATION** (`tomAi.issueVerification`): the items' test entries with their states from issuekit.
 *
 * The view ids are stable: @TOM RELEASE (ISSUE VERIFICATION) and @TOM PRODUCT (the other two) take the views over with
 * these ids (10_rcy6, 10_rcy7). The views refresh on changes of the quest's issue files and on ↻ (which also clears the
 * cache of the repositories read). Every change of an issue goes through issuekit (11_cex2); these views only read.
 */

import * as path from 'path';
import * as vscode from 'vscode';

import { reportException } from './handler_shared.js';
import { registerGatedWebviewViewProvider } from './webviewViewGate';
import { loadWebviewHtml } from '../utils/webviewLoader';
import { WsPaths } from '../utils/workspacePaths';
import { acceptedState, incomingState, issueReportsLoader, verificationState, type IssueViewsPorts } from '../services/issueViews';
import { liveIssueViewsPorts } from './issueViewsLive';

/** The views' ids — stable across the side bars that take them over. */
export const ISSUE_VIEW_IDS = {
    incoming: 'tomAi.incomingIssues',
    accepted: 'tomAi.acceptedIssues',
    verification: 'tomAi.issueVerification',
} as const;

export type IssueViewMode = keyof typeof ISSUE_VIEW_IDS;

class IssueViewProvider implements vscode.WebviewViewProvider {
    private view?: vscode.WebviewView;
    private subscriptions: vscode.Disposable[] = [];
    private timer?: ReturnType<typeof setTimeout>;
    private archived = false;

    constructor(private readonly extensionUri: vscode.Uri, private readonly mode: IssueViewMode, private readonly ports: IssueViewsPorts) {}

    resolveWebviewView(view: vscode.WebviewView): void {
        this.view = view;
        view.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'media')] };
        view.webview.html = loadWebviewHtml(view.webview, 'issueViews', { init: { mode: this.mode } });
        view.webview.onDidReceiveMessage((m) => void this.onMessage(m));
        view.onDidChangeVisibility(() => { if (view.visible) { this.soon(0); } });
        view.onDidDispose(() => { for (const s of this.subscriptions.splice(0)) { s.dispose(); } this.view = undefined; });
        const questsRoot = WsPaths.ai('quests');
        if (questsRoot && this.mode !== 'incoming') {
            const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(questsRoot), '*/issues*.todo.yaml'));
            this.subscriptions.push(w, w.onDidChange(() => this.soon()), w.onDidCreate(() => this.soon()), w.onDidDelete(() => this.soon()));
        }
    }

    private soon(delay = 400): void {
        if (this.timer) { clearTimeout(this.timer); }
        this.timer = setTimeout(() => { this.timer = undefined; void this.post(); }, delay);
    }

    private quest(): string {
        const q = WsPaths.getWorkspaceQuestId();
        return q && q !== 'default' ? q : '';
    }

    private async post(): Promise<void> {
        const view = this.view;
        if (!view) { return; }
        const quest = this.quest();
        try {
            if (!quest) { void view.webview.postMessage({ type: 'state', state: { quest: '' } }); return; }
            if (this.mode === 'accepted') {
                void view.webview.postMessage({ type: 'state', state: acceptedState(this.ports, quest, this.archived) });
                return;
            }
            if (this.mode === 'verification') {
                void view.webview.postMessage({ type: 'state', state: await verificationState(this.ports, quest) });
                return;
            }
            // INCOMING: each batch shown as it arrives, then the whole.
            const rows: unknown[] = [];
            const greyed: Array<{ key: string; error: string }> = [];
            const state = await incomingState(this.ports, quest, issueReportsLoader(this.ports), (part, partGreyed) => {
                rows.push(...part);
                greyed.push(...partGreyed);
                void view.webview.postMessage({ type: 'state', state: { quest, rows, greyed, loading: true } });
            });
            void view.webview.postMessage({ type: 'state', state });
        } catch (e) {
            reportException(`issueViews.${this.mode}`, e);
            void view.webview.postMessage({ type: 'state', state: { quest, rows: [], groups: [], issuekit: (e as Error).message } });
        }
    }

    private async onMessage(msg: { type?: string; on?: boolean; url?: string; file?: string; id?: string }): Promise<void> {
        try {
            switch (msg.type) {
                case 'ready':
                    await this.post();
                    return;
                case 'refresh':
                    if (this.mode === 'incoming') { issueReportsLoader(this.ports).clear(); }
                    await this.post();
                    return;
                case 'archived':
                    this.archived = msg.on === true;
                    await this.post();
                    return;
                case 'openExternal':
                    if (msg.url && /^https:\/\//.test(msg.url)) { await vscode.env.openExternal(vscode.Uri.parse(msg.url)); }
                    return;
                case 'openItem':
                    await openIssueItem(this.ports, this.quest(), String(msg.file ?? ''), String(msg.id ?? ''));
                    return;
            }
        } catch (e) {
            reportException('issueViews.onMessage', e, { type: msg?.type });
        }
    }
}

/** Open issue file `file` of `quest` at the item `id` (its `id:` line). */
async function openIssueItem(ports: IssueViewsPorts, quest: string, file: string, id: string): Promise<void> {
    const folder = ports.questFolder(quest);
    if (!folder || !file || file.includes('/') || file.includes('\\')) { return; }
    const doc = await vscode.workspace.openTextDocument(path.join(folder, file));
    const line = Math.max(0, doc.getText().split('\n').findIndex((l) => new RegExp(`^\\s*-?\\s*id:\\s*['"]?${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]?\\s*$`).test(l)));
    const at = new vscode.Position(line, 0);
    await vscode.window.showTextDocument(doc, { selection: new vscode.Range(at, at) });
}

/** Register the three issue views (in @TOM TODO; their ids are kept wherever they move). */
export function registerIssueViews(context: vscode.ExtensionContext, ports: IssueViewsPorts = liveIssueViewsPorts()): vscode.Disposable[] {
    return (Object.keys(ISSUE_VIEW_IDS) as IssueViewMode[]).map((mode) =>
        registerGatedWebviewViewProvider(ISSUE_VIEW_IDS[mode], new IssueViewProvider(context.extensionUri, mode, ports), { webviewOptions: { retainContextWhenHidden: true } }));
}
