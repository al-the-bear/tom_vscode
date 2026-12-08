/* eslint-disable @typescript-eslint/naming-convention -- the "*" platform key is an external name */
/**
 * The project listing shared by the machine's windows (services/workspaceProjects.ts ProjectListingCache, 01a_cex7).
 * A "window" is a ProjectListingCache of its own on the same store folder.
 *
 *   PLC-1 two windows share one file: the second reads the listing without running buildkit
 *   PLC-2 a buildkit listing is fresh for 5 minutes, a JavaScript fallback listing for 30 s
 *   PLC-3 an invalidation in one window is seen by the other (generation raised); `fresh` lists and writes
 *   PLC-4 the lock: a stale lock is taken over; a window finding the lock waits and reads the other's listing; a lock
 *         held past the wait lists anyway
 *   PLC-5 a corrupt file, a file of another format version and a file of another root are ignored and listed again
 *   PLC-6 a failed listing is never written; invalidateContaining marks the roots holding a path, invalidateAll all
 *   PLC-7 worktree folders (`<clone>@<branch>`): a buildkit that lists them has them dropped, the notice told once;
 *         the JavaScript port does not enter them
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
    CACHE_MS,
    FALLBACK_CACHE_MS,
    LISTING_CACHE_FORMAT_VERSION,
    LISTING_LOCK_STALE_MS,
    ProjectListingCache,
    listingCacheFile,
    resetProjectListingNotices,
    setWorktreeListingNotifier,
    type BuildkitRunner,
    type ListingOptions,
    type WorkspaceProject,
} from '../workspaceProjects.js';
import { listProjectsJs } from '../projectListingJs.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'listing-cache-'));
const binary = path.join(tmp, 'bin', 'buildkit');
fs.mkdirSync(path.dirname(binary), { recursive: true });
fs.writeFileSync(binary, '');
const config = { executables: { buildkit: { '*': binary } } };

const project = (p: string): WorkspaceProject => ({
    id: path.basename(p), name: path.basename(p), path: p, absolutePath: `/ws/${p}`, language: 'dart', type: 'dart_package', natures: ['dart_package'],
});
const doc = (paths: string[]) => JSON.stringify({ formatVersion: 1, tool: 'buildkit', root: '/ws', projects: paths.map(project) });

let n = 0;
/** A fresh store folder and listing root per test. */
function fixture(): { store: string; root: string } {
    n++;
    return { store: path.join(tmp, `store${n}`), root: path.join(tmp, `root${n}`) };
}

/** A runner counting its runs, answering [paths], after [delayMs]. */
function counting(paths: string[] = ['a', 'b'], delayMs = 0): { runner: BuildkitRunner; runs: () => number; fail: (v: boolean) => void } {
    let runs = 0;
    let failing = false;
    return {
        runner: async () => {
            runs++;
            if (delayMs) { await new Promise((r) => setTimeout(r, delayMs)); }
            return failing ? { exitCode: 1, stdout: '', stderr: 'no' } : { exitCode: 0, stdout: doc(paths), stderr: '' };
        },
        runs: () => runs,
        fail: (v) => { failing = v; },
    };
}

const options = (runner: BuildkitRunner, extra: ListingOptions = {}): ListingOptions => ({ config, runner, extensionRoot: null, ...extra });

