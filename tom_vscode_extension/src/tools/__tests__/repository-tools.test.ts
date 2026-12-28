/* eslint-disable @typescript-eslint/naming-convention -- repository paths and the "*" platform key are external names */
/**
 * tomAi_listRepositories (src/tools/repository-tools.ts) on a sandbox root with its own repos.yaml.
 *
 *   LR-1 every entry of `repos:` with path, name, url, kind, branch / pin, cloned and workspaceFolder; an upstream
 *        has a pin and no branch; `links:` and `unmanaged:` are no repositories; `root` and `file` are answered
 *   LR-2 `kind` keeps one kind; `under` keeps a repository and those below it, whole segments only, a trailing `/`
 *        or leading `./` ignored; both together; an unknown kind is refused
 *   LR-3 `includeProjects`: the ids of the listing's projects inside each repository, a nested repository's
 *        projects not also its parent's, projects outside every repository dropped; a failed listing answers
 *        `projectsErrors` with its root, the repositories still listed; without it no `projects` field
 *   LR-4 without repos.yaml `{ok: false, error}` naming the file looked for; no root; a file that does not parse;
 *        an entry without path, url or kind is skipped and reported
 *   LR-5 the tool: read-only (on the MCP read-only floor), registered, selectable, categorised, documented
 *   LR-6 an entry's `description:` is answered (absent when the entry has none)
 *   LR-7 tomAi_getWorkspaceInfo `include: ["repos"]`: the root (path `.`, url, branch, description, cloned) and every
 *        entry with path, kind, branch / pin, url, description and cloned; `repos: null` without repos.yaml or
 *        without a root, `{file, error}` for a file that does not parse; documented in the tool description and
 *        doc/llm_tools.md
 *   LR-8 nested buildkit workspaces (vscimpb192): every `buildkit_master.yaml` folder below the root is found (one
 *        inside another too; none in node_modules, a dot-folder or below a `tom_skip.yaml`); the root and each nested workspace inside a
 *        repository are listed (no `unmanaged:` clone, no folder outside every repository), `projectRoots` names
 *        them, and their projects land in their repositories, a project listed twice once
 *   LR-9 a failing nested listing (or the root's) is in `projectsErrors` with its root while the others still
 *        assign; a root listed by the JavaScript port is in `projectsFallbacks` with its root
 *   LR-11 repos.yaml version 2: the composed view — the entries of every cloned workspace's own repos.yaml with
 *        root-relative paths and their `workspace`; a workspace with `present`, an absent one with nothing below it;
 *        `kind: workspace` filters; a problem of the composition in `skipped`
 *   LR-12 tomAi_getWorkspaceInfo `include: ["repos"]` on the composed view (wsview1): each entry with its `workspace`, an
 *        absent workspace `present: false` with nothing listed below it — neither its own list nor an entry of the
 *        root's file under its folder; tomAi_listRepositories the same
 *   LR-10 tomAi_listProjects and tomAi_getWorkspaceInfo: the window's listing merges the nested workspaces (the
 *        unmanaged clones left out), paths relative to the window root, the filters on them, `nested` per root with
 *        its count or its error; the live tools read it; the descriptions say so
 */

import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { installVscodeStub } from './_vscode-stub.js';
installVscodeStub({ workspaceFolders: [process.cwd()] });

import { withTiming } from './_timing.js';
import {
    LIST_REPOSITORIES_TOOL_DEF, deepestContaining, isAtOrUnder, listRepositoriesImpl, listWindowTreeProjects, normalizeUnder, workspaceRepos,
    type RepositorySource,
} from '../repository-tools.js';
import { LIST_PROJECTS_DESCRIPTION, listProjectsImpl } from '../quest-introspection-tools.js';
import { GET_WORKSPACE_INFO_TOOL, getWorkspaceInfoImpl, WORKSPACE_INFO_PARTS } from '../editor-context-tools.js';
import { clearProjectListingCache, findNestedWorkspaceRoots, type BuildkitRunner, type ProjectListing } from '../../services/workspaceProjects.js';

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'list-repositories-')));
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));

