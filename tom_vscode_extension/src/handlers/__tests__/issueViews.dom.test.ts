/**
 * The issue views' webview (media/issueViews/main.js) on the issue panel engine (media/shared/issueEngine.js), in
 * JSDOM (collab_execution 11_cex1).
 *
 *   IVD-1 the engine: a facet's checklist with its values and counts; ticking narrows (any ticked value), Clear lets every
 *         row pass again; the search narrows on every word; a greyed repository shows greyed in its facet and in the
 *         note; below 340 px the root is narrow; nothing is posted by the engine
 *   IVD-2 INCOMING ISSUES: rows with report, status, awaiting-confirmation; the incoming repositories and the refused
 *         ones in the note; a click on a report posts openExternal; ↻ posts refresh
 *   IVD-3 ACCEPTED ISSUES: id, status, severity, product, candidate, change items, the report; Archived posts archived;
 *         a click on the id posts openItem with the file; the status facet in lifecycle order
 *   IVD-4 ISSUE VERIFICATION: per issue its tests with their states (passing / failing / not run) and the test-state
 *         facet; issuekit missing named; no quest: said
 *   IVD-5 the buttons (11_cex2): INCOMING's Accept, Reject, Analyse and decide (disabled without a process) and Start
 *         emergency release (disabled without a release start); ACCEPTED's status menu, New issue, Open in release
 *         planning, Confirmed / Not fixed on an issue awaiting the reporter, none on an archived one; VERIFICATION's
 *         Verify and its result line; a button's answer in the note
 *   IVD-6 INCOMING's Forward to quest… posts forward with the report; a report forwarded here is marked
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';

const EXT = path.resolve(__dirname, '..', '..', '..');
const src = (...p: string[]): string => fs.readFileSync(path.join(EXT, ...p), 'utf8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

function page(t: { after(fn: () => void): void }, mode: string): { w: Json; doc: Json; posted: Json[]; send(state: Json): void } {
    const dom = new JSDOM(src('media', 'issueViews', 'index.html').replace(/<script[\s\S]*?<\/script>/g, ''), { runScripts: 'outside-only' });
    const w = dom.window as Json;
    t.after(() => w.close());
    const posted: Json[] = [];
    w.acquireVsCodeApi = () => ({ postMessage: (m: Json) => posted.push(JSON.parse(JSON.stringify(m))) });
    w.__INIT__ = { mode };
    w.eval(src('media', 'shared', 'issueEngine.js'));
    w.eval(src('media', 'issueViews', 'main.js'));
    return { w, doc: w.document, posted, send: (state) => { w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'state', state } })); } };
}

const tick = (ms = 200): Promise<void> => new Promise((r) => setTimeout(r, ms));
const rowsText = (doc: Json): string[] => [...doc.querySelectorAll('.ie-list .ie-row .title')].map((e: Json) => e.textContent.trim());

const INCOMING = {
    quest: 'qf', repos: ['o/app', 'o/reports'], refused: ['o/shared'],
    greyed: [{ key: 'o/reports', error: 'Not Found' }],
    rows: [
        { repo: 'o/app', number: 1, title: 'Crash on start', author: 'rep', url: 'https://github.com/o/app/issues/1', status: 'in_triage', awaitingConfirmation: true, labels: ['in_triage', 'awaiting-confirmation'] },
        { repo: 'o/app', number: 2, title: 'Slow parser', author: 'ann', url: 'https://github.com/o/app/issues/2', status: 'open', awaitingConfirmation: false, labels: [] },
    ],
};

describe('the issue views\' webview (11_cex1)', () => {
    test('IVD-1: the engine', async (t) => {
        const p = page(t, 'incoming');
        assert.deepEqual(p.posted, [{ type: 'ready' }]);
        p.send(INCOMING);
        assert.deepEqual(rowsText(p.doc), ['Crash on start', 'Slow parser']);
        // The status facet's checklist.
        p.doc.querySelector('button[data-facet="status"]').click();
        const options = [...p.doc.querySelectorAll('.ie-popover .ie-option')].map((o: Json) => o.textContent.trim());
        assert.deepEqual(options, ['awaiting-confirmation 1', 'in_triage 1', 'open 1']);
        const box = p.doc.querySelector('.ie-popover input[data-value="awaiting-confirmation"]');
        box.checked = true;
        box.dispatchEvent(new p.w.Event('change', { bubbles: true }));
        assert.deepEqual(rowsText(p.doc), ['Crash on start']);
        assert.match(p.doc.querySelector('button[data-facet="status"]').textContent, /Status \(1\)/);
        p.doc.querySelector('.ie-popover button[data-clear="status"]').click();
        assert.equal(rowsText(p.doc).length, 2, 'Clear lets every row pass');
        // The repository facet: the greyed repository there, greyed.
        p.doc.querySelector('button[data-facet="repo"]').click();
        const greyed = p.doc.querySelector('.ie-popover .ie-option.ie-greyed');
        assert.match(greyed.textContent, /o\/reports 0/);
        assert.equal(greyed.getAttribute('title'), 'Not Found');
        assert.match(p.doc.querySelector('.ie-note').textContent, /1 repository could not be read: o\/reports/);
        // The search: every word.
        const search = p.doc.querySelector('.ie-search');
        search.value = 'slow PARSER';
        search.dispatchEvent(new p.w.Event('input'));
        await tick();
        assert.deepEqual(rowsText(p.doc), ['Slow parser']);
        search.value = 'slow crash';
        search.dispatchEvent(new p.w.Event('input'));
        await tick();
        assert.match(p.doc.querySelector('.ie-list').textContent, /No open report waits/);
        // The narrow layout.
        const root = p.doc.getElementById('root');
        Object.defineProperty(root, 'clientWidth', { configurable: true, get: () => 300 });
        p.w.TomIssueEngine.create(root, { facets: [], valueOf: () => '', renderRow: () => '' }).narrow();
        assert.ok(root.classList.contains('ie-narrow'));
        assert.deepEqual(p.posted, [{ type: 'ready' }], 'the engine posts nothing');
    });

    test('IVD-2: INCOMING ISSUES', (t) => {
        const p = page(t, 'incoming');
        p.send(INCOMING);
        const note = p.doc.querySelector('.ie-note').textContent;
        assert.match(note, /Incoming repositories of qf: o\/app, o\/reports\./);
        assert.match(note, /Refused — another quest takes them in too: o\/shared\./);
        const first = p.doc.querySelector('.ie-list .ie-row');
        assert.match(first.textContent, /o\/app#1.*Crash on start.*in_triage.*awaiting-confirmation.*rep/);
        first.querySelector('a[data-url]').click();
        assert.deepEqual(p.posted[p.posted.length - 1], { type: 'openExternal', url: 'https://github.com/o/app/issues/1' });
        p.doc.querySelector('[data-act="refresh"]').click();
        assert.deepEqual(p.posted[p.posted.length - 1], { type: 'refresh' });
        p.send({ quest: 'qf', repos: [], rows: [] });
        assert.match(p.doc.querySelector('.ie-note').textContent, /takes in no repository/);
    });

    test('IVD-3: ACCEPTED ISSUES', (t) => {
        const p = page(t, 'accepted');
        p.send({
            quest: 'qf', archived: false, rows: [
                { id: 'QF-alqaab', title: 'Array parser crashes', product: 'app', status: 'testing', severity: 'high', archived: false, file: 'issues.app.qf.todo.yaml', candidate: 'qf/04_cand_alqaab-x', changeItems: [], report: { repo: 'o/r', number: 17, url: 'https://github.com/o/r/issues/17' }, tests: [] },
                { id: 'QF-alqaaa', title: 'Old crash', status: 'closed', severity: 'low', archived: true, file: 'issues-archived.qf.todo.yaml', changeItems: ['app@1.0.1#CI-2'], tests: [] },
                { id: 'QF-alqaac', title: 'Cold cache', product: 'app', status: 'new', severity: 'normal', archived: false, file: 'issues.app.qf.todo.yaml', changeItems: [], tests: [] },
            ],
        });
        const rows = [...p.doc.querySelectorAll('.ie-list .ie-row')].map((r: Json) => [...r.children].map((c: Json) => c.textContent.trim()).join(' ').replace(/\s+/g, ' '));
        assert.match(rows[0], /QF-alqaab Array parser crashes app testing high candidate qf\/04_cand_alqaab-x · o\/r#17/);
        assert.match(rows[1], /QF-alqaaa Old crash \(archived\) closed low change app@1\.0\.1#CI-2/);
        p.doc.querySelector('a[data-id="QF-alqaab"]').click();
        assert.deepEqual(p.posted[p.posted.length - 1], { type: 'openItem', file: 'issues.app.qf.todo.yaml', id: 'QF-alqaab' });
        const box = p.doc.querySelector('input[data-act="archived"]');
        box.checked = true;
        box.dispatchEvent(new p.w.Event('change', { bubbles: true }));
        assert.deepEqual(p.posted[p.posted.length - 1], { type: 'archived', on: true });
        p.doc.querySelector('button[data-facet="status"]').click();
        assert.deepEqual([...p.doc.querySelectorAll('.ie-popover input[data-value]')].map((i: Json) => i.getAttribute('data-value')), ['new', 'testing', 'closed'], 'the lifecycle\'s order');
    });

    test('IVD-4: ISSUE VERIFICATION', (t) => {
        const p = page(t, 'verification');
        p.send({
            quest: 'qf', issuekit: 'missing', groups: [
                { issue: 'QF-alqaab', title: 'Array parser crashes', status: 'testing', archived: false, tests: [
                    { testId: 'QF-alqaab-PAR-1', project: 'QFAPP', module: 'parser', state: 'OK', run: '1212_1000' },
                    { testId: 'QF-alqaab-PAR-2', project: 'QFAPP', state: 'X', run: '1212_1000' },
                    { testId: 'QF-alqaab-PAR-3', project: 'QFAPP', state: 'not run' },
                ] },
                { issue: 'QF-alqaaa', title: 'Old crash', status: 'closed', archived: true, tests: [{ testId: 'QF-alqaaa-CFG-1', project: 'QFAPP', state: 'OK' }] },
            ],
        });
        const states = [...p.doc.querySelectorAll('.group')[0].querySelectorAll('.test span:last-child')].map((s: Json) => [s.textContent, s.className]);
        assert.deepEqual(states, [['OK', 'state-ok'], ['X', 'state-fail'], ['not run', 'state-none']]);
        assert.match(p.doc.querySelector('.ie-note').textContent, /issuekit was not found/);
        p.doc.querySelector('button[data-facet="state"]').click();
        const failing = p.doc.querySelector('.ie-popover input[data-value="failing"]');
        failing.checked = true;
        failing.dispatchEvent(new p.w.Event('change', { bubbles: true }));
        assert.equal(p.doc.querySelectorAll('.group').length, 1, 'only the issue with a failing test');
        p.send({ quest: '' });
        assert.match(p.doc.querySelector('.ie-note').textContent, /No quest is open in this window/);
    });

    test('IVD-5: the buttons', (t) => {
        const inc = page(t, 'incoming');
        inc.send({ ...INCOMING, canAnalyse: false, canEmergency: false });
        const row = inc.doc.querySelector('.ie-list .ie-row');
        row.querySelector('button[data-btn="accept"]').click();
        assert.deepEqual(inc.posted[inc.posted.length - 1], { type: 'accept', repo: 'o/app', title: 'Crash on start', url: 'https://github.com/o/app/issues/1', number: 1 });
        row.querySelector('button[data-btn="reject"]').click();
        assert.equal(inc.posted[inc.posted.length - 1].type, 'reject');
        const analyse = row.querySelector('button[data-btn="analyse"]');
        assert.equal(analyse.disabled, true);
        assert.match(analyse.getAttribute('title'), /no issue-evaluation process/);
        const count = inc.posted.length;
        analyse.click();
        assert.equal(inc.posted.length, count, 'a disabled button posts nothing');
        assert.equal(row.querySelector('button[data-btn="emergency"]').disabled, true);
        inc.send({ ...INCOMING, canAnalyse: true, canEmergency: true });
        inc.doc.querySelector('.ie-list .ie-row button[data-btn="analyse"]').click();
        assert.equal(inc.posted[inc.posted.length - 1].type, 'analyse');
        inc.doc.querySelector('.ie-list .ie-row button[data-btn="emergency"]').click();
        assert.deepEqual(inc.posted[inc.posted.length - 1].type, 'emergency');
        inc.w.dispatchEvent(new inc.w.MessageEvent('message', { data: { type: 'result', ok: false, text: 'Refused: no product.' } }));
        assert.match(inc.doc.querySelector('.ie-note .result.refused').textContent, /Refused: no product\./);

        const acc = page(t, 'accepted');
        acc.send({
            quest: 'qf', archived: true, canEmergency: true, rows: [
                { id: 'QF-alqaab', title: 'Array parser crashes', product: 'app', status: 'resolved', severity: 'high', archived: false, file: 'issues.app.qf.todo.yaml', candidate: 'qf/req_x', changeItems: [], tests: [], moves: [{ to: 'closed', label: 'Closed' }], awaiting: true },
                { id: 'QF-alqaac', title: 'Cold cache', product: 'app', status: 'new', severity: 'normal', archived: false, file: 'issues.app.qf.todo.yaml', changeItems: [], tests: [], moves: [{ to: 'analyzed', label: 'Analyzed' }, { to: 'wontfix', label: 'Won\'t fix' }], awaiting: false },
                { id: 'QF-alqaaa', title: 'Old crash', status: 'closed', severity: 'low', archived: true, file: 'issues-archived.qf.todo.yaml', changeItems: ['app@1.0.1#CI-2'], tests: [], moves: [], awaiting: false },
            ],
        });
        const rows = [...acc.doc.querySelectorAll('.ie-list .ie-row')];
        const select = rows[1].querySelector('select[data-btn="move"]');
        assert.deepEqual([...select.options].map((o: Json) => o.value), ['', 'analyzed', 'wontfix']);
        select.value = 'analyzed';
        select.dispatchEvent(new acc.w.Event('change', { bubbles: true }));
        assert.deepEqual(acc.posted[acc.posted.length - 1], { type: 'move', id: 'QF-alqaac', to: 'analyzed' });
        assert.equal(select.value, '', 'the menu resets');
        assert.equal(rows[1].querySelector('button[data-btn="planning"]').disabled, true, 'no candidate yet');
        rows[0].querySelector('button[data-btn="planning"]').click();
        assert.deepEqual(acc.posted[acc.posted.length - 1], { type: 'planning', id: 'QF-alqaab' });
        assert.match(rows[0].textContent, /awaiting-confirmation/);
        rows[0].querySelector('button[data-answer="notFixed"]').click();
        assert.deepEqual(acc.posted[acc.posted.length - 1], { type: 'confirmation', id: 'QF-alqaab', answer: 'notFixed' });
        assert.equal(rows[1].querySelector('button[data-btn="confirmation"]'), null, 'only an issue awaiting the reporter');
        rows[1].querySelector('button[data-btn="emergency"]').click();
        assert.deepEqual(acc.posted[acc.posted.length - 1], { type: 'emergency', id: 'QF-alqaac' });
        assert.equal(rows[2].querySelector('.actions'), null, 'an archived issue has no buttons');
        acc.doc.querySelector('button[data-btn="newIssue"]').click();
        assert.deepEqual(acc.posted[acc.posted.length - 1], { type: 'newIssue' });

        const ver = page(t, 'verification');
        // eslint-disable-next-line @typescript-eslint/naming-convention -- an issue id is the key
        ver.send({ quest: 'qf', issuekit: 'ok', results: { 'QF-alqaab': 'QF-alqaab: testing → verifying' }, groups: [
            { issue: 'QF-alqaab', title: 'Array parser crashes', status: 'verifying', archived: false, tests: [{ testId: 'QF-alqaab-PAR-1', project: 'QFAPP', state: 'OK' }] },
        ] });
        ver.doc.querySelector('button[data-btn="verify"]').click();
        assert.deepEqual(ver.posted[ver.posted.length - 1], { type: 'verify', id: 'QF-alqaab' });
        assert.equal(ver.doc.querySelector('.result[data-result="QF-alqaab"]').textContent, 'QF-alqaab: testing → verifying');
    });

    test('IVD-6: Forward to quest… and a report forwarded here', (t) => {
        const p = page(t, 'incoming');
        p.send({ quest: 'qf', repos: ['o/app'], rows: [
            { repo: 'o/app', number: 4, title: 'Belongs elsewhere', author: 'ann', url: 'https://github.com/o/app/issues/4', status: 'open', awaitingConfirmation: false, labels: [] },
            { repo: 'o/other', number: 9, title: 'Sent to us', author: 'bob', url: 'https://github.com/o/other/issues/9', status: 'open', awaitingConfirmation: false, forwarded: true, labels: ['tom-quest:qf'] },
        ] });
        const rows = [...p.doc.querySelectorAll('.ie-list .ie-row')];
        rows[0].querySelector('button[data-btn="forward"]').click();
        assert.deepEqual(p.posted[p.posted.length - 1], { type: 'forward', repo: 'o/app', title: 'Belongs elsewhere', url: 'https://github.com/o/app/issues/4', number: 4 });
        assert.equal(rows[0].querySelector('.chip.forwarded'), null);
        assert.match(rows[1].querySelector('.chip.forwarded').textContent, /forwarded here/);
    });
});
