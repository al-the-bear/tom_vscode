/**
 * The composed view of repos.yaml version 2 (utils/reposCompose.ts) and what the setup clone takes of a workspace
 * (utils/workspaceClone.ts readComposedRepos, expandChosen, defaultRepositorySelection). A sandbox tree, no git: a
 * folder with a `.git` folder is a checkout.
 *
 *   RC-1 the root's file and the file of every cloned workspace, nested ones included, paths prefixed, each row
 *        with its workspace; links and unmanaged prefixed too
 *   RC-2 a workspace not cloned: its own entry, present false, nothing below it (whichever file names it)
 *   RC-3 problems named, the rest read: an entry in two files; a workspace's file with root:, or of version 1; a
 *        workspace entry with hosts; a row without a path; a missing root file throws `missing`
 *   RC-4 the clone's view (readComposedRepos) and what a chosen workspace brings (expandChosen): its entries without
 *        hosts, nested workspaces in turn; only those the quests name when they name any inside it; a quest's
 *        repository inside a workspace preselects the workspace (defaultRepositorySelection)
 */

import { describe, test, after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { composeRepos } from '../reposCompose.js';
import { defaultRepositorySelection, expandChosen, readComposedRepos } from '../workspaceClone.js';

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'repos-compose-')));
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));

const U = 'git@example.org:o';
const put = (rel: string, text: string): void => {
    const f = path.join(ROOT, ...rel.split('/'));
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
};
const checkout = (rel: string): void => { fs.mkdirSync(path.join(ROOT, ...rel.split('/'), '.git'), { recursive: true }); };

const ROOT_FILE = [
    'version: 2',
    `root: {url: "${U}/root.git", branch: main}`,
    'repos:',
    `  - {path: tools, url: "${U}/tools.git", kind: code, branch: main}`,
    `  - {path: wa, url: "${U}/wa.git", kind: workspace, branch: main}`,
    `  - {path: wc, url: "${U}/wc.git", kind: workspace, branch: main}`,
    `  - {path: wc/below, url: "${U}/below.git", kind: code, branch: main}`,
    'links:',
    '  - {path: wa_link, target: wa}',
    '',
].join('\n');
const WA_FILE = [
    'version: 2',
    'workspace: {description: "workspace a"}',
    'repos:',
    `  - {path: pkg/one, url: "${U}/one.git", kind: code, branch: main}`,
    `  - {path: pkg/later, url: "${U}/later.git", kind: code, branch: main, hosts: []}`,
    `  - {path: inner, url: "${U}/inner.git", kind: workspace, branch: main}`,
    'links:',
    '  - {path: _ai, target: ../shared}',
    'unmanaged:',
    '  - {path: scratch, notes: "a tool\'s own clone"}',
    '',
].join('\n');
const INNER_FILE = `version: 2\nworkspace: {description: "nested"}\nrepos:\n  - {path: deep, url: "${U}/deep.git", kind: code, branch: dev}\n`;

const fsSource = {
    readText: (f: string): string | undefined => { try { return fs.readFileSync(f, 'utf8'); } catch { return undefined; } },
    isCheckout: (d: string): boolean => fs.existsSync(path.join(d, '.git')),
};

function tree(): void {
    fs.rmSync(ROOT, { recursive: true, force: true });
    fs.mkdirSync(ROOT, { recursive: true });
    checkout('wa');
    checkout('wa/inner');
    put('repos.yaml', ROOT_FILE);
    put('wa/repos.yaml', WA_FILE);
    put('wa/inner/repos.yaml', INNER_FILE);
}

