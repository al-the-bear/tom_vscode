/**
 * The Q&A page's Add and queue and Create todo buttons (rmcfollow8; media/qaPanel/main.js), in VS Code and on the remote
 * (`remote: true`: the same page, the same buttons, the same messages through the remote's allow-list), in JSDOM.
 *
 *   QAQD-1 the Suggested todos tab: Add todo and Add and queue; Add and queue posts `addSuggested` with `andQueue`
 *   QAQD-2 an answer's suggested todo: Add todo and Add and queue; Add and queue posts `addTodo` with `andQueue`
 *   QAQD-3 an entry action that files a todo (`suggestTodo`, `fileIntoGroup`) gets an `… and queue` companion posting
 *          `entryAction` with `andQueue`; other kinds get none
 *   QAQD-4 the Needs attention tab: Create todo… and Create and queue (`attentionAction` of `builtin-createTodo`, the
 *          second with `andQueue`); an item's own `suggestTodo` gets its companion; the todos created from an item
 *          shown as "Taken up: …"
 *   QAQD-5 the remote's allow-list carries every message these buttons post
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';

import { QA_REMOTE_MESSAGES } from '../../utils/qaRemoteView.js';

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

const BASE = {
    tab: 'questions', filter: { scope: 'current', selected: [] }, currentQuest: 'q1', allQuests: ['q1'], quests: ['q1'], counts: {},
    questions: [], answers: [], decisions: [], suggested: [], attention: [], total: 0, unread: 0, limit: 500,
};
const label = (b: Json): string => b.textContent.trim();
const last = (posted: Json[], type: string): Json => posted.filter((m) => m.type === type).pop();

describe('Add and queue, Create todo (rmcfollow8)', () => {
    for (const remote of [false, true]) {
        const where = remote ? 'on the remote' : 'in VS Code';

        test(`QAQD-1: the Suggested todos tab ${where}`, (t) => {
            const p = page(t);
            p.send({ ...BASE, remote, tab: 'suggested', suggested: [{ key: 's|q1|s1', source: 'suggestion', quest: 'q1', id: 's1', title: 'S', descriptionHtml: '', at: '', actions: [] }] });
            const adds = [...p.doc.querySelectorAll('#page-suggested button[data-sug-add]')] as Json[];
            assert.deepEqual(adds.map(label), ['Add todo', 'Add and queue']);
            assert.match(adds[1].title, /a queued walk that reaches it takes it \(not queued again\), else it is queued as a TODO item where you pick/);
            adds[0].click();
            assert.deepEqual(last(p.posted, 'addSuggested'), { type: 'addSuggested', key: 's|q1|s1' });
            adds[1].click();
            assert.deepEqual(last(p.posted, 'addSuggested'), { type: 'addSuggested', key: 's|q1|s1', andQueue: true });
        });

        test(`QAQD-2: an answer's suggested todo ${where}`, (t) => {
            const p = page(t);
            const selected = { key: 'q1|g-1', id: 'g-1', kind: 'answerGiven', title: 'Why?', quest: 'q1', answerHtml: '<p>x</p>', actions: [], todos: [{ id: 't1', title: 'T', quest: 'q1', record: 'id: t1' }] };
            p.send({ ...BASE, remote, selected });
            const adds = [...p.doc.querySelectorAll('button[data-action="addTodo"]')] as Json[];
            assert.deepEqual(adds.map(label), ['Add todo', 'Add and queue']);
            adds[0].click();
            assert.deepEqual(last(p.posted, 'addTodo'), { type: 'addTodo', id: 'g-1', index: 0 });
            adds[1].click();
            assert.deepEqual(last(p.posted, 'addTodo'), { type: 'addTodo', id: 'g-1', index: 0, andQueue: true });
        });

        test(`QAQD-3: the companion of an entry action that files a todo ${where}`, (t) => {
            const p = page(t);
            const actions = [
                { id: 'add', label: 'Add it', kind: 'suggestTodo' },
                { id: 'builtin-fileIntoGroup', label: 'File into group…', kind: 'fileIntoGroup' },
                { id: 'go', label: 'Go on', kind: 'sendPrompt' },
            ];
            p.send({ ...BASE, remote, selected: { key: 'q1|g-1', id: 'g-1', kind: 'answerGiven', title: 'Why?', quest: 'q1', answerHtml: '<p>x</p>', actions } });
            const buttons = [...p.doc.querySelectorAll('.entry-actions button[data-entry-action]')] as Json[];
            assert.deepEqual(buttons.map(label), ['Add it', 'Add it and queue', 'File into group…', 'File into group and queue', 'Go on']);
            buttons[1].click();
            assert.deepEqual(last(p.posted, 'entryAction'), { type: 'entryAction', tab: 'questions', key: 'q1|g-1', action: 'add', andQueue: true });
            buttons[3].click();
            assert.deepEqual(last(p.posted, 'entryAction'), { type: 'entryAction', tab: 'questions', key: 'q1|g-1', action: 'builtin-fileIntoGroup', andQueue: true });
            buttons[0].click();
            assert.deepEqual(last(p.posted, 'entryAction'), { type: 'entryAction', tab: 'questions', key: 'q1|g-1', action: 'add' });
        });

        test(`QAQD-4: Needs attention's Create todo ${where}`, (t) => {
            const p = page(t);
            p.send({
                ...BASE, remote, tab: 'attention',
                attention: [{
                    id: 'att-1', title: 'CI is red', textHtml: '', mode: 'notify', created: '', source: { host: 'h', quest: 'q1' }, isNew: false, todos: ['ci1_alßk-red'],
                    actions: [
                        { id: 'sug', label: 'Add the fix', kind: 'suggestTodo' },
                        { id: 'builtin-createTodo', label: 'Create todo…', kind: 'suggestTodo', detail: 'Creates a todo from this item' },
                        { id: 'builtin-questMaster', label: 'Send to quest master…', kind: 'sendToQuestMaster' },
                    ],
                }],
            });
            const buttons = [...p.doc.querySelectorAll('#page-attention button[data-att-action]')] as Json[];
            assert.deepEqual(buttons.map(label), ['Add the fix', 'Add the fix and queue', 'Create todo…', 'Create and queue', 'Send to quest master…']);
            buttons[2].click();
            assert.deepEqual(last(p.posted, 'attentionAction'), { type: 'attentionAction', id: 'att-1', action: 'builtin-createTodo' });
            buttons[3].click();
            assert.deepEqual(last(p.posted, 'attentionAction'), { type: 'attentionAction', id: 'att-1', action: 'builtin-createTodo', andQueue: true });
            assert.match(p.doc.querySelector('#page-attention .att-todos').textContent, /^Taken up: ci1_alßk-red$/);
        });
    }

    test('QAQD-5: the remote\'s allow-list carries them', () => {
        for (const type of ['addSuggested', 'addTodo', 'entryAction', 'attentionAction']) { assert.ok(QA_REMOTE_MESSAGES.includes(type), type); }
    });
});
