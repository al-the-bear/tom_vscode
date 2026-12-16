/**
 * `tomAi_listRepositories` — the repositories of the Tom root's `repos.yaml`
 * (schema `.tom/json-schema/repos/repos.schema.json`): where each lives, its
 * remote, its kind, the branch it follows or the SHA it is pinned to, its
 * description, whether it is cloned on this machine, the workspace folder it is in, and (on
 * request) the buildkit projects inside it.
 *
 * Read-only, on the MCP read-only floor. The implementation reads through a
 * narrow {@link RepositorySource}, so the tests run it on a sandbox root.
 *
 * - `path` is root-relative with `/`, as repos.yaml writes it; `name` its last
 *   segment.
 * - `workspaceFolder`: the deepest workspace folder of the root (a folder with
 *   an `_ai` entry and a `.tom` or CLAUDE.md, utils/workspaceRegistry.ts) the
 *   repository is in or is; absent when none.
 * - `projects` (`includeProjects`): the ids of the buildkit projects, each given
 *   to the deepest repository holding its folder (a project of a nested
 *   repository is not also its parent's). buildkit does not descend into a nested
 *   buildkit workspace (a folder with its own `buildkit_master.yaml`, e.g. the
 *   agent container), so the Tom root is listed and so is every nested workspace
 *   inside a repository (none under an `unmanaged:` clone): `projectRoots` names
 *   them, and a listing that fails is reported in `projectsErrors` per root while
 *   the others still assign (vscimpb192).
 */

import * as fs from 'fs';
import * as path from 'path';
import { SharedToolDefinition } from './shared-tool-registry';
import { composeRepos } from '../utils/reposCompose';
import type { ListingFallback, ListingOptions, ProjectListing, TreeProjectListing, WorkspaceProject } from '../services/workspaceProjects';

/** The file looked for at the root. */
export const REPOS_FILE = 'repos.yaml';

/** The repository kinds of repos.yaml. */
export const REPOSITORY_KINDS = ['code', 'fork', 'ai', 'binaries', 'upstream', 'workspace'] as const;
export type RepositoryKind = typeof REPOSITORY_KINDS[number];

export interface ListRepositoriesInput {
    /** Only this kind. */
    kind?: RepositoryKind;
    /** Only repositories whose root-relative path is this path or below it. */
    under?: string;
    /** Add the buildkit project ids inside each repository. */
    includeProjects?: boolean;
}

export interface RepositoryEntry {
    path: string;
    name: string;
    url: string;
    kind: string;
    branch?: string;
    pin?: string;
    /** The entry's `description:` (one line: what the repository holds and what it is for). */
    description?: string;
    cloned: boolean;
    workspaceFolder?: string;
    /** The workspace whose repos.yaml lists it (root-relative path); absent for the root's own file. */
    workspace?: string;
    /** A `kind: workspace` entry: whether it is cloned here (an absent one has nothing listed below it). */
    present?: boolean;
    projects?: string[];
}

/** The root repository of repos.yaml (its `root:` record). */
export interface RootRepositoryEntry {
    path: '.';
    url?: string;
    branch?: string;
    description?: string;
    cloned: true;
}

/** repos.yaml read: the root record and every valid entry, in file order. */
export interface ReposFile {
    root: string;
    file: string;
    rootRepository: RootRepositoryEntry;
    entries: RepositoryEntry[];
    /** The raw `repos:` paths (for the project assignment), valid or not. */
    allPaths: string[];
    /** Entries left out: `repos[<i>]: needs path, url and kind`. */
    skipped: string[];
    /** The `unmanaged:` paths: clones a tool makes and owns, no repositories. */
    unmanaged: string[];
}

