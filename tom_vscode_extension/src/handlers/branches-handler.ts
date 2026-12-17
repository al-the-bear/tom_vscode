/* eslint-disable @typescript-eslint/no-require-imports -- the branch service and the lease view load on use */
/**
 * BRANCHES (`tomAi.branches`) and BRANCH LOG (`tomAi.branchLog`): the third and fourth views of @TOM COLLAB. The
 * models are utils/branchesView.ts; the inputs are the branch service's listing (services/branches.ts
 * `listBranches`: the registry joined with each repository's worktrees), the machine's BRANCH LOG
 * (services/branchStore.ts) and the lease tables RESOURCE LEASES read last (a branch's lease).
 *
 * **BRANCHES' actions:** **Open** the worktree in a new window, **Reveal** it in the file manager, **Diff** it against
 * its line's branch (a diff document), **Release explorer** on a release branch (its release's page), **Remove…** a merged branch (confirmed; `removeBranch` keeps a worktree with
 * uncommitted changes or a branch with unmerged commits and says so). **BRANCH LOG** filters by release, repository
 * and kind.
 *
 * Both redraw on a change of the branch store's files (`<globalStorage>/branches/`) and when they become visible.
 * {@link BranchesView} and {@link BranchLogView} are the logic with their ports (tested in
 * `__tests__/branches-handler.test.ts`).
 */

import * as path from 'path';
import * as vscode from 'vscode';

import {
    buildBranchLogView, buildBranchesView, type BranchLogEntryLike, type BranchLogFilter, type BranchLogModel, type BranchesModel, type ListedBranchLike,
} from '../utils/branchesView';

export const BRANCHES_VIEW_ID = 'tomAi.branches';
export const BRANCH_LOG_VIEW_ID = 'tomAi.branchLog';

export interface BranchesMessage {
    type?: string;
    repository?: string;
    branch?: string;
    release?: string;
    kind?: string;
}

export interface BranchesDeps {
    list(): Promise<ListedBranchLike[]>;
    log(): BranchLogEntryLike[];
    leaseOf?(b: ListedBranchLike): string | undefined;
    post(msg: { type: 'state'; view: BranchesModel }): void;
    open(b: ListedBranchLike): Promise<void>;
    reveal(b: ListedBranchLike): Promise<void>;
    diff(b: ListedBranchLike): Promise<void>;
    /** Remove a merged branch; answers what `removeBranch` answered (kept, with why). */
    remove(b: ListedBranchLike): Promise<{ removed: boolean; reason?: string }>;
    confirm(text: string, action: string): Promise<boolean>;
    showError(text: string): void;
    /** A release branch's release in the RELEASE EXPLORER. */
    openExplorer?(release: string): Promise<void>;
}

/** BRANCHES' logic: the listing read, the actions. */
export class BranchesView {
    private branches: ListedBranchLike[] = [];

    constructor(private readonly deps: BranchesDeps) {}

    async refresh(): Promise<void> {
        try { this.branches = await this.deps.list(); } catch (e) { this.branches = []; this.deps.showError(`BRANCHES: ${(e as Error).message}`); }
        this.deps.post({ type: 'state', view: buildBranchesView({ branches: this.branches, log: this.deps.log(), ...(this.deps.leaseOf ? { leaseOf: this.deps.leaseOf } : {}) }) });
    }

