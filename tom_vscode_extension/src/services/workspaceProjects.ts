/**
 * The workspace's projects, as buildkit sees them: `buildkit :projects --all --json`
 * (tom_build_base's `listProjects`), run in the workspace root. `--all`: every
 * project of the tree, past the `navigation:` excludes of `buildkit_master.yaml`
 * that keep whole subtrees (e.g. `ai_build/**`) from the build commands.
 *
 * One discovery implementation for the build tools and the extension: the
 * same traversal, the same `buildkit_master.yaml` navigation defaults, the
 * identity from each project's `buildkit.yaml` and the natures the build
 * commands select by. There is no generated workspace manifest to read.
 *
 * buildkit is a tom binary, bundled with the extension as the last fallback.
 * It is looked for in every place in turn, the first that has the file wins
 * (services/buildTools.ts `resolveBuildTool`, qrfix14 / vscimpb83):
 *   1. configured: `bridge.executables.buildkit` names a file;
 *   2. the configured binaries folder `bridge.binaryPath` — unless it names an
 *      environment variable this process does not have (`${env:TOM_BINARY_PATH}`
 *      in a VS Code started from the Dock), which is noted and passed;
 *   3. the workspace's binaries layer `<workspace>/tom_binaries/tom/<platform>/`;
 *   4. `$TOM_BINARY_PATH/<platform>/` (`~/.tom/bin` is never looked at);
 *   5. `buildkit` on PATH;
 *   6. the extension's own copy, `<extension>/bin/<platform>/`.
 *
 * Without a buildkit, or when it cannot list (exits non-zero, e.g. a build
 * older than tom_build_kit 1.19.0 without `:projects`, or answers no
 * document), the listing comes from the extension's JavaScript port of the
 * same rules (services/projectListingJs.ts), `source: 'javascript'`, with a
 * `fallback` diagnostic: what happened, where it looked and how to fix it.
 * The diagnostic goes to the registered notifier once per reason and window
 * (setProjectListingNotifier).
 *
 * Listings are cached per root in one file in the extension's global storage,
 * shared by every window of the machine ({@link ProjectListingCache}): fresh
 * for {@link CACHE_MS}, a JavaScript listing for {@link FALLBACK_CACHE_MS};
 * listed by one window at a time under a lock; marked stale for all by
 * {@link invalidateProjectListing} (the project-file watcher, the refresh
 * command, `refresh` on the tools). `fresh` lists now and writes the file.
 * Projects in a worktree folder (`<clone>@<branch>`) are never listed.
 * The lookups on a listing are in services/projectLookups.ts.
 *
 * buildkit does not descend into a nested buildkit workspace (a folder with its
 * own `buildkit_master.yaml`): {@link findNestedWorkspaceRoots} finds them (not below a
 * `tom_skip.yaml`, which buildkit skips) and
 * {@link listWorkspaceTreeProjects} lists a root with every one merged in.
 *
 * vscode-free.
 */

import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'crypto';
import { isWorktreeFolderName, listProjectsJs } from './projectListingJs';
import { projectPathKey } from './projectLookups';
import { getCurrentPlatform } from '../utils/executableResolver';
import { currentDartBinariesConfig, dartBinariesExtensionRoot, runBinaryFile, type DartBinariesConfig } from './dartBinariesStatus';
import { resolveBuildTool } from './buildTools';

export { unsetEnvVariables } from './buildTools';

/** One project of the listing (`ListedProject.toJson()` in tom_build_base). */
export interface WorkspaceProject {
    /** `project_id` from the project's `buildkit.yaml`, else its name. */
    id: string;
    /** `name` from `buildkit.yaml`, else the project file's name, else the folder name. */
    name: string;
    /** Relative to the workspace root, `/` separators. */
    path: string;
    absolutePath: string;
    /** `dart`, `typescript`, `javascript`, `python`, `java`, `go`, `rust`, `scala`, `c`, `cpp`. */
    language: string;
    /** The primary nature, e.g. `flutter`, `dart_package`, `python`. */
    type: string;
    /** Every nature, e.g. `["dart_package", "git", "buildkit"]`. */
    natures: string[];
    /** The custom natures its `buildkit.yaml` declares (`natures:`), also in `natures`; absent when none. */
    customNatures?: string[];
    version?: string;
    description?: string;
}

/** Why the listing did not come from buildkit, and how to fix it (qrfix14). */
export interface ListingFallback {
    /** `notFound`: no buildkit anywhere; `failed`: buildkit ran but did not list. */
    kind: 'notFound' | 'failed';
    /** One sentence: what happened. */
    reason: string;
    /** The places looked at, with notes (an unset variable). */
    searched: string[];
    /** The buildkit that ran, when one did. */
    binary?: string;
    /** What it answered (exit code and output, cut). */
    buildkitError?: string;
    /** How to fix it. */
    hint: string;
}

