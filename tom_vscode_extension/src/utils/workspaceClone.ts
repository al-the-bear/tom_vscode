/**
 * Where a new root's Agent State comes from, and cloning a whole workspace from its repository list (vscimpb204a;
 * "@T: Setup New Workspace Folder", handlers/setupWorkspaceFolder-handler.ts). No vscode here: git runs through an
 * injectable runner, so the tests run it against local bare repositories.
 *
 * **The Agent State (`_ai`)** of a new root or a standalone folder comes from one of three places
 * ({@link AiSource}): the template's fresh `_ai` (the template's `_ai/` files unpacked), a clone of an existing
 * Agent State repository (`git clone <url> <folder>/_ai`; the template's `_ai/` files are then left out), or a
 * link to a clone that is on this machine already (a relative symbolic link, a junction on Windows).
 *
 * **Cloning a workspace** follows the rules of the fleet skill `tom_clone` (repos.yaml, schema
 * `.tom/json-schema/repos/repos.schema.json`): the root repository first (or the template's root part with a
 * repos.yaml you name), then the Agent State, then the repo-based quests you choose (`_ai/quest_repos/`, checked
 * out as QUEST MANAGEMENT's *Set up this machine* does), then the repositories of the list you choose — every
 * entry below an entry needs that entry first, so the ones it lies in are added; code and forks on their branch,
 * upstreams detached at their pin; the `ai` entry is the Agent State and never cloned here — and last the
 * `links:` of the list (each workspace folder's `_ai`). A repository already there is left as it is, so a
 * setup continued after an interruption goes on where it stopped.
 *
 * **Workspaces** (`kind: workspace`, repos.yaml version 2, utils/reposCompose.ts): a workspace entry is cloned like
 * code; then its own `repos.yaml` is in the list ({@link readComposedRepos}), and the entries it brings are cloned
 * in the next pass ({@link expandChosen}).
 */

import * as fs from 'fs';
import * as path from 'path';
import { parse as parseYaml } from 'yaml';

import type { QuestCommandRunner } from './questCheckout';
import { composeRepos } from './reposCompose';
import { linkAiTo, makeDirLink, type AiLinkResult, type DirLinkDeps } from './workspaceSetup';

/** Where the Agent State of a new root (or a standalone folder) comes from. */
export type AiSource =
    | { kind: 'template' }
    | { kind: 'clone'; url: string; branch?: string }
    | { kind: 'link'; target: string };

/** Where a cloned workspace's root comes from. */
export type CloneSource =
    | { from: 'url'; url: string; branch?: string }
    | { from: 'file'; file: string };

/** The repository list's name at the root. */
export const REPOS_YAML = 'repos.yaml';

/** One entry of repos.yaml as the clone reads it. */
export interface ReposEntry {
    /** Relative to the root, `/`-separated. */
    path: string;
    url: string;
    kind: string;
    branch?: string;
    pin?: string;
    /** The fleet hosts that clone it; undefined: every host; []: on demand only. */
    hosts?: string[];
    description?: string;
    /** The workspace whose repos.yaml lists it (root-relative path); absent for the root's own file. */
    workspace?: string;
}

export interface ReposLink {
    path: string;
    /** Relative to the link's own folder, `/`-separated. */
    target: string;
}

