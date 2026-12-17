/**
 * WORKSPACE REPOS' model (@TOM WS, collab_execution part views; caf part workspace-repos): the root, its workspace
 * folders, every repository of `repos.yaml` nested by path, `_ai` with the window's quest, each repository's worktrees
 * under it and its projects by their unique ids from the project listing.
 *
 * - **Nesting:** a repository sits under the deepest workspace folder or repository whose path holds it (a nested
 *   repository under its parent); one outside every workspace folder under the root. A workspace folder that is
 *   itself a repository is shown once, as the workspace node with the repository's state. Labels are relative to the
 *   parent; the full path is in the tooltip.
 * - **Per repository:** checked-out branch (a warning when it is not the followed one, *detached*), revision, ahead /
 *   behind the last fetched upstream with the fetch's time (*never fetched* without an upstream), uncommitted files
 *   (● count, the files in the tooltip, at most 20). An upstream repository shows its pin and is never fetched. A
 *   repository not cloned here is greyed, without git state; a git error is shown on its row, the rest unaffected.
 *
 * Pure: the git output is parsed here ({@link parseStatusV2}, {@link parseWorktreeList}); services/workspaceReposState.ts
 * runs git, handlers/workspaceRepos-handler.ts shows the tree.
 */

/** A repository's state as `git status --porcelain=v2 --branch` reports it. */
export interface RepoGitState {
    branch?: string;
    detached: boolean;
    sha?: string;
    upstream?: string;
    ahead?: number;
    behind?: number;
    /** Changed and untracked files. */
    files: string[];
}

/** Parse `git status --porcelain=v2 --branch` (`-z` not used: one entry per line). */
export function parseStatusV2(out: string): RepoGitState {
    const state: RepoGitState = { detached: false, files: [] };
    for (const line of out.split('\n')) {
        if (!line) { continue; }
        if (line.startsWith('# branch.oid ')) {
            const oid = line.slice('# branch.oid '.length).trim();
            if (oid !== '(initial)') { state.sha = oid; }
        } else if (line.startsWith('# branch.head ')) {
            const head = line.slice('# branch.head '.length).trim();
            if (head === '(detached)') { state.detached = true; } else { state.branch = head; }
        } else if (line.startsWith('# branch.upstream ')) {
            state.upstream = line.slice('# branch.upstream '.length).trim();
        } else if (line.startsWith('# branch.ab ')) {
            const m = /^\+(\d+) -(\d+)$/.exec(line.slice('# branch.ab '.length).trim());
            if (m) { state.ahead = Number(m[1]); state.behind = Number(m[2]); }
        } else if (line.startsWith('1 ') || line.startsWith('u ')) {
            state.files.push(line.split(' ').slice(line.startsWith('1 ') ? 8 : 10).join(' '));
        } else if (line.startsWith('2 ')) {
            // `2 XY sub mH mI mW hH hI X<score> <path>\t<origPath>`
            state.files.push(line.split(' ').slice(9).join(' ').split('\t')[0]);
        } else if (line.startsWith('? ')) {
            state.files.push(line.slice(2));
        }
    }
    return state;
}

/** A worktree as `git worktree list --porcelain` reports it. */
export interface WorktreeInfo {
    /** Absolute. */
    path: string;
    sha?: string;
    branch?: string;
    detached: boolean;
}