export type ProjectListing =
    | { ok: true; source: 'buildkit'; binary: string; root: string; projects: WorkspaceProject[] }
    | { ok: true; source: 'javascript'; root: string; projects: WorkspaceProject[]; fallback: ListingFallback }
    | { ok: false; error: string; binary?: string; searched?: string[] };

/** How the listing is described in tool answers. */
export const PROJECTS_SOURCE = 'buildkit :projects --all --json';

/** How the fallback listing is described in tool answers. */
export const PROJECTS_SOURCE_JS = 'the extension\'s JavaScript port of buildkit :projects --all (buildkit not available)';

/** What a listing is described as: buildkit with its binary, or the JavaScript port. */
export function projectsSourceOf(listing: ProjectListing): string | null {
    if (!listing.ok) { return null; }
    return listing.source === 'buildkit' ? `${PROJECTS_SOURCE} (${listing.binary})` : PROJECTS_SOURCE_JS;
}

/** The `formatVersion` this reader understands. */
export const PROJECTS_FORMAT_VERSION = 1;

const TIMEOUT_MS = 120_000;

/**
 * Where buildkit is, for [workspaceRoot] and the `bridge` configuration
 * [config]: the file to run (the first place that has it), and every place
 * looked at, with notes. The last place is the extension's own copy
 * (`extensionRoot`, default the installed extension's; null: not looked at).
 */
export function resolveBuildkitBinary(
    workspaceRoot: string,
    config: DartBinariesConfig = {},
    env: NodeJS.ProcessEnv = process.env,
    platform: string = getCurrentPlatform(),
    extensionRoot: string | null = dartBinariesExtensionRoot(),
): { binary?: string; searched: string[] } {
    const state = resolveBuildTool('buildkit', workspaceRoot, config, env, platform, extensionRoot ?? undefined);
    return state.path ? { binary: state.path, searched: state.searched } : { searched: state.searched };
}

/** How to fix a listing that did not come from buildkit. */
export function fallbackHint(kind: ListingFallback['kind'], searched: readonly string[], binary?: string): string {
    if (kind === 'failed') {
        return `The buildkit at ${binary} could not list the projects; \`:projects --all --json\` needs tom_build_kit 1.19.0 or later. `
            + 'Update the tom binaries (rebuild buildkit, or pull the binaries layer), or point `bridge.executables.buildkit` '
            + 'in .tom/tom_vscode_extension.json at a newer one.';
    }
    const unset = [...new Set(searched.flatMap((s) => [...s.matchAll(/\$\{env:([^}]+)\} not set/g)].map((m) => m[1])))];
    const envHint = unset.length
        ? `The configuration names ${unset.map((n) => `\${env:${n}}`).join(', ')}, which VS Code's environment does not have `
            + '(VS Code started from the Dock or Finder does not read your shell profile): set it for GUI apps '
            + `(macOS: \`launchctl setenv ${unset[0]} <path>\`, then restart VS Code) or start VS Code from a shell. `
        : '';
    return `${envHint}Or pull the tom binaries into the workspace's binaries layer (tom_binaries/tom/<platform>/, also `
        + 'found through TOM_BINARY_PATH), or set `bridge.executables.buildkit` in .tom/tom_vscode_extension.json to the file. '
        + 'Until then the extension lists the projects with its own JavaScript port of the same rules.';
}

/** The notification's one line for a fallback listing. */
export function projectListingNoticeLine(fallback: ListingFallback): string {
    return fallback.kind === 'notFound'
        ? 'Tom AI: buildkit was not found — the project list comes from the extension\'s JavaScript port for now.'
        : 'Tom AI: buildkit could not list the projects — the project list comes from the extension\'s JavaScript port for now.';
}

/** The details the notification opens: what happened, where it looked, how to fix it. */
export function projectListingNoticeMarkdown(fallback: ListingFallback, workspaceRoot: string): string {
    return [
        '# Project list: buildkit not available',
        '',
        fallback.reason,
        '',
        'The projects are listed by the extension\'s JavaScript port of `buildkit :projects --all --json` '
            + '(the same walk, natures, identities and build order), so `tomAi_listProjects`, `tomAi_getWorkspaceInfo` '
            + 'and the project pickers keep working.',
        '',
        '## Where buildkit was looked for',
        '',
        ...fallback.searched.map((s) => `- \`${s}\``),
        ...(fallback.buildkitError ? ['', '## What buildkit answered', '', '```text', fallback.buildkitError, '```'] : []),
        '',
        '## How to fix it',
        '',
        fallback.hint,
        '',
        `Workspace: \`${workspaceRoot}\``,
        '',
    ].join('\n');
}

/** Told once per reason and window when a listing falls back (the extension shows a notification). */
let notifier: ((fallback: ListingFallback) => void) | undefined;
const notified = new Set<string>();

