/**
 * Setup New Workspace Folder (handlers/setupWorkspaceFolder-handler.ts): where the Agent State comes from, cloning a
 * whole workspace from its repos.yaml, continuing an interrupted setup (vscimpb204a; utils/workspaceClone.ts,
 * utils/setupProgress.ts). git runs for real against local bare repositories in a sandbox; the dialogs are answered
 * by a scripted UI.
 *
 *   SC-1 the Agent State of a new root: a clone of an Agent State repository (the template's _ai/ files left out,
 *        the workspace folder's _ai resolving through the root's into the clone); a link to a clone on this machine
 *        (relative; a junction on Windows when the symbolic link fails); a link into the folder itself refused
 *        (the step fails, the progress stays); the template's _ai as before when chosen or without the question
 *   SC-2 clone a workspace from its root repository: refused into a non-empty folder; the root cloned, the Agent
 *        State cloned from the list's `ai` entry (suggested), the repo-based quests offered and checked out (the
 *        ignore block written), the repositories preselected from the quests' records, a parent added before its
 *        child, an upstream detached at its pin, an on-demand entry left, the links made; nothing of the template
 *        written but what was asked for
 *   SC-3 clone a workspace from a repos.yaml with the template: the template's root part, the list copied, the
 *        Agent State the template's; no quest named: every entry without `hosts:` preselected
 *   SC-4 continuing: a failed clone keeps the progress (choices, steps done, the error); the next start offers it:
 *        closed, it stays; continued, no choice is asked again and only the steps not done run (a repository cloned
 *        before is reported present), then the progress is deleted; start over forgets it; a continued unpack asks
 *        only about files that differ from the template's
 *   SC-5 the pieces: repos.yaml read (entries it cannot use named), the selection, the clone order, the progress
 *        summary; the VS Code dialogs (continue / start over, the Agent State choice with the suggested URL)
 *   SC-6 a workspace (`kind: workspace`, repos.yaml version 2): offered as one entry; once cloned its own repos.yaml
 *        is read and its entries cloned in a second pass (a nested workspace in a third), an on-demand one left
 */

/* eslint-disable @typescript-eslint/naming-convention -- environment variables and template paths */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261204_vscimpb204a_sc-')));
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));

const quickPicks: unknown[][] = [];
const quickPickAnswers: unknown[] = [];
const inputAnswers: Array<string | undefined> = [];
const messageAnswers: Array<string | undefined> = [];
const stubbed = installVscodeStub({ workspaceFolders: [path.join(SANDBOX, 'none')] });
const win = stubbed.stub.window as Record<string, unknown>;
win.showQuickPick = async (...args: unknown[]) => { quickPicks.push(args); return quickPickAnswers.shift(); };
win.showInputBox = async () => inputAnswers.shift();
win.showInformationMessage = async () => messageAnswers.shift();

import {
    AI_SOURCE_ITEMS, CONTINUE_SETUP, START_OVER, TEMPLATE_ZIP, runSetupWorkspaceFolder, vscodeSetupUi, type SetupOutcome, type SetupUi,
} from '../setupWorkspaceFolder-handler.js';
import { commandRunner, type QuestRunners } from '../../utils/questCheckout.js';
import { readIgnoreBlock } from '../../utils/questRegistry.js';
import { SetupProgressStore, parseSetupProgress, setupProgressSummary, type SetupProgress } from '../../utils/setupProgress.js';
import { defaultRepositorySelection, entriesToClone, parseReposYaml, type AiSource, type CloneSource } from '../../utils/workspaceClone.js';
import type { ExistingFileChoice, SetupKind } from '../../utils/workspaceSetup.js';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { writeZip } = require(path.join(EXT, 'scripts', 'build-workspace-template.cjs')) as { writeZip(e: Array<{ path: string; data: Buffer }>): Buffer };