describe('the shared project-listing cache', () => {
    test('PLC-1: a second window reads the listing without running buildkit', async () => {
        const { store, root } = fixture();
        const a = new ProjectListingCache(() => store);
        const b = new ProjectListingCache(() => store);
        const c = counting();
        const first = await a.list(root, options(c.runner));
        assert.equal(first.ok && first.source, 'buildkit');
        assert.equal(c.runs(), 1);
        assert.ok(fs.existsSync(listingCacheFile(store, root)), 'the shared file is written');
        const second = await b.list(root, options(c.runner));
        assert.equal(c.runs(), 1, 'the second window did not run buildkit');
        assert.deepEqual(second.ok && second.projects.map((p) => p.path), ['a', 'b']);
        // A third window started later, and the first again: still no run.
        await new ProjectListingCache(() => store).list(root, options(c.runner));
        await a.list(root, options(c.runner));
        assert.equal(c.runs(), 1);
        // Another root has its own file.
        await b.list(`${root}-other`, options(c.runner));
        assert.equal(c.runs(), 2);
        assert.notEqual(listingCacheFile(store, root), listingCacheFile(store, `${root}-other`));
    });

    test('PLC-2: fresh for 5 minutes; a fallback listing for 30 s', async () => {
        assert.equal(CACHE_MS, 5 * 60_000);
        assert.equal(FALLBACK_CACHE_MS, 30_000);
        const { store, root } = fixture();
        const c = counting();
        let clock = 1_000_000;
        const now = () => clock;
        const a = new ProjectListingCache(() => store);
        const b = new ProjectListingCache(() => store);
        await a.list(root, options(c.runner, { now }));
        clock += CACHE_MS - 1;
        await b.list(root, options(c.runner, { now }));
        assert.equal(c.runs(), 1, 'still fresh just before 5 minutes');
        clock += 1;
        await b.list(root, options(c.runner, { now }));
        assert.equal(c.runs(), 2, 'stale at 5 minutes');

        // No buildkit: the JavaScript port's listing, kept 30 s.
        const js = fixture();
        let jsRuns = 0;
        const jsLister = () => { jsRuns++; return { projects: [project('x')] }; };
        const noBuildkit: ListingOptions = { config: {}, env: { PATH: '' }, extensionRoot: null, jsLister, now };
        const first = await a.list(js.root, noBuildkit);
        assert.equal(first.ok && first.source, 'javascript');
        clock += FALLBACK_CACHE_MS - 1;
        await b.list(js.root, noBuildkit);
        assert.equal(jsRuns, 1, 'fresh just before 30 s');
        clock += 1;
        await b.list(js.root, noBuildkit);
        assert.equal(jsRuns, 2, 'stale at 30 s');
    });

    test('PLC-3: an invalidation in one window is seen by the other; fresh lists and writes', async () => {
        const { store, root } = fixture();
        const c = counting();
        const a = new ProjectListingCache(() => store);
        const b = new ProjectListingCache(() => store);
        await a.list(root, options(c.runner));
        await b.list(root, options(c.runner));
        const file = listingCacheFile(store, root);
        const generation = JSON.parse(fs.readFileSync(file, 'utf8')).generation;
        assert.equal(a.invalidate(root, 'test'), true);
        const marked = JSON.parse(fs.readFileSync(file, 'utf8'));
        assert.equal(marked.stale, true);
        assert.equal(marked.invalidatedBy, 'test');
        assert.equal(marked.generation, generation + 1);
        await b.list(root, options(c.runner));
        assert.equal(c.runs(), 2, 'window b lists again after window a invalidated');
        await a.list(root, options(c.runner));
        assert.equal(c.runs(), 2, 'window a reads what b listed');
        assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).generation, generation + 2);
        await b.list(root, options(c.runner, { fresh: true }));
        assert.equal(c.runs(), 3, 'fresh lists now');
        await a.list(root, options(c.runner));
        assert.equal(c.runs(), 3, 'and the other window reads it');
        // Concurrent callers in one window share one listing.
        a.invalidate(root);
        await Promise.all([a.list(root, options(c.runner)), a.list(root, options(c.runner)), a.list(root, options(c.runner))]);
        assert.equal(c.runs(), 4);
    });

    test('PLC-4: the lock', async () => {
        // A stale lock (its window died) is taken over.
        {
            const { store, root } = fixture();
            const c = counting();
            const lock = `${listingCacheFile(store, root)}.lock`;
            fs.mkdirSync(lock, { recursive: true });
            const old = (Date.now() - LISTING_LOCK_STALE_MS - 1000) / 1000;
            fs.utimesSync(lock, old, old);
            const listing = await new ProjectListingCache(() => store).list(root, options(c.runner, { lockWaitMs: 5_000 }));
            assert.ok(listing.ok);
            assert.equal(c.runs(), 1);
            assert.equal(fs.existsSync(lock), false, 'the lock is released');
        }
        // Two windows at once: one lists, the other waits for its file and reads it.
        {
            const { store, root } = fixture();
            const c = counting(['a'], 300);
            const a = new ProjectListingCache(() => store);
            const b = new ProjectListingCache(() => store);
            const first = a.list(root, options(c.runner));
            await new Promise((r) => setTimeout(r, 50));
            const second = await b.list(root, options(c.runner));
            await first;
            assert.equal(c.runs(), 1, 'one listing for two windows');
            assert.deepEqual(second.ok && second.projects.map((p) => p.path), ['a']);
        }
        // A lock held past the wait: the window lists itself.
        {
            const { store, root } = fixture();
            const c = counting();
            const lock = `${listingCacheFile(store, root)}.lock`;
            fs.mkdirSync(lock, { recursive: true });
            const listing = await new ProjectListingCache(() => store).list(root, options(c.runner, { lockWaitMs: 250 }));
            assert.ok(listing.ok);
            assert.equal(c.runs(), 1);
            assert.ok(fs.existsSync(lock), 'another window\'s lock is left alone');
        }
    });

    test('PLC-5: corrupt, foreign-format and other-root files are listed again', async () => {
        const { store, root } = fixture();
        const c = counting();
        const file = listingCacheFile(store, root);
        fs.mkdirSync(store, { recursive: true });
        const valid = { formatVersion: LISTING_CACHE_FORMAT_VERSION, root, source: 'buildkit', binary, listedAt: Date.now(), generation: 1, projects: [project('z')] };
        const cases: Array<[string, string]> = [
            ['corrupt', '{"formatVersion": 1, "root": '],
            ['another format', JSON.stringify({ ...valid, formatVersion: LISTING_CACHE_FORMAT_VERSION + 1 })],
            ['another root', JSON.stringify({ ...valid, root: '/elsewhere' })],
            ['no projects', JSON.stringify({ ...valid, projects: 'none' })],
        ];
        let runs = 0;
        for (const [what, text] of cases) {
            fs.writeFileSync(file, text);
            const listing = await new ProjectListingCache(() => store).list(root, options(c.runner));
            runs++;
            assert.equal(c.runs(), runs, `${what}: listed again`);
            assert.deepEqual(listing.ok && listing.projects.map((p) => p.path), ['a', 'b'], what);
        }
        fs.writeFileSync(file, JSON.stringify(valid));
        const listing = await new ProjectListingCache(() => store).list(root, options(c.runner));
        assert.equal(c.runs(), runs, 'a valid file is read');
        assert.deepEqual(listing.ok && listing.projects.map((p) => p.path), ['z']);
    });

    test('PLC-6: a failure is not written; invalidating by path and all', async () => {
        const { store, root } = fixture();
        const c = counting();
        c.fail(true);
        // Buildkit failing falls back to the JavaScript port; a failing port too: no listing.
        const failing = await new ProjectListingCache(() => store).list(root, options(c.runner, { jsLister: () => { throw new Error('nope'); } }));
        assert.equal(failing.ok, false);
        assert.equal(fs.existsSync(listingCacheFile(store, root)), false, 'nothing written');
        c.fail(false);

        const nested = path.join(root, 'inner');
        const a = new ProjectListingCache(() => store);
        await a.list(root, options(c.runner));
        await a.list(nested, options(c.runner));
        await a.list(`${root}-sibling`, options(c.runner));
        const marked = a.invalidateContaining([path.join(nested, 'pkg')]);
        assert.deepEqual(marked.sort(), [nested, root].sort(), 'the roots holding the path, not the sibling');
        const before = c.runs();
        await a.list(`${root}-sibling`, options(c.runner));
        assert.equal(c.runs(), before);
        assert.equal(a.invalidateAll().length, 3);
        await new ProjectListingCache(() => store).list(`${root}-sibling`, options(c.runner));
        assert.equal(c.runs(), before + 1);
    });

    test('PLC-7: worktree folders are never listed', async () => {
        const { store, root } = fixture();
        const told: Array<{ dropped: string[]; binary?: string }> = [];
        setWorktreeListingNotifier((dropped, b) => told.push({ dropped, binary: b }));
        try {
            const c = counting(['repo/pkg', 'repo@feature-x/pkg', 'other']);
            const listing = await new ProjectListingCache(() => store).list(root, options(c.runner));
            assert.deepEqual(listing.ok && listing.projects.map((p) => p.path), ['repo/pkg', 'other']);
            const cached = JSON.parse(fs.readFileSync(listingCacheFile(store, root), 'utf8'));
            assert.deepEqual(cached.projects.map((p: WorkspaceProject) => p.path), ['repo/pkg', 'other'], 'the file holds no worktree project');
            await new ProjectListingCache(() => store).list(`${root}-2`, options(c.runner));
            assert.equal(told.length, 1, 'told once per binary');
            assert.deepEqual(told[0], { dropped: ['repo@feature-x/pkg'], binary });
        } finally {
            setWorktreeListingNotifier(undefined);
            resetProjectListingNotices();
        }

        // The JavaScript port: a clone and its worktree beside it.
        const ws = path.join(tmp, 'js-worktree');
        for (const dir of ['repo/pkg', 'repo@feature-x/pkg']) {
            fs.mkdirSync(path.join(ws, dir), { recursive: true });
            fs.writeFileSync(path.join(ws, dir, 'pubspec.yaml'), 'name: pkg\n');
        }
        assert.deepEqual(listProjectsJs(ws).projects.map((p) => p.path), ['repo/pkg']);
    });
});