const REPOS_YAML = [
    'version: 1',
    'root: {url: git@github.com:me/root.git, branch: main, description: "The fleet root."}',
    'repos:',
    '  - {path: ws/agent, url: git@github.com:me/agent.git, kind: code, branch: main}',
    '  - {path: ws/agent/tom_ai/core, url: git@github.com:me/core.git, kind: code, branch: main}',
    '  - {path: ws/agent/tom_ai/xternal/dcli, url: git@github.com:me/dcli.git, kind: fork, branch: tom/10-fixes, description: "Our fork of dcli: the shell library."}',
    '  - {path: ws/agent/tom_ai/corelib, url: git@github.com:me/corelib.git, kind: code, branch: dev}',
    '  - {path: _ai, url: git@github.com:me/state.git, kind: ai, branch: main}',
    '  - {path: samples/cJSON, url: https://github.com/DaveGamble/cJSON.git, kind: upstream, pin: a29814f285cc531c00223743ad3c55cd38c0dc56, hosts: []}',
    'links:',
    '  - {path: ws/agent/_ai, target: ../../_ai}',
    'unmanaged:',
    '  - {path: ws/agent/ztmp/clone, notes: a test clone}',
    '',
].join('\n');

const PROJECTS: ProjectListing = {
    ok: true, source: 'buildkit', binary: '/bin/buildkit', root: path.join(ROOT, 'ws/agent'),
    projects: [
        { id: 'agent_tool', path: 'agent_tool', absolutePath: path.join(ROOT, 'ws/agent/agent_tool') },
        { id: 'tom_core_kernel', path: 'tom_ai/core/tom_core_kernel', absolutePath: path.join(ROOT, 'ws/agent/tom_ai/core/tom_core_kernel') },
        { id: 'tom_core_flutter', path: 'tom_ai/core/tom_core_flutter', absolutePath: path.join(ROOT, 'ws/agent/tom_ai/core/tom_core_flutter') },
        { id: 'corelib_pkg', path: 'tom_ai/corelib/pkg', absolutePath: path.join(ROOT, 'ws/agent/tom_ai/corelib/pkg') },
        { id: 'elsewhere', path: '../../../elsewhere', absolutePath: path.join(path.dirname(ROOT), 'elsewhere') },
    ] as never,
};

function source(over: Partial<RepositorySource> = {}): RepositorySource {
    return {
        root: () => ROOT,
        readText: (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return undefined; } },
        isDirectory: (dir) => { try { return fs.statSync(dir).isDirectory(); } catch { return false; } },
        workspaceFolders: () => ['ws/agent', 'samples'],
        readProjects: async () => PROJECTS,
        nestedWorkspaces: () => [],
        ...over,
    };
}

async function run(input: Record<string, unknown>, src = source(), label = 'typical'): Promise<Record<string, any>> { // eslint-disable-line @typescript-eslint/no-explicit-any
    return JSON.parse(await withTiming(`tomAi_listRepositories:${label}`, () => listRepositoriesImpl(src, input)));
}

fs.writeFileSync(path.join(ROOT, 'repos.yaml'), REPOS_YAML);
for (const dir of ['ws/agent/tom_ai/core', 'ws/agent/tom_ai/xternal/dcli', '_ai']) { fs.mkdirSync(path.join(ROOT, dir), { recursive: true }); }