/** Register what is told about a fallback listing; undefined unregisters. */
export function setProjectListingNotifier(fn: ((fallback: ListingFallback) => void) | undefined): void {
    notifier = fn;
}

/** Forget which fallbacks were told (tests). */
export function resetProjectListingNotices(): void {
    notified.clear();
}

function notifyFallback(fallback: ListingFallback): void {
    const key = `${fallback.kind}:${fallback.binary ?? ''}:${fallback.searched.join('|')}`;
    if (notified.has(key)) { return; }
    notified.add(key);
    try { notifier?.(fallback); } catch { /* a notifier must not break the listing */ }
}

/** The projects of a `buildkit :projects --json` document; throws on anything else. */
export function parseProjectsJson(stdout: string): { root: string; projects: WorkspaceProject[] } {
    const start = stdout.indexOf('{');
    if (start < 0) { throw new Error('no JSON document in the output'); }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const doc = JSON.parse(stdout.slice(start)) as any;
    if (doc?.formatVersion !== PROJECTS_FORMAT_VERSION) {
        throw new Error(`formatVersion ${doc?.formatVersion} is not ${PROJECTS_FORMAT_VERSION}: buildkit and the extension disagree on the listing`);
    }
    if (!Array.isArray(doc.projects)) { throw new Error('the document has no projects array'); }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const projects: WorkspaceProject[] = doc.projects.map((p: any) => ({
        id: String(p.id),
        name: String(p.name),
        path: String(p.path),
        absolutePath: String(p.absolutePath),
        language: String(p.language),
        type: String(p.type),
        natures: Array.isArray(p.natures) ? p.natures.map(String) : [],
        ...(Array.isArray(p.customNatures) && p.customNatures.length ? { customNatures: p.customNatures.map(String) } : {}),
        ...(p.version !== undefined ? { version: String(p.version) } : {}),
        ...(p.description !== undefined ? { description: String(p.description) } : {}),
    }));
    return { root: String(doc.root ?? ''), projects };
}

/** Runs buildkit; a seam for tests. */
export type BuildkitRunner = (binary: string, args: string[], cwd: string) => Promise<{ exitCode: number; stdout: string; stderr: string }>;

const defaultRunner: BuildkitRunner = (binary, args, cwd) =>
    runBinaryFile(binary, args, 'buildkit :projects', { cwd, timeoutMs: TIMEOUT_MS });

// ── The shared cache (01a_cex7) ─────────────────────────────────────────────
// One file per listing root in the extension's global storage, shared by every
// window of the machine: a window that finds it fresh reads it (a `stat`, and the
// file only when its mtime moved) instead of running buildkit.

/** What the cache file of a listing root holds. */
interface ListingCacheFile {
    formatVersion: number;
    /** The listing root, as given (absolute). */
    root: string;
    source: 'buildkit' | 'javascript';
    binary?: string;
    /** When it was listed (ms since the epoch). */
    listedAt: number;
    /** Raised by every listing and every invalidation. */
    generation: number;
    /** Set by an invalidation: listed again on the next read, in any window. */
    stale?: boolean;
    /** Why it was invalidated last. */
    invalidatedBy?: string;
    projects: WorkspaceProject[];
    fallback?: ListingFallback;
}

/** The cache file's format; a file of another version is ignored and listed again. */
export const LISTING_CACHE_FORMAT_VERSION = 1;

/** How long a buildkit listing is reused (by every window). */
export const CACHE_MS = 5 * 60_000;

/** How long a JavaScript fallback listing is reused: a buildkit that becomes available is soon used. */
export const FALLBACK_CACHE_MS = 30_000;

/** A lock older than this is taken over: its window died while listing. */
export const LISTING_LOCK_STALE_MS = 2 * 60_000;

const LOCK_POLL_MS = 100;

/** The cache file of [root] in [dir]: `listing-<hash of the normalised root>.json`. */
export function listingCacheFile(dir: string, root: string): string {
    const key = createHash('sha1').update(projectPathKey(path.resolve(root))).digest('hex').slice(0, 16);
    return path.join(dir, `listing-${key}.json`);
}

function lifetimeOf(source: ListingCacheFile['source']): number {
    return source === 'javascript' ? FALLBACK_CACHE_MS : CACHE_MS;
}

