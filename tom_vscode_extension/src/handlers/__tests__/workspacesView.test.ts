/**
 * @TOM MANAGEMENT › WORKSPACES (handlers/workspacesView-handler.ts, utils/workspacesView.ts, media/workspaces/, wsview1):
 * the model, the flows with a scripted dialog and a recording terminal, the page in a JSDOM.
 *
 *   WSV-1 the list: `tom_workspaces --list --json` parsed (a row without a path dropped, defaults), refused when it is
 *         no JSON or has no `workspaces`; the rows in tree order, nested ones one level deeper under their parent, a
 *         child of an absent workspace marked; the state's words (absent / clean / uncommitted, ahead / behind)
 *   WSV-2 the commands: `bash <root>/.claude/skills/tom_workspaces/tom_workspaces.sh --list --json` / `--add <path>` /
 *         `--register <path> <url> --description <text>` / `--remove <path>` (never `--yes-delete`), quoted for the
 *         shell; the terminal named after it with `[manual]`
 *   WSV-3 Add to this machine runs `--add` in a terminal from the root (refused for a present workspace or one whose
 *         parent is absent); Register new workspace… asks path, URL, description (each checked: relative, not listed,
 *         a git@ / https:// URL), then runs `--register`; Escape at any step runs nothing
 *   WSV-4 Remove from this machine…: the modal warning names the folder and every clone in it (found on disk, nested and
 *         unlisted ones too), says it deletes them from this machine and that everything must be pushed; only the
 *         workspace's name typed exactly confirms, then `--remove` runs in a terminal; a wrong name or a dismissed
 *         warning runs nothing
 *   WSV-5 the state: the skill's answer in rows; no root, the skill failing or answering no JSON: `unavailable` with the
 *         reason
 *   WSV-6 the page: a row per workspace indented by depth, present ones with Open folder and Remove…, absent ones with
 *         Add (disabled under an absent parent), the state, branch and repository counts; the buttons post
 *   WSV-7 the manifest: the view in @TOM MANAGEMENT after PRODUCT MANAGEMENT, the command, the registration
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { JSDOM } from 'jsdom';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const stubbed = installVscodeStub({ workspaceFolders: [os.tmpdir()] });

import {
    addFlow, registerFlow, removeFlow, workspacesState,
    type WorkspacesDeps, type WorkspacesDialog,
} from '../workspacesView-handler.js';
import {
    clonesIn, parseWorkspacesList, registerPathProblem, registerUrlProblem, removeConfirmed, removeWarning, shellQuote,
    workspaceRows, workspacesCommandLine, workspacesTerminalName, type WorkspaceListEntry,
} from '../../utils/workspacesView.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'workspaces-view-')));
after(() => { stubbed.restore(); fs.rmSync(ROOT, { recursive: true, force: true }); });
const SCRIPT = path.join(ROOT, '.claude', 'skills', 'tom_workspaces', 'tom_workspaces.sh');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const LIST: WorkspaceListEntry[] = [
    { path: 'inhouse/tac', name: 'tac', url: 'git@github.com:me/tac.git', branch: 'main', parent: '.', present: true, checkedOut: 'main', clean: true, ahead: 0, behind: 2, repositories: 3, repositoriesPresent: 3 },
    { path: 'inhouse/tac/web', name: 'web', url: 'git@github.com:me/web.git', branch: 'main', parent: 'inhouse/tac', present: false, repositories: 1, repositoriesPresent: 0 },
    { path: 'inhouse/tac/web/deep', name: 'deep', url: 'git@github.com:me/deep.git', branch: 'main', parent: 'inhouse/tac/web', present: false },
    { path: 'other', name: 'other', url: 'https://example.com/other.git', branch: 'dev', parent: '.', present: true, checkedOut: 'feature', clean: false, ahead: 1, behind: 0, repositories: 0, repositoriesPresent: 0 },
];
const JSON_LIST = JSON.stringify({ root: ROOT, workspaces: LIST });

/** A recording window: the terminals started, the skill's answer. */
function deps(over: Partial<WorkspacesDeps> = {}): WorkspacesDeps & { terminals: Array<{ name: string; line: string; cwd: string }> } {
    const terminals: Array<{ name: string; line: string; cwd: string }> = [];
    return {
        terminals,
        root: () => ROOT,
        runSkill: async () => ({ ok: true, stdout: JSON_LIST }),
        runInTerminal: (name, line, cwd) => { terminals.push({ name, line, cwd }); },
        clonesIn: (folder, root) => clonesIn(folder, root),
        ...over,
    };
}

