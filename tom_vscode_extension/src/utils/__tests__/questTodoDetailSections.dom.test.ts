/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The todo detail pane's sections (tododetail1; media/questTodoPanel/main.js), in a JSDOM running the real script.
 *
 *   TDS-1 the rule: an empty section shows only its header, closed and greyed, `— not set`; a filled one starts open
 *         (its summary hidden), except the closed-by-default list (QT_SECTIONS_CLOSED_BY_DEFAULT: Events and All fields
 *         (YAML)), which start closed with their summary; the fifteen sections in their order; ID, Title,
 *         Description, the status row, Your to do, Tags and Notes are plain rows, never sections
 *   TDS-2 the summaries, one per section, as the todo names them (`weekly Mon 09:00 · done 3× · next …`, …), and
 *         `open to see details` when a filled section has none
 *   TDS-3 a header click toggles the section; closed again, it shows the summary of the form as it is now; a
 *         header's add button opens its section
 *   TDS-4 Repeat and Reminders show all of their state: the rule's count, waiting state and next moment; the
 *         schedule's count and next moment, the target, the prompt, the one-shot reminders (rang, snoozed) with their
 *         add row, the due reminder
 *   TDS-5 the new fields saved through the auto-save (qtSaveTodo): blocked_until (a bad line named and not saved),
 *         remind_target (quest and run; the run defaults to `default`; no quest clears it), remind_prompt,
 *         claim_hold / claim_free, estimate (a bad duration named and not saved); emptied, each is sent empty
 *   TDS-6 blocked_until's ✓ / ✗ from the host's pub.dev verdicts (qtBlockedUntilVerdicts), and the Dependencies
 *         summary following them; Events as read-only lines; All fields (YAML) the record; spec and issue read-only
 *   TDS-8 (verblock1) each blocked_until condition with the version known and the time of its check
 *         (`— now 1.122.0 ✓ (checked 12:40)`, `— pub.dev not reachable`); Check now posts qtCheckVersionBlocks (the
 *         todo, its quest and file) and shows the host's answer; a blocked row's 📦 names each condition with its
 *         version; the phone's detail has the Blocked until section with the lines and Check now
 *   TDS-7 (rmcfollow23) a group todo's Group leases in Scope & resources: `hold the whole group` (leases:
 *         whole-group) and `ordered` shown from the record, the summary naming them, each saved through the auto-save
 *         (unticked: '' and false; a stored per-member kept); a todo that is no group has no such row and sends neither
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

