/* eslint-disable @typescript-eslint/no-require-imports -- the repository source, the listing and the layout load on use */
/**
 * WORKSPACE REPOS (`tomAi.workspaceRepos`, @TOM WS; collab_execution 10_cex5): a native tree of the Tom root, its
 * workspace folders, every `repos.yaml` repository nested by path, `_ai` with the window's quest, the worktrees under
 * their main clone and the projects by their unique ids (the model: utils/workspaceReposTree.ts; the git state:
 * services/workspaceReposState.ts).
 *
 * Few refreshes: the first time the view shows it fetches every repository (upstream ones excepted) and reads them;
 * after that a change of a repository's `.git` (HEAD, index, refs) re-reads that repository alone, debounced by
 * {@link GIT_CHANGE_DEBOUNCE_MS}; **Refresh** re-reads all; **Fetch all** (title bar) and **Fetch** (a repository's
 * inline button) fetch. Nothing polls. Read-only towards git but for the fetch: it never pulls, pushes or merges.
 *
 * {@link WorkspaceReposController} is the logic with its ports (tested in `__tests__/workspaceRepos-handler.test.ts`).
 */

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

import { WorkspaceReposState } from '../services/workspaceReposState';
import { buildReposTree, type ReposNode, type ReposTreeInput, type ReposTreeRepository } from '../utils/workspaceReposTree';
import type { RepositorySource } from '../tools/repository-tools';

export const WORKSPACE_REPOS_VIEW_ID = 'tomAi.workspaceRepos';
export const WORKSPACE_REPOS_COMMANDS = {
    refresh: 'tomAi.workspaceRepos.refresh',
    fetchAll: 'tomAi.workspaceRepos.fetchAll',
    fetch: 'tomAi.workspaceRepos.fetch',
} as const;
/** A repository's `.git` change is read this long after the last event. */
export const GIT_CHANGE_DEBOUNCE_MS = 2000;

/** The tree's input but the git readings. */
export type ReposFacts = Omit<ReposTreeInput, 'readings'>;

export interface ReposControllerDeps {
    /** repos.yaml, the workspace folders, the window's folder and quest; the projects from the listing cache. */
    facts(): Promise<ReposFacts>;
    state: WorkspaceReposState;
    /** A timer (tests pass their own). */
    schedule(fn: () => void, ms: number): { cancel(): void };
}

/** The view's logic: the facts and readings, the first show, Refresh, Fetch, a `.git` change. */
export class WorkspaceReposController {
    private facts: ReposFacts | undefined;
    private shown = false;
    private readonly pending = new Map<string, { cancel(): void }>();
    private readonly listeners: Array<() => void> = [];

    constructor(private readonly deps: ReposControllerDeps) {}

    onDidChange(fn: () => void): void { this.listeners.push(fn); }
    private fire(): void { for (const l of this.listeners) { l(); } }

    /** The tree as it stands now (before the first show: the facts alone, without git state). */
    tree(): ReposNode | undefined {
        return this.facts ? buildReposTree({ ...this.facts, readings: this.deps.state.snapshot() }) : undefined;
    }

    /** The first time the view shows: the facts, a fetch of every repository, the readings. Once per window. */
    async show(): Promise<void> {
        if (this.shown) { return; }
        this.shown = true;
        this.facts = await this.deps.facts();
        this.fire();
        // The fetch read what it fetched, and a failed fetch keeps its error until the repository is read again:
        // only the repositories it left out (upstream ones) are read now.
        const r = await this.deps.state.fetch();
        await this.deps.state.readAll(new Set([...r.fetched, ...r.failed]));
        this.fire();
    }

    /** Refresh: the facts and every repository read again (no fetch). */
    async refresh(): Promise<void> {
        this.facts = await this.deps.facts();
        await this.deps.state.readAll();
        this.fire();
    }

    /** Fetch all, or one repository; then drawn again. */
    async fetch(repoPath?: string): Promise<{ fetched: string[]; failed: string[] }> {
        const r = await this.deps.state.fetch(repoPath ? [repoPath] : undefined);
        this.fire();
        return r;
    }

