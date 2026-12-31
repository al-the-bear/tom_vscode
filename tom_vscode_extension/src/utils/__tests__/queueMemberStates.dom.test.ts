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
});
