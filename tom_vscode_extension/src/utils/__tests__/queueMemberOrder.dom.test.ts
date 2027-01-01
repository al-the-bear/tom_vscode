/**
 * A walked group's member actions in the Prompt Queue (qmemorder1; media/shared/queueEntryRenderFunctions.js
 * renderGroupMembers, groupMemberMenu; media/shared/queueEntryMessageHandlers.js), in JSDOM with the real scripts. The
 * desk and the phone (`qe-remote`) render through the same function; the host offers the actions (`groupActions`) for a
 * GROUP item's or a group process's group, never for a release, release phase or candidates group or a prefix walk.
 *
 *   QMO-1 a GROUP item's list: Sort by priority and Remove completed on its bar (beside Select all / Reset to rules);
 *         ⋯ on each open member still to come, none on a sent, sending, completed or cancelled one
 *   QMO-2 the menu under a row: ⤒ Move to top, ⤒⛓️ after the blocking members, Remove from group, Cancel member, Pause
 *         here on every open member; Answer decisions only on a decision-needed one, Done only on the user's own,
 *         Unblock check only on a blocked one; each posts `groupMemberAction` {id, action, member}
 *         (Answer decisions: `answerMemberDecisions` with the walk's quest)
 *   QMO-3 the menu opens with its ⋯, closes with it again, when another ⋯ opens, at any other click and when one of
 *         its buttons is clicked
 *   QMO-4 a group process item: the same bar without Select all / Reset to rules, a loop mark instead of the checkbox
 *   QMO-5 without `groupActions` (a prefix walk, a release group): no order buttons, no ⋯ — only the icons; 👤 still
 *         makes the walk pause there
 *   QMO-6 the pause member: ⏸ behind its id, a click undoes it; its menu says Don't pause here; 👤 posts pause
 *   QMO-7 the legend names ⏸ and ⋯; on the phone the menu's buttons and the bar's are touch-sized
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

const media = (...parts: string[]): string => readFileSync(join(__dirname, '..', '..', '..', 'media', ...parts), 'utf-8');

function page(t: { after(fn: () => void): void }): { w: Win; posted: Array<Record<string, unknown>> } {
    const dom = new JSDOM('<body></body>', { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    const posted: Array<Record<string, unknown>> = [];
    w.__posted = posted;
    w.eval('var vscode = { postMessage: function(m) { window.__posted.push(m); } };\n'
        + [media('shared', 'todoLinks.js'), media('shared', 'queueEntryUtils.js'), media('shared', 'queueEntryRenderFunctions.js'), media('shared', 'queueEntryMessageHandlers.js')].join('\n;\n'));
    return { w, posted };
}

function list(w: Win, members: unknown[], extra: Record<string, unknown> = {}): Win {
    const box = w.document.createElement('div');
    box.innerHTML = w.renderGroupMembers({ id: 'g', status: 'pending', repeatCount: 'group:q1/g1', groupMembers: members, groupActions: { quest: 'q1', groupId: 'g1' }, ...extra }, 'g');
    w.document.body.appendChild(box);
    return box;
}

const todo = (id: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id, title: `T ${id}`, status: 'not-started', marker: 'todo', checked: true, ...extra });
const row = (box: Win, id: string): Win => box.querySelector(`.gm-row[data-member="${id}"]`);
const menuOf = (box: Win, id: string): Win => box.querySelector(`.gm-menu[data-member="${id}"]`);
const labels = (menu: Win): string[] => [...menu.querySelectorAll('button')].map((b: Win) => b.textContent);
/** A click as the webview runs it: the inline handler (jsdom does not run inline handlers here), then the event. */
const fire = (el: Win): void => {
    const code = el.getAttribute('onclick');
    if (code) { el.ownerDocument.defaultView.Function(code).call(el); }
    el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));
};