const ENV: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(SANDBOX, 'gitconfig'),
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'init.defaultBranch', GIT_CONFIG_VALUE_0: 'main',
};
const runners: QuestRunners = { git: commandRunner('git', ENV), gh: async () => { throw new Error('no gh here'); } };
const git = (args: string[], cwd: string): string => execFileSync('git', args, { cwd, encoding: 'utf8', env: ENV, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (file: string, text: string): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

let counter = 0;
const dir = (name: string): string => { const d = path.join(SANDBOX, `${name}-${++counter}`); fs.mkdirSync(d, { recursive: true }); return d; };

/** A bare repository with one commit per entry of `commits` (each a map of files), on `main`. Answers its path and the commits' SHAs. */
function seed(name: string, ...commits: Array<Record<string, string>>): { url: string; shas: string[] } {
    const bare = path.join(SANDBOX, 'remotes', `${name}-${++counter}.git`);
    fs.mkdirSync(bare, { recursive: true });
    git(['init', '-q', '--bare', '-b', 'main'], bare);
    const work = dir(`work-${name}`);
    git(['init', '-q', '-b', 'main'], work);
    const shas: string[] = [];
    for (const files of commits) {
        for (const [p, t] of Object.entries(files)) { put(path.join(work, p), t); }
        git(['add', '-A'], work);
        git(['commit', '-q', '-m', `commit ${shas.length + 1}`], work);
        shas.push(git(['rev-parse', 'HEAD'], work));
    }
    git(['push', '-q', bare, 'main'], work);
    return { url: bare, shas };
}

const TEMPLATE: Record<string, string> = {
    'root/.tom/tom_root.yaml': 'version: 1\n',
    'root/.tom/tom_vscode_extension.json': '{"bridge":{}}',
    'root/.tom/workspace_template.json': '{"version":2}\n',
    'root/CLAUDE.md': '@AGENTS.md\n',
    'root/AGENTS.md': '# Root\n',
    'root/_agent_guidelines/workspace_agents.md': '# Shared\n',
    'root/_ai/roles/default/role.md': 'role\n',
    'root/_ai/quests/tomai_introduction/overview.tomai_introduction.md': '# Intro\n',
    'workspace/.tom/': '',
    'workspace/CLAUDE.md': '@{{root}}/_agent_guidelines/workspace_agents.md\n@AGENTS.md\n',
    'workspace/AGENTS.md': '# Group\n',
};
function fakeExtension(): string {
    const ext = dir('ext');
    fs.mkdirSync(path.join(ext, 'resources'), { recursive: true });
    fs.writeFileSync(path.join(ext, TEMPLATE_ZIP), writeZip(Object.entries(TEMPLATE).map(([p, d]) => ({ path: p, data: Buffer.from(d) }))));
    return ext;
}

interface Script {
    kind?: SetupKind; name?: string; ai?: AiSource | 'closed'; clone?: CloneSource;
    quests?: (ids: string[], preselected: string[]) => string[] | undefined;
    repos?: (paths: string[], preselected: string[]) => string[] | undefined;
    resume?: 'continue' | 'startOver' | 'closed'; existing?: ExistingFileChoice[];
}
type ScriptedUi = SetupUi & { log: string[]; errors: string[]; asked: string[]; suggested: Array<{ url: string; branch?: string } | undefined>; quests: string[][]; repos: Array<{ paths: string[]; preselected: string[] }> };
function scriptedUi(folder: string | undefined, o: Script = {}): ScriptedUi {
    const existing = [...(o.existing ?? [])];
    const ui: ScriptedUi = {
        log: [], errors: [], asked: [], suggested: [], quests: [], repos: [],
        async askResume(p: SetupProgress) { ui.log.push(`resume? ${p.done.length}`); return o.resume === 'closed' ? undefined : o.resume ?? 'startOver'; },
        async askSetupKind() { ui.log.push('kind?'); return o.kind; },
        async askCloneSource() { ui.log.push('cloneSource?'); return o.clone; },
        async askWorkspaceName() { ui.log.push('name?'); return o.name; },
        async askAiSource(s) { ui.log.push('ai?'); ui.suggested.push(s); return o.ai === 'closed' ? undefined : o.ai ?? { kind: 'template' }; },
        async pickQuests(quests, pre) { ui.log.push('quests?'); ui.quests.push(quests.map((q) => q.id)); return o.quests ? o.quests(quests.map((q) => q.id), pre) : pre; },
        async pickRepositories(entries, pre) { ui.log.push('repos?'); ui.repos.push({ paths: entries.map((e) => e.path), preselected: pre }); return o.repos ? o.repos(entries.map((e) => e.path), pre) : pre; },
        async pickFolder() { ui.log.push('pick'); return folder; },
        async confirmNonEmpty() { ui.log.push('nonEmpty'); return true; },
        async askExisting(p: string) { ui.asked.push(p); return existing.shift() ?? 'cancel'; },
        async showReport() { ui.log.push('report'); },
        async showConfigNote() { ui.log.push('config'); },
        async askWhatToOpen() { ui.log.push('open?'); return 'stay'; },
        async showError(m: string) { ui.errors.push(m); },
    };
    return ui;
}
const done = (o: SetupOutcome): Extract<SetupOutcome, { status: 'done' }> => {
    assert.equal(o.status, 'done', JSON.stringify(o));
    return o as Extract<SetupOutcome, { status: 'done' }>;
};
const realpath = (p: string): string => fs.realpathSync(p);

// The Agent State repository: a folder quest, and a repo-based quest naming the repository it works on.
const RQ = seed('quest_rq', { 'overview.rq.md': '# rq\n', 'quest.yaml': 'type: repo\nrepositories:\n  - apps/lib\n' });
const AI = seed('tom_agent_state', {
    'quests/fq/overview.fq.md': '# fq\n',
    '.gitignore': 'queue/\n',
    'quest_repos/rq.quest.yaml': `type: repo\nurl: ${RQ.url}\nbranch: main\nrepositories:\n  - apps/lib\n`,
});
const APPS = seed('apps', { 'README.md': '# apps\n', '.gitignore': 'lib/\n_ai\n' });
const LIB = seed('lib', { 'README.md': '# lib\n' });
const UP = seed('upstream', { 'v.txt': '1\n' }, { 'v.txt': '2\n' });
const ONDEMAND = seed('ondemand', { 'README.md': '# on demand\n' });
const reposYaml = (o: { lib?: string } = {}): string => [
    'version: 1',
    'root: {url: git@example.com:me/root.git, branch: main}',
    'repos:',
    `  - {path: apps, url: ${APPS.url}, kind: code, branch: main}`,
    `  - {path: apps/lib, url: ${o.lib ?? LIB.url}, kind: code, branch: main}`,
    `  - {path: third/up, url: ${UP.url}, kind: upstream, pin: ${UP.shas[0]}}`,
    `  - {path: third/demand, url: ${ONDEMAND.url}, kind: code, branch: main, hosts: []}`,
    `  - {path: _ai, url: ${AI.url}, kind: ai, branch: main}`,
    'links:',
    '  - {path: apps/_ai, target: ../_ai}',
    '  - {path: missing/_ai, target: ../_ai}',
    '',
].join('\n');
const ROOT = seed('root', { 'repos.yaml': reposYaml(), 'AGENTS.md': '# My root\n', '.gitignore': '_ai\napps/\nthird/\n' });

describe('Setup New Workspace Folder: Agent State, clone, resume', () => {
    test('SCR-1: the Agent State of a new root', async () => {
        const ext = fakeExtension();
        // A clone of the Agent State repository: the template's _ai files left out.
        const root = dir('aiclone');
        const ui = scriptedUi(root, { kind: 'root', name: 'apps', ai: { kind: 'clone', url: AI.url } });
        const out = done(await runSetupWorkspaceFolder(ext, ui, { runners }));
        assert.deepEqual(ui.log, ['kind?', 'pick', 'name?', 'ai?', 'report', 'config', 'open?']);
        assert.deepEqual(ui.suggested, [undefined], 'a new root: nothing to suggest');
        assert.equal(git(['config', '--get', 'remote.origin.url'], path.join(root, '_ai')), AI.url);
        assert.ok(fs.existsSync(path.join(root, '_ai', 'quests', 'fq', 'overview.fq.md')));
        assert.ok(!fs.existsSync(path.join(root, '_ai', 'roles')), 'the template\'s _ai/ files are left out');
        assert.equal(git(['status', '--porcelain'], path.join(root, '_ai')), '', 'nothing written into the clone');
        assert.equal(realpath(path.join(root, 'apps', '_ai')), realpath(path.join(root, '_ai')));
        assert.match(out.agentState!, /cloned .* into _ai/);

        // A link to a clone on this machine.
        const clone = path.join(dir('existing'), '_ai');
        git(['clone', '-q', AI.url, clone], SANDBOX);
        const root2 = dir('ailink');
        const out2 = done(await runSetupWorkspaceFolder(ext, scriptedUi(root2, { kind: 'rootOnly', ai: { kind: 'link', target: clone } }), { runners }));
        assert.ok(fs.lstatSync(path.join(root2, '_ai')).isSymbolicLink());
        assert.equal(fs.readlinkSync(path.join(root2, '_ai')), path.relative(root2, clone), 'a relative link');
        assert.equal(realpath(path.join(root2, '_ai')), realpath(clone));
        assert.equal(git(['status', '--porcelain'], clone), '', 'nothing written into the linked clone');
        assert.ok(fs.existsSync(path.join(root2, 'AGENTS.md')), 'the rest of the root part is there');
        assert.match(out2.agentState!, /linked to/);

        // On Windows a junction when the symbolic link may not be made.
        const root3 = dir('aijunction');
        const calls: string[] = [];
        const symlink = (t: string, l: string, type?: string): void => {
            calls.push(type ?? '');
            if (type !== 'junction') { throw new Error('EPERM'); }
            fs.symlinkSync(t, l);
        };
        done(await runSetupWorkspaceFolder(ext, scriptedUi(root3, { kind: 'standalone', ai: { kind: 'link', target: clone } }), { runners, linkDeps: { symlink, platform: 'win32' } }));
        assert.deepEqual(calls, ['dir', 'junction']);
        assert.equal(fs.readlinkSync(path.join(root3, '_ai')), clone, 'the junction names the absolute folder');

        // A link into the folder itself is refused: the step fails, the progress stays.
        const root4 = dir('aiinside');
        fs.mkdirSync(path.join(root4, 'state'));
        const progressFile = path.join(dir('progress'), 'setup_progress.json');
        const ui4 = scriptedUi(root4, { kind: 'rootOnly', ai: { kind: 'link', target: path.join(root4, 'state') } });
        const out4 = await runSetupWorkspaceFolder(ext, ui4, { runners, progressFile });
        assert.equal(out4.status, 'failed');
        assert.match(ui4.errors[0], /stopped at agentState: .* lies inside/);
        assert.match(parseSetupProgress(fs.readFileSync(progressFile, 'utf8'))!.lastError!, /^agentState: /);
        assert.ok(!fs.existsSync(path.join(root4, 'AGENTS.md')), 'nothing unpacked after the failed step');

        // The template's _ai: as before.
        const root5 = dir('aitemplate');
        done(await runSetupWorkspaceFolder(ext, scriptedUi(root5, { kind: 'rootOnly', ai: { kind: 'template' } }), { runners }));
        assert.ok(fs.existsSync(path.join(root5, '_ai', 'roles', 'default', 'role.md')));
    });

    test('SCR-2: clone a workspace from its root repository', async () => {
        const ext = fakeExtension();
        // Not into a folder that holds something.
        const busy = dir('busy');
        put(path.join(busy, 'x.txt'), 'x');
        const refused = scriptedUi(busy, { kind: 'clone', clone: { from: 'url', url: ROOT.url } });
        const r0 = await runSetupWorkspaceFolder(ext, refused, { runners });
        assert.equal(r0.status, 'declined');
        assert.match(refused.errors[0], /is not empty/);

        const root = dir('cloned');
        const ui = scriptedUi(root, {
            kind: 'clone', clone: { from: 'url', url: ROOT.url }, ai: { kind: 'clone', url: AI.url, branch: 'main' },
            repos: (_paths, pre) => [...pre, 'third/up'],
        });
        const out = done(await runSetupWorkspaceFolder(ext, ui, { runners }));
        assert.deepEqual(ui.log, ['kind?', 'cloneSource?', 'pick', 'ai?', 'quests?', 'repos?', 'open?'], 'no report (nothing of the template), no configuration note (the root\'s own)');
        assert.deepEqual(ui.suggested, [{ url: AI.url, branch: 'main' }], 'the list\'s Agent State suggested');
        assert.equal(git(['config', '--get', 'remote.origin.url'], root), ROOT.url);
        assert.equal(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8'), '# My root\n', 'the root\'s own files, not the template\'s');
        assert.ok(!fs.existsSync(path.join(root, '_agent_guidelines')));
        // The quests: offered, checked out, the ignore block written.
        assert.deepEqual(ui.quests, [['rq']]);
        assert.deepEqual(out.quests, ['rq']);
        assert.equal(git(['config', '--get', 'remote.origin.url'], path.join(root, '_ai', 'quests', 'rq')), RQ.url);
        assert.ok(readIgnoreBlock(fs.readFileSync(path.join(root, '_ai', '.gitignore'), 'utf8'))!.includes('quests/rq/'));
        // The repositories: preselected from the quest's record, every entry but the Agent State offered.
        assert.deepEqual(ui.repos, [{ paths: ['apps', 'apps/lib', 'third/up', 'third/demand'], preselected: ['apps/lib'] }]);
        assert.deepEqual(out.repositories, [
            { path: 'apps', state: 'cloned' }, { path: 'apps/lib', state: 'cloned' }, { path: 'third/up', state: 'cloned' },
        ], 'the parent added and cloned before its child');
        assert.equal(git(['rev-parse', '--abbrev-ref', 'HEAD'], path.join(root, 'apps', 'lib')), 'main');
        assert.equal(git(['rev-parse', 'HEAD'], path.join(root, 'third', 'up')), UP.shas[0], 'the upstream at its pin');
        assert.equal(git(['rev-parse', '--abbrev-ref', 'HEAD'], path.join(root, 'third', 'up')), 'HEAD', 'detached');
        assert.ok(!fs.existsSync(path.join(root, 'third', 'demand')), 'the on-demand entry not chosen');
        // The links: the workspace folder's _ai; one whose folder is not there is reported.
        assert.deepEqual(out.links, [{ path: 'apps/_ai', kind: 'symlink' }, { path: 'missing/_ai', kind: 'noFolder' }]);
        assert.equal(realpath(path.join(root, 'apps', '_ai')), realpath(path.join(root, '_ai')));
        assert.equal(git(['status', '--porcelain'], root), '', 'the root clone is clean');
    });

    test('SCR-3: clone a workspace from a repos.yaml with the template', async () => {
        const ext = fakeExtension();
        const list = path.join(dir('list'), 'repos.yaml');
        put(list, reposYaml());
        const root = dir('fromfile');
        const ui = scriptedUi(root, { kind: 'clone', clone: { from: 'file', file: list }, ai: { kind: 'template' } });
        const out = done(await runSetupWorkspaceFolder(ext, ui, { runners }));
        assert.deepEqual(ui.log, ['kind?', 'cloneSource?', 'pick', 'ai?', 'report', 'repos?', 'config', 'open?'], 'no quest to offer: the template\'s _ai has none');
        assert.equal(fs.readFileSync(path.join(root, 'repos.yaml'), 'utf8'), reposYaml());
        assert.ok(fs.existsSync(path.join(root, '.tom', 'tom_root.yaml')) && fs.existsSync(path.join(root, '_ai', 'roles', 'default', 'role.md')));
        assert.deepEqual(ui.repos[0].preselected, ['apps', 'apps/lib', 'third/up'], 'no quest names one: every entry without hosts');
        assert.deepEqual(out.repositories!.map((r) => r.path), ['apps', 'apps/lib', 'third/up']);
        assert.deepEqual(out.quests, []);
    });

    test('SCR-4: continuing an interrupted setup', async () => {
        const ext = fakeExtension();
        // The list names a repository that is not there yet: the clone fails at it.
        const missing = path.join(SANDBOX, 'remotes', 'lib-later.git');
        const root0 = seed('root-later', { 'repos.yaml': reposYaml({ lib: missing }), '.gitignore': '_ai\napps/\nthird/\n' });
        const root = dir('resume');
        const progressFile = path.join(dir('progress'), 'setup_progress.json');
        const first = scriptedUi(root, { kind: 'clone', clone: { from: 'url', url: root0.url }, ai: { kind: 'clone', url: AI.url }, quests: () => [] });
        const out1 = await runSetupWorkspaceFolder(ext, first, { runners, progressFile });
        assert.equal(out1.status, 'failed');
        assert.equal((out1 as { step: string }).step, 'repo:apps/lib');
        const kept = parseSetupProgress(fs.readFileSync(progressFile, 'utf8'))!;
        assert.equal(kept.choices.kind, 'clone');
        assert.equal(kept.choices.folder, root);
        assert.deepEqual(kept.choices.quests, []);
        assert.deepEqual(kept.choices.repos, ['apps', 'apps/lib', 'third/up'], 'no quest chosen: every entry without hosts');
        assert.deepEqual(kept.done, ['rootClone', 'agentState', 'repo:apps']);
        assert.match(kept.lastError!, /^repo:apps\/lib: /);
        assert.match(setupProgressSummary(kept).join('\n'), /Setup: a clone of a workspace[\s\S]*Stopped at: repo:apps\/lib/);

        // The question closed: the progress stays.
        const closed = scriptedUi(root, { resume: 'closed' });
        assert.deepEqual(await runSetupWorkspaceFolder(ext, closed, { runners, progressFile }), { status: 'noFolder' });
        assert.deepEqual(closed.log, ['resume? 3']);
        assert.ok(fs.existsSync(progressFile));

        // The cause fixed, continued: no choice asked again, only the steps not done.
        fs.cpSync(LIB.url, missing, { recursive: true });
        const second = scriptedUi(undefined, { resume: 'continue' });
        const out2 = done(await runSetupWorkspaceFolder(ext, second, { runners, progressFile }));
        assert.deepEqual(second.log, ['resume? 3', 'open?']);
        assert.equal(out2.resumed, true);
        assert.deepEqual(out2.repositories, [{ path: 'apps', state: 'present' }, { path: 'apps/lib', state: 'cloned' }, { path: 'third/up', state: 'cloned' }], 'apps was done before');
        assert.ok(fs.existsSync(path.join(root, 'apps', 'lib', 'README.md')));
        assert.ok(!fs.existsSync(progressFile), 'done: forgotten');

        // Start over: the earlier progress is forgotten, the setup asks from the start.
        const store = new SetupProgressStore(progressFile);
        store.begin();
        store.choose('kind', 'rootOnly');
        const fresh = dir('fresh');
        const over = scriptedUi(fresh, { resume: 'startOver', kind: 'rootOnly' });
        done(await runSetupWorkspaceFolder(ext, over, { runners, progressFile }));
        assert.deepEqual(over.log.slice(0, 3), ['resume? 0', 'kind?', 'pick']);
        assert.ok(!fs.existsSync(progressFile));

        // A dialog closed: the setup ended on purpose, nothing to continue.
        done(await runSetupWorkspaceFolder(ext, scriptedUi(dir('x'), { kind: 'rootOnly' }), { runners, progressFile }));
        const gone = await runSetupWorkspaceFolder(ext, scriptedUi(dir('y'), { kind: 'rootOnly', ai: 'closed' }), { runners, progressFile });
        assert.equal(gone.status, 'declined');
        assert.ok(!fs.existsSync(progressFile));

        // An unpack interrupted: continued, only the files that differ from the template's are asked about.
        const half = dir('halfroot');
        put(path.join(half, 'AGENTS.md'), '# Root\n');
        put(path.join(half, 'CLAUDE.md'), '# changed by the user meanwhile\n');
        const store2 = new SetupProgressStore(progressFile);
        store2.begin();
        store2.choose('kind', 'root');
        store2.choose('folder', half);
        store2.choose('workspaceName', 'apps');
        store2.choose('ai', { kind: 'template' });
        const cont = scriptedUi(undefined, { resume: 'continue', existing: ['skip'] });
        done(await runSetupWorkspaceFolder(ext, cont, { runners, progressFile }));
        assert.deepEqual(cont.asked, ['CLAUDE.md'], 'AGENTS.md is the template\'s already: not asked');
        assert.equal(fs.readFileSync(path.join(half, 'CLAUDE.md'), 'utf8'), '# changed by the user meanwhile\n');
        assert.equal(realpath(path.join(half, 'apps', '_ai')), realpath(path.join(half, '_ai')));
    });

    test('SCR-5: the pieces and the VS Code dialogs', async () => {
        const m = parseReposYaml([
            'version: 1', 'repos:',
            '  - {path: a, url: u, kind: code, branch: main}',
            '  - {path: a/b/c, url: u, kind: code, branch: main}',
            '  - {path: a/b, url: u, kind: fork, branch: tom/x}',
            '  - {path: ../out, url: u, kind: code, branch: main}',
            '  - {path: up, url: u, kind: upstream}',
            '  - {path: nob, url: u, kind: code}',
            '  - {path: s, url: u, kind: code, branch: main, hosts: [mbp]}',
            'links:', '  - {path: a/_ai, target: ../_ai}', '  - {path: /abs, target: x}',
        ].join('\n'));
        assert.deepEqual(m.repos.map((r) => r.path), ['a', 'a/b/c', 'a/b', 's']);
        assert.deepEqual(m.problems, [
            'repos[3] (../out): the path must stay inside the root', 'repos[4] (up): an upstream needs its pin', 'repos[5] (nob): needs its branch',
            'links[1]: needs a path inside the root and a target',
        ]);
        assert.deepEqual(defaultRepositorySelection(m, ['a/b/c', 'nope', '.']), ['a/b/c']);
        assert.deepEqual(defaultRepositorySelection(m, []), ['a', 'a/b/c', 'a/b'], 'no quest names one: every entry without hosts');
        assert.deepEqual(entriesToClone(m, ['a/b/c']).map((r) => r.path), ['a', 'a/b', 'a/b/c']);
        assert.throws(() => parseReposYaml('version: 1\n'), /no `repos:` list/);

        const ui = vscodeSetupUi();
        const progress: SetupProgress = { version: 1, startedAt: '', updatedAt: 't', choices: { kind: 'root', folder: '/r' }, done: ['unpack:.'] };
        messageAnswers.push(CONTINUE_SETUP, START_OVER, undefined);
        assert.equal(await ui.askResume!(progress), 'continue');
        assert.equal(await ui.askResume!(progress), 'startOver');
        assert.equal(await ui.askResume!(progress), undefined, 'closed');
        quickPickAnswers.push({ source: 'clone' });
        inputAnswers.push(' git@x:me/state.git ');
        assert.deepEqual(await ui.askAiSource!({ url: 'git@x:me/state.git', branch: 'main' }), { kind: 'clone', url: 'git@x:me/state.git', branch: 'main' });
        assert.deepEqual((quickPicks.at(-1)![0] as Array<{ label: string }>).map((i) => i.label), AI_SOURCE_ITEMS.map((i) => i.label));
        quickPickAnswers.push({ source: 'template' });
        assert.deepEqual(await ui.askAiSource!(), { kind: 'template' });
        quickPickAnswers.push(undefined);
        assert.equal(await ui.askAiSource!(), undefined);
    });

    test('SCR-6: a workspace is cloned, then the entries of its own repos.yaml', async () => {
        const ext = fakeExtension();
        const DEEP = seed('deep', { 'README.md': '# deep\n' });
        const INNER = seed('inner', {
            'repos.yaml': `version: 2\nworkspace: {description: "nested"}\nrepos:\n  - {path: deep, url: ${DEEP.url}, kind: code, branch: main}\n`,
        });
        const WS = seed('wsx', {
            'repos.yaml': [
                'version: 2',
                'workspace: {description: "a workspace"}',
                'repos:',
                `  - {path: lib, url: ${LIB.url}, kind: code, branch: main}`,
                `  - {path: inner, url: ${INNER.url}, kind: workspace, branch: main}`,
                `  - {path: demand, url: ${ONDEMAND.url}, kind: code, branch: main, hosts: []}`,
                '',
            ].join('\n'),
        });
        const WSROOT = seed('wsroot', {
            'repos.yaml': [
                'version: 2',
                'root: {url: git@example.com:me/root.git, branch: main}',
                'repos:',
                `  - {path: wsx, url: ${WS.url}, kind: workspace, branch: main}`,
                `  - {path: _ai, url: ${AI.url}, kind: ai, branch: main}`,
                '',
            ].join('\n'),
        });
        const root = dir('wsclone');
        const ui = scriptedUi(root, { kind: 'clone', clone: { from: 'url', url: WSROOT.url }, ai: { kind: 'clone', url: AI.url } });
        const out = done(await runSetupWorkspaceFolder(ext, ui, { runners }));
        assert.deepEqual(ui.repos, [{ paths: ['wsx'], preselected: ['wsx'] }], 'the workspace offered as one entry');
        assert.deepEqual(out.repositories, [
            { path: 'wsx', state: 'cloned' }, { path: 'wsx/inner', state: 'cloned' }, { path: 'wsx/lib', state: 'cloned' },
            { path: 'wsx/inner/deep', state: 'cloned' },
        ], 'pass by pass; the on-demand entry left');
        assert.equal(git(['config', '--get', 'remote.origin.url'], path.join(root, 'wsx', 'inner', 'deep')), DEEP.url);
        assert.ok(!fs.existsSync(path.join(root, 'wsx', 'demand')));
    });
});
