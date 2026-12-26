/**
 * The USER NOTIFICATIONS page (media/userNotifications/) in VS Code and on the remote (the idea remote_control,
 * part-notifications), in JSDOM.
 *
 *   UNP-1 in VS Code: a row not seen before is marked new (class, badge) and the bar counts them; seen rows are plain;
 *         the row icon brings its window forward; the release explorer button is there; no remote class
 *   UNP-2 on the remote: the body's remote class (full-width rows, touch-sized buttons in the stylesheet), the row icon
 *         plain (no window to bring forward, no "gone" button), no release explorer, `openRow` unfolded once (a later
 *         fold stays), the new marks as at the desk; Answer, Dismiss and the decisions' buttons post as at the desk
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join } from 'path';
import { JSDOM } from 'jsdom';

const ROOT = join(__dirname, '..', '..', '..');
const read = (...p: string[]): string => readFileSync(join(ROOT, ...p), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function page(t: { after(fn: () => void): void }): { w: Win; doc: Win; posted: Win[]; send(state: Win): void } {
    const html = read('media', 'userNotifications', 'index.html').replace(/<script[\s\S]*?<\/script>/g, '');
    const dom = new JSDOM(html, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    const posted: Win[] = [];
    w.acquireVsCodeApi = () => ({ postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => undefined, setState: () => undefined });
    w.__INIT__ = {};
    w.eval([read('media', 'shared', 'windowFront.js'), read('media', 'shared', 'queueEntryUtils.js'), read('media', 'shared', 'queueEntryRenderFunctions.js'), read('media', 'userNotifications', 'main.js')].join('\n;\n'));
    return { w, doc: w.document, posted, send: (state) => { w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'state', ...state } })); } };
}

const ROWS = [
    { id: 'e1', type: 'askOpened', icon: 'comment-discussion', title: 'Ship tonight?', windowId: 'w2', frontWindow: 'w2', quest: 'q1', run: 'r1', at: '2026-12-26T10:00:00Z', state: 'open', key: 'ask-7', kind: 'question', details: ['Ship?'], unread: true },
    { id: 'e2', type: 'userNotified', icon: 'bell-dot', title: 'Build done', windowId: 'me', quest: 'q1', run: 'default', at: '2026-12-26T09:00:00Z', state: 'notice', details: ['All green'], release: { release: 'app@1.0.0', quest: 'q1' } },
];
const BASE = { rows: ROWS, open: 1, unread: 1, thisWindow: 'me', frontable: ['w2'], qa: {} };

describe('the USER NOTIFICATIONS page', () => {
    test('UNP-1: in VS Code', (t) => {
        const p = page(t);
        p.send({ ...BASE, remote: false });
        assert.equal(p.doc.body.classList.contains('remote'), false);
        const rows = [...p.doc.querySelectorAll('.row')] as Win[];
        assert.deepEqual(rows.map((r) => r.classList.contains('unread')), [true, false], 'the new row marked');
        assert.equal(rows[0].querySelector('.new-badge').textContent, 'new');
        assert.equal(rows[1].querySelector('.new-badge'), null);
        assert.match(p.doc.querySelector('.bar .unread-count').textContent, /^1 new$/);
        assert.ok(rows[0].querySelector('button.win-front[data-front-window="w2"]'), 'the icon brings its window forward');
        assert.ok(p.doc.querySelector('[data-release-explorer="app@1.0.0"]'), 'the release explorer');
        p.send({ ...BASE, remote: false, unread: 0, rows: ROWS.map((r) => ({ ...r, unread: undefined })) });
        assert.equal(p.doc.querySelector('.row.unread'), null, 'seen: plain');
        assert.equal(p.doc.querySelector('.bar .unread-count'), null);
    });

    test('UNP-2: on the remote', (t) => {
        const p = page(t);
        p.send({ ...BASE, remote: true, frontable: [], openRow: 'e2' });
        assert.equal(p.doc.body.classList.contains('remote'), true);
        const rows = [...p.doc.querySelectorAll('.row')] as Win[];
        assert.equal(p.doc.querySelector('.win-front'), null, 'no front button (not even a "gone" one)');
        assert.ok(rows[0].querySelector('.codicon-comment-discussion.type-askOpened'), 'the plain icon');
        assert.equal(p.doc.querySelector('[data-release-explorer]'), null, 'no release explorer on the remote');
        assert.ok(rows[1].querySelector('.details'), 'the row the URL named unfolded');
        assert.equal(rows[0].querySelector('.details'), null);
        assert.ok(rows[0].classList.contains('unread'));
        // A fold by the user stays over a refresh (openRow unfolds once).
        rows[1].querySelector('.title').click();
        p.send({ ...BASE, remote: true, frontable: [], openRow: 'e2' });
        assert.equal(p.doc.querySelectorAll('.row')[1].querySelector('.details'), null, 'folded again: stays folded');
        p.doc.querySelector('[data-answer="e1"]').click();
        assert.deepEqual(p.posted.pop(), { type: 'answer', id: 'e1' });
        p.doc.querySelector('[data-dismiss="e2"]').click();
        assert.deepEqual(p.posted.pop(), { type: 'dismiss', id: 'e2' });
        const css = read('media', 'userNotifications', 'style.css');
        assert.match(css, /body\.remote \.row-action \{ min-height: 40px;/);
        assert.match(css, /@media \(max-width: 600px\)[\s\S]*body\.remote \.row-action, body\.remote \.item-ask-btn, body\.remote \.item-ask-choice \{ min-height: 44px; \}/);
    });
});
