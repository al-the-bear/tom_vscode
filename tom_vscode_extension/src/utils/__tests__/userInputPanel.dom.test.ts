/**
 * The cards of an open ask (media/shared/interactionCards.js; the retired user-input panel's, vscimpb81 → peqa1),
 * built in a JSDOM as the Q&A editor builds them, and the editor keeping them.
 *
 *   UP-1 every kind of ask has its card with its run (and item) line: a question, a tool approval, a plan proposal, a
 *        picker, an MD Browser ask; an unknown kind has none
 *   UP-2 the cards post their answers: an approval (Approve, Approve all, Deny), a plan (Accept, Keep planning with
 *        a note), a picker (selection, own words, Dismiss), an MD Browser ask (Show it)
 *   UP-3 the Q&A editor shows an open ask's card in its detail, keeps it while the ask stays open (typed text
 *        survives a refresh), and posts the card's own message; a settled ask's card is dropped
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

const ROOT = join(__dirname, '..', '..', '..');
const media = (...p: string[]): string => readFileSync(join(ROOT, 'media', ...p), 'utf8');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

const INTERACTIONS = [
    { id: 'q1', kind: 'question', run: 'default', createdAt: 1, title: 'Q', data: { requestId: 'q1', questions: ['Which?'], choices: [], layout: [] } },
    { id: 'md1', kind: 'mdBrowser', run: 'default', createdAt: 2, title: 'notes', data: { file: 'notes/a.md', panelId: 'p1' } },
    { id: 'tu1', kind: 'approval', run: 'collab', queueItemId: 'item-123456789', createdAt: 3, title: 'Tool approval', data: { toolName: 'tomAi_editFile', inputSummary: 'edit a.ts' } },
    { id: 'plan-1', kind: 'plan', run: 'collab', createdAt: 4, title: 'Plan', data: { plan: '1. do it' } },
    { id: 'pick1', kind: 'picker', run: 'collab', createdAt: 5, title: 'Pick', data: { title: 'Pick one', items: [{ label: 'red' }, { label: 'blue' }], canPickMany: false } },
];

/** The cards built into a page of their own. */
function cards(t: { after(fn: () => void): void }) {
    const dom = new JSDOM('<body><div id="cards"></div></body>', { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    w.eval(media('shared', 'interactionCards.js'));
    const posted: Array<Record<string, unknown>> = [];
    const built: Record<string, Win> = {};
    for (const i of INTERACTIONS) {
        built[i.id] = w.TomInteractionCards.build(i, (m: Record<string, unknown>) => posted.push(JSON.parse(JSON.stringify(m))));
        w.document.getElementById('cards').appendChild(built[i.id]);
    }
    return { w, posted, card: (id: string): Win => built[id] };
}

describe('the cards of an open ask', () => {
    test('UIP-1: a card per kind', (t) => {
        const c = cards(t);
        assert.deepEqual(INTERACTIONS.map((i) => `${c.card(i.id).getAttribute('data-kind')}:${c.card(i.id).getAttribute('data-id')}`),
            ['question:q1', 'mdBrowser:md1', 'approval:tu1', 'plan:plan-1', 'picker:pick1']);
        assert.equal(c.card('tu1').querySelector('.ui-run-line').textContent, 'run collab · item item-123');
        assert.deepEqual([...c.w.TomInteractionCards.kinds].sort(), ['approval', 'attention', 'mdBrowser', 'picker', 'plan', 'question'], 'attention: a waiting Needs-attention item (needattn4)');
        assert.equal(c.w.TomInteractionCards.build({ id: 'x', kind: 'nope', run: 'default', data: {} }, () => undefined), null);
    });

    test('UIP-2: the cards post their answers', (t) => {
        const c = cards(t);
        const buttons = (id: string): Win[] => [...c.card(id).querySelectorAll('button')];
        buttons('tu1').find((b) => b.textContent === 'Approve all (this tool, this session)').click();
        c.card('plan-1').querySelector('textarea').value = 'smaller steps';
        buttons('plan-1').find((b) => b.textContent === 'Keep planning').click();
        c.card('pick1').querySelectorAll('input[type=radio]')[1].checked = true;
        c.card('pick1').querySelector('.ui-picker-other').value = 'green';
        buttons('pick1').find((b) => b.textContent === 'Choose').click();
        buttons('md1').find((b) => b.textContent === 'Show it').click();
        assert.deepEqual(c.posted, [
            { type: 'approval', id: 'tu1', approved: true, approveAll: true },
            { type: 'plan', id: 'plan-1', accepted: false, feedback: 'smaller steps' },
            { type: 'picker', id: 'pick1', dismissed: false, selected: [1], other: 'green' },
            { type: 'reveal', id: 'md1' },
        ]);
        assert.ok(buttons('q1').some((b) => b.id === 'btnSubmit'), 'the question card is the question form');
    });

    test('UIP-3: the Q&A editor keeps an open ask\'s card', (t) => {
        const dom = new JSDOM(media('qaPanel', 'index.html').replace(/<script[\s\S]*?<\/script>/g, ''), { runScripts: 'outside-only' });
        const w = dom.window as Win;
        t.after(() => w.close());
        const posted: Win[] = [];
        w.acquireVsCodeApi = () => ({ postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))) });
        w.__INIT__ = {};
        w.eval([media('shared', 'interactionCards.js'), media('qaPanel', 'main.js')].join('\n;\n'));
        const q = INTERACTIONS[0];
        const row = { key: 'q1|q-q1', kind: 'question', title: 'Q', time: '2026-12-01T09:00:00Z', host: '', quest: 'q1', open: true, liveId: 'q1', liveKind: 'question' };
        const state = (rows: Win[], selected: Win): void => {
            w.dispatchEvent(new w.MessageEvent('message', { data: {
                type: 'state', tab: 'questions', filter: { scope: 'current', selected: [] }, currentQuest: 'q1', allQuests: ['q1'], quests: ['q1'],
                counts: {}, questions: rows, answers: [], selected, decisions: [], total: 0, unread: 0, limit: 500,
            } }));
        };
        const detail = { ...row, live: { kind: 'question', windowId: 'me', mine: true, where: 'this window' }, interaction: q };
        state([row], detail);
        assert.ok(w.document.querySelector('#detail .live-card .ui-card[data-id="q1"]'), 'the card in the detail');
        w.document.getElementById('askAnswer').value = 'half typed';
        state([row], detail);
        assert.equal(w.document.getElementById('askAnswer').value, 'half typed', 'typed text survives a refresh');
        w.document.getElementById('btnSubmit').click();
        assert.deepEqual(posted.pop(), { type: 'submit', requestId: 'q1', text: 'half typed' }, 'the card\'s own message');
        // Settled: the card goes; open again later, it is a new one.
        state([], null);
        state([row], detail);
        assert.equal(w.document.getElementById('askAnswer').value, '', 'a fresh card');
    });
});
