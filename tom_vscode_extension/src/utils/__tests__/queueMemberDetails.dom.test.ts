/**
 * A walk's member rows in the Prompt Queue (qmeminfo1; media/shared/queueEntryRenderFunctions.js renderGroupMembers,
 * memberDetailMarks, memberAnswerSummary; media/shared/queueEntryStyles.css), in JSDOM with the real scripts. The
 * editor and the phone (the same page, `qe-remote`) render through the same function.
 *
 *   QMD-1 priority: a coloured dot (high / medium / low) with the priority as its tooltip; none without one
 *   QMD-2 in-group order: "↳ X" when the member depends on earlier members, the tooltip naming them
 *   QMD-3 due date: 📅 with the date, red (gm-overdue) and "Overdue" when it has passed
 *   QMD-4 a sent member: the ✓ / ⚠ mark's tooltip carries the first line of the walk's answer and the time it took,
 *         and the time stands beside the mark; without a kept start no time, without an answer the outcome alone
 *   QMD-5 its own profile or role: a chip only when the host names one (it differs from the item's)
 *   QMD-6 the legend: the list's head has an ⓘ whose tooltip names every mark (GROUP_MEMBER_MARKS)
 *   QMD-7 one line on the phone: the row never wraps (nowrap, overflow hidden), the title gives way first (ellipsis,
 *         min-width 0), the details are cut narrower under 600 px, and the row's tooltip says everything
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
    w.eval([media('shared', 'queueEntryUtils.js'), media('shared', 'queueEntryRenderFunctions.js')].join('\n;\n'));
    return w;
}

/** The rows of `members` rendered for an item (`extra` merged in). */
function rows(w: Win, members: unknown[], extra: Record<string, unknown> = {}): Win[] {
    const box = w.document.createElement('div');
    box.innerHTML = w.renderGroupMembers({ id: 'g', status: 'pending', repeatCount: 'group:q1/g', groupMembers: members, ...extra }, 'g');
    w.document.body.appendChild(box);
    return [...box.querySelectorAll('.gm-row')];
}

const todo = (id: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id, title: `T ${id}`, status: 'not-started', marker: 'todo', checked: true, ...extra });

