/**
 * A walk's member rows show what holds a member (qmemicons1; media/shared/queueEntryRenderFunctions.js
 * memberStateMarks, GROUP_MEMBER_MARKS), in JSDOM with the real scripts. The editor and the phone (`qe-remote`)
 * render through the same function, so a prefix walk, a GROUP walk and a group run by a process show the same.
 *
 *   QMS-1 blocked: ⛔ before the id, its tooltip naming the open blockers and blocked_until; each blocker linked
 *   QMS-2 decision-needed: ❓ with the open decisions' summaries
 *   QMS-3 lease wait: ⏳🔒 on the member the item waits at only, the tooltip naming the resources and the holders
 *   QMS-4 unprotected: 🔓 (muted) on the member working without protection after Proceed anyway
 *   QMS-5 a sent or sending member shows no blocked or decision mark
 *   QMS-6 a prefix walk, a GROUP walk and a group run by a process render the same row
 *   QMS-7 the legend names the state marks; the slot is fixed-width, before the id
 *   QMS-8 (qmemicons2) blocking: ⛓️ with the open todos it blocks in the tooltip, each linked (another quest's with
 *         its quest), on any row
 *   QMS-9 user action: 👤 saying the walk passes it; its checkbox says the same (checked by hand: the walk sends it)
 *   QMS-10 the fixed order: state marks, then ⛓️, then 👤, still one row; the legend names both
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

const media = (...parts: string[]): string => readFileSync(join(__dirname, '..', '..', '..', 'media', ...parts), 'utf-8');

function page(t: { after(fn: () => void): void }): Win {
    const dom = new JSDOM('<body></body>', { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    w.eval([media('shared', 'todoLinks.js'), media('shared', 'queueEntryUtils.js'), media('shared', 'queueEntryRenderFunctions.js')].join('\n;\n'));
    return w;
}

function rows(w: Win, members: unknown[], extra: Record<string, unknown> = {}): Win[] {
    const box = w.document.createElement('div');
    box.innerHTML = w.renderGroupMembers({ id: 'g', status: 'pending', repeatCount: 'group:q1/g', groupMembers: members, ...extra }, 'g');
    w.document.body.appendChild(box);
    return [...box.querySelectorAll('.gm-row')];
}

const todo = (id: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id, title: `T ${id}`, status: 'not-started', marker: 'todo', checked: true, ...extra });

const leaseWait = {
    text: 'waits for git://github.com/o/r held by q2/r2',
    resources: ['git://github.com/o/r'],
    holders: [{ resource: 'git://github.com/o/r', quest: 'q2', run: 'r2', todo: 't9', machine: 'mbp', since: '2026-12-31T10:00:00Z', stale: true }],
};

describe('what holds a member', () => {
    test('QMS-1: blocked', (t) => {
        const w = page(t);
        const [row, bare] = rows(w, [
            todo('a', { status: 'blocked', blockedBy: ['x1', 'q2/y2'], blockedUntil: ['tom_core >= 1.2.0'] }),
            todo('b', { status: 'blocked' }),
        ]);
        const mark = row.querySelector('.gm-states .gm-blocked');
        assert.equal(mark.textContent, '⛔');
        assert.equal(mark.title, 'Blocked by x1, q2/y2; until tom_core >= 1.2.0');
        const links = [...row.querySelectorAll('.gm-blockers a.todo-id-link')];
        assert.deepEqual(links.map((a: Win) => [a.dataset.todoLink, a.dataset.todoLinkQuest]), [['x1', 'q1'], ['y2', 'q2']], 'each blocker linked, in the walk\'s quest unless named');
        assert.match(row.title, /blocked by x1, q2\/y2; until tom_core >= 1\.2\.0/);
        assert.equal(bare.querySelector('.gm-blocked').title, 'Blocked (nothing names what it waits for)');
        assert.equal(bare.querySelector('.gm-blockers'), null);
    });

    test('QMS-10: the version of a blocked_until condition (verblock1)', (t) => {
        const w = page(t);
        const [row] = rows(w, [todo('v', { status: 'blocked', blockedUntil: ['tom_x >= 1.121.0'], blockedUntilText: ['blocked until tom_x ≥ 1.121.0 — now 1.120.0 ✗ (checked 12:40)'] })]);
        assert.equal(row.querySelector('.gm-blocked').title, 'Blocked: until tom_x ≥ 1.121.0 — now 1.120.0 ✗ (checked 12:40)');
    });

    test('QMS-2: decision-needed', (t) => {
        const w = page(t);
        const [row] = rows(w, [todo('a', { status: 'decision-needed', decisions: ['Which store?', 'Keep the flag?'] })]);
        const mark = row.querySelector('.gm-states .gm-decision');
        assert.equal(mark.textContent, '❓');
        assert.equal(mark.title, 'Open decisions: Which store?; Keep the flag?');
        assert.equal(row.querySelector('.gm-blocked'), null);
    });

    test('QMS-3: the lease wait on its member only', (t) => {
        const w = page(t);
        const [waiting, other] = rows(w, [todo('a', { leaseWait }), todo('b')], { status: 'todo-blocked' });
        const mark = waiting.querySelector('.gm-states .gm-lease');
        assert.equal(mark.textContent, '⏳🔒');
        assert.equal(mark.title, 'Waits for leases: git://github.com/o/r held by q2/r2/t9 on mbp since 2026-12-31T10:00:00Z (stale)');
        assert.equal(other.querySelector('.gm-lease'), null);
        const [sending] = rows(w, [{ id: 'c', status: 'in-progress', marker: 'sending', leaseWait: { ...leaseWait, holders: [] } }], { status: 'sending' });
        assert.equal(sending.querySelector('.gm-lease').title, `Waits for leases: ${leaseWait.text}`, 'without holders: the wait\'s text');
    });

    test('QMS-4: unprotected after Proceed anyway', (t) => {
        const w = page(t);
        const [row] = rows(w, [{ id: 'a', status: 'in-progress', marker: 'sending', leaseUnprotected: ['git://github.com/o/r'] }], { status: 'sending' });
        const mark = row.querySelector('.gm-states .gm-unprotected');
        assert.equal(mark.textContent, '🔓');
        assert.equal(mark.title, 'Works unprotected (Proceed anyway): git://github.com/o/r');
        assert.match(media('shared', 'queueEntryStyles.css'), /\.group-members \.gm-unprotected \{ opacity: 0\.55; \}/, 'muted');
    });

    test('QMS-5: no hold marks on sent or sending members', (t) => {
        const w = page(t);
        const [sent, sending] = rows(w, [
            { id: 'a', status: 'blocked', marker: 'sent', outcome: 'needs attention', blockedBy: ['x'] },
            { id: 'b', status: 'decision-needed', marker: 'sending', decisions: ['d'] },
        ], { status: 'sending' });
        for (const r of [sent, sending]) {
            assert.equal(r.querySelector('.gm-blocked'), null);
            assert.equal(r.querySelector('.gm-decision'), null);
            assert.equal(r.querySelector('.gm-states').textContent, '');
        }
    });

    test('QMS-6: every walk renders the same row', (t) => {
        const w = page(t);
        const members = [todo('a', { status: 'blocked', blockedBy: ['x1'], leaseWait })];
        // The links' quest and tooltip follow the walk's quest (a prefix walk names none here): compared without them.
        const html = (extra: Record<string, unknown>): string => (rows(w, members, { status: 'todo-blocked', ...extra })[0].outerHTML as string)
            .replace(/ data-todo-link-quest="[^"]*" title="[^"]*"/g, '');
        const group = html({ repeatCount: 'group:q1/g' });
        assert.equal(html({ repeatCount: 'pfx*' }), group, 'prefix walk');
        assert.equal(html({ repeatCount: 'group:q1/g', process: 'p1' }), group, 'group run by a process');
    });

    test('QMS-7: the legend and the slot', (t) => {
        const w = page(t);
        rows(w, [todo('a')]);
        const legend = w.document.querySelector('.gm-head .gm-legend').title;
        for (const mark of ['⛔', '❓', '⏳🔒', '🔓']) { assert.ok(legend.includes(`${mark}  `), mark); }
        const keys = w.eval('GROUP_MEMBER_MARKS.slice(0, 4).map(function(m) { return m.key; }).join()') as string;
        assert.equal(keys, 'blocked,decision,lease,unprotected');
        assert.match(media('shared', 'queueEntryStyles.css'), /\.group-members \.gm-states \{ flex: none; min-width: 1\.4em;/, 'fixed width');
        const [row] = rows(w, [todo('b', { status: 'blocked', blockedBy: ['x'] })]);
        const order = [...row.children].map((c: Win) => c.className.split(' ')[0]);
        assert.ok(order.indexOf('gm-states') < order.indexOf('gm-id'), 'before the id');
    });

    test('QMS-8: blocking', (t) => {
        const w = page(t);
        const [row, sent, plain] = rows(w, [
            todo('a', { blocking: ['b1', 'q2/c2'] }),
            { id: 's', status: 'completed', marker: 'sent', outcome: 'completed', blocking: ['b1'] },
            todo('p'),
        ]);
        const mark = row.querySelector('.gm-states .gm-blocking');
        assert.equal(mark.textContent, '⛓️', 'the todo panel\'s mark (qtBlockingMark)');
        assert.equal(mark.title, 'Blocks: b1, q2/c2');
        const links = [...row.querySelectorAll('.gm-blocks a.todo-id-link')];
        assert.deepEqual(links.map((x: Win) => [x.dataset.todoLink, x.dataset.todoLinkQuest, x.textContent]), [['b1', 'q1', 'b1'], ['c2', 'q2', 'q2/c2']], 'linked; another quest\'s shows its quest');
        assert.match(row.title, /blocks: b1, q2\/c2/);
        assert.ok(sent.querySelector('.gm-blocking'), 'on any row, as the todo panel marks it');
        assert.equal(plain.querySelector('.gm-blocking'), null);
        assert.equal(plain.querySelector('.gm-blocks'), null);
    });

    test('QMS-9: user action', (t) => {
        const w = page(t);
        const [byRule, byHand] = rows(w, [
            todo('u', { userAction: true, checked: false, byRule: false }),
            todo('v', { userAction: true, checked: true, chosen: true }),
        ]);
        const mark = byRule.querySelector('.gm-states .gm-user');
        assert.equal(mark.textContent, '👤');
        assert.equal(mark.title, 'Your own todo (user_action): the walk passes it, it is not sent to a model — click: the walk pauses here, for your review');
        assert.ok(mark.title.startsWith(byRule.querySelector('.gm-box').title), 'the checkbox says the same');
        assert.equal(byRule.querySelector('.gm-box').title, 'Your own todo (user_action): the walk passes it, it is not sent to a model');
        assert.equal(byHand.querySelector('.gm-box').title, 'Your own todo (user_action), checked by hand: the walk sends it to a model');
        assert.ok(byHand.querySelector('.gm-user').title.startsWith(byHand.querySelector('.gm-box').title));
        assert.equal(rows(w, [todo('n')])[0].querySelector('.gm-user'), null);
    });

    test('QMS-10: the fixed order, one row', (t) => {
        const w = page(t);
        w.document.body.classList.add('qe-remote');
        const [row] = rows(w, [todo('a', { status: 'blocked', blockedBy: ['x1'], leaseWait, blocking: ['b1'], userAction: true })], { status: 'todo-blocked' });
        const marks = [...row.querySelectorAll('.gm-states .gm-state')].map((x: Win) => x.className.replace('gm-state ', '').replace(' gm-clickable', ''));
        assert.deepEqual(marks, ['gm-blocked', 'gm-lease', 'gm-blocking', 'gm-user']);
        const order = [...row.children].map((c: Win) => c.className.split(' ')[0]);
        assert.deepEqual(order.slice(0, 5), ['gm-box', 'gm-states', 'gm-id', 'gm-blockers', 'gm-blocks']);
        assert.match(media('shared', 'queueEntryStyles.css'), /\.group-members \.gm-row \{[^}]*white-space: nowrap;/, 'one line');
        const legend = w.document.querySelector('.gm-head .gm-legend').title;
        assert.ok(legend.includes('⛓️  blocks open todos'));
        assert.ok(legend.includes('👤  your own todo (user_action)'));
        const keys = w.eval('GROUP_MEMBER_MARKS.slice(0, 8).map(function(m) { return m.key; }).join()') as string;
        assert.equal(keys, 'blocked,decision,lease,unprotected,blocking,user,pause,more');
    });
});