describe('tomAi_listRepositories', () => {
    test('RETO-1: every repository with its fields', async () => {
        const r = await run({});
        assert.equal(r.ok, true);
        assert.equal(r.root, ROOT);
        assert.equal(r.file, path.join(ROOT, 'repos.yaml'));
        assert.equal(r.count, 6, 'the repos entries only: no links, no unmanaged clones');
        assert.deepEqual(r.repositories.map((e: { path: string }) => e.path), [
            'ws/agent', 'ws/agent/tom_ai/core', 'ws/agent/tom_ai/xternal/dcli', 'ws/agent/tom_ai/corelib', '_ai', 'samples/cJSON',
        ]);
        assert.deepEqual(r.repositories[2], {
            path: 'ws/agent/tom_ai/xternal/dcli', name: 'dcli', url: 'git@github.com:me/dcli.git', kind: 'fork',
            branch: 'tom/10-fixes', description: 'Our fork of dcli: the shell library.', cloned: true, workspaceFolder: 'ws/agent',
        });
        assert.deepEqual(r.repositories[5], {
            path: 'samples/cJSON', name: 'cJSON', url: 'https://github.com/DaveGamble/cJSON.git', kind: 'upstream',
            pin: 'a29814f285cc531c00223743ad3c55cd38c0dc56', cloned: false, workspaceFolder: 'samples',
        }, 'an upstream: pinned, no branch; not cloned here');
        assert.equal(r.repositories[0].workspaceFolder, 'ws/agent', 'a repository that is a workspace folder is in it');
        assert.equal('workspaceFolder' in r.repositories[4], false, '_ai is in no workspace folder');
        assert.deepEqual(r.repositories.map((e: { cloned: boolean }) => e.cloned), [true, true, true, false, true, false]);
        assert.equal('projects' in r.repositories[0], false, 'no projects unless asked');
    });

    test('RETO-2: the kind and under filters', async () => {
        assert.deepEqual((await run({ kind: 'code' }, undefined, 'kind')).repositories.map((e: { name: string }) => e.name), ['agent', 'core', 'corelib']);
        assert.equal((await run({ kind: 'upstream' })).count, 1);
        assert.equal((await run({ kind: 'binaries' })).count, 0);
        const under = await run({ under: 'ws/agent/tom_ai/core' }, undefined, 'under');
        assert.deepEqual(under.repositories.map((e: { path: string }) => e.path), ['ws/agent/tom_ai/core'], 'whole segments: not corelib');
        assert.equal(under.under, 'ws/agent/tom_ai/core');
        assert.deepEqual((await run({ under: './ws/agent/tom_ai/' })).repositories.map((e: { name: string }) => e.name), ['core', 'dcli', 'corelib']);
        assert.equal((await run({ under: 'ws' })).count, 4);
        assert.deepEqual((await run({ under: 'ws/agent', kind: 'fork' })).repositories.map((e: { name: string }) => e.name), ['dcli']);
        const bad = await run({ kind: 'mirror' });
        assert.equal(bad.ok, false);
        assert.match(bad.error, /unknown kind "mirror"; one of code, fork, ai, binaries, upstream/);
        assert.equal(normalizeUnder(' ./a/b/ '), 'a/b');
        assert.equal(isAtOrUnder('a/bc', 'a/b'), false);
        assert.equal(isAtOrUnder('a/b/c', 'a/b'), true);
        assert.equal(deepestContaining('ws/agent/x', ['ws', 'ws/agent', 'other']), 'ws/agent');
        assert.equal(deepestContaining('top', ['ws']), undefined);
    });

    test('RETO-3: the projects inside each repository', async () => {
        const r = await run({ includeProjects: true }, undefined, 'projects');
        const byPath = Object.fromEntries(r.repositories.map((e: { path: string; projects: string[] }) => [e.path, e.projects]));
        assert.deepEqual(byPath, {
            'ws/agent': ['agent_tool'],
            'ws/agent/tom_ai/core': ['tom_core_flutter', 'tom_core_kernel'],
            'ws/agent/tom_ai/xternal/dcli': [],
            'ws/agent/tom_ai/corelib': ['corelib_pkg'],
            '_ai': [],
            'samples/cJSON': [],
        }, 'a nested repository\'s projects are its own; one outside every repository is dropped');
        const filtered = await run({ includeProjects: true, under: 'ws/agent', kind: 'code' });
        assert.deepEqual(filtered.repositories[0].projects, ['agent_tool'], 'the filtered-out repositories still keep their projects');
        const failed = await run({ includeProjects: true }, source({ readProjects: async () => ({ ok: false, error: 'buildkit failed' }) }));
        assert.equal(failed.ok, true);
        assert.deepEqual(failed.projectsErrors, [{ root: '.', error: 'buildkit failed' }]);
        assert.deepEqual(r.projectRoots, ['.'], 'without a nested workspace the root alone');
        assert.equal(failed.count, 6);
    });

    test('RETO-4: no repos.yaml, no root, a broken file, a broken entry', async () => {
        const missing = await run({}, source({ root: () => path.join(ROOT, 'nowhere') }), 'missing');
        assert.equal(missing.ok, false);
        assert.equal(missing.file, path.join(ROOT, 'nowhere', 'repos.yaml'));
        assert.match(missing.error, /no repos\.yaml at the Tom root: .*nowhere[/\\]repos\.yaml/);
        const noRoot = await run({}, source({ root: () => undefined }));
        assert.equal(noRoot.ok, false);
        assert.match(noRoot.error, /no workspace folder is open/);
        const broken = await run({}, source({ readText: () => 'repos: [unclosed' }));
        assert.equal(broken.ok, false);
        assert.match(broken.error, /repos\.yaml does not parse/);
        const noList = await run({}, source({ readText: () => 'version: 1\n' }));
        assert.match(noList.error, /no `repos:` list/);
        const partial = await run({}, source({ readText: () => 'repos:\n  - {path: a, url: u, kind: code}\n  - {path: b, kind: code}\n' }));
        assert.equal(partial.count, 1);
        assert.deepEqual(partial.skipped, ['repos[1]: needs path, url and kind']);
    });

    test('RETO-5: the tool is registered, read-only, selectable, categorised and documented', async () => {
        const { ALL_SHARED_TOOLS, READ_ONLY_TOOLS } = await import('../tool-executors.js');
        const { AVAILABLE_LLM_TOOLS } = await import('../../utils/constants.js');
        const { CATEGORY_MAP } = await import('../../utils/toolCategories.js');
        assert.equal(LIST_REPOSITORIES_TOOL_DEF.readOnly, true);
        assert.ok(ALL_SHARED_TOOLS.some((t) => t.name === 'tomAi_listRepositories'), 'registered');
        assert.ok(READ_ONLY_TOOLS.some((t) => t.name === 'tomAi_listRepositories'), 'on the read-only floor');
        assert.ok((AVAILABLE_LLM_TOOLS as readonly string[]).includes('tomAi_listRepositories'), 'selectable');
        assert.ok((CATEGORY_MAP['Quests'] ?? []).includes('tomAi_listRepositories'), 'categorised beside tomAi_listProjects');
        const doc = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'doc', 'llm_tools.md'), 'utf8');
        assert.match(doc, /\| `tomAi_listRepositories` \|/, 'in the tool table');
        assert.match(doc, /### `tomAi_listRepositories`/, 'its own section');
    });

    test('RETO-6: the description', async () => {
        const r = await run({ kind: 'fork' });
        assert.equal(r.repositories[0].description, 'Our fork of dcli: the shell library.');
        assert.equal('description' in (await run({ kind: 'ai' })).repositories[0], false, 'absent when the entry has none');
        assert.match(LIST_REPOSITORIES_TOOL_DEF.description, /description\?/);
    });

    test('RETO-7: tomAi_getWorkspaceInfo include repos', async () => {
        const snapshot = async () => ({ workspaceName: 'w', workspaceFile: null, workspaceFolders: [], questId: 'q', projects: [], projectsSource: null, git: null }) as never;
        const extras = (src: RepositorySource) => ({ layout: () => null, workspaceFolders: () => null, quests: () => [], repos: () => workspaceRepos(src) });
        const info = async (src: RepositorySource, include = ['repos']) => JSON.parse(await getWorkspaceInfoImpl({ source: { snapshot }, extras: extras(src) }, { include, includeGit: false }));
        assert.ok((WORKSPACE_INFO_PARTS as readonly string[]).includes('repos'));
        const r = (await info(source())).repos;
        assert.equal(r.file, path.join(ROOT, 'repos.yaml'));
        assert.deepEqual(r.root, { path: '.', url: 'git@github.com:me/root.git', branch: 'main', description: 'The fleet root.', cloned: true, absolutePath: ROOT });
        assert.equal(r.count, 6);
        assert.deepEqual(r.repositories[2], {
            path: 'ws/agent/tom_ai/xternal/dcli', name: 'dcli', url: 'git@github.com:me/dcli.git', kind: 'fork',
            branch: 'tom/10-fixes', description: 'Our fork of dcli: the shell library.', cloned: true, workspaceFolder: 'ws/agent',
        });
        assert.deepEqual([r.repositories[5].pin, r.repositories[5].cloned, 'branch' in r.repositories[5]], ['a29814f285cc531c00223743ad3c55cd38c0dc56', false, false]);
        assert.equal('repos' in (await info(source(), [])), false, 'only on request');
        assert.equal((await info(source({ root: () => path.join(ROOT, 'nowhere') }))).repos, null, 'no repos.yaml: null');
        assert.equal((await info(source({ root: () => undefined }))).repos, null, 'no root: null');
        const broken = (await info(source({ readText: () => 'repos: [unclosed' }))).repos;
        assert.equal(broken.file, path.join(ROOT, 'repos.yaml'));
        assert.match(broken.error, /does not parse/);
        // Documented.
        assert.match(GET_WORKSPACE_INFO_TOOL.description, /`repos` \(the root\\?'s `repos\.yaml`/);
        const schema = GET_WORKSPACE_INFO_TOOL.inputSchema as { properties: { include: { items: { enum: string[] } } } };
        assert.ok(schema.properties.include.items.enum.includes('repos'));
        const doc = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'doc', 'llm_tools.md'), 'utf8');
        assert.match(doc, /`include: \["repos"\]`/, 'doc/llm_tools.md names the part');
    });
});