/** What the tool reads, live or in a test. */
export interface RepositorySource {
    /** The Tom root (the window layout's root); undefined without a workspace. */
    root(): string | undefined;
    /** A file's text; undefined when it cannot be read. */
    readText(file: string): string | undefined;
    /** Whether a folder exists. */
    isDirectory(dir: string): boolean;
    /** The root's workspace folders, root-relative with `/` (`.` for the root itself). */
    workspaceFolders(): string[];
    /** The buildkit listing of one workspace root (absolute; cached per root). */
    readProjects(root: string): Promise<ProjectListing>;
    /** The nested buildkit workspaces below the root (absolute): folders with a `buildkit_master.yaml` of their own. */
    nestedWorkspaces(root: string): string[];
}

const toPosix = (p: string): string => p.split(path.sep).join('/');

/** `under` as a root-relative prefix: `/` separators, no leading `./` or `/`, no trailing `/`. */
export function normalizeUnder(under: string): string {
    return toPosix(under.trim()).replace(/^\.\/+/, '').replace(/^\/+/, '').replace(/\/+$/, '');
}

/** Whether `p` is `prefix` or below it (whole segments). */
export function isAtOrUnder(p: string, prefix: string): boolean {
    return prefix === '' || prefix === '.' || p === prefix || p.startsWith(`${prefix}/`);
}

/** The deepest of `folders` that `p` is or is below; undefined when none. */
export function deepestContaining(p: string, folders: readonly string[]): string | undefined {
    let best: string | undefined;
    for (const f of folders) {
        if (f === '.' || isAtOrUnder(p, f)) {
            if (best === undefined || best === '.' || (f !== '.' && f.length > best.length)) { best = f; }
        }
    }
    return best;
}

const err = (error: string, extra: Record<string, unknown> = {}): string => JSON.stringify({ ok: false, error, ...extra }, null, 2);

/**
 * Read the Tom root's repos.yaml as its composed view (utils/reposCompose.ts): the root's file and the file of every
 * workspace cloned here, the paths root-relative. `{ok: false, error, file?}` without a root, without the file, or
 * when it does not parse or has no `repos:` list; `missing: true` when the file is not there. A row it cannot use
 * and a problem of the composition are named in `skipped`.
 */
export function readReposFile(src: RepositorySource): ({ ok: true } & ReposFile) | { ok: false; error: string; file?: string; missing?: boolean } {
    const root = src.root();
    if (!root) { return { ok: false, error: 'no workspace folder is open, so there is no Tom root to read repos.yaml from' }; }
    const file = path.join(root, REPOS_FILE);
    let composed: ReturnType<typeof composeRepos>;
    try {
        composed = composeRepos(root, {
            readText: (f) => src.readText(f),
            isCheckout: (dir) => src.isDirectory(path.join(dir, '.git')) || src.readText(path.join(dir, '.git')) !== undefined,
        });
    } catch (e) {
        const missing = (e as { missing?: boolean }).missing === true;
        const message = (e as Error).message;
        return missing ? { ok: false, error: message, file, missing: true }
            : { ok: false, error: message.startsWith('repos.yaml') ? message : `repos.yaml does not parse: ${message}`, file };
    }
    const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
    const rootRec = composed.root ?? {};
    const rootRepository: RootRepositoryEntry = {
        path: '.',
        ...(str(rootRec.url) ? { url: str(rootRec.url) } : {}),
        ...(str(rootRec.branch) ? { branch: str(rootRec.branch) } : {}),
        ...(str(rootRec.description) ? { description: str(rootRec.description) } : {}),
        cloned: true,
    };
    const folders = src.workspaceFolders();
    const skipped: string[] = [...composed.problems];
    const entries: RepositoryEntry[] = [];
    composed.entries.forEach((row) => {
        const rec = row.record;
        const p = row.path;
        if (typeof rec.url !== 'string' || typeof rec.kind !== 'string') {
            skipped.push(`${row.where}: needs path, url and kind`);
            return;
        }
        const folder = deepestContaining(p, folders);
        entries.push({
            path: p,
            name: p.split('/').pop() ?? p,
            url: rec.url,
            kind: rec.kind,
            ...(typeof rec.branch === 'string' ? { branch: rec.branch } : {}),
            ...(typeof rec.pin === 'string' ? { pin: rec.pin } : {}),
            ...(str(rec.description) ? { description: str(rec.description) } : {}),
            cloned: src.isDirectory(path.join(root, ...p.split('/'))),
            ...(folder !== undefined ? { workspaceFolder: folder } : {}),
            ...(row.workspace ? { workspace: row.workspace } : {}),
            ...(rec.kind === 'workspace' ? { present: row.present } : {}),
        });
    });
    const allPaths = composed.entries.map((e) => e.path);
    const unmanaged = composed.unmanaged.map((u) => u.path);
    return { ok: true, root, file, rootRepository, entries, allPaths, skipped, unmanaged };
}

