/**
 * @TOM › RUNS in the webview (media/runsOverview/main.js): the window tiles fold.
 *
 *   RO-1 a tile is expanded while one of its runs waits for the user, collapsed otherwise; collapsed, its headline
 *        shows its runs' state badges in the runs' alphabetical order (the run named in each badge's tooltip) and no
 *        run rows; expanded, the rows and no badges in the headline
 *   RO-2 a click (or Enter) on the headline folds or unfolds it, kept across refreshes and in the view's state; once
 *        the tile's need for the user changes, it follows the need again; a click on a run still selects it
 *   RO-3 a run's state chip (vscimpb209), in a run's line and in a collapsed headline, posts `openRun` with the window,
 *        the run, its state and the window's quest; the tooltip says what it opens (the question it waits on, else its
 *        queue); the click neither folds the tile nor selects or opens the row; Enter on a chip leaves the tile alone
 *   RO-4 a window with requests from other windows not taken for 2 minutes (vscimpb214) says so in its headline
 *        (`2 requests not taken`, `1 request not taken`); none, nothing
 *   RO-5 reload needed (01b_rcy2): with the build state stubbed (this window older than the installed build) a line
 *        at the top names both builds and has Reload window, which posts `reloadWindow`; current, no line (with no
 *        windows too); the host's line from the build status (reloadLine) and its handling of the message
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;
const media = (f: string): string => readFileSync(join(__dirname, '..', '..', '..', 'media', 'runsOverview', f), 'utf-8');

function setup(state: Record<string, unknown> = {}): { w: Win; posted: Win[]; state: () => Record<string, unknown> } {
    const body = media('index.html').split('<body>')[1]?.split('<script')[0] ?? '<div id="root"></div>';
    const dom = new JSDOM(`<!DOCTYPE html><body>${body.includes('id="root"') ? body : '<div id="root"></div>'}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    const posted: Win[] = [];
    let saved: Record<string, unknown> = { ...state };
    w.acquireVsCodeApi = () => ({ postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => saved, setState: (s: Record<string, unknown>) => { saved = JSON.parse(JSON.stringify(s)); } });
    w.__INIT__ = {};
    // The window icons' shared helper (vscimpb172) loads before the page, as index.html has it.
    w.eval(readFileSync(join(__dirname, '..', '..', '..', 'media', 'shared', 'windowFront.js'), 'utf-8') + '\n;\n' + media('main.js'));
    return { w, posted, state: () => saved };
}
const send = (w: Win, windows: unknown[]): void => { w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'runs', windows } })); };
const run = (name: string, state: string): Record<string, unknown> => ({ run: name, state, process: 'p', position: 'a', pending: 0 });
const WINDOWS = (needs: boolean): unknown[] => [
    { windowId: 'me', quest: 'quest-a', isThisWindow: true, alive: true, runs: [run('zeta', 'running'), run('alpha', needs ? 'waiting for user' : 'idle'), run('mid', 'paused')] },
    { windowId: 'other', quest: 'quest-b', isThisWindow: false, alive: true, runs: [run('b2', 'idle'), run('b1', 'running')] },
];
const tile = (w: Win, id: string): Win => w.document.querySelector(`.window[data-window-id="${id}"]`);

describe('@TOM › RUNS: the window tiles fold', () => {
    test('RUOV-1: expanded when a run needs the user, collapsed with the badges otherwise', () => {
        const { w } = setup();
        send(w, WINDOWS(true));
        assert.ok(tile(w, 'me').classList.contains('expanded'), 'a run waits for the user');
        assert.equal(tile(w, 'me').querySelectorAll('.run').length, 3);
        assert.equal(tile(w, 'me').querySelector('.head-badges'), null, 'expanded: no badges in the headline');
        const other = tile(w, 'other');
        assert.ok(other.classList.contains('collapsed'), 'nothing needs the user');
        assert.equal(other.querySelectorAll('.run').length, 0, 'no run rows');
        const badges = [...other.querySelectorAll('.window-head .head-badges .badge')];
        assert.deepEqual(badges.map((b: Win) => b.title.split('\n')[0]), ['Run b1: running', 'Run b2: idle'], 'in the runs\' alphabetical order');
        assert.deepEqual(badges.map((b: Win) => b.textContent), ['running', 'idle']);
        assert.ok(badges[0].classList.contains('state-running'));
        send(w, WINDOWS(false));
        assert.ok(tile(w, 'me').classList.contains('collapsed'), 'no longer needed: collapsed');
        assert.deepEqual([...tile(w, 'me').querySelectorAll('.head-badges .badge')].map((b: Win) => b.title.split('\n')[0]), ['Run alpha: idle', 'Run mid: paused', 'Run zeta: running']);
    });

    test('RUOV-2: folded by hand, kept until the need changes', () => {
        const { w, posted, state } = setup();
        send(w, WINDOWS(false));
        tile(w, 'other').querySelector('.window-head').click();
        assert.ok(tile(w, 'other').classList.contains('expanded'), 'unfolded by hand');
        assert.equal(tile(w, 'other').querySelector('.head-badges'), null);
        send(w, WINDOWS(false));
        assert.ok(tile(w, 'other').classList.contains('expanded'), 'kept across a refresh');
        assert.deepEqual((state().folded as Record<string, unknown>).other, { expanded: true, needsUser: false }, 'in the view\'s state');
        // Restored from the view's state.
        const again = setup(state());
        send(again.w, WINDOWS(false));
        assert.ok(tile(again.w, 'other').classList.contains('expanded'));
        // Folded by hand while it needs the user; once the need goes, it follows it.
        send(w, WINDOWS(true));
        const head = tile(w, 'me').querySelector('.window-head');
        head.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        assert.ok(tile(w, 'me').classList.contains('collapsed'), 'Enter folds it');
        send(w, WINDOWS(true));
        assert.ok(tile(w, 'me').classList.contains('collapsed'), 'kept while the need is the same');
        send(w, WINDOWS(false));
        send(w, WINDOWS(true));
        assert.ok(tile(w, 'me').classList.contains('expanded'), 'the need changed: it follows it again');
        // A run row still selects its run.
        tile(w, 'me').querySelector('.run[data-run="mid"]').click();
        assert.deepEqual(posted.filter((m) => m.type === 'selectRun').at(-1), { type: 'selectRun', windowId: 'me', run: 'mid' });
    });

    test('RUOV-3: a run\'s state chip opens the run', () => {
        const { w, posted } = setup();
        send(w, WINDOWS(true));
        // In a run's line of this window: the question it waits on.
        const alpha = tile(w, 'me').querySelector('.run[data-run="alpha"] [data-open-run]');
        assert.ok(alpha, 'the chip is a button');
        assert.equal(alpha.tagName, 'BUTTON');
        assert.equal(alpha.title, 'Open quest-a, run alpha: the question it waits on');
        const before = posted.length;
        alpha.click();
        assert.deepEqual(posted.slice(before), [{ type: 'openRun', windowId: 'me', run: 'alpha', state: 'waiting for user', quest: 'quest-a' }], 'only openRun: the row is not selected');
        // In another window's collapsed headline: its queue, that window brought to the front.
        const b1 = [...tile(w, 'other').querySelectorAll('.head-badges [data-open-run]')][0];
        assert.equal(b1.title, 'Run b1: running\nOpen quest-b, run b1: its queue (that window comes to the front)');
        b1.click();
        assert.deepEqual(posted.at(-1), { type: 'openRun', windowId: 'other', run: 'b1', state: 'running', quest: 'quest-b' });
        assert.ok(tile(w, 'other').classList.contains('collapsed'), 'the tile did not fold open');
        // Enter on a chip: the tile stays as it is.
        b1.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        assert.ok(tile(w, 'other').classList.contains('collapsed'));
    });

    test('RUOV-4: requests not taken', () => {
        const { w } = setup();
        send(w, [
            { windowId: 'a', quest: 'quest-a', isThisWindow: false, alive: true, untaken: 2, runs: [run('main', 'paused')] },
            { windowId: 'b', quest: 'quest-b', isThisWindow: false, alive: true, untaken: 1, runs: [] },
            { windowId: 'c', quest: 'quest-c', isThisWindow: false, alive: true, runs: [] },
        ]);
        const tag = (id: string): string => w.document.querySelector(`[data-window-id="${id}"] .tag.untaken`)?.textContent ?? '';
        assert.equal(tag('a'), '2 requests not taken');
        assert.equal(tag('b'), '1 request not taken');
        assert.equal(tag('c'), '');
        w.close();
    });
    test('RUOV-5: reload needed', () => {
        const { w, posted } = setup();
        const post = (reload: unknown, windows: unknown[] = WINDOWS(false)): void => {
            w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'runs', windows, reload } }));
        };
        post({ running: '151805bd 2026-12-07 18:37', installed: '1075c866 2026-12-07 20:10' });
        const banner = w.document.querySelector('#root > .reload-banner');
        assert.ok(banner, 'a line at the top');
        assert.equal(w.document.querySelector('#root').firstElementChild, banner, 'first in the view');
        assert.match(banner.textContent, /Reload needed: this window runs 151805bd 2026-12-07 18:37, installed is 1075c866 2026-12-07 20:10/);
        banner.querySelector('button.reload-window').click();
        assert.deepEqual(posted.at(-1), { type: 'reloadWindow' });
        post(null);
        assert.equal(w.document.querySelector('.reload-banner'), null, 'current: no line');
        post({ running: 'a', installed: 'b' }, []);
        assert.ok(w.document.querySelector('.reload-banner'), 'also without windows');
        w.close();
        // The host: the line from the build status (as tomAi_getWorkspaceInfo's build.reloadNeeded), and the button's message.
        const host = readFileSync(join(__dirname, '..', '..', '..', 'src', 'handlers', 'runsOverview-handler.ts'), 'utf-8');
        assert.match(host, /reload: \(\) => reloadLine\(currentBuildStatus\(\)\),/);
        assert.match(host, /if \(msg\.type === 'reloadWindow'\) \{ await vscode\.commands\.executeCommand\('workbench\.action\.reloadWindow'\); return true; \}/);
        assert.match(host, /return status\?\.reloadNeeded \? \{ running: buildLabel\(status\.running\), installed: buildLabel\(status\.installed\) \} : null;/);
    });

    const START = {
        machine: { waiting: 7, waitingNew: 2, attention: 3, attentionNew: 1 },
        quests: [{ quest: 'q9', decisions: 2, suggested: 1, total: 3, new: 1, qaUrl: '/w/all/qaPanel?quest=q9', todosUrl: '/w/all/questTodoPanel?quest=q9' }],
    };
    const activityRun = (): Record<string, unknown> => ({
        run: 'r1', state: 'paused', process: 'todo_main', position: 'Work', pending: 2,
        activity: { item: 'i1', title: 'Build the parser', since: new Date(Date.now() - 180_000).toISOString(), todo: 't7', line: 'tool tomAi_readFile', lineAt: new Date(Date.now() - 20_000).toISOString() },
    });
    const startWindows = (): unknown[] => [
        { windowId: 'me', quest: 'quest-a', workspace: 'wsA', isThisWindow: true, alive: true, waiting: { asks: 3, decisions: 2, suggested: 0, total: 5, new: 2 }, reachable: true, runs: [activityRun()] },
        { windowId: 'twin', quest: 'quest-a', workspace: 'wsB', isThisWindow: false, alive: true, waiting: { asks: 0, decisions: 0, suggested: 0, total: 0, new: 0 }, reachable: true, alsoOpenElsewhere: true, url: '/w/twin/qaPanel', runs: [run('x', 'interrupted')] },
    ];
    const sendStart = (w: Win, extra: Record<string, unknown> = {}): void => {
        w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'runs', windows: startWindows(), ...START, ...extra } }));
    };

    test('RUOV-6: the Start Page part at the desk', () => {
        const { w, posted } = setup({ folded: { me: { expanded: true, needsUser: false }, twin: { expanded: true, needsUser: false } } });
        sendStart(w);
        const head = tile(w, 'me').querySelector('.window-head');
        assert.equal(head.querySelector('.waiting').textContent, '5, 2 new');
        assert.equal(head.querySelector('.waiting-new').textContent, ', 2 new', 'the new part highlighted');
        assert.match(tile(w, 'twin').querySelector('.window-head').textContent, /also open in another window/);
        assert.ok(tile(w, 'me').querySelector('.win-front, .win-front-self'), 'the front icon at the desk');
        const summary = w.document.querySelector('.summary');
        assert.match(summary.textContent, /^Waiting for you: 7, 2 new · Needs attention: 3, 1 new$/);
        assert.equal(summary.querySelector('a'), null, 'no links at the desk');
        const quests = w.document.querySelector('details.quests-without');
        assert.ok(quests && !quests.open, 'folded');
        assert.match(quests.querySelector('summary').textContent, /^Quests without a window \(1\) 3, 1 new$/);
        assert.match(quests.querySelector('.quest-row').textContent, /q92 decisions, 1 suggested/);
        assert.equal(quests.querySelector('a'), null);
        // Resume on the paused and the interrupted run.
        const resumes = [...w.document.querySelectorAll('.resume-run')].map((b: Win) => [b.getAttribute('data-resume-window'), b.getAttribute('data-resume-run')]);
        assert.deepEqual(resumes, [['me', 'r1'], ['twin', 'x']]);
        w.document.querySelector('.resume-run').click();
        assert.deepEqual(posted.at(-1), { type: 'resumeRun', windowId: 'me', run: 'r1' });
        assert.ok(tile(w, 'me').classList.contains('expanded'), 'Resume does not fold the tile');
        // The run's activity in its tooltip.
        const tip = tile(w, 'me').querySelector('.run').title;
        assert.match(tip, /Sending: Build the parser \(3m\)/);
        assert.match(tip, /Todo: t7/);
        assert.match(tip, /Process: todo_main › Work/);
        assert.match(tip, /Pending items: 2/);
        assert.match(tip, /Last: tool tomAi_readFile \(20s ago\)/);
        // Another window's row: its details with the activity.
        tile(w, 'twin').querySelector('.run').click();
        assert.ok(tile(w, 'twin').querySelector('.details'));
        assert.equal(posted.filter((m: Win) => m.type === 'runDetail').length, 0, 'no runDetail at the desk');
    });

    test('RUOV-7: the remote mode', () => {
        const { w, posted } = setup({ folded: { me: { expanded: true, needsUser: false }, twin: { expanded: true, needsUser: false } } });
        const windows = startWindows().map((x: Win) => ({ ...x, isThisWindow: false, url: `/w/${x.windowId}/qaPanel` }));
        w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'runs', remote: true, windows, ...START, reload: null, openDetails: ['twin x'] } }));
        assert.ok(w.document.body.classList.contains('remote'));
        const link = tile(w, 'me').querySelector('a.tile-link');
        assert.equal(link.getAttribute('href'), '/w/me/qaPanel', 'the window\'s name opens its tabs');
        assert.equal(tile(w, 'me').querySelector('.win-front, .win-front-self'), null, 'no front icon');
        assert.equal(w.document.querySelector('.run-hide'), null, 'no eye');
        assert.equal(w.document.querySelector('.wt-field'), null, 'no work type');
        assert.equal(w.document.querySelector('.reload-banner'), null);
        assert.ok(tile(w, 'twin').querySelector('.details'), 'the open details from the session');
        const chip = tile(w, 'me').querySelector('[data-open-run]');
        chip.click();
        assert.deepEqual(posted.at(-1), { type: 'openRun', windowId: 'me', run: 'r1', state: 'paused', quest: 'quest-a' });
        posted.length = 0;
        tile(w, 'me').querySelector('.run').click();
        assert.deepEqual(posted, [{ type: 'runDetail', windowId: 'me', run: 'r1' }], 'a row\'s tap: its details, no selectRun');
        assert.match(tile(w, 'me').querySelector('.details').textContent, /Sending: Build the parser/);
        posted.length = 0;
        link.click();
        assert.deepEqual(posted, [], 'a link is followed, nothing posted');
        assert.ok(tile(w, 'me').classList.contains('expanded'), 'the link does not fold the tile');
        const summaryLinks = [...w.document.querySelectorAll('.summary a')].map((a: Win) => a.getAttribute('href'));
        assert.deepEqual(summaryLinks, ['/w/all/qaPanel?tab=attention']);
        const questLinks = [...w.document.querySelectorAll('.quest-row a')].map((a: Win) => [a.textContent, a.getAttribute('href')]);
        assert.deepEqual(questLinks, [['Q&A', '/w/all/qaPanel?quest=q9'], ['Todos', '/w/all/questTodoPanel?quest=q9']]);
        w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'runs', remote: true, windows, ...START, machine: { ...START.machine, notificationsUnread: 4 } } }));
        assert.match(w.document.querySelector('.summary').textContent, /Notifications: 4 unread/);
    });

    test('RUOV-8: Silence in the banner\'s place', () => {
        for (const remote of [false, true]) {
            const { w, posted } = setup();
            w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'runs', remote, windows: WINDOWS(false), silence: '' } }));
            const button = w.document.querySelector('.silence-offer .silence-workspace');
            assert.ok(button, `no silence on: Silence offered (${remote ? 'remote' : 'desk'})`);
            assert.equal(w.document.querySelector('.silence-banner'), null);
            button.click();
            assert.deepEqual(posted.at(-1), { type: 'silence' });
            w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'runs', remote, windows: WINDOWS(false), silence: 'Silenced by you (command) since 10:00' } }));
            assert.equal(w.document.querySelector('.silence-workspace'), null, 'silenced: no Silence');
            assert.ok(w.document.querySelector('.silence-banner .lift-silence'), 'the banner with Lift silence');
        }
    });

    test('RUOV-9: the header row', () => {
        for (const remote of [false, true]) {
            const { w, posted, state } = setup();
            const go: string[] = [];
            w.tomRunsNavigate = (url: string) => { go.push(url); };
            const send2 = (data: Record<string, unknown>): void => { w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'runs', remote, windows: WINDOWS(true), quests: [{ quest: 'q9', decisions: 0, suggested: 0, total: 0, new: 0 }], ...data } })); };
            send2({});
            const fold = (): Win => w.document.querySelector('.runs-toolbar [data-fold-all]');
            assert.equal(fold().getAttribute('data-fold-all'), 'collapse', 'a tile is expanded: Collapse all');
            assert.ok(w.document.querySelector('.runs-toolbar .codicon-collapse-all'));
            fold().click();
            assert.deepEqual([...w.document.querySelectorAll('.window')].map((t: Win) => t.classList.contains('collapsed')), [true, true], 'every tile collapsed');
            assert.equal(fold().getAttribute('data-fold-all'), 'expand', 'now Expand all');
            assert.ok(w.document.querySelector('.runs-toolbar .codicon-expand-all'));
            send2({});
            assert.ok(tile(w, 'me').classList.contains('collapsed'), 'a refresh keeps it');
            assert.equal((state().folded as Record<string, { expanded: boolean }>).me.expanded, false, 'in the view\'s state');
            fold().click();
            assert.deepEqual([...w.document.querySelectorAll('.window')].map((t: Win) => t.classList.contains('expanded')), [true, true], 'Expand all');
            posted.length = 0;
            w.document.querySelector('.runs-toolbar .go-to-quest').click();
            assert.deepEqual(posted, [{ type: 'goToQuest' }]);
            w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'navigate', url: '/w/other/qaPanel' } }));
            assert.deepEqual(go, ['/w/other/qaPanel'], 'followed like the tile\'s link');
            w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'showQuest', quest: 'q9' } }));
            assert.ok(w.document.querySelector('details.quests-without').open, 'the section opens');
            assert.ok(w.document.querySelector('.quest-row.picked[data-quest="q9"]'), 'its row marked');
            fold().click();
            w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'showWindow', windowId: 'other' } }));
            assert.ok(tile(w, 'other').classList.contains('expanded'), 'this window\'s tile shown');
        }
    });
});