/** Parse `git worktree list --porcelain`: the main working tree first, then each linked worktree. */
export function parseWorktreeList(out: string): WorktreeInfo[] {
    const list: WorktreeInfo[] = [];
    let cur: WorktreeInfo | undefined;
    for (const line of out.split('\n')) {
        if (line.startsWith('worktree ')) {
            cur = { path: line.slice('worktree '.length), detached: false };
            list.push(cur);
        } else if (cur && line.startsWith('HEAD ')) {
            cur.sha = line.slice('HEAD '.length);
        } else if (cur && line.startsWith('branch ')) {
            cur.branch = line.slice('branch '.length).replace(/^refs\/heads\//, '');
        } else if (cur && line === 'detached') {
            cur.detached = true;
        }
    }
    return list;
}

/** A repository of `repos.yaml` (tools/repository-tools.ts `RepositoryEntry`). */
export interface ReposTreeRepository {
    /** Root-relative with `/` (`.` the root). */
    path: string;
    url: string;
    kind: string;
    branch?: string;
    pin?: string;
    cloned: boolean;
}

/** What was read of a repository: its state or the git error, and its last fetch. */
export interface RepoReading {
    state?: RepoGitState;
    error?: string;
    /** ISO time of the last fetch (`.git/FETCH_HEAD`'s time). */
    fetchedAt?: string;
    /** The linked worktrees (not the main working tree), root-relative. */
    worktrees?: Array<{ path: string; branch?: string; sha?: string; detached: boolean }>;
}

export interface ReposTreeInput {
    rootName: string;
    /** The root's own repository (repos.yaml `root:`), when it has one. */
    rootRepository?: { url?: string; branch?: string };
    /** The root's workspace folders, root-relative (`.` left out). */
    workspaceFolders: readonly string[];
    /** This window's workspace folder, root-relative (marked). */
    windowFolder?: string;
    repositories: readonly ReposTreeRepository[];
    readings: Readonly<Record<string, RepoReading>>;
    /** The listing's projects, root-relative paths. */
    projects: ReadonlyArray<{ id: string; name: string; path: string }>;
    windowQuest?: string;
    /** repos.yaml could not be read: why (the tree is then the root alone, with this message). */
    reposError?: string;
}

export type ReposNodeKind = 'root' | 'workspace' | 'repository' | 'worktree' | 'ai' | 'quest' | 'project' | 'message';

export interface ReposNode {
    id: string;
    kind: ReposNodeKind;
    label: string;
    description?: string;
    tooltip: string;
    /** Root-relative path of the folder it stands for. */
    path?: string;
    /** The repository it reads (its repos.yaml path); absent for a node without git state. */
    repository?: string;
    /** `notCloned`, `error`, `branchMismatch`, `dirty`, `upstream`, `window` (this window's workspace folder). */
    marks: string[];
    /** VS Code's context value: `wsRepo.repository`, `wsRepo.repository.upstream`, `wsRepo.worktree`, … */
    contextValue: string;
    children: ReposNode[];
}

const isUnder = (p: string, folder: string): boolean => folder === '.' || p === folder || p.startsWith(`${folder}/`);
const relTo = (p: string, parent: string): string => (parent === '.' || parent === '' ? p : p.slice(parent.length + 1)) || p;
const short = (sha?: string): string | undefined => (sha ? sha.slice(0, 7) : undefined);

/** The row's description and tooltip lines of a repository, and its marks. */
function repoFacts(repo: ReposTreeRepository, reading: RepoReading | undefined): { description: string; tooltip: string[]; marks: string[] } {
    const lines = [`${repo.path === '.' ? 'the root' : repo.path} · ${repo.kind}`, repo.url];
    const marks: string[] = [];
    if (repo.kind === 'upstream') { marks.push('upstream'); }
    if (!repo.cloned) {
        marks.push('notCloned');
        return { description: 'not cloned here', tooltip: [...lines, 'Not cloned on this machine (the fleet skills clone it).'], marks };
    }
    if (reading?.error) {
        marks.push('error');
        return { description: `git error: ${reading.error.split('\n')[0]}`, tooltip: [...lines, `git error: ${reading.error}`], marks };
    }
    const s = reading?.state;
    if (!s) { return { description: repo.kind === 'upstream' && repo.pin ? `pinned ${short(repo.pin)}` : '…', tooltip: [...lines, 'Not read yet.'], marks }; }
    const parts: string[] = [];
    if (repo.kind === 'upstream') {
        const at = repo.pin && s.sha?.startsWith(repo.pin.slice(0, 7));
        parts.push(`pinned ${short(repo.pin) ?? '?'}${at ? '' : ` (at ${short(s.sha) ?? '?'})`}`);
        lines.push(`pinned ${repo.pin ?? '?'}: the checkout is ${at ? 'at it' : `at ${s.sha ?? '?'}`}; never fetched`);
    } else {
        const head = s.detached ? 'detached' : s.branch ?? '?';
        if (repo.branch && (s.detached || s.branch !== repo.branch)) { marks.push('branchMismatch'); }
        parts.push(head, short(s.sha) ?? '');
        if (s.upstream && (s.ahead || s.behind)) { parts.push(`${s.ahead ? `↑${s.ahead}` : ''}${s.behind ? `↓${s.behind}` : ''}`); }
        lines.push(`checked out: ${head}${repo.branch ? ` (follows ${repo.branch}${marks.includes('branchMismatch') ? ' — differs' : ''})` : ''}`);
        lines.push(s.upstream ? `${s.upstream}: ahead ${s.ahead ?? 0}, behind ${s.behind ?? 0} · last fetch ${reading?.fetchedAt ?? 'unknown'}` : 'never fetched (no upstream branch)');
    }
    if (s.files.length) {
        marks.push('dirty');
        parts.push(`● ${s.files.length}`);
        lines.push(`${s.files.length} uncommitted:`, ...s.files.slice(0, 20).map((f) => `  ${f}`), ...(s.files.length > 20 ? [`  … ${s.files.length - 20} more`] : []));
    }
    return { description: parts.filter(Boolean).join('  '), tooltip: lines, marks };
}

function repoNode(repo: ReposTreeRepository, reading: RepoReading | undefined, parent: string, kind: ReposNodeKind = 'repository'): ReposNode {
    const f = repoFacts(repo, reading);
    const node: ReposNode = {
        id: `${kind}:${repo.path}`, kind, label: repo.path === '.' ? repo.path : relTo(repo.path, parent), description: f.description, tooltip: f.tooltip.join('\n'),
        path: repo.path, repository: repo.path, marks: f.marks,
        contextValue: `wsRepo.${kind}${repo.kind === 'upstream' ? '.upstream' : ''}${repo.cloned ? '' : '.notCloned'}`, children: [],
    };
    for (const w of reading?.worktrees ?? []) {
        node.children.push({
            id: `worktree:${w.path}`, kind: 'worktree', label: `worktree ${relTo(w.path, parent)}`,
            description: [w.detached ? 'detached' : w.branch ?? '?', short(w.sha) ?? ''].filter(Boolean).join('  '),
            tooltip: `${w.path}\n${w.detached ? 'detached' : `branch ${w.branch ?? '?'}`} at ${w.sha ?? '?'}`,
            path: w.path, marks: [], contextValue: 'wsRepo.worktree', children: [],
        });
    }
    return node;
}

/** The tree of WORKSPACE REPOS (see the module comment): the root node. */
export function buildReposTree(input: ReposTreeInput): ReposNode {
    const rootRepo: ReposTreeRepository | undefined = input.rootRepository?.url ? { path: '.', url: input.rootRepository.url, kind: 'code', ...(input.rootRepository.branch ? { branch: input.rootRepository.branch } : {}), cloned: true } : undefined;
    const root: ReposNode = rootRepo
        ? { ...repoNode(rootRepo, input.readings['.'], ''), id: 'root', kind: 'root', label: input.rootName, contextValue: 'wsRepo.root' }
        : { id: 'root', kind: 'root', label: input.rootName, tooltip: `${input.rootName} (the Tom root)`, path: '.', marks: [], contextValue: 'wsRepo.root', children: [] };
    if (input.reposError) {
        root.children.push({ id: 'message:repos', kind: 'message', label: input.reposError, tooltip: input.reposError, marks: ['error'], contextValue: 'wsRepo.message', children: [] });
        return root;
    }
    // Containers: the workspace folders and the repositories, deepest holding each wins.
    const byPath = new Map<string, ReposNode>([['.', root]]);
    const repoOf = new Map(input.repositories.map((r) => [r.path, r]));
    const folders = [...input.workspaceFolders].filter((f) => f !== '.').sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
    const parentOf = (p: string): string => {
        let best = '.';
        for (const c of byPath.keys()) { if (c !== p && isUnder(p, c) && (best === '.' || c.length > best.length)) { best = c; } }
        return best;
    };
    for (const f of folders) {
        const parent = parentOf(f);
        const repo = repoOf.get(f);
        const node: ReposNode = repo
            ? { ...repoNode(repo, input.readings[f], parent), id: `workspace:${f}`, kind: 'workspace', label: relTo(f, parent), contextValue: `wsRepo.workspace${repo.cloned ? '' : '.notCloned'}` }
            : { id: `workspace:${f}`, kind: 'workspace', label: relTo(f, parent), tooltip: `${f} (a workspace folder)`, path: f, marks: [], contextValue: 'wsRepo.workspace', children: [] };
        node.description = `workspace${f === input.windowFolder ? ' · this window' : ''}${node.description && node.description !== '…' ? `  ${node.description}` : ''}`;
        if (f === input.windowFolder) { node.marks.push('window'); }
        byPath.get(parent)!.children.push(node);
        byPath.set(f, node);
    }
    const repos = input.repositories.filter((r) => r.path !== '.' && !folders.includes(r.path))
        .sort((a, b) => a.path.split('/').length - b.path.split('/').length || a.path.localeCompare(b.path));
    for (const repo of repos) {
        if (repo.kind === 'ai') {
            // The agent state: a node of the root, with the window's quest below.
            const node = { ...repoNode(repo, input.readings[repo.path], '.', 'ai'), label: `${repo.path} (agent state)` };
            if (input.windowQuest) {
                node.children.push({ id: `quest:${input.windowQuest}`, kind: 'quest', label: input.windowQuest, description: "this window's quest", tooltip: `${repo.path}/quests/${input.windowQuest}`, path: `${repo.path}/quests/${input.windowQuest}`, marks: [], contextValue: 'wsRepo.quest', children: [] });
            }
            root.children.push(node);
            byPath.set(repo.path, node);
            continue;
        }
        const parent = parentOf(repo.path);
        const node = repoNode(repo, input.readings[repo.path], parent);
        byPath.get(parent)!.children.push(node);
        byPath.set(repo.path, node);
    }
    // Projects under the deepest repository or folder holding them, by their unique ids.
    for (const p of [...input.projects].sort((a, b) => a.id.localeCompare(b.id))) {
        if (p.path.startsWith('..')) { continue; }
        const holder = byPath.get(p.path) && byPath.get(p.path)!.kind !== 'root' ? p.path : parentOf(p.path);
        byPath.get(holder)!.children.push({
            id: `project:${p.id}`, kind: 'project', label: p.id, ...(p.name !== p.id ? { description: p.name } : {}), tooltip: `project ${p.id} (${p.name}) · ${p.path}`,
            path: p.path, marks: [], contextValue: 'wsRepo.project', children: [],
        });
    }
    return root;
}

/** Every node of the tree, depth first (tests, the reveal). */
export function reposNodes(root: ReposNode): ReposNode[] {
    return [root, ...root.children.flatMap(reposNodes)];
}
