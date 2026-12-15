/**
 * The Q&A page's Needs attention tab (needattn1; media/qaPanel/) and its link in USER NOTIFICATIONS
 * (media/userNotifications/).
 *
 *   QAD-1 the tab: "Needs attention" with its new count posts `tab`; its page shows, the others hide
 *   QAD-2 an item: title (escaped), new badge, source (script, quest, run, host, folder), since when, the text as the
 *         host rendered it; a `wait` item says a script — or an agent — waits; an answered one names the action; each
 *         action a button (its detail the tooltip, the kind's icon) posting attentionAction {id, action}; Dismiss posts
 *         attentionDismiss {id}
 *   QAD-3 nothing open: the empty line; a search that matches nothing says so
 *   QAD-4 USER NOTIFICATIONS: the bar links the new items (openQa attention); an `attention` row, opened, posts openQa
 *         attention; a waiting item's row (`attention-wait`) opens the Questions tab
 *   QAD-5 (needattn4) a waiting item's card in the Questions tab (media/shared/interactionCards.js): the title, where
 *         it comes from and whether a run waits, the text as the host rendered it, the actions as buttons (their
 *         detail the tooltip) posting attentionAction {id, action}, Dismiss posting attentionDismiss {id}; a click
 *         disables the buttons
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
    const shared = name === 'qaPanel' ? ['todoLinks.js'] : ['windowFront.js', 'queueEntryUtils.js', 'queueEntryRenderFunctions.js'];
    w.eval([...shared.map((f) => src('media', 'shared', f)), src('media', name, 'main.js')].join('\n;\n'));
    return { w, doc: w.document, posted, send: (state) => { w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'state', ...state } })); } };
}

const ROWS = [
    {
        id: 'att-1', title: 'Stale <lock>', textHtml: '<p>The <strong>flutter</strong> lock is held.</p>', mode: 'wait', created: '2026-12-15T10:00:00Z',
        source: { host: 'bigbeast', quest: 'q9', run: 'ci', script: 'tom_ci', cwd: '/work' }, isNew: true,
        actions: [
            { id: 'retry', label: 'Retry', kind: 'answer' },
            { id: 'clear', label: 'Clear the lock', kind: 'run', detail: 'Runs in a terminal of this window in /work: rm lock' },
        ],
    },
    {
        id: 'att-2', title: 'Agent asks', textHtml: '', mode: 'wait', created: '2026-12-15T09:00:00Z', source: { host: 'mbp', script: 'tomAi_needsAttention' },
        isNew: false, actions: [{ id: 'ok', label: 'OK', kind: 'answer' }], answered: { action: 'ok', label: 'OK', at: '2026-12-15T09:05:00Z' },
    },
    { id: 'att-3', title: 'Waiting agent', textHtml: '', mode: 'wait', created: '2026-12-15T08:00:00Z', source: { host: 'mbp', script: 'tomAi_needsAttention' }, isNew: false, actions: [] },
];
const BASE = {
    tab: 'attention', filter: { scope: 'current', selected: [] }, currentQuest: 'qa', allQuests: ['qa'], quests: ['qa'],
    counts: { questions: 0, answers: 0, decisions: 0, suggested: 0, attention: 1 }, questions: [], answers: [], selected: null, decisions: [], suggested: [],
    attention: ROWS, total: 0, unread: 0, limit: 500,
};

describe('the Needs attention tab', () => {
    test('QAD-1: the tab', (t) => {
        const { doc, posted, send } = page(t);
        send({ ...BASE, tab: 'questions' });
        const tab = doc.querySelector('button[data-tab="attention"]');
        assert.match(tab.textContent, /Needs attention 1 new/);
        assert.ok(doc.getElementById('page-attention').classList.contains('hidden'));
        posted.length = 0;
        tab.click();
        assert.deepEqual(posted.pop(), { type: 'tab', tab: 'attention' });
        send(BASE);
        assert.ok(!doc.getElementById('page-attention').classList.contains('hidden'));
        for (const other of ['page-questions', 'page-decisions', 'page-suggested']) { assert.ok(doc.getElementById(other).classList.contains('hidden'), other); }
    });

    test('QAD-2: an item and its buttons', (t) => {
        const { doc, posted, send } = page(t);
        send(BASE);
        const [a, b, c] = [...doc.querySelectorAll('#page-attention section.att-item')] as Json[];
        assert.match(a.querySelector('.dec-todo-title').innerHTML, /Stale &lt;lock&gt;/, 'the title is escaped');
        assert.ok(a.querySelector('.badge'), 'new');
        assert.match(a.querySelector('.att-source').textContent, /from tom_ci, quest q9 \(run ci\), on bigbeast/);
        assert.match(a.querySelector('.att-source').textContent, /in \/work/);
        assert.match(a.querySelector('.att-source').textContent, /since /);
        assert.match(a.querySelector('.att-text').innerHTML, /<strong>flutter<\/strong>/);
        assert.match(a.querySelector('.att-waiting').textContent, /A script is waiting for your answer/);
        assert.ok(a.classList.contains('waiting'));
        const buttons = [...a.querySelectorAll('button[data-att-action]')] as Json[];
        assert.deepEqual(buttons.map((x) => x.textContent.trim()), ['Retry', 'Clear the lock']);
        assert.equal(buttons[1].title, 'Runs in a terminal of this window in /work: rm lock');
        assert.ok(buttons[1].querySelector('.codicon-terminal'));
        posted.length = 0;
        buttons[1].click();
        a.querySelector('button[data-att-dismiss]').click();
        assert.deepEqual(posted, [{ type: 'attentionAction', id: 'att-1', action: 'clear' }, { type: 'attentionDismiss', id: 'att-1' }]);
        assert.equal(b.querySelector('.att-waiting'), null, 'answered: no longer waiting');
        assert.match(b.querySelector('.att-answered').textContent, /Answered: OK .* the script that waits for it closes the item/);
        assert.match(c.querySelector('.att-waiting').textContent, /An agent is waiting/);
    });

    test('QAD-3: nothing open', (t) => {
        const { doc, send } = page(t);
        send({ ...BASE, attention: [], counts: { ...BASE.counts, attention: 0 } });
        assert.match(doc.getElementById('page-attention').textContent, /Nothing needs your attention on this machine/);
        assert.doesNotMatch(doc.querySelector('button[data-tab="attention"]').textContent, /new/);
        send({ ...BASE, attention: [], search: 'zzz' });
        assert.match(doc.getElementById('page-attention').textContent, /No item matches the search/);
    });

    test('QAD-4: USER NOTIFICATIONS', (t) => {
        const { doc, posted, send } = page(t, 'userNotifications');
        posted.length = 0;
        const row = { id: 'n1', type: 'attention', icon: 'warning', state: 'info', windowId: 'w1', quest: 'qa', at: Date.now(), title: 'Needs attention: Stale lock', details: ['From tom_ci'], kind: 'attention', key: 'att-1' };
        send({ rows: [row], open: 0, thisWindow: 'w1', qa: { questions: 0, decisions: 0, suggested: 0, attention: 2 } });
        const link = doc.querySelector('#bar [data-qa="attention"]');
        assert.equal(link.textContent, '2 new items needing you');
        link.click();
        assert.deepEqual(posted.pop(), { type: 'openQa', tab: 'attention' });
        doc.querySelector('.row[data-id="n1"]').click();
        assert.deepEqual(posted.pop(), { type: 'openQa', tab: 'attention' });
        send({ rows: [{ ...row, id: 'n2', kind: 'attention-wait' }], open: 0, thisWindow: 'w1', qa: {} });
        doc.querySelector('.row[data-id="n2"]').click();
        assert.deepEqual(posted.pop(), { type: 'openQa', tab: 'questions' }, 'a waiting item is a question');
    });

    test('QAD-5: a waiting item\'s card', (t) => {
        const dom = new JSDOM('<!DOCTYPE html><body></body>', { runScripts: 'outside-only' });
        const w = dom.window as Json;
        t.after(() => w.close());
        w.eval(src('media', 'shared', 'interactionCards.js'));
        const sent: Json[] = [];
        const card = w.TomInteractionCards.build({
            id: 'att-1', kind: 'attention', run: 'ci', title: 'Stale lock',
            data: {
                title: 'Stale lock', textHtml: '<p>The <strong>lock</strong> is held.</p>', source: { host: 'bigbeast', quest: 'q9', run: 'ci', script: 'tom_ci', cwd: '/w' },
                actions: [{ id: 'clear', label: 'Clear it', kind: 'run', detail: 'Runs in a terminal of this window in /w: rm lock' }, { id: 'keep', label: 'Keep waiting', kind: 'answer' }],
            },
        }, (m: Json) => sent.push(JSON.parse(JSON.stringify(m))));
        assert.ok(w.TomInteractionCards.kinds.includes('attention'));
        assert.equal(card.getAttribute('data-kind'), 'attention');
        assert.equal(card.querySelector('.ask-title').textContent, 'Waiting for your answer: Stale lock');
        assert.match(card.querySelector('.ui-run-line').textContent, /from tom_ci, quest q9 \(run ci\), on bigbeast · in \/w · the run waits for you/);
        assert.match(card.querySelector('.ui-attention-text').innerHTML, /<strong>lock<\/strong>/);
        const buttons = [...card.querySelectorAll('button')] as Json[];
        assert.deepEqual(buttons.map((b) => b.textContent), ['Clear it', 'Keep waiting', 'Dismiss']);
        assert.equal(buttons[0].title, 'Runs in a terminal of this window in /w: rm lock');
        assert.ok(buttons[0].querySelector('.codicon-terminal'));
        buttons[0].click();
        assert.deepEqual(sent, [{ type: 'attentionAction', id: 'att-1', action: 'clear' }]);
        assert.ok(buttons.every((b) => b.disabled), 'one answer');
        const card2 = w.TomInteractionCards.build({ id: 'att-2', kind: 'attention', run: '', title: 'T', data: { title: 'T', source: { host: 'h' }, actions: [] } }, (m: Json) => sent.push(JSON.parse(JSON.stringify(m))));
        assert.match(card2.querySelector('.ui-run-line').textContent, /no run waits: it names no quest and run/);
        card2.querySelector('button').click();
        assert.deepEqual(sent.pop(), { type: 'attentionDismiss', id: 'att-2' });
    });
});
