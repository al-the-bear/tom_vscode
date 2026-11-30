/**
 * @TOM INFO › QUEST MANAGEMENT (handlers/questManagement-handler.ts, media/questManagement), on a fixture `_ai`
 * with a folder quest, a single-quest repo (a clone of a local bare repository) and a multi-quest repo (a worktree
 * of the bare clone `_ai/.quest-repos/quests.git`, branch `quest/mq`).
 *
 *   QM-1 the state: without quests.yaml every folder unregistered, with one finding offering to register them all;
 *        with it every quest with pick, type, repository, branch and state here; the findings with their fix labels
 *   QM-2 the details: setup, state, the top-level files; an unknown id has none
 *   QM-3 the actions: pick / unpick (the list made from every quest), All quests, a fix applied (looked up again;
 *        a stale one refused); no _ai / no workspace refused
 *   QM-4 the page: the rows with their badges, select all, Pick posts the selected ids, a fix button posts its
 *        finding, a click on a row asks its details and shows them, the filter
 *   QM-5 the wiring: the view in @TOM INFO, the command (the former AI Workspace Quests command gone), the
 *        Extension Tools entry, registered at activation, the old editor's files gone
 */

/* eslint-disable @typescript-eslint/naming-convention -- file names as keys */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { JSDOM } from 'jsdom';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const stubbed = installVscodeStub({ workspaceFolders: [os.tmpdir()] });

import { questDetails, questManagementAction, questManagementState, type QuestManagementDeps } from '../questManagement-handler.js';
import { defaultGitRunner } from '../../utils/aiMergeDriverSetup.js';
import { defaultQuestRunners } from '../../utils/questCheckout.js';
import { EXTENSION_TOOLS } from '../../utils/extensionToolsCatalog.js';
import { questFolder, questRepoBareClone, readQuestPicks, readQuestRegistry, writeQuestRegistry } from '../../utils/questRegistry.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'quest-management-')));
after(() => { stubbed.restore(); fs.rmSync(SANDBOX, { recursive: true, force: true }); });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const git = (args: string[], cwd: string): string =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'init.defaultBranch=main', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const put = (file: string, text: string): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

function bareRepo(name: string, branch: string, files: Record<string, string>): string {
    const bare = path.join(SANDBOX, 'remotes', `${name}.git`);
    fs.mkdirSync(bare, { recursive: true });
    git(['init', '--bare', '-q'], bare);
    const work = path.join(SANDBOX, 'seed', name);
    fs.mkdirSync(work, { recursive: true });
    git(['init', '-q'], work);
    git(['checkout', '-q', '-b', branch], work);
    for (const [f, t] of Object.entries(files)) { put(path.join(work, f), t); }
    git(['add', '-A'], work);
    git(['commit', '-q', '-m', 'seed'], work);
    git(['push', '-q', bare, `${branch}:${branch}`], work);
    return bare;
}

const WS = path.join(SANDBOX, 'tom_agent_container');
const AI = path.join(WS, '_ai');
put(path.join(AI, 'quests', 'fq', 'overview.fq.md'), '# fq\n');
put(path.join(AI, 'quests', 'fq', 'short_description.fq.md'), '# Fq\n\nThe folder quest.\n');
put(path.join(AI, '.gitignore'), 'queue/\n');
const RQ_URL = bareRepo('rq', 'main', { 'overview.rq.md': '# rq\n' });
git(['clone', '-q', RQ_URL, questFolder(AI, 'rq')], SANDBOX);
const MQ_URL = bareRepo('quests', 'quest/mq', { 'overview.mq.md': '# mq\n' });
fs.mkdirSync(path.dirname(questRepoBareClone(AI, 'quests')), { recursive: true });
git(['clone', '-q', '--bare', MQ_URL, questRepoBareClone(AI, 'quests')], SANDBOX);
// A bare clone keeps no remote-tracking refs: the fetch refspec and the branch's upstream give the worktree its ahead / behind.
git(['config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*'], questRepoBareClone(AI, 'quests'));
git(['fetch', '-q', 'origin'], questRepoBareClone(AI, 'quests'));
git(['worktree', 'add', '-q', questFolder(AI, 'mq'), 'quest/mq'], questRepoBareClone(AI, 'quests'));
git(['branch', '-q', '--set-upstream-to=origin/quest/mq', 'quest/mq'], questFolder(AI, 'mq'));

const deps: QuestManagementDeps = {
    aiRoot: () => AI,
    workspace: () => 'tom_agent_container',
    workspaceRoot: () => WS,
    shortDescription: (q) => (q === 'fq' ? 'The folder quest.' : undefined),
    git: defaultGitRunner,
    runners: defaultQuestRunners,
};
const register = (): void => { writeQuestRegistry(AI, {
    quests: [{ id: 'fq', type: 'folder' }, { id: 'rq', type: 'repo', url: RQ_URL, branch: 'main' }, { id: 'mq', type: 'multi', repo: 'quests' }],
    repos: { quests: { url: MQ_URL } },
}); };

