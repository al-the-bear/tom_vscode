/**
 * The issue views (collab_execution 11_cex1; the design `_ai/quests/build_tom/issues_in_quests.md` § 9),
 * each a webview on the issue panel engine (`media/issueViews/`, `media/shared/issueEngine.js`), for the window's quest:
 *
 * - **INCOMING ISSUES** (`tomAi.incomingIssues`): the open reports of the quest's incoming repositories not yet taken
 *   in, read through the GitHub issue provider in batches with a cache; a repository that cannot be read is greyed.
 * - **ACCEPTED ISSUES** (`tomAi.acceptedIssues`): the quest's issue items from its issue files, the archive on request.
 * - **ISSUE VERIFICATION** (`tomAi.issueVerification`): the items' test entries with their states from issuekit.
 *
 * INCOMING ISSUES and ACCEPTED ISSUES sit in @TOM PRODUCT (10_rcy7) and show the window's selected product's issues — an
 * item's `product`, a report whose repository holds a project of the product (`scopeIssueRows`) — or with *Whole quest*
 * every issue of the quest; ISSUE VERIFICATION sits in @TOM RELEASE (10_rcy6). The ids stayed when they moved. The views refresh on changes of the quest's issue files and on ↻ (which also clears the
 * cache of the repositories read).
 *
 * The buttons (11_cex2; handlers/issueButtons.ts, services/issueActions.ts) change issues through issuekit only:
 * INCOMING's Accept, Reject, Forward to quest… (`issuekit :forward`), Analyse and decide (disabled without an issue-evaluation process) and Start emergency
 * release; ACCEPTED's status menu (the issue flow's moves the user may make), Analyse (the issue-evaluation process on the issue
 * item itself; disabled without one), New issue, Start emergency release
 * (disabled while no release start is registered), Open in release planning, and Confirmed / Not fixed on an issue whose
 * reporter is asked; VERIFICATION's Verify with its result line. A button's answer shows as the view's note line.
 */

import * as path from 'path';
import * as vscode from 'vscode';

