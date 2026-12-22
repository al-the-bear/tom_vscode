/**
 * The branch service (collab_execution 06_cex2, the release model of the idea release_cycles): branches of the
 * repositories of `repos.yaml`, each worked in its own worktree beside the repository's main clone.
 *
 * - **The kind** `release/<version>` ({@link branchName}): one branch per repository of a release, cut from the base
 *   release's tag (an initial development without a base: from `origin/<followed>`), merged into its line's branch at
 *   the release. The kind is a parameter so other kinds can be added with their modes.
 * - **The line's branch** ({@link lineBranchOf}): the main line — the newest line of the product, the highest major
 *   in work or released — lives in the branch each repository follows (`main`); every other line (a maintained older
 *   line such as `1.x` once `2.x` started) in `line/<line>`, cut from that line's last release tag when a release of
 *   the line first needs it ({@link ensureLineBranch}).
 * - **Which repositories:** those of kind code, fork, ai and binaries; an upstream repository is never branched.
 * - **The worktree** `<main clone folder>@<branch with / replaced by ->` beside the main clone: the nested repositories
 *   of a parent repository linked into it as symlinks to their main clones; kept out of the parent repository's status
 *   (`.git/info/exclude`); its folder out of VS Code's analysis, search and file watching through the workspace
 *   folder's tracked `.vscode/settings.json`.
 * - **Git only through {@link BranchPorts.git}**: never a stash, a reset, a clean or a forced push or removal; the main
 *   clone's working tree is moved only by a clean fast-forward.
 * - **Recorded** in the registry and the BRANCH LOG (services/branchStore.ts); the project listing is invalidated after
 *   a create, merge and remove.
 *
 * The merge's review check is a predicate registered by the review tools ({@link setMergeReviewCheck}); without one
 * every merge passes it.
 */

import * as fs from 'fs';
import * as path from 'path';
import { parse as parseYaml } from 'yaml';

import { computeBuildOrder } from './projectListingJs';
import { BRANCH_KINDS, type BranchKind, type BranchLogAction, type BranchRecord, type BranchStore } from './branchStore';

export { BRANCH_KINDS, type BranchKind } from './branchStore';

/** The repository kinds that may be branched. */
export const BRANCHABLE_KINDS: readonly string[] = ['code', 'fork', 'ai', 'binaries'];

/** The VS Code setting that keeps folders out of Dart analysis (folders, not patterns). */
const DART_EXCLUDED_KEY = 'dart.analysisExcludedFolders';

/** The patterns kept out of VS Code's search and file watching once a worktree exists. */
export const WORKTREE_EXCLUDE_PATTERN = '**/*@*/**';

/** A repository of `repos.yaml` as the service needs it. */
export interface BranchRepository {
    /** Root-relative with `/` (`.` the root repository). */
    path: string;
    url: string;
    kind: string;
    /** The branch it follows (default `main`). */
    branch?: string;
    cloned: boolean;
    /** The root's workspace folder it is in (root-relative; `.` the root). */
    workspaceFolder?: string;
}

export interface GitResult {
    code: number;
    stdout: string;
    stderr: string;
}

export interface BranchPorts {
    /** The Tom root (absolute). */
    root(): string;
    /** The repositories of repos.yaml, the root repository (`.`) among them when it has one. */
    repositories(): BranchRepository[];
    /** `git <args>` in `cwd`. */
    git(cwd: string, args: string[]): Promise<GitResult>;
    store: BranchStore;
    /** The run the call works in. */
    run(): string;
    /** Who calls: `agent`, `queue`, `user`. */
    who?(): string;
    now(): Date;
    /** Mark the project listing stale for the root. */
    invalidateListing?(root: string): void;
    /** Queue the clean-up prompt of a main clone left behind (the `quest-keeper` run); answers the item id. */
    queueCleanUp?(prompt: string): Promise<string | undefined>;
}

/** Why a call is refused, before anything is written. */
export class BranchRefusal extends Error {
    constructor(readonly code: string, message: string, readonly extra: Record<string, unknown> = {}) {
        super(message);
        this.name = 'BranchRefusal';
    }
}

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

/** The branch of `kind` for `id`: `release/<version>`. */
export function branchName(kind: BranchKind | string, id: string): string {
    return `${kind}/${id}`;
}

/** The worktree folder of `mainClone` (root-relative) on `branch`: `<mainClone>@<branch with / replaced by ->`. */
export function worktreeFolderOf(mainClone: string, branch: string): string {
    return `${mainClone}@${branch.replace(/\//g, '-')}`;
}

// ---------------------------------------------------------------------------
// Kinds and the merge event
// ---------------------------------------------------------------------------

const extraKinds = new Set<string>();

/** Register a further branch kind (a later mode's unit branches, a test's fixture kind); answers the unregister function. */
export function registerBranchKind(kind: string): () => void {
    extraKinds.add(kind);
    return () => { extraKinds.delete(kind); };
}

/** Whether `kind` is a branch kind: `release`, or a registered one. */
export function isBranchKind(kind: string): boolean {
    return (BRANCH_KINDS as readonly string[]).includes(kind) || extraKinds.has(kind);
}

/** A branch merged into its line's branch (pushed): its record, the target, the commits brought in. */
export interface BranchMerged {
    record: BranchRecord;
    into: string;
    sha: string;
    /** `<short sha> <subject>`, newest first. */
    commits: string[];
}

const mergeListeners = new Set<(e: BranchMerged) => void>();

/** Listen to merges (the what-changed merge trigger); answers the unlisten function. */
export function onBranchMerged(listener: (e: BranchMerged) => void): () => void {
    mergeListeners.add(listener);
    return () => { mergeListeners.delete(listener); };
}

function emitMerged(e: BranchMerged): void {
    for (const l of mergeListeners) {
        try { l(e); } catch { /* a listener's failure is its own */ }
    }
}

// ---------------------------------------------------------------------------
// The merge's review check (filled by the review tools)
// ---------------------------------------------------------------------------