export interface ReposManifest {
    root?: { url?: string; branch?: string };
    repos: ReposEntry[];
    links: ReposLink[];
    /** Entries left out, one line each. */
    problems: string[];
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);
const posix = (p: string): string => p.split('\\').join('/').replace(/^\.\//, '').replace(/\/+$/, '');

/** Whether a root-relative path is one a clone may write to: no absolute path, no `..`. */
function safeRelative(p: string): boolean {
    return !!p && !p.startsWith('/') && !/^[A-Za-z]:/.test(p) && !p.split('/').some((s) => s === '..' || s === '');
}

/** repos.yaml read: its root, its entries and its links; an entry it cannot use is named in `problems`. Throws when it does not parse. */
export function parseReposYaml(text: string): ReposManifest {
    const doc = parseYaml(text) as unknown;
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) { throw new Error('repos.yaml is not a mapping'); }
    const record = doc as Record<string, unknown>;
    if (!Array.isArray(record.repos)) { throw new Error('repos.yaml has no `repos:` list'); }
    const problems: string[] = [];
    const repos: ReposEntry[] = [];
    record.repos.forEach((r, i) => {
        const e = r && typeof r === 'object' ? r as Record<string, unknown> : {};
        const entry = toReposEntry(e, str(e.path) ? posix(str(e.path)!) : '', `repos[${i}]`, problems);
        if (entry) { repos.push(entry); }
    });
    const links: ReposLink[] = [];
    (Array.isArray(record.links) ? record.links : []).forEach((l, i) => {
        const e = l && typeof l === 'object' ? l as Record<string, unknown> : {};
        const p = str(e.path) ? posix(str(e.path)!) : '';
        const target = str(e.target);
        if (!p || !target || !safeRelative(p)) { problems.push(`links[${i}]: needs a path inside the root and a target`); return; }
        links.push({ path: p, target: target.split('\\').join('/') });
    });
    const root = record.root && typeof record.root === 'object' ? record.root as Record<string, unknown> : undefined;
    return { ...(root ? { root: { ...(str(root.url) ? { url: str(root.url) } : {}), ...(str(root.branch) ? { branch: str(root.branch) } : {}) } } : {}), repos, links, problems };
}

/** One row as the clone uses it, at root-relative path `p`; undefined (and the reason in `problems`) when it cannot. */
function toReposEntry(e: Record<string, unknown>, p: string, where: string, problems: string[], workspace?: string): ReposEntry | undefined {
    const url = str(e.url);
    const kind = str(e.kind);
    if (!p || !url || !kind) { problems.push(`${where}: needs path, url and kind`); return undefined; }
    if (!safeRelative(p)) { problems.push(`${where} (${p}): the path must stay inside the root`); return undefined; }
    const branch = str(e.branch);
    const pin = str(e.pin);
    if (kind === 'upstream' ? !pin : !branch) { problems.push(`${where} (${p}): ${kind === 'upstream' ? 'an upstream needs its pin' : 'needs its branch'}`); return undefined; }
    return {
        path: p, url, kind,
        ...(branch ? { branch } : {}), ...(pin ? { pin } : {}),
        ...(Array.isArray(e.hosts) ? { hosts: e.hosts.filter((h): h is string => typeof h === 'string') } : {}),
        ...(str(e.description) ? { description: str(e.description) } : {}),
        ...(workspace ? { workspace } : {}),
    };
}

/**
 * The list of the checkout at `folder` as its composed view: the root's repos.yaml and the repos.yaml of every
 * workspace cloned there, paths root-relative (an absent workspace is only its own entry). Throws as
 * {@link parseReposYaml} does for the root's file.
 */
export function readComposedRepos(folder: string): ReposManifest {
    const composed = composeRepos(folder, {
        readText: (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return undefined; } },
        isCheckout,
    });
    const problems = [...composed.problems];
    const repos: ReposEntry[] = [];
    for (const row of composed.entries) {
        const entry = toReposEntry(row.record, row.path, row.where, problems, row.workspace);
        if (entry) { repos.push(entry); }
    }
    const links: ReposLink[] = [];
    for (const l of composed.links) {
        const target = str(l.record.target);
        if (!target || !safeRelative(l.path)) { problems.push(`${l.where}: needs a path inside the root and a target`); continue; }
        links.push({ path: l.path, target: target.split('\\').join('/') });
    }
    const root = composed.root;
    return { ...(root ? { root: { ...(str(root.url) ? { url: str(root.url) } : {}), ...(str(root.branch) ? { branch: str(root.branch) } : {}) } } : {}), repos, links, problems };
}