// ---------------------------------------------------------------------------
// Nested buildkit workspaces (vscimpb192): buildkit stops at a folder with a buildkit_master.yaml of its own.
// ---------------------------------------------------------------------------

const TREE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'list-repositories-tree-')));
after(() => fs.rmSync(TREE, { recursive: true, force: true }));
fs.writeFileSync(path.join(TREE, 'repos.yaml'), [
    'version: 1',
    'repos:',
    '  - {path: c2dart, url: git@github.com:me/c2dart.git, kind: code, branch: main}',
    '  - {path: ws/agent, url: git@github.com:me/agent.git, kind: code, branch: main}',
    '  - {path: ws/agent/tom_ai/core, url: git@github.com:me/core.git, kind: code, branch: main}',
    '  - {path: ws/agent/tom_ai/deep, url: git@github.com:me/deep.git, kind: code, branch: main}',
    'unmanaged:',
    '  - {path: ws/agent_testclone, notes: a test copy of the agent workspace}',
    '',
].join('\n'));
const master = (rel: string): void => {
    fs.mkdirSync(path.join(TREE, rel), { recursive: true });
    fs.writeFileSync(path.join(TREE, rel, 'buildkit_master.yaml'), 'navigation: {}\n');
};
// The agent workspace, a workspace inside it, a test copy beside it; none in node_modules or a dot-folder; not at loose
// folders outside every repository.
for (const rel of ['ws/agent', 'ws/agent/tom_ai/deep', 'ws/agent_testclone', 'ws/agent/node_modules/pkg', 'ws/agent/.cache/x', 'loose', 'ws/skipped', 'ws/skipped/inner']) { master(rel); }
// A folder buildkit skips (tom_skip.yaml): neither it nor anything below it is a nested workspace.
fs.writeFileSync(path.join(TREE, 'ws', 'skipped', 'tom_skip.yaml'), 'reason: a copy\n');
fs.mkdirSync(path.join(TREE, 'c2dart'), { recursive: true });

