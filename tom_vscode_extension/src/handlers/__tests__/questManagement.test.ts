/**
 * @TOM MANAGEMENT › QUEST MANAGEMENT (handlers/questManagement-handler.ts, media/questManagement), on a fixture `_ai`
 * with a folder quest, a single-quest repo (a clone of a local bare repository) and a multi-quest repo (a worktree
 * of the bare clone `_ai/.quest-repos/quests.git`, branch `quest/mq`).
 *
 *   QM-1 the state: without descriptors the folder is a folder quest and the two checkouts untracked repo quests
 *        (flagged, with the fix that creates their descriptor); with the descriptors every quest with pick, type,
 *        repository, branch and state here; a picked quest neither here nor described is a row too; the findings
 *        with their fix labels
 *   QM-2 the details: setup, descriptor, state, the top-level files, as Markdown for the overlay; an unknown id has
 *        none
 *   QM-3 the actions: pick / unpick (the list made from every quest), All quests, a fix applied (looked up again;
 *        a stale one refused); no _ai / no workspace refused
 *   QM-4 the page: the header (actions, filter) apart from the list and no button opening a YAML file; the rows
 *        with their badges; the round marks numbered in the order marked, shift marking from the last marked
 *        one, a second click unmarking; All marking every row top to bottom and a second click unmarking them;
 *        Pick posting the marked ids in the order marked; a fix button posts its finding; a click on the
 *        description asks for it and the answer opens the Markdown overlay; a chip posts its quest; the filter
 *   QM-6 the chips: here reveals the folder; an untracked repo quest gets its descriptor (asked first); a picked
 *        quest neither here nor described gets one from its repository, and the next click clones it
 *   QM-5 the wiring: the view in @TOM MANAGEMENT, the command (the former AI Workspace Quests command gone), the
 *        Extension Tools entry, registered at activation, the old editor's files gone
 *   QM-8 a quest whose recorded repositories lie in a workspace not on this machine (wsview1): its row carries them,
 *        the details name them, the page shows the badge naming the workspace
 *   QM-7 a quest's name (vscimpb210), through the view's `openQuest` message with the window lookup and the dialog
 *        stubbed: this window's quest — a status note only; open in another window — that window brought to the
 *        front; not open — asked (Open / Cancel), its workspace file opened in a new window on Open, nothing on
 *        Cancel; no workspace file — said so, nothing asked or opened. The rows tell the page where each name goes, and
 *        the page shows the name as a link with that hover, a click posting `openQuest`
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

import {
    chipFlow, questDetails, questDetailsMarkdown, questManagementAction, questManagementState, questOverlayTitle, registerQuestManagementView, questWorkspaceFile,
    type QuestDialog, type QuestManagementDeps, type QuestWindowLookup,
} from '../questManagement-handler.js';
import { defaultGitRunner } from '../../utils/aiMergeDriverSetup.js';
import { defaultQuestRunners } from '../../utils/questCheckout.js';
import { EXTENSION_TOOLS } from '../../utils/extensionToolsCatalog.js';
import { questDescriptorFile, questFolder, questRepoBareClone, readQuestPicks, readQuestRegistry, writeQuestRegistry } from '../../utils/questRegistry.js';
import { renderQuestLogMarkdown } from '../../utils/questLogMarkdown.js';
import { setExtensionPath } from '../handler_shared.js';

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
    test('QUMA-1: the state', () => {
        const before = questManagementState(deps);
        assert.deepEqual(before.quests.map((q) => [q.id, q.type, q.registered, q.url ?? '']), [['fq', 'folder', true, ''], ['mq', 'multi', false, MQ_URL], ['rq', 'repo', false, RQ_URL]],
            'the folder is a quest; the checkouts without a descriptor are untracked repo quests');
        assert.deepEqual(before.findings.map((f) => [f.kind, f.fixLabels.map((l) => l.label)]), [
            ['unregisteredCheckout', ['Create the descriptor (multi-quest repo)', 'Delete the folder…']], ['unregisteredCheckout', ['Create the descriptor (single-quest repo)', 'Delete the folder…']],
        ]);

        register();
        const s = questManagementState(deps);
        assert.equal(s.available, true);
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
        // A picked quest neither here nor described: a row, not here, no descriptor.
        const ws = { ...deps, workspace: () => 'picky' };
        questManagementAction(ws, { type: 'pick', ids: ['fq'] });
        fs.writeFileSync(path.join(AI, 'workspaces', 'picky.yaml'), 'quests:\n  - fq\n  - elsewhere\n');
        const row = questManagementState(ws).quests.find((q) => q.id === 'elsewhere')!;
        assert.deepEqual([row.registered, row.picked, row.state.kind], [false, true, 'missing']);
    });

    test('QUMA-2: the details', () => {
        register();
        const d = questDetails(deps, 'rq')!;
        assert.deepEqual([d.id, d.folder, d.registered, d.url, d.branch, d.state.kind, d.state.branch, d.descriptor], ['rq', '_ai/quests/rq', true, RQ_URL, 'main', 'clean', 'main', '_ai/quest_repos/rq.quest.yaml']);
        assert.deepEqual(d.files, ['overview.rq.md']);
        const md = questDetailsMarkdown(d);
        assert.match(md, /\*No short description yet\.\*/);
        assert.match(md, /- \*\*Type:\*\* single-quest repository\n/);
        assert.match(md, /- \*\*Descriptor:\*\* `_ai\/quest_repos\/rq\.quest\.yaml`/);
        assert.match(md, /- \*\*State:\*\* here, clean\n/);
        assert.equal(questOverlayTitle(d), 'rq — single-quest repo');
        const fqMd = questDetailsMarkdown(questDetails(deps, 'fq')!);
        assert.match(fqMd, /^The folder quest\.\n/, 'the short description first');
        assert.doesNotMatch(fqMd, /Descriptor/, 'a folder quest has none');
        assert.deepEqual(questDetails(deps, 'fq')!.files, ['overview.fq.md', 'short_description.fq.md']);
        assert.equal(questDetails(deps, 'nope'), undefined);
    });

    test('QUMA-3: the actions', () => {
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

    test('QUMA-4: the page', () => {
        register();
        const read = (f: string): string => fs.readFileSync(path.join(EXT, 'media', 'questManagement', f), 'utf8');
        const raw = read('index.html');
        assert.match(raw, /<div id="head" class="head">\s*<div id="toolbar"[\s\S]*<input id="filter"[^>]*>\s*<\/div>\s*<div id="message"/, 'the actions and the filter in the header, the list below it');
        assert.match(read('style.css'), /\.head \{ position: sticky; top: 0;/, 'the header stays in place');
        assert.doesNotMatch(raw, /openRegistry|openPickFile/, 'no button opens a YAML file');
        assert.match(raw, /\{\{sharedUri\}\}\/mdOverlay\.js/);
        const html = raw.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<link[^>]*>/g, '').replace(/\{\{[a-zA-Z]+\}\}/g, '');
        const w = new JSDOM(html, { runScripts: 'outside-only' }).window as Json;
        const posted: Json[] = [];
        w.acquireVsCodeApi = () => ({ postMessage: (m: Json) => posted.push(JSON.parse(JSON.stringify(m))), setState: () => undefined, getState: () => ({}) });
        w.__INIT__ = {};
        w.eval(fs.readFileSync(path.join(EXT, 'media', 'shared', 'mdOverlay.js'), 'utf8') + '\n;\n' + read('main.js'));
        assert.deepEqual(posted, [{ type: 'ready' }]);
        const send = (data: Json): void => { w.dispatchEvent(new w.MessageEvent('message', { data })); };
        // Make the ignore block stale again so a finding shows.
        fs.writeFileSync(path.join(AI, '.gitignore'), 'queue/\n');
        send({ type: 'state', state: questManagementState(deps) });
        const rows = (): Json[] => [...w.document.querySelectorAll('.row')];
        assert.deepEqual(rows().map((r) => r.getAttribute('data-id')), ['fq', 'mq', 'rq']);
        assert.deepEqual(rows().map((r) => r.querySelector('.badge.type-folder, .badge.type-repo, .badge.type-multi').textContent), ['folder', 'multi', 'repo']);
        assert.deepEqual(rows().map((r) => r.querySelector('.chip').textContent), ['here', 'here', 'here']);
        assert.match(w.document.getElementById('list').textContent, /tom_agent_container has every quest \(no pick list\)/);
        // A fix button posts its finding.
        const fix = w.document.querySelector('button[data-fix="rewriteIgnore"]');
        assert.ok(fix);
        fix.click();
        assert.deepEqual(posted.at(-1), { type: 'fix', kind: 'ignoreBlock', fix: 'rewriteIgnore' });
        // The round marks: numbered in the order marked; Pick posts them in that order.
        const mark = (id: string, shiftKey = false): void => { w.document.querySelector(`.mark[data-mark="${id}"]`).dispatchEvent(new w.MouseEvent('click', { bubbles: true, shiftKey })); };
        const numbers = (): string[] => rows().map((r) => r.querySelector('.mark').textContent);
        mark('rq');
        mark('fq');
        assert.deepEqual(numbers(), ['2', '', '1']);
        w.document.querySelector('button[data-action="pick"]').click();
        assert.deepEqual(posted.at(-1), { type: 'pick', ids: ['rq', 'fq'] });
        assert.equal(w.document.getElementById('selectAll').indeterminate, true);
        mark('rq');
        assert.deepEqual(numbers(), ['1', '', ''], 'a click on a marked one unmarks it, the others renumbered');
        // Shift: every row from the last marked one to the clicked one.
        mark('rq', true);
        assert.deepEqual(numbers(), ['1', '2', '3']);
        w.document.querySelector('button[data-action="unpick"]').click();
        assert.deepEqual(posted.at(-1), { type: 'unpick', ids: ['fq', 'mq', 'rq'] });
        // All: from some marked, the first click marks every row top to bottom, the second unmarks them.
        mark('fq');
        mark('mq');
        assert.deepEqual(numbers(), ['', '', '1']);
        const all = w.document.getElementById('selectAll');
        all.click();
        assert.deepEqual(numbers(), ['1', '2', '3'], 'numbered from top to bottom');
        assert.equal(all.checked, true);
        all.click();
        assert.deepEqual(numbers(), ['', '', ''], 'the second click unmarks them all');
        assert.equal(all.checked, false);
        w.document.querySelector('button[data-action="allQuests"]').click();
        assert.deepEqual(posted.at(-1), { type: 'allQuests' });
        // A click on the description asks for it; the answer opens the Markdown overlay.
        rows()[2].querySelector('.where').click();
        assert.deepEqual(posted.at(-1), { type: 'describe', id: 'rq' });
        const d = questDetails(deps, 'rq')!;
        send({ type: 'markdown', id: 'rq', title: questOverlayTitle(d), html: renderQuestLogMarkdown(questDetailsMarkdown(d)) });
        const overlay = w.document.querySelector('.tom-md-overlay');
        assert.ok(overlay.classList.contains('visible'));
        assert.equal(overlay.querySelector('.tom-md-title').textContent, 'rq — single-quest repo');
        assert.match(overlay.querySelector('.tom-md-body').textContent, /Branch: main[\s\S]*overview\.rq\.md/);
        assert.equal(w.document.getElementById('details'), null, 'no details pane below the quests');
        // A chip posts its quest.
        rows()[0].querySelector('.chip').click();
        assert.deepEqual(posted.at(-1), { type: 'chip', id: 'fq' });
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

    test('QUMA-5: the wiring', () => {
        const pkg = JSON.parse(fs.readFileSync(path.join(EXT, 'package.json'), 'utf8'));
        assert.ok(pkg.contributes.views['tomAi-management-sidebar'].some((v: Json) => v.id === 'tomAi.questManagement' && v.name === 'QUEST MANAGEMENT' && v.type === 'webview'));
        assert.ok(pkg.contributes.commands.some((c: Json) => c.command === 'tomAi.showQuestManagement' && c.title === '@T: Quest Management'));
        assert.ok(!pkg.contributes.commands.some((c: Json) => c.command === 'tomAi.editor.aiWorkspaceQuests'), 'the old command is gone');
        assert.equal(EXTENSION_TOOLS.find((t) => t.id === 'questManagement')?.command, 'tomAi.showQuestManagement');
        assert.equal(EXTENSION_TOOLS.find((t) => t.id === 'aiWorkspaceQuests'), undefined);
        assert.match(fs.readFileSync(path.join(EXT, 'src', 'extension.ts'), 'utf8'), /registerQuestManagementView\(context\);/);
        assert.equal(fs.existsSync(path.join(EXT, 'src', 'handlers', 'aiWorkspaceQuestsEditor-handler.ts')), false);
        assert.equal(fs.existsSync(path.join(EXT, 'media', 'aiWorkspaceQuests')), false);
    });

    test('QUMA-6: the chips', async () => {
        register();
        const asked: string[] = [];
        const script = (answers: Array<string | boolean>): QuestDialog => ({
            pick: async (_items, title) => { asked.push(title); return answers.shift() as string; },
            pickMany: async () => [],
            input: async (o) => { asked.push(o.title); return answers.shift() as string; },
            confirm: async (message) => { asked.push(message); return answers.shift() as boolean; },
            progress: (_t, run) => run(),
            info: async () => undefined,
            warn: () => undefined,
            openWindow: async () => undefined,
        });
        // Here: the folder, revealed.
        assert.deepEqual(await chipFlow(deps, script([]), 'fq'), { reveal: questFolder(AI, 'fq') });
        assert.deepEqual(await chipFlow(deps, script([]), 'rq'), { reveal: questFolder(AI, 'rq') });
        // An untracked repo quest: asked, declined; then its descriptor created.
        fs.rmSync(questDescriptorFile(AI, 'rq'));
        assert.deepEqual(await chipFlow(deps, script([false]), 'rq'), {});
        assert.equal(asked.at(-1), 'Create the descriptor of rq?');
        assert.equal(fs.existsSync(questDescriptorFile(AI, 'rq')), false, 'declined: nothing written');
        const created = await chipFlow(deps, script([true]), 'rq');
        assert.match(created.message ?? '', /^Wrote its descriptor _ai\/quest_repos\/rq\.quest\.yaml \(repo\)\./);
        assert.deepEqual(readQuestRegistry(AI).registry.quests.find((q) => q.id === 'rq'), { id: 'rq', type: 'repo', url: RQ_URL, branch: 'main' });
        // Picked, not here, no descriptor: the repository asked, the descriptor written; the next click offers the clone.
        const ws = { ...deps, workspace: () => 'chips' };
        fs.mkdirSync(path.join(AI, 'workspaces'), { recursive: true });
        fs.writeFileSync(path.join(AI, 'workspaces', 'chips.yaml'), 'quests:\n  - fq\n  - away\n');
        const wrote = await chipFlow(ws, script(['repo', RQ_URL, 'main']), 'away');
        assert.deepEqual(wrote, { message: 'Wrote the descriptor _ai/quest_repos/away.quest.yaml. Click its chip again to clone away here.' });
        assert.deepEqual(readQuestRegistry(AI).registry.quests.find((q) => q.id === 'away'), { id: 'away', type: 'repo', url: RQ_URL, branch: 'main' });
        assert.deepEqual(await chipFlow(ws, script([false]), 'away'), {}, 'the clone asked, declined');
        assert.equal(asked.at(-1), 'Clone away here?');
        fs.rmSync(questDescriptorFile(AI, 'away'));
    });

    test('QUMA-7: a quest\'s name goes to its window', async () => {
        // The view as VS Code would resolve it, its dialog and window lookup stubbed.
        const win = stubbed.stub.window as Record<string, unknown>;
        let provider: Json;
        const original = win.registerWebviewViewProvider;
        win.registerWebviewViewProvider = (_id: string, p: Json) => { provider = p; return { dispose: () => undefined }; };
        const log: string[] = [];
        let confirmAnswer = true;
        const dialog = {
            confirm: async (message: string, detail: string, button: string) => { log.push(`confirm ${message} [${button}] ${detail}`); return confirmAnswer; },
            openWindow: async (file: string) => { log.push(`open ${file}`); },
        } as unknown as QuestDialog;
        const windows: QuestWindowLookup = {
            thisQuest: () => 'mq',
            windowOf: (quest) => (quest === 'rq' ? 'w-rq' : undefined),
            bring: async (windowId) => { log.push(`bring ${windowId}`); return true; },
            status: (note) => { log.push(`status ${note}`); },
        };
        const withWindows: QuestManagementDeps = { ...deps, questWindows: () => ({ thisQuest: 'mq', elsewhere: new Set(['rq']) }) };
        const context = { subscriptions: [] as unknown[], extensionUri: (stubbed.stub.Uri as { file(p: string): unknown }).file(EXT) } as never;
        setExtensionPath(EXT);
        try {
            registerQuestManagementView(context, withWindows, { dialog, windows });
        } finally { win.registerWebviewViewProvider = original; }
        let receive: (m: Json) => Promise<void> | void = () => undefined;
        const posted: Json[] = [];
        const webview = { options: {}, html: '', asWebviewUri: (u: unknown) => u, cspSource: 'x', onDidReceiveMessage: (cb: (m: Json) => void) => { receive = cb; return { dispose: () => undefined }; }, postMessage: async (m: Json) => { posted.push(m); return true; } };
        provider.resolveWebviewView({ webview, visible: true, onDidChangeVisibility: () => ({ dispose: () => undefined }), onDidDispose: () => ({ dispose: () => undefined }) });
        const send = async (id: string): Promise<void> => { await receive({ type: 'openQuest', id }); await new Promise((r) => setTimeout(r, 20)); };

        // This window's quest: a status note, nothing switched.
        await send('mq');
        assert.deepEqual(log, ['status mq is this window\'s quest.']);
        // Open in another window: brought to the front, nothing asked.
        log.length = 0;
        await send('rq');
        assert.deepEqual(log, ['bring w-rq']);
        // Not open, with its workspace file: asked; Open opens it in a new window, Cancel nothing.
        const file = questWorkspaceFile(AI, 'fq');
        put(file, '{"folders": [{"path": "../../.."}]}\n');
        try {
            log.length = 0;
            await send('fq');
            assert.equal(log.length, 2);
            assert.match(log[0], /^confirm Open a new VS Code window with this quest\? \[Open\] No window of this machine has fq open\./);
            assert.equal(log[1], `open ${file}`);
            log.length = 0;
            confirmAnswer = false;
            await send('fq');
            assert.equal(log.length, 1, 'asked, nothing opened');
        } finally { fs.rmSync(file, { force: true }); }
        // No workspace file: said so, nothing asked or opened.
        log.length = 0;
        posted.length = 0;
        await send('fq');
        assert.deepEqual(log, []);
        const note = posted.filter((m) => m.type === 'state').at(-1);
        assert.match(note.state.message, /fq has no workspace file here \(_ai\/quests\/fq\/fq\.code-workspace\): there is no window to open\./);

        // The rows tell the page where each name goes; the page links it with that hover.
        const state = questManagementState(withWindows);
        assert.deepEqual(state.quests.map((q) => [q.id, q.window]), [['fq', 'new'], ['mq', 'this'], ['rq', 'window']]);
        const read = (f: string): string => fs.readFileSync(path.join(EXT, 'media', 'questManagement', f), 'utf8');
        const html = read('index.html').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<link[^>]*>/g, '').replace(/\{\{[a-zA-Z]+\}\}/g, '');
        const w = new JSDOM(html, { runScripts: 'outside-only' }).window as Json;
        const pagePosted: Json[] = [];
        w.acquireVsCodeApi = () => ({ postMessage: (m: Json) => pagePosted.push(JSON.parse(JSON.stringify(m))), setState: () => undefined, getState: () => ({}) });
        w.__INIT__ = {};
        w.eval(read('main.js'));
        w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'state', state } }));
        const links = [...w.document.querySelectorAll('a[data-open-quest]')] as Json[];
        assert.deepEqual(links.map((a) => [a.textContent, a.title]), [['fq', 'Open fq in a new window'], ['mq', 'This window\'s quest'], ['rq', 'Go to the rq window']]);
        links[2].click();
        assert.deepEqual(pagePosted.at(-1), { type: 'openQuest', id: 'rq' });
        w.close();
    });

    test('QUMA-8: a quest in a workspace not on this machine (wsview1)', () => {
        const absent = { ...deps, inAbsentWorkspace: (q: string) => (q === 'rq' ? [{ repository: 'tac/web', workspace: 'tac' }] : []) };
        const state = questManagementState(absent);
        assert.deepEqual(state.quests.find((q) => q.id === 'rq')!.inAbsentWorkspace, [{ repository: 'tac/web', workspace: 'tac' }]);
        assert.equal('inAbsentWorkspace' in state.quests.find((q) => q.id === 'fq')!, false, 'none: no field');
        assert.match(questDetailsMarkdown(questDetails(absent, 'rq')!), /- \*\*In a workspace not on this machine:\*\* `tac\/web` \(workspace `tac`\) — add it in @TOM MANAGEMENT › WORKSPACES/);
        assert.doesNotMatch(questDetailsMarkdown(questDetails(absent, 'fq')!), /not on this machine/);
        // The page's badge.
        const read = (f: string): string => fs.readFileSync(path.join(EXT, 'media', 'questManagement', f), 'utf8');
        const html = read('index.html').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<link[^>]*>/g, '').replace(/\{\{[a-zA-Z]+\}\}/g, '');
        const w = new JSDOM(html, { runScripts: 'outside-only' }).window as Json;
        w.acquireVsCodeApi = () => ({ postMessage: () => undefined, setState: () => undefined, getState: () => ({}) });
        w.__INIT__ = {};
        w.eval(fs.readFileSync(path.join(EXT, 'media', 'shared', 'mdOverlay.js'), 'utf8') + '\n;\n' + read('main.js'));
        w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'state', state } }));
        const badge = w.document.querySelector('.row[data-id="rq"] .state-absent-workspace');
        assert.equal(badge?.textContent, 'workspace not here: tac');
        assert.match(badge?.getAttribute('title') ?? '', /tac\/web \(workspace tac\) lie in a workspace not on this machine/);
        assert.equal(w.document.querySelector('.row[data-id="fq"] .state-absent-workspace'), null);
        w.close();
    });
});

