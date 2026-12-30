/**
 * The Q&A editor's webview (media/qaPanel/main.js): the one action bar of every kind of entry (qaactions1).
 *
 *   QED-1 an answer given, an answered question, an open question (beside its card) and a process decision: each
 *         action a button with its kind's icon, label and tooltip; a click posts `entryAction` with the tab, the
 *         entry's key and the action
 *   QED-2 the Decisions tab: the bar in an open section, posting `decisions`, and each decision's own bar (`<key>#<index>`); the Suggested todos tab: the bar under
 *         the row's buttons, posting `suggested`; the Needs attention tab: the new kinds with their icons, posting
 *         `attentionAction`
 *   QED-3 an entry without actions shows no bar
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

function page(t: { after(fn: () => void): void }): { doc: Json; posted: Json[]; send(state: Json): void } {
    const dom = new JSDOM(src('media', 'qaPanel', 'index.html').replace(/<script[\s\S]*?<\/script>/g, ''), { runScripts: 'outside-only' });
    const w = dom.window as Json;
    t.after(() => w.close());
    const posted: Json[] = [];
    w.acquireVsCodeApi = () => ({ postMessage: (m: Json) => posted.push(JSON.parse(JSON.stringify(m))) });
    w.__INIT__ = {};
    w.eval(src('media', 'qaPanel', 'main.js'));
    return { doc: w.document, posted, send: (state) => { w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'state', ...state } })); } };
}

const ACTIONS = [
    { id: 'go', label: 'Go on', kind: 'sendPrompt', detail: 'Queues the prompt: asks where. go' },
    { id: 'q', label: 'Queue it', kind: 'queueTodo' },
    { id: 'add', label: 'Add it', kind: 'suggestTodo' },
    { id: 'grp', label: 'Into a group', kind: 'fileIntoGroup' },
    { id: 'yes', label: 'Yes', kind: 'answer' },
    { id: 'r', label: 'Run', kind: 'run' },
    { id: 'c', label: 'Copy', kind: 'copy' },
    { id: 'builtin-questMaster', label: 'Send to quest master…', kind: 'sendToQuestMaster' },
];
const ICONS = ['send', 'list-ordered', 'add', 'folder-library', 'reply', 'terminal', 'copy', 'organization'];
const BASE = {
    tab: 'questions', filter: { scope: 'current', selected: [] }, currentQuest: 'q1', allQuests: ['q1'], quests: ['q1'], counts: {},
    questions: [], answers: [], decisions: [], suggested: [], attention: [], total: 0, unread: 0, limit: 500,
};

function bar(doc: Json, scope: Json = doc): Json[] {
    // The Add and queue companions (rmcfollow8) are checked on their own (QED-4).
    return [...scope.querySelectorAll('.entry-actions button[data-entry-action]:not([data-entry-queue])')];
}

describe('the entry action bar (qaactions1)', () => {
    test('QED-1: answers, questions (answered and open), a process decision', (t) => {
        const p = page(t);
        const entries = [
            { key: 'q1|g-1', kind: 'answerGiven', title: 'Why?', quest: 'q1', answerHtml: '<p>x</p>', actions: ACTIONS },
            { key: 'q1|q-2', kind: 'question', title: 'Which?', quest: 'q1', questions: ['Which?'], reply: { text: 'a', time: '' }, actions: ACTIONS },
            {
                key: 'q1|q-3', kind: 'question', title: 'Open?', quest: 'q1', actions: ACTIONS,
                live: { mine: true, where: 'this window' },
                interaction: { id: 'ask-3', kind: 'question', run: 'default', title: 'Open?', data: { requestId: 'ask-3', questions: ['Open?'] }, createdAt: 0 },
            },
            { key: 'q1|d-4', kind: 'decision', title: 'Process decision', quest: 'q1', detailsHtml: '<p>d</p>', actions: ACTIONS },
        ];
        for (const selected of entries) {
            p.posted.length = 0;
            p.send({ ...BASE, selected });
            const buttons = bar(p.doc, p.doc.getElementById('detail') ?? p.doc);
            assert.deepEqual(buttons.map((b) => b.textContent.trim()), ACTIONS.map((a) => a.label), selected.key);
            assert.deepEqual(buttons.map((b) => b.querySelector('.codicon').className.replace('codicon codicon-', '')), ICONS);
            assert.equal(buttons[0].getAttribute('title'), 'Queues the prompt: asks where. go');
            buttons[1].click();
            assert.deepEqual(p.posted.filter((m) => m.type === 'entryAction'), [{ type: 'entryAction', tab: 'questions', key: selected.key, action: 'q' }]);
            assert.equal(p.posted.some((m) => m.type === 'select'), false, 'the click is the action\'s only');
        }
        // An open question: the bar stands beside its card.
        p.send({ ...BASE, selected: entries[2] });
        assert.ok(p.doc.querySelector('.live-card'));
        assert.ok(p.doc.querySelector('.live-card + .entry-actions'), 'after the card');
    });

    test('QED-2: the Decisions, Suggested todos and Needs attention tabs', (t) => {
        const p = page(t);
        p.send({
            ...BASE, tab: 'decisions',
            decisions: [{
                key: 'q1|t1', quest: 'q1', todoId: 't1', title: 'Pick', status: 'decision-needed', isGroup: false, descriptionSummary: 's', waiting: true, editable: true,
                decisions: [{ index: 0, summary: 'Which way', options: [], actions: [ACTIONS[4], ACTIONS[0]] }],
                actions: ACTIONS.slice(1, 2).concat(ACTIONS.slice(7)),
            }],
        });
        // The decision's own bar, under its field: its key names the decision.
        const own = bar(p.doc, p.doc.querySelector('.dec-item'));
        assert.deepEqual(own.map((b) => [b.getAttribute('data-entry-action'), b.getAttribute('data-entry-key')]), [['yes', 'q1|t1#0'], ['go', 'q1|t1#0']]);
        own[0].click();
        assert.deepEqual(p.posted.filter((m) => m.type === 'entryAction').pop(), { type: 'entryAction', tab: 'decisions', key: 'q1|t1#0', action: 'yes' });
        let buttons = bar(p.doc, p.doc.querySelector('.dec-todo')).filter((b) => b.getAttribute('data-entry-key') === 'q1|t1');
        assert.deepEqual(buttons.map((b) => b.getAttribute('data-entry-action')), ['q', 'builtin-questMaster']);
        buttons[0].click();
        assert.deepEqual(p.posted.filter((m) => m.type === 'entryAction').pop(), { type: 'entryAction', tab: 'decisions', key: 'q1|t1', action: 'q' });
        p.send({
            ...BASE, tab: 'suggested',
            suggested: [{ key: 's|q1|s1', source: 'suggestion', quest: 'q1', id: 's1', title: 'S', descriptionHtml: '', at: '', actions: ACTIONS.slice(3, 4) }],
        });
        buttons = bar(p.doc, p.doc.querySelector('.sug-todo'));
        assert.deepEqual(buttons.map((b) => b.textContent.trim()), ['Into a group']);
        buttons[0].click();
        assert.deepEqual(p.posted.filter((m) => m.type === 'entryAction').pop(), { type: 'entryAction', tab: 'suggested', key: 's|q1|s1', action: 'grp' });
        assert.equal(p.posted.some((m) => m.type === 'addSuggested'), false, 'not Add todo');
        p.send({
            ...BASE, tab: 'attention',
            attention: [{ id: 'att-1', title: 'T', textHtml: '', mode: 'notify', created: '', source: { host: 'h' }, actions: ACTIONS.slice(2, 4).concat(ACTIONS.slice(7)), isNew: false }],
        });
        const att = [...p.doc.querySelectorAll('button[data-att-action]:not([data-att-queue])')] as Json[];
        assert.deepEqual(att.map((b) => b.querySelector('.codicon').className.replace('codicon codicon-', '')), ['add', 'folder-library', 'organization']);
        att[2].click();
        assert.deepEqual(p.posted.filter((m) => m.type === 'attentionAction').pop(), { type: 'attentionAction', id: 'att-1', action: 'builtin-questMaster' });
    });

    test('QED-3: no actions, no bar', (t) => {
        const p = page(t);
        p.send({ ...BASE, selected: { key: 'q1|g-1', kind: 'answerGiven', title: 'Why?', quest: 'q1', answerHtml: '<p>x</p>', actions: [] } });
        assert.equal(p.doc.querySelector('.entry-actions'), null);
    });
});
