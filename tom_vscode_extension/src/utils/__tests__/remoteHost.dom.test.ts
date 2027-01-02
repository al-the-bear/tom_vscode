/**
 * The remote host script and header bar (media/remote/host.js, nav.js) in a JSDOM with the bridge's test page
 * (media/remoteTestPage/) and a fake WebSocket.
 *
 *   RHO-1 `acquireVsCodeApi` answers once (a second call throws, as in VS Code) and `window.__tomVscodeApi` is the
 *         same host; the page's `ready` waits for the first connection, then goes as `msg` frame 1 after `open`
 *   RHO-2 `post` frames reach the page's `message` listener (a repeated `seq` ignored); messages become numbered frames
 *   RHO-3 disconnected: the bar "reconnecting", buttons disabled, a message posted meanwhile not sent; reconnect with
 *         `resume` {sessionId, lastSeq}; the same session gets what it missed without a ready message; a fresh session
 *         gets the page's `ready` again; reconnect on wake (`visibilitychange`) and the back-off growing to 30 s
 *   RHO-4 `confirm`, `pick` and `input` asks drawn as dialogs and answered as `reply` frames (a `multiline` input a text
 *         area, Enter a new line); `cancel` closes one; a dropped connection closes them
 *   RHO-5 the clipboard messages kept in the page; `notify` and `result` as toasts; `navigate`; `gone` with its links;
 *         4001 "stopped"
 *   RHO-7 (rmcfollow2) the page's reports as `log` frames: a script error and a rejected promise (kept until the socket is
 *         open, then sent), a tap swallowed while disconnected naming the button and the state; at most 30 a page load
 *   RHO-8 (rmcfollow2) the connection state shown is the latest: "connecting" set in <head> before the body exists, then
 *         "connected" while the body is parsed (it exists, DOMContentLoaded has not fired) — the deferred "connecting"
 *         must not win when DOMContentLoaded fires (the iPhone's Queue tab stayed "Connecting…" with every button greyed
 *         over a connected page)
 *   RHO-6 the header bar: drawn before the page's content, Home, the title and workspace, the tabs (active, badge),
 *         "N waiting in other windows", the note, the connection slot
 *   RHO-10 (rmcfollow16) the start page's header: the Q&A link right after Notifications, to the Q&A of the
 *          workspace's quests; none on a window's page (its Q&A tab)
 *   RHO-9 (rmcfollow15) the quest always visible: on every window-bound page (Q&A, Asks, Queue, Todos; their header
 *         model from remoteNavModel) the quest has a row of its own under Home and the menu — "Quest", its name and
 *         the window's workspace when it differs —, never cut off (it wraps); a machine-wide page's row reads "All
 *         windows"; the header is sticky at the top, over the page's own content
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- the JSDOM window and the fake socket */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';

import { remoteNavModel } from '../remoteNav.js';

const MEDIA = path.resolve(__dirname, '..', '..', '..', 'media');
const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));

class FakeSocket {
    static all: FakeSocket[] = [];
    readyState = 0;
    sent: any[] = [];
    onopen?: () => void;
    onmessage?: (e: { data: string }) => void;
    onclose?: (e: { code: number }) => void;
    onerror?: () => void;
    constructor(public url: string) { FakeSocket.all.push(this); }
    send(text: string): void { this.sent.push(JSON.parse(text)); }
    close(): void { /* the test closes it with drop() */ }
    open(): void { this.readyState = 1; this.onopen?.(); }
    frame(f: unknown): void { this.onmessage?.({ data: JSON.stringify(f) }); }
    drop(code = 1006): void { this.readyState = 3; this.onclose?.({ code }); }
    msgs(): any[] { return this.sent.filter((f) => f.t === 'msg'); }
}