describe('repos.yaml version 2: the composed view', () => {
    test('RC-1: the composed paths, links and unmanaged', () => {
        tree();
        const c = composeRepos(ROOT, fsSource);
        assert.deepEqual(c.problems, []);
        assert.deepEqual(c.entries.map((e) => [e.path, e.workspace]), [
            ['tools', ''], ['wa', ''], ['wa/pkg/one', 'wa'], ['wa/pkg/later', 'wa'], ['wa/inner', 'wa'], ['wa/inner/deep', 'wa/inner'], ['wc', ''],
        ]);
        assert.equal(c.entries.find((e) => e.path === 'wa/inner/deep')!.record.branch, 'dev');
        assert.deepEqual(c.links.map((l) => l.path), ['wa/_ai', 'wa_link'], 'a workspace\'s list is read where its entry stands, before the root\'s links');
        assert.deepEqual(c.unmanaged.map((u) => u.path), ['wa/scratch']);
        assert.equal(c.root?.branch, 'main');
    });

    test('RC-2: an absent workspace: its own entry, nothing below it', () => {
        tree();
        const c = composeRepos(ROOT, fsSource);
        assert.equal(c.entries.find((e) => e.path === 'wc')!.present, false);
        assert.ok(!c.entries.some((e) => e.path.startsWith('wc/')));
        assert.ok(c.entries.filter((e) => e.path !== 'wc').every((e) => e.present));
    });

    test('RC-3: problems are named, the rest is read', () => {
        tree();
        put('repos.yaml', ROOT_FILE.replace('repos:\n', `repos:\n  - {path: wa/pkg/one, url: "${U}/one.git", kind: code, branch: main}\n  - {kind: code}\n`));
        put('wa/inner/repos.yaml', `${INNER_FILE}root: {url: x, branch: main}\n`);
        const c = composeRepos(ROOT, fsSource);
        assert.deepEqual(c.problems, [
            'repos[1]: needs path, url and kind',
            'wa/pkg/one: listed in two files (repos.yaml and wa/repos.yaml)',
            'wa/inner/repos.yaml: root: a workspace\'s file has `workspace:` instead',
        ]);
        assert.ok(c.entries.some((e) => e.path === 'tools'), 'the rest is read');
        assert.ok(!c.entries.some((e) => e.path === 'wa/inner/deep'), 'a refused file contributes nothing');

        put('wa/inner/repos.yaml', INNER_FILE.replace('version: 2', 'version: 1'));
        put('repos.yaml', ROOT_FILE.replace('kind: workspace, branch: main}\n  - {path: wc', 'kind: workspace, branch: main, hosts: [mbp]}\n  - {path: wc'));
        assert.deepEqual(composeRepos(ROOT, fsSource).problems, [
            'repos.yaml: wa: a workspace has no hosts (presence decides)',
            'wa/inner/repos.yaml: version: a workspace\'s file is version 2',
        ]);
        fs.rmSync(path.join(ROOT, 'repos.yaml'));
        assert.throws(() => composeRepos(ROOT, fsSource), (e: Error & { missing?: boolean }) => e.missing === true);
    });

    test('RC-4: the clone takes what a chosen workspace brings', () => {
        tree();
        const m = readComposedRepos(ROOT);
        assert.deepEqual(m.problems, []);
        assert.equal(m.repos.find((r) => r.path === 'wa/inner/deep')!.workspace, 'wa/inner');
        assert.deepEqual(m.links, [{ path: 'wa/_ai', target: '../shared' }, { path: 'wa_link', target: 'wa' }]);
        // Nothing named inside wa: its entries without hosts, the nested workspace's in turn.
        assert.deepEqual(expandChosen(m, ['wa'], []).sort(), ['wa', 'wa/inner', 'wa/inner/deep', 'wa/pkg/one']);
        // A quest names one repository inside wa: only that one (and the workspace holding it).
        assert.deepEqual(expandChosen(m, ['wa'], ['wa/inner/deep']).sort(), ['wa', 'wa/inner', 'wa/inner/deep']);
        assert.deepEqual(expandChosen(m, ['tools'], []), ['tools'], 'a workspace not chosen brings nothing');
        // The first selection, from the root's file only: a quest's repository inside a workspace selects the workspace.
        const rootOnly = readComposedRepos(ROOT);
        rootOnly.repos = rootOnly.repos.filter((r) => !r.workspace);
        assert.deepEqual(defaultRepositorySelection(rootOnly, ['wa/inner/deep', 'tools']), ['tools', 'wa']);
        assert.deepEqual(defaultRepositorySelection(rootOnly, ['nowhere/x']), ['tools', 'wa', 'wc'], 'no named one known: every entry without hosts');
    });
});