/**
 * The paths chosen, with what each chosen workspace brings once its list is read: the entries the quests name inside
 * it (`named`, root-relative; a nested workspace holding one is taken too), or — when they name none inside it —
 * every entry of its list the fleet clones on every host (no `hosts:`). Repeated for the workspaces it adds.
 */
export function expandChosen(manifest: ReposManifest, chosen: readonly string[], named: readonly string[]): string[] {
    const take = new Set(chosen.map(posix));
    const wanted = named.map(posix);
    const cloneable = cloneableEntries(manifest);
    for (let added = true; added;) {
        added = false;
        for (const ws of cloneable.filter((r) => r.kind === 'workspace' && take.has(r.path))) {
            const inside = cloneable.filter((r) => r.workspace === ws.path);
            const namedUnder = wanted.filter((n) => n.startsWith(`${ws.path}/`));
            const brings = namedUnder.length
                ? inside.filter((r) => namedUnder.some((n) => n === r.path || n.startsWith(`${r.path}/`)))
                : inside.filter((r) => r.hosts === undefined);
            for (const r of brings) { if (!take.has(r.path)) { take.add(r.path); added = true; } }
        }
    }
    return [...take];
}

/** The Agent State entry of the list (`kind: ai`): its URL is what a clone's Agent State is cloned from by default. */
export function agentStateEntry(manifest: ReposManifest): ReposEntry | undefined {
    return manifest.repos.find((r) => r.kind === 'ai');
}

/** The entries a clone may clone: all but the Agent State (it comes from {@link provideAgentState}). */
export function cloneableEntries(manifest: ReposManifest): ReposEntry[] {
    return manifest.repos.filter((r) => r.kind !== 'ai');
}

/**
 * The entries preselected for cloning: those the chosen quests name (their recorded repositories, paths of the
 * list); when they name none, every entry the fleet clones on every host (no `hosts:`). The root (`.`) and the
 * Agent State are no entries to clone.
 */
export function defaultRepositorySelection(manifest: ReposManifest, questRepositories: readonly string[]): string[] {
    const cloneable = cloneableEntries(manifest);
    const known = new Set(cloneable.map((r) => r.path));
    // A repository inside a workspace whose list is not read yet: its workspace ({@link expandChosen} takes it on).
    const workspaces = cloneable.filter((r) => r.kind === 'workspace').map((r) => r.path).sort((a, b) => b.length - a.length);
    const resolve = (p: string): string | undefined => (known.has(p) ? p : workspaces.find((w) => p.startsWith(`${w}/`)));
    const named = [...new Set(questRepositories.map(posix).map(resolve).filter((p): p is string => p !== undefined))];
    return named.length ? named.sort() : cloneable.filter((r) => r.hosts === undefined).map((r) => r.path);
}

/**
 * The entries to clone for the paths chosen: each with the entries it lies inside (a repository nested in another
 * is cloned into its parent's folder, so the parent comes first), in the order to clone them — parents before
 * children, then by path. Unknown paths and the Agent State are left out.
 */
