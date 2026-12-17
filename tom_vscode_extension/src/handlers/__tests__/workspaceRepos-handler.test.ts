/**
 * WORKSPACE REPOS (handlers/workspaceRepos-handler.ts, services/workspaceReposState.ts, utils/workspaceReposTree.ts;
 * collab_execution 10_cex5) on a sandbox root with a fixture `repos.yaml`, git faked per folder.
 *
 *   WSR-1 the git output: `git status --porcelain=v2 --branch` (branch, revision, upstream, ahead / behind, changed,
 *         renamed, unmerged and untracked files; detached) and `git worktree list --porcelain`
 *   WSR-2 the tree: the root with its repository's state, the workspace folder (a repository itself, marked as this
 *         window's), a repository nested by path under its parent with its worktree and projects, a repository
 *         outside every workspace folder under the root, `_ai` with the window's quest, an upstream with its pin, a
 *         missing clone greyed without git state, a git error on its row with the rest unaffected
 *   WSR-3 the first show fetches every repository but the upstream and the missing one, then reads them; Fetch of one
 *         repository; a failed fetch shown as its error
 *   WSR-4 a `.git` change re-reads that repository alone, after the debounce, once for several events; nothing before
 *         the first show
 *   WSR-5 the contributions: the view in @TOM WS, its commands and menus
 *   WSR-6 (review R1-1) every read — `status`, `worktree list` — runs as `git --no-optional-locks …`: it never takes
 *         `.git/index.lock`, so other sessions' commits never meet it
 *   WSR-7 (review R1-2) the first show reads each repository once — the fetch reads what it fetched, then only the
 *         ones it left out — and a failed first-open fetch keeps its error
 */

/* eslint-disable @typescript-eslint/naming-convention -- repository paths as keys */
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub();

import { WORKSPACE_REPOS_COMMANDS, WORKSPACE_REPOS_VIEW_ID, WorkspaceReposController, reposFacts } from '../workspaceRepos-handler.js';
import { WorkspaceReposState, type ReposStatePorts } from '../../services/workspaceReposState.js';
import { parseStatusV2, parseWorktreeList, reposNodes, type ReposNode, type ReposTreeRepository } from '../../utils/workspaceReposTree.js';
import type { RepositorySource } from '../../tools/repository-tools.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261217_10_cex5_repos-')));
const ROOT = path.join(SANDBOX, 'root');
after(() => { fs.rmSync(SANDBOX, { recursive: true, force: true }); });

fs.mkdirSync(ROOT, { recursive: true });
fs.writeFileSync(path.join(ROOT, 'repos.yaml'), [
    'root: {url: git@github.com:me/root.git, branch: main}',
    'repos:',
    '  - {path: ws/agent, url: git@github.com:me/agent.git, kind: code, branch: main}',
    '  - {path: ws/agent/tom_ai/core, url: git@github.com:me/core.git, kind: code, branch: main}',
    '  - {path: lib/missing, url: git@github.com:me/missing.git, kind: code, branch: main}',
    '  - {path: lib/broken, url: git@github.com:me/broken.git, kind: code, branch: main}',
    '  - {path: _ai, url: git@github.com:me/state.git, kind: ai, branch: main}',
    '  - {path: samples/up, url: https://github.com/x/up.git, kind: upstream, pin: a29814f285cc531c00223743ad3c55cd38c0dc56}',
    '',
].join('\n'));
for (const dir of ['ws/agent', 'ws/agent/tom_ai/core', 'lib/broken', '_ai', 'samples/up']) { fs.mkdirSync(path.join(ROOT, dir, '.git'), { recursive: true }); }

const src: RepositorySource = {
    root: () => ROOT,
    readText: (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return undefined; } },
    isDirectory: (dir) => { try { return fs.statSync(dir).isDirectory(); } catch { return false; } },
    workspaceFolders: () => ['.', 'ws/agent'],
    readProjects: async () => ({ ok: false, error: 'not used' }) as never,
    nestedWorkspaces: () => [],
};

const status = (branch: string, sha: string, extra: string[] = [], ab = '+0 -0'): string =>
    [`# branch.oid ${sha}`, `# branch.head ${branch}`, `# branch.upstream origin/${branch}`, `# branch.ab ${ab}`, ...extra].join('\n');