/** The file's content when it is a cache file of [root] in this format; undefined for anything else (corrupt too). */
function readCacheFile(file: string, root: string): ListingCacheFile | undefined {
    let doc: ListingCacheFile;
    try { doc = JSON.parse(fs.readFileSync(file, 'utf8')) as ListingCacheFile; } catch { return undefined; }
    if (!doc || typeof doc !== 'object' || doc.formatVersion !== LISTING_CACHE_FORMAT_VERSION) { return undefined; }
    if (typeof doc.root !== 'string' || projectPathKey(path.resolve(doc.root)) !== projectPathKey(path.resolve(root))) { return undefined; }
    if ((doc.source !== 'buildkit' && doc.source !== 'javascript') || !Array.isArray(doc.projects)) { return undefined; }
    if (typeof doc.listedAt !== 'number' || typeof doc.generation !== 'number') { return undefined; }
    if (doc.source === 'javascript' && !doc.fallback) { return undefined; }
    if (doc.source === 'buildkit' && typeof doc.binary !== 'string') { return undefined; }
    return doc;
}

/** Written whole or not at all: a reader never sees half a file. */
function writeCacheFile(file: string, doc: ListingCacheFile): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmpFile = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(doc));
    fs.renameSync(tmpFile, file);
}

function fileStamp(file: string): string | undefined {
    try {
        const st = fs.statSync(file);
        return `${st.mtimeMs}:${st.size}`;
    } catch { return undefined; }
}

