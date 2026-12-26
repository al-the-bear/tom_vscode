/**
 * An entry's icon brings its window to the front (vscimpb172): @TOM INFO's USER NOTIFICATIONS, NOTIFICATIONS and RUNS
 * (media/shared/windowFront.js, handlers/windowFront.ts, utils/windowHeartbeat.ts).
 *
 *   WF-1 the windows that can be brought to the front: alive and their workspace recorded; a gone window, or one
 *        without its workspace (an older build), not
 *   WF-2 the host's message: `bringToFront` brings the window (its workspace opened again); a window that cannot be
 *        is told to the user; another message is not taken
 *   WF-3 USER NOTIFICATIONS: another window's row has its icon as a button (its tooltip says what it does), a gone
 *        window's disabled (saying so), this window's the plain icon; a click on the icon posts `bringToFront` with the
 *        row's window and does not open the details; a click on the text opens them and posts nothing of the kind
 *   WF-4 NOTIFICATIONS: the same for a line (the window of its newest event)
 *   WF-5 RUNS: a window tile's icon; a click on it posts `bringToFront` and does not fold the tile; the rest of the
 *        head still folds it; a gone window's icon is disabled, this window's plain
 *   WF-6 the hosts post what the pages read (`frontable`, `canFront`, a line's `windowId` and `frontWindow`) and route
 *        the message
 *   WF-7 an entry of a window that was reloaded (vscimpb172a): a window's id changes with every reload, so an entry
 *        written before it names an id that is gone; its icon takes the live window of the entry's quest instead —
 *        this window when it works on that quest (the plain icon), else another live window of it; none: the old id
 *        (gone). USER NOTIFICATIONS and NOTIFICATIONS draw the icon from `frontWindow`
 *   WF-8 bringing a window forward (vscimpb172a; `vscode.openFolder` with forceNewWindow opened no second window but
 *        did not focus the open one, tried live 2026-12-03): the running VS Code's `code` CLI (`<appRoot>/bin/code`,
 *        `code.cmd` on Windows) with the workspace file, detached; without that CLI, or for a workspace that is no
 *        file, `vscode.openFolder` as before; a window that is gone: nothing run, false
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { entryFrontWindow, frontableWindowIds, type HeartbeatState } from '../windowHeartbeat.js';

const ROOT = join(__dirname, '..', '..', '..');
const read = (...p: string[]): string => readFileSync(join(ROOT, ...p), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

/** A page of @TOM INFO with its shared helper, as its index.html loads it. */
function page(t: { after(fn: () => void): void }, name: string, extra: string[] = []): { w: Win; posted: Win[] } {
    const html = read('media', name, 'index.html').replace(/<script[\s\S]*?<\/script>/g, '');
    const dom = new JSDOM(html, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    const posted: Win[] = [];
    let saved: unknown;
    w.acquireVsCodeApi = () => ({ postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => saved, setState: (s: unknown) => { saved = s; } });
    w.__INIT__ = {};
    w.eval([read('media', 'shared', 'windowFront.js'), ...extra.map((e) => read('media', 'shared', e)), read('media', name, 'main.js')].join('\n;\n'));
    return { w, posted };
}
const send = (w: Win, data: Win): void => { w.dispatchEvent(new w.MessageEvent('message', { data })); };
const fronts = (posted: Win[]): Win[] => posted.filter((m) => m.type === 'bringToFront');

describe('an entry\'s icon brings its window to the front', () => {
    test('WFI-1: the windows that can be brought to the front', () => {
        const now = Date.parse('2026-12-02T10:00:00Z');
        const at = (s: number): string => new Date(now - s * 1000).toISOString();
        const states = [
            { windowId: 'w1', heartbeat: at(5), workspaceUri: 'file:///ws/q1.code-workspace' },
            { windowId: 'w2', heartbeat: at(5) },
            { windowId: 'w3', heartbeat: at(3600), workspaceUri: 'file:///ws/q3.code-workspace' },
        ] as unknown as HeartbeatState[];
        assert.deepEqual(frontableWindowIds(states, now), ['w1'], 'alive with its workspace; not the one without, not the gone one');
    });

    test('WFI-2: the host\'s message', async (t) => {
        const { installVscodeStub } = await import('../../tools/__tests__/_vscode-stub.js');
        const vs = installVscodeStub({});
        t.after(() => vs.restore());
        const { handleBringToFrontMessage } = await import('../../handlers/windowFront.js');
        const asked: string[] = [];
        assert.equal(await handleBringToFrontMessage({ type: 'bringToFront', windowId: 'w1' }, async (id) => { asked.push(id); return true; }), true);
        assert.deepEqual(asked, ['w1']);
        vs.spies.clear();
        assert.equal(await handleBringToFrontMessage({ type: 'bringToFront', windowId: 'gone' }, async () => false), true);
        assert.match(String(vs.spies.byMethod('window.showWarningMessage')[0]?.args[0]), /That window is gone/);
        assert.equal(await handleBringToFrontMessage({ type: 'dismiss', id: 'x' }, async () => true), false);
    });

    test('WFI-3: USER NOTIFICATIONS', (t) => {
        const { w, posted } = page(t, 'userNotifications', ['queueEntryUtils.js', 'queueEntryRenderFunctions.js']);
        const row = (id: string, windowId: string, quest: string): Win => ({ id, state: 'answered', at: '2026-12-02T10:00:00Z', windowId, quest, run: 'default', icon: 'question', type: 'ask', title: `ask ${id}`, details: [`details of ${id}`] });
        send(w, { type: 'state', thisWindow: 'me', frontable: ['other'], open: 0, rows: [row('r1', 'other', 'q-other'), row('r2', 'gone', 'q-gone'), row('r3', 'me', 'q-me')] });
        const line = (id: string): Win => w.document.querySelector(`.row[data-id="${id}"]`);
        const icon = (id: string): Win => line(id).querySelector('.row-line > .win-front, .row-line > .win-front-self');
        assert.equal(icon('r1').tagName, 'BUTTON');
        assert.equal(icon('r1').disabled, false);
        assert.match(icon('r1').title, /Bring the window of q-other to the front/);
        assert.ok(icon('r1').querySelector('.codicon-question.type-ask'), 'the entry\'s own icon');
        assert.equal(icon('r2').disabled, true);
        assert.match(icon('r2').title, /window of q-gone is gone/);
        assert.equal(icon('r3').tagName, 'SPAN', 'this window: nothing to bring forward');
        assert.ok(icon('r3').classList.contains('codicon-question'));
        icon('r1').querySelector('.codicon').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
        assert.deepEqual(fronts(posted), [{ type: 'bringToFront', windowId: 'other' }]);
        assert.equal(line('r1').querySelector('.details'), null, 'the icon does not open the details');
        icon('r2').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
        assert.equal(fronts(posted).length, 1, 'a gone window: nothing');
        line('r1').querySelector('.title').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
        assert.ok(line('r1').querySelector('.details'), 'the text opens the details');
        assert.equal(fronts(posted).length, 1, 'and brings nothing to the front');
    });

    test('WFI-4: NOTIFICATIONS', (t) => {
        const { w, posted } = page(t, 'notifications');
        const group = (id: string, windowId: string, quest: string): Win => ({ id, type: 'queue', icon: 'list-ordered', count: 1, last: '2026-12-02T10:00:00Z', line: `line ${id}`, details: [`details of ${id}`], windowId, windowQuest: quest });
        send(w, {
            type: 'state', thisWindow: 'me', frontable: ['other'], total: 3, windows: [], typeInfo: [],
            filters: { windows: [], types: ['queue'], cleared: false },
            groups: [group('g1', 'other', 'q-other'), group('g2', 'gone', 'q-gone'), group('g3', 'me', 'q-me')],
        });
        const ev = (id: string): Win => w.document.querySelector(`.event[data-id="${id}"]`);
        const icon = (id: string): Win => ev(id).querySelector('.win-front, .win-front-self');
        assert.equal(icon('g1').tagName, 'BUTTON');
        assert.match(icon('g1').title, /Bring the window of q-other to the front/);
        assert.equal(icon('g2').disabled, true);
        assert.equal(icon('g3').tagName, 'SPAN');
        icon('g1').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
        assert.deepEqual(fronts(posted), [{ type: 'bringToFront', windowId: 'other' }]);
        assert.equal(ev('g1').querySelector('.details'), null);
        ev('g1').querySelector('.text').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
        assert.ok(ev('g1').querySelector('.details'), 'the text opens the details');
        assert.equal(fronts(posted).length, 1);
    });

    test('WFI-5: RUNS', (t) => {
        const { w, posted } = page(t, 'runsOverview');
        const run = { run: 'r', state: 'idle', process: 'p', position: 'a', pending: 0 };
        send(w, { type: 'runs', windows: [
            { windowId: 'me', quest: 'q-me', isThisWindow: true, alive: true, canFront: true, runs: [run] },
            { windowId: 'other', quest: 'q-other', isThisWindow: false, alive: true, canFront: true, runs: [run] },
            { windowId: 'gone', quest: 'q-gone', isThisWindow: false, alive: false, canFront: false, heartbeatAgeSeconds: 900, runs: [run] },
        ] });
        const tile = (id: string): Win => w.document.querySelector(`.window[data-window-id="${id}"]`);
        const icon = (id: string): Win => tile(id).querySelector('.window-head .win-front, .window-head .win-front-self');
        assert.equal(icon('me').tagName, 'SPAN');
        assert.ok(icon('me').classList.contains('codicon-window'));
        assert.equal(icon('other').tagName, 'BUTTON');
        assert.match(icon('other').title, /Bring the window of q-other to the front/);
        assert.equal(icon('gone').disabled, true);
        const folded = tile('other').classList.contains('collapsed');
        icon('other').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
        assert.deepEqual(fronts(posted), [{ type: 'bringToFront', windowId: 'other' }]);
        assert.equal(tile('other').classList.contains('collapsed'), folded, 'the icon does not fold the tile');
        tile('other').querySelector('.window-head .name').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
        assert.equal(tile('other').classList.contains('collapsed'), !folded, 'the head still folds it');
        assert.equal(fronts(posted).length, 1);
    });

    test('WFI-6: the hosts', () => {
        const un = read('src', 'handlers', 'userNotifications-handler.ts');
        assert.match(un, /thisWindow: me, frontable: env\.frontable\(\),/);
        assert.match(un, /DESK_USER_NOTIFICATIONS_ENV: UserNotificationsEnv = \{ thisWindowId, frontable: \(\) => frontableWindows\(\),/);
        const nt = read('src', 'handlers', 'notifications-handler.ts');
        assert.match(nt, /windowId: g\.members\[g\.members\.length - 1\]\.windowId,/);
        assert.match(nt, /frontWindow: front\(g\.members\[g\.members\.length - 1\]\.windowId, g\.members\[g\.members\.length - 1\]\.quest\),/);
        assert.match(un, /rowsWithAnswers\(rows, me\)\.map\(\(r\) => \{[\s\S]{0,120}return \{ \.\.\.r, frontWindow: front\(r\.windowId, r\.quest\),/);
        assert.match(nt, /thisWindow: me,\s*frontable: frontableWindows\(\),/);
        const ro = read('src', 'handlers', 'runsOverview-handler.ts');
        assert.match(ro, /canFront: frontable\.has\(w\.windowId\)/);
        for (const host of [un, nt, ro]) {
            assert.match(host, /if \(await handleBringToFrontMessage\(msg\)\) \{ return(?: true)?; \}/, 'the message is routed');
        }
        for (const p of ['userNotifications', 'notifications', 'runsOverview']) {
            const html = read('media', p, 'index.html');
            assert.ok(html.indexOf('{{sharedUri}}/windowFront.js') >= 0 && html.indexOf('{{sharedUri}}/windowFront.js') < html.indexOf('{{baseUri}}/main.js'), `${p}: the helper before the page`);
            assert.match(html, /\{\{sharedUri\}\}\/windowFront\.css/);
        }
    });

    test('WFI-7: an entry of a window that was reloaded', (t) => {
        const now = Date.parse('2026-12-03T12:00:00Z');
        const at = (sec: number): string => new Date(now - sec * 1000).toISOString();
        const states = [
            { windowId: 'me-new', activeQuest: 'q-me', heartbeat: at(5), workspaceUri: 'file:///ws/q-me.code-workspace' },
            { windowId: 'other-new', activeQuest: 'q-other', heartbeat: at(5), workspaceUri: 'file:///ws/q-other.code-workspace' },
            { windowId: 'other-still', activeQuest: 'q-still', heartbeat: at(5), workspaceUri: 'file:///ws/q-still.code-workspace' },
            { windowId: 'dead', activeQuest: 'q-dead', heartbeat: at(3600), workspaceUri: 'file:///ws/q-dead.code-workspace' },
        ] as unknown as HeartbeatState[];
        const front = (id: string, quest: string): string => entryFrontWindow(states, id, quest, 'me-new', now);
        assert.equal(front('other-still', 'q-still'), 'other-still', 'its window is alive: that one');
        assert.equal(front('me-old', 'q-me'), 'me-new', 'this window, reloaded since: this window');
        assert.equal(front('other-old', 'q-other'), 'other-new', 'another window, reloaded since: its live window');
        assert.equal(front('dead', 'q-dead'), 'dead', 'its quest has no live window: gone');
        assert.equal(front('x-old', 'q-none'), 'x-old');
        assert.equal(front('x-old', ''), 'x-old', 'no quest: nothing to look up');

        // The pages draw the icon from frontWindow.
        const un = page(t, 'userNotifications', ['queueEntryUtils.js', 'queueEntryRenderFunctions.js']);
        const row = (id: string, windowId: string, quest: string, frontWindow: string): Win => ({ id, state: 'answered', at: '2026-12-03T10:00:00Z', windowId, quest, frontWindow, run: 'default', icon: 'question', type: 'ask', title: `ask ${id}`, details: [] });
        send(un.w, { type: 'state', thisWindow: 'me-new', frontable: ['me-new', 'other-new'], open: 0, rows: [row('mine', 'me-old', 'q-me', 'me-new'), row('theirs', 'other-old', 'q-other', 'other-new')] });
        const unIcon = (id: string): Win => un.w.document.querySelector(`.row[data-id="${id}"] .row-line > .win-front, .row[data-id="${id}"] .row-line > .win-front-self`);
        assert.equal(unIcon('mine').tagName, 'SPAN', 'this window reloaded: the plain icon, not "gone"');
        assert.equal(unIcon('theirs').disabled, false, 'the other window reloaded: a working button');
        unIcon('theirs').dispatchEvent(new un.w.MouseEvent('click', { bubbles: true }));
        assert.deepEqual(fronts(un.posted), [{ type: 'bringToFront', windowId: 'other-new' }]);
        const nt = page(t, 'notifications');
        send(nt.w, {
            type: 'state', thisWindow: 'me-new', frontable: ['other-new'], total: 1, windows: [], typeInfo: [], filters: { windows: [], types: ['queue'], cleared: false },
            groups: [{ id: 'g', type: 'queue', icon: 'list-ordered', count: 1, last: '2026-12-03T10:00:00Z', line: 'l', details: [], windowId: 'other-old', frontWindow: 'other-new', windowQuest: 'q-other' }],
        });
        const ntIcon = nt.w.document.querySelector('.event[data-id="g"] .win-front');
        assert.equal(ntIcon.disabled, false);
        ntIcon.dispatchEvent(new nt.w.MouseEvent('click', { bubbles: true }));
        assert.deepEqual(fronts(nt.posted), [{ type: 'bringToFront', windowId: 'other-new' }]);
    });

    test('WFI-8: bringing a window forward', async (t) => {
        const { installVscodeStub } = await import('../../tools/__tests__/_vscode-stub.js');
        const vs = installVscodeStub({});
        t.after(() => vs.restore());
        const { bringWindowToFront, codeCliPath } = await import('../../handlers/windowFront.js');
        const now = Date.parse('2026-12-03T12:00:00Z');
        const states = [
            { windowId: 'w1', heartbeat: new Date(now - 5000).toISOString(), workspaceUri: 'file:///Users/x/ws/d4rt.code-workspace' },
            { windowId: 'w2', heartbeat: new Date(now - 5000).toISOString(), workspaceUri: 'vscode-remote://ssh-remote%2Bhost/srv/ws' },
        ];
        const runs: Array<{ cli: string; args: string[] }> = [];
        const opened: string[] = [];
        const deps = (cliThere: boolean) => ({
            states: () => states, appRoot: '/App/Resources/app', platform: 'darwin' as NodeJS.Platform,
            exists: (f: string) => cliThere && f === '/App/Resources/app/bin/code',
            run: (cli: string, args: string[]) => { runs.push({ cli, args }); },
            openFolder: async (uri: string) => { opened.push(uri); },
        });
        assert.equal(await bringWindowToFront('w1', now, deps(true)), true);
        assert.deepEqual(runs, [{ cli: '/App/Resources/app/bin/code', args: ['/Users/x/ws/d4rt.code-workspace'] }], 'the running VS Code\'s code CLI with the workspace file');
        assert.deepEqual(opened, []);
        assert.equal(await bringWindowToFront('w1', now, deps(false)), true);
        assert.deepEqual(opened, ['file:///Users/x/ws/d4rt.code-workspace'], 'no CLI: openFolder');
        assert.equal(await bringWindowToFront('w2', now, deps(true)), true);
        assert.equal(opened[1], 'vscode-remote://ssh-remote%2Bhost/srv/ws', 'a workspace that is no file: openFolder');
        assert.equal(runs.length, 1);
        assert.equal(await bringWindowToFront('gone', now, deps(true)), false);
        assert.equal(runs.length, 1, 'nothing run for a window that is gone');
        assert.equal(codeCliPath('C:\\VS Code\\resources\\app', 'win32'), 'C:\\VS Code\\resources\\app\\bin\\code.cmd');
        assert.equal(codeCliPath('/usr/share/code/resources/app', 'linux'), '/usr/share/code/resources/app/bin/code');
    });
});