export interface ReviewVerdict { passed: boolean; reason?: string }
export type MergeReviewCheck = (record: BranchRecord) => ReviewVerdict | Promise<ReviewVerdict>;

let reviewCheck: MergeReviewCheck | undefined;

/** Register the check a merge needs (the release's last review passed); undefined unregisters. */
export function setMergeReviewCheck(check: MergeReviewCheck | undefined): void {
    reviewCheck = check;
}

async function reviewOf(record: BranchRecord): Promise<ReviewVerdict & { checked: boolean }> {
    if (!reviewCheck) { return { passed: true, checked: false }; }
    return { ...(await reviewCheck(record)), checked: true };
}

// ---------------------------------------------------------------------------
// Repositories
// ---------------------------------------------------------------------------

const posix = (p: string): string => p.split(path.sep).join('/');
const absOf = (root: string, rel: string): string => (rel === '.' ? root : path.join(root, ...rel.split('/')));
const isUnder = (p: string, prefix: string): boolean => prefix === '.' ? p !== '.' : p.startsWith(`${prefix}/`);

/** The repository key of a remote URL or resource: `host/owner/name`, lower case, without `.git`. */
export function remoteKey(url: string): string | undefined {
    const text = url.trim().replace(/#.*$/, '').replace(/@[^/@:]*$/, '').replace(/\.git$/, '').replace(/\/+$/, '');
    const m = /^(?:[a-z+-]+:\/\/)?(?:[^@/]+@)?([^/:]+)[:/](.+)$/i.exec(text);
    return m ? `${m[1]}/${m[2]}`.toLowerCase() : undefined;
}

/** The repository `ref` names: its repos.yaml path, or its remote (`git://github.com/<owner>/<name>`, a URL). */
export function findRepository(repositories: readonly BranchRepository[], ref: string): BranchRepository {
    const text = String(ref ?? '').trim();
    const asPath = posix(text).replace(/^\.\/+/, '').replace(/\/+$/, '') || '.';
    const byPath = repositories.find((r) => r.path === asPath);
    if (byPath) { return byPath; }
    const key = remoteKey(text);
    const byUrl = key ? repositories.find((r) => remoteKey(r.url) === key) : undefined;
    if (byUrl) { return byUrl; }
    throw new BranchRefusal('unknownRepository', `"${text}" is no repository of repos.yaml: name it by its path (e.g. tom_ai/vscode) or its remote.`);
}

/** Refused for branching: an upstream repository, one not cloned on this machine. */
function checkBranchable(repo: BranchRepository): void {
    if (!BRANCHABLE_KINDS.includes(repo.kind)) {
        throw new BranchRefusal('notBranchable', `${repo.path} is a repository of kind ${repo.kind}: only ${BRANCHABLE_KINDS.join(', ')} repositories are branched.`);
    }
    if (!repo.cloned) { throw new BranchRefusal('notCloned', `${repo.path} is not cloned on this machine.`); }
}

/** The repositories nested directly in `repo` (repos.yaml entries below it, none between). */
export function nestedRepositories(repositories: readonly BranchRepository[], repo: BranchRepository): BranchRepository[] {
    const below = repositories.filter((r) => r.path !== repo.path && isUnder(r.path, repo.path));
    return below.filter((r) => !below.some((o) => o !== r && isUnder(r.path, o.path)));
}

/** The repository whose working tree holds `rel` (the deepest one containing it). */
function containingRepository(repositories: readonly BranchRepository[], rel: string): BranchRepository | undefined {
    let best: BranchRepository | undefined;
    for (const r of repositories) {
        if (r.path === rel) { continue; }
        if (r.path === '.' || isUnder(rel, r.path)) {
            if (!best || (best.path === '.' ? r.path !== '.' : r.path.length > best.path.length)) { best = r; }
        }
    }
    return best;
}

// ---------------------------------------------------------------------------
// Git helpers
// ---------------------------------------------------------------------------

async function git(ports: BranchPorts, cwd: string, args: string[], what: string): Promise<string> {
    const r = await ports.git(cwd, args);
    if (r.code !== 0) { throw new BranchRefusal('gitFailed', `${what}: git ${args.join(' ')} failed: ${(r.stderr || r.stdout).trim()}`); }
    return r.stdout.trim();
}

async function gitOk(ports: BranchPorts, cwd: string, args: string[]): Promise<boolean> {
    return (await ports.git(cwd, args)).code === 0;
}

async function revParse(ports: BranchPorts, cwd: string, ref: string): Promise<string | undefined> {
    const r = await ports.git(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    return r.code === 0 ? r.stdout.trim() : undefined;
}

async function isDirty(ports: BranchPorts, cwd: string): Promise<boolean> {
    return (await git(ports, cwd, ['status', '--porcelain'], 'status')).length > 0;
}

/** The branch each worktree of `mainClone` has checked out: absolute folder → branch. */
async function worktreesOf(ports: BranchPorts, mainClone: string): Promise<Map<string, string>> {
    const out = await git(ports, mainClone, ['worktree', 'list', '--porcelain'], 'worktree list');
    const map = new Map<string, string>();
    let folder: string | undefined;
    for (const line of out.split('\n')) {
        if (line.startsWith('worktree ')) { folder = path.resolve(line.slice('worktree '.length)); }
        if (line.startsWith('branch ') && folder) { map.set(realpath(folder), line.slice('branch refs/heads/'.length)); }
    }
    return map;
}

const realpath = (p: string): string => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

// ---------------------------------------------------------------------------
// Worktree surroundings: symlinks, exclude entry, VS Code settings
// ---------------------------------------------------------------------------

function linkNested(root: string, worktreeAbs: string, repo: BranchRepository, nested: readonly BranchRepository[]): string[] {
    const linked: string[] = [];
    for (const n of nested) {
        if (!n.cloned) { continue; }
        const relInRepo = repo.path === '.' ? n.path : n.path.slice(repo.path.length + 1);
        const link = path.join(worktreeAbs, ...relInRepo.split('/'));
        if (fs.existsSync(link) || isSymlink(link)) { continue; }
        fs.mkdirSync(path.dirname(link), { recursive: true });
        fs.symlinkSync(path.relative(path.dirname(link), absOf(root, n.path)), link, 'dir');
        linked.push(n.path);
    }
    return linked;
}

/**
 * The links in the repository's own `info/exclude` (shared by its worktrees): a parent's ignore entry for a nested
 * clone (`inner/`) matches a folder, never a symlink, so each link gets an entry `/<path>` of its own.
 */
async function excludeLinks(ports: BranchPorts, repoAbs: string, repo: BranchRepository, nested: readonly string[], remove: boolean): Promise<void> {
    if (!nested.length) { return; }
    const r = await ports.git(repoAbs, ['rev-parse', '--git-path', 'info/exclude']);
    if (r.code !== 0) { return; }
    const file = path.resolve(repoAbs, r.stdout.trim());
    for (const n of nested) {
        const line = `/${repo.path === '.' ? n : n.slice(repo.path.length + 1)}`;
        if (remove) { removeLine(file, line); } else { addLine(file, line); }
    }
}

function unlinkNested(root: string, worktreeAbs: string, repo: BranchRepository, nested: readonly string[]): void {
    for (const n of nested) {
        const relInRepo = repo.path === '.' ? n : n.slice(repo.path.length + 1);
        const link = path.join(worktreeAbs, ...relInRepo.split('/'));
        if (isSymlink(link)) { fs.unlinkSync(link); }
    }
    void root;
}

function isSymlink(p: string): boolean {
    try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; }
}

/** The parent repository's `info/exclude` file and the entry of the worktree; undefined without a parent. */
async function excludeOf(ports: BranchPorts, repositories: readonly BranchRepository[], worktreeRel: string): Promise<{ file: string; line: string } | undefined> {
    const parent = containingRepository(repositories, worktreeRel);
    if (!parent) { return undefined; }
    const parentAbs = absOf(ports.root(), parent.path);
    const r = await ports.git(parentAbs, ['rev-parse', '--git-path', 'info/exclude']);
    if (r.code !== 0) { return undefined; }
    const file = path.resolve(parentAbs, r.stdout.trim());
    const rel = parent.path === '.' ? worktreeRel : worktreeRel.slice(parent.path.length + 1);
    return { file, line: `/${rel}/` };
}

function addLine(file: string, line: string): void {
    const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    if (text.split('\n').includes(line)) { return; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`);
}

function removeLine(file: string, line: string): void {
    if (!fs.existsSync(file)) { return; }
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    if (!lines.includes(line)) { return; }
    fs.writeFileSync(file, lines.filter((l) => l !== line).join('\n'));
}

/** JSON with comments and trailing commas, as VS Code writes settings. */
export function parseJsonc(text: string): unknown {
    let out = '';
    let inString = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (inString) {
            out += c;
            if (c === '\\') { out += text[++i] ?? ''; } else if (c === '"') { inString = false; }
            continue;
        }
        if (c === '"') { inString = true; out += c; continue; }
        if (c === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') { i++; } out += '\n'; continue; }
        if (c === '/' && text[i + 1] === '*') { i += 2; while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) { i++; } i++; continue; }
        out += c;
    }
    return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

/** The tracked VS Code settings file of the workspace folder holding `repo`. */
function settingsFileOf(root: string, repo: BranchRepository): { file: string; folder: string } {
    const folder = repo.workspaceFolder ?? '.';
    return { file: path.join(absOf(root, folder), '.vscode', 'settings.json'), folder };
}

/**
 * Keep `worktreeRel` out of VS Code's analysis (`dart.analysisExcludedFolders`, relative to the workspace folder) and
 * the worktree pattern out of search and file watching; `remove` takes the folder out again (the patterns stay).
 * Answers a warning when the file cannot be read as JSON (nothing written).
 */
export function writeWorktreeSettings(root: string, repo: BranchRepository, worktreeRel: string, remove = false): string | undefined {
    const { file, folder } = settingsFileOf(root, repo);
    let settings: Record<string, unknown> = {};
    if (fs.existsSync(file)) {
        try {
            const parsed = parseJsonc(fs.readFileSync(file, 'utf8'));
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) { settings = parsed as Record<string, unknown>; }
        } catch (e) {
            return `${posix(path.relative(root, file))} is not readable as JSON (${(e as Error).message}): the worktree's VS Code exclusions were not written.`;
        }
    } else if (remove) { return undefined; }
    const entry = folder === '.' ? worktreeRel : posix(path.relative(folder, worktreeRel));
    const excluded = Array.isArray(settings[DART_EXCLUDED_KEY]) ? (settings[DART_EXCLUDED_KEY] as unknown[]).map(String) : [];
    const nextExcluded = remove ? excluded.filter((e) => e !== entry) : excluded.includes(entry) ? excluded : [...excluded, entry];
    const next: Record<string, unknown> = { ...settings, [DART_EXCLUDED_KEY]: nextExcluded };
    if (!remove) {
        for (const key of ['search.exclude', 'files.watcherExclude']) {
            const map = settings[key] && typeof settings[key] === 'object' ? { ...(settings[key] as Record<string, unknown>) } : {};
            if (map[WORKTREE_EXCLUDE_PATTERN] === undefined) { map[WORKTREE_EXCLUDE_PATTERN] = true; }
            next[key] = map;
        }
    }
    if (nextExcluded.length === 0) { delete next[DART_EXCLUDED_KEY]; }
    if (JSON.stringify(next) === JSON.stringify(settings)) { return undefined; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(next, null, 4)}\n`);
    return undefined;
}

// ---------------------------------------------------------------------------
// The registry and the log
// ---------------------------------------------------------------------------

function recordOf(ports: BranchPorts, repository: string, branch: string): BranchRecord | undefined {
    return ports.store.records().find((r) => r.repository === repository && r.branch === branch);
}

function log(ports: BranchPorts, action: BranchLogAction, e: { repository: string; branch?: string; release?: string; sha?: string; detail?: string }): void {
    ports.store.log({ at: ports.now().toISOString(), action, run: ports.run(), who: ports.who?.() ?? 'agent', ...e });
}

/** Run `fn`; a refusal is written to the BRANCH LOG and thrown again. */
async function logged<T>(ports: BranchPorts, e: { repository: string; branch?: string; release?: string }, fn: () => Promise<T>): Promise<T> {
    try {
        return await fn();
    } catch (err) {
        if (err instanceof BranchRefusal) { log(ports, 'refuse', { ...e, detail: `${err.code}: ${err.message}` }); }
        throw err;
    }
}

// ---------------------------------------------------------------------------
// The line's branch (06_cex2b, decision (a))
// ---------------------------------------------------------------------------

/** The prefix of the branch of a release line that is not the main line: `line/<line>`, e.g. `line/1.x`. */
export const LINE_BRANCH_PREFIX = 'line/';

/** The branch of release line `line` when it is not the main line: `line/<line>`. */
export function lineBranchName(line: string): string {
    return `${LINE_BRANCH_PREFIX}${line}`;
}

/** A release of a product as the line convention reads it (its `PRM`'s release part). */
export interface LineRelease {
    version: string;
    /** planned, inWork, released, withdrawn. */
    status: string | null;
    /** The `PRM`'s line; default `<major>.x` of the version. */
    line?: string | null;
    /** The `PRM`'s tag (a released release); default its version. */
    tag?: string | null;
}

/** `<major>.x` of a version. */
export function lineOfVersion(version: string): string {
    return `${/^(\d+)\./.exec(version)?.[1] ?? '?'}.x`;
}

const lineOfRelease = (r: LineRelease): string => r.line || lineOfVersion(r.version);
const lineMajor = (line: string): number => Number(/^(\d+)(?:\.|$)/.exec(line)?.[1] ?? -1);
const compareVersionText = (a: string, b: string): number => {
    const pa = a.split('.').map(Number);
    const pb = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) { if ((pa[i] ?? 0) !== (pb[i] ?? 0)) { return (pa[i] ?? 0) - (pb[i] ?? 0); } }
    return 0;
};

/**
 * The main line of a product: the newest line — the line of the highest major among its releases in work or
 * released. The main line lives in the branch each repository follows (`main`); every other line in `line/<line>`.
 * Undefined while nothing is in work or released.
 */
export function mainLineOf(releases: readonly LineRelease[]): string | undefined {
    const lines = releases.filter((r) => r.status === 'inWork' || r.status === 'released').map(lineOfRelease);
    return lines.sort((a, b) => lineMajor(b) - lineMajor(a))[0];
}

/** The tag of the newest released release of `line` (its `PRM` tag, else its version); undefined when none is released. */
export function lastReleaseTagOf(releases: readonly LineRelease[], line: string): string | undefined {
    const released = releases.filter((r) => r.status === 'released' && lineOfRelease(r) === line).sort((a, b) => compareVersionText(a.version, b.version));
    const last = released.at(-1);
    return last ? (last.tag || last.version) : undefined;
}

/** The line's branch a release on `line` merges into when that line is not the main line: its name and the tag it is cut from. */
export interface LineBranch {
    line: string;
    branch: string;
    /** The newest release tag of the line; undefined when the line has none released yet. */
    fromTag?: string;
}

/**
 * The line's branch of a release on `line`: undefined when `line` is the main line (the release merges into the branch
 * each repository follows), else `line/<line>`, cut from the line's last release tag.
 */
export function lineBranchOf(releases: readonly LineRelease[], line: string): LineBranch | undefined {
    const main = mainLineOf(releases);
    if (!main || main === line) { return undefined; }
    const fromTag = lastReleaseTagOf(releases, line);
    return { line, branch: lineBranchName(line), ...(fromTag ? { fromTag } : {}) };
}

export interface EnsureLineBranchResult {
    repository: string;
    branch: string;
    /** It was made now, from `from`. */
    created?: true;
    /** It was on the remote already. */
    existed?: true;
    from?: string;
    sha: string;
}

/**
 * Make the line's branch `line/<line>` on the repository's remote when it is not there: cut from `fromTag` (the line's
 * last release tag), pushed as a new branch. Nothing local changes: no worktree, no checkout. Refused: an upstream or
 * uncloned repository, no tag to cut it from (`lineBaseMissing`), a tag the repository lacks (`baseTagMissing`).
 */
export async function ensureLineBranch(ports: BranchPorts, input: { repository: string; line: string; fromTag?: string; release?: string }): Promise<EnsureLineBranchResult> {
    const repo = findRepository(ports.repositories(), input.repository);
    const branch = lineBranchName(input.line);
    return logged(ports, { repository: repo.path, branch, release: input.release }, async () => {
        checkBranchable(repo);
        const main = absOf(ports.root(), repo.path);
        await git(ports, main, ['fetch', '--tags', 'origin'], 'fetch');
        const there = await revParse(ports, main, `refs/remotes/origin/${branch}`);
        if (there) { return { repository: repo.path, branch, existed: true as const, sha: there }; }
        if (!input.fromTag) {
            throw new BranchRefusal('lineBaseMissing', `${repo.path} has no ${branch} and the line ${input.line} has no released release whose tag it could be cut from: name \`into\`.`, { line: input.line });
        }
        const sha = await revParse(ports, main, `refs/tags/${input.fromTag}`);
        if (!sha) { throw new BranchRefusal('baseTagMissing', `${repo.path} has no tag ${input.fromTag} (the line ${input.line}'s last release): ${branch} cannot be cut from it.`, { tag: input.fromTag }); }
        await git(ports, main, ['push', 'origin', `${sha}:refs/heads/${branch}`], 'push');
        await gitOk(ports, main, ['fetch', 'origin', `refs/heads/${branch}:refs/remotes/origin/${branch}`]);
        log(ports, 'create', { repository: repo.path, branch, release: input.release, sha, detail: `the line ${input.line}'s branch, from the tag ${input.fromTag}` });
        return { repository: repo.path, branch, created: true as const, from: `refs/tags/${input.fromTag}`, sha };
    });
}

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