function listingOf(doc: ListingCacheFile): ProjectListing {
    return doc.source === 'buildkit'
        ? { ok: true, source: 'buildkit', binary: doc.binary as string, root: doc.root, projects: doc.projects }
        : { ok: true, source: 'javascript', root: doc.root, projects: doc.projects, fallback: doc.fallback as ListingFallback };
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The listing's options. */
export interface ListingOptions {
    /** List now (and write the shared file), whatever the cache holds. */
    fresh?: boolean;
    config?: DartBinariesConfig;
    runner?: BuildkitRunner;
    now?: () => number;
    env?: NodeJS.ProcessEnv;
    jsLister?: JsLister;
    /** The extension whose bundled buildkit is the last place (default the installed one; null: not looked at). */
    extensionRoot?: string | null;
    /** How long to wait for another window's lock before listing anyway. Default the listing timeout. */
    lockWaitMs?: number;
}

/**
 * One window's view of the shared listing cache: the files in [dir] (none configured: this window's memory only),
 * the last file it read per root, and the listings in progress (concurrent callers share one).
 */
export class ProjectListingCache {
    private readonly memory = new Map<string, { stamp?: string; doc?: ListingCacheFile; at?: number; listing?: ProjectListing }>();
    private readonly inflight = new Map<string, Promise<ProjectListing>>();

    constructor(private readonly dir: () => string | undefined) {}

    /** The listing of [root]: the cached one while fresh, else listed (one window at a time) and written. */
    list(root: string, options: ListingOptions = {}): Promise<ProjectListing> {
        const key = projectPathKey(path.resolve(root));
        const now = (options.now ?? Date.now)();
        if (!options.fresh) {
            const running = this.inflight.get(key);
            if (running) { return running; }
            const hit = this.cached(root, key, now);
            if (hit) { return Promise.resolve(hit); }
        }
        const listing = this.listAndStore(root, key, now, options);
        this.inflight.set(key, listing);
        const done = (): void => { if (this.inflight.get(key) === listing) { this.inflight.delete(key); } };
        listing.then(done, done);
        return listing;
    }

    /**
     * Mark [root]'s listing stale for every window: its file's `generation` is raised and the next read in any window
     * lists again. Answers whether a file was marked.
     */
    invalidate(root: string, reason = 'invalidated'): boolean {
        const key = projectPathKey(path.resolve(root));
        this.memory.delete(key);
        const dir = this.dir();
        if (!dir) { return false; }
        const file = listingCacheFile(dir, root);
        const doc = readCacheFile(file, root);
        if (!doc) {
            try { fs.unlinkSync(file); } catch { /* none, or gone */ }
            return false;
        }
        writeCacheFile(file, { ...doc, stale: true, invalidatedBy: reason, generation: doc.generation + 1 });
        return true;
    }

    /**
     * Invalidate every cached listing whose root holds one of [paths] (a project file created, deleted or renamed
     * there); answers the roots marked.
     */
    invalidateContaining(paths: readonly string[], reason = 'project files changed'): string[] {
        const keys = paths.map((p) => projectPathKey(path.resolve(p)));
        return this.invalidateWhere((root) => {
            const r = projectPathKey(path.resolve(root));
            return keys.some((k) => k === r || k.startsWith(`${r}/`));
        }, reason);
    }

    /** Invalidate every cached listing (the refresh command); answers the roots marked. */
    invalidateAll(reason = 'refresh'): string[] {
        return this.invalidateWhere(() => true, reason);
    }

    private invalidateWhere(holds: (root: string) => boolean, reason: string): string[] {
        const roots = new Set<string>();
        for (const [key, entry] of this.memory) {
            const root = entry.doc?.root ?? (entry.listing?.ok ? entry.listing.root : undefined);
            if (holds(root ?? key)) { roots.add(root ?? key); }
        }
        const dir = this.dir();
        if (dir) {
            let names: string[] = [];
            try { names = fs.readdirSync(dir); } catch { /* no listing written yet */ }
            for (const name of names) {
                if (!/^listing-[0-9a-f]+\.json$/.test(name)) { continue; }
                try {
                    const root = (JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) as { root?: unknown }).root;
                    if (typeof root === 'string' && holds(root)) { roots.add(root); }
                } catch { /* corrupt: listed again when read */ }
            }
        }
        for (const root of roots) { this.invalidate(root, reason); }
        return [...roots];
    }

    /** Forget what this window read (the files stay). */
    clear(): void {
        this.memory.clear();
        this.inflight.clear();
    }

    /** The fresh listing of [root] this window or the shared file holds, without listing (undefined: none yet). */
    peek(root: string, now: number = Date.now()): ProjectListing | undefined {
        const key = projectPathKey(path.resolve(root));
        return this.cached(root, key, now) ?? this.memory.get(key)?.listing;
    }

    /** The fresh listing this window or the shared file holds, if any. */
    private cached(root: string, key: string, now: number): ProjectListing | undefined {
        const dir = this.dir();
        if (!dir) {
            const entry = this.memory.get(key);
            if (entry?.listing?.ok && entry.at !== undefined && now - entry.at < lifetimeOf(entry.listing.source)) { return entry.listing; }
            return undefined;
        }
        const file = listingCacheFile(dir, root);
        const stamp = fileStamp(file);
        if (stamp === undefined) { this.memory.delete(key); return undefined; }
        let entry = this.memory.get(key);
        if (!entry || entry.stamp !== stamp) {
            entry = { stamp, doc: readCacheFile(file, root) };
            this.memory.set(key, entry);
        }
        const doc = entry.doc;
        if (!doc || doc.stale || now - doc.listedAt >= lifetimeOf(doc.source) || now < doc.listedAt - CACHE_MS) { return undefined; }
        return listingOf(doc);
    }

    private async listAndStore(root: string, key: string, now: number, options: ListingOptions): Promise<ProjectListing> {
        const dir = this.dir();
        if (!dir) {
            const listing = withoutWorktrees(await runListing(root, options));
            if (listing.ok) { this.memory.set(key, { at: now, listing }); } else { this.memory.delete(key); }
            return listing;
        }
        const file = listingCacheFile(dir, root);
        const lock = `${file}.lock`;
        const startStamp = fileStamp(file);
        const waitMs = options.lockWaitMs ?? TIMEOUT_MS;
        const started = Date.now();
        let held = false;
        for (;;) {
            try {
                fs.mkdirSync(path.dirname(lock), { recursive: true });
                fs.mkdirSync(lock);
                held = true;
                break;
            } catch (e) {
                if ((e as NodeJS.ErrnoException).code !== 'EEXIST') { break; }
            }
            // Another window lists: its result, once written, is this window's too.
            let lockAge = 0;
            try { lockAge = Date.now() - fs.statSync(lock).mtimeMs; } catch { continue; }
            if (lockAge > LISTING_LOCK_STALE_MS) {
                try { fs.rmdirSync(lock); } catch { /* taken over by another window */ }
                continue;
            }
            if (fileStamp(file) !== startStamp) {
                const hit = this.cached(root, key, (options.now ?? Date.now)());
                if (hit) { return hit; }
            }
            if (Date.now() - started >= waitMs) { break; }
            await sleep(LOCK_POLL_MS);
        }
        try {
            // Listed by another window while this one took the lock.
            if (!options.fresh && fileStamp(file) !== startStamp) {
                const hit = this.cached(root, key, now);
                if (hit) { return hit; }
            }
            const listing = withoutWorktrees(await runListing(root, options));
            // A failed listing is not kept: the next call tries again.
            if (!listing.ok) { return listing; }
            const previous = readCacheFile(file, root);
            const doc: ListingCacheFile = {
                formatVersion: LISTING_CACHE_FORMAT_VERSION,
                root,
                source: listing.source,
                ...(listing.source === 'buildkit' ? { binary: listing.binary } : { fallback: listing.fallback }),
                listedAt: (options.now ?? Date.now)(),
                generation: (previous?.generation ?? 0) + 1,
                projects: listing.projects,
            };
            try {
                writeCacheFile(file, doc);
                this.memory.set(key, { stamp: fileStamp(file), doc });
            } catch {
                // The listing stands without the shared file (a full disk, a read-only storage).
                this.memory.delete(key);
            }
            return listing;
        } finally {
            if (held) { try { fs.rmdirSync(lock); } catch { /* already gone */ } }
        }
    }
}

let storeDir: string | undefined;

/**
 * Where the shared listing files are (`<globalStorage>/projects`, set at activation); undefined: each window keeps
 * its listings in memory only.
 */