/**
 * tomAi_getWorkspaceInfo's `include: ["repos"]`: the root and every entry of repos.yaml with its description;
 * null when there is no repos.yaml (or no root), `{error, file}` when it cannot be read.
 */
export function workspaceRepos(src: RepositorySource): Record<string, unknown> | null {
    const read = readReposFile(src);
    if (!read.ok) {
        if (read.missing || read.file === undefined) { return null; }
        return { file: read.file, error: read.error };
    }
    return {
        file: read.file,
        root: { ...read.rootRepository, absolutePath: read.root },
        count: read.entries.length,
        ...(read.skipped.length ? { skipped: read.skipped } : {}),
        repositories: read.entries,
    };
}

export async function listRepositoriesImpl(src: RepositorySource, input: ListRepositoriesInput): Promise<string> {
    if (input.kind !== undefined && !(REPOSITORY_KINDS as readonly string[]).includes(input.kind)) {
        return err(`unknown kind "${String(input.kind)}"; one of ${REPOSITORY_KINDS.join(', ')}`);
    }
    const read = readReposFile(src);
    if (!read.ok) { return err(read.error, read.file !== undefined ? { file: read.file } : {}); }
    const { root, file, skipped } = read;
    const under = input.under !== undefined ? normalizeUnder(input.under) : undefined;
    let entries = read.entries;
    if (input.kind !== undefined) { entries = entries.filter((e) => e.kind === input.kind); }
    if (under !== undefined) { entries = entries.filter((e) => isAtOrUnder(e.path, under)); }

    let projectsNote: Record<string, unknown> = {};
    if (input.includeProjects) {
        const assigned = await assignProjects(src, read);
        entries = entries.map((e) => ({ ...e, projects: [...(assigned.byRepo.get(e.path) ?? [])].sort() }));
        projectsNote = {
            projectRoots: assigned.roots,
            ...(assigned.errors.length ? { projectsErrors: assigned.errors } : {}),
            ...(assigned.fallbacks.length ? { projectsFallbacks: assigned.fallbacks } : {}),
        };
    }

    return JSON.stringify({
        ok: true,
        root,
        file,
        count: entries.length,
        ...(input.kind !== undefined ? { kind: input.kind } : {}),
        ...(under !== undefined ? { under } : {}),
        ...projectsNote,
        ...(skipped.length ? { skipped } : {}),
        repositories: entries,
    }, null, 2);
}

/**
 * The project ids of every repository: the Tom root's buildkit listing and that of each nested buildkit workspace
 * inside a repository (buildkit stops at one), merged; each project given to the deepest repository holding its
 * folder. Every repository of the file (not only the filtered ones) competes, so a project of a nested repository is
 * never given to its parent. A listing that fails is reported for its root; the others still assign.
 */