export interface CreateBranchInput {
    /** A repos.yaml path or the repository's remote. */
    repository: string;
    /** `release`, or a registered kind ({@link registerBranchKind}). */
    kind: BranchKind | string;
    /** The release's version (`release/<version>`). */
    id: string;
    /** The release, `<product>@<version>`. */
    release?: string;
    /** Cut from this tag (the base release's); undefined: from `origin/<followed>` (an initial development). */
    baseTag?: string;
    /** The branch it is merged into; default the branch the repository follows. */
    into?: string;
}

export interface CreateBranchResult {
    repository: string;
    branch: string;
    worktree: string;
    absoluteWorktree: string;
    base: string;
    baseSha: string;
    into: string;
    created?: true;
    reused?: true;
    /** The worktree folder was made again (it was deleted by hand). */
    recreated?: true;
    pushed: boolean;
    nested: string[];
    warnings?: string[];
}

/** Create the branch and its worktree, or reuse them when they exist for the same release. */
export async function createBranch(ports: BranchPorts, input: CreateBranchInput): Promise<CreateBranchResult> {
    if (!isBranchKind(input.kind)) {
        throw new BranchRefusal('unknownKind', `"${input.kind}" is no branch kind: ${[...BRANCH_KINDS, ...extraKinds].join(', ')}.`);
    }
    const repositories = ports.repositories();
    const repo = findRepository(repositories, input.repository);
    const branch = branchName(input.kind, input.id);
    return logged(ports, { repository: repo.path, branch, release: input.release }, async () => {
        checkBranchable(repo);
        const root = ports.root();
        const main = absOf(root, repo.path);
        const into = input.into ?? repo.branch ?? 'main';
        const worktree = worktreeFolderOf(repo.path, branch);
        const worktreeAbs = absOf(root, worktree);
        const existing = recordOf(ports, repo.path, branch);
        if (existing && existing.state !== 'removed' && existing.release !== input.release) {
            throw new BranchRefusal('branchTaken', `${branch} of ${repo.path} belongs to ${existing.release ?? 'other work'} (run ${existing.run}).`, { owner: existing.release });
        }
        const trees = await worktreesOf(ports, main);
        const folderBranch = trees.get(realpath(worktreeAbs));
        if (fs.existsSync(worktreeAbs) && folderBranch !== branch) {
            throw new BranchRefusal('worktreeFolderTaken', `${worktree} exists but is no worktree of ${branch}${folderBranch ? ` (it has ${folderBranch})` : ''}.`);
        }
        await git(ports, main, ['fetch', '--tags', 'origin'], 'fetch');
        const warnings: string[] = [];
        const nested = nestedRepositories(repositories, repo);
        const hasLocal = !!await revParse(ports, main, `refs/heads/${branch}`);
        const hasRemote = !!await revParse(ports, main, `refs/remotes/origin/${branch}`);

        // The branch exists: reused (its worktree made again when it is gone).
        if (folderBranch === branch || hasLocal || hasRemote) {
            let recreated = false;
            if (folderBranch !== branch) {
                await gitOk(ports, main, ['worktree', 'prune']);
                const args = hasLocal ? ['worktree', 'add', worktreeAbs, branch] : ['worktree', 'add', '--track', '-b', branch, worktreeAbs, `origin/${branch}`];
                await git(ports, main, args, 'worktree add');
                recreated = true;
            }
            const linked = linkNested(root, worktreeAbs, repo, nested);
            await excludeLinks(ports, main, repo, nested.filter((n) => n.cloned).map((n) => n.path), false);
            await surroundings(ports, repositories, repo, worktree, warnings);
            const baseSha = existing?.baseSha ?? await revParse(ports, worktreeAbs, 'HEAD') ?? '';
            const record: BranchRecord = existing && existing.state !== 'removed'
                ? { ...existing, state: 'active', worktree, nested: [...new Set([...(existing.nested ?? []), ...linked])], updated: ports.now().toISOString() }
                : {
                    repository: repo.path, branch, kind: input.kind, ...(input.release ? { release: input.release } : {}), worktree, into,
                    base: existing?.base ?? (input.baseTag ? `refs/tags/${input.baseTag}` : `origin/${into}`), baseSha,
                    nested: linked, run: ports.run(), state: 'active', created: ports.now().toISOString(), updated: ports.now().toISOString(),
                };
            ports.store.put(record);
            log(ports, 'reuse', { repository: repo.path, branch, release: input.release, detail: recreated ? 'worktree made again' : undefined });
            ports.invalidateListing?.(root);
            return {
                repository: repo.path, branch, worktree, absoluteWorktree: worktreeAbs, base: record.base, baseSha: record.baseSha, into: record.into,
                reused: true, ...(recreated ? { recreated: true as const } : {}), pushed: hasRemote, nested: record.nested ?? [],
                ...(warnings.length ? { warnings } : {}),
            };
        }

        // A new branch, cut from the base.
        const base = input.baseTag ? `refs/tags/${input.baseTag}` : `origin/${into}`;
        const baseSha = await revParse(ports, main, base);
        if (!baseSha) {
            throw input.baseTag
                ? new BranchRefusal('baseTagMissing', `${repo.path} has no tag ${input.baseTag} (the base release's): the branch cannot be cut from it.`, { tag: input.baseTag })
                : new BranchRefusal('baseMissing', `${repo.path} has no origin/${into} to cut the branch from.`);
        }
        await git(ports, main, ['worktree', 'add', '-b', branch, worktreeAbs, baseSha], 'worktree add');
        const linked = linkNested(root, worktreeAbs, repo, nested);
        await excludeLinks(ports, main, repo, linked, false);
        await surroundings(ports, repositories, repo, worktree, warnings);
        const push = await ports.git(worktreeAbs, ['push', '-u', 'origin', branch]);
        if (push.code !== 0) { warnings.push(`The branch was not pushed: ${(push.stderr || push.stdout).trim()}`); }
        const now = ports.now().toISOString();
        ports.store.put({
            repository: repo.path, branch, kind: input.kind, ...(input.release ? { release: input.release } : {}), worktree, into, base, baseSha,
            nested: linked, run: ports.run(), state: 'active', created: now, updated: now,
        });
        log(ports, 'create', { repository: repo.path, branch, release: input.release, sha: baseSha, detail: `from ${base}` });
        if (push.code === 0) { log(ports, 'push', { repository: repo.path, branch, release: input.release, sha: baseSha }); }
        ports.invalidateListing?.(root);
        return {
            repository: repo.path, branch, worktree, absoluteWorktree: worktreeAbs, base, baseSha, into, created: true, pushed: push.code === 0, nested: linked,
            ...(warnings.length ? { warnings } : {}),
        };
    });
}