export function configureProjectListingStore(dir: string | undefined): void {
    storeDir = dir;
    defaultCache.clear();
}

/** This window's cache. */
const defaultCache = new ProjectListingCache(() => storeDir);

/** Forget every listing this window read (tests; the shared files stay). */
export function clearProjectListingCache(): void {
    defaultCache.clear();
}

/** Mark [root]'s listing stale for every window of the machine. */
export function invalidateProjectListing(root: string, reason?: string): boolean {
    return defaultCache.invalidate(root, reason);
}

/** Mark stale every listing of the machine (the refresh command); answers the roots. */
export function invalidateAllProjectListings(reason?: string): string[] {
    return defaultCache.invalidateAll(reason);
}

/** Mark stale every listing whose root holds one of [paths]; answers the roots. */
export function invalidateProjectListingsContaining(paths: readonly string[], reason?: string): string[] {
    return defaultCache.invalidateContaining(paths, reason);
}

// ── Worktrees (`<main clone>@<branch>`) are never listed ─────────────────────
// tom_build_base and the JavaScript port skip folders with `@`; a buildkit built
// before that rule lists a worktree's projects a second time. They are dropped
// here, and the binary named once per window.

let worktreeNotifier: ((dropped: string[], binary: string | undefined) => void) | undefined;
const worktreeNotices = new Set<string>();

/** Register what is told when a listing held worktree folders; undefined unregisters. */
export function setWorktreeListingNotifier(fn: ((dropped: string[], binary: string | undefined) => void) | undefined): void {
    worktreeNotifier = fn;
    worktreeNotices.clear();
}

/** The listing without the projects in a worktree folder (a path segment with `@`). */
export function withoutWorktrees(listing: ProjectListing): ProjectListing {
    if (!listing.ok) { return listing; }
    const dropped = listing.projects.filter((p) => p.path.split('/').some(isWorktreeFolderName));
    if (dropped.length === 0) { return listing; }
    const binary = listing.source === 'buildkit' ? listing.binary : undefined;
    const noticeKey = binary ?? 'javascript';
    if (!worktreeNotices.has(noticeKey)) {
        worktreeNotices.add(noticeKey);
        try { worktreeNotifier?.(dropped.map((p) => p.path), binary); } catch { /* a notifier must not break the listing */ }
    }
    return { ...listing, projects: listing.projects.filter((p) => !dropped.includes(p)) };
}

/**
 * The projects of the workspace at [workspaceRoot], from
 * `buildkit :projects --all --json` run there; shared by the machine's windows
 * for {@link CACHE_MS} ({@link FALLBACK_CACHE_MS} for the JavaScript port's).
 */
export function listWorkspaceProjects(workspaceRoot: string, options: ListingOptions = {}): Promise<ProjectListing> {
    return defaultCache.list(workspaceRoot, options);
}

async function runListing(workspaceRoot: string, options: ListingOptions): Promise<ProjectListing> {
    const config = options.config ?? currentDartBinariesConfig();
    const { binary, searched } = options.extensionRoot === undefined
        ? resolveBuildkitBinary(workspaceRoot, config, options.env)
        : resolveBuildkitBinary(workspaceRoot, config, options.env, undefined, options.extensionRoot);
    if (!binary) {
        return fallBack(workspaceRoot, options.jsLister, {
            kind: 'notFound',
            reason: 'buildkit was not found, so the project list does not come from `buildkit :projects --all --json`.',
            searched,
            hint: fallbackHint('notFound', searched),
        });
    }
    let buildkitError: string;
    try {
        const run = await (options.runner ?? defaultRunner)(binary, ['-R', workspaceRoot, ':projects', '--all', '--json'], workspaceRoot);
        if (run.exitCode === 0) {
            const parsed = parseProjectsJson(run.stdout);
            return { ok: true, source: 'buildkit', binary, root: parsed.root || workspaceRoot, projects: parsed.projects };
        }
        buildkitError = `exit ${run.exitCode}: ${(run.stderr || run.stdout).trim().slice(0, 2000)}`;
    } catch (e) {
        buildkitError = (e as Error).message;
    }
    return fallBack(workspaceRoot, options.jsLister, {
        kind: 'failed',
        reason: `buildkit (${binary}) could not list the projects: ${buildkitError.split('\n')[0].slice(0, 300)}`,
        searched,
        binary,
        buildkitError,
        hint: fallbackHint('failed', searched, binary),
    });
}

/** Lists the projects without buildkit; a seam for tests. */
export type JsLister = (root: string) => { projects: WorkspaceProject[] };