async function assignProjects(src: RepositorySource, read: ReposFile): Promise<{
    byRepo: Map<string, string[]>;
    roots: string[];
    errors: Array<{ root: string; error: string }>;
    fallbacks: Array<{ root: string } & ListingFallback>;
}> {
    const { root, allPaths, unmanaged } = read;
    const rel = (abs: string): string => toPosix(path.relative(root, abs)) || '.';
    // A nested workspace counts when a repository could own its projects: inside one, and not an unmanaged clone.
    const nested = src.nestedWorkspaces(root).filter((abs) => {
        const r = rel(abs);
        if (r.startsWith('..') || unmanaged.some((u) => isAtOrUnder(r, u))) { return false; }
        const owner = deepestContaining(r, allPaths);
        return owner !== undefined && owner !== '.';
    });
    const roots = [root, ...nested];
    const listings = await Promise.all(roots.map((r) => src.readProjects(r)));
    const byRepo = new Map<string, string[]>();
    const seen = new Set<string>();
    const errors: Array<{ root: string; error: string }> = [];
    const fallbacks: Array<{ root: string } & ListingFallback> = [];
    listings.forEach((listing, i) => {
        if (!listing.ok) { errors.push({ root: rel(roots[i]), error: listing.error }); return; }
        if (listing.source === 'javascript') { fallbacks.push({ root: rel(roots[i]), ...listing.fallback }); }
        for (const project of listing.projects) {
            const p = toPosix(path.relative(root, project.absolutePath));
            // A project listed by two roots counts once.
            if (p.startsWith('..') || seen.has(p)) { continue; }
            seen.add(p);
            const owner = deepestContaining(p, allPaths);
            if (owner === undefined || owner === '.') { continue; }
            byRepo.set(owner, [...(byRepo.get(owner) ?? []), project.id]);
        }
    });
    return { byRepo, roots: roots.map(rel), errors, fallbacks };
}

/** The `unmanaged:` clones of the root's repos.yaml, absolute; [] without the file. */
export function unmanagedClones(src: RepositorySource): string[] {
    const read = readReposFile(src);
    return read.ok ? read.unmanaged.map((u) => path.join(read.root, ...u.split('/'))) : [];
}

/**
 * tomAi_listProjects' and tomAi_getWorkspaceInfo's listing of a window's workspace root: the root's own buildkit
 * listing with every nested buildkit workspace below it merged in (buildkit stops at one), except the `unmanaged:`
 * clones of the Tom root's repos.yaml (a test copy of a workspace would list every project twice).
 */
export function listWindowTreeProjects(
    workspaceRoot: string,
    src: RepositorySource = liveRepositorySource,
    options: ListingOptions = {},
): Promise<TreeProjectListing> {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded on use, as the live source below
    const { listWorkspaceTreeProjects } = require('../services/workspaceProjects.js') as typeof import('../services/workspaceProjects');
    const clones = unmanagedClones(src);
    const under = (p: string, dir: string): boolean => {
        const r = path.relative(dir, p);
        return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
    };
    return listWorkspaceTreeProjects(workspaceRoot, {
        ...options,
        nestedRoots: src.nestedWorkspaces(workspaceRoot),
        includeNested: (abs) => !clones.some((c) => under(abs, c)),
    });
}

/**
 * The projects of the workspace folder quest [questId] is bound to (its recorded folder, else the window's), listed as
 * tomAi_listProjects lists a window's root (01a_cex8): what `scope.projects` is checked against and the todo panel's
 * project picker offers. Undefined without a folder or a listing.
 */
export function listQuestProjects(questId: string, src: RepositorySource = liveRepositorySource): Promise<{ root: string; projects: WorkspaceProject[] } | undefined> {
    /* eslint-disable @typescript-eslint/no-require-imports -- loaded on use, as the live source below */
    const { questProjects } = require('../services/questProjects.js') as typeof import('../services/questProjects');
    const { getLayout, layoutWorkspaceFolder } = require('../utils/workspaceLayout.js') as typeof import('../utils/workspaceLayout');
    // eslint-disable-next-line @typescript-eslint/naming-convention -- WsPaths is a class
    const { WsPaths } = require('../utils/workspacePaths.js') as typeof import('../utils/workspacePaths');
    /* eslint-enable @typescript-eslint/no-require-imports */
    return questProjects(
        questId,
        { tomRoot: getLayout()?.root, windowFolder: layoutWorkspaceFolder(), questsRoot: WsPaths.ai('quests') },
        (root) => listWindowTreeProjects(root, src),
    );
}