/** The parent's exclude entry and the VS Code settings of a worktree. */
async function surroundings(ports: BranchPorts, repositories: readonly BranchRepository[], repo: BranchRepository, worktree: string, warnings: string[]): Promise<void> {
    const exclude = await excludeOf(ports, repositories, worktree);
    if (exclude) { addLine(exclude.file, exclude.line); }
    const warning = writeWorktreeSettings(ports.root(), repo, worktree);
    if (warning) { warnings.push(warning); }
}

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------

export interface ListBranchesInput {
    release?: string;
    repository?: string;
    includeRemoved?: boolean;
}

export interface ListedBranch extends BranchRecord {
    ahead?: number;
    behind?: number;
    dirty?: boolean;
    lastCommit?: string;
    review: { passed: boolean; checked: boolean; reason?: string };
}

/** The registry joined with each repository's worktrees; a worktree deleted by hand is pruned and shown missing. */
export async function listBranches(ports: BranchPorts, input: ListBranchesInput = {}): Promise<ListedBranch[]> {
    const root = ports.root();
    const repositories = ports.repositories();
    const repoPath = input.repository ? findRepository(repositories, input.repository).path : undefined;
    const out: ListedBranch[] = [];
    for (let record of ports.store.records()) {
        if (repoPath && record.repository !== repoPath) { continue; }
        if (input.release && record.release !== input.release) { continue; }
        if (record.state === 'removed' && !input.includeRemoved) { continue; }
        const main = absOf(root, record.repository);
        const worktreeAbs = absOf(root, record.worktree);
        const listed: ListedBranch = { ...record, review: await reviewOf(record) };
        if (record.state !== 'removed') {
            if (!fs.existsSync(worktreeAbs)) {
                await gitOk(ports, main, ['worktree', 'prune']);
                if (record.state !== 'worktree-missing') {
                    record = { ...record, state: 'worktree-missing', updated: ports.now().toISOString() };
                    ports.store.put(record);
                }
                listed.state = record.state;
            } else {
                const counts = await ports.git(main, ['rev-list', '--left-right', '--count', `refs/remotes/origin/${record.into}...refs/heads/${record.branch}`]);
                if (counts.code === 0) {
                    const [behind, ahead] = counts.stdout.trim().split(/\s+/).map(Number);
                    listed.ahead = ahead;
                    listed.behind = behind;
                }
                listed.dirty = await isDirty(ports, worktreeAbs);
                const last = await ports.git(worktreeAbs, ['log', '-1', '--format=%h %s']);
                if (last.code === 0) { listed.lastCommit = last.stdout.trim(); }
            }
        }
        out.push(listed);
    }
    return out;
}