const ROOT = join(__dirname, '..', '..', '..');
const media = (...p: string[]): string => readFileSync(join(ROOT, 'media', ...p), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function setup(t: { after(fn: () => void): void }): { w: Win; d: Win; posted: Win[] } {
    const dom = new JSDOM(`<body>${media('questTodoPanel', 'fragment.html')}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    const posted: Win[] = [];
    w.vscode = { postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => undefined, setState: () => undefined };
    w.eval('var qtViewConfig = {};\n' + media('shared', 'mdOverlay.js') + media('questTodoPanel', 'grouping.js') + media('questTodoPanel', 'main.js'));
    w.eval("qtCurrentQuestId = 'q1'; qtQuestList = ['q1', 'tom_uam'];");
    return { w, d: w.document, posted };
}
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const lastSave = (posted: Win[]): Win => posted.filter((m) => m.type === 'qtSaveTodo').pop();
const change = (w: Win, id: string, value: string | boolean): void => {
    const el = w.document.getElementById(id);
    if (typeof value === 'boolean') { el.checked = value; } else { el.value = value; }
    el.dispatchEvent(new w.Event('change', { bubbles: true }));
};
const header = (d: Win, key: string): Win => d.querySelector(`.qt-section-header[data-qt-section="${key}"]`);
const body = (d: Win, key: string): Win => d.querySelector(`[data-qt-section-body="${key}"]`);
const summary = (d: Win, key: string): string => d.querySelector(`[data-qt-section-summary="${key}"]`).textContent;
const isOpen = (d: Win, key: string): boolean => !header(d, key).classList.contains('collapsed') && !body(d, key).classList.contains('hidden');

const ORDER = ['decisions', 'work', 'deps', 'repeat', 'reminders', 'guidance', 'scope', 'links', 'release', 'processes', 'body', 'ondone', 'events', 'dates', 'record'];
const BARE = { id: 'b1', title: 'Bare', status: 'not-started', description: 'D' };
const FULL = {
    id: 'f1', title: 'Full', status: 'waiting-for-repeat', description: 'D', notes: 'N', created: '2026-12-01', _sourceFile: 'todos.q1.todo.yaml',
    decisions: [{ summary: 'a', decision_needed: 'A?', decision: '(a)' }, { summary: 'b', decision_needed: 'B?' }],
    work_analysis: 'First line of the analysis.\nSecond.',
    blocked_by: ['x1', 'x2'], blocked_until: ['tom_build_base >= 2.4.0'], blocking: ['y1'],
    repeat: { rule: 'weekly', weekdays: ['mon'], time: '09:00' }, repeat_count: 3, next_repeat: '2026-12-22T09:00+01:00',
    remind: { rule: 'daily', time: '08:00' }, next_remind: '2026-12-17T08:00+01:00', remind_count: 4,
    reminders: [{ at: '2026-12-18T10:00+01:00', acknowledged: '2026-12-18T10:01+01:00' }, { before: 'P1D', snoozed_until: '2026-12-19T09:00+01:00' }],
    remind_target: 'tom_uam/r2', remind_prompt: 'Look again.', due_reminded: '2026-12-15T09:00+01:00',
    guidelines: { commit: 'per-todo', dart: 'packages' }, chat_variables: { values: { a: '1', b: '2', c: '3' } }, guidelines_text: 'Be careful.',
    scope: { projects: ['p1', 'p2', 'p3'] }, resources: ['named://a', 'named://b'], claim_hold: true,
    references: [{ path: 'a.md' }, { path: 'b.md' }, { path: 'c.md' }, { url: 'https://x' }],
    spec: { provider: 'tom_uam', form: 'change', interface: 'Orders', changeItems: ['tom_uam@1.2.0#CHI-ITEM-3'] }, issue: { severity: 'high', report: { repo: 'o/r', number: 12 } },
    product: 'tom_uam', review: 'review', review_round: 2,
    processes: [{ process: 'issue', status: 'open' }, { process: 'tom_specs', position: 'p2/s3' }],
    body_type: 'text/markdown', _bodyView: { kind: 'markdown', text: '# Body' },
    on_done: { todos: ['z1', 'z2'], action: ['unblock'] }, filed_by: { quest: 'tom_specs', run: 'default' },
    on_event: [{ when: 'status', to: 'completed', action: 'notify', quest: 'q2', run: 'r1' }, { when: 'flow', flow: 'issue', action: ['unblock'] }],
    due: '2026-12-20', overdue: true, estimate: 'PT2H', author: 'alexis',
    _recordYaml: 'id: f1\nmigrated_from: old/f1\n',
};

describe('the todo detail pane\'s sections', () => {
    test('TDS-1: the rule', (t) => {
        const { w, d } = setup(t);
        assert.deepEqual(JSON.parse(w.eval('JSON.stringify(QT_SECTIONS_CLOSED_BY_DEFAULT)')), ['events', 'record'], 'the closed-by-default list');
        w.qtRenderDetail(BARE);
        assert.deepEqual([...d.querySelectorAll('.qt-section-header')].map((h: Win) => h.dataset.qtSection), ORDER, 'the sections in their order');
        for (const key of ORDER.filter((k) => k !== 'dates')) {
            assert.equal(isOpen(d, key), false, `${key}: empty is closed`);
            assert.ok(header(d, key).classList.contains('empty'), `${key}: greyed`);
            assert.equal(summary(d, key), '— not set', key);
        }
        w.qtRenderDetail(FULL);
        for (const key of ORDER) {
            assert.equal(header(d, key).classList.contains('empty'), false, `${key}: filled`);
            assert.equal(isOpen(d, key), key !== 'events' && key !== 'record', `${key}: open unless closed by default`);
        }
        assert.equal(summary(d, 'events'), '— 2 events', 'closed by default, with its summary');
        assert.equal(summary(d, 'record'), '— open to see the record');
        // Plain rows, never in a section.
        for (const id of ['qt-d-id', 'qt-d-title', 'qt-d-desc', 'qt-d-status', 'qt-d-priority', 'qt-d-role', 'qt-d-profile', 'qt-d-user-action', 'qt-d-tags', 'qt-d-notes']) {
            const el = d.getElementById(id);
            assert.ok(el, id);
            assert.equal(el.closest('.qt-section-body'), null, `${id} is not in a section`);
        }
        assert.equal(d.getElementById('qt-d-notes').value, 'N');
    });

    test('TDS-2: the summaries', (t) => {
        const { w, d } = setup(t);
        w.eval("qtTodos = [{ id: 'x1', status: 'completed' }, { id: 'x2', status: 'in-progress' }];");
        w.qtRenderDetail(FULL);
        const expected: Record<string, string> = {
            decisions: '1 open of 2',
            work: 'First line of the analysis.',
            deps: 'blocked by 2 (1 open) · waits for tom_build_base >= 2.4.0 · blocks 1',
            repeat: 'weekly Mon 09:00 · done 3× · next 2026-12-22 09:00',
            reminders: 'daily 08:00 · next 12-17 08:00 · sent 4× · 2 one-shot (1 rang) · → tom_uam/r2 · due reminder sent',
            guidance: '2 aspects · 3 variables · guideline text',
            scope: '3 projects · 2 resources · holds group claims',
            links: '4 references · spec CHI-ITEM-3 · issue #12',
            release: 'tom_uam · review on · review round 2',
            processes: 'issue: open · tom_specs at p2 › s3',
            body: 'text/markdown',
            ondone: 'unblock 2 · filed by tom_specs/default',
            events: '2 events',
            dates: 'due 12-20 (overdue) · est. 2 h',
            record: 'open to see the record',
        };
        for (const [key, text] of Object.entries(expected)) { assert.equal(summary(d, key), '— ' + text, key); }
        // Open sections hide their summary (CSS: only a closed header shows it).
        assert.match(media('questTodoPanel', 'style.css'), /\.qt-section-header:not\(\.collapsed\) \.qt-section-summary \{ display: none; \}/);
        // The rule texts and durations.
        assert.equal(w.qtRuleText({ rule: 'after', every: 2, unit: 'days' }, false), 'every 2 days after done');
        assert.equal(w.qtRuleText({ rule: 'monthly', day: 'last', time: '18:00', until: '2027-01-31' }, false), 'monthly on the last day 18:00 until 2027-01-31');
        assert.equal(w.qtRuleText({ rule: 'yearly', month: 3, nth: 1, weekday: 'fri', count: 5 }, false), 'yearly in Mar on the first Fri (5×)');
        assert.equal(w.qtRuleText({ rule: 'manual' }, false), 'by hand');
        assert.equal(w.qtDurationText('PT1H30M'), '1 h 30 min');
        assert.equal(w.qtDurationText('P1D'), '1 d');
        // A filled section without anything to say: `open to see details`.
        assert.equal(w.qtSectionSummaryText({ filled: true, summary: '' }), '— open to see details');
        // Dates with only a creation date.
        assert.deepEqual({ ...w.qtSumDates({ created: '2026-12-01' }) }, { filled: true, summary: 'created 2026-12-01' });
        assert.deepEqual({ ...w.qtSumRepeat({ repeat: { rule: 'manual' }, status: 'waiting-for-repeat' }) }, { filled: true, summary: 'by hand · waits to be repeated by hand' });
    });

    test('TDS-3: toggling, the summary of the form, the add button', (t) => {
        const { w, d } = setup(t);
        w.qtRenderDetail({ ...BARE, work_analysis: 'Old.' });
        assert.equal(isOpen(d, 'work'), true);
        change(w, 'qt-d-work-analysis', 'New first line.\nmore');
        header(d, 'work').click();
        assert.equal(isOpen(d, 'work'), false);
        assert.equal(summary(d, 'work'), '— New first line.', 'the form as it is now');
        header(d, 'work').click();
        assert.equal(isOpen(d, 'work'), true);
        // Emptied and closed: `not set`, greyed.
        change(w, 'qt-d-work-analysis', '');
        header(d, 'work').click();
        assert.equal(summary(d, 'work'), '— not set');
        assert.ok(header(d, 'work').classList.contains('empty'));
        // An empty section opens on a click, so a value can be added.
        header(d, 'repeat').click();
        assert.equal(isOpen(d, 'repeat'), true);
        // The add button of a closed section opens it.
        assert.equal(isOpen(d, 'decisions'), false);
        d.getElementById('qt-decision-add-btn').click();
        assert.equal(isOpen(d, 'decisions'), true);
    });

    test('TDS-4: Repeat and Reminders show all their state', (t) => {
        const { w, d } = setup(t);
        w.qtRenderDetail(FULL);
        const rp = body(d, 'repeat').textContent;
        assert.match(rp, /Done 3 times\. Waiting for its repetition: next 2026-12-22 09:00\+01:00\./);
        assert.equal(d.getElementById('qt-rp-rule').value, 'weekly');
        const rm = body(d, 'reminders');
        assert.match(rm.textContent, /Sent 4 reminders\. Next: 2026-12-17 08:00\+01:00/);
        assert.equal(d.getElementById('qt-rm-rule').value, 'daily');
        assert.equal(d.getElementById('qt-d-remind-quest').value, 'tom_uam');
        assert.equal(d.getElementById('qt-d-remind-run').value, 'r2');
        assert.equal(d.getElementById('qt-d-remind-prompt').value, 'Look again.');
        assert.match(rm.querySelector('#qt-rmd-list').textContent, /✓ rang/);
        assert.match(rm.querySelector('#qt-rmd-list').textContent, /💤 2026-12-19 09:00/);
        assert.ok(rm.querySelector('#qt-rmd-add'), 'the add row');
        assert.match(rm.querySelector('input[readonly]').value, /sent 2026-12-15 09:00/, 'the due reminder');
        // An open repeated todo: its count and next moment.
        w.qtRenderDetail({ ...BARE, repeat: { rule: 'daily' }, next_repeat: '2026-12-23T08:00+01:00' });
        assert.match(body(d, 'repeat').textContent, /Done 0 times\. Next: 2026-12-23 08:00\+01:00\./);
    });

    test('TDS-5: the new fields saved', async (t) => {
        const { w, d, posted } = setup(t);
        w.qtRenderDetail(BARE);
        change(w, 'qt-d-blocked-until', 'tom_build_base 2.4');
        await wait(700);
        assert.match(d.getElementById('qt-d-blocked-until-error').textContent, /"tom_build_base 2.4": each line is <package> >= x.y.z/);
        assert.equal(lastSave(posted), undefined, 'refused: not saved');
        change(w, 'qt-d-estimate', '2 hours');
        await wait(700);
        assert.match(d.getElementById('qt-d-estimate-error').textContent, /no ISO-8601 duration/);
        assert.equal(lastSave(posted), undefined);
        change(w, 'qt-d-blocked-until', 'tom_build_base >= 2.4.0\n\ntom_core > 1.0.0');
        change(w, 'qt-d-estimate', 'PT1H30M');
        change(w, 'qt-d-remind-quest', 'tom_uam');
        change(w, 'qt-d-remind-prompt', 'Ping.');
        change(w, 'qt-d-claim-hold', true);
        change(w, 'qt-d-claim-free', true);
        await wait(700);
        const save = lastSave(posted).updates;
        assert.deepEqual(
            [save.blocked_until, save.estimate, save.remind_target, save.remind_prompt, save.claim_hold, save.claim_free],
            [['tom_build_base >= 2.4.0', 'tom_core > 1.0.0'], 'PT1H30M', 'tom_uam/default', 'Ping.', true, true],
        );
        change(w, 'qt-d-remind-run', 'r5');
        await wait(700);
        assert.equal(lastSave(posted).updates.remind_target, 'tom_uam/r5');
        // Emptied: sent empty, so the host removes them.
        change(w, 'qt-d-blocked-until', '');
        change(w, 'qt-d-estimate', '');
        change(w, 'qt-d-remind-quest', '');
        change(w, 'qt-d-remind-prompt', '');
        change(w, 'qt-d-claim-hold', false);
        change(w, 'qt-d-claim-free', false);
        await wait(700);
        const cleared = lastSave(posted).updates;
        assert.deepEqual(
            [cleared.blocked_until, cleared.estimate, cleared.remind_target, cleared.remind_prompt, cleared.claim_hold, cleared.claim_free],
            [null, '', '', '', false, false],
        );
        // Shown again from the record, once the host has answered the saves (a field with unsaved input keeps it,
        // todoedit1).
        posted.filter((m) => m.type === 'qtSaveTodo').forEach(() => w.qtHandleMessage({ type: 'qtSaved', success: true, todoId: BARE.id }));
        w.qtRenderDetail({ ...BARE, blocked_until: ['a >= 1.0.0'], estimate: 'P1D', remind_target: 'q1/r1', claim_free: true });
        assert.deepEqual(
            [d.getElementById('qt-d-blocked-until').value, d.getElementById('qt-d-estimate').value, d.getElementById('qt-d-remind-quest').value, d.getElementById('qt-d-remind-run').value, d.getElementById('qt-d-claim-hold').checked, d.getElementById('qt-d-claim-free').checked],
            ['a >= 1.0.0', 'P1D', 'q1', 'r1', false, true],
        );
    });

    test('TDS-7: a group todo\'s leases and ordered', async (t) => {
        const { w, d, posted } = setup(t);
        const group = { id: 'g1', title: 'Group', status: 'group', description: 'D', comprised_of: ['a1'], leases: 'whole-group', ordered: true };
        w.qtRenderDetail(group);
        assert.match(summary(d, 'scope'), /holds the whole group · ordered/);
        assert.deepEqual([d.getElementById('qt-d-leases-whole').checked, d.getElementById('qt-d-ordered').checked], [true, true]);
        change(w, 'qt-d-leases-whole', false);
        change(w, 'qt-d-ordered', false);
        await wait(700);
        assert.deepEqual([lastSave(posted).updates.leases, lastSave(posted).updates.ordered], ['', false], 'unticked: removed');
        change(w, 'qt-d-leases-whole', true);
        change(w, 'qt-d-ordered', true);
        await wait(700);
        assert.deepEqual([lastSave(posted).updates.leases, lastSave(posted).updates.ordered], ['whole-group', true]);
        // A stored per-member stays while the box is unticked.
        posted.filter((m) => m.type === 'qtSaveTodo').forEach(() => w.qtHandleMessage({ type: 'qtSaved', success: true, todoId: group.id }));
        w.qtRenderDetail({ ...group, id: 'g2', leases: 'per-member', ordered: undefined });
        assert.equal(d.getElementById('qt-d-leases-whole').checked, false);
        change(w, 'qt-d-ordered', true);
        await wait(700);
        assert.deepEqual([lastSave(posted).updates.leases, lastSave(posted).updates.ordered], ['per-member', true]);
        // Not a group: no row, neither field sent.
        posted.filter((m) => m.type === 'qtSaveTodo').forEach(() => w.qtHandleMessage({ type: 'qtSaved', success: true, todoId: 'g2' }));
        w.qtRenderDetail(BARE);
        assert.equal(d.getElementById('qt-d-leases-whole'), null);
        assert.equal(d.getElementById('qt-d-ordered'), null);
        posted.length = 0;
        change(w, 'qt-d-claim-hold', true);
        await wait(700);
        const save = lastSave(posted).updates;
        assert.deepEqual(['leases' in save, 'ordered' in save], [false, false]);
    });

    test('TDS-6: verdicts, events, the record, spec and issue', (t) => {
        const { w, d } = setup(t);
        w.qtRenderDetail({ ...BARE, blocked_until: ['a >= 1.0.0', 'b >= 2.0.0'], on_event: FULL.on_event, _recordYaml: FULL._recordYaml, spec: FULL.spec, issue: FULL.issue, origin_correlation_id: 'o-7' });
        const marks = (): string[] => [...d.querySelectorAll('#qt-d-blocked-until-marks .qt-bu-mark')].map((m: Win) => m.textContent);
        assert.deepEqual(marks(), ['?', '?'], 'not known before the host answers');
        w.qtHandleMessage({ type: 'qtBlockedUntilVerdicts', todoId: 'b1', verdicts: { 'a >= 1.0.0': 'met', 'b >= 2.0.0': 'open' } });
        assert.deepEqual(marks(), ['✓', '✗']);
        header(d, 'deps').click();
        assert.equal(summary(d, 'deps'), '— waits for b >= 2.0.0');
        w.qtHandleMessage({ type: 'qtBlockedUntilVerdicts', todoId: 'other', verdicts: { 'b >= 2.0.0': 'met' } });
        assert.deepEqual(marks(), ['✓', '✗'], 'another todo\'s verdicts are not taken');
        assert.deepEqual([...body(d, 'events').querySelectorAll('.qt-event-line')].map((l: Win) => l.textContent),
            ['status * → completed: notify → q2/r1', 'flow issue: unblock']);
        assert.equal(body(d, 'events').querySelector('input, textarea, select'), null, 'read-only');
        assert.equal(body(d, 'record').querySelector('pre').textContent, 'id: f1\nmigrated_from: old/f1\n');
        const links = [...body(d, 'links').querySelectorAll('input[readonly]')].map((i: Win) => i.value);
        assert.deepEqual(links, ['tom_uam', 'change', 'Orders', 'tom_uam@1.2.0#CHI-ITEM-3', 'o/r#12 · high', 'o-7']);
    });
    test('TDS-8: the version beside each condition, its check time, Check now', (t) => {
        const { w, d, posted } = setup(t);
        w.qtRenderDetail({ ...BARE, sourceFile: 'todos.q1.todo.yaml', blocked_until: ['tom_x >= 1.121.0', 'tom_down >= 1.0.0'] });
        const checked = new Date(2026, 11, 31, 12, 40).toISOString();
        const today = new Date();
        w.qtHandleMessage({
            type: 'qtBlockedUntilVerdicts', todoId: 'b1', verdicts: { 'tom_x >= 1.121.0': 'met', 'tom_down >= 1.0.0': 'unknown' },
            statuses: [
                { condition: 'tom_x >= 1.121.0', verdict: 'met', package: 'tom_x', op: '>=', min: '1.121.0', version: '1.122.0', checkedAt: checked },
                { condition: 'tom_down >= 1.0.0', verdict: 'unknown', package: 'tom_down', op: '>=', min: '1.0.0', reason: 'pub.dev not reachable', checkedAt: today.toISOString() },
            ],
        });
        const lines = [...d.querySelectorAll('#qt-d-blocked-until-marks .qt-bu-line')].map((l: Win) => l.textContent);
        assert.equal(lines[0], '✓ tom_x >= 1.121.0 — now 1.122.0 ✓ (checked 2026-12-31 12:40)', 'another day: with the date');
        assert.match(lines[1], /^\? tom_down >= 1\.0\.0 — pub\.dev not reachable \(checked \d\d:\d\d\)$/);
        d.querySelector('[data-qt-bu-check]').click();
        assert.deepEqual(posted.filter((m) => m.type === 'qtCheckVersionBlocks').pop(), { type: 'qtCheckVersionBlocks', todoId: 'b1', questId: 'q1', sourceFile: 'todos.q1.todo.yaml' });
        assert.equal(d.querySelector('[data-qt-bu-check]').disabled, true, 'while it checks');
        w.qtHandleMessage({ type: 'qtVersionCheckDone', text: 'Version check: tom_x 1.122.0 in q1. Released: q1/b1 → not-started.' });
        assert.equal(d.getElementById('qt-bu-status').textContent, 'Version check: tom_x 1.122.0 in q1. Released: q1/b1 → not-started.');
        assert.equal(d.querySelector('[data-qt-bu-check]').disabled, false);
        // The list row of a blocked todo waiting for a version.
        const row = w.qtRenderTodoRow({ id: 'r1', title: 'r', status: 'blocked', versionBlocks: [
            { condition: 'tom_x >= 1.130.0', verdict: 'open', package: 'tom_x', op: '>=', min: '1.130.0', version: '1.122.0', checkedAt: today.toISOString() },
        ] });
        const mark = new w.DOMParser().parseFromString(row, 'text/html').querySelector('.qt-version-block');
        assert.equal(mark.textContent, '📦');
        assert.match(mark.getAttribute('title'), /^blocked until tom_x ≥ 1\.130\.0 — now 1\.122\.0 ✗ \(checked \d\d:\d\d\)\n/);
        assert.equal(w.qtRenderTodoRow({ id: 'r2', title: 'r', status: 'blocked' }).includes('qt-version-block'), false, 'none without a version blocker');
        // The phone's detail.
        w.eval('qtViewConfig.remote = true;');
        w.qtRenderDetail({ ...BARE, blocked_until: ['tom_x >= 1.121.0'] });
        assert.deepEqual([...d.querySelectorAll('#qt-remote-blocked-until .qt-bu-line')].map((l: Win) => l.textContent), ['blocked until tom_x ≥ 1.121.0 — now 1.122.0 ✓ (checked 2026-12-31 12:40)'],
            'the statuses known');
        assert.ok(d.querySelector('.qt-remote-section [data-qt-bu-check]'), 'Check now on the phone');
    });
});
