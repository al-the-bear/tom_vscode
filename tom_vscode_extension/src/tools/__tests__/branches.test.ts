/**
 * Release branches, worktrees and the branch tools (collab_execution 06_cex2; services/branches.ts,
 * services/branchStore.ts, tools/branch-tools.ts) in a sandbox of real git repositories with local bare remotes:
 * a Tom root (itself a repository), `app` (packages), `cont` (a parent repository) with the nested `cont/inner`, an
 * upstream repository and one not cloned.
 *
 *   BRAN-1  a release branch cut from the base release's tag: the worktree `app@release-1.1.0` at the tag, pushed,
 *           recorded, logged, the listing invalidated, kept out of the root's status and of VS Code's analysis,
 *           search and watching (the tracked settings.json, read with its comments)
 *   BRAN-2  an initial development without a base: cut from origin/<followed>
 *   BRAN-3  reused for the same release; another release's branch of the same name refused; a worktree deleted by
 *           hand shown worktree-missing and made again
 *   BRAN-4  the refusals: an upstream repository, one not cloned, an unknown one, a missing base tag, a worktree
 *           folder that is no worktree of the branch; each in the BRANCH LOG
 *   BRAN-5  a parent repository's worktree: its nested repository a symlink to the main clone, the worktree clean
 *   BRAN-6  a worktree's projects are not listed
 *   BRAN-7  the merge: the line branch moved, merged in (step tests), then pushed as a fast-forward; the main clone
 *           fast-forwarded; registry and log; the merge event (the what-changed trigger) with the commits brought in; a merge without review logs *review off*
 *   BRAN-8  a conflict answered with its files; resolved and committed, the merge goes on
 *   BRAN-9  the merge refused: the review not passed (the registered check), uncommitted changes
 *   BRAN-10 the main clone dirty: left behind, its clean-up prompt queued
 *   BRAN-11 publishing: the packages in dependency order, then the merge
 *   BRAN-12 the merge into a line branch other than the followed one: the main clone is not moved
 *   BRAN-13 the removal: kept while unmerged or dirty; a merged branch removed with its worktree, symlinks, local and
 *           remote branch, exclude entry and VS Code exclusion
 *   BRAN-14 the tools: create over a release's repositories (one refused), list, merge, remove
 *   BRAN-15 the line convention (06_cex2b): the main line is the newest line in work or released and lives in the
 *           followed branch; another line's branch is `line/<line>`, cut from its last release tag (the PRM's tag, else
 *           the version); a planned or withdrawn release does not make a line the main one
 *   BRAN-16 the tools on a line that is not the main line: `line/1.x` made on the remote from the line's last release
 *           tag (nothing local moved), the release branch recorded into it, merged into it (the main clone left), the
 *           next release reuses it; `into` given wins; a line with no release tag refused (`lineBaseMissing`)
 */

/* eslint-disable @typescript-eslint/naming-convention -- git's environment variables and file names as object keys */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { installVscodeStub } from './_vscode-stub.js';
const stubbed = installVscodeStub({ workspaceFolders: [] });
after(() => { stubbed.restore(); });

import {
    createBranch, lastReleaseTagOf, lineBranchOf, listBranches, mainLineOf, mergeBranch, onBranchMerged, parseJsonc, removeBranch, setMergeReviewCheck, BranchRefusal,
    type BranchMerged, type BranchPorts, type BranchRepository, type GitResult,
} from '../../services/branches.js';
import { FileBranchStore } from '../../services/branchStore.js';
import { listProjectsJs } from '../../services/projectListingJs.js';
import { createBranchImpl, listBranchesImpl, mergeBranchImpl, removeBranchImpl, type BranchToolDeps } from '../branch-tools.js';
import { withTiming } from './_timing.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tom-branches-')));
after(() => { fs.rmSync(SANDBOX, { recursive: true, force: true }); });
const ROOT = path.join(SANDBOX, 'root');
const REMOTES = path.join(SANDBOX, 'remotes');
const ENV = {
    ...process.env,
    GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 't@e', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 't@e',
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
};

const sh = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, env: ENV, encoding: 'utf8' }).trim();
const write = (file: string, text: string): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const commit = (cwd: string, file: string, text: string, message: string): string => {
    write(path.join(cwd, file), text);
    sh(cwd, 'add', '--', file);
    sh(cwd, 'commit', '-q', '-m', message);
    return sh(cwd, 'rev-parse', 'HEAD');
};