const abs = (rel: string): string => path.join(TREE, ...rel.split('/'));
const project = (id: string, rel: string, listedFrom: string): Record<string, unknown> => ({
    id, name: id, path: path.relative(abs(listedFrom), abs(rel)).split(path.sep).join('/'), absolutePath: abs(rel),
    language: 'dart', type: 'dart_package', natures: ['dart_package'],
});
/** What buildkit lists in each root: it stops at the nested workspaces. */
const TREE_LISTINGS: Record<string, Array<Record<string, unknown>>> = {
    '.': [project('c2dart_cli', 'c2dart/cli', '.'), project('loose_pkg', 'loose/pkg', '.')],
    'ws/agent': [project('agent_tool', 'ws/agent/agent_tool', 'ws/agent'), project('tom_core_kernel', 'ws/agent/tom_ai/core/kernel', 'ws/agent')],
    // The inner workspace lists a project the outer one lists too: it counts once.
    'ws/agent/tom_ai/deep': [project('deep_pkg', 'ws/agent/tom_ai/deep/pkg', 'ws/agent/tom_ai/deep'), project('tom_core_kernel', 'ws/agent/tom_ai/core/kernel', 'ws/agent/tom_ai/deep')],
    'ws/agent_testclone': [project('agent_tool', 'ws/agent_testclone/agent_tool', 'ws/agent_testclone')],
    'loose': [project('loose_pkg', 'loose/pkg', 'loose')],
};
const relOf = (root: string): string => path.relative(TREE, root).split(path.sep).join('/') || '.';