describe('a walk\'s member rows', () => {
    test('QMD-1: priority', (t) => {
        const w = page(t);
        const [high, medium, low, none] = rows(w, [todo('a', { priority: 'high' }), todo('b', { priority: 'medium' }), todo('c', { priority: 'low' }), todo('d')]);
        assert.ok(high.querySelector('.gm-prio.gm-prio-high'));
        assert.equal(high.querySelector('.gm-prio').title, 'Priority: high');
        assert.ok(medium.querySelector('.gm-prio.gm-prio-medium'));
        assert.ok(low.querySelector('.gm-prio.gm-prio-low'));
        assert.equal(none.querySelector('.gm-prio'), null);
    });

    test('QMD-2: in-group order', (t) => {
        const w = page(t);
        const [first, second] = rows(w, [todo('a'), todo('b', { after: ['a', 'q2/x'] })]);
        assert.equal(first.querySelector('.gm-after'), null);
        assert.equal(second.querySelector('.gm-after').textContent, '↳ a, q2/x');
        assert.match(second.querySelector('.gm-after').title, /Runs after a, q2\/x, which it depends on/);
    });

    test('QMD-3: due date', (t) => {
        const w = page(t);
        const [later, overdue] = rows(w, [todo('a', { due: '2999-01-01' }), todo('b', { due: '2020-01-01', overdue: true })]);
        assert.equal(later.querySelector('.gm-due').textContent, '📅 2999-01-01');
        assert.equal(later.querySelector('.gm-due').classList.contains('gm-overdue'), false);
        assert.equal(later.querySelector('.gm-due').title, 'Due 2999-01-01');
        assert.ok(overdue.querySelector('.gm-due.gm-overdue'), 'red when it has passed');
        assert.equal(overdue.querySelector('.gm-due').title, 'Overdue: due 2020-01-01');
        assert.match(media('shared', 'queueEntryStyles.css'), /\.gm-due\.gm-overdue \{ color: var\(--vscode-errorForeground/);
    });

    test('QMD-4: a sent member\'s answer and time', (t) => {
        const w = page(t);
        const repetitionAnswers = [
            { key: 'a', text: '\n  Implemented the parser.\nSecond line.', at: '2026-12-31T10:47:00Z', startedAt: '2026-12-31T10:00:00Z' },
            { key: 'b', text: 'Left it open: a decision.', at: '2026-12-31T12:30:00Z', startedAt: '2026-12-31T11:00:00Z' },
            { key: 'c', text: 'No start kept.', at: '2026-12-31T13:00:00Z' },
        ];
        const [a, b, c, d] = rows(w, [
            { id: 'a', status: 'completed', marker: 'sent', outcome: 'completed' },
            { id: 'b', status: 'in-progress', marker: 'sent', outcome: 'needs attention' },
            { id: 'c', status: 'completed', marker: 'sent', outcome: 'completed' },
            { id: 'd', status: 'completed', marker: 'sent', outcome: 'completed' },
        ], { status: 'sent', repetitionAnswers });
        assert.equal(a.querySelector('.gm-mark').textContent, '✓');
        assert.equal(a.querySelector('.gm-mark').title, 'Sent by this item: completed (took 47 min)\nImplemented the parser.', 'the first non-empty line');
        assert.equal(a.querySelector('.gm-took').textContent, '47 min');
        assert.equal(b.querySelector('.gm-mark').textContent, '⚠');
        assert.equal(b.querySelector('.gm-mark').title, 'Sent by this item: needs attention (took 1 h 30 min)\nLeft it open: a decision.');
        assert.equal(c.querySelector('.gm-took'), null, 'no start kept: no time');
        assert.equal(c.querySelector('.gm-mark').title, 'Sent by this item: completed\nNo start kept.');
        assert.equal(d.querySelector('.gm-mark').title, 'Sent by this item: completed', 'no answer: the outcome alone');
    });

    test('QMD-5: its own profile or role', (t) => {
        const w = page(t);
        const [plain, profile, role, both] = rows(w, [todo('a'), todo('b', { profile: 'opus' }), todo('c', { role: 'reviewer' }), todo('d', { profile: 'opus', role: 'reviewer' })]);
        assert.equal(plain.querySelector('.gm-own'), null, 'the item\'s own: no chip');
        assert.equal(profile.querySelector('.gm-own').textContent, '⚙ opus');
        assert.equal(profile.querySelector('.gm-own').title, 'Runs with its own profile opus, not the item\'s');
        assert.equal(role.querySelector('.gm-own').textContent, '⚙ reviewer');
        assert.equal(both.querySelector('.gm-own').title, 'Runs with its own profile opus and role reviewer, not the item\'s');
    });

    test('QMD-6: the legend', (t) => {
        const w = page(t);
        rows(w, [todo('a')]);
        const legend = w.document.querySelector('.gm-head .gm-legend');
        assert.equal(legend.textContent, 'ⓘ');
        for (const m of w.eval('GROUP_MEMBER_MARKS') as Array<{ mark: string; text: string }>) {
            assert.ok(legend.title.includes(`${m.mark}  ${m.text}`), m.text);
        }
        assert.match(legend.title, /priority/);
        assert.match(legend.title, /target date, red when it has passed/);
    });

    test('QMD-7: one line on the phone', (t) => {
        const css = media('shared', 'queueEntryStyles.css');
        assert.match(css, /\.group-members \.gm-row \{[^}]*white-space: nowrap;[^}]*overflow: hidden;/, 'the row never wraps');
        assert.match(css, /\.group-members \.gm-title \{[^}]*text-overflow: ellipsis;[^}]*flex: 1 1 auto; min-width: 0;/, 'the title gives way first');
        const narrow = css.slice(css.indexOf('@media (max-width: 600px) {\n  .group-members'));
        assert.match(narrow, /\.gm-after, \.group-members \.gm-own, \.group-members \.gm-due, \.group-members \.gm-blockers, \.group-members \.gm-blocks \{ max-width: 6em; \}/, 'the details narrower on the phone');
        const w = page(t);
        w.document.body.classList.add('qe-remote');
        const [row] = rows(w, [todo('b1', { title: 'A long title', priority: 'high', after: ['a1'], due: '2020-01-01', overdue: true, profile: 'opus' })]);
        assert.equal(row.title, 'b1 · not-started · A long title · priority high · after a1 · overdue since 2020-01-01 · its own profile opus', 'the tooltip says it all');
        assert.deepEqual([...row.children].map((c: Win) => c.className.split(' ')[0]), ['gm-box', 'gm-states', 'gm-id', 'gm-prio', 'gm-after', 'gm-due', 'gm-own', 'gm-status', 'gm-title'], 'the order on the row');
    });
});