export const LIST_REPOSITORIES_DESCRIPTION =
    'List the repositories of the Tom root\'s `repos.yaml` (schema `.tom/json-schema/repos/repos.schema.json`) ' +
    'and of every workspace cloned here: answers `{ok, root, file, count, repositories: [{path, name, url, kind, ' +
    'branch?, pin?, description?, cloned, workspaceFolder?, workspace?, present?, projects?}]}` — `path` root-relative ' +
    'with `/`, `name` its last segment, `kind` code / fork / ai / binaries / upstream / workspace, `workspace` the ' +
    'workspace whose list names it, `present` whether a workspace is cloned, `branch` the branch it follows (an upstream has none), `pin` the SHA an upstream is pinned to, ' +
    '`description` what it holds and is for (one line), `cloned` ' +
    'whether its folder exists on this machine, `workspaceFolder` the root\'s workspace folder it is in (absent when ' +
    'none). Filters: `kind`, `under` (a root-relative path: that repository and those below it). `includeProjects: ' +
    'true` adds `projects`, the ids of the buildkit projects inside each repository, from the Tom root and each nested buildkit workspace inside a repository: ' +
    '`projectRoots` the roots listed, `projectsErrors` `[{root, error}]` (the others still assign), ' +
    '`projectsFallbacks` per root. Without repos.yaml: `{ok: false, ' +
    'error, file}` naming the file looked for. Read-only.';

export const LIST_REPOSITORIES_TOOL_DEF: SharedToolDefinition<ListRepositoriesInput> = {
    name: 'tomAi_listRepositories',
    displayName: 'List Repositories',
    description: LIST_REPOSITORIES_DESCRIPTION,
    tags: ['workspace', 'repositories', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: {
        type: 'object',
        properties: {
            kind: { type: 'string', enum: [...REPOSITORY_KINDS], description: 'Only repositories of this kind.' },
            under: { type: 'string', description: 'A root-relative path: only that repository and the repositories below it.' },
            includeProjects: { type: 'boolean', description: 'Add the buildkit project ids inside each repository. Default false.' },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() is installed below"}',
};

// ---------------------------------------------------------------------------
// The live source: the window layout's root, the file system, the root's
// workspace folders, buildkit's listing of the root and its nested workspaces.
// ---------------------------------------------------------------------------

/* eslint-disable @typescript-eslint/no-require-imports -- loaded on use: the layout module reads the vscode settings */
export const liveRepositorySource: RepositorySource = {
    root() {
        const { getLayout } = require('../utils/workspaceLayout.js') as typeof import('../utils/workspaceLayout');
        return getLayout()?.root;
    },
    readText(file) {
        try { return fs.readFileSync(file, 'utf8'); } catch { return undefined; }
    },
    isDirectory(dir) {
        try { return fs.statSync(dir).isDirectory(); } catch { return false; }
    },
    workspaceFolders() {
        const root = this.root();
        if (!root) { return []; }
        const { scanWorkspaceFolders } = require('../utils/workspaceRegistry.js') as typeof import('../utils/workspaceRegistry');
        return scanWorkspaceFolders(root).map(toPosix);
    },
    readProjects(root) {
        const { listWorkspaceProjects } = require('../services/workspaceProjects.js') as typeof import('../services/workspaceProjects');
        return listWorkspaceProjects(root);
    },
    nestedWorkspaces(root) {
        const { findNestedWorkspaceRoots } = require('../services/workspaceProjects.js') as typeof import('../services/workspaceProjects');
        return findNestedWorkspaceRoots(root);
    },
};
/* eslint-enable @typescript-eslint/no-require-imports */

export const LIST_REPOSITORIES_TOOL: SharedToolDefinition<ListRepositoriesInput> = {
    ...LIST_REPOSITORIES_TOOL_DEF,
    execute: (input) => listRepositoriesImpl(liveRepositorySource, input ?? {}),
};