function treeSource(failing: Record<string, ProjectListing> = {}, listed: string[] = []): RepositorySource {
    return {
        root: () => TREE,
        readText: (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return undefined; } },
        isDirectory: (dir) => { try { return fs.statSync(dir).isDirectory(); } catch { return false; } },
        workspaceFolders: () => ['ws/agent'],
        readProjects: async (root) => {
            const rel = relOf(root);
            listed.push(rel);
            return failing[rel] ?? { ok: true, source: 'buildkit', binary: '/bin/buildkit', root, projects: TREE_LISTINGS[rel] as never };
        },
        nestedWorkspaces: (root) => findNestedWorkspaceRoots(root),
    };
}

describe('tomAi_listRepositories: workspaces (repos.yaml version 2)', () => {
    test('RETO-11: the composed view', async () => {
        const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'list-repositories-ws-')));
        try {
            const put = (rel: string, text: string): void => {
                fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
                fs.writeFileSync(path.join(root, rel), text);
            };
            fs.mkdirSync(path.join(root, 'wa', '.git'), { recursive: true });
            put('repos.yaml', [
                'version: 2',
                'root: {url: git@github.com:me/root.git, branch: main}',
                'repos:',
                '  - {path: wa, url: git@github.com:me/wa.git, kind: workspace, branch: main, description: "Workspace a."}',
                '  - {path: wc, url: git@github.com:me/wc.git, kind: workspace, branch: main}',
                '',
            ].join('\n'));
            put('wa/repos.yaml', [
                'version: 2',
                'workspace: {description: "Workspace a."}',
                'repos:',
                '  - {path: core, url: git@github.com:me/core.git, kind: code, branch: dev}',
                '  - {path: wc/x, url: git@github.com:me/x.git, kind: code, branch: main}',
                '',
            ].join('\n'));
            const src = source({ root: () => root, workspaceFolders: () => ['wa'] });
            const r = await run({}, src, 'workspaces');
            assert.equal(r.ok, true);
            assert.deepEqual(r.repositories.map((e: { path: string }) => e.path), ['wa', 'wa/core', 'wa/wc/x', 'wc']);
            assert.deepEqual(r.repositories[1], {
                path: 'wa/core', name: 'core', url: 'git@github.com:me/core.git', kind: 'code', branch: 'dev',
                cloned: false, workspaceFolder: 'wa', workspace: 'wa',
            });
            assert.equal(r.repositories[0].present, true);
            assert.equal(r.repositories[3].present, false, 'wc is not cloned here');
            assert.equal('workspace' in r.repositories[0], false, 'the root\'s own entry');
            assert.deepEqual((await run({ kind: 'workspace' }, src)).repositories.map((e: { path: string }) => e.path), ['wa', 'wc']);
            assert.deepEqual((await run({ under: 'wa' }, src)).repositories.map((e: { path: string }) => e.path), ['wa', 'wa/core', 'wa/wc/x']);

            put('wa/repos.yaml', 'version: 1\nworkspace: {description: x}\nrepos: []\n');
            const refused = await run({}, src);
            assert.deepEqual(refused.repositories.map((e: { path: string }) => e.path), ['wa', 'wc']);
            assert.deepEqual(refused.skipped, ['wa/repos.yaml: version: a workspace\'s file is version 2']);
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });
});