/** A dialog answering from a script: the inputs in order, the warning's button. */
function dialog(inputs: Array<string | undefined>, warnAnswer = true): WorkspacesDialog & { asked: Json[] } {
    const asked: Json[] = [];
    return {
        asked,
        input: async (o) => {
            const v = inputs.shift();
            asked.push({ kind: 'input', title: o.title, problem: v !== undefined ? o.validate?.(v) : undefined });
            if (v !== undefined && o.validate?.(v)) { return undefined; }
            return v;
        },
        warn: async (message, detail, button) => { asked.push({ kind: 'warn', message, detail, button }); return warnAnswer; },
    };
}

describe('@TOM MANAGEMENT › WORKSPACES', () => {
    test('WSV-1: the list', () => {
        const parsed = parseWorkspacesList(JSON.stringify({ root: '/r', workspaces: [{ path: 'a', url: 'u', present: true }, { name: 'no-path' }] }));
        assert.ok(parsed.ok);
        assert.deepEqual(parsed.ok && parsed.workspaces, [{ path: 'a', name: 'a', url: 'u', parent: '.', present: true }]);
        assert.match((parseWorkspacesList('not json') as Json).error, /did not answer JSON/);
        assert.match((parseWorkspacesList('{"root": "/r"}') as Json).error, /no `workspaces` list/);
        const rows = workspaceRows(LIST);
        assert.deepEqual(rows.map((r) => [r.path, r.depth, r.parentAbsent]), [
            ['inhouse/tac', 0, false], ['inhouse/tac/web', 1, false], ['inhouse/tac/web/deep', 2, true], ['other', 0, false],
        ], 'tree order, nested ones under their parent');
        assert.deepEqual(rows.map((r) => r.stateText), ['clean, behind 2', 'absent', 'absent', 'uncommitted changes, ahead 1']);
    });

    test('WSV-2: the commands', () => {
        const script = shellQuote(SCRIPT);
        assert.equal(workspacesCommandLine(ROOT, { kind: 'list' }), `bash ${script} --list --json`);
        assert.equal(workspacesCommandLine(ROOT, { kind: 'add', workspace: 'inhouse/tac/web' }), `bash ${script} --add inhouse/tac/web`);
        assert.equal(workspacesCommandLine(ROOT, { kind: 'register', path: 'inhouse/new ws', url: 'git@github.com:me/n.git', description: "Mike's work" }),
            `bash ${script} --register 'inhouse/new ws' git@github.com:me/n.git --description 'Mike'\\''s work'`);
        assert.equal(workspacesCommandLine(ROOT, { kind: 'remove', workspace: 'other' }), `bash ${script} --remove other`);
        assert.doesNotMatch(workspacesCommandLine(ROOT, { kind: 'remove', workspace: 'other' }), /--yes-delete/, 'the skill asks for the name itself');
        assert.equal(workspacesTerminalName({ kind: 'add', workspace: 'inhouse/tac/web' }), 'tom_workspaces --add inhouse/tac/web [manual]');
        assert.equal(workspacesTerminalName({ kind: 'register', path: 'x', url: 'u' }), 'tom_workspaces --register x [manual]');
    });

    test('WSV-3: Add and Register', async () => {
        const rows = workspaceRows(LIST);
        const d = deps();
        assert.match(addFlow(d, ROOT, rows[1]).message ?? '', /Adding inhouse\/tac\/web in a terminal/);
        assert.deepEqual(d.terminals, [{ name: 'tom_workspaces --add inhouse/tac/web [manual]', line: `bash ${shellQuote(SCRIPT)} --add inhouse/tac/web`, cwd: ROOT }]);
        assert.match(addFlow(d, ROOT, rows[0]).error ?? '', /on this machine already/);
        assert.match(addFlow(d, ROOT, rows[2]).error ?? '', /add that one first/);
        assert.equal(d.terminals.length, 1, 'refused: nothing started');

        assert.equal(registerPathProblem('/abs', []), 'A path relative to the Tom root, not an absolute one.');
        assert.equal(registerPathProblem('a/../b', []), 'No "..", "." or empty segments.');
        assert.equal(registerPathProblem('other', ['other']), 'other is listed already.');
        assert.equal(registerUrlProblem('ftp://x'), 'A git@host:owner/repo.git or https:// URL.');
        assert.equal(registerUrlProblem('https://github.com/me/x.git'), undefined);
        const reg = deps();
        const ask = dialog(['inhouse/fresh/', 'git@github.com:me/fresh.git', 'The fresh one']);
        assert.match((await registerFlow(reg, ask, ROOT, rows)).message ?? '', /Registering inhouse\/fresh/);
        assert.deepEqual(reg.terminals.map((t) => t.line), [`bash ${shellQuote(SCRIPT)} --register inhouse/fresh git@github.com:me/fresh.git --description 'The fresh one'`]);
        for (const script of [[undefined], ['inhouse/x', undefined], ['inhouse/x', 'git@github.com:me/x.git', undefined], ['other']]) {
            const none = deps();
            assert.deepEqual(await registerFlow(none, dialog(script), ROOT, rows), {});
            assert.equal(none.terminals.length, 0, `nothing run for ${JSON.stringify(script)}`);
        }
    });

    test('WSV-4: Remove, the warning and the typed name', async () => {
        // On disk: the workspace, a listed clone, an unlisted one, one in node_modules (no clone of the tree).
        for (const rel of ['other/.git', 'other/pkg/.git', 'other/stray/deep/.git', 'other/node_modules/x/.git']) { fs.mkdirSync(path.join(ROOT, rel), { recursive: true }); }
        fs.mkdirSync(path.join(ROOT, 'other', 'wt'), { recursive: true });
        fs.writeFileSync(path.join(ROOT, 'other', 'wt', '.git'), 'gitdir: ../.git/worktrees/wt\n');
        assert.deepEqual(clonesIn(path.join(ROOT, 'other'), ROOT).sort(), ['other', 'other/pkg', 'other/stray/deep', 'other/wt']);
        const row = workspaceRows(LIST).find((r) => r.path === 'other')!;
        const w = removeWarning(row, path.join(ROOT, 'other'), ['other', 'other/pkg']);
        assert.equal(w.message, 'Remove the workspace other from this machine?');
        assert.match(w.detail, new RegExp(`DELETES the folder ${path.join(ROOT, 'other').replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')} and every repository in it from this machine \\(2 clones\\)`));
        assert.match(w.detail, /• other\n {2}• other\/pkg/);
        assert.match(w.detail, /must be committed and pushed/);
        assert.equal(removeConfirmed('other', 'other'), true);
        assert.equal(removeConfirmed('Other', 'other'), false);
        assert.equal(removeConfirmed('other ', 'other'), false);
        assert.equal(removeConfirmed(undefined, 'other'), false);

        const d = deps();
        const ask = dialog(['other']);
        assert.match((await removeFlow(d, ask, ROOT, row)).message ?? '', /Removing other in a terminal/);
        assert.equal(ask.asked[0].kind, 'warn');
        for (const c of ['other', 'other/pkg', 'other/stray/deep', 'other/wt']) { assert.match(ask.asked[0].detail, new RegExp(`• ${c}\\n`), c); }
        assert.doesNotMatch(ask.asked[0].detail, /node_modules/);
        assert.deepEqual(d.terminals.map((t) => [t.name, t.line]), [['tom_workspaces --remove other [manual]', `bash ${shellQuote(SCRIPT)} --remove other`]]);
        for (const [inputs, warn] of [[['othr'], true], [[undefined], true], [['other'], false]] as Array<[Array<string | undefined>, boolean]>) {
            const none = deps();
            const r = await removeFlow(none, dialog(inputs, warn), ROOT, row);
            assert.match(r.message ?? '', /cancelled/);
            assert.equal(none.terminals.length, 0, 'nothing removed');
        }
        assert.match((await removeFlow(deps(), dialog([]), ROOT, workspaceRows(LIST)[1])).error ?? '', /not on this machine/);
    });

    test('WSV-5: the state', async () => {
        const s = await workspacesState(deps());
        assert.deepEqual(s.rows.map((r) => r.path), ['inhouse/tac', 'inhouse/tac/web', 'inhouse/tac/web/deep', 'other']);
        let asked: string[] = [];
        await workspacesState(deps({ runSkill: async (_r, args) => { asked = args; return { ok: true, stdout: JSON_LIST }; } }));
        assert.deepEqual(asked, ['--list', '--json']);
        assert.match((await workspacesState(deps({ root: () => undefined }))).unavailable ?? '', /no Tom root/);
        assert.equal((await workspacesState(deps({ runSkill: async () => ({ ok: false, error: 'tom_workspaces --list --json failed: no PyYAML' }) }))).unavailable, 'tom_workspaces --list --json failed: no PyYAML');
        assert.match((await workspacesState(deps({ runSkill: async () => ({ ok: true, stdout: 'Traceback' }) }))).unavailable ?? '', /did not answer JSON/);
    });

    test('WSV-6: the page', async () => {
        const html = fs.readFileSync(path.join(EXT, 'media', 'workspaces', 'index.html'), 'utf8').replace(/\{\{baseUri\}\}\/[^"]+/g, '');
        const dom = new JSDOM(html, { runScripts: 'outside-only' });
        const posted: Json[] = [];
        (dom.window as Json).acquireVsCodeApi = () => ({ postMessage: (m: Json) => posted.push(JSON.parse(JSON.stringify(m))) });
        dom.window.eval(fs.readFileSync(path.join(EXT, 'media', 'workspaces', 'main.js'), 'utf8'));
        assert.deepEqual(posted, [{ type: 'ready' }]);
        const state = await workspacesState(deps());
        dom.window.postMessage({ type: 'state', state }, '*');
        await new Promise((r) => setTimeout(r, 10));
        const doc = dom.window.document;
        const ws = [...doc.querySelectorAll('.ws')];
        assert.deepEqual(ws.map((e) => [e.getAttribute('data-path'), e.className]), [
            ['inhouse/tac', 'ws depth-0'], ['inhouse/tac/web', 'ws depth-1 is-absent'], ['inhouse/tac/web/deep', 'ws depth-2 is-absent'], ['other', 'ws depth-0'],
        ]);
        assert.match(ws[0].textContent ?? '', /clean, behind 2/);
        assert.match(ws[0].textContent ?? '', /3 \/ 3 repos/);
        assert.match(ws[3].textContent ?? '', /checked out: feature/);
        const buttons = (e: Element): Array<[string | null, boolean]> => [...e.querySelectorAll('button')].map((b) => [b.getAttribute('data-action'), (b as HTMLButtonElement).disabled]);
        assert.deepEqual(buttons(ws[0]), [['reveal', false], ['remove', false]]);
        assert.deepEqual(buttons(ws[1]), [['add', false]]);
        assert.deepEqual(buttons(ws[2]), [['add', true]], 'under an absent parent: disabled');
        (ws[1].querySelector('button') as HTMLButtonElement).click();
        (ws[3].querySelector('[data-action="remove"]') as HTMLButtonElement).click();
        (doc.querySelector('[data-action="register"]') as HTMLButtonElement).click();
        assert.deepEqual(posted.slice(1), [{ type: 'add', path: 'inhouse/tac/web' }, { type: 'remove', path: 'other' }, { type: 'register' }]);
        dom.window.postMessage({ type: 'state', state: { rows: [], unavailable: 'The skill tom_workspaces is not installed at this root.' } }, '*');
        await new Promise((r) => setTimeout(r, 10));
        assert.match(doc.getElementById('list')!.textContent ?? '', /not installed/);
        dom.window.close();
    });

    test('WSV-7: the manifest and the registration', () => {
        const pkg = JSON.parse(fs.readFileSync(path.join(EXT, 'package.json'), 'utf8'));
        assert.deepEqual(pkg.contributes.views['tomAi-management-sidebar'].map((v: Json) => v.id), ['tomAi.questManagement', 'tomAi.productManagement', 'tomAi.workspaces']);
        assert.equal(pkg.contributes.commands.find((c: Json) => c.command === 'tomAi.showWorkspaces')?.title, '@T: Workspaces');
        assert.match(fs.readFileSync(path.join(EXT, 'src', 'extension.ts'), 'utf8'), /registerWorkspacesView\(context\)/);
    });
});
