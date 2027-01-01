/**
 * The Q&A page's webview (media/qaPanel/) and the Q&A link of USER NOTIFICATIONS (media/userNotifications/).
 *
 *   QD-1 the tabs with their "N new" counters post `tab`; the shown tab's page is visible, the other hidden
 *   QD-2 the filter on one line (vscimpb208): the scope select posts `filter`; the current, the workspace's and all
 *        quests show no list; Selected quests shows the host's label (cut, the full list as tooltip) as a button. Choosing
 *        Selected quests opens the pick list at once (posting nothing): every quest with its description, the workspace's
 *        first, a filter field, check marks; OK posts the selection, Cancel and Escape go back to the filter in force
 *   QD-3 the Questions list: newest first as given, the host (unknown when a block names none), open questions and new entries
 *        marked; a click posts `select` with the key; a question with its choices and answer; a process decision
 *   QD-4 a stored answer given: the rendered answer, its question, a suggested todo's record on demand (kept across a
 *        refresh), Add todo and Copy post, an added todo shows its id, mark unread / delete and the bar's delete
 *        buttons post (naming the tab); an answer given without a stored answer lists its suggestions by label
 *   QD-5 the Decisions tab (peqa1): one foldable section per todo waiting for decisions — id, title, status, quest, description summary,
 *        description, work analysis — each decision with its question, option letters and a field; typing posts
 *        `writeDecision` after a pause (an option at once), drafts survive refreshes; Reset todo / Answer done posts
 *        `releaseDecisions` (pending writes first) and Skip `skipDecisions`, and either takes the todo off the list at
 *        once (back when the host refuses it); Delete todo posts `deleteTodo` and the list follows the host's state
 *   QD-13 a refresh of the Decisions tab: the same markup leaves the page alone; a changed one keeps each field's dragged
 *        size, the focused field's caret and selection, and the open description folds
 *   QD-6 USER NOTIFICATIONS: the bar links the Q&A page's new entries; a click posts `openQa` with the tab
 *   QD-12 (vscimpb208) `open · other window` and the detail's window are links posting `bringToFront` with the window
 *        the host resolved (the row is not selected); the pick list of 400 quests opens in well under a second
 *   QD-8 (vscimpb186, peqa1) the Q&A editor: the Answers tab's list; a row's run, todo, open (another window) and
 *        unanswered marks; the search field (made once, kept while typing) posts `search`; an open question answered
 *        here with its card (choices, text, its prompts, Give me more details) posting the card's own message with the
 *        ask's id; an open MD Browser ask's card posts `reveal`; an answered question offers Send prompt and Give me
 *        more details
 *   QD-7 an answer's question blocks: each option a button (the agent's marked, the recommended starred), the
 *        agent's answer, a text field; a click picks an option (again: unpicks it), the picks and the typed words
 *        survive a refresh; Send prompt and Give me more details on every answer (blocks or not) post `answerPrompt`
 *        with the kind, the key, the picks and the words (the host asks run and session, needattn2); the suggested
 *        prompts stand beside them as buttons posting `sendSuggestedPrompt`, and in their own section Send… and Copy
 *   QD-14 (qasend1) a send in flight: Send prompt and Give me more details (or the suggested prompt's button) disabled
 *        until the host's `answerPromptResult`, kept over a refresh, a double click posts once; a send that went shows
 *        its line under the buttons (kept while the page is open, per card), Send prompt and Give me more details
 *        clearing the words and picks; a failed or cancelled one brings the buttons back and clears nothing
 *
 * Runs in test:handlers-serial, one file at a time (testtiming11): QAPANEL-7 opens the page in under 500 ms of real time, which files running beside it would stretch.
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

function page(t: { after(fn: () => void): void }, name = 'qaPanel'): { w: Json; doc: Json; posted: Json[]; send(state: Json): void } {
    const dom = new JSDOM(src('media', name, 'index.html').replace(/<script[\s\S]*?<\/script>/g, ''), { runScripts: 'outside-only' });
    const w = dom.window as Json;
    t.after(() => w.close());
    const posted: Json[] = [];
    w.acquireVsCodeApi = () => ({ postMessage: (m: Json) => posted.push(JSON.parse(JSON.stringify(m))) });
    w.__INIT__ = {};
    // The shared script the page loads before its own: a refresh never interrupts typing (qafocus1).
    if (name === 'qaPanel') { w.eval(src('media', 'shared', 'keepTyping.js')); }
    w.eval(src('media', name, 'main.js'));
    return { w, doc: w.document, posted, send: (state) => { w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'state', ...state } })); } };
}

const STORED = {
    key: 'q1|g-2', kind: 'answerGiven', stored: true,
    id: 'a2', title: 'Why <slow>?', time: '2026-11-19T10:00:00Z', at: '2026-11-19T10:00:00Z', host: 'mbp', quest: 'q1', run: 'r2', session: 'default@r2', queueItemId: 'item-7', tool: 'tomAi_answerUser',
    question: 'Why is it slow?',
    answerHtml: '<p>Because of <strong>x</strong>.</p>',
    prompts: [{ label: 'Next', text: 'Do the <next> step' }],
    todos: [{ quest: 'q1', id: 'x1', title: 'Follow up', record: 'id: x1\ndescription: Do <it>\n' }, { quest: 'q2', file: 'side.q2.todo.yaml', id: 'x2', title: '', record: 'id: x2\n', addedId: 'x2' }],
};
const ROWS = [
    { key: 'q1|g-2', kind: 'answerGiven', time: '2026-11-19T10:00:00Z', host: 'mbp', quest: 'q1', title: 'Why <slow>?', run: 'r2', open: false, isNew: true, stored: true, unread: true },
    { key: 'q1|q-1', kind: 'question', time: '2026-11-18T10:00:00Z', host: 'bomber', quest: 'q1', title: 'Which way?', open: true, isNew: false },
    { key: 'q1|q-6', kind: 'question', time: '2026-11-01T10:00:00Z', host: '', quest: 'q1', title: 'Old one', open: false, isNew: false },
];
const BASE = {
    tab: 'questions', filter: { scope: 'current', selected: [] }, currentQuest: 'q1', allQuests: ['q1', 'q2', 'q3'], quests: ['q1'],
    counts: { questions: 1, decisions: 2 }, questions: ROWS, selected: STORED, decisions: [], total: 1, unread: 1, limit: 500,
};

describe('the Q&A page', () => {
    test('QAPANEL-1: the tabs and their counters', (t) => {
        const { doc, posted, send } = page(t);
        assert.deepEqual(posted.shift(), { type: 'ready' });
        send(BASE);
        const tabs = [...doc.querySelectorAll('#tabs .tab')] as Json[];
        assert.deepEqual(tabs.map((b) => b.textContent), ['Questions 1 new', 'Answers', 'Decisions 2 new', 'Suggested todos', 'Needs attention', 'NA Archive', 'TODO Archive']);
        assert.ok(tabs[0].classList.contains('active'));
        assert.equal(doc.getElementById('page-questions').classList.contains('hidden'), false);
        assert.equal(doc.getElementById('page-decisions').classList.contains('hidden'), true);
        tabs[2].click();
        assert.deepEqual(posted.pop(), { type: 'tab', tab: 'decisions' });
        send({ ...BASE, tab: 'decisions', counts: { questions: 0, decisions: 0 } });
        assert.deepEqual([...doc.querySelectorAll('#tabs .tab')].map((b: Json) => b.textContent), ['Questions', 'Answers', 'Decisions', 'Suggested todos', 'Needs attention', 'NA Archive', 'TODO Archive']);
        assert.equal(doc.getElementById('page-questions').classList.contains('hidden'), true);
        assert.equal(doc.getElementById('page-decisions').classList.contains('hidden'), false);
    });

    test('QAPANEL-2: the filter', (t) => {
        const { doc, posted, send, w } = page(t);
        const CHOICES = [
            { id: 'q2', description: 'Second <quest>', workspace: true },
            { id: 'q1', description: 'First quest', workspace: true },
            { id: 'q3', description: 'Third, elsewhere', workspace: false },
        ];
        send({ ...BASE, questChoices: CHOICES, filterLabel: { text: '', title: '' } });
        const scope = doc.getElementById('scope');
        assert.deepEqual([...scope.options].map((o: Json) => o.textContent), ['Current quest (q1)', 'The workspace\'s quests', 'All quests', 'Selected quests']);
        assert.equal(doc.getElementById('questPicks'), null, 'no list for the current quest');
        scope.value = 'workspace';
        scope.dispatchEvent(new w.Event('change', { bubbles: true }));
        assert.deepEqual(posted.pop(), { type: 'filter', filter: { scope: 'workspace', selected: [] } });
        send({ ...BASE, filter: { scope: 'all', selected: [] }, quests: ['q1', 'q2', 'q3'], questChoices: CHOICES, filterLabel: { text: '', title: '' } });
        assert.doesNotMatch(doc.getElementById('filter').textContent, /q2|q3/, 'all quests: no list written out');

        // Selected quests: the pick list opens at once, posting nothing.
        const before = posted.length;
        doc.getElementById('scope').value = 'selected';
        doc.getElementById('scope').dispatchEvent(new w.Event('change', { bubbles: true }));
        assert.equal(posted.length, before, 'nothing posted on opening');
        const overlay = doc.querySelector('.qp-overlay');
        assert.ok(overlay, 'the pick list');
        assert.deepEqual([...overlay.querySelectorAll('.qp-group')].map((g: Json) => g.textContent), ['The workspace\'s quests', 'Other quests']);
        const rows = () => [...overlay.querySelectorAll('.qp-row')].map((r: Json) => [r.querySelector('.qp-id').textContent, r.querySelector('.qp-desc').textContent]);
        assert.deepEqual(rows(), [['q2', 'Second <quest>'], ['q1', 'First quest'], ['q3', 'Third, elsewhere']], 'in the host\'s order, the workspace\'s first');
        const filterField = overlay.querySelector('#qpFilter');
        filterField.value = 'elsewhere';
        filterField.dispatchEvent(new w.Event('input'));
        assert.deepEqual(rows(), [['q3', 'Third, elsewhere']], 'the filter field matches descriptions too');
        const box = overlay.querySelector('input[data-qp-quest="q3"]');
        box.checked = true;
        box.dispatchEvent(new w.Event('change', { bubbles: true }));
        filterField.value = '';
        filterField.dispatchEvent(new w.Event('input'));
        const q2 = overlay.querySelector('input[data-qp-quest="q2"]');
        q2.checked = true;
        q2.dispatchEvent(new w.Event('change', { bubbles: true }));
        assert.equal(overlay.querySelector('#qpCount').textContent, '2 chosen');
        overlay.querySelector('[data-qp="ok"]').click();
        assert.deepEqual(posted.pop(), { type: 'filter', filter: { scope: 'selected', selected: ['q2', 'q3'] } }, 'OK: the selection in the list\'s order');
        assert.equal(doc.querySelector('.qp-overlay'), null, 'closed');

        // The selection shown on the filter line: the host's label, the full list as tooltip; a click opens the list again.
        send({ ...BASE, filter: { scope: 'selected', selected: ['q2', 'q3'] }, quests: ['q2', 'q3'], questChoices: CHOICES, filterLabel: { text: 'q2, q3', title: 'q2, q3' } });
        const btn = doc.getElementById('questPicks');
        assert.match(btn.textContent, /q2, q3/);
        assert.match(btn.getAttribute('title'), /^q2, q3/);
        btn.click();
        assert.deepEqual([...doc.querySelectorAll('.qp-overlay input:checked')].map((b: Json) => b.getAttribute('data-qp-quest')), ['q2', 'q3'], 'opened with the selection checked');
        doc.querySelector('.qp-overlay [data-qp="cancel"]').click();
        assert.equal(doc.querySelector('.qp-overlay'), null);
        assert.equal(doc.getElementById('scope').value, 'selected');

        // Cancel after choosing Selected quests from another scope: the filter in force is shown again.
        send({ ...BASE, questChoices: CHOICES, filterLabel: { text: '', title: '' } });
        doc.getElementById('scope').value = 'selected';
        doc.getElementById('scope').dispatchEvent(new w.Event('change', { bubbles: true }));
        doc.querySelector('.qp-overlay').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        assert.equal(doc.querySelector('.qp-overlay'), null);
        assert.equal(doc.getElementById('scope').value, 'current');
    });

    test('QAPANEL-12: other window links, and the pick list opening at once', (t) => {
        const { doc, posted, send, w } = page(t);
        const OPEN = { key: 'q2|q-a7', kind: 'question', title: 'Release', time: '2026-12-01T09:00:00Z', host: '', quest: 'q2', open: true, liveKind: 'question', liveId: 'a7', otherWindow: true, frontWindow: 'win-live', isNew: false };
        send({ ...BASE, questions: [OPEN], selected: { key: OPEN.key, kind: 'question', title: 'Release', quest: 'q2', live: { kind: 'question', windowId: 'win-old', mine: false, where: 'the window of q2', frontWindow: 'win-live', quest: 'q2' } } });
        const link = doc.querySelector('#list .other-window');
        assert.ok(link, 'the marker is a link');
        assert.equal(link.textContent, 'other window');
        assert.equal(link.getAttribute('title'), 'Bring the window of quest q2 to the front');
        const before = posted.length;
        link.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
        assert.deepEqual(posted.slice(before), [{ type: 'bringToFront', windowId: 'win-live' }], 'the resolved window, and the row is not selected');
        const detailLink = doc.querySelector('#detail .other-window');
        assert.ok(detailLink, 'the detail names that window as a link too');
        detailLink.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
        assert.deepEqual(posted.pop(), { type: 'bringToFront', windowId: 'win-live' });

        // The pick list with every quest of a large root: it opens at once (measured; noted under vscimpb208).
        const many = Array.from({ length: 400 }, (_, i) => ({ id: `quest_${String(i).padStart(3, '0')}`, description: `Quest number ${i}, with a description of a sensible length to show`, workspace: i < 20 }));
        send({ ...BASE, questChoices: many, filterLabel: { text: '', title: '' } });
        const started = Date.now();
        doc.getElementById('scope').value = 'selected';
        doc.getElementById('scope').dispatchEvent(new w.Event('change', { bubbles: true }));
        const took = Date.now() - started;
        assert.equal(doc.querySelectorAll('.qp-overlay .qp-row').length, 400);
        assert.ok(took < 500, `opened in ${took} ms`);
        // eslint-disable-next-line no-console
        console.log(`# QD-12: the pick list of 400 quests opened in ${took} ms`);
    });

    test('QAPANEL-3: the Questions list and a question', (t) => {
        const { doc, posted, send } = page(t);
        send({ ...BASE, questions: [], selected: null });
        assert.match(doc.querySelector('#list').textContent, /No questions or process decisions yet for q1/);
        assert.match(doc.querySelector('#detail').textContent, /Select an entry/);
        send(BASE);
        const items = [...doc.querySelectorAll('#list .item')] as Json[];
        assert.deepEqual(items.map((i) => i.querySelector('.title').textContent.trim()), ['Why <slow>?', 'Which way?', 'Old one'], 'titles escaped, in the given order');
        assert.deepEqual(items.map((i) => i.querySelector('.host').textContent), ['mbp', 'bomber', 'unknown host']);
        assert.ok(items[0].classList.contains('new') && items[0].classList.contains('selected') && items[0].classList.contains('unread'));
        assert.match(items[1].querySelector('.meta').textContent, /open/);
        assert.match(src('media', 'qaPanel', 'style.css'), /\.item\.new \.title\s*\{[^}]*font-weight:\s*(bold|600|700)/, 'new is bold');
        items[1].click();
        assert.deepEqual(posted.pop(), { type: 'select', key: 'q1|q-1' });
        send({ ...BASE, selected: { key: 'q1|q-1', kind: 'question', title: 'Which way?', time: '2026-11-18T10:00:00Z', host: 'bomber', quest: 'q1', tool: 'tomAi_askUser', questions: ['Left <or> right?'], choices: ['Left', 'Right'], reply: { text: '## Left\nbecause', time: '2026-11-18T10:05:00Z', host: 'bomber', source: 'telegram' } } });
        const detail = doc.querySelector('#detail');
        assert.equal(detail.querySelector('.question').textContent, '1. Left <or> right?');
        assert.deepEqual([...detail.querySelectorAll('.chip')].map((c: Json) => c.textContent), ['Left', 'Right']);
        assert.equal(detail.querySelector('.reply').textContent, '## Left\nbecause');
        assert.match(detail.textContent, /via telegram/);
        send({ ...BASE, selected: { key: 'q1|q-3', kind: 'question', title: 'Open one', time: '2026-11-18T10:00:00Z', host: 'mbp', quest: 'q1', questions: ['?'], choices: [], reply: null } });
        assert.match(doc.querySelector('#detail').textContent, /Not answered/);
        send({ ...BASE, selected: { key: 'q1|d-1', kind: 'decision', title: 'Reset Run: run r2', time: '2026-11-18T10:00:00Z', host: 'mbp', quest: 'q1', run: 'r2', detailsHtml: '<ul><li><strong>Was:</strong> des</li></ul>' } });
        assert.match(doc.querySelector('#detail').textContent, /Process decision.*run r2/);
        assert.equal(doc.querySelector('#detail .answer strong').textContent, 'Was:');
    });

    test('QAPANEL-4: a stored answer given', (t) => {
        const { doc, posted, send } = page(t);
        send(BASE);
        assert.match(doc.querySelector('#bar').textContent, /3 entries · 1 open · 1 unread stored/);
        const detail = doc.querySelector('#detail');
        assert.equal(detail.querySelector('h1').textContent, 'Why <slow>?');
        assert.match(detail.querySelector('.meta').textContent, /mbp.*quest q1.*run r2.*session default@r2.*queue item item-7/);
        assert.equal(detail.querySelector('.question').textContent, 'Why is it slow?');
        assert.equal(detail.querySelector('.answer strong').textContent, 'x');
        const cards = (): Json[] => [...detail.querySelectorAll('[data-todo]')];
        assert.equal(cards().length, 2);
        assert.equal(cards()[0].querySelector('pre'), null, 'the record is hidden until asked for');
        cards()[0].querySelector('[data-action="toggleRecord"]').click();
        assert.equal(cards()[0].querySelector('pre').textContent, 'id: x1\ndescription: Do <it>\n');
        send(BASE);
        assert.ok(cards()[0].querySelector('pre'), 'the open record survives a refresh');
        cards()[0].querySelector('[data-action="addTodo"]').click();
        assert.deepEqual(posted.pop(), { type: 'addTodo', id: 'a2', index: 0 });
        assert.equal(cards()[1].querySelector('[data-action="addTodo"]'), null, 'an added todo has no Add button');
        assert.match(cards()[1].querySelector('.added').textContent, /added as x2/);
        const prompt = detail.querySelector('[data-prompt]');
        assert.equal(prompt.querySelector('pre').textContent, 'Do the <next> step');
        prompt.querySelector('[data-action="copyPrompt"]').click();
        assert.deepEqual(posted.pop(), { type: 'copyPrompt', id: 'a2', index: 0 });
        // needattn2: Send… queues it — the host asks run and session.
        assert.match(prompt.querySelector('[data-action="sendSuggestedPrompt"]').title, /asks the run and the session/);
        prompt.querySelector('[data-action="sendSuggestedPrompt"]').click();
        assert.deepEqual(posted.pop(), { type: 'sendSuggestedPrompt', id: 'a2', index: 0, key: 'q1|g-2' }, 'naming its card');
        detail.querySelector('[data-action="markUnread"]').click();
        assert.deepEqual(posted.pop(), { type: 'markUnread', id: 'a2' });
        detail.querySelector('[data-action="delete"]').click();
        assert.deepEqual(posted.pop(), { type: 'delete', id: 'a2' });
        // The bar's delete buttons name the tab they delete in.
        doc.querySelector('#bar [data-action="deleteRead"]').click();
        assert.deepEqual(posted.pop(), { type: 'deleteRead', tab: 'questions' });
        doc.querySelector('#bar [data-action="deleteAll"]').click();
        assert.deepEqual(posted.pop(), { type: 'deleteAll', tab: 'questions' });
        assert.match(doc.querySelector('#bar [data-action="deleteAll"]').getAttribute('title'), /Delete all questions listed, read or not/);
        send({ ...BASE, tab: 'answers', answers: [ROWS[0]] });
        doc.querySelector('#bar [data-action="deleteRead"]').click();
        assert.deepEqual(posted.pop(), { type: 'deleteRead', tab: 'answers' });
        assert.match(doc.querySelector('#bar [data-action="deleteRead"]').getAttribute('title'), /Delete the read answers listed/);
        send(BASE);
        // Given on another host: the suggestions by label, no buttons.
        send({ ...BASE, selected: { key: 'q1|g-9', kind: 'answerGiven', title: 'Elsewhere', time: '2026-11-19T10:00:00Z', host: 'bomber', quest: 'q1', answerHtml: '<p>a</p>', promptLabels: ['Go on'], todoLabels: ['x5 — Five'] } });
        const d2 = doc.querySelector('#detail');
        assert.deepEqual([...d2.querySelectorAll('[data-action]')].map((b: Json) => b.getAttribute('data-action')), ['sendPrompt', 'moreDetails'], 'only the two standard buttons');
        assert.match(d2.textContent, /Go on/);
        assert.match(d2.textContent, /x5 — Five/);
    });

    test('QAPANEL-7: an answer\'s question blocks and its prompts', (t) => {
        const { doc, posted, send, w } = page(t);
        const blocks = [
            { id: 'ND-1', topic: 'cache key', text: 'Which key?', options: [{ letter: 'a', text: 'the path', bold: false }, { letter: 'b', text: 'the hash', bold: true }], recommended: 'b', answer: '(b) — took the hash', answeredBy: 'night mode, agent', letter: 'b' },
            { id: 'Q-2', topic: 'naming', text: 'Which name?', options: [{ letter: 'a', text: 'foo', bold: false }, { letter: 'b', text: 'bar', bold: false }], recommended: null, answer: '', answeredBy: '', letter: null },
        ];
        const selected = { ...STORED, blocks };
        send({ ...BASE, selected });
        const detail = doc.querySelector('#detail');
        const qb = (): Json[] => [...detail.querySelectorAll('.qblock')];
        assert.deepEqual(qb().map((b) => b.getAttribute('data-block')), ['ND-1', 'Q-2']);
        const opts = (i: number): Json[] => [...qb()[i].querySelectorAll('button[data-pick]')];
        assert.deepEqual(opts(0).map((b) => b.textContent), ['(a) the path', '(b) ★ agent the hash']);
        assert.ok(opts(0)[1].classList.contains('agent') && opts(0)[1].classList.contains('picked'), 'the agent\'s answer is marked and shown picked');
        assert.match(opts(0)[1].title, /The agent's answer \(night mode, agent\)/);
        assert.match(qb()[0].querySelector('.agent-answer').textContent, /Answer \(night mode, agent\): \(b\) — took the hash/);
        assert.match(qb()[1].textContent, /Not answered in the answer/);
        assert.equal(qb().every((b) => b.querySelector('textarea[data-block-text]')), true, 'a text field per block');
        // Pick (a) on ND-1, type into it and under the answer.
        opts(0)[0].click();
        assert.ok(opts(0)[0].classList.contains('picked'));
        assert.equal(opts(0)[1].classList.contains('picked'), false);
        const area = qb()[0].querySelector('textarea');
        area.value = 'renames are rare';
        area.dispatchEvent(new w.Event('input', { bubbles: true }));
        opts(1)[1].click();
        opts(1)[1].click();
        assert.equal(opts(1)[1].classList.contains('picked'), false, 'a second click unpicks');
        const words = detail.querySelector('textarea[data-user-text]');
        words.value = 'and explain the hash cost';
        words.dispatchEvent(new w.Event('input', { bubbles: true }));
        send({ ...BASE, selected });
        assert.ok(opts(0)[0].classList.contains('picked'), 'the pick survives a refresh');
        assert.equal(qb()[0].querySelector('textarea').value, 'renames are rare');
        assert.equal(doc.querySelector('#detail textarea[data-user-text]').value, 'and explain the hash cost');
        // The two standard buttons, and the suggested prompt beside them.
        const actions = [...doc.querySelectorAll('#detail .answer-actions button')] as Json[];
        assert.deepEqual(actions.map((b) => b.textContent), ['Send prompt', 'Give me more details', 'Next…']);
        assert.match(actions[0].title, /asks the run and the session/);
        assert.match(actions[1].title, /asks the run and the session/);
        const button = (action: string): Json => doc.querySelector(`#detail .answer-actions [data-action="${action}"]`);
        const result = (requestKey: string, ok: boolean): void => { w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'answerPromptResult', requestKey, cardKey: 'q1|g-2', ok } })); };
        actions[0].click();
        // eslint-disable-next-line @typescript-eslint/naming-convention -- question ids are the picks' keys
        assert.deepEqual(posted.pop(), { type: 'answerPrompt', kind: 'send', key: 'q1|g-2', picks: { 'ND-1': { letter: 'a', text: 'renames are rare' }, 'Q-2': {} }, userText: 'and explain the hash cost' });
        result('q1|g-2', false);
        button('moreDetails').click();
        assert.equal(posted.pop().kind, 'details');
        result('q1|g-2', false);
        button('sendSuggestedPrompt').click();
        assert.deepEqual(posted.pop(), { type: 'sendSuggestedPrompt', id: 'a2', index: 0, key: 'q1|g-2' }, 'a suggested prompt beside them sends (asking where), naming its card');
        result('suggested:a2:0', false);
        // An answer without blocks still has both buttons and the words field.
        send({ ...BASE, selected: { key: 'q1|g-8', kind: 'answerGiven', title: 'Plain', time: '2026-11-19T10:00:00Z', host: 'mbp', quest: 'q1', answerHtml: '<p>a</p>', blocks: [] } });
        assert.equal(doc.querySelector('#detail .qblock'), null);
        assert.ok(doc.querySelector('#detail textarea[data-user-text]'));
        doc.querySelector('#detail [data-action="moreDetails"]').click();
        assert.deepEqual(posted.pop(), { type: 'answerPrompt', kind: 'details', key: 'q1|g-8', picks: {}, userText: '' });
    });

    test('QAPANEL-14: a send in flight, its result and the sent line (qasend1)', (t) => {
        const { doc, posted, send, w } = page(t);
        const blocks = [{ id: 'Q-2', topic: 'naming', text: 'Which name?', options: [{ letter: 'a', text: 'foo', bold: false }, { letter: 'b', text: 'bar', bold: false }], recommended: null, answer: '', answeredBy: '', letter: null }];
        send({ ...BASE, selected: { ...STORED, blocks } });
        const button = (action: string): Json => doc.querySelector(`#detail .answer-actions [data-action="${action}"]`);
        const words = (): Json => doc.querySelector('#detail textarea[data-user-text]');
        const result = (data: Json): void => { w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'answerPromptResult', ...data } })); };
        const sentLines = (): string[] => [...doc.querySelectorAll('#detail .sent-lines .sent-line')].map((e: Json) => e.textContent);
        doc.querySelector('#detail button[data-pick]').click();
        words().value = 'go';
        words().dispatchEvent(new w.Event('input', { bubbles: true }));
        posted.length = 0;
        // Send prompt: both standard buttons disabled until the host answers; a second click queues nothing.
        button('sendPrompt').click();
        assert.equal(posted.filter((m) => m.type === 'answerPrompt').length, 1);
        assert.equal(button('sendPrompt').disabled, true, 'Send prompt disabled while in flight');
        assert.equal(button('moreDetails').disabled, true, 'Give me more details disabled while in flight');
        assert.equal(button('sendSuggestedPrompt').disabled, false, 'the suggested prompt is its own send');
        button('sendPrompt').click();
        button('moreDetails').click();
        assert.equal(posted.filter((m) => m.type === 'answerPrompt').length, 1, 'a double click cannot queue twice');
        send({ ...BASE, selected: { ...STORED, blocks } });
        assert.equal(button('sendPrompt').disabled, true, 'still disabled over a refresh');
        // The result: the buttons come back, the line under them, the words and the picks cleared.
        result({ requestKey: 'q1|g-2', cardKey: 'q1|g-2', ok: true, line: 'Sent to r2 / default@r2 at 10:05 (queue item item-9)', clear: true });
        assert.equal(button('sendPrompt').disabled, false);
        assert.equal(button('moreDetails').disabled, false);
        assert.deepEqual(sentLines(), ['Sent to r2 / default@r2 at 10:05 (queue item item-9)']);
        assert.equal(doc.querySelector('.answer-actions .buttons').nextElementSibling.className, 'sent-lines', 'under the buttons');
        assert.equal(words().value, '', 'the words cleared');
        assert.equal(doc.querySelector('#detail button[data-pick].picked'), null, 'the picks cleared');
        button('sendPrompt').click();
        assert.deepEqual(posted.pop(), { type: 'answerPrompt', kind: 'send', key: 'q1|g-2', picks: {}, userText: '' }, 'the next send starts empty');
        // A failed or cancelled send: the buttons come back, no line, nothing cleared.
        words().value = 'kept';
        words().dispatchEvent(new w.Event('input', { bubbles: true }));
        result({ requestKey: 'q1|g-2', cardKey: 'q1|g-2', ok: false });
        assert.equal(button('sendPrompt').disabled, false);
        assert.equal(sentLines().length, 1);
        assert.equal(words().value, 'kept');
        // A suggested prompt: its button disabled in flight, its line on the card, the words kept.
        button('sendSuggestedPrompt').click();
        assert.equal(button('sendSuggestedPrompt').disabled, true);
        assert.equal(doc.querySelector('#detail [data-prompt="0"] [data-action="sendSuggestedPrompt"]').disabled, true, 'its Send… in Suggested prompts too');
        assert.equal(button('sendPrompt').disabled, false);
        button('sendSuggestedPrompt').click();
        assert.equal(posted.filter((m) => m.type === 'sendSuggestedPrompt').length, 1, 'a double click cannot queue twice');
        result({ requestKey: 'suggested:a2:0', cardKey: 'q1|g-2', ok: true, line: 'Sent to r2 / default@r2 at 10:07 (queue item item-10)' });
        assert.equal(button('sendSuggestedPrompt').disabled, false);
        assert.deepEqual(sentLines(), ['Sent to r2 / default@r2 at 10:05 (queue item item-9)', 'Sent to r2 / default@r2 at 10:07 (queue item item-10)']);
        assert.equal(words().value, 'kept', 'a suggested prompt clears nothing');
        // Kept while the page is open: another answer and back.
        send({ ...BASE, selected: { key: 'q1|g-8', kind: 'answerGiven', title: 'Plain', time: '2026-11-19T10:00:00Z', host: 'mbp', quest: 'q1', answerHtml: '<p>a</p>', blocks: [] } });
        assert.deepEqual(sentLines(), [], 'each card its own lines');
        send({ ...BASE, selected: { ...STORED, blocks } });
        assert.equal(sentLines().length, 2);
    });

    test('QAPANEL-8: the Q&A editor', async (t) => {
        const dom = new JSDOM(src('media', 'qaPanel', 'index.html').replace(/<script[\s\S]*?<\/script>/g, ''), { runScripts: 'outside-only' });
        const w = dom.window as Json;
        t.after(() => w.close());
        const posted: Json[] = [];
        w.acquireVsCodeApi = () => ({ postMessage: (m: Json) => posted.push(JSON.parse(JSON.stringify(m))) });
        w.__INIT__ = {};
        w.eval([src('media', 'shared', 'interactionCards.js'), src('media', 'shared', 'keepTyping.js'), src('media', 'qaPanel', 'main.js')].join('\n;\n'));
        const doc = w.document;
        const send = (state: Json): void => { w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'state', ...state } })); };
        const ASK = { requestId: 'a7', questions: ['Ship it? {{choice:yes}} {{choice:no}}'], choices: [{ id: 'yes', label: 'Yes', kind: 'answer' }, { id: 'no', label: 'No', kind: 'answer' }],
            layout: [{ segments: [{ text: 'Ship it? ' }, { choiceId: 'yes' }, { text: ' ' }, { choiceId: 'no' }], below: [] }], prompts: [{ label: 'Then tag', text: 'Tag it.' }] };
        const OPEN = { key: 'q2|q-a7', kind: 'question', title: 'Release', time: '2026-12-01T09:00:00Z', host: '', quest: 'q2', run: 'chg1', todo: 'abc1_akya-release', open: true, liveKind: 'question', liveId: 'a7', otherWindow: true, isNew: true };
        const rows = [OPEN, { key: 'q1|q-1', kind: 'question', title: 'Gone', time: '2026-11-30T09:00:00Z', host: 'mbp', quest: 'q1', unanswered: true, isNew: false }];
        send({ ...BASE, quests: ['q1', 'q2'], questions: rows, answers: [ROWS[0]], selected: {
            ...OPEN, tool: 'tomAi_askUser', live: { kind: 'question', windowId: 'w2', mine: false, where: 'the window of q2' }, interaction: { id: 'a7', kind: 'question', run: 'chg1', title: 'Release', data: ASK, createdAt: 1 },
        } });
        // The list: run, todo, open in another window, unanswered.
        const items = [...doc.querySelectorAll('#list .item')] as Json[];
        assert.match(items[0].querySelector('.meta').textContent, /run chg1.*abc1_akya-release.*open · other window/);
        assert.match(items[1].querySelector('.meta').textContent, /unanswered/);
        assert.match(doc.querySelector('#bar').textContent, /2 entries · 1 open/);
        // The open ask: answered here.
        const detail = doc.querySelector('#detail');
        assert.match(detail.querySelector('.live-where').textContent, /Open in the window of q2/);
        assert.match(detail.querySelector('.meta').textContent, /todo abc1_akya-release/);
        // The open ask: its card (the retired user-input panel's), posting its own messages with the ask's id.
        const card = (): Json => detail.querySelector('.live-card .ui-card[data-id="a7"]');
        assert.ok(card());
        assert.deepEqual([...card().querySelectorAll('.ask-bar button')].map((b: Json) => b.textContent), ['Give me more details', 'Then tag', 'Send answers']);
        card().querySelector('[data-choice-id="yes"]').click();
        assert.ok(card().querySelector('[data-choice-id="yes"]').classList.contains('selected'));
        card().querySelector('#askAnswer').value = 'tonight';
        card().querySelector('[data-prompt-index="0"]').click();
        assert.deepEqual(posted.pop(), { type: 'answers', requestId: 'a7', answers: [{ text: '', choiceId: 'yes' }], text: 'tonight', promptIndex: 0 });
        // An open MD Browser ask: its card's Show it.
        send({ ...BASE, questions: [{ ...OPEN, key: 'q2|q-m1', liveId: 'm1', liveKind: 'mdBrowser' }], selected: { key: 'q2|q-m1', kind: 'question', title: 'Review', time: '2026-12-01T09:00:00Z', host: '', quest: 'q2',
            live: { kind: 'mdBrowser', windowId: 'w2', mine: false, where: 'the window of q2' }, interaction: { id: 'm1', kind: 'mdBrowser', run: 'chg1', title: 'Review', data: { file: 'ideas/x/review.md' }, createdAt: 1 } } });
        [...doc.querySelectorAll('#detail .ui-card[data-id="m1"] button')].find((b: Json) => b.textContent === 'Show it').click();
        assert.deepEqual(posted.pop(), { type: 'reveal', id: 'm1' });
        // An answered question: revise it.
        send({ ...BASE, selected: { key: 'q1|q-1', kind: 'question', title: 'Which way?', time: '2026-11-18T10:00:00Z', host: 'bomber', quest: 'q1', questions: ['Left?'], choices: [], reply: { text: 'Left', time: '2026-11-18T10:05:00Z', host: 'bomber' } } });
        doc.querySelector('#detail [data-action="sendPrompt"]').click();
        assert.deepEqual(posted.pop(), { type: 'answerPrompt', kind: 'send', key: 'q1|q-1', picks: {}, userText: '' });
        // The Answers tab: its own list.
        send({ ...BASE, tab: 'answers', answers: [ROWS[0]] });
        assert.deepEqual([...doc.querySelectorAll('#list .item')].map((i: Json) => i.querySelector('.title').textContent.trim()), ['Why <slow>?']);
        // The search: one field, kept while typing, posted after a pause.
        const search = doc.getElementById('search');
        assert.equal(doc.querySelectorAll('#search').length, 1);
        search.focus();
        search.value = 'cache';
        search.dispatchEvent(new w.Event('input', { bubbles: true }));
        send({ ...BASE, search: '' });
        assert.equal(doc.getElementById('search').value, 'cache', 'not reset while typing');
        await new Promise((r) => setTimeout(r, 300));
        assert.deepEqual(posted.pop(), { type: 'search', query: 'cache' });
    });

    test('QAPANEL-5: the Decisions tab', async (t) => {
        const { doc, posted, send, w } = page(t);
        send({ ...BASE, tab: 'decisions', decisions: [] });
        assert.match(doc.getElementById('page-decisions').textContent, /No todo of q1 waits for your decisions/);
        const T1 = {
            key: 'q1|d1', quest: 'q1', todoId: 'd1', title: 'Two <decisions>', status: 'decision-needed', isGroup: false, descriptionSummary: 'Pick the store.',
            descriptionHtml: '<p>Pick the store.</p><p>More.</p>', workAnalysisHtml: '<p>Analysed.</p>', waiting: true, editable: true, time: '2026-11-20', isNew: true,
            decisions: [
                { index: 0, summary: 'First <one>', neededHtml: '<p>Pick: (a) one (b) two</p>', options: ['a', 'b'] },
                { index: 1, summary: 'Second', neededHtml: '', decision: 'kept', options: [] },
            ],
        };
        const T2 = { key: 'q2|g1', quest: 'q2', todoId: 'g1', title: 'Group', status: 'decision-needed', isGroup: true, descriptionSummary: '', descriptionHtml: '', workAnalysisHtml: '', waiting: true, editable: true, time: '2026-11-25', isNew: false,
            decisions: [{ index: 0, summary: 'Order', neededHtml: '', options: ['a', 'b'] }] };
        const T3 = { ...T2, key: 'q2|t3', todoId: 't3', title: 'Third', isGroup: false };
        const state = (list: Json[]): void => send({ ...BASE, tab: 'decisions', quests: ['q1', 'q2'], decisions: list });
        state([T1, T2, T3]);
        const sec = (key: string): Json => doc.querySelector(`section.dec-todo[data-key="${key}"]`);
        const keys = (): string[] => [...doc.querySelectorAll('section.dec-todo')].map((x: Json) => x.getAttribute('data-key'));
        assert.match(doc.querySelector('.dec-head').textContent, /^3 waiting for your decisions$/);
        // Each todo open: its main fields on top, each decision with a field.
        assert.equal(sec('q1|d1').querySelector('.todo-id').textContent, 'd1');
        assert.equal(sec('q1|d1').querySelector('.dec-todo-title').textContent, 'Two <decisions>');
        assert.equal(sec('q1|d1').querySelector('.dec-summary').textContent, 'Pick the store.');
        assert.ok(sec('q1|d1').querySelector('.dec-description .answer'), 'the description');
        assert.match(sec('q1|d1').querySelector('.dec-work-analysis').textContent, /Work analysis.*Analysed\./);
        const fields = (): Json[] => [...sec('q1|d1').querySelectorAll('textarea.dec-field')];
        assert.deepEqual(fields().map((f) => [f.value, f.readOnly]), [['', false], ['kept', false]]);
        assert.deepEqual([...sec('q1|d1').querySelectorAll('[data-dec-option]')].map((x: Json) => x.textContent), ['(a)', '(b)']);
        // The buttons of each todo.
        assert.deepEqual([...sec('q1|d1').querySelectorAll('.dec-bar button')].map((x: Json) => x.textContent), ['Reset todo / Answer done', 'Skip', 'Delete todo']);
        // A section folds and opens again.
        sec('q2|g1').querySelector('[data-fold]').click();
        assert.equal(sec('q2|g1').querySelector('.dec-todo-body'), null, 'folded');
        sec('q2|g1').querySelector('[data-fold]').click();
        assert.ok(sec('q2|g1').querySelector('.dec-todo-body'), 'open again');
        // Typing writes the answer (after a pause), never more; an option letter goes first and writes at once.
        fields()[0].value = 'because shorter';
        fields()[0].dispatchEvent(new w.Event('input', { bubbles: true }));
        assert.equal(posted.filter((m) => m.type === 'writeDecision').length, 0, 'not on every key');
        await new Promise((r) => setTimeout(r, 800));
        assert.deepEqual(posted.pop(), { type: 'writeDecision', quest: 'q1', todoId: 'd1', index: 0, text: 'because shorter' });
        sec('q1|d1').querySelector('[data-dec-option="b"]').click();
        assert.equal(fields()[0].value, '(b) because shorter');
        assert.deepEqual(posted.pop(), { type: 'writeDecision', quest: 'q1', todoId: 'd1', index: 0, text: '(b) because shorter' });
        // The draft survives a refresh until the todo holds it.
        state([T1, T2, T3]);
        assert.equal(fields()[0].value, '(b) because shorter');
        // Reset todo / Answer done: a pending write goes first, then the release; the todo leaves the list at once.
        fields()[1].value = 'changed';
        fields()[1].dispatchEvent(new w.Event('input', { bubbles: true }));
        sec('q1|d1').querySelector('[data-release]').click();
        assert.deepEqual(posted.slice(-2), [
            { type: 'writeDecision', quest: 'q1', todoId: 'd1', index: 1, text: 'changed' },
            { type: 'releaseDecisions', quest: 'q1', todoId: 'd1' },
        ]);
        assert.deepEqual(keys(), ['q2|g1', 'q2|t3'], 'gone at once');
        assert.match(doc.querySelector('.dec-head').textContent, /^2 waiting/);
        // A refresh that still holds it (the host had not written yet) keeps it off; the host's list without it ends that.
        state([T1, T2, T3]);
        assert.deepEqual(keys(), ['q2|g1', 'q2|t3']);
        state([T2, T3]);
        // Skip: posted, off the list at once.
        sec('q2|t3').querySelector('[data-skip]').click();
        assert.deepEqual(posted.pop(), { type: 'skipDecisions', quest: 'q2', todoId: 't3' });
        assert.deepEqual(keys(), ['q2|g1']);
        // Refused by the host: back on the list.
        w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'decisionBack', key: 'q2|t3' } }));
        assert.deepEqual(keys(), ['q2|g1', 'q2|t3']);
        // Delete todo: posted; the host asks first, the list follows its state.
        sec('q2|g1').querySelector('[data-delete-todo]').click();
        assert.deepEqual(posted.pop(), { type: 'deleteTodo', quest: 'q2', todoId: 'g1' });
        assert.deepEqual(keys(), ['q2|g1', 'q2|t3'], 'still listed until the host says');
        state([T3]);
        assert.deepEqual(keys(), ['q2|t3']);
        state([]);
        assert.match(doc.getElementById('page-decisions').textContent, /waits for your decisions/);
    });

    test('QAPANEL-13: a refresh leaves the Decisions fields as the user has them', (t) => {
        const { doc, send } = page(t);
        const todo = (decision?: string): Json => ({
            key: 'q1|d1', quest: 'q1', todoId: 'd1', title: 'One', status: 'decision-needed', isGroup: false, descriptionSummary: '',
            descriptionHtml: '<p>Text.</p>', workAnalysisHtml: '', waiting: true, editable: true, time: '2026-11-20', isNew: false,
            decisions: [{ index: 0, summary: 'First', neededHtml: '', options: [], decision }, { index: 1, summary: 'Second', neededHtml: '', options: [] }],
        });
        const state = (decision?: string): void => send({ ...BASE, tab: 'decisions', decisions: [todo(decision)] });
        state();
        const field = (i: number): Json => doc.querySelectorAll('textarea.dec-field')[i];
        const before = field(0);
        // The user resizes both fields, opens the description, types and puts the caret in the middle.
        field(0).style.height = '240px';
        field(1).style.height = '90px';
        doc.querySelector('.dec-description').open = true;
        field(0).value = 'abcdef';
        field(0).focus();
        field(0).setSelectionRange(2, 4);
        // A refresh without a change keeps the very same field.
        state();
        assert.equal(field(0), before, 'nothing rebuilt');
        // A refresh that changes the page (the answer written back) keeps the sizes, the caret and the open fold.
        state('abcdef');
        assert.equal(field(0), before, 'the field typed in is the same element after a rebuild (qafocus1)');
        assert.deepEqual([field(0).style.height, field(1).style.height], ['240px', '90px']);
        assert.equal(doc.activeElement, field(0));
        assert.deepEqual([field(0).selectionStart, field(0).selectionEnd], [2, 4], 'the caret stays where it was');
        assert.equal(doc.querySelector('.dec-description').open, true);
    });

    test('QAPANEL-15: typing goes on through refreshes (qafocus1)', (t) => {
        const { w, doc, send } = page(t);
        const input = (el: Json): void => { el.dispatchEvent(new w.Event('input', { bubbles: true })); };
        // A Decisions field: the host writes the answer back trimmed while the user types, and other data changes.
        const todo = (decision: string | undefined, title: string): Json => ({
            key: 'q1|d1', quest: 'q1', todoId: 'd1', title, status: 'decision-needed', isGroup: false, descriptionSummary: '',
            descriptionHtml: '', workAnalysisHtml: '', waiting: true, editable: true, time: '2026-11-20', isNew: false,
            decisions: [{ index: 0, summary: 'First', neededHtml: '', options: [], decision }],
        });
        send({ ...BASE, tab: 'decisions', decisions: [todo(undefined, 'One')] });
        const field = (): Json => doc.querySelector('textarea.dec-field');
        const typed = field();
        typed.focus();
        typed.value = 'keep the cache ';
        input(typed);
        typed.setSelectionRange(5, 5);
        for (let i = 0; i < 5; i++) { send({ ...BASE, tab: 'decisions', decisions: [todo('keep the cache', `One (${i})`)] }); }
        assert.match(doc.querySelector('.dec-todo-title').textContent, /One \(4\)/, 'the page was rebuilt with the new data');
        assert.equal(field(), typed, 'the same element');
        assert.equal(doc.activeElement, typed, 'the focus kept');
        assert.equal(typed.value, 'keep the cache ', 'the trailing space kept (the host saved it trimmed)');
        assert.deepEqual([typed.selectionStart, typed.selectionEnd], [5, 5], 'the caret in the middle, where it was');
        // The field left: the saved answer shows again.
        typed.blur();
        send({ ...BASE, tab: 'decisions', decisions: [todo('keep the cache', 'One (5)')] });
        assert.equal(field().value, 'keep the cache');
        // The words under an answer (the detail is rebuilt on every refresh).
        send({ ...BASE, selected: STORED });
        const words = doc.querySelector('#detail textarea[data-user-text]');
        words.focus();
        words.value = 'and explain it ';
        input(words);
        words.setSelectionRange(4, 7);
        for (let i = 0; i < 5; i++) { send({ ...BASE, selected: { ...STORED, title: `Why ${i}?` } }); }
        assert.match(doc.querySelector('#detail').textContent, /Why 4\?/, 'the detail was rebuilt');
        assert.equal(doc.querySelector('#detail textarea[data-user-text]'), words, 'the same element');
        assert.equal(doc.activeElement, words);
        assert.equal(words.value, 'and explain it ');
        assert.deepEqual([words.selectionStart, words.selectionEnd], [4, 7], 'the selection kept');
    });

    test('QAPANEL-6: USER NOTIFICATIONS links the Q&A page\'s new entries', (t) => {
        const { doc, posted, send } = page(t, 'userNotifications');
        posted.length = 0;
        send({ rows: [], open: 0, thisWindow: 'w1', qa: { questions: 2, decisions: 1 } });
        const links = [...doc.querySelectorAll('#bar [data-qa]')] as Json[];
        assert.deepEqual(links.map((l) => l.textContent), ['2 new questions', '1 new decision']);
        links[1].click();
        assert.deepEqual(posted.pop(), { type: 'openQa', tab: 'decisions' });
        send({ rows: [], open: 0, thisWindow: 'w1', qa: { questions: 0, decisions: 0 } });
        assert.equal(doc.querySelector('#bar [data-qa]'), null, 'nothing new: no link');
    });
});
