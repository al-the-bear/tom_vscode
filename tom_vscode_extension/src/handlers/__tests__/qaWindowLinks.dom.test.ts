/**
 * The Q&A page's window links (qawinlink1; media/qaPanel/main.js `windowLinksHtml` / `frontLinkHtml`), in a JSDOM
 * running the real script.
 *
 *   QWLD-1 a Needs attention item, a suggested todo, a decision todo and an archive entry show their `from <quest> ↗` /
 *          `concerns <quest> ↗` links from the host's `windowLinks`; a click posts `bringToFront` {windowId}, and for a
 *          quest with no open window {windowId: '', quest} (its title says it opens a window of the quest); a click
 *          on a decision's link does not fold its section
 *   QWLD-2 the Questions tab's `other window` link is drawn by the same helper and posts as before
 *   QWLD-3 on the remote page the quests are text: no link, nothing posted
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

const LINKS = [{ role: 'from', quest: 'tom_core', windowId: 'w-core' }, { role: 'concerns', quest: 'tom_uam' }];
const ATT = { id: 'att-1', title: 'Item', textHtml: '', mode: 'notify', created: '2027-01-02T08:00:00Z', source: { host: 'mbp', quest: 'tom_core' }, isNew: false, actions: [], shownSince: '2027-01-02T08:00:00Z', windowLinks: LINKS };
const SUG = { key: 's|q1|sug1', source: 'suggestion', quest: 'q1', id: 'sug1', title: 'Do it', descriptionHtml: '', at: '2027-01-02T06:00:00Z', actions: [], windowLinks: [{ role: 'both', quest: 'build_tom', windowId: 'w-build' }] };
const DEC = { key: 'q2|t1', quest: 'q2', todoId: 't1', title: 'Decide', status: 'decision-needed', isGroup: false, descriptionSummary: '', decisions: [], waiting: true, editable: true, time: '2027-01-02T07:00:00Z', isNew: false, actions: [], windowLinks: [{ role: 'concerns', quest: 'q2', windowId: 'w-q2' }] };
const BASE = {
    tab: 'attention', filter: { scope: 'current', selected: [] }, currentQuest: 'q1', allQuests: ['q1'], quests: ['q1'],
    counts: { questions: 0, answers: 0, decisions: 1, suggested: 1, attention: 1, naArchive: 1, todoArchive: 0 }, questions: [], answers: [], selected: null,
    decisions: [DEC], suggested: [SUG], attention: [ATT], naArchive: [{ ...ATT, id: 'att-2', archived: { at: '2027-01-02T09:00:00Z' } }], todoArchive: [], total: 0, unread: 0, limit: 500,
};
const texts = (root: Json): string[] => Array.prototype.map.call(root.querySelectorAll('.win-link'), (e: Json) => e.textContent) as string[];

describe('the window links of the Q&A page', () => {
    test('QWLD-1: the entries\' links', (t) => {
        const { doc, posted, send } = page(t);
        send(BASE);
        const att = doc.querySelector('#page-attention section.att-item');
        assert.deepEqual(texts(att), ['from tom_core ↗', 'concerns tom_uam ↗'], 'next to its source line');
        assert.ok(att.querySelector('.att-source .win-link'));
        const [from, concerns] = att.querySelectorAll('.win-link a.other-window');
        assert.match(from.title, /Bring the window of quest tom_core to the front/);
        assert.match(concerns.title, /opens a window of quest tom_uam/);
        from.click();
        assert.deepEqual(posted.pop(), { type: 'bringToFront', windowId: 'w-core' });
        concerns.click();
        assert.deepEqual(posted.pop(), { type: 'bringToFront', windowId: '', quest: 'tom_uam' }, 'no open window: the host opens one');

        send({ ...BASE, tab: 'suggested' });
        assert.deepEqual(texts(doc.querySelector('#page-suggested')), ['build_tom ↗'], 'both the same window: one link');
        doc.querySelector('#page-suggested .win-link a').click();
        assert.deepEqual(posted.pop(), { type: 'bringToFront', windowId: 'w-build' });

        send({ ...BASE, tab: 'decisions' });
        const head = doc.querySelector('#page-decisions .dec-todo-head');
        assert.deepEqual(texts(head), ['concerns q2 ↗']);
        const folded = !doc.querySelector('#page-decisions .dec-todo-body');
        head.querySelector('.win-link a').click();
        assert.deepEqual(posted.pop(), { type: 'bringToFront', windowId: 'w-q2' });
        assert.equal(!doc.querySelector('#page-decisions .dec-todo-body'), folded, 'the section does not fold');

        send({ ...BASE, tab: 'naArchive' });
        assert.deepEqual(texts(doc.querySelector('#page-archive')), ['from tom_core ↗', 'concerns tom_uam ↗'], 'the archive: the same links');
    });

    test('QWLD-2: the Questions tab\'s link, the same helper', (t) => {
        const { doc, posted, send } = page(t);
        const OPEN = { key: 'q2|q-a7', kind: 'question', title: 'Release', time: '2026-12-01T09:00:00Z', host: '', quest: 'q2', open: true, liveKind: 'question', liveId: 'a7', otherWindow: true, frontWindow: 'win-live', isNew: false };
        send({ ...BASE, tab: 'questions', questions: [OPEN] });
        const link = doc.querySelector('#page-questions a.other-window');
        assert.equal(link.textContent, 'other window');
        link.click();
        assert.deepEqual(posted.pop(), { type: 'bringToFront', windowId: 'win-live' });
    });

    test('QWLD-3: the remote page shows the quests as text', (t) => {
        const { doc, posted, send } = page(t);
        send({ ...BASE, remote: true });
        const att = doc.querySelector('#page-attention section.att-item');
        assert.deepEqual(texts(att), ['from tom_core', 'concerns tom_uam']);
        assert.equal(att.querySelector('a.other-window'), null, 'no window switching there');
        posted.length = 0;
        att.querySelector('.win-link').click();
        assert.deepEqual(posted, []);
    });
});