const STATUS: Record<string, string> = {
    '.': status('main', '1111111aaaa'),
    'ws/agent': status('main', '2222222bbbb', ['? notes.md']),
    'ws/agent/tom_ai/core': status('feature', '3333333cccc', ['1 .M N... 100644 100644 100644 abc abc lib/a.dart'], '+2 -1'),
    _ai: status('main', '4444444dddd'),
    'samples/up': ['# branch.oid a29814f285cc531c00223743ad3c55cd38c0dc56', '# branch.head (detached)'].join('\n'),
};

function world() {
    const calls: string[] = [];
    const argLists: string[][] = [];
    let failFetch = '';
    const repositories: ReposTreeRepository[] = [];
    const ports: ReposStatePorts = {
        absOf: (p) => (p === '.' ? ROOT : path.join(ROOT, ...p.split('/'))),
        relOf: (abs) => path.relative(ROOT, abs).split(path.sep).join('/'),
        git: async (cwd, args) => {
            const rel = path.relative(ROOT, cwd).split(path.sep).join('/') || '.';
            argLists.push(args);
            // The reads carry --no-optional-locks (R1-1): the subcommand follows the flag.
            const [sub] = args.filter((a) => a !== '--no-optional-locks');
            calls.push(`${rel}: ${sub}`);
            if (rel === 'lib/broken') { return { code: 128, stdout: '', stderr: 'fatal: bad object HEAD' }; }
            if (sub === 'status') { return { code: 0, stdout: STATUS[rel] ?? '', stderr: '' }; }
            if (sub === 'worktree') {
                const main = `worktree ${cwd}\nHEAD 3333333cccc\nbranch refs/heads/feature\n`;
                return { code: 0, stdout: rel === 'ws/agent/tom_ai/core' ? `${main}\nworktree ${cwd}@release-1.0.0\nHEAD 5555555eeee\nbranch refs/heads/release/1.0.0\n` : main, stderr: '' };
            }
            if (sub === 'fetch' && rel === failFetch) { return { code: 1, stdout: '', stderr: 'fatal: could not read from remote' }; }
            return { code: 0, stdout: '', stderr: '' };
        },
        fetchedAt: () => '2026-12-17T07:00:00.000Z',
    };
    const state = new WorkspaceReposState(ports, () => repositories);
    const timers: Array<{ fn: () => void; cancelled: boolean }> = [];
    const controller = new WorkspaceReposController({
        facts: async () => {
            const f = await reposFacts(src, { windowFolder: 'ws/agent', windowQuest: 'vscode_extension', projects: async () => [{ id: 'tom_core_kernel', name: 'tom_core_kernel', path: 'ws/agent/tom_ai/core/tom_core_kernel' }, { id: 'agent_tool', name: 'agent tool', path: 'ws/agent/agent_tool' }] });
            repositories.splice(0, repositories.length, { path: '.', url: f.rootRepository!.url!, kind: 'code', branch: 'main', cloned: true }, ...f.repositories);
            return f;
        },
        state,
        schedule: (fn) => { const t = { fn, cancelled: false }; timers.push(t); return { cancel: () => { t.cancelled = true; } }; },
    });
    let fired = 0;
    controller.onDidChange(() => { fired++; });
    return { controller, state, calls, argLists, timers, fired: () => fired, failFetch: (p: string) => { failFetch = p; } };
}

const byId = (root: ReposNode, id: string): ReposNode => {
    const n = reposNodes(root).find((x) => x.id === id);
    assert.ok(n, `${id} in ${reposNodes(root).map((x) => x.id).join(', ')}`);
    return n!;
};