import { reportException } from './handler_shared.js';
import { registerGatedWebviewViewProvider } from './webviewViewGate';
import { loadWebviewHtml } from '../utils/webviewLoader';
import { WsPaths } from '../utils/workspacePaths';
import { acceptedState, incomingState, intakeState, issueReportsLoader, productsForRepository, scopeIssueRows, verificationState, type IssueProductScope, type IssueViewsPorts } from '../services/issueViews';
import { readQuestProducts } from '../utils/questProducts';
import { windowSelection } from '../services/windowSelection';
import { liveIssueViewsPorts } from '../tools/issueViewsLive';
import { liveIssueActionPorts, liveIssueFacet } from '../tools/issueActionsLive';
import { canAnalyse, confirmationTodoOf, issueMoves, type IssueActionPorts } from '../services/issueActions';
import { isIssueButton, runIssueButton, type IssueButtonMessage } from './issueButtons';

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
    /** INCOMING and ACCEPTED in @TOM PRODUCT (10_rcy7): every issue of the quest instead of the selected product's. */
    private wholeQuest = false;
    /** The last Verify result per issue (ISSUE VERIFICATION's result line). */
    private readonly results: Record<string, string> = {};

    constructor(
        private readonly extensionUri: vscode.Uri,
        private readonly mode: IssueViewMode,
        private readonly ports: IssueViewsPorts,
        private readonly actions: () => IssueActionPorts = () => liveIssueActionPorts(),
    ) {}

    /** What the buttons may do now: Analyse and decide needs an evaluation process, an emergency a release start. */
    private async buttons(): Promise<{ canAnalyse: boolean; canEmergency: boolean }> {
        let analyse = false;
        try { analyse = canAnalyse(this.actions()); } catch { /* no process repository: disabled */ }
        const emergency = (await vscode.commands.getCommands(true)).includes('tomAi.startRelease');
        return { canAnalyse: analyse, canEmergency: emergency };
    }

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
        // The selected product narrows INCOMING and ACCEPTED (10_rcy7).
        const selection = this.mode === 'verification' ? undefined : windowSelection();
        if (selection) { this.subscriptions.push(selection.onDidChangeSelection(() => this.soon(0))); }
    }

    /** The product scope of the window's quest: its products, the selected one, Whole quest. */
    private scope(quest: string): IssueProductScope {
        const products = readQuestProducts(WsPaths.ai('quests') ?? '', quest).map((p) => p.id);
        const sel = windowSelection()?.getSelection().product;
        return { products, ...(sel && sel.quest === quest ? { selected: sel.product } : {}), wholeQuest: this.wholeQuest };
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
            const buttons = await this.buttons();
            if (this.mode === 'accepted') {
                const state = acceptedState(this.ports, quest, this.archived);
                const facet = liveIssueFacet();
                const actions = this.actions();
                const scoped = scopeIssueRows(state.rows, (r) => (r.product ? [r.product] : []), this.scope(quest));
                const rows = scoped.rows.map((r) => {
                    const todo = r.report && r.status === 'resolved' ? confirmationTodoOf(actions, quest, r.id) : undefined;
                    const awaiting = !!todo && todo.entry.status !== 'completed' && todo.entry.status !== 'cancelled';
                    return { ...r, moves: r.archived ? [] : issueMoves(facet, r.status), awaiting };
                });
                void view.webview.postMessage({ type: 'state', state: { ...state, rows, scope: scoped.scope, ...buttons } });
                return;
            }
            if (this.mode === 'verification') {
                void view.webview.postMessage({ type: 'state', state: { ...(await verificationState(this.ports, quest)), results: this.results } });
                return;
            }
            // INCOMING: each batch shown as it arrives, then the whole; a report belongs to the products whose projects its
            // repository holds.
            const scope = this.scope(quest);
            const repoProducts = new Map<string, readonly string[]>();
            const productsOf = async (repo: string): Promise<readonly string[]> => {
                if (!repoProducts.has(repo)) { repoProducts.set(repo, await productsForRepository(this.ports, quest, repo)); }
                return repoProducts.get(repo)!;
            };
            if (scope.products.length) {
                for (const repo of (await intakeState(this.ports)).intake.byQuest[quest] ?? []) { await productsOf(repo); }
            }
            const rows: Array<{ repo: string }> = [];
            const greyed: Array<{ key: string; error: string }> = [];
            const state = await incomingState(this.ports, quest, issueReportsLoader(this.ports), (part, partGreyed) => {
                rows.push(...part);
                greyed.push(...partGreyed);
                const scoped = scopeIssueRows(rows, (r) => repoProducts.get(r.repo) ?? [], scope);
                void view.webview.postMessage({ type: 'state', state: { quest, rows: scoped.rows, scope: scoped.scope, greyed, loading: true, ...buttons } });
            });
            for (const r of state.rows) { await productsOf(r.repo); }
            const scoped = scopeIssueRows(state.rows, (r) => repoProducts.get(r.repo) ?? [], scope);
            void view.webview.postMessage({ type: 'state', state: { ...state, rows: scoped.rows, scope: scoped.scope, ...buttons } });
        } catch (e) {
            reportException(`issueViews.${this.mode}`, e);
            void view.webview.postMessage({ type: 'state', state: { quest, rows: [], groups: [], issuekit: (e as Error).message } });
        }
    }

    /** Run a button (handlers/issueButtons.ts); its answer goes to the page, then the view reads again. */
    private async button(msg: IssueButtonMessage): Promise<void> {
        const view = this.view;
        const quest = this.quest();
        if (!view) { return; }
        if (!quest) { void view.webview.postMessage({ type: 'result', ok: false, text: 'No quest is open in this window.' }); return; }
        try {
            const result = await runIssueButton({
                ports: this.actions(),
                input: async (prompt, placeholder) => vscode.window.showInputBox({ prompt, placeHolder: placeholder, ignoreFocusOut: true }),
            }, quest, msg);
            if (msg.type === 'verify' && msg.id) { this.results[msg.id] = result.text; }
            void view.webview.postMessage({ type: 'result', ...result, ...(msg.id ? { id: msg.id } : {}) });
        } catch (e) {
            reportException(`issueViews.${msg.type}`, e);
            void view.webview.postMessage({ type: 'result', ok: false, text: (e as Error).message });
        }
        if (this.mode === 'incoming') { issueReportsLoader(this.ports).clear(); }
        await this.post();
    }

    private async onMessage(msg: { type?: string; on?: boolean; url?: string; file?: string; id?: string }): Promise<void> {
        if (isIssueButton(msg?.type)) { await this.button(msg as IssueButtonMessage); return; }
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
                case 'wholeQuest':
                    this.wholeQuest = msg.on === true;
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

/** Register the three issue views (ISSUE VERIFICATION in @TOM RELEASE, the others in @TOM PRODUCT; their ids are kept wherever they move). */
export function registerIssueViews(context: vscode.ExtensionContext, ports: IssueViewsPorts = liveIssueViewsPorts()): vscode.Disposable[] {
    return (Object.keys(ISSUE_VIEW_IDS) as IssueViewMode[]).map((mode) =>
        registerGatedWebviewViewProvider(ISSUE_VIEW_IDS[mode], new IssueViewProvider(context.extensionUri, mode, ports), { webviewOptions: { retainContextWhenHidden: true } }));
}