// ---------------------------------------------------------------------------
// Merge
// ---------------------------------------------------------------------------

export interface MergeBranchInput {
    repository: string;
    branch: string;
    /** Merge into this branch instead of the recorded one (the release's line branch). */
    into?: string;
    /** The release's packages of the repository are published: answers their order first. */
    publish?: boolean;
    /** With `publish`: they are published; the merge goes on. */
    published?: boolean;
}

export type MergeStep = 'conflicts' | 'commit-merge' | 'tests' | 'publish' | 'merged';

export interface MergeBranchResult {
    repository: string;
    branch: string;
    into: string;
    step: MergeStep;
    merged: boolean;
    /** What the agent does before calling again. */
    needs?: string;
    conflicts?: string[];
    publishOrder?: Array<{ name: string; path: string }>;
    pushedSha?: string;
    alreadyMerged?: true;
    /** The main clone after the merge (absent when `into` is not the branch it follows). */
    mainClone?: 'fastForwarded' | 'behind' | 'upToDate';
    mainCloneReason?: string;
    cleanUpItem?: string;
}

/** The mechanical part of a merge: stops and answers at the first step that needs the agent. */
export async function mergeBranch(ports: BranchPorts, input: MergeBranchInput): Promise<MergeBranchResult> {
    const repositories = ports.repositories();
    const repo = findRepository(repositories, input.repository);
    const record = recordOf(ports, repo.path, input.branch);
    return logged(ports, { repository: repo.path, branch: input.branch, release: record?.release }, async () => {
        if (!record || record.state === 'removed') {
            throw new BranchRefusal('unknownBranch', `${input.branch} of ${repo.path} is no branch of the registry${record ? ' (it was removed)' : ''}: tomAi_listBranches lists them.`);
        }
        const root = ports.root();
        const main = absOf(root, repo.path);
        const wt = absOf(root, record.worktree);
        const into = input.into ?? record.into;
        const followed = repo.branch ?? 'main';
        const base = { repository: repo.path, branch: record.branch, into };
        const review = await reviewOf(record);
        if (!review.passed) {
            throw new BranchRefusal('reviewNotPassed', `The merge of ${record.branch} waits for a passed review of ${record.release ?? 'its work'}${review.reason ? `: ${review.reason}` : ''}.`);
        }
        if (!fs.existsSync(wt)) { throw new BranchRefusal('worktreeMissing', `The worktree ${record.worktree} is gone: tomAi_createBranch makes it again from the pushed branch.`); }
        await git(ports, wt, ['fetch', 'origin'], 'fetch');
        const target = `refs/remotes/origin/${into}`;
        if (!await revParse(ports, wt, target)) { throw new BranchRefusal('unknownTarget', `${repo.path} has no origin/${into} to merge into.`); }

        // A merge in progress: its conflicts first, then its commit.
        if (await revParse(ports, wt, 'MERGE_HEAD')) {
            const conflicts = (await git(ports, wt, ['diff', '--name-only', '--diff-filter=U'], 'conflicts')).split('\n').filter(Boolean);
            return conflicts.length
                ? { ...base, step: 'conflicts', merged: false, conflicts, needs: conflictNeeds(into) }
                : { ...base, step: 'commit-merge', merged: false, needs: 'Commit the merge in the worktree (git commit --no-edit), then call tomAi_mergeBranch again.' };
        }
        if (await isDirty(ports, wt)) {
            throw new BranchRefusal('worktreeDirty', `The worktree ${record.worktree} has uncommitted changes: commit them first.`);
        }
        const head = await revParse(ports, wt, 'HEAD');
        if (head && await gitOk(ports, wt, ['merge-base', '--is-ancestor', head, target])) {
            const mainState = into === followed ? await followMainClone(ports, repo, main, into, await revParse(ports, wt, target) ?? head) : {};
            return { ...base, step: 'merged', merged: true, alreadyMerged: true, pushedSha: record.mergedSha ?? head, ...mainState };
        }

        for (let attempt = 0; attempt < 3; attempt++) {
            // Bring the line branch in.
            if (!await gitOk(ports, wt, ['merge-base', '--is-ancestor', target, 'HEAD'])) {
                const merge = await ports.git(wt, ['merge', '--no-edit', target]);
                if (merge.code !== 0) {
                    const conflicts = (await git(ports, wt, ['diff', '--name-only', '--diff-filter=U'], 'conflicts')).split('\n').filter(Boolean);
                    log(ports, 'conflicts', { repository: repo.path, branch: record.branch, release: record.release, detail: conflicts.join(', ') || merge.stderr.trim() });
                    if (!conflicts.length) { throw new BranchRefusal('gitFailed', `git merge ${target} failed: ${(merge.stderr || merge.stdout).trim()}`); }
                    return { ...base, step: 'conflicts', merged: false, conflicts, needs: conflictNeeds(into) };
                }
                log(ports, 'merge', { repository: repo.path, branch: record.branch, release: record.release, sha: await revParse(ports, wt, 'HEAD'), detail: `origin/${into} merged into the branch` });
                return { ...base, step: 'tests', merged: false, needs: `origin/${into} was merged into the branch: run the analysis and the tests in the worktree ${record.worktree} on the merged state, then call tomAi_mergeBranch again.` };
            }
            if (input.publish && !input.published) {
                return {
                    ...base, step: 'publish', merged: false, publishOrder: publishOrder(wt),
                    needs: 'Commit the version bumps and changelogs on the branch, publish the packages in this order with the workspace\'s publishing steps, then call tomAi_mergeBranch again with published: true.',
                };
            }
            if (input.publish && input.published) {
                log(ports, 'publish', { repository: repo.path, branch: record.branch, release: record.release, detail: publishOrder(wt).map((p) => p.name).join(', ') });
            }
            const sha = (await revParse(ports, wt, 'HEAD'))!;
            const brought = await ports.git(wt, ['log', '--format=%h %s', `${target}..HEAD`]);
            const push = await ports.git(wt, ['push', 'origin', `HEAD:refs/heads/${into}`]);
            if (push.code !== 0) {
                // The line branch moved meanwhile: fetch and merge it in again.
                await git(ports, wt, ['fetch', 'origin'], 'fetch');
                continue;
            }
            await ports.git(wt, ['push', 'origin', `HEAD:refs/heads/${record.branch}`]);
            log(ports, 'push', { repository: repo.path, branch: record.branch, release: record.release, sha, detail: `into ${into}` });
            ports.store.put({ ...record, state: 'merged', mergedSha: sha, into, updated: ports.now().toISOString() });
            // A merge without review says so in the log (*review off* and its level, services/reviewTools.ts).
            log(ports, 'merge', { repository: repo.path, branch: record.branch, release: record.release, sha, detail: `merged into ${into}${review.reason ? `; ${review.reason}` : ''}` });
            emitMerged({ record, into, sha, commits: brought.code === 0 ? brought.stdout.split('\n').map((l) => l.trim()).filter(Boolean) : [] });
            // The main clone follows its followed branch only: a merge into another line's branch leaves it.
            const mainState = into === followed ? await followMainClone(ports, repo, main, into, sha) : {};
            ports.invalidateListing?.(root);
            return { ...base, step: 'merged', merged: true, pushedSha: sha, ...mainState };
        }
        throw new BranchRefusal('targetMoving', `origin/${into} kept moving while the merge was pushed: call tomAi_mergeBranch again.`);
    });
}

