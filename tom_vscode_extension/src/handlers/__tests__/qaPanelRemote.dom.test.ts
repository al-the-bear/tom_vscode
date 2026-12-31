/**
 * The Q&A page's webview (media/qaPanel/, media/shared/interactionCards.js) in VS Code and on the remote (the idea
 * remote_control, part-qa), in JSDOM.
 *
 *   QRD-1 in VS Code (`remote: false`): no remote class, no Back, the `other window` link posts `bringToFront`, Copy
 *         posts `copyPrompt`, a list row only posts `select`
 *   QRD-2 on the remote: the body's remote class; a list row posts `select` and shows the entry instead of the list
 *         (one column), Back shows the list again; no `other window` link; Copy copies on the device from the state's
 *         copy texts and posts nothing; a copy entry action copies its text and still posts `entryAction`; the stylesheet
 *         has the one-column layout under 600 px, touch-sized controls on a wider screen and, on a phone, the buttons of
 *         the askInMdBrowser bar's size (rmcfollow19: padding 1px 5px, min-height 17px, 0.75em; the tabs as they are)
 *   QRD-3 on the remote: an open approval's and a plan's card post their answers with every button the desk has; a
 *         decision todo named by the URL is opened and scrolled to
 *   QRD-4 on the remote: a Needs attention run under its item (state, the end of its output, Stop posting
 *         `attentionStop`), the exit code once done; a run whose item is closed shown by itself from the state's
 *         `attentionRuns`; nothing of it in VS Code
 */

/* eslint-disable @typescript-eslint/naming-convention -- item ids as keys */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';

const EXT = path.resolve(__dirname, '..', '..', '..');
const src = (...p: string[]): string => fs.readFileSync(path.join(EXT, ...p), 'utf8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

function page(t: { after(fn: () => void): void }): { w: Json; doc: Json; posted: Json[]; copied: string[]; send(state: Json): void } {
    const dom = new JSDOM(src('media', 'qaPanel', 'index.html').replace(/<script[\s\S]*?<\/script>/g, ''), { runScripts: 'outside-only' });
    const w = dom.window as Json;
    t.after(() => w.close());
    const posted: Json[] = [];
    const copied: string[] = [];
    w.acquireVsCodeApi = () => ({ postMessage: (m: Json) => posted.push(JSON.parse(JSON.stringify(m))) });
    Object.defineProperty(w.navigator, 'clipboard', { value: { writeText: (s: string) => { copied.push(s); return Promise.resolve(); } }, configurable: true });
    w.Element.prototype.scrollIntoView = function (this: Json) { (w.__scrolled = w.__scrolled || []).push(this.getAttribute('data-key')); };
    w.__INIT__ = {};
    w.eval(src('media', 'shared', 'interactionCards.js'));
    w.eval(src('media', 'qaPanel', 'main.js'));
    return { w, doc: w.document, posted, copied, send: (state) => { w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'state', ...state } })); } };
}

const STORED = {
    key: 'q1|g-2', kind: 'answerGiven', stored: true, id: 'a2', title: 'Why slow?', time: '2026-11-19T10:00:00Z', host: 'mbp', quest: 'q1', run: 'r2',
    answerHtml: '<p>Because.</p>', prompts: [{ label: 'Next', text: 'Do the next step' }], todos: [],
    actions: [{ id: 'c1', label: 'Copy the command', kind: 'copy', copy: 'make deploy' }, { id: 'r1', label: 'Deploy', kind: 'run' }],
};
const ROWS = [
    { key: 'q1|g-2', kind: 'answerGiven', time: '2026-11-19T10:00:00Z', host: 'mbp', quest: 'q1', title: 'Why slow?', open: false, isNew: false, stored: true },
    { key: 'q1|q-1', kind: 'question', time: '2026-11-18T10:00:00Z', host: 'mbp', quest: 'q2', title: 'Which way?', open: true, otherWindow: true, frontWindow: 'w2', isNew: false },
];
const BASE = {
    tab: 'answers', filter: { scope: 'all', selected: [] }, currentQuest: 'q1', allQuests: ['q1', 'q2'], quests: ['q1', 'q2'],
    counts: {}, questions: ROWS, answers: ROWS, selected: STORED, decisions: [], suggested: [], attention: [], total: 1, unread: 0, limit: 500,
};
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 5));