/** A repository at `ROOT/<rel>` with a bare remote, its first commit tagged 1.0.0, one commit after it. */
function repoWithRemote(rel: string, files: Record<string, string> = {}): void {
    const name = rel.replace(/\//g, '_');
    const remote = path.join(REMOTES, `${name}.git`);
    fs.mkdirSync(remote, { recursive: true });
    sh(remote, 'init', '-q', '--bare', '-b', 'main');
    const dir = path.join(ROOT, rel);
    fs.mkdirSync(dir, { recursive: true });
    sh(dir, 'init', '-q', '-b', 'main');
    sh(dir, 'remote', 'add', 'origin', remote);
    for (const [f, t] of Object.entries({ 'README.md': `# ${rel}\n`, ...files })) { write(path.join(dir, f), t); }
    sh(dir, 'add', '-A');
    sh(dir, 'commit', '-q', '-m', 'first');
    sh(dir, 'tag', '1.0.0');
    commit(dir, 'CHANGES.md', 'after 1.0.0\n', 'after the release');
    sh(dir, 'push', '-q', '-u', 'origin', 'main', '--tags');
}

const pubspec = (name: string, deps: string[] = [], extra = ''): string =>
    `name: ${name}\nversion: 1.0.0\n${extra}environment:\n  sdk: ^3.0.0\n${deps.length ? `dependencies:\n${deps.map((d) => `  ${d}: ^1.0.0\n`).join('')}` : ''}`;

// The sandbox.
fs.mkdirSync(ROOT, { recursive: true });
sh(ROOT, 'init', '-q', '-b', 'main');
write(path.join(ROOT, '.gitignore'), 'app/\ncont/\nup/\n');
write(path.join(ROOT, '.vscode', 'settings.json'), '{\n    // the window\'s settings\n    "editor.tabSize": 4,\n}\n');
sh(ROOT, 'add', '-A');
sh(ROOT, 'commit', '-q', '-m', 'root');
repoWithRemote('app', {
    'pkgs/feature/pubspec.yaml': pubspec('feature_pkg', ['base_pkg']),
    'pkgs/base/pubspec.yaml': pubspec('base_pkg'),
    'pkgs/internal/pubspec.yaml': pubspec('internal_pkg', ['base_pkg'], 'publish_to: none\n'),
    'shared.txt': 'one\n',
});
repoWithRemote('cont', { '.gitignore': 'inner/\n' });
repoWithRemote('cont/inner');
fs.mkdirSync(path.join(ROOT, 'up'));

const REPOS: BranchRepository[] = [
    { path: '.', url: 'git://example.org/me/root', kind: 'code', cloned: true, workspaceFolder: '.' },
    { path: 'app', url: `file://${REMOTES}/app.git`, kind: 'code', branch: 'main', cloned: true, workspaceFolder: '.' },
    { path: 'cont', url: `file://${REMOTES}/cont.git`, kind: 'code', branch: 'main', cloned: true, workspaceFolder: '.' },
    { path: 'cont/inner', url: `file://${REMOTES}/cont_inner.git`, kind: 'code', branch: 'main', cloned: true, workspaceFolder: '.' },
    { path: 'up', url: 'git://example.org/other/up', kind: 'upstream', cloned: true, workspaceFolder: '.' },
    { path: 'ghost', url: 'git://example.org/me/ghost', kind: 'code', branch: 'main', cloned: false, workspaceFolder: '.' },
];

const invalidated: string[] = [];
const cleanUps: string[] = [];
const store = new FileBranchStore(path.join(SANDBOX, 'store'));

const ports: BranchPorts = {
    root: () => ROOT,
    repositories: () => REPOS,
    git: (cwd, args) => new Promise<GitResult>((resolve) => {
        execFile('git', args, { cwd, env: ENV }, (error, stdout, stderr) => {
            resolve({ code: error ? (typeof (error as Json).code === 'number' ? (error as Json).code : 1) : 0, stdout: String(stdout), stderr: String(stderr) });
        });
    }),
    store,
    run: () => 'r1',
    who: () => 'agent',
    now: () => new Date('2026-12-10T12:00:00Z'),
    invalidateListing: (root) => { invalidated.push(root); },
    queueCleanUp: async (prompt) => { cleanUps.push(prompt); return `item-${cleanUps.length}`; },
};

const settings = (): Json => parseJsonc(fs.readFileSync(path.join(ROOT, '.vscode', 'settings.json'), 'utf8'));
const exclude = (): string => fs.readFileSync(path.join(ROOT, '.git', 'info', 'exclude'), 'utf8');
const actions = (): string[] => store.entries().map((e) => `${e.action} ${e.repository} ${e.branch ?? ''}`.trim());
const refused = async (p: Promise<unknown>, code: string): Promise<void> => {
    await assert.rejects(p, (e: unknown) => e instanceof BranchRefusal && e.code === code);
};
const remoteHas = (repo: string, ref: string): string => sh(ROOT, 'ls-remote', path.join(REMOTES, `${repo}.git`), ref);

describe('release branches and worktrees', () => {
    test('BRAN-1: cut from the base release\'s tag', async () => {
        const r = await createBranch(ports, { repository: 'app', kind: 'release', id: '1.1.0', release: 'app@1.1.0', baseTag: '1.0.0' });
        const tagSha = sh(path.join(ROOT, 'app'), 'rev-parse', '1.0.0^{commit}');
        assert.deepEqual([r.created, r.branch, r.worktree, r.base, r.baseSha, r.into, r.pushed], [true, 'release/1.1.0', 'app@release-1.1.0', 'refs/tags/1.0.0', tagSha, 'main', true]);
        const wt = path.join(ROOT, 'app@release-1.1.0');
        assert.equal(sh(wt, 'rev-parse', 'HEAD'), tagSha);
        assert.equal(sh(wt, 'symbolic-ref', '--short', 'HEAD'), 'release/1.1.0');
        assert.equal(fs.existsSync(path.join(wt, 'CHANGES.md')), false, 'the commit after the tag is not on the branch');
        assert.match(remoteHas('app', 'refs/heads/release/1.1.0'), /release\/1\.1\.0/);
        const rec = store.records().find((x) => x.branch === 'release/1.1.0' && x.repository === 'app')!;
        assert.deepEqual([rec.kind, rec.release, rec.state, rec.run, rec.worktree], ['release', 'app@1.1.0', 'active', 'r1', 'app@release-1.1.0']);
        assert.deepEqual(actions().slice(-2), ['create app release/1.1.0', 'push app release/1.1.0']);
        assert.deepEqual(invalidated.at(-1), ROOT);
        assert.equal(sh(ROOT, 'status', '--porcelain'), 'M .vscode/settings.json', 'the worktree is kept out of the parent\'s status; the tracked settings carry its exclusion');
        assert.match(exclude(), /^\/app@release-1\.1\.0\/$/m);
        const s = settings();
        assert.equal(s['editor.tabSize'], 4, 'the settings read with their comment and trailing comma');
        assert.deepEqual(s['dart.analysisExcludedFolders'], ['app@release-1.1.0']);
        assert.equal(s['search.exclude']['**/*@*/**'], true);
        assert.equal(s['files.watcherExclude']['**/*@*/**'], true);
    });

    test('BRAN-2: an initial development, from the followed branch', async () => {
        const r = await createBranch(ports, { repository: 'app', kind: 'release', id: '0.9.0', release: 'app@0.9.0' });
        assert.deepEqual([r.created, r.base, r.baseSha], [true, 'origin/main', sh(path.join(ROOT, 'app'), 'rev-parse', 'origin/main')]);
        assert.equal(fs.existsSync(path.join(ROOT, 'app@release-0.9.0', 'CHANGES.md')), true);
    });

    test('BRAN-3: reused; another release\'s refused; a worktree deleted by hand', async () => {
        const again = await createBranch(ports, { repository: 'app', kind: 'release', id: '1.1.0', release: 'app@1.1.0', baseTag: '1.0.0' });
        assert.deepEqual([again.reused, again.recreated, again.created], [true, undefined, undefined]);
        await refused(createBranch(ports, { repository: 'app', kind: 'release', id: '1.1.0', release: 'other@1.1.0', baseTag: '1.0.0' }), 'branchTaken');
        fs.rmSync(path.join(ROOT, 'app@release-0.9.0'), { recursive: true, force: true });
        const listed = await listBranches(ports, { repository: 'app' });
        assert.equal(listed.find((b) => b.branch === 'release/0.9.0')?.state, 'worktree-missing');
        const made = await createBranch(ports, { repository: 'app', kind: 'release', id: '0.9.0', release: 'app@0.9.0' });
        assert.deepEqual([made.reused, made.recreated], [true, true]);
        assert.equal(fs.existsSync(path.join(ROOT, 'app@release-0.9.0', 'README.md')), true);
        assert.equal((await listBranches(ports, { release: 'app@0.9.0' }))[0].state, 'active');
    });

    test('BRAN-4: the refusals, logged', async () => {
        await refused(createBranch(ports, { repository: 'up', kind: 'release', id: '1.1.0', release: 'app@1.1.0' }), 'notBranchable');
        await refused(createBranch(ports, { repository: 'git://example.org/me/ghost', kind: 'release', id: '1.1.0', release: 'app@1.1.0' }), 'notCloned');
        await refused(createBranch(ports, { repository: 'nowhere', kind: 'release', id: '1.1.0' }), 'unknownRepository');
        await refused(createBranch(ports, { repository: 'app', kind: 'release', id: '3.0.0', release: 'app@3.0.0', baseTag: '9.9.9' }), 'baseTagMissing');
        fs.mkdirSync(path.join(ROOT, 'app@release-2.0.0'));
        await refused(createBranch(ports, { repository: 'app', kind: 'release', id: '2.0.0', release: 'app@2.0.0', baseTag: '1.0.0' }), 'worktreeFolderTaken');
        fs.rmdirSync(path.join(ROOT, 'app@release-2.0.0'));
        const refusals = store.entries().filter((e) => e.action === 'refuse').map((e) => e.detail?.split(':')[0]);
        for (const code of ['branchTaken', 'notBranchable', 'notCloned', 'baseTagMissing', 'worktreeFolderTaken']) { assert.ok(refusals.includes(code), code); }
        assert.equal(fs.existsSync(path.join(ROOT, 'app@release-3.0.0')), false, 'nothing made for a refusal');
    });

    test('BRAN-5: a parent repository\'s worktree links its nested repositories', async () => {
        const r = await createBranch(ports, { repository: 'cont', kind: 'release', id: '1.1.0', release: 'app@1.1.0', baseTag: '1.0.0' });
        assert.deepEqual(r.nested, ['cont/inner']);
        const link = path.join(ROOT, 'cont@release-1.1.0', 'inner');
        assert.equal(fs.lstatSync(link).isSymbolicLink(), true);
        assert.equal(fs.realpathSync(link), path.join(ROOT, 'cont', 'inner'));
        assert.equal(fs.existsSync(path.join(link, 'README.md')), true, 'the nested main clone through the link');
        assert.equal(sh(path.join(ROOT, 'cont@release-1.1.0'), 'status', '--porcelain'), '', 'the link is ignored like the nested clone');
        assert.equal(sh(ROOT, 'status', '--porcelain'), 'M .vscode/settings.json');
        assert.match(fs.readFileSync(path.join(ROOT, 'cont', '.git', 'info', 'exclude'), 'utf8'), /^\/inner$/m, 'the link excluded in the repository');
    });

    test('BRAN-6: a worktree\'s projects are not listed', () => {
        const listed = listProjectsJs(ROOT).projects.map((p) => p.path);
        assert.ok(listed.some((p) => p === 'app/pkgs/base'), JSON.stringify(listed));
        assert.deepEqual(listed.filter((p) => p.includes('@')), []);
    });

    test('BRAN-7: the merge, the line branch moved meanwhile', async () => {
        const wt = path.join(ROOT, 'app@release-1.1.0');
        const work = commit(wt, 'feature.txt', 'release work\n', 'the release\'s work');
        // Someone else pushes to main meanwhile.
        const other = path.join(SANDBOX, 'other-app');
        execFileSync('git', ['clone', '-q', path.join(REMOTES, 'app.git'), other], { env: ENV });
        commit(other, 'elsewhere.txt', 'meanwhile\n', 'meanwhile on main');
        sh(other, 'push', '-q', 'origin', 'main');
        const first = await mergeBranch(ports, { repository: 'app', branch: 'release/1.1.0' });
        assert.deepEqual([first.step, first.merged], ['tests', false]);
        assert.match(first.needs!, /run the analysis and the tests in the worktree app@release-1\.1\.0/);
        assert.equal(fs.existsSync(path.join(wt, 'elsewhere.txt')), true);
        const merged: BranchMerged[] = [];
        const unlisten = onBranchMerged((e) => merged.push(e));
        // A merge without review: the log names *review off* with its level.
        setMergeReviewCheck(() => ({ passed: true, reason: 'review off (g1: no_review, set on the run)' }));
        let second: Awaited<ReturnType<typeof mergeBranch>>;
        try { second = await mergeBranch(ports, { repository: 'app', branch: 'release/1.1.0' }); } finally { setMergeReviewCheck(undefined); }
        unlisten();
        assert.equal(store.entries().find((e) => e.action === 'merge' && e.detail?.startsWith('merged into'))?.detail, 'merged into main; review off (g1: no_review, set on the run)');
        assert.deepEqual(merged.map((e) => [e.record.branch, e.into, e.sha]), [['release/1.1.0', 'main', second.pushedSha]]);
        assert.ok(merged[0].commits.some((c) => c.endsWith('the release\'s work')), JSON.stringify(merged[0].commits));
        assert.deepEqual([second.step, second.merged, second.mainClone], ['merged', true, 'fastForwarded']);
        assert.equal(sh(other, 'ls-remote', 'origin', 'refs/heads/main').split(/\s/)[0], second.pushedSha);
        assert.equal(sh(path.join(ROOT, 'app'), 'rev-parse', 'HEAD'), second.pushedSha, 'the main clone followed');
        assert.equal(sh(path.join(ROOT, 'app'), 'merge-base', '--is-ancestor', work, 'HEAD'), '');
        const rec = store.records().find((x) => x.repository === 'app' && x.branch === 'release/1.1.0')!;
        assert.deepEqual([rec.state, rec.mergedSha], ['merged', second.pushedSha]);
        assert.deepEqual(store.entries().slice(-3).map((e) => e.action), ['push', 'merge', 'fast-forward']);
        const again = await mergeBranch(ports, { repository: 'app', branch: 'release/1.1.0' });
        assert.deepEqual([again.step, again.alreadyMerged, again.mainClone], ['merged', true, 'upToDate'], 'a second run continues where the first stopped');
    });

    test('BRAN-8: a conflict, resolved', async () => {
        await createBranch(ports, { repository: 'app', kind: 'release', id: '1.2.0', release: 'app@1.2.0', baseTag: '1.0.0' });
        const wt = path.join(ROOT, 'app@release-1.2.0');
        commit(wt, 'shared.txt', 'branch\n', 'on the branch');
        const main = path.join(ROOT, 'app');
        commit(main, 'shared.txt', 'main\n', 'on main');
        sh(main, 'push', '-q', 'origin', 'main');
        const r = await mergeBranch(ports, { repository: 'app', branch: 'release/1.2.0' });
        assert.deepEqual([r.step, r.conflicts], ['conflicts', ['shared.txt']]);
        assert.match(r.needs!, /generated files from the side with the newer build/);
        const pending = await mergeBranch(ports, { repository: 'app', branch: 'release/1.2.0' });
        assert.deepEqual([pending.step, pending.conflicts], ['conflicts', ['shared.txt']], 'asked again while unresolved');
        write(path.join(wt, 'shared.txt'), 'both\n');
        sh(wt, 'add', 'shared.txt');
        const resolved = await mergeBranch(ports, { repository: 'app', branch: 'release/1.2.0' });
        assert.equal(resolved.step, 'commit-merge');
        sh(wt, 'commit', '-q', '--no-edit');
        const done = await mergeBranch(ports, { repository: 'app', branch: 'release/1.2.0' });
        assert.deepEqual([done.step, done.merged], ['merged', true]);
        assert.ok(store.entries().some((e) => e.action === 'conflicts' && e.detail === 'shared.txt'));
    });

    test('BRAN-9: the merge refused', async () => {
        await createBranch(ports, { repository: 'app', kind: 'release', id: '1.3.0', release: 'app@1.3.0', baseTag: '1.0.0' });
        setMergeReviewCheck((rec) => ({ passed: rec.release !== 'app@1.3.0', reason: 'round 2 is still open' }));
        try {
            await assert.rejects(mergeBranch(ports, { repository: 'app', branch: 'release/1.3.0' }),
                (e: unknown) => e instanceof BranchRefusal && e.code === 'reviewNotPassed' && /round 2 is still open/.test(e.message));
            const listed = (await listBranches(ports, { release: 'app@1.3.0' }))[0];
            assert.deepEqual(listed.review, { passed: false, reason: 'round 2 is still open', checked: true });
        } finally {
            setMergeReviewCheck(undefined);
        }
        write(path.join(ROOT, 'app@release-1.3.0', 'loose.txt'), 'not committed\n');
        await refused(mergeBranch(ports, { repository: 'app', branch: 'release/1.3.0' }), 'worktreeDirty');
        fs.rmSync(path.join(ROOT, 'app@release-1.3.0', 'loose.txt'));
        await refused(mergeBranch(ports, { repository: 'app', branch: 'release/7.0.0' }), 'unknownBranch');
    });

    test('BRAN-10: a dirty main clone is left behind, its clean-up queued', async () => {
        commit(path.join(ROOT, 'app@release-1.3.0'), 'r13.txt', '1.3\n', 'release 1.3 work');
        write(path.join(ROOT, 'app', 'CHANGES.md'), 'someone\'s uncommitted work\n');
        try {
            let r = await mergeBranch(ports, { repository: 'app', branch: 'release/1.3.0' });
            if (r.step === 'tests') { r = await mergeBranch(ports, { repository: 'app', branch: 'release/1.3.0' }); }
            assert.deepEqual([r.step, r.mainClone, r.mainCloneReason, r.cleanUpItem], ['merged', 'behind', 'it has uncommitted changes', `item-${cleanUps.length}`]);
            assert.match(cleanUps.at(-1)!, /The main clone of app is behind origin\/main .*uncommitted changes.*held, never swept in/);
            assert.equal(fs.readFileSync(path.join(ROOT, 'app', 'CHANGES.md'), 'utf8'), 'someone\'s uncommitted work\n', 'nothing of it touched');
            assert.equal(store.entries().at(-1)?.action, 'fast-forward-failed');
        } finally {
            sh(path.join(ROOT, 'app'), 'checkout', '--', 'CHANGES.md');
            sh(path.join(ROOT, 'app'), 'merge', '-q', '--ff-only', 'origin/main');
        }
    });

    test('BRAN-11: publishing first, in dependency order', async () => {
        await createBranch(ports, { repository: 'app', kind: 'release', id: '1.4.0', release: 'app@1.4.0', baseTag: '1.0.0' });
        commit(path.join(ROOT, 'app@release-1.4.0'), 'pkgs/base/CHANGELOG.md', '## 1.1.0\n', 'versions');
        const first = await mergeBranch(ports, { repository: 'app', branch: 'release/1.4.0', publish: true });
        assert.equal(first.step, 'tests');
        const r = await mergeBranch(ports, { repository: 'app', branch: 'release/1.4.0', publish: true });
        assert.deepEqual([r.step, r.publishOrder], ['publish', [{ name: 'base_pkg', path: 'pkgs/base' }, { name: 'feature_pkg', path: 'pkgs/feature' }]]);
        const done = await mergeBranch(ports, { repository: 'app', branch: 'release/1.4.0', publish: true, published: true });
        assert.equal(done.step, 'merged');
        assert.ok(store.entries().some((e) => e.action === 'publish' && e.detail === 'base_pkg, feature_pkg'));
    });

    test('BRAN-12: the merge into a line branch', async () => {
        const main = path.join(ROOT, 'app');
        sh(main, 'push', '-q', 'origin', 'refs/tags/1.0.0:refs/heads/1.x');
        const r = await createBranch(ports, { repository: 'app', kind: 'release', id: '1.0.1', release: 'app@1.0.1', baseTag: '1.0.0', into: '1.x' });
        assert.equal(r.into, '1.x');
        const fix = commit(path.join(ROOT, 'app@release-1.0.1'), 'fix.txt', 'fix\n', 'the fix');
        const before = sh(main, 'rev-parse', 'HEAD');
        const done = await mergeBranch(ports, { repository: 'app', branch: 'release/1.0.1' });
        assert.deepEqual([done.step, done.into, done.pushedSha, done.mainClone], ['merged', '1.x', fix, undefined]);
        assert.equal(remoteHas('app', 'refs/heads/1.x').split(/\s/)[0], fix);
        assert.equal(sh(main, 'rev-parse', 'HEAD'), before, 'the main clone follows main, not the line branch');
    });

    test('BRAN-13: the removal', async () => {
        // Unmerged: kept.
        await createBranch(ports, { repository: 'app', kind: 'release', id: '1.5.0', release: 'app@1.5.0', baseTag: '1.0.0' });
        commit(path.join(ROOT, 'app@release-1.5.0'), 'r15.txt', '1.5\n', 'unmerged work');
        const kept = await removeBranch(ports, { repository: 'app', branch: 'release/1.5.0' });
        assert.deepEqual([kept.removed, kept.kept, kept.unmergedCommits], [false, 'branch', 1]);
        write(path.join(ROOT, 'app@release-1.5.0', 'loose.txt'), 'x\n');
        assert.deepEqual((await removeBranch(ports, { repository: 'app', branch: 'release/1.5.0' })).kept, 'worktree');
        // Merged: removed with everything around it.
        const r = await removeBranch(ports, { repository: 'app', branch: 'release/1.1.0' });
        assert.deepEqual([r.removed, r.remoteDeleted], [true, true]);
        assert.equal(fs.existsSync(path.join(ROOT, 'app@release-1.1.0')), false);
        assert.equal(sh(path.join(ROOT, 'app'), 'branch', '--list', 'release/1.1.0'), '');
        assert.equal(remoteHas('app', 'refs/heads/release/1.1.0'), '');
        assert.doesNotMatch(exclude(), /app@release-1\.1\.0/);
        assert.ok(!settings()['dart.analysisExcludedFolders'].includes('app@release-1.1.0'));
        assert.equal(store.records().find((x) => x.branch === 'release/1.1.0' && x.repository === 'app')?.state, 'removed');
        assert.deepEqual((await listBranches(ports, { release: 'app@1.1.0' })).map((b) => b.repository), ['cont'], 'removed ones left out');
        assert.equal((await listBranches(ports, { release: 'app@1.1.0', includeRemoved: true })).length, 2);
        // A parent repository's branch: its links go with it.
        assert.equal((await mergeBranch(ports, { repository: 'cont', branch: 'release/1.1.0' })).step, 'merged');
        const c = await removeBranch(ports, { repository: 'cont', branch: 'release/1.1.0' });
        assert.equal(c.removed, true, JSON.stringify(c));
        assert.equal(fs.existsSync(path.join(ROOT, 'cont@release-1.1.0')), false);
        assert.equal(fs.existsSync(path.join(ROOT, 'cont', 'inner', 'README.md')), true, 'the nested main clone untouched');
        assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'cont', '.git', 'info', 'exclude'), 'utf8'), /^\/inner$/m, 'its exclude entry gone with the last link');
    });
});