    /** A change in a repository's `.git`: that repository alone, read after the debounce. */
    gitChanged(repoPath: string): void {
        if (!this.shown) { return; }
        this.pending.get(repoPath)?.cancel();
        this.pending.set(repoPath, this.deps.schedule(() => {
            this.pending.delete(repoPath);
            void this.deps.state.readOne(repoPath).then(() => this.fire());
        }, GIT_CHANGE_DEBOUNCE_MS));
    }
}

// ---------------------------------------------------------------------------
// Live
// ---------------------------------------------------------------------------

const toPosix = (p: string): string => p.split(path.sep).join('/');

/**
 * The facts of the tree from a repository source (tools/repository-tools.ts, shared with tomAi_listRepositories):
 * repos.yaml composed, the workspace folders; the window's folder and quest and the projects given by the caller.
 */
export async function reposFacts(
    src: RepositorySource,
    o: { windowFolder?: string; windowQuest?: string; projects(root: string): Promise<ReposFacts['projects']> },
): Promise<ReposFacts> {
    const repo = require('../tools/repository-tools') as typeof import('../tools/repository-tools');
    const root = src.root();
    if (!root) { return { rootName: 'no Tom root', workspaceFolders: [], repositories: [], projects: [], reposError: 'No Tom root: open a workspace folder of a Tom root.' }; }
    const read = repo.readReposFile(src);
    let projects: ReposFacts['projects'] = [];
    try { projects = await o.projects(root); } catch { projects = []; }
    const base = {
        rootName: path.basename(root), workspaceFolders: src.workspaceFolders().filter((f) => f !== '.'),
        ...(o.windowFolder ? { windowFolder: o.windowFolder } : {}), projects, ...(o.windowQuest ? { windowQuest: o.windowQuest } : {}),
    };
    if (!read.ok) { return { ...base, repositories: [], reposError: `repos.yaml: ${read.error}` }; }
    return {
        ...base,
        rootRepository: { ...(read.rootRepository.url ? { url: read.rootRepository.url } : {}), ...(read.rootRepository.branch ? { branch: read.rootRepository.branch } : {}) },
        repositories: read.entries.map((e) => ({ path: e.path, url: e.url, kind: e.kind, ...(e.branch ? { branch: e.branch } : {}), ...(e.pin ? { pin: e.pin } : {}), cloned: e.cloned })),
    };
}

/** The live facts: the window's layout and quest, the project listing (its cache). */
function liveFacts(): Promise<ReposFacts> {
    const repo = require('../tools/repository-tools') as typeof import('../tools/repository-tools');
    const { layoutWorkspaceFolder } = require('../utils/workspaceLayout') as typeof import('../utils/workspaceLayout');
    const { WsPaths } = require('../utils/workspacePaths') as typeof import('../utils/workspacePaths'); // eslint-disable-line @typescript-eslint/naming-convention
    const root = repo.liveRepositorySource.root();
    const folderAbs = layoutWorkspaceFolder();
    const windowFolder = root && folderAbs ? toPosix(path.relative(root, folderAbs)) || '.' : undefined;
    const quest = WsPaths.getWorkspaceQuestId();
    return reposFacts(repo.liveRepositorySource, {
        ...(windowFolder ? { windowFolder } : {}), ...(quest ? { windowQuest: quest } : {}),
        projects: async (r) => {
            const listing = await repo.listWindowTreeProjects(r);
            return listing.ok ? listing.projects.map((p) => ({ id: p.id, name: p.name, path: toPosix(path.relative(r, p.absolutePath)) })) : [];
        },
    });
}

class WorkspaceReposProvider implements vscode.TreeDataProvider<ReposNode> {
    private readonly emitter = new vscode.EventEmitter<ReposNode | undefined>();
    readonly onDidChangeTreeData = this.emitter.event;

    constructor(private readonly controller: WorkspaceReposController) {
        controller.onDidChange(() => this.emitter.fire(undefined));
    }