export function entriesToClone(manifest: ReposManifest, chosen: readonly string[]): ReposEntry[] {
    const cloneable = cloneableEntries(manifest);
    const byPath = new Map(cloneable.map((r) => [r.path, r]));
    const take = new Set<string>();
    for (const c of chosen.map(posix)) {
        if (!byPath.has(c)) { continue; }
        take.add(c);
        for (const r of cloneable) { if (c.startsWith(`${r.path}/`)) { take.add(r.path); } }
    }
    const depth = (p: string): number => p.split('/').length;
    return [...take].map((p) => byPath.get(p)!).sort((a, b) => depth(a.path) - depth(b.path) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** Whether `dir` is a git checkout (a `.git` folder or file). */
export function isCheckout(dir: string): boolean {
    return fs.existsSync(path.join(dir, '.git'));
}

/** What a folder holds, `[]` when it is missing. */
function entriesOf(dir: string): string[] {
    try { return fs.readdirSync(dir); } catch { return []; }
}

/**
 * Clone `url` into `dest` (on `branch` when given), unless `dest` is a checkout already ('present'). Refuses a
 * `dest` that holds anything else: git would refuse it too, with a less clear message.
 */
export async function cloneInto(dest: string, url: string, run: QuestCommandRunner, branch?: string): Promise<'cloned' | 'present'> {
    if (isCheckout(dest)) { return 'present'; }
    if (entriesOf(dest).length) { throw new Error(`${dest} is not empty and no git checkout: move what it holds away first`); }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    await run(['clone', '-q', ...(branch ? ['--branch', branch] : []), url, dest], path.dirname(dest));
    return 'cloned';
}

/** Clone one entry of the list below `root`: code and forks on their branch, an upstream detached at its pin. */
export async function cloneRepoEntry(root: string, entry: ReposEntry, run: QuestCommandRunner): Promise<'cloned' | 'present'> {
    const dest = path.join(root, ...entry.path.split('/'));
    if (entry.kind === 'upstream') {
        const state = await cloneInto(dest, entry.url, run);
        if (state === 'cloned') { await run(['checkout', '-q', '--detach', entry.pin!], dest); }
        return state;
    }
    return cloneInto(dest, entry.url, run, entry.branch);
}

/** What one `links:` entry came to. */
export interface RepoLinkResult {
    path: string;
    /** `noFolder`: the folder the link goes into is not there (its repository was not cloned). */
    kind: AiLinkResult['kind'] | 'noFolder';
}

/** Make the `links:` of the list whose folder is there (each workspace folder's `_ai`); one that is there is left. */
export function createRepoLinks(root: string, links: readonly ReposLink[], deps: DirLinkDeps = {}): RepoLinkResult[] {
    return links.map((l) => {
        const link = path.join(root, ...l.path.split('/'));
        if (!fs.existsSync(path.dirname(link))) { return { path: l.path, kind: 'noFolder' as const }; }
        return { path: l.path, kind: makeDirLink(link, l.target.split('/').join(path.sep), deps).kind };
    });
}

/** Why `target` cannot be the Agent State a folder links to, or undefined. */
export function agentStateLinkProblem(folder: string, target: string): string | undefined {
    let stat: fs.Stats;
    try { stat = fs.statSync(target); } catch { return `${target} does not exist`; }
    if (!stat.isDirectory()) { return `${target} is no folder`; }
    const rel = path.relative(path.resolve(folder), path.resolve(target));
    if (!rel || (!rel.startsWith('..') && !path.isAbsolute(rel))) { return `${target} lies inside ${folder}: link to a clone outside it`; }
    return undefined;
}

/**
 * Give `folder` its `_ai` from `source`: a clone of the Agent State repository (left as it is when `_ai` is a
 * checkout already), or a link to an existing clone. The template's `_ai` is unpacked with the template: nothing
 * to do here. Answers what was done, one line.
 */
export async function provideAgentState(folder: string, source: AiSource, run: QuestCommandRunner, deps: DirLinkDeps = {}): Promise<string> {
    const ai = path.join(folder, '_ai');
    switch (source.kind) {
        case 'template':
            return 'the template\'s _ai';
        case 'clone': {
            const state = await cloneInto(ai, source.url, run, source.branch);
            return state === 'present' ? `_ai is a clone already (${ai})` : `cloned ${source.url} into _ai`;
        }
        case 'link': {
            const problem = agentStateLinkProblem(folder, source.target);
            if (problem) { throw new Error(problem); }
            const r = linkAiTo(folder, source.target, deps);
            return r.kind === 'exists' ? `_ai is there already (${ai})` : `_ai linked to ${source.target} (${r.kind})`;
        }
    }
}
