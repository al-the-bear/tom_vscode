/**
 * The model of @TOM MANAGEMENT › WORKSPACES (handlers/workspacesView-handler.ts, wsview1): the workspaces of the Tom
 * root's `repos.yaml` (version 2, `kind: workspace`: a folder with its own `repos.yaml`) as the root's skill
 * `tom_workspaces` lists them (`--list --json`), and the commands its buttons run in a terminal — `--add`,
 * `--register`, `--remove` — started by the user's click, so the skill's own checks apply.
 *
 * Pure (no vscode): the list's parse and order, the commands, the remove warning and its typed confirmation, the
 * clones in a workspace's folder (read from disk, as the skill's own check finds them).
 */

import * as fs from 'fs';
import * as path from 'path';

/** The skill's script below the Tom root. */
export const TOM_WORKSPACES_SCRIPT = ['.claude', 'skills', 'tom_workspaces', 'tom_workspaces.sh'];

/** One workspace as `tom_workspaces --list --json` answers it. */
export interface WorkspaceListEntry {
    /** Root-relative. */
    path: string;
    name: string;
    url: string;
    branch?: string;
    /** The parent workspace (root-relative), `.` for the root. */
    parent: string;
    present: boolean;
    /** The branch checked out (present only). */
    checkedOut?: string;
    clean?: boolean;
    ahead?: number;
    behind?: number;
    /** The repositories below it for this host, and how many are cloned. */
    repositories?: number;
    repositoriesPresent?: number;
}