describe('the branch tools', () => {
    const deps: BranchToolDeps = {
        ports: () => ports,
        release: async (ref) => {
            if (ref !== 'app@1.6.0') { throw new BranchRefusal('unknownRelease', `no release ${ref}`); }
            return { release: 'app@1.6.0', version: '1.6.0', baseTag: '1.0.0', repositories: ['app', 'cont', 'up'] };
        },
    };

    test('BRAN-14: create, list, merge, remove', async () => {
        const created = JSON.parse(await withTiming('tomAi_createBranch:typical', () => createBranchImpl(deps, { release: 'app@1.6.0' })));
        assert.equal(created.ok, false, 'one repository refused');
        assert.deepEqual(created.branches.map((b: Json) => [b.repository, b.branch, b.created]), [['app', 'release/1.6.0', true], ['cont', 'release/1.6.0', true]]);
        assert.deepEqual(created.refused.map((x: Json) => [x.repository, x.code]), [['up', 'notBranchable']]);
        assert.equal(created.baseTag, '1.0.0');
        const one = JSON.parse(await createBranchImpl(deps, { release: 'app@1.6.0', repository: 'up' }));
        assert.deepEqual([one.ok, one.code], [false, 'notBranchable']);
        assert.equal(JSON.parse(await createBranchImpl(deps, { release: 'app@9.9.9' })).code, 'unknownRelease');
        const listed = JSON.parse(await withTiming('tomAi_listBranches:typical', () => listBranchesImpl(deps, { release: 'app@1.6.0' })));
        assert.deepEqual([listed.ok, listed.count], [true, 2]);
        assert.deepEqual(listed.branches.map((b: Json) => [b.repository, b.ahead, b.dirty]), [['app', 0, false], ['cont', 0, false]]);
        commit(path.join(ROOT, 'app@release-1.6.0'), 'r16.txt', '1.6\n', 'release 1.6 work');
        const merged = JSON.parse(await withTiming('tomAi_mergeBranch:typical', () => mergeBranchImpl(deps, { repository: 'app', branch: 'release/1.6.0' })));
        assert.ok(['tests', 'merged'].includes(merged.step), JSON.stringify(merged));
        const final = merged.step === 'merged' ? merged : JSON.parse(await mergeBranchImpl(deps, { repository: 'app', branch: 'release/1.6.0' }));
        assert.deepEqual([final.ok, final.step], [true, 'merged']);
        const removed = JSON.parse(await withTiming('tomAi_removeBranch:typical', () => removeBranchImpl(deps, { repository: 'app', branch: 'release/1.6.0' })));
        assert.deepEqual([removed.ok, removed.removed], [true, true]);
        const unknown = JSON.parse(await removeBranchImpl(deps, { repository: 'app', branch: 'release/1.6.0' }));
        assert.deepEqual([unknown.ok, unknown.code], [false, 'unknownBranch']);
    });

    test('BRAN-15: the line convention', () => {
        const releases = [
            { version: '1.0.0', status: 'released', line: '1.x', tag: 'v1.0.0' },
            { version: '1.1.0', status: 'released', line: '1.x', tag: null },
            { version: '1.1.1', status: 'inWork', line: '1.x' },
            { version: '2.0.0', status: 'inWork', line: '2.x' },
            { version: '3.0.0', status: 'planned', line: '3.x' },
            { version: '4.0.0', status: 'withdrawn' },
        ];
        assert.equal(mainLineOf(releases), '2.x', 'the newest line in work or released; planned and withdrawn do not count');
        assert.equal(lineBranchOf(releases, '2.x'), undefined, 'the main line merges into the followed branch');
        assert.deepEqual(lineBranchOf(releases, '1.x'), { line: '1.x', branch: 'line/1.x', fromTag: '1.1.0' }, 'the last release of the line, its version when the PRM names no tag');
        assert.equal(lastReleaseTagOf(releases.slice(0, 1), '1.x'), 'v1.0.0', 'the PRM\'s tag');
        assert.equal(lastReleaseTagOf(releases, '2.x'), undefined);
        assert.equal(mainLineOf([{ version: '1.0.0', status: 'released' }, { version: '1.0.1', status: 'inWork' }]), '1.x', 'the line from the version when the PRM names none');
        assert.equal(mainLineOf([{ version: '1.0.0', status: 'planned' }]), undefined);
        assert.equal(lineBranchOf([{ version: '1.0.0', status: 'planned' }], '1.x'), undefined, 'nothing in work: no line branch');
    });

    test('BRAN-16: a release on a line that is not the main line', async () => {
        const main = path.join(ROOT, 'app');
        const tagSha = sh(main, 'rev-parse', '1.0.0^{commit}');
        const mainHead = sh(main, 'rev-parse', 'HEAD');
        const onLine: BranchToolDeps = {
            ports: () => ports,
            release: async (ref) => ({
                release: ref, version: ref.split('@')[1], baseTag: '1.0.0', repositories: ['app'], line: '1.x',
                lineBranch: { line: '1.x', branch: 'line/1.x', fromTag: '1.0.0' },
            }),
        };
        const created = JSON.parse(await createBranchImpl(onLine, { release: 'app@1.0.5' }));
        assert.equal(created.ok, true, JSON.stringify(created));
        assert.deepEqual(created.lineBranches.map((b: Json) => [b.repository, b.branch, b.created, b.from, b.sha]), [['app', 'line/1.x', true, 'refs/tags/1.0.0', tagSha]]);
        assert.equal(created.branches[0].into, 'line/1.x');
        assert.equal(created.line, '1.x');
        assert.equal(remoteHas('app', 'refs/heads/line/1.x').split(/\s/)[0], tagSha, 'cut from the line\'s last release tag');
        assert.equal(sh(main, 'rev-parse', 'HEAD'), mainHead, 'nothing local moved');
        assert.ok(actions().includes('create app line/1.x'), 'logged');
        const fix = commit(path.join(ROOT, 'app@release-1.0.5'), 'fix105.txt', 'fix\n', 'the 1.0.5 fix');
        const done = JSON.parse(await mergeBranchImpl(onLine, { repository: 'app', branch: 'release/1.0.5' }));
        assert.deepEqual([done.ok, done.step, done.into, done.pushedSha], [true, 'merged', 'line/1.x', fix]);
        assert.equal(remoteHas('app', 'refs/heads/line/1.x').split(/\s/)[0], fix);
        assert.equal(sh(main, 'rev-parse', 'HEAD'), mainHead, 'the main clone follows main, not the line');

        const next = JSON.parse(await createBranchImpl(onLine, { release: 'app@1.0.6' }));
        assert.deepEqual(next.lineBranches.map((b: Json) => [b.branch, b.existed, b.sha]), [['line/1.x', true, fix]], 'the next release reuses the line\'s branch');
        const given = JSON.parse(await createBranchImpl(onLine, { release: 'app@1.0.7', into: 'main' }));
        assert.deepEqual([given.lineBranches, given.branches[0].into], [undefined, 'main'], '`into` given wins');

        const noTag: BranchToolDeps = {
            ports: () => ports,
            release: async () => ({ release: 'app@0.9.1', version: '0.9.1', baseTag: '1.0.0', repositories: ['app'], line: '0.x', lineBranch: { line: '0.x', branch: 'line/0.x' } }),
        };
        const refusedLine = JSON.parse(await createBranchImpl(noTag, { release: 'app@0.9.1', repository: 'app' }));
        assert.deepEqual([refusedLine.ok, refusedLine.code], [false, 'lineBaseMissing']);
    });
});
