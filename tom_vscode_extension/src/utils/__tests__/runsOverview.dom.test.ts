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
        assert.match(host, /reload: reloadLine\(currentBuildStatus\(\)\),/);
        assert.match(host, /if \(msg\.type === 'reloadWindow'\) \{ await vscode\.commands\.executeCommand\('workbench\.action\.reloadWindow'\); return; \}/);
        assert.match(host, /return status\?\.reloadNeeded \? \{ running: buildLabel\(status\.running\), installed: buildLabel\(status\.installed\) \} : null;/);
    });
});