/** The JavaScript listing, with the diagnostic told to the notifier. */
function fallBack(workspaceRoot: string, jsLister: JsLister | undefined, fallback: ListingFallback): ProjectListing {
    try {
        const { projects } = (jsLister ?? listProjectsJs)(workspaceRoot);
        notifyFallback(fallback);
        return { ok: true, source: 'javascript', root: workspaceRoot, projects, fallback };
    } catch (e) {
        notifyFallback(fallback);
        return { ok: false, error: `${fallback.reason} The JavaScript listing failed too: ${(e as Error).message}`, ...(fallback.binary ? { binary: fallback.binary } : {}), searched: fallback.searched };
    }
}

// ── The listing for the extension's own callers (vscimpb84) ───────────────────
// The one project discovery of the extension: the todo panel's project scopes,
// the prompt scopes, the active-project picker, the @WS guideline and document
// projects, the scripting bridge and the Telegram / command-line project lookups
// all read this listing (buildkit's, the JavaScript port where no buildkit is
// found). Everything they need is derived from a listed project here: its
// path, language, natures and type.

/**
 * The listed projects of [workspaceRoot] (cached as listWorkspaceProjects is),
 * sorted by name; no listing (neither buildkit's nor the JavaScript port's)
 * gives none.
 */
export async function listedProjects(workspaceRoot: string, options: ListingOptions = {}): Promise<WorkspaceProject[]> {
    const listing = await listWorkspaceProjects(workspaceRoot, options);
    if (!listing.ok) { return []; }
    return [...listing.projects].sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path));
}

/**
 * The listed projects of [workspaceRoot] the cache holds now, for a reader that cannot wait (the package-type
 * guidelines of a send, 07_cex5). Without a cached listing it starts one in the background and answers undefined.
 */
export function peekWorkspaceProjects(workspaceRoot: string): WorkspaceProject[] | undefined {
    const listing = defaultCache.peek(workspaceRoot);
    if (listing?.ok) { return listing.projects; }
    if (!listing) { void listWorkspaceProjects(workspaceRoot).catch(() => undefined); }
    return undefined;
}

function isFileOnDisk(file: string): boolean {
    try { return fs.statSync(file).isFile(); } catch { return false; }
}

/** The todo panel's coarse project kind: Dart (Flutter included), Node (TypeScript / JavaScript), other. */
export function coarseProjectType(p: WorkspaceProject): 'dart' | 'node' | 'other' {
    if (p.language === 'dart') { return 'dart'; }
    if (p.language === 'typescript' || p.language === 'javascript') { return 'node'; }
    return 'other';
}

/** The scripting API's `ProjectType` (tom_vscode_scripting_api): dart, flutter, node, python, other. */
export function scriptingProjectType(p: WorkspaceProject): 'dart' | 'flutter' | 'node' | 'python' | 'other' {
    if (p.natures.includes('flutter') || p.type.startsWith('flutter')) { return 'flutter'; }
    const coarse = coarseProjectType(p);
    if (coarse !== 'other') { return coarse; }
    return p.language === 'python' ? 'python' : 'other';
}

/**
 * Whether the project's folder is a workspace of its own (it holds a
 * `buildkit_master.yaml`) below the listed root: the scripting API's
 * `isSubWorkspace`.
 */
export function isSubWorkspace(p: WorkspaceProject, workspaceRoot: string, exists: (file: string) => boolean = isFileOnDisk): boolean {
    if (projectPathKey(p.absolutePath) === projectPathKey(workspaceRoot)) { return false; }
    return exists(`${p.absolutePath.replace(/[\\/]+$/, '')}/buildkit_master.yaml`);
}

/**
 * A listed project as the scripting bridge answers it (tom_vscode_scripting_api
 * `ProjectInfo.fromJson`): id, name, path, relativePath, type, description,
 * version, tags (the natures), isSubWorkspace; plus language and natures as the
 * listing has them.
 */
export function scriptingProjectInfo(p: WorkspaceProject, workspaceRoot: string, exists?: (file: string) => boolean): Record<string, unknown> {
    return {
        id: p.id,
        name: p.name,
        path: p.absolutePath,
        relativePath: p.path,
        type: scriptingProjectType(p),
        ...(p.description ? { description: p.description } : {}),
        ...(p.version ? { version: p.version } : {}),
        tags: [...p.natures],
        language: p.language,
        natures: [...p.natures],
        isSubWorkspace: isSubWorkspace(p, workspaceRoot, exists),
    };
}

// ── Nested buildkit workspaces (vscimpb192) ──────────────────────────────────
// buildkit does not descend into a folder that holds a `buildkit_master.yaml`
// of its own: a listing in a Tom root stops at a workspace folder below it (the
// agent container). The tree's projects are the root's listing plus a listing
// in each such nested workspace.

/** The file that makes a folder a buildkit workspace. */
export const BUILDKIT_MASTER_FILE = 'buildkit_master.yaml';

/** The marker of a folder buildkit skips with everything below it. */
export const BUILDKIT_SKIP_FILE = 'tom_skip.yaml';

