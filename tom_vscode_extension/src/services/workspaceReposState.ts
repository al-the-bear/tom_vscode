/**
 * WORKSPACE REPOS' git state (the model: utils/workspaceReposTree.ts): per repository one `git status
 * --porcelain=v2 --branch` and one `git worktree list --porcelain`, at most {@link REPOS_PARALLEL} at a time, and the
 * time of its last fetch (`.git/FETCH_HEAD`).
 *
 * - **Reading** ({@link WorkspaceReposState.readAll}, {@link WorkspaceReposState.readOne}): every repository when the
 *   view first shows, then one repository when its `.git` changes (the handler's watcher), every one on Refresh.
 * - **Fetching** ({@link WorkspaceReposState.fetch}): `git fetch --quiet origin` — remote-tracking refs only, never a
 *   branch or a working tree; never an upstream (pinned) repository nor one not cloned. On first open and on the Fetch
 *   buttons only. A failed fetch is the repository's error until it is read again.
 * - **No optional locks** ({@link READ_FLAGS}): the reads run as `git --no-optional-locks …`, as VS Code's git
 *   extension does. A plain `git status` takes `.git/index.lock` to refresh the index's stat data, and with other
 *   sessions committing in the same clones their `git add` / `git commit` would meet "index.lock: File exists"; the
 *   index write would also fire the view's own `.git` watcher again.
 * - A repository not cloned here is not read; a git error is kept as its reading's `error`, the others go on.
 *
 * vscode-free: git and the file times come through {@link ReposStatePorts}.
 */

import type { RepoReading, ReposTreeRepository } from '../utils/workspaceReposTree';
import { parseStatusV2, parseWorktreeList } from '../utils/workspaceReposTree';

/** At most this many git calls at a time. */
export const REPOS_PARALLEL = 8;

/** The reads take no optional lock: they never write the index (see the module comment). */
export const READ_FLAGS: readonly string[] = ['--no-optional-locks'];

export interface ReposStatePorts {
    /** The repository's folder (absolute). */
    absOf(repoPath: string): string;
    /** A path as the tree shows it (root-relative with `/`). */
    relOf(abs: string): string;
    git(cwd: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }>;
    /** When `.git/FETCH_HEAD` of the repository was last written (ISO), if ever. */
    fetchedAt(abs: string): string | undefined;
}

const errText = (r: { code: number; stdout: string; stderr: string }): string => (r.stderr || r.stdout).trim() || `exit ${r.code}`;

/** Run `fn` over `items`, at most `limit` at a time. */
async function pool<T>(items: readonly T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
    let next = 0;
    const run = async (): Promise<void> => { while (next < items.length) { await fn(items[next++]); } };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
}

/** The readings of a window's repositories. */
export class WorkspaceReposState {
    private readonly readings = new Map<string, RepoReading>();

    constructor(private readonly ports: ReposStatePorts, private readonly repositories: () => readonly ReposTreeRepository[]) {}

    /** The readings by repository path. */
    snapshot(): Record<string, RepoReading> {
        return Object.fromEntries(this.readings);
    }

    /** Read every repository but `except` (Refresh; the first show after its fetch, which read what it fetched). */
    async readAll(except: ReadonlySet<string> = new Set()): Promise<void> {
        await pool(this.repositories().filter((r) => !except.has(r.path)), REPOS_PARALLEL, async (r) => { await this.readOne(r.path); });
    }

    /** Read one repository; answers its reading (undefined for one not in repos.yaml or not cloned). */
    async readOne(repoPath: string): Promise<RepoReading | undefined> {
        const repo = this.repositories().find((r) => r.path === repoPath);
        if (!repo || !repo.cloned) { this.readings.delete(repoPath); return undefined; }
        const abs = this.ports.absOf(repo.path);
        const status = await this.ports.git(abs, [...READ_FLAGS, 'status', '--porcelain=v2', '--branch']);
        let reading: RepoReading;
        if (status.code !== 0) {
            reading = { error: errText(status) };
        } else {
            const fetchedAt = this.ports.fetchedAt(abs);
            reading = { state: parseStatusV2(status.stdout), ...(fetchedAt ? { fetchedAt } : {}) };
            const wt = await this.ports.git(abs, [...READ_FLAGS, 'worktree', 'list', '--porcelain']);
            if (wt.code === 0) {
                const linked = parseWorktreeList(wt.stdout).slice(1);
                if (linked.length) { reading.worktrees = linked.map((w) => ({ path: this.ports.relOf(w.path), ...(w.branch ? { branch: w.branch } : {}), ...(w.sha ? { sha: w.sha } : {}), detached: w.detached })); }
            }
        }
        this.readings.set(repoPath, reading);
        return reading;
    }

    /**
     * Fetch `paths` (default: every repository), then read them again. Upstream and not-cloned repositories are left
     * out. Answers the paths fetched and those that failed (their reading carries the error).
     */
    async fetch(paths?: readonly string[]): Promise<{ fetched: string[]; failed: string[] }> {
        const wanted = new Set(paths ?? this.repositories().map((r) => r.path));
        const repos = this.repositories().filter((r) => wanted.has(r.path) && r.cloned && r.kind !== 'upstream');
        const out = { fetched: [] as string[], failed: [] as string[] };
        await pool(repos, REPOS_PARALLEL, async (r) => {
            const res = await this.ports.git(this.ports.absOf(r.path), ['fetch', '--quiet', 'origin']);
            if (res.code === 0) {
                out.fetched.push(r.path);
                await this.readOne(r.path);
            } else {
                out.failed.push(r.path);
                this.readings.set(r.path, { error: `fetch: ${errText(res)}` });
            }
        });
        return { fetched: out.fetched.sort(), failed: out.failed.sort() };
    }
}
