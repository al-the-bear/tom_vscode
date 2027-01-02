/**
 * The Q&A page's NA Archive and TODO Archive (relevt2; media/qaPanel/), in a JSDOM running the real script.
 *
 *   QARD-1 the tabs: "NA Archive" and "TODO Archive" after Needs attention, each with its entry count (no "new"), posting
 *          `tab`; their page shows, the others hide
 *   QARD-2 Archive buttons: on a Needs attention item (archiveAttention {id}) and on a stored suggestion
 *          (archiveSuggested {key}); an answer's suggested todo has none
 *   QARD-3 an archive entry, in the host's order: title (escaped), "back <time>" or "no reminder", where it is from, when
 *          archived; the archive bar: Restore (restoreArchived {tab, key}), Change reminder (changeReminder {tab, key})
 *          and Dismiss (as on its own tab)
 *   QARD-4 an empty archive says so
 *   QARD-5 (qaarcfull1) an archived entry drawn as on its own tab: a Needs attention item's action buttons (with Add
 *          and queue), taken-up todos and text, each posting as there (attentionAction {id, action}); a suggestion's
 *          Add todo, Add and queue, Open origin, reason, description fold and entry actions; no Archive, and Dismiss
 *          only once, in the archive bar, which comes after the entry's own buttons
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
    w.eval([src('media', 'shared', 'todoLinks.js'), src('media', 'qaPanel', 'main.js')].join('\n;\n'));
    return { doc: w.document, posted, send: (state) => { w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'state', ...state } })); } };
}

const NA = [
    { id: 'att-1', title: 'No <reminder>', textHtml: '<p>The lock.</p>', mode: 'notify', created: '2027-01-01T08:00:00Z', source: { host: 'mbp', script: 'tom_ci' }, isNew: false, actions: [], shownSince: '2027-01-01T08:00:00Z', archived: { at: '2027-01-01T09:00:00Z' } },
    { id: 'att-2', title: 'Later', textHtml: '', mode: 'notify', created: '2027-01-01T07:00:00Z', source: { host: 'bigbeast', quest: 'q9' }, isNew: false, actions: [], shownSince: '2027-01-01T07:00:00Z', archived: { at: '2027-01-01T09:30:00Z', remindAt: '2027-01-03T06:00:00Z' } },
];
const SUG = [{ key: 's|q1|sug1', source: 'suggestion', quest: 'q1', id: 'sug1', title: 'Do it', descriptionHtml: '<p>It.</p>', at: '2027-01-01T06:00:00Z', actions: [], archived: { at: '2027-01-01T10:00:00Z', remindAt: '2027-01-02T12:00:00Z' } }];
const BASE = {
    tab: 'naArchive', filter: { scope: 'current', selected: [] }, currentQuest: 'q1', allQuests: ['q1'], quests: ['q1'],
    counts: { questions: 0, answers: 0, decisions: 0, suggested: 1, attention: 0, naArchive: 2, todoArchive: 1 }, questions: [], answers: [], selected: null, decisions: [],
    suggested: [
        { key: 's|q1|sug2', source: 'suggestion', quest: 'q1', id: 'sug2', title: 'Open one', descriptionHtml: '', at: '2027-01-01T05:00:00Z', actions: [] },
        { key: 'a|ans-1|0', source: 'answer', quest: 'q1', id: 'sug3', title: 'From an answer', descriptionHtml: '', at: '2027-01-01T04:00:00Z', actions: [] },
    ],
    attention: [{ id: 'att-3', title: 'Open item', textHtml: '', mode: 'notify', created: '2027-01-01T10:00:00Z', source: { host: 'mbp' }, isNew: true, actions: [], shownSince: '2027-01-01T10:00:00Z' }],
    naArchive: NA, todoArchive: SUG, total: 0, unread: 0, limit: 500,
};

describe('the archives', () => {
    test('QARD-1: the tabs', (t) => {
        const { doc, posted, send } = page(t);
        send({ ...BASE, tab: 'questions' });
        const tabs = Array.prototype.map.call(doc.querySelectorAll('#tabs button[data-tab]'), (b: Json) => b.getAttribute('data-tab'));
        assert.deepEqual(tabs, ['questions', 'answers', 'decisions', 'suggested', 'attention', 'naArchive', 'todoArchive']);
        assert.equal(doc.querySelector('button[data-tab="naArchive"]').textContent, 'NA Archive 2');
        assert.equal(doc.querySelector('button[data-tab="todoArchive"]').textContent, 'TODO Archive 1');
        posted.length = 0;
        doc.querySelector('button[data-tab="todoArchive"]').click();
        assert.deepEqual(posted.pop(), { type: 'tab', tab: 'todoArchive' });
        send(BASE);
        assert.ok(!doc.getElementById('page-archive').classList.contains('hidden'));
        for (const other of ['page-questions', 'page-decisions', 'page-suggested', 'page-attention']) { assert.ok(doc.getElementById(other).classList.contains('hidden'), other); }
    });

    test('QARD-2: the Archive buttons', (t) => {
        const { doc, posted, send } = page(t);
        send({ ...BASE, tab: 'attention' });
        doc.querySelector('button[data-att-archive="att-3"]').click();
        assert.deepEqual(posted.pop(), { type: 'archiveAttention', id: 'att-3' });
        send({ ...BASE, tab: 'suggested' });
        doc.querySelector('button[data-sug-archive="s|q1|sug2"]').click();
        assert.deepEqual(posted.pop(), { type: 'archiveSuggested', key: 's|q1|sug2' });
        assert.equal(doc.querySelector('button[data-sug-archive="a|ans-1|0"]'), null, 'an answer\'s suggested todo has none');
    });

    test('QARD-3: an archive entry', (t) => {
        const { doc, posted, send } = page(t);
        send(BASE);
        const items = doc.querySelectorAll('#page-archive section.arc-item');
        assert.deepEqual(Array.prototype.map.call(items, (s: Json) => s.getAttribute('data-key')), ['att-1', 'att-2'], 'the host\'s order');
        assert.equal(items[0].querySelector('.dec-todo-title').textContent, 'No <reminder>', 'escaped');
        assert.equal(items[0].querySelector('.arc-reminder').textContent, 'no reminder');
        assert.match(items[1].querySelector('.arc-reminder').textContent, /^back 2027-01-03 \d\d:\d\d$/);
        assert.match(items[1].querySelector('.sug-meta').textContent, /from a script, quest q9, on bigbeast/);
        assert.match(items[0].querySelector('.sug-meta').textContent, /archived \d{4}-\d\d-\d\d \d\d:\d\d/);
        assert.equal(items[0].querySelector('.att-text').innerHTML, '<p>The lock.</p>', 'its text, as on its tab');
        doc.querySelector('button[data-arc-restore="att-1"]').click();
        assert.deepEqual(posted.pop(), { type: 'restoreArchived', tab: 'naArchive', key: 'att-1' });
        doc.querySelector('button[data-arc-remind="att-2"]').click();
        assert.deepEqual(posted.pop(), { type: 'changeReminder', tab: 'naArchive', key: 'att-2' });
        doc.querySelector('#page-archive button[data-att-dismiss="att-2"]').click();
        assert.deepEqual(posted.pop(), { type: 'attentionDismiss', id: 'att-2' });
        send({ ...BASE, tab: 'todoArchive' });
        assert.match(doc.querySelector('#page-archive .sug-meta').textContent, /id sug1/);
        assert.match(doc.querySelector('#page-archive .sug-quest').textContent, /q1/);
        doc.querySelector('button[data-arc-restore="s|q1|sug1"]').click();
        assert.deepEqual(posted.pop(), { type: 'restoreArchived', tab: 'todoArchive', key: 's|q1|sug1' });
        doc.querySelector('#page-archive button[data-sug-dismiss="s|q1|sug1"]').click();
        assert.deepEqual(posted.pop(), { type: 'dismissSuggested', key: 's|q1|sug1' });
    });

    test('QARD-4: empty', (t) => {
        const { doc, send } = page(t);
        send({ ...BASE, naArchive: [] });
        assert.match(doc.getElementById('page-archive').textContent, /No Needs attention item is archived/);
        send({ ...BASE, tab: 'todoArchive', todoArchive: [], search: 'x' });
        assert.match(doc.getElementById('page-archive').textContent, /Nothing archived matches the search/);
    });

    test('QARD-5: an archived entry keeps its own options', (t) => {
        const { doc, posted, send } = page(t);
        const na = [{
            ...NA[0], todos: ['t7'], source: { host: 'mbp', quest: 'q1', script: 'tom_ci' },
            actions: [{ id: 'ok', label: 'OK', kind: 'answer' }, { id: 'add', label: 'Add todo', kind: 'suggestTodo' }, { id: 'cp', label: 'Copy', kind: 'copy', copy: 'echo 1' }],
        }];
        send({ ...BASE, naArchive: na });
        const card = doc.querySelector('#page-archive section.arc-item');
        const buttons = Array.prototype.map.call(card.querySelectorAll('button'), (b: Json) => b.textContent.trim());
        assert.deepEqual(buttons, ['OK', 'Add todo', 'Add todo and queue', 'Copy', 'Restore', 'Change reminder', 'Dismiss'], 'the entry\'s own buttons, then the archive bar');
        assert.equal(card.querySelector('button[data-att-archive]'), null, 'no Archive');
        assert.equal(card.querySelectorAll('button[data-att-dismiss]').length, 1, 'Dismiss once, in the archive bar');
        assert.ok(card.querySelector('.arc-bar button[data-att-dismiss]'));
        assert.match(card.querySelector('.att-todos').textContent, /Taken up: t7/);
        card.querySelector('button[data-att-action="ok"]').click();
        assert.deepEqual(posted.pop(), { type: 'attentionAction', id: 'att-1', action: 'ok' });
        card.querySelector('button[data-att-action="add"][data-att-queue]').click();
        assert.deepEqual(posted.pop(), { type: 'attentionAction', id: 'att-1', action: 'add', andQueue: true });

        const sug = [{ ...SUG[0], reason: 'Because.', origin: { quest: 'q1', todo: 'o1' }, actions: [{ id: 'cp', label: 'Copy it', kind: 'copy', copy: 'echo s' }] }];
        send({ ...BASE, tab: 'todoArchive', todoArchive: sug });
        const s2 = doc.querySelector('#page-archive section.arc-item');
        const sbuttons = Array.prototype.map.call(s2.querySelectorAll('button'), (b: Json) => b.textContent.trim());
        assert.deepEqual(sbuttons, ['Show all', 'Add todo', 'Add and queue', 'Open origin', 'Copy it', 'Restore', 'Change reminder', 'Dismiss']);
        assert.match(s2.querySelector('.sug-reason').textContent, /Because\./);
        assert.equal(s2.querySelector('button[data-sug-archive]'), null);
        assert.equal(s2.querySelectorAll('button[data-sug-dismiss]').length, 1);
        s2.querySelector('button[data-sug-add]').click();
        assert.deepEqual(posted.pop(), { type: 'addSuggested', key: 's|q1|sug1' });
        s2.querySelector('button[data-sug-queue]').click();
        assert.deepEqual(posted.pop(), { type: 'addSuggested', key: 's|q1|sug1', andQueue: true });
        s2.querySelector('button[data-sug-origin]').click();
        assert.deepEqual(posted.pop(), { type: 'revealTodo', quest: 'q1', id: 'o1' });
        s2.querySelector('button[data-entry-action="cp"]').click();
        assert.equal(posted.pop()?.type, 'entryAction', 'its entry action posts as on its tab');
        assert.ok(doc.querySelector('#page-archive .sug-desc').classList.contains('folded'));
        doc.querySelector('#page-archive button[data-sug-fold]').click();
        assert.ok(!doc.querySelector('#page-archive .sug-desc').classList.contains('folded'), 'Show all, in the archive');
    });
});