function load(nav?: unknown) {
    FakeSocket.all = [];
    const html = fs.readFileSync(path.join(MEDIA, 'remoteTestPage', 'index.html'), 'utf8').replace(/<script[^>]*><\/script>/g, '');
    const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://192.168.68.52:19400/w/w1/remoteTestPage?tab=x' });
    const w = dom.window as any;
    const went: string[] = [];
    const copied: string[] = [];
    w.WebSocket = FakeSocket;
    w.__tomRemoteGo = (u: string) => went.push(u);
    Object.defineProperty(w.navigator, 'clipboard', { value: { writeText: (t: string) => { copied.push(t); return Promise.resolve(); } } });
    w.__TOM_REMOTE__ = {
        page: { windowId: 'w1', panelId: 'remoteTestPage', params: { tab: 'x' } },
        nav: nav ?? { home: '/', title: 'q1', quest: 'q1', workspace: 'ws', tabs: [
            { id: 'qa', label: 'Q&A', panelId: 'qaPanel', url: '/w/w1/qaPanel', active: false, badge: 2 },
            { id: 'queue', label: 'Queue', panelId: 'queueEditor', url: '/w/w1/queueEditor', active: true },
        ], waitingElsewhere: 3, note: 'The window was reloaded: this is its new window.' },
        readyTypes: ['ready', 'webviewReady'],
    };
    w.eval(fs.readFileSync(path.join(MEDIA, 'remote', 'host.js'), 'utf8'));
    w.eval(fs.readFileSync(path.join(MEDIA, 'remote', 'nav.js'), 'utf8'));
    const $ = (sel: string): any => w.document.querySelector(sel);
    const runPage = (): void => { w.eval(fs.readFileSync(path.join(MEDIA, 'remoteTestPage', 'main.js'), 'utf8')); };
    return { w, $, went, copied, runPage, socket: (): FakeSocket => FakeSocket.all[FakeSocket.all.length - 1] };
}