    getTreeItem(n: ReposNode): vscode.TreeItem {
        const collapsible = !n.children.length ? vscode.TreeItemCollapsibleState.None
            : n.kind === 'root' || n.marks.includes('window') ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed;
        const item = new vscode.TreeItem(n.label, collapsible);
        item.id = n.id;
        item.description = n.description;
        item.tooltip = n.tooltip;
        item.contextValue = n.contextValue;
        const icon = n.marks.includes('error') ? 'error' : n.marks.includes('notCloned') ? 'circle-slash'
            : { root: 'root-folder', workspace: 'folder-library', repository: 'repo', worktree: 'git-branch', ai: 'database', quest: 'book', project: 'package', message: 'info' }[n.kind];
        item.iconPath = new vscode.ThemeIcon(icon, n.marks.includes('branchMismatch') ? new vscode.ThemeColor('list.warningForeground') : undefined);
        return item;
    }

    getChildren(n?: ReposNode): ReposNode[] {
        if (n) { return n.children; }
        const root = this.controller.tree();
        return root ? [root] : [];
    }
}

/** Register WORKSPACE REPOS, its commands and the `.git` watchers (activation). */
export function registerWorkspaceRepos(context: vscode.ExtensionContext): void {
    const repoTools = require('../tools/repository-tools') as typeof import('../tools/repository-tools');
    const { runGit } = require('../tools/branch-tools') as typeof import('../tools/branch-tools');
    const rootOf = (): string => repoTools.liveRepositorySource.root() ?? '';
    const absOf = (p: string): string => (p === '.' ? rootOf() : path.join(rootOf(), ...p.split('/')));
    let repositories: ReposTreeRepository[] = [];
    const state = new WorkspaceReposState({
        absOf,
        relOf: (abs) => toPosix(path.relative(rootOf(), abs)),
        git: runGit,
        fetchedAt: (abs) => { try { return fs.statSync(path.join(abs, '.git', 'FETCH_HEAD')).mtime.toISOString(); } catch { return undefined; } },
    }, () => repositories);
    let watchers: vscode.Disposable[] = [];
    const controller: WorkspaceReposController = new WorkspaceReposController({
        facts: async () => {
            const f = await liveFacts();
            repositories = [...(f.rootRepository?.url ? [{ path: '.', url: f.rootRepository.url, kind: 'code', ...(f.rootRepository.branch ? { branch: f.rootRepository.branch } : {}), cloned: true }] : []), ...f.repositories];
            // One watcher per cloned repository with its own `.git` folder: HEAD, index and refs.
            for (const w of watchers) { w.dispose(); }
            watchers = repositories.flatMap((r) => {
                const abs = absOf(r.path);
                if (!r.cloned || !fs.existsSync(path.join(abs, '.git', 'HEAD'))) { return []; }
                const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(abs), '.git/{HEAD,index,packed-refs,refs/**}'));
                const changed = (): void => controller.gitChanged(r.path);
                watcher.onDidChange(changed); watcher.onDidCreate(changed); watcher.onDidDelete(changed);
                return [watcher];
            });
            return f;
        },
        state,
        schedule: (fn, ms) => { const t = setTimeout(fn, ms); return { cancel: () => clearTimeout(t) }; },
    });
    const provider = new WorkspaceReposProvider(controller);
    const view = vscode.window.createTreeView(WORKSPACE_REPOS_VIEW_ID, { treeDataProvider: provider, showCollapseAll: true });
    const report = (r: { fetched: string[]; failed: string[] }): void => {
        void vscode.window.setStatusBarMessage(`WORKSPACE REPOS: ${r.fetched.length} fetched${r.failed.length ? `, ${r.failed.length} failed (${r.failed.join(', ')})` : ''}`, 5000);
    };
    context.subscriptions.push(
        view,
        { dispose: () => { for (const w of watchers) { w.dispose(); } } },
        view.onDidChangeVisibility((e) => { if (e.visible) { void controller.show(); } }),
        vscode.commands.registerCommand(WORKSPACE_REPOS_COMMANDS.refresh, () => controller.refresh()),
        vscode.commands.registerCommand(WORKSPACE_REPOS_COMMANDS.fetchAll, async () => { report(await controller.fetch()); }),
        vscode.commands.registerCommand(WORKSPACE_REPOS_COMMANDS.fetch, async (n?: ReposNode) => { if (n?.repository) { report(await controller.fetch(n.repository)); } }),
    );
    if (view.visible) { void controller.show(); }
}