/** How deep below a root nested workspaces are looked for. */
export const NESTED_WORKSPACE_DEPTH = 8;

/** Folders never looked into for nested workspaces (besides `.`-folders; symbolic links are not followed). */
const NESTED_SCAN_SKIPPED = new Set(['ztmp', 'node_modules', 'build', 'out', 'dist', 'target', 'coverage', '_ai']);

/**
 * The buildkit workspaces below [root] (absolute, sorted): every folder holding a
 * `buildkit_master.yaml`, the root itself not counted, down to [maxDepth]
 * levels. A nested workspace is looked into too: buildkit does not descend into
 * one inside it either.
 */
export function findNestedWorkspaceRoots(root: string, maxDepth = NESTED_WORKSPACE_DEPTH): string[] {
    const found: string[] = [];
    const visit = (dir: string, depth: number): void => {
        if (depth > maxDepth) { return; }
        let entries: fs.Dirent[];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
            if (!e.isDirectory() || e.name.startsWith('.') || NESTED_SCAN_SKIPPED.has(e.name)) { continue; }
            const child = path.join(dir, e.name);
            // A folder buildkit skips (tom_skip.yaml) is skipped here too, with everything below it.
            if (isFileOnDisk(path.join(child, BUILDKIT_SKIP_FILE))) { continue; }
            if (isFileOnDisk(path.join(child, BUILDKIT_MASTER_FILE))) { found.push(child); }
            visit(child, depth + 1);
        }
    };
    visit(path.resolve(root), 1);
    return found.sort();
}

/** One nested workspace's listing, as the tree listing reports it. */
export type NestedListingStatus =
    | { root: string; ok: true; source: 'buildkit'; binary: string; count: number }
    | { root: string; ok: true; source: 'javascript'; fallback: ListingFallback; count: number }
    | { root: string; ok: false; error: string };

/** The root's listing with the nested workspaces' projects merged in, and how each nested one was listed. */
export type TreeProjectListing = ProjectListing & { nested: NestedListingStatus[] };

/**
 * The projects of [root] and of every nested buildkit workspace below it
 * ([options.nestedRoots], default {@link findNestedWorkspaceRoots}; [options.includeNested]
 * leaves some out), each listed with {@link listWorkspaceProjects} (cached per
 * root). A nested project's `path` is made relative to [root]; a project listed
 * twice (by its absolute path) counts once, the first listing's. A nested
 * listing that fails is reported in `nested` and the others are kept; when the
 * root's own listing fails, so does the tree's.
 */
export async function listWorkspaceTreeProjects(
    root: string,
    options: ListingOptions & { nestedRoots?: string[]; includeNested?: (absRoot: string) => boolean } = {},
): Promise<TreeProjectListing> {
    const { nestedRoots, includeNested, ...listingOptions } = options;
    const nested = (nestedRoots ?? findNestedWorkspaceRoots(root)).filter((r) => !includeNested || includeNested(r));
    const [main, ...others] = await Promise.all([root, ...nested].map((r) => listWorkspaceProjects(r, listingOptions)));
    const statuses: NestedListingStatus[] = others.map((l, i): NestedListingStatus => {
        if (!l.ok) { return { root: nested[i], ok: false, error: l.error }; }
        return l.source === 'buildkit'
            ? { root: nested[i], ok: true, source: 'buildkit', binary: l.binary, count: l.projects.length }
            : { root: nested[i], ok: true, source: 'javascript', fallback: l.fallback, count: l.projects.length };
    });
    if (!main.ok) { return { ...main, nested: statuses }; }
    const seen = new Set<string>();
    const projects: WorkspaceProject[] = [];
    const add = (p: WorkspaceProject): void => {
        const key = projectPathKey(p.absolutePath);
        if (seen.has(key)) { return; }
        seen.add(key);
        projects.push(p);
    };
    main.projects.forEach(add);
    for (const l of others) {
        if (!l.ok) { continue; }
        for (const p of l.projects) {
            add({ ...p, path: path.relative(root, p.absolutePath).split(path.sep).join('/') || '.' });
        }
    }
    return { ...main, projects, nested: statuses };
}

/** The nested listings as a tool answers them: each root relative to [root] (`/`), with its count, or why it failed. */
export function nestedListingSummary(root: string, nested: readonly NestedListingStatus[]): Array<Record<string, unknown>> {
    return nested.map((n) => {
        const rel = path.relative(root, n.root).split(path.sep).join('/') || '.';
        if (!n.ok) { return { root: rel, error: n.error }; }
        return n.source === 'buildkit'
            ? { root: rel, count: n.count, discoveredFrom: PROJECTS_SOURCE, binary: n.binary }
            : { root: rel, count: n.count, discoveredFrom: PROJECTS_SOURCE_JS, fallback: n.fallback };
    });
}