describe('the remote host script', () => {
    test('RHO-1: the API and the first connection', () => {
        const p = load();
        p.runPage();
        assert.throws(() => p.w.acquireVsCodeApi(), /already been acquired/);
        assert.equal(typeof p.w.__tomVscodeApi.postMessage, 'function');
        const s = p.socket();
        assert.equal(s.url, 'wss://192.168.68.52:19400/live?page=remoteTestPage');
        assert.deepEqual(s.sent, [], 'nothing before the socket opens');
        s.open();
        // `open`, then whether the page is in front (part-notifications: a device with a page in front gets no push).
        assert.deepEqual(s.sent, [{ v: 1, t: 'open', page: { windowId: 'w1', panelId: 'remoteTestPage', params: { tab: 'x' } } }, { v: 1, t: 'visible', visible: p.w.document.visibilityState === 'visible' }]);
        assert.deepEqual(s.msgs(), [], 'the ready message waits for opened');
        s.frame({ v: 1, t: 'opened', sessionId: 's1', init: {}, fresh: true, lastSeq: 0 });
        assert.deepEqual(s.msgs(), [{ v: 1, t: 'msg', seq: 1, message: { type: 'ready' } }]);
        assert.equal(p.w.document.body.classList.contains('tom-remote-offline'), false);
    });

    test('RHO-2: posts both ways', () => {
        const p = load();
        p.runPage();
        const s = p.socket();
        s.open();
        s.frame({ v: 1, t: 'opened', sessionId: 's1', init: {}, fresh: true, lastSeq: 0 });
        s.frame({ v: 1, t: 'post', seq: 1, message: { type: 'state', label: 'hello', count: 4 } });
        assert.equal(p.$('#rtState').textContent, 'hello');
        assert.equal(p.$('#rtCount').textContent, '4');
        s.frame({ v: 1, t: 'post', seq: 1, message: { type: 'state', label: 'again', count: 9 } });
        assert.equal(p.$('#rtState').textContent, 'hello', 'a repeated seq is ignored');
        p.$('#rtIncrement').click();
        assert.deepEqual(s.msgs().map((f) => [f.seq, f.message.type]), [[1, 'ready'], [2, 'increment']]);
    });

    test('RHO-3: disconnect, resume, a fresh session, wake', async () => {
        const p = load();
        p.runPage();
        let s = p.socket();
        s.open();
        s.frame({ v: 1, t: 'opened', sessionId: 's1', init: {}, fresh: true, lastSeq: 0 });
        s.frame({ v: 1, t: 'post', seq: 1, message: { type: 'state', label: 'one', count: 1 } });
        s.drop();
        assert.equal(p.w.document.body.classList.contains('tom-remote-offline'), true, 'buttons disabled');
        assert.match(p.$('#tomRemoteBar').textContent, /^Reconnecting/);
        assert.equal(p.$('#tomRemoteBar').hidden, false);
        p.$('#rtIncrement').click();
        assert.match(p.$('.tom-toast').textContent, /Not sent — reconnecting/);
        assert.equal(s.msgs().length, 1, 'not sent, not queued');
        assert.equal(p.w.__tomRemoteHost.status().backoff, 2000, 'the back-off grows');
        p.w.__tomRemoteHost.reconnectNow();
        s = p.socket();
        assert.equal(FakeSocket.all.length, 2);
        s.open();
        assert.deepEqual(s.sent[0].resume, { sessionId: 's1', lastSeq: 1 });
        s.frame({ v: 1, t: 'opened', sessionId: 's1', init: {}, fresh: false, lastSeq: 2 });
        s.frame({ v: 1, t: 'post', seq: 2, message: { type: 'state', label: 'missed', count: 2 } });
        assert.equal(p.$('#rtState').textContent, 'missed', 'what it missed');
        assert.deepEqual(s.msgs(), [], 'the same session: no ready message');
        assert.equal(p.$('#tomRemoteBar').hidden, true);
        // A fresh session: the page's ready message again, seq from 1.
        s.drop();
        Object.defineProperty(p.w.document, 'visibilityState', { value: 'visible', configurable: true });
        p.w.document.dispatchEvent(new p.w.Event('visibilitychange'));
        s = p.socket();
        assert.equal(FakeSocket.all.length, 3, 'reconnected on wake');
        s.open();
        s.frame({ v: 1, t: 'opened', sessionId: 's2', init: {}, fresh: true, lastSeq: 0 });
        assert.deepEqual(s.msgs().map((f) => f.message.type), ['ready']);
        // The back-off ends at 30 s.
        for (let i = 0; i < 8; i++) { p.socket().drop(); p.w.__tomRemoteHost.reconnectNow(); p.socket().drop(); }
        assert.equal(p.w.__tomRemoteHost.status().backoff, 2000, 'reconnectNow starts from 1 s again');
        const s4 = p.socket();
        s4.drop();
        await tick(1100);
        assert.ok(p.w.__tomRemoteHost.status().backoff <= 30000);
    });

    test('RHO-4: dialogs', () => {
        const p = load();
        const s = p.socket();
        s.open();
        s.frame({ v: 1, t: 'opened', sessionId: 's1', init: {}, fresh: true, lastSeq: 0 });
        s.frame({ v: 1, t: 'ask', askId: 'a1', kind: 'confirm', request: { title: 'Delete every entry?', text: 'This cannot be undone.', confirmLabel: 'Delete all' } });
        assert.equal(p.$('.tom-dialog-title').textContent, 'Delete every entry?');
        const buttons = [...p.w.document.querySelectorAll('.tom-dialog-actions button')] as any[];
        assert.deepEqual(buttons.map((b) => b.textContent), ['Cancel', 'Delete all']);
        buttons[1].click();
        assert.deepEqual(s.sent.at(-1), { v: 1, t: 'reply', askId: 'a1', value: true });
        assert.equal(p.$('.tom-dialog'), null, 'closed');
        s.frame({ v: 1, t: 'ask', askId: 'a2', kind: 'pick', request: { title: 'Which run?', items: [{ label: 'Open', separator: true }, { label: 'default', description: 'idle' }, { label: 'r2', buttons: [{ id: 'remember', tooltip: 'Remember' }] }] } });
        assert.equal(p.$('.tom-pick-separator').textContent, 'Open');
        const rows = [...p.w.document.querySelectorAll('.tom-pick-item')] as any[];
        assert.equal(rows.length, 2);
        p.$('.tom-pick-button').click();
        assert.deepEqual(s.sent.at(-1), { v: 1, t: 'reply', askId: 'a2', value: { index: 2, button: 'remember' } });
        s.frame({ v: 1, t: 'ask', askId: 'a3', kind: 'input', request: { title: 'Its id', value: 'abc', error: 'One word only.' } });
        assert.equal(p.$('.tom-input').value, 'abc');
        assert.equal(p.$('.tom-input-error').textContent, 'One word only.');
        p.$('.tom-input').value = 'abc1';
        [...p.w.document.querySelectorAll('.tom-dialog-actions button')].find((b: any) => b.textContent === 'OK').click();
        assert.deepEqual(s.sent.at(-1), { v: 1, t: 'reply', askId: 'a3', value: { value: 'abc1' } });
        // Several lines (rmcfollow8: the quest master's instruction): a text area, Enter a new line, OK sends.
        s.frame({ v: 1, t: 'ask', askId: 'a3m', kind: 'input', request: { title: 'Your instruction', value: '', multiline: true } });
        const area = p.$('textarea.tom-input.tom-input-multiline');
        assert.ok(area, 'a text area');
        area.value = 'File a todo\nand queue it';
        area.dispatchEvent(new p.w.KeyboardEvent('keydown', { key: 'Enter' }));
        assert.ok(p.$('.tom-dialog'), 'Enter does not send');
        [...p.w.document.querySelectorAll('.tom-dialog-actions button')].find((b: any) => b.textContent === 'OK').click();
        assert.deepEqual(s.sent.at(-1), { v: 1, t: 'reply', askId: 'a3m', value: { value: 'File a todo\nand queue it' } });
        s.frame({ v: 1, t: 'ask', askId: 'a4', kind: 'confirm', request: { title: 'x', confirmLabel: 'OK' } });
        s.frame({ v: 1, t: 'cancel', askId: 'a4' });
        assert.equal(p.$('.tom-dialog'), null, 'cancelled by the master');
        s.frame({ v: 1, t: 'ask', askId: 'a5', kind: 'confirm', request: { title: 'y', confirmLabel: 'OK' } });
        s.drop();
        assert.equal(p.$('.tom-dialog'), null, 'a dropped connection closes it');
    });

    test('RHO-5: clipboard, toasts, navigate, gone, stopped', async () => {
        const p = load();
        p.runPage();
        let s = p.socket();
        s.open();
        s.frame({ v: 1, t: 'opened', sessionId: 's1', init: {}, fresh: true, lastSeq: 0 });
        p.$('#rtCopy').click();
        await tick();
        assert.deepEqual(p.copied, ['copied text']);
        assert.equal(s.msgs().filter((f) => f.message.type === 'copyPrompt').length, 0, 'the master never sees it');
        s.frame({ v: 1, t: 'notify', level: 'warning', text: 'Careful.' });
        s.frame({ v: 1, t: 'result', ref: 2, ok: false, state: 'refusedHere', text: 'not available on the remote' });
        const toasts = [...p.w.document.querySelectorAll('.tom-toast')].map((t: any) => [t.className, t.textContent]);
        assert.deepEqual(toasts.slice(-2), [['tom-toast tom-toast-warning', 'Careful.'], ['tom-toast tom-toast-warning', 'not available on the remote']]);
        s.frame({ v: 1, t: 'navigate', url: '/w/all/markdownBrowser?file=a.md' });
        assert.deepEqual(p.went, ['/w/all/markdownBrowser?file=a.md']);
        s.drop(4001);
        assert.match(p.$('#tomRemoteBar').textContent, /stopped at the desk/);
        p.w.__tomRemoteHost.reconnectNow();
        s = p.socket();
        s.open();
        s.frame({ v: 1, t: 'gone', reason: 'The window is gone.', next: '/w/w9/remoteTestPage' });
        const links = [...p.w.document.querySelectorAll('#tomRemoteBar a')].map((a: any) => [a.textContent, a.getAttribute('href')]);
        assert.deepEqual(links, [['Start page', '/'], ['Open the new window', '/w/w9/remoteTestPage']]);
        assert.match(p.$('#tomRemoteBar').textContent, /^The window is gone\./);
        s.drop();
        assert.equal(FakeSocket.all.length, 2, 'gone: no reconnect');
        assert.equal(p.w.__tomRemoteHost.status().ended, true);
    });

    test('RHO-6: the header bar', () => {
        const p = load();
        const header = p.w.document.body.firstElementChild;
        assert.equal(header.id, 'tomNav', 'before the page\'s content');
        assert.equal(p.$('.tom-nav-home').getAttribute('href'), '/');
        assert.equal(p.$('.tom-nav-title').firstChild.textContent, 'q1');
        assert.equal(p.$('.tom-nav-workspace').textContent, 'window ws');
        const tabs = [...p.w.document.querySelectorAll('.tom-nav-tab')].map((a: any) => [a.dataset.tab, a.getAttribute('href'), a.classList.contains('tom-nav-tab-active'), a.querySelector('.tom-nav-badge')?.textContent]);
        assert.deepEqual(tabs, [['qa', '/w/w1/qaPanel', false, '2'], ['queue', '/w/w1/queueEditor', true, undefined]]);
        assert.equal(p.$('.tom-nav-tab-active').getAttribute('aria-current'), 'page');
        assert.equal(p.$('.tom-nav-elsewhere').textContent, '3 waiting in other windows');
        assert.equal(p.$('.tom-nav-note').textContent, 'The window was reloaded: this is its new window.');
        assert.equal(p.$('#tomNavConnection').textContent, 'connecting');
        p.socket().open();
        p.socket().frame({ v: 1, t: 'opened', sessionId: 's1', init: {}, fresh: true, lastSeq: 0 });
        assert.equal(p.$('#tomNavConnection').textContent, '');
        p.socket().drop();
        assert.equal(p.$('#tomNavConnection').textContent, 'reconnecting');
        const bare = load({ home: '/', title: 'All windows', tabs: [], waitingElsewhere: 0 });
        assert.equal(bare.$('.tom-nav-tabs'), null, 'no tabs on a machine-wide page');
        assert.equal(bare.$('.tom-nav-elsewhere'), null);
    });

    test('RHO-7: the page\'s reports', async () => {
        const p = load();
        p.runPage();
        const s = p.socket();
        p.w.dispatchEvent(new p.w.ErrorEvent('error', { message: 'x is undefined', filename: 'https://192.168.68.52:19400/media/queueEditor/main.js', lineno: 12, colno: 3 }));
        const logs = (): any[] => s.sent.filter((f: any) => f.t === 'log');
        assert.deepEqual(logs(), [], 'kept until the socket is open');
        s.open();
        s.frame({ v: 1, t: 'opened', sessionId: 's1', init: {}, fresh: true, lastSeq: 0 });
        assert.deepEqual(logs(), [{ v: 1, t: 'log', level: 'error', text: 'script error: x is undefined (/media/queueEditor/main.js:12:3)' }]);
        const rejection = new p.w.Event('unhandledrejection');
        rejection.reason = new Error('no state');
        p.w.dispatchEvent(rejection);
        assert.equal(logs().at(-1).text, 'unhandled rejection: no state');
        // Disconnected: a tap on a button is swallowed by the page's state, and said.
        s.drop();
        assert.ok(p.w.document.body.classList.contains('tom-remote-offline'));
        const b = p.w.document.createElement('button');
        b.className = 'run-tab';
        b.textContent = 'lane1';
        p.w.document.body.appendChild(b);
        b.click();
        p.w.__tomRemoteHost.reconnectNow();
        const replacement = p.socket();
        assert.notEqual(replacement, s, 'a new socket');
        replacement.open();
        replacement.frame({ v: 1, t: 'opened', sessionId: 's1', init: {}, fresh: false, lastSeq: 0 });
        assert.deepEqual(replacement.sent.filter((f: any) => f.t === 'log').map((f: any) => f.text), ['tap while reconnecting: button.run-tab "lane1"']);
        // At most 30 a page load.
        for (let i = 0; i < 40; i++) { p.w.dispatchEvent(new p.w.ErrorEvent('error', { message: `loop ${i}` })); }
        const all = [...s.sent, ...replacement.sent].filter((f: any) => f.t === 'log');
        assert.equal(all.length, 30);
    });

    test('RHO-8: the state shown is the latest, whatever order the body and the connection come in', () => {
        FakeSocket.all = [];
        // The page as Safari parses it: host.js runs in <head>, before there is a body.
        const dom = new JSDOM('<!DOCTYPE html><html><head></head></html>', { runScripts: 'outside-only', url: 'https://10.8.0.7:19400/w/w1/queueEditor' });
        const w = dom.window as any;
        w.document.documentElement.removeChild(w.document.body);
        assert.equal(w.document.body, null, 'no body yet');
        w.WebSocket = FakeSocket;
        w.__TOM_REMOTE__ = { page: { windowId: 'w1', panelId: 'queueEditor', params: {} }, nav: { home: '/', title: 'q1', tabs: [] }, readyTypes: ['getState'] };
        w.eval(fs.readFileSync(path.join(MEDIA, 'remote', 'host.js'), 'utf8'));
        // The body is being parsed: it exists, DOMContentLoaded has not fired; the connection opens meanwhile.
        w.document.documentElement.appendChild(w.document.createElement('body'));
        const s = FakeSocket.all[FakeSocket.all.length - 1];
        s.open();
        s.frame({ v: 1, t: 'opened', sessionId: 's1', init: {}, fresh: true, lastSeq: 0 });
        assert.equal(w.document.body.classList.contains('tom-remote-offline'), false, 'connected at once');
        // Parsing ends: the deferred work runs now.
        w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
        assert.equal(w.document.body.classList.contains('tom-remote-offline'), false, 'still connected after DOMContentLoaded');
        const bar = w.document.getElementById('tomRemoteBar');
        assert.ok(!bar || bar.hidden, 'no "Connecting…" bar');
        assert.equal(w.__tomRemoteConnectionState, 'connected');
        w.close();
    });

    test('RHO-9: the quest always visible on every window-bound page', () => {
        for (const panelId of ['qaPanel', 'markdownBrowser', 'queueEditor', 'questTodoPanel']) {
            const nav = remoteNavModel({ window: { windowId: 'w1', quest: 'vscode_extension', workspace: 'tom_agent_container' }, panelId });
            const p = load(nav);
            const header = p.$('#tomNav');
            const rows = [...header.children].map((c: any) => c.className);
            assert.deepEqual(rows.slice(0, 3), ['tom-nav-top', 'tom-nav-context', 'tom-nav-tabs'], `${panelId}: the quest row between the top row and the tabs`);
            assert.equal(p.$('.tom-nav-top .tom-nav-title'), null, `${panelId}: the quest is not squeezed into the top row`);
            assert.equal(p.$('.tom-nav-context-label').textContent, 'Quest');
            assert.equal(p.$('.tom-nav-context .tom-nav-title').textContent, 'vscode_extension');
            assert.equal(p.$('.tom-nav-context .tom-nav-workspace').textContent, 'window tom_agent_container');
            assert.equal(p.$('.tom-nav-tab-active').dataset.tab, { qaPanel: 'qa', markdownBrowser: 'asks', queueEditor: 'queue', questTodoPanel: 'todos' }[panelId]);
        }
        const sameName = load(remoteNavModel({ window: { windowId: 'w2', quest: 'q1', workspace: 'q1' }, panelId: 'queueEditor' }));
        assert.equal(sameName.$('.tom-nav-workspace'), null, 'the workspace only when it differs');
        const noQuest = load(remoteNavModel({ window: { windowId: 'w3', workspace: 'ws' }, panelId: 'qaPanel' }));
        assert.equal(noQuest.$('.tom-nav-context-label').textContent, 'Window');
        assert.equal(noQuest.$('.tom-nav-context .tom-nav-title').textContent, 'ws');
        const all = load(remoteNavModel({ panelId: 'userNotifications' }));
        assert.equal(all.$('.tom-nav-context .tom-nav-title').textContent, 'All windows');
        assert.equal(all.$('.tom-nav-context-label'), null);

        const css = fs.readFileSync(path.join(MEDIA, 'remote', 'nav.css'), 'utf8');
        const rule = (sel: string): string => { const m = css.match(new RegExp(`(^|\\n)${sel.replace(/\./g, '\\.')}\\s*\\{([^}]*)\\}`)); assert.ok(m, sel); return m![2]; };
        assert.match(rule('.tom-nav'), /position: sticky;[^]*top: 0;[^]*z-index: 900;/, 'stays in view while the page scrolls');
        const context = rule('.tom-nav-context');
        assert.doesNotMatch(context, /nowrap|ellipsis/, 'never cut off');
        assert.match(rule('.tom-nav-context .tom-nav-title'), /overflow-wrap: anywhere/);
    });

    test('RHO-10: the start page\'s Q&A link', () => {
        const start = load(remoteNavModel({ panelId: 'runsOverview' }));
        const top = [...start.$('.tom-nav-top').children].map((c: any) => c.className);
        assert.deepEqual(top.slice(0, 3), ['tom-nav-home', 'tom-nav-notifications', 'tom-nav-notifications tom-nav-qa'], 'beside Notifications');
        assert.equal(start.$('.tom-nav-qa').textContent, 'Q&A');
        assert.equal(start.$('.tom-nav-qa').getAttribute('href'), '/w/all/qaPanel?scope=workspace');
        assert.match(start.$('.tom-nav-qa').getAttribute('title'), /every quest of the workspace/);
        const windowPage = load(remoteNavModel({ window: { windowId: 'w1', quest: 'q1' }, panelId: 'queueEditor' }));
        assert.equal(windowPage.$('.tom-nav-qa'), null, 'a window\'s page: its Q&A tab');
    });
});