function conflictNeeds(into: string): string {
    return `Resolve the conflicts with origin/${into} in the worktree (generated files from the side with the newer build, an application's pubspec.lock from the side changed last; ask when you cannot decide which change wins), commit the merge, then call tomAi_mergeBranch again.`;
}

/** Fast-forward the main clone when it is clean and on `into`; else queue its clean-up. */
async function followMainClone(ports: BranchPorts, repo: BranchRepository, main: string, into: string, sha: string): Promise<Pick<MergeBranchResult, 'mainClone' | 'mainCloneReason' | 'cleanUpItem'>> {
    await ports.git(main, ['fetch', 'origin']);
    const current = (await ports.git(main, ['symbolic-ref', '--quiet', '--short', 'HEAD'])).stdout.trim();
    const headSha = await revParse(ports, main, 'HEAD');
    if (current === into && headSha === sha) { return { mainClone: 'upToDate' }; }
    let reason: string | undefined;
    if (current !== into) { reason = current ? `it is on ${current}, not ${into}` : 'its HEAD is detached'; }
    else if (await isDirty(ports, main)) { reason = 'it has uncommitted changes'; }
    else {
        const ff = await ports.git(main, ['merge', '--ff-only', `refs/remotes/origin/${into}`]);
        if (ff.code === 0) {
            log(ports, 'fast-forward', { repository: repo.path, branch: into, sha });
            return { mainClone: 'fastForwarded' };
        }
        reason = 'it has diverged from the pushed branch';
    }
    log(ports, 'fast-forward-failed', { repository: repo.path, branch: into, sha, detail: reason });
    const prompt = [
        `The main clone of ${repo.path} is behind origin/${into} after a merge (pushed commit ${sha.slice(0, 12)}): ${reason}.`,
        `Bring ${repo.path} up to date with origin/${into} by a fast-forward. Find out whose changes block it first:`,
        'work that is not your own is held, never swept in, stashed, reset or discarded; ask the user what to do with it.',
    ].join(' ');
    const id = await ports.queueCleanUp?.(prompt);
    return { mainClone: 'behind', mainCloneReason: reason, ...(id ? { cleanUpItem: id } : {}) };
}