describe('WORKSPACE REPOS (10_cex5)', () => {
    test('WSR-1: the git output', () => {
        const s = parseStatusV2([
            '# branch.oid abcdef0123', '# branch.head main', '# branch.upstream origin/main', '# branch.ab +3 -2',
            '1 .M N... 100644 100644 100644 a b src/x.ts', '2 R. N... 100644 100644 100644 a b R100 src/new name.ts\tsrc/old.ts',
            'u UU N... 100644 100644 100644 100644 a b c conflict.ts', '? scratch.txt',
        ].join('\n'));
        assert.deepEqual(s, { detached: false, sha: 'abcdef0123', branch: 'main', upstream: 'origin/main', ahead: 3, behind: 2, files: ['src/x.ts', 'src/new name.ts', 'conflict.ts', 'scratch.txt'] });
        assert.deepEqual(parseStatusV2('# branch.oid (initial)\n# branch.head (detached)\n'), { detached: true, files: [] });
        assert.deepEqual(parseWorktreeList('worktree /a\nHEAD 1\nbranch refs/heads/main\n\nworktree /a@x\nHEAD 2\ndetached\n'), [
            { path: '/a', sha: '1', branch: 'main', detached: false }, { path: '/a@x', sha: '2', detached: true },
        ]);
    });

    test('WSR-2: the tree', async () => {
        const { controller } = world();
        await controller.show();
        const root = controller.tree()!;
        assert.deepEqual([root.label, root.description], ['root', 'main  1111111']);
        assert.deepEqual(root.children.map((c) => c.id), ['workspace:ws/agent', 'ai:_ai', 'repository:lib/broken', 'repository:lib/missing', 'repository:samples/up']);
        const ws = byId(root, 'workspace:ws/agent');
        assert.deepEqual([ws.label, ws.description, ws.marks], ['ws/agent', 'workspace · this window  main  2222222  ● 1', ['dirty', 'window']]);
        assert.match(ws.tooltip, /1 uncommitted:\n {2}notes\.md/);
        const core = byId(root, 'repository:ws/agent/tom_ai/core');
        assert.ok(ws.children.includes(core), 'nested under its parent');
        assert.deepEqual([core.label, core.description, core.marks], ['tom_ai/core', 'feature  3333333  ↑2↓1  ● 1', ['branchMismatch', 'dirty']]);
        assert.match(core.tooltip, /checked out: feature \(follows main — differs\)\norigin\/feature: ahead 2, behind 1 · last fetch 2026-12-17T07:00:00\.000Z/);
        assert.deepEqual(core.children.map((c) => [c.kind, c.label, c.description]), [
            ['worktree', 'worktree tom_ai/core@release-1.0.0', 'release/1.0.0  5555555'],
            ['project', 'tom_core_kernel', undefined],
        ]);
        assert.ok(ws.children.some((c) => c.id === 'project:agent_tool' && c.description === 'agent tool'), 'a project by its id, its name beside it');
        const missing = byId(root, 'repository:lib/missing');
        assert.deepEqual([missing.description, missing.marks, missing.contextValue], ['not cloned here', ['notCloned'], 'wsRepo.repository.notCloned']);
        const broken = byId(root, 'repository:lib/broken');
        // Its first-open fetch failed: that error stays (R1-2); after Refresh the read's own error.
        assert.deepEqual([broken.description, broken.marks], ['git error: fetch: fatal: bad object HEAD', ['error']]);
        await controller.refresh();
        assert.equal(byId(controller.tree()!, 'repository:lib/broken').description, 'git error: fatal: bad object HEAD');
        const ai = byId(root, 'ai:_ai');
        assert.deepEqual([ai.label, ai.children.map((c) => [c.kind, c.label])], ['_ai (agent state)', [['quest', 'vscode_extension']]]);
        const up = byId(root, 'repository:samples/up');
        assert.deepEqual([up.description, up.contextValue], ['pinned a29814f', 'wsRepo.repository.upstream']);
    });

    test('WSR-3: fetching', async () => {
        const { controller, calls, failFetch } = world();
        await controller.show();
        const fetches = calls.filter((c) => c.endsWith(': fetch')).map((c) => c.split(':')[0]).sort();
        assert.deepEqual(fetches, ['.', '_ai', 'lib/broken', 'ws/agent', 'ws/agent/tom_ai/core'], 'every repository but the upstream and the missing clone');
        assert.ok(!calls.some((c) => c.startsWith('lib/missing') || c === 'samples/up: fetch'));
        calls.length = 0;
        assert.deepEqual(await controller.fetch('ws/agent/tom_ai/core'), { fetched: ['ws/agent/tom_ai/core'], failed: [] });
        assert.deepEqual(calls, ['ws/agent/tom_ai/core: fetch', 'ws/agent/tom_ai/core: status', 'ws/agent/tom_ai/core: worktree']);
        failFetch('_ai');
        assert.deepEqual(await controller.fetch('_ai'), { fetched: [], failed: ['_ai'] });
        assert.equal(byId(controller.tree()!, 'ai:_ai').description, 'git error: fetch: fatal: could not read from remote');
    });

    test('WSR-4: a .git change re-reads one repository', async () => {
        const { controller, calls, timers, fired } = world();
        controller.gitChanged('ws/agent');
        assert.equal(timers.length, 0, 'nothing before the first show');
        await controller.show();
        calls.length = 0;
        const before = fired();
        controller.gitChanged('ws/agent/tom_ai/core');
        controller.gitChanged('ws/agent/tom_ai/core');
        assert.deepEqual(timers.map((t) => t.cancelled), [true, false], 'debounced: the first event replaced');
        timers[1].fn();
        await new Promise((r) => setImmediate(r));
        assert.deepEqual(calls, ['ws/agent/tom_ai/core: status', 'ws/agent/tom_ai/core: worktree'], 'that repository alone');
        assert.equal(fired(), before + 1);
    });

    test('WSR-5: the contributions', () => {
        const pkg = JSON.parse(fs.readFileSync(path.join(EXT, 'package.json'), 'utf8'));
        assert.ok(pkg.contributes.views['tomAi-ws-sidebar'].some((v: { id: string; type?: string }) => v.id === WORKSPACE_REPOS_VIEW_ID && v.type === undefined), 'a native tree in @TOM WS');
        const commands = new Set(pkg.contributes.commands.map((c: { command: string }) => c.command));
        for (const id of Object.values(WORKSPACE_REPOS_COMMANDS)) { assert.ok(commands.has(id), id); }
        const title = pkg.contributes.menus['view/title'].filter((m: { when: string }) => m.when === `view == ${WORKSPACE_REPOS_VIEW_ID}`).map((m: { command: string }) => m.command);
        assert.deepEqual(title, [WORKSPACE_REPOS_COMMANDS.fetchAll, WORKSPACE_REPOS_COMMANDS.refresh]);
        const inline = pkg.contributes.menus['view/item/context'].find((m: { command: string; group: string }) => m.command === WORKSPACE_REPOS_COMMANDS.fetch && m.group === 'inline');
        const re = new RegExp(inline.when.split('viewItem =~ /')[1].split('/')[0]);
        assert.deepEqual(['wsRepo.repository', 'wsRepo.workspace', 'wsRepo.repository.upstream', 'wsRepo.repository.notCloned', 'wsRepo.worktree'].map((v) => re.test(v)), [true, true, false, false, false]);
    });

    test('WSR-6: the reads take no optional lock', async () => {
        const { controller, argLists } = world();
        await controller.show();
        controller.gitChanged('ws/agent');
        const reads = argLists.filter((a) => a.includes('status') || a.includes('worktree'));
        assert.ok(reads.length >= 10, `${reads.length} reads`);
        for (const a of reads) { assert.equal(a[0], '--no-optional-locks', a.join(' ')); }
        assert.ok(!argLists.some((a) => a[0] === 'status' || a[0] === 'worktree'), 'no read without the flag');
    });

    test('WSR-7: the first show reads each repository once; a failed fetch keeps its error', async () => {
        const { controller, calls, failFetch } = world();
        failFetch('_ai');
        await controller.show();
        const statusOf = (p: string): number => calls.filter((c) => c === `${p}: status`).length;
        for (const p of ['.', 'ws/agent', 'ws/agent/tom_ai/core', 'samples/up']) { assert.equal(statusOf(p), 1, `${p} read once`); }
        assert.deepEqual([statusOf('_ai'), statusOf('lib/broken')], [0, 0], 'the failed fetches are not read over');
        assert.equal(byId(controller.tree()!, 'ai:_ai').description, 'git error: fetch: fatal: could not read from remote');
    });
});