describe('the Q&A page in VS Code and on the remote', () => {
    test('QRD-1: in VS Code', (t) => {
        const p = page(t);
        p.send({ ...BASE, remote: false });
        assert.equal(p.doc.body.classList.contains('remote'), false);
        assert.equal(p.doc.querySelector('[data-back]'), null, 'no Back');
        const other = p.doc.querySelector('#list .other-window');
        assert.ok(other, 'the other window link');
        other.click();
        assert.deepEqual(p.posted.pop(), { type: 'bringToFront', windowId: 'w2' });
        p.doc.querySelector('button[data-action="copyPrompt"]').click();
        assert.deepEqual(p.posted.pop(), { type: 'copyPrompt', id: 'a2', index: 0 });
        assert.deepEqual(p.copied, []);
        p.doc.querySelector('#list .item').click();
        assert.deepEqual(p.posted.pop(), { type: 'select', key: 'q1|g-2' });
        assert.equal(p.doc.getElementById('page-questions').classList.contains('show-detail'), false);
    });

    test('QRD-2: on the remote', async (t) => {
        const p = page(t);
        p.send({ ...BASE, remote: true, copy: { prompts: ['Do the next step'], records: [] } });
        assert.equal(p.doc.body.classList.contains('remote'), true);
        const questions = p.doc.getElementById('page-questions');
        assert.equal(p.doc.querySelector('#list .other-window'), null, 'no other window link');
        p.doc.querySelector('#list .item').click();
        assert.deepEqual(p.posted.pop(), { type: 'select', key: 'q1|g-2' });
        assert.equal(questions.classList.contains('show-detail'), true, 'the entry instead of the list');
        p.send({ ...BASE, remote: true, copy: { prompts: ['Do the next step'], records: [] } });
        assert.equal(questions.classList.contains('show-detail'), true, 'kept over a refresh');
        p.doc.querySelector('#detail [data-back]').click();
        assert.equal(questions.classList.contains('show-detail'), false, 'Back: the list');
        const before = p.posted.length;
        p.doc.querySelector('button[data-action="copyPrompt"]').click();
        await tick();
        assert.deepEqual(p.copied, ['Do the next step'], 'copied on the device');
        assert.equal(p.posted.length, before, 'nothing posted');
        p.doc.querySelector('button[data-entry-action="c1"]').click();
        await tick();
        assert.deepEqual(p.copied, ['Do the next step', 'make deploy']);
        assert.deepEqual(p.posted.pop(), { type: 'entryAction', tab: 'questions', key: 'q1|g-2', action: 'c1' }, 'the host records the click');
        const css = src('media', 'qaPanel', 'style.css');
        assert.match(css, /@media \(max-width: 600px\)[\s\S]*body\.remote \.page\.show-detail \.side \{ display: none; \}/);
        assert.match(css, /body\.remote button\.btn, body\.remote button\.icon \{ min-height: 40px;/);
        assert.match(src('media', 'shared', 'interactionCards.css'), /body\.remote \.ui-card button \{ min-height: 44px;/);
        const phone = /@media \(max-width: 600px\)\s*\{\s*\/\* The buttons of a phone[^]*?\{([^}]*)\}/.exec(css);
        assert.ok(phone, 'the phone\'s button rule');
        for (const decl of [/padding: 1px 5px/, /min-height: 17px/, /font-size: 0\.75em/, /line-height: 1\.2/]) { assert.match(phone[1], decl); }
        assert.match(phone[0], /body\.remote button\.btn/);
        assert.match(phone[0], /body\.remote \.ui-card button/);
        assert.doesNotMatch(phone[0], /\.tab\b/, 'the tabs keep their size');
        const ask = src('media', 'markdownBrowser', 'style.css');
        assert.match(ask, /\.ask-bar-btn \{ padding: 1px 5px; min-height: 17px; font-size: 0\.75em; line-height: 1\.2; \}/, 'the size it matches');
    });

    test('QRD-3: cards and a decision named by the URL on the remote', (t) => {
        const p = page(t);
        const approval = { key: 'q1|q-ap', kind: 'question', title: 'Tool approval', time: '2026-11-19T10:00:00Z', host: 'mbp', quest: 'q1', live: { kind: 'approval', windowId: 'me', mine: true, where: 'this window' }, interaction: { id: 'ap-1', kind: 'approval', run: 'default', title: 'Tool approval: tomAi_editFile', data: { toolName: 'tomAi_editFile', inputSummary: 'a.ts' }, createdAt: Date.now() }, questions: [], choices: [], reply: null, actions: [] };
        p.send({ ...BASE, tab: 'questions', remote: true, questions: [{ ...ROWS[1], key: 'q1|q-ap', liveId: 'ap-1', otherWindow: false }], selected: approval });
        const buttons = [...p.doc.querySelectorAll('#detail .ui-card button')].map((b: Json) => b.textContent.trim());
        assert.ok(buttons.length >= 2, `the desk's buttons: ${buttons.join(', ')}`);
        const approve = [...p.doc.querySelectorAll('#detail .ui-card button')].find((b: Json) => /^Approve$/.test(b.textContent.trim())) as Json;
        approve.click();
        assert.deepEqual(p.posted.pop(), { type: 'approval', id: 'ap-1', approved: true, approveAll: false });
        const plan = { ...approval, key: 'q1|q-pl', interaction: { id: 'pl-1', kind: 'plan', run: 'default', title: 'A plan', data: { plan: '1. do' }, createdAt: Date.now() } };
        p.send({ ...BASE, tab: 'questions', remote: true, questions: [{ ...ROWS[1], key: 'q1|q-pl', liveId: 'pl-1', otherWindow: false }], selected: plan });
        const accept = [...p.doc.querySelectorAll('#detail .ui-card button')].find((b: Json) => /Accept/.test(b.textContent)) as Json;
        accept.click();
        assert.equal(p.posted.pop().type, 'plan');
        const decision = (todoId: string): Json => ({ key: `q1|${todoId}`, quest: 'q1', todoId, title: todoId, status: 'decision-needed', isGroup: false, descriptionSummary: '', descriptionHtml: '', workAnalysisHtml: '', decisions: [{ index: 0, summary: 'Which', needed: 'Which?', neededHtml: '<p>Which?</p>', decision: '', options: [], actions: [] }], waiting: false, editable: true, time: '2026-11-19', isNew: false, actions: [] });
        p.send({ ...BASE, tab: 'decisions', remote: true, decisions: [decision('d1'), decision('d2')], selectedDecision: 'q1|d2' });
        assert.deepEqual(p.w.__scrolled, ['q1|d2'], 'scrolled to the named todo');
        const sections = [...p.doc.querySelectorAll('#page-decisions section[data-key]')] as Json[];
        const open = (s: Json): boolean => !!s.querySelector('.codicon-chevron-down');
        assert.deepEqual(sections.map(open), [false, true], 'the named todo opened');
    });

    test('QRD-4: a Needs attention run on the remote', (t) => {
        const p = page(t);
        const item = { id: 'att-1', title: 'CI waits', source: { host: 'mbp', quest: 'q1', script: 'ci' }, mode: 'notify', actions: [{ id: 'fix', label: 'Fix', kind: 'run' }], created: '2026-12-26T10:00:00Z' };
        p.send({ ...BASE, tab: 'attention', remote: true, attention: [item], attentionRuns: {} });
        assert.equal(p.doc.querySelector('.att-run'), null, 'no run yet');
        const post = (m: Json): void => { p.w.dispatchEvent(new p.w.MessageEvent('message', { data: m })); };
        post({ type: 'attentionRun', id: 'att-1', label: 'Fix', command: 'make fix', state: 'running', tail: 'step 1\nstep 2', exitCode: null, mode: 'terminal' });
        const run = p.doc.querySelector('section[data-id="att-1"] .att-run');
        assert.ok(run, 'under its item');
        assert.match(run.textContent, /Running…/);
        assert.equal(run.querySelector('.att-run-tail').textContent, 'step 1\nstep 2');
        assert.match(run.textContent, /cannot be answered from the phone/);
        run.querySelector('button[data-att-stop]').click();
        assert.deepEqual(p.posted.pop(), { type: 'attentionStop', id: 'att-1' });
        post({ type: 'attentionRun', id: 'att-1', label: 'Fix', command: 'make fix', state: 'failed', tail: 'boom', exitCode: 2, mode: 'process', note: 'background' });
        const done = p.doc.querySelector('section[data-id="att-1"] .att-run');
        assert.match(done.textContent, /Failed · exit code 2/);
        assert.match(done.textContent, /background/);
        assert.equal(done.querySelector('button[data-att-stop]'), null, 'no Stop once ended');
        // The item closed: the run shown by itself, from the state.
        p.send({ ...BASE, tab: 'attention', remote: true, attention: [], attentionRuns: { 'att-1': { type: 'attentionRun', id: 'att-1', label: 'Fix', command: 'make fix', state: 'done', tail: 'ok', exitCode: 0, mode: 'terminal' } } });
        assert.match(p.doc.querySelector('.att-runs').textContent, /Commands started from here[\s\S]*Fix[\s\S]*make fix[\s\S]*Done · exit code 0/);
        // In VS Code: nothing of it.
        const q = page(t);
        q.send({ ...BASE, tab: 'attention', remote: false, attention: [item] });
        assert.equal(q.doc.querySelector('.att-run, .att-runs'), null);
    });
});