/** A row of the view: the entry, its depth below the root (0: listed in the root's file) and its state's words. */
export interface WorkspaceRow extends WorkspaceListEntry {
    depth: number;
    /** `absent`, or `clean` / `uncommitted changes`, with `ahead n` / `behind n`. */
    stateText: string;
    /** The parent's path is absent, so this one cannot be added before it. */
    parentAbsent: boolean;
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

/** `tom_workspaces --list --json` read: the root and its workspaces, or why not. */
export function parseWorkspacesList(text: string): { ok: true; root: string; workspaces: WorkspaceListEntry[] } | { ok: false; error: string } {
    let raw: unknown;
    try { raw = JSON.parse(text); } catch (e) { return { ok: false, error: `tom_workspaces --list --json did not answer JSON: ${(e as Error).message}` }; }
    const doc = raw && typeof raw === 'object' ? raw as Record<string, unknown> : undefined;
    if (!doc || !Array.isArray(doc.workspaces)) { return { ok: false, error: 'tom_workspaces --list --json answered no `workspaces` list' }; }
    const workspaces: WorkspaceListEntry[] = [];
    for (const w of doc.workspaces as unknown[]) {
        const r = w && typeof w === 'object' ? w as Record<string, unknown> : {};
        const p = str(r.path);
        if (!p) { continue; }
        workspaces.push({
            path: p,
            name: str(r.name) ?? p.split('/').pop()!,
            url: str(r.url) ?? '',
            ...(str(r.branch) ? { branch: str(r.branch) } : {}),
            parent: str(r.parent) ?? '.',
            present: r.present === true,
            ...(str(r.checkedOut) ? { checkedOut: str(r.checkedOut) } : {}),
            ...(typeof r.clean === 'boolean' ? { clean: r.clean } : {}),
            ...(num(r.ahead) !== undefined ? { ahead: num(r.ahead) } : {}),
            ...(num(r.behind) !== undefined ? { behind: num(r.behind) } : {}),
            ...(num(r.repositories) !== undefined ? { repositories: num(r.repositories) } : {}),
            ...(num(r.repositoriesPresent) !== undefined ? { repositoriesPresent: num(r.repositoriesPresent) } : {}),
        });
    }
    return { ok: true, root: str(doc.root) ?? '', workspaces };
}

/** The state of a workspace in words: `absent`, or clean / uncommitted changes with ahead / behind. */
export function workspaceStateText(w: WorkspaceListEntry): string {
    if (!w.present) { return 'absent'; }
    const parts = [w.clean === false ? 'uncommitted changes' : w.clean === true ? 'clean' : ''];
    if (w.ahead) { parts.push(`ahead ${w.ahead}`); }
    if (w.behind) { parts.push(`behind ${w.behind}`); }
    return parts.filter(Boolean).join(', ') || 'present';
}

/** The rows in tree order: every workspace under its parent, nested ones indented (`depth`), siblings by path. */
export function workspaceRows(workspaces: readonly WorkspaceListEntry[]): WorkspaceRow[] {
    const byPath = new Map(workspaces.map((w) => [w.path, w]));
    const children = (parent: string): WorkspaceListEntry[] => workspaces
        .filter((w) => (byPath.has(w.parent) ? w.parent : '.') === parent)
        .sort((a, b) => a.path.localeCompare(b.path));
    const rows: WorkspaceRow[] = [];
    const walk = (parent: string, depth: number, parentAbsent: boolean): void => {
        for (const w of children(parent)) {
            rows.push({ ...w, depth, stateText: workspaceStateText(w), parentAbsent });
            walk(w.path, depth + 1, parentAbsent || !w.present);
        }
    };
    walk('.', 0, false);
    return rows;
}

/** A word in POSIX single quotes. */
export function shellQuote(word: string): string {
    return /^[A-Za-z0-9_./@:=+-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`;
}

/** The script's path below `root`, as the commands name it. */
export function tomWorkspacesScript(root: string): string {
    return path.join(root, ...TOM_WORKSPACES_SCRIPT);
}

/** The command line a button runs in the terminal (bash; started from the Tom root). */
export type WorkspacesCommand =
    | { kind: 'list' }
    | { kind: 'add'; workspace: string }
    | { kind: 'register'; path: string; url: string; description?: string; branch?: string }
    | { kind: 'remove'; workspace: string };

/** The arguments of `tom_workspaces.sh` for a command. */
export function workspacesArgs(c: WorkspacesCommand): string[] {
    switch (c.kind) {
        case 'list': return ['--list', '--json'];
        case 'add': return ['--add', c.workspace];
        case 'register': return ['--register', c.path, c.url, ...(c.description ? ['--description', c.description] : []), ...(c.branch ? ['--branch', c.branch] : [])];
        // No --yes-delete: the skill asks for the typed name itself, in the terminal.
        case 'remove': return ['--remove', c.workspace];
    }
}

/** The terminal line for a command: `bash <script> <args>`, every word quoted as needed. */
export function workspacesCommandLine(root: string, c: WorkspacesCommand): string {
    return ['bash', tomWorkspacesScript(root), ...workspacesArgs(c)].map(shellQuote).join(' ');
}

/** The terminal's name: what runs, marked as the user's own run. */
export function workspacesTerminalName(c: WorkspacesCommand): string {
    const what = c.kind === 'register' ? `--register ${c.path}` : c.kind === 'list' ? '--list' : `--${c.kind} ${c.workspace}`;
    return `tom_workspaces ${what} [manual]`;
}

/** Why a path for `--register` is refused here, or undefined (the skill checks the rest). */
export function registerPathProblem(p: string, listed: readonly string[]): string | undefined {
    const v = p.trim().replace(/\\/g, '/').replace(/\/+$/, '');
    if (!v) { return 'Enter the folder, relative to the Tom root.'; }
    if (v.startsWith('/') || /^[A-Za-z]:/.test(v)) { return 'A path relative to the Tom root, not an absolute one.'; }
    if (v.split('/').some((s) => s === '..' || s === '.' || s === '')) { return 'No "..", "." or empty segments.'; }
    if (listed.includes(v)) { return `${v} is listed already.`; }
    return undefined;
}

/** Why a URL for `--register` is refused, or undefined: a `git@` or `https://` URL, as the skill takes. */
export function registerUrlProblem(url: string): string | undefined {
    const v = url.trim();
    return /^(git@[^\s:]+:\S+|https:\/\/\S+)$/.test(v) ? undefined : 'A git@host:owner/repo.git or https:// URL.';
}

/** Folders the clone search does not enter: build output and package caches hold no clones of the tree. */
const SKIP_DIRS = new Set(['node_modules', '.dart_tool', 'build', '.gradle', 'Pods', '.venv', '__pycache__']);

/**
 * The git clones in `folder` (absolute), the folder itself first: every folder holding `.git` (a directory, or a
 * file for a worktree or submodule), found on disk — listed in a `repos.yaml` or not, as the skill's own check finds
 * them. Root-relative paths when `root` is given, else relative to `folder`.
 */
export function clonesIn(folder: string, root?: string, maxDepth = 8): string[] {
    const rel = (p: string): string => path.relative(root ?? folder, p).split(path.sep).join('/') || '.';
    const out: string[] = [];
    const walk = (dir: string, depth: number): void => {
        let names: fs.Dirent[];
        try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        if (names.some((n) => n.name === '.git')) { out.push(rel(dir)); }
        if (depth >= maxDepth) { return; }
        for (const n of names) {
            if (!n.isDirectory() || n.isSymbolicLink() || n.name === '.git' || SKIP_DIRS.has(n.name)) { continue; }
            walk(path.join(dir, n.name), depth + 1);
        }
    };
    walk(folder, 0);
    return out;
}

/** The modal warning before Remove from this machine: the folder, every clone in it, what it deletes. */
export function removeWarning(w: Pick<WorkspaceListEntry, 'name' | 'path'>, absoluteFolder: string, clones: readonly string[]): { message: string; detail: string } {
    return {
        message: `Remove the workspace ${w.name} from this machine?`,
        detail: [
            `This DELETES the folder ${absoluteFolder} and every repository in it from this machine (${clones.length} clone${clones.length === 1 ? '' : 's'}):`,
            ...clones.map((c) => `  • ${c}`),
            '',
            'Everything in them must be committed and pushed first: tom_workspaces refuses while a repository has uncommitted or untracked changes, unpushed commits, a stash or an operation in progress.',
            `It can be cloned again with Add to this machine (tom_workspaces --add ${w.path}).`,
            '',
            `Type the workspace name (${w.name}) next to confirm; the terminal then asks for it once more.`,
        ].join('\n'),
    };
}

/** Whether the typed text confirms removing workspace `name`: exactly its name, nothing else. */
export function removeConfirmed(typed: string | undefined, name: string): boolean {
    return typed !== undefined && typed === name;
}