/** The packages of a worktree to publish, in dependency order (those with `publish_to: none` left out). */
export function publishOrder(worktreeAbs: string): Array<{ name: string; path: string }> {
    const dirs: string[] = [];
    const walk = (dir: string, depth: number): void => {
        if (depth > 6) { return; }
        let entries: fs.Dirent[] = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        if (entries.some((e) => e.isFile() && e.name === 'pubspec.yaml')) { dirs.push(dir); }
        for (const e of entries) {
            if (!e.isDirectory() || e.name.startsWith('.') || e.name.includes('@') || ['build', 'node_modules', 'ztmp'].includes(e.name)) { continue; }
            walk(path.join(dir, e.name), depth + 1);
        }
    };
    walk(worktreeAbs, 0);
    const publishable = dirs.filter((d) => {
        try {
            const pub = parseYaml(fs.readFileSync(path.join(d, 'pubspec.yaml'), 'utf8')) as Record<string, unknown> | null;
            return !!pub && pub.publish_to !== 'none';
        } catch { return false; }
    });
    const order = computeBuildOrder(publishable) ?? publishable;
    return order.map((d) => {
        let name = path.basename(d);
        try { name = String((parseYaml(fs.readFileSync(path.join(d, 'pubspec.yaml'), 'utf8')) as Record<string, unknown>).name ?? name); } catch { /* the folder's name */ }
        return { name, path: posix(path.relative(worktreeAbs, d)) || '.' };
    });
}