    async handle(msg: BranchesMessage): Promise<void> {
        if (msg.type === 'ready' || msg.type === 'refresh') { await this.refresh(); return; }
        if (msg.type === 'openExplorer') { if (msg.release) { await this.deps.openExplorer?.(msg.release); } return; }
        const b = this.branches.find((x) => x.repository === msg.repository && x.branch === msg.branch);
        if (!b) { if (msg.repository) { this.deps.showError(`${msg.branch} of ${msg.repository} is no longer registered: refresh.`); } return; }
        try {
            switch (msg.type) {
                case 'open': await this.deps.open(b); return;
                case 'reveal': await this.deps.reveal(b); return;
                case 'diff': await this.deps.diff(b); return;
                case 'remove': {
                    const text = `Remove ${b.branch} of ${b.repository}? Its worktree ${b.worktree}, the local branch and the remote branch are deleted.`;
                    if (!await this.deps.confirm(text, 'Remove')) { return; }
                    const r = await this.deps.remove(b);
                    if (!r.removed) { this.deps.showError(`${b.branch} of ${b.repository} was kept: ${r.reason ?? 'see the BRANCH LOG'}`); }
                    await this.refresh();
                    return;
                }
            }
        } catch (e) {
            this.deps.showError((e as Error).message);
        }
    }
}

export interface BranchLogDeps {
    log(): BranchLogEntryLike[];
    branches(): Promise<ListedBranchLike[]>;
    post(msg: { type: 'state'; view: BranchLogModel }): void;
}

/** BRANCH LOG's logic: the filter kept across redraws. */
export class BranchLogView {
    private filter: BranchLogFilter = {};

    constructor(private readonly deps: BranchLogDeps) {}

    async refresh(): Promise<void> {
        let branches: ListedBranchLike[] = [];
        try { branches = await this.deps.branches(); } catch { /* the kinds then come from the entries alone */ }
        this.deps.post({ type: 'state', view: buildBranchLogView(this.deps.log(), branches, this.filter) });
    }

    async handle(msg: BranchesMessage): Promise<void> {
        if (msg.type === 'filter') {
            this.filter = { ...(msg.release ? { release: msg.release } : {}), ...(msg.repository ? { repository: msg.repository } : {}), ...(msg.kind ? { kind: msg.kind } : {}) };
        }
        if (msg.type === 'ready' || msg.type === 'refresh' || msg.type === 'filter') { await this.refresh(); }
    }
}

// ---------------------------------------------------------------------------
// Live
// ---------------------------------------------------------------------------

const tools = (): typeof import('../tools/branch-tools') => require('../tools/branch-tools') as typeof import('../tools/branch-tools');
const service = (): typeof import('../services/branches') => require('../services/branches') as typeof import('../services/branches');

/** The registry as the views list it (removed branches left out); none when the branch store is not open. */
async function liveList(): Promise<ListedBranchLike[]> {
    const { machineBranchStore } = require('../services/branchStore') as typeof import('../services/branchStore');
    if (!machineBranchStore()) { return []; }
    return service().listBranches(tools().liveBranchPorts());
}

function liveLog(): BranchLogEntryLike[] {
    const { machineBranchStore } = require('../services/branchStore') as typeof import('../services/branchStore');
    return machineBranchStore()?.entries() ?? [];
}

const worktreeOf = (b: ListedBranchLike): string => path.join(tools().liveBranchPorts().root(), ...b.worktree.split('/'));

function liveLeaseOf(b: ListedBranchLike): string | undefined {
    const { lastReadLeaseTables } = require('./resourceLeases-handler') as typeof import('./resourceLeases-handler');
    const { branchLeaseHolder } = require('../utils/resourceLeasesView') as typeof import('../utils/resourceLeasesView');
    const { leaseKeyOfRemote } = require('../services/leaseStore') as typeof import('../services/leaseStore');
    const repo = tools().liveBranchRepositories().find((r) => r.path === b.repository);
    const key = repo ? leaseKeyOfRemote(repo.url) : undefined;
    return key ? branchLeaseHolder(lastReadLeaseTables(), key, b.branch) : undefined;
}

abstract class CollabWebviewProvider implements vscode.WebviewViewProvider {
    protected view?: vscode.WebviewView;

    constructor(private readonly extensionUri: vscode.Uri, private readonly page: string) {}

    protected abstract handle(msg: BranchesMessage): Promise<void>;
    protected abstract refresh(): Promise<void>;