describe('QUEST MANAGEMENT', () => {
    test('QM-1: the state', () => {
        const before = questManagementState(deps);
        assert.equal(before.registryExists, false);
        assert.deepEqual(before.quests.map((q) => [q.id, q.type, q.registered]), [['fq', 'folder', false], ['mq', 'folder', false], ['rq', 'folder', false]]);
        assert.deepEqual(before.findings.map((f) => [f.kind, f.fixLabels.map((l) => l.label)]), [
            ['noRegistry', ['Register all unregistered folders']], ['unregisteredCheckout', ['Register as multi-quest repo', 'Delete the folder…']], ['unregisteredCheckout', ['Register as single-quest repo', 'Delete the folder…']],
        ]);

        register();
        const s = questManagementState(deps);
        assert.equal(s.available, true);
        assert.equal(s.registryFile, '_ai/quests.yaml');
        assert.equal(s.pickFile, '_ai/workspaces/tom_agent_container.yaml');
        assert.equal(s.listed, false);
        assert.deepEqual(s.quests.map((q) => [q.id, q.type, q.registered, q.picked, q.url ?? '', q.branch ?? '', q.repo ?? '', q.state.kind]), [
            ['fq', 'folder', true, true, '', '', '', 'here'],
            ['mq', 'multi', true, true, MQ_URL, 'quest/mq', 'quests', 'clean'],
            ['rq', 'repo', true, true, RQ_URL, 'main', '', 'clean'],
        ]);
        assert.equal(s.quests[0].shortDescription, 'The folder quest.');
        assert.deepEqual(s.findings.map((f) => [f.kind, f.fixLabels.map((l) => l.label)]), [['ignoreBlock', ['Rewrite the ignore block']]]);
        assert.deepEqual(questManagementState({ ...deps, aiRoot: () => undefined }), { available: false, reason: 'This window has no _ai folder.', quests: [], findings: [] });
    });

    test('QM-2: the details', () => {
        register();
        const d = questDetails(deps, 'rq')!;
        assert.deepEqual([d.id, d.folder, d.registered, d.url, d.branch, d.state.kind, d.state.branch], ['rq', '_ai/quests/rq', true, RQ_URL, 'main', 'clean', 'main']);
        assert.deepEqual(d.files, ['overview.rq.md']);
        assert.deepEqual(questDetails(deps, 'fq')!.files, ['overview.fq.md', 'short_description.fq.md']);
        assert.equal(questDetails(deps, 'nope'), undefined);
    });

    test('QM-3: the actions', () => {
        register();
        assert.deepEqual(questManagementAction(deps, { type: 'unpick', ids: ['rq'] }), { message: 'Unpicked rq: tom_agent_container picks 2 quests.' });
        assert.deepEqual(readQuestPicks(AI, 'tom_agent_container', []).picked, ['fq', 'mq']);
        assert.equal(questManagementState(deps).quests.find((q) => q.id === 'rq')!.picked, false);
        assert.deepEqual(questManagementAction(deps, { type: 'pick', ids: ['rq', 'nosuch'] }), { message: 'Picked rq: tom_agent_container picks 3 quests.' });
        assert.deepEqual(questManagementAction(deps, { type: 'pick', ids: [] }), { error: 'Select the quests first.' });
        assert.deepEqual(questManagementAction(deps, { type: 'allQuests' }), { message: 'tom_agent_container has every quest (no pick list).' });
        assert.equal(readQuestPicks(AI, 'tom_agent_container', []).listed, false);
        assert.deepEqual(questManagementAction(deps, { type: 'fix', kind: 'ignoreBlock', fix: 'rewriteIgnore' }), { message: 'Rewrote the generated block of _ai/.gitignore.' });
        assert.deepEqual(questManagementAction(deps, { type: 'fix', kind: 'ignoreBlock', fix: 'rewriteIgnore' }), { error: 'That finding is gone or has no such fix any more: the check ran again.' });
        assert.deepEqual(questManagementState(deps).findings, [], 'clean');
        assert.deepEqual(questManagementAction({ ...deps, workspace: () => undefined }, { type: 'pick', ids: ['fq'] }), { error: 'This window has no workspace folder: nothing to pick for.' });
        assert.deepEqual(questManagementAction({ ...deps, aiRoot: () => undefined }, { type: 'allQuests' }), { error: 'This window has no _ai folder.' });
        assert.equal(readQuestRegistry(AI).problems.length, 0);
    });

    test('QM-4: the page', () => {
        register();
        const read = (f: string): string => fs.readFileSync(path.join(EXT, 'media', 'questManagement', f), 'utf8');
        const html = read('index.html').replace(/<script[\s\S]*?<\/script>/g, '').replace(/\{\{[a-zA-Z]+\}\}/g, '');
        const w = new JSDOM(html, { runScripts: 'outside-only' }).window as Json;
        const posted: Json[] = [];
        w.acquireVsCodeApi = () => ({ postMessage: (m: Json) => posted.push(JSON.parse(JSON.stringify(m))), setState: () => undefined, getState: () => ({}) });
        w.__INIT__ = {};
        w.eval(read('main.js'));
        assert.deepEqual(posted, [{ type: 'ready' }]);
        const send = (data: Json): void => { w.dispatchEvent(new w.MessageEvent('message', { data })); };
        // Make the ignore block stale again so a finding shows.
        fs.writeFileSync(path.join(AI, '.gitignore'), 'queue/\n');
        send({ type: 'state', state: questManagementState(deps) });
        const rows = (): Json[] => [...w.document.querySelectorAll('.row')];
        assert.deepEqual(rows().map((r) => r.getAttribute('data-id')), ['fq', 'mq', 'rq']);
        assert.deepEqual(rows().map((r) => r.querySelector('.badge.type-folder, .badge.type-repo, .badge.type-multi').textContent), ['folder', 'multi', 'repo']);
        assert.deepEqual(rows().map((r) => r.querySelectorAll('.badge')[1].textContent), ['here', 'clean', 'clean']);
        assert.match(w.document.getElementById('list').textContent, /tom_agent_container has every quest \(no pick list\)/);
        // A fix button posts its finding.
        const fix = w.document.querySelector('button[data-fix="rewriteIgnore"]');
        assert.ok(fix);
        fix.click();
        assert.deepEqual(posted.at(-1), { type: 'fix', kind: 'ignoreBlock', fix: 'rewriteIgnore' });
        // Select all, then Pick posts every id; one unticked, Unpick posts the rest.
        const all = w.document.getElementById('selectAll');
        all.checked = true;
        all.dispatchEvent(new w.Event('change'));
        w.document.querySelector('button[data-action="pick"]').click();
        assert.deepEqual(posted.at(-1), { type: 'pick', ids: ['fq', 'mq', 'rq'] });
        const box = w.document.querySelector('.sel[data-id="mq"]');
        box.checked = false;
        box.dispatchEvent(new w.Event('change', { bubbles: true }));
        assert.equal(w.document.getElementById('selectAll').indeterminate, true);
        w.document.querySelector('button[data-action="unpick"]').click();
        assert.deepEqual(posted.at(-1), { type: 'unpick', ids: ['fq', 'rq'] });
        w.document.querySelector('button[data-action="allQuests"]').click();
        assert.deepEqual(posted.at(-1), { type: 'allQuests' });
        // A click on a row asks its details; the answer shows them.
        rows()[2].querySelector('.id').click();
        assert.deepEqual(posted.at(-1), { type: 'details', id: 'rq' });
        send({ type: 'details', id: 'rq', details: questDetails(deps, 'rq') });
        const details = w.document.getElementById('details');
        assert.equal(details.hidden, false);
        assert.match(details.textContent, /Type: single-quest repo/);
        assert.match(details.textContent, /Branch: main/);
        assert.match(details.textContent, /overview\.rq\.md/);
        details.querySelector('button[data-reveal]').click();
        assert.deepEqual(posted.at(-1), { type: 'revealFolder', id: 'rq' });
        // The filter: by id and description.
        const filter = w.document.getElementById('filter');
        filter.value = 'folder quest';
        filter.dispatchEvent(new w.Event('input'));
        assert.deepEqual(rows().map((r) => r.getAttribute('data-id')), ['fq']);
        // A message and an error.
        send({ type: 'state', state: questManagementState(deps, undefined, 'Boom.') });
        const msg = w.document.getElementById('message');
        assert.deepEqual([msg.hidden, msg.className, msg.textContent], [false, 'message error', 'Boom.']);
        w.close();
    });

    test('QM-5: the wiring', () => {
        const pkg = JSON.parse(fs.readFileSync(path.join(EXT, 'package.json'), 'utf8'));
        assert.ok(pkg.contributes.views['tomAi-info-sidebar'].some((v: Json) => v.id === 'tomAi.questManagement' && v.name === 'QUEST MANAGEMENT' && v.type === 'webview'));
        assert.ok(pkg.contributes.commands.some((c: Json) => c.command === 'tomAi.showQuestManagement' && c.title === '@T: Quest Management'));
        assert.ok(!pkg.contributes.commands.some((c: Json) => c.command === 'tomAi.editor.aiWorkspaceQuests'), 'the old command is gone');
        assert.equal(EXTENSION_TOOLS.find((t) => t.id === 'questManagement')?.command, 'tomAi.showQuestManagement');
        assert.equal(EXTENSION_TOOLS.find((t) => t.id === 'aiWorkspaceQuests'), undefined);
        assert.match(fs.readFileSync(path.join(EXT, 'src', 'extension.ts'), 'utf8'), /registerQuestManagementView\(context\);/);
        assert.equal(fs.existsSync(path.join(EXT, 'src', 'handlers', 'aiWorkspaceQuestsEditor-handler.ts')), false);
        assert.equal(fs.existsSync(path.join(EXT, 'media', 'aiWorkspaceQuests')), false);
    });
});