describe('tomAi_getWorkspaceInfo include repos: workspaces (wsview1)', () => {
    test('RETO-12: the composed view, an absent workspace marked and nothing below it', async () => {
        const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-info-ws-')));
        try {
            const put = (rel: string, text: string): void => {
                fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
                fs.writeFileSync(path.join(root, rel), text);
            };
            fs.mkdirSync(path.join(root, 'wa', '.git'), { recursive: true });
            put('repos.yaml', [
                'version: 2',
                'root: {url: git@github.com:me/root.git, branch: main}',
                'repos:',
                '  - {path: tools, url: git@github.com:me/tools.git, kind: code, branch: main}',
                '  - {path: wa, url: git@github.com:me/wa.git, kind: workspace, branch: main}',
                '  - {path: wc, url: git@github.com:me/wc.git, kind: workspace, branch: main}',
                '  - {path: wc/listed_here, url: git@github.com:me/lh.git, kind: code, branch: main}',
                '',
            ].join('\n'));
            put('wa/repos.yaml', 'version: 2\nworkspace: {description: A}\nrepos:\n  - {path: core, url: git@github.com:me/core.git, kind: code, branch: dev}\n');
            // wc is not cloned: a folder without .git, its own list on disk is not read.
            put('wc/repos.yaml', 'version: 2\nworkspace: {description: C}\nrepos:\n  - {path: hidden, url: git@github.com:me/h.git, kind: code, branch: main}\n');
            const snapshot = async () => ({ workspaceName: 'w', workspaceFile: null, workspaceFolders: [], questId: 'q', projects: [], projectsSource: null, git: null }) as never;
            const src = source({ root: () => root, workspaceFolders: () => ['.'] });
            const extras = { layout: () => null, workspaceFolders: () => null, quests: () => [], repos: () => workspaceRepos(src) };
            const repos = JSON.parse(await getWorkspaceInfoImpl({ source: { snapshot }, extras }, { include: ['repos'], includeGit: false })).repos;
            const rows = repos.repositories.map((e: Record<string, unknown>) => [e.path, e.kind, e.workspace ?? null, e.present ?? null]);
            assert.deepEqual(rows, [
                ['tools', 'code', null, null],
                ['wa', 'workspace', null, true],
                ['wa/core', 'code', 'wa', null],
                ['wc', 'workspace', null, false],
            ], 'the root and the present workspace; the absent one marked, with nothing below it (neither its own list nor the root\'s entry under it)');
            assert.equal(repos.count, 4);
            // tomAi_listRepositories reads the same view.
            const listed = await run({}, src);
            assert.deepEqual(listed.repositories.map((e: { path: string }) => e.path), ['tools', 'wa', 'wa/core', 'wc']);
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });
});

describe('tomAi_listRepositories: nested buildkit workspaces', () => {
    test('RETO-8: a nested workspace\'s projects land in their repositories', async () => {
        assert.deepEqual(findNestedWorkspaceRoots(TREE).map(relOf), ['loose', 'ws/agent', 'ws/agent/tom_ai/deep', 'ws/agent_testclone'],
            'every buildkit_master.yaml below the root, inside a nested one too; none in node_modules, a dot-folder or below a tom_skip.yaml');
        const listed: string[] = [];
        const r = await run({ includeProjects: true }, treeSource({}, listed), 'nested');
        assert.deepEqual(listed.sort(), ['.', 'ws/agent', 'ws/agent/tom_ai/deep'], 'the root and the nested workspaces inside a repository; no unmanaged clone, no loose folder');
        assert.deepEqual(r.projectRoots, ['.', 'ws/agent', 'ws/agent/tom_ai/deep']);
        assert.deepEqual(Object.fromEntries(r.repositories.map((e: { path: string; projects: string[] }) => [e.path, e.projects])), {
            'c2dart': ['c2dart_cli'],
            'ws/agent': ['agent_tool'],
            'ws/agent/tom_ai/core': ['tom_core_kernel'],
            'ws/agent/tom_ai/deep': ['deep_pkg'],
        }, 'the root\'s and the nested listings merged; a project listed twice counts once');
        assert.equal('projectsErrors' in r, false);
    });

    test('RETO-9: a failing listing is reported, the others still assign', async () => {
        const failed = await run({ includeProjects: true }, treeSource({ 'ws/agent/tom_ai/deep': { ok: false, error: 'buildkit failed in deep' } }), 'nested-failing');
        assert.equal(failed.ok, true);
        assert.deepEqual(failed.projectsErrors, [{ root: 'ws/agent/tom_ai/deep', error: 'buildkit failed in deep' }]);
        const byPath = Object.fromEntries(failed.repositories.map((e: { path: string; projects: string[] }) => [e.path, e.projects]));
        assert.deepEqual(byPath['ws/agent'], ['agent_tool']);
        assert.deepEqual(byPath['ws/agent/tom_ai/core'], ['tom_core_kernel'], 'the outer listing still gives it');
        assert.deepEqual(byPath['ws/agent/tom_ai/deep'], []);
        const rootFailed = await run({ includeProjects: true }, treeSource({ '.': { ok: false, error: 'no buildkit at the root' } }));
        assert.deepEqual(rootFailed.projectsErrors, [{ root: '.', error: 'no buildkit at the root' }]);
        assert.deepEqual(rootFailed.repositories.find((e: { path: string }) => e.path === 'ws/agent').projects, ['agent_tool'], 'the root failing hides no nested listing');
        const fallback: ProjectListing = {
            ok: true, source: 'javascript', root: abs('ws/agent'), projects: TREE_LISTINGS['ws/agent'] as never,
            fallback: { kind: 'notFound', reason: 'no buildkit', searched: [], hint: 'install it' },
        };
        const js = await run({ includeProjects: true }, treeSource({ 'ws/agent': fallback }));
        assert.deepEqual(js.projectsFallbacks, [{ root: 'ws/agent', kind: 'notFound', reason: 'no buildkit', searched: [], hint: 'install it' }], 'the fallback note per root');
        assert.deepEqual(js.repositories.find((e: { path: string }) => e.path === 'ws/agent').projects, ['agent_tool']);
    });

    test('RETO-10: tomAi_listProjects and tomAi_getWorkspaceInfo list the nested workspaces too', async () => {
        const binary = path.join(TREE, 'bin', 'buildkit');
        fs.mkdirSync(path.dirname(binary), { recursive: true });
        fs.writeFileSync(binary, '');
        const runner: BuildkitRunner = async (_binary, _args, cwd) => {
            const rel = relOf(cwd);
            if (rel === 'ws/agent/tom_ai/deep') { return { exitCode: 2, stdout: '', stderr: 'broken master' }; }
            return { exitCode: 0, stdout: JSON.stringify({ formatVersion: 1, tool: 'buildkit', root: cwd, count: TREE_LISTINGS[rel].length, projects: TREE_LISTINGS[rel] }), stderr: '' };
        };
        const options = {
            fresh: true, runner, extensionRoot: null, config: { executables: { buildkit: { '*': binary } } },
            jsLister: (root: string) => { if (relOf(root) === 'ws/agent/tom_ai/deep') { throw new Error('no project file'); } return { projects: [] }; },
        };
        try {
            const tree = await listWindowTreeProjects(TREE, treeSource(), options);
            assert.ok(tree.ok);
            assert.deepEqual(tree.projects.map((p) => p.path).sort(), ['c2dart/cli', 'loose/pkg', 'ws/agent/agent_tool', 'ws/agent/tom_ai/core/kernel'],
                'every listed workspace except the unmanaged clone; paths relative to the root; loose/pkg once');
            assert.deepEqual(tree.nested.map((n) => [relOf(n.root), n.ok]), [['loose', true], ['ws/agent', true], ['ws/agent/tom_ai/deep', false]]);
            const answer = JSON.parse(await listProjectsImpl({ readProjects: () => Promise.resolve(tree) }, {}));
            assert.equal(answer.count, 4);
            assert.deepEqual(answer.nested.map((n: { root: string }) => n.root), ['loose', 'ws/agent', 'ws/agent/tom_ai/deep']);
            assert.equal(answer.nested[1].count, 2);
            assert.match(answer.nested[2].error, /broken master[\s\S]*no project file/, 'a failing nested listing says why');
            const filtered = JSON.parse(await listProjectsImpl({ readProjects: () => Promise.resolve(tree) }, { under: 'ws/agent', compact: true }));
            assert.deepEqual(filtered.projects.map((p: { path: string }) => p.path).sort(), ['ws/agent/agent_tool', 'ws/agent/tom_ai/core/kernel'], 'the filters work on the rebased paths');
        } finally {
            clearProjectListingCache();
        }
        // The live wiring: both tools read the window's tree listing.
        const executors = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', 'tools', 'tool-executors.ts'), 'utf8');
        assert.match(executors, /const listing = await listWindowTreeProjects\(root, undefined, opts\.refreshProjects \? \{ fresh: true \} : \{\}\);/);
        assert.match(executors, /projectsNested = nestedListingSummary\(root, listing\.nested\)/);
        const chat = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', 'tools', 'chat-enhancement-tools.ts'), 'utf8');
        assert.match(chat, /return listWindowTreeProjects\(root, undefined, options\);/);
        assert.match(LIST_REPOSITORIES_TOOL_DEF.description, /nested buildkit workspace/);
        assert.match(LIST_PROJECTS_DESCRIPTION, /nested buildkit workspace/);
        assert.match(GET_WORKSPACE_INFO_TOOL.description, /projectsNested/);
    });
});