    resolveWebviewView(view: vscode.WebviewView): void {
        this.view = view;
        view.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'media')] };
        const { loadWebviewHtml } = require('../utils/webviewLoader') as typeof import('../utils/webviewLoader');
        view.webview.html = loadWebviewHtml(view.webview, this.page, { init: {} });
        view.webview.onDidReceiveMessage((msg: BranchesMessage) => { void this.handle(msg); });
        view.onDidChangeVisibility(() => { if (view.visible) { void this.refresh(); } });
        view.onDidDispose(() => { this.view = undefined; });
    }

    redraw(): void { if (this.view?.visible) { void this.refresh(); } }
}

class BranchesProvider extends CollabWebviewProvider {
    readonly logic = new BranchesView({
        list: liveList,
        log: liveLog,
        leaseOf: liveLeaseOf,
        post: (msg) => { void this.view?.webview.postMessage(msg); },
        open: async (b) => { await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(worktreeOf(b)), { forceNewWindow: true }); },
        reveal: async (b) => { await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(worktreeOf(b))); },
        diff: async (b) => {
            const r = await tools().runGit(worktreeOf(b), ['diff', '--stat', '--patch', `origin/${b.into}...HEAD`]);
            if (r.code !== 0) { throw new Error(`git diff in ${b.worktree}: ${(r.stderr || r.stdout).trim()}`); }
            const doc = await vscode.workspace.openTextDocument({ language: 'diff', content: `# ${b.branch} of ${b.repository} against origin/${b.into}\n\n${r.stdout || '(no changes)\n'}` });
            await vscode.window.showTextDocument(doc, { preview: true });
        },
        remove: async (b) => {
            const { runWithToolContext } = require('../services/tool-execution-context') as typeof import('../services/tool-execution-context');
            return runWithToolContext({ source: 'user' }, () => service().removeBranch(tools().liveBranchPorts(), { repository: b.repository, branch: b.branch }));
        },
        confirm: async (text, action) => (await vscode.window.showWarningMessage(text, { modal: true }, action)) === action,
        showError: (text) => { void vscode.window.showWarningMessage(text); },
        openExplorer: async (release) => { await vscode.commands.executeCommand('tomAi.showReleaseExplorer', release); },
    });

    protected handle(msg: BranchesMessage): Promise<void> { return this.logic.handle(msg); }
    protected refresh(): Promise<void> { return this.logic.refresh(); }
}

class BranchLogProvider extends CollabWebviewProvider {
    readonly logic = new BranchLogView({
        log: liveLog,
        branches: liveList,
        post: (msg) => { void this.view?.webview.postMessage(msg); },
    });

    protected handle(msg: BranchesMessage): Promise<void> { return this.logic.handle(msg); }
    protected refresh(): Promise<void> { return this.logic.refresh(); }
}

/** Register BRANCHES and BRANCH LOG (activation). */
export function registerBranchViews(context: vscode.ExtensionContext): void {
    const { registerGatedWebviewViewProvider } = require('./webviewViewGate') as typeof import('./webviewViewGate');
    const branches = new BranchesProvider(context.extensionUri, 'branches');
    const log = new BranchLogProvider(context.extensionUri, 'branchLog');
    const options = { webviewOptions: { retainContextWhenHidden: true } };
    context.subscriptions.push(registerGatedWebviewViewProvider(BRANCHES_VIEW_ID, branches, options), registerGatedWebviewViewProvider(BRANCH_LOG_VIEW_ID, log, options));
    // The registry and the log (`<globalStorage>/branches/registry.json`, `log.jsonl`).
    const dir = path.join(context.globalStorageUri.fsPath, 'branches');
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(dir), '*'));
    const redraw = (): void => { branches.redraw(); log.redraw(); };
    context.subscriptions.push(watcher, watcher.onDidChange(redraw), watcher.onDidCreate(redraw), watcher.onDidDelete(redraw));
}