describe('a walked group\'s member actions', () => {
    test('QMO-1: the bar and the ⋯ of a GROUP item', (t) => {
        const { w } = page(t);
        const box = list(w, [
            { id: 's', status: 'completed', marker: 'sent', outcome: 'completed' },
            { id: 'r', status: 'in-progress', marker: 'sending' },
            todo('a'), todo('c', { status: 'completed', checked: false }), todo('x', { status: 'cancelled', checked: false }),
        ]);
        assert.deepEqual([...box.querySelectorAll('.gm-bar button')].map((b: Win) => b.textContent), ['Select all', 'Reset to rules', 'Sort by priority', 'Remove completed']);
        assert.deepEqual([...box.querySelectorAll('.gm-more')].map((b: Win) => b.closest('.gm-row').dataset.member), ['a'], 'only the open member still to come');
        assert.equal(menuOf(box, 'a').hidden, true, 'its menu hidden until ⋯');
        assert.equal(row(box, 'a').querySelector('.gm-more').textContent, '⋯');
    });

    test('QMO-2: the menu\'s buttons by the member\'s state', (t) => {
        const { w, posted } = page(t);
        const box = list(w, [todo('a'), todo('d', { status: 'decision-needed' }), todo('u', { userAction: true, checked: false }), todo('b', { status: 'blocked' })]);
        const common = ['⤒ Move to top', '⤒⛓️ Move to top after the blocking members'];
        const tail = ['Remove from group', 'Cancel member', '⏸ Pause here'];
        assert.deepEqual(labels(menuOf(box, 'a')), [...common, ...tail]);
        assert.deepEqual(labels(menuOf(box, 'd')), [...common, '❓ Answer decisions', ...tail]);
        assert.deepEqual(labels(menuOf(box, 'u')), [...common, '✔ Done', ...tail]);
        assert.deepEqual(labels(menuOf(box, 'b')), [...common, '⛔ Unblock check', ...tail]);
        const click = (id: string, cls: string): void => { fire(menuOf(box, id).querySelector(`.gm-act-${cls}`)); };
        click('a', 'top'); click('a', 'topAfterBlocking'); click('u', 'done'); click('b', 'unblock'); click('a', 'remove'); click('a', 'cancel'); click('a', 'pause');
        fire(box.querySelector('.gm-sort')); fire(box.querySelector('.gm-remove-completed'));
        assert.deepEqual(posted.map((m) => [m.type, m.id, m.action, m.member]), [
            ['groupMemberAction', 'g', 'top', 'a'], ['groupMemberAction', 'g', 'topAfterBlocking', 'a'], ['groupMemberAction', 'g', 'done', 'u'],
            ['groupMemberAction', 'g', 'unblock', 'b'], ['groupMemberAction', 'g', 'remove', 'a'], ['groupMemberAction', 'g', 'cancel', 'a'],
            ['groupMemberAction', 'g', 'pause', 'a'], ['groupMemberAction', 'g', 'sort', ''], ['groupMemberAction', 'g', 'removeCompleted', ''],
        ]);
        posted.length = 0;
        fire(menuOf(box, 'd').querySelector('.gm-act-decisions'));
        assert.deepEqual(posted.map((m) => [m.type, m.id, m.member, m.quest]), [['answerMemberDecisions', 'g', 'd', 'q1']]);
    });

    test('QMO-3: the menu opens and closes', (t) => {
        const { w } = page(t);
        const box = list(w, [todo('a'), todo('b')]);
        const more = (id: string): Win => row(box, id).querySelector('.gm-more');
        fire(more('a'));
        assert.equal(menuOf(box, 'a').hidden, false, 'opened by its ⋯');
        assert.ok(more('a').classList.contains('gm-more-open'));
        fire(more('b'));
        assert.deepEqual([menuOf(box, 'a').hidden, menuOf(box, 'b').hidden], [true, false], 'another ⋯ closes the first');
        fire(more('b'));
        assert.equal(menuOf(box, 'b').hidden, true, 'its ⋯ again closes it');
        fire(more('a'));
        fire(w.document.body);
        assert.equal(menuOf(box, 'a').hidden, true, 'any other click closes it');
        fire(more('a'));
        fire(menuOf(box, 'a').querySelector('.gm-act-top'));
        assert.equal(menuOf(box, 'a').hidden, true, 'a click on one of its buttons closes it');
        assert.equal(more('a').classList.contains('gm-more-open'), false);
    });

    test('QMO-4: a group process item', (t) => {
        const { w } = page(t);
        const box = list(w, [todo('a'), { id: 'r', status: 'in-progress', marker: 'sending' }], { status: 'sending', repeatCount: 1, process: { id: 'group_any', todo: 'g1' } });
        assert.deepEqual([...box.querySelectorAll('.gm-bar button')].map((b: Win) => b.textContent), ['Sort by priority', 'Remove completed'], 'no checkbox buttons: the loop decides');
        assert.equal(row(box, 'a').querySelector('.gm-box'), null);
        assert.equal(row(box, 'a').querySelector('.gm-loop').textContent, '·');
        assert.ok(row(box, 'a').querySelector('.gm-more'), 'the same menu');
    });

    test('QMO-5: no actions without groupActions', (t) => {
        const { w, posted } = page(t);
        const box = list(w, [todo('pfx1'), todo('pfx2', { userAction: true, checked: false })], { repeatCount: 'pfx*', groupActions: undefined });
        assert.deepEqual([...box.querySelectorAll('.gm-bar button')].map((b: Win) => b.textContent), ['Select all', 'Reset to rules'], 'no order buttons');
        assert.equal(box.querySelector('.gm-more'), null, 'no ⋯');
        assert.equal(box.querySelector('.gm-menu'), null);
        fire(row(box, 'pfx2').querySelector('.gm-user'));
        assert.deepEqual(posted.map((m) => [m.type, m.action, m.member]), [['groupMemberAction', 'pause', 'pfx2']], '👤 still pauses the walk there');
        const release = list(w, [todo('m1')], { groupActions: undefined });
        assert.equal(release.querySelector('.gm-more'), null, 'a release group: none either');
    });

    test('QMO-6: the pause member', (t) => {
        const { w, posted } = page(t);
        const box = list(w, [todo('a', { pause: true }), todo('u', { userAction: true, checked: false })]);
        const mark = row(box, 'a').querySelector('.gm-pause-mark');
        assert.equal(mark.textContent, '⏸');
        assert.equal(mark.previousElementSibling.className, 'gm-id', 'behind its id');
        assert.match(mark.title, /pauses when the walk reaches this member.*a click undoes it/);
        assert.equal(menuOf(box, 'a').querySelector('.gm-act-pause').textContent, '⏸ Don\'t pause here');
        fire(mark);
        fire(row(box, 'u').querySelector('.gm-user'));
        assert.deepEqual(posted.map((m) => [m.action, m.member]), [['pause', 'a'], ['pause', 'u']]);
        assert.match(row(box, 'u').querySelector('.gm-user').title, /click: the walk pauses here, for your review/);
        assert.equal(row(box, 'u').querySelector('.gm-pause-mark'), null);
    });

    test('QMO-7: the legend and the phone', (t) => {
        const { w } = page(t);
        const box = list(w, [todo('a')]);
        const legend = box.querySelector('.gm-legend').title;
        assert.ok(legend.includes('⏸  the run pauses when the walk reaches this member'));
        assert.ok(legend.includes('⋯  the member\'s actions'));
        const phone = media('queueEditor', 'phone.css');
        assert.match(phone, /body\.qe-remote \.group-members \.gm-act, body\.qe-remote \.group-members \.gm-bar button \{ font-size: 1em; padding: 6px 10px; \}/);
        assert.match(phone, /body\.qe-remote \.queue-item button[^{]*\{ min-height: 40px; min-width: 40px; \}/, 'every button in an item at least 40 px');
    });
});