// ---------------------------------------------------------------------------
// Remove
// ---------------------------------------------------------------------------

export interface RemoveBranchInput {
    repository: string;
    branch: string;
    /** Delete the remote branch too (default true). */
    deleteRemote?: boolean;
}

export interface RemoveBranchResult {
    repository: string;
    branch: string;
    removed: boolean;
    kept?: 'worktree' | 'branch';
    reason?: string;
    unmergedCommits?: number;
    remoteDeleted?: boolean;
}

/** Remove a merged branch: its worktree, symlinks, local and remote branch. Never forced. */
export async function removeBranch(ports: BranchPorts, input: RemoveBranchInput): Promise<RemoveBranchResult> {
    const repositories = ports.repositories();
    const repo = findRepository(repositories, input.repository);
    const record = recordOf(ports, repo.path, input.branch);
    return logged(ports, { repository: repo.path, branch: input.branch, release: record?.release }, async () => {
        if (!record || record.state === 'removed') {
            throw new BranchRefusal('unknownBranch', `${input.branch} of ${repo.path} is no branch of the registry${record ? ' (it was removed)' : ''}.`);
        }
        const root = ports.root();
        const main = absOf(root, repo.path);
        const wt = absOf(root, record.worktree);
        const base = { repository: repo.path, branch: record.branch };
        const keep = (kept: 'worktree' | 'branch', reason: string, extra: Partial<RemoveBranchResult> = {}): RemoveBranchResult => {
            log(ports, 'refuse', { ...base, release: record.release, detail: `kept: ${reason}` });
            return { ...base, removed: false, kept, reason, ...extra };
        };
        const hasWorktree = fs.existsSync(wt);
        if (hasWorktree && await isDirty(ports, wt)) { return keep('worktree', 'the worktree has uncommitted changes'); }
        await gitOk(ports, main, ['fetch', 'origin']);
        const target = `refs/remotes/origin/${record.into}`;
        const tip = await revParse(ports, main, `refs/heads/${record.branch}`);
        if (tip && !await gitOk(ports, main, ['merge-base', '--is-ancestor', tip, target])) {
            const count = Number((await ports.git(main, ['rev-list', '--count', `${target}..${tip}`])).stdout.trim()) || undefined;
            return keep('branch', `the branch has commits that are not in origin/${record.into}`, count ? { unmergedCommits: count } : {});
        }
        if (hasWorktree) {
            unlinkNested(root, wt, repo, record.nested ?? []);
            await git(ports, main, ['worktree', 'remove', wt], 'worktree remove');
        }
        await gitOk(ports, main, ['worktree', 'prune']);
        if (tip) { await git(ports, main, ['branch', '-d', record.branch], 'branch delete'); }
        let remoteDeleted = false;
        if (input.deleteRemote !== false && await revParse(ports, main, `refs/remotes/origin/${record.branch}`)) {
            remoteDeleted = await gitOk(ports, main, ['push', 'origin', '--delete', record.branch]);
        }
        const stillLinked = new Set(ports.store.records()
            .filter((o) => o.repository === repo.path && o.branch !== record.branch && o.state !== 'removed')
            .flatMap((o) => o.nested ?? []));
        await excludeLinks(ports, main, repo, (record.nested ?? []).filter((n) => !stillLinked.has(n)), true);
        const exclude = await excludeOf(ports, repositories, record.worktree);
        if (exclude) { removeLine(exclude.file, exclude.line); }
        writeWorktreeSettings(root, repo, record.worktree, true);
        ports.store.put({ ...record, state: 'removed', updated: ports.now().toISOString() });
        log(ports, 'remove', { ...base, release: record.release, detail: remoteDeleted ? 'worktree, local and remote branch' : 'worktree and local branch' });
        ports.invalidateListing?.(root);
        return { ...base, removed: true, remoteDeleted };
    });
}
