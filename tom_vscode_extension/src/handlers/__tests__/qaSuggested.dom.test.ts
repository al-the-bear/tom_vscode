/**
 * The Q&A page's Suggested todos tab (sugtodos1; media/qaPanel/) and the suggested todos in USER NOTIFICATIONS
 * (media/userNotifications/).
 *
 *   QSD-1 the tab: "Suggested todos" with its open count posts `tab`; its page shows, the others hide
 *   QSD-2 a row: title, quest, origin (the origin todo as a todo link), suggested id, when, why; the description folded,
 *         Show all unfolds it (kept across a refresh); Add todo posts addSuggested, Dismiss dismissSuggested, Open
 *         origin revealTodo; an answer's suggested todo is marked "from an answer" and has no Dismiss
 *   QSD-3 nothing suggested: the empty line names the quests
 *   QSD-4 USER NOTIFICATIONS: the bar links the open suggestions (openQa suggested); a suggested todo's row, opened,
 *         posts openQa suggested
 *   QSD-5 (sugcheck1) a stored suggestion Add todo cannot create as it is: marked with the reason (escaped), its button
 *         "Add todo (edit first)" posting addSuggested (the host opens it for editing); a row without one has neither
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
    // The shared scripts the page's index.html loads before main.js.
    const shared = name === 'qaPanel' ? ['todoLinks.js'] : ['windowFront.js', 'queueEntryUtils.js', 'queueEntryRenderFunctions.js'];
    w.eval([...shared.map((f) => src('media', 'shared', f)), src('media', name, 'main.js')].join('\n;\n'));
    return { w, doc: w.document, posted, send: (state) => { w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'state', ...state } })); } };
}

const ROWS = [
    {
        key: 's|qa|sug1_alnv-x', source: 'suggestion', quest: 'qa', id: 'sug1_alnv-x', title: 'Fix <the> docs', at: '2026-12-14T20:00:00Z',
        descriptionHtml: '<p>Line <strong>one</strong></p>', origin: { quest: 'qb', todo: 'qb1_alaa-origin', run: 'r1' }, reason: 'seen in qb',
    },
    {
        key: 'a|ans1|0', source: 'answer', quest: 'qa', id: 'sug9_alnv-y', title: 'From answer', at: '2026-12-14T19:00:00Z',
        descriptionHtml: '', origin: { quest: 'qb', run: 'r1' }, answerId: 'ans1', answerTitle: 'An answer',
    },
];
const BASE = {
    tab: 'suggested', filter: { scope: 'current', selected: [] }, currentQuest: 'qa', allQuests: ['qa', 'qb'], quests: ['qa'],
    counts: { questions: 0, answers: 0, decisions: 0, suggested: 2 }, questions: [], answers: [], selected: null, decisions: [], suggested: ROWS,
    total: 0, unread: 0, limit: 500,
};

describe('the Suggested todos tab', () => {
    test('QSD-1: the tab', (t) => {
        const { doc, posted, send } = page(t);
        send({ ...BASE, tab: 'questions' });
        const tab = doc.querySelector('button[data-tab="suggested"]');
        assert.match(tab.textContent, /Suggested todos 2 open/);
        assert.ok(doc.getElementById('page-suggested').classList.contains('hidden'));
        posted.length = 0;
        tab.click();
        assert.deepEqual(posted.pop(), { type: 'tab', tab: 'suggested' });
        send(BASE);
        assert.ok(!doc.getElementById('page-suggested').classList.contains('hidden'));
        assert.ok(doc.getElementById('page-questions').classList.contains('hidden'));
        assert.ok(doc.getElementById('page-decisions').classList.contains('hidden'));
    });

    test('QSD-2: a row and its buttons', (t) => {
        const { doc, posted, send } = page(t);
        send(BASE);
        const [s] = [...doc.querySelectorAll('#page-suggested section.sug-todo')] as Json[];
        assert.match(s.querySelector('.dec-todo-title').innerHTML, /Fix &lt;the&gt; docs/, 'the title is escaped');
        assert.equal(s.querySelector('.sug-quest').textContent, 'qa');
        assert.match(s.querySelector('.sug-meta').textContent, /id sug1_alnv-x/);
        const link = s.querySelector('[data-todo-link]');
        assert.deepEqual([link.getAttribute('data-todo-link'), link.getAttribute('data-todo-link-quest')], ['qb1_alaa-origin', 'qb']);
        assert.match(s.querySelector('.sug-reason').textContent, /seen in qb/);
        assert.ok(s.querySelector('.sug-desc').classList.contains('folded'));
        assert.match(s.querySelector('.sug-desc').innerHTML, /<strong>one<\/strong>/);
        posted.length = 0;
        s.querySelector('[data-sug-fold]').click();
        send(BASE);
        const again = doc.querySelector('#page-suggested section.sug-todo');
        assert.ok(!again.querySelector('.sug-desc').classList.contains('folded'), 'unfolded, kept across a refresh');
        again.querySelector('[data-sug-add]').click();
        again.querySelector('[data-sug-dismiss]').click();
        again.querySelector('[data-sug-origin]').click();
        assert.deepEqual(posted, [
            { type: 'addSuggested', key: 's|qa|sug1_alnv-x' },
            { type: 'dismissSuggested', key: 's|qa|sug1_alnv-x' },
            { type: 'revealTodo', quest: 'qb', id: 'qb1_alaa-origin' },
        ]);
        const fromAnswer = [...doc.querySelectorAll('#page-suggested section.sug-todo')][1] as Json;
        assert.match(fromAnswer.textContent, /from an answer/);
        assert.equal(fromAnswer.querySelector('[data-sug-dismiss]'), null, 'an answer\'s is added or left');
        assert.equal(fromAnswer.querySelector('[data-sug-origin]'), null, 'no origin todo');
        assert.match(fromAnswer.querySelector('.sug-meta').textContent, /from qb \(run r1\)/);
    });

    test('QSD-3: nothing suggested', (t) => {
        const { doc, send } = page(t);
        send({ ...BASE, suggested: [], counts: { ...BASE.counts, suggested: 0 } });
        assert.match(doc.getElementById('page-suggested').textContent, /No todo is suggested for qa/);
        assert.doesNotMatch(doc.querySelector('button[data-tab="suggested"]').textContent, /open/);
    });

    test('QSD-4: USER NOTIFICATIONS', (t) => {
        const { doc, posted, send } = page(t, 'userNotifications');
        posted.length = 0;
        const row = { id: 'n1', type: 'todoSuggested', icon: 'lightbulb', state: 'info', windowId: 'w1', quest: 'qa', at: Date.now(), title: 'Suggested todo for qa: Fix docs', details: ['From qb'], kind: 'suggestion', key: 'qa|sug1_alnv-x' };
        send({ rows: [row], open: 0, thisWindow: 'w1', qa: { questions: 0, decisions: 0, suggested: 3 } });
        const link = doc.querySelector('#bar [data-qa="suggested"]');
        assert.equal(link.textContent, '3 suggested todos');
        link.click();
        assert.deepEqual(posted.pop(), { type: 'openQa', tab: 'suggested' });
        doc.querySelector('.row[data-id="n1"]').click();
        assert.deepEqual(posted.pop(), { type: 'openQa', tab: 'suggested' });
    });

    test('QSD-5: a suggestion that cannot be added as it is', (t) => {
        const { doc, posted, send } = page(t);
        send({ ...BASE, suggested: [{ ...ROWS[0], addProblem: 'blocked_until: "tom_core 1.0" <bad>' }, ROWS[1]] });
        const [bad, good] = [...doc.querySelectorAll('#page-suggested section.sug-todo')] as Json[];
        assert.equal(bad.querySelector('.sug-problem').textContent.trim(), 'Cannot be added as it is: blocked_until: "tom_core 1.0" <bad>');
        assert.match(bad.querySelector('.sug-problem').innerHTML, /&lt;bad&gt;/, 'escaped');
        const add = bad.querySelector('button[data-sug-add]');
        assert.equal(add.textContent, 'Add todo (edit first)');
        assert.match(add.title, /Opens the record for editing/);
        posted.length = 0;
        add.click();
        assert.deepEqual(posted.pop(), { type: 'addSuggested', key: 's|qa|sug1_alnv-x' });
        assert.equal(good.querySelector('.sug-problem'), null);
        assert.equal(good.querySelector('button[data-sug-add]').textContent, 'Add todo');
    });
});
