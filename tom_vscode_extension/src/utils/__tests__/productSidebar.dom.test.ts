/**
 * The @TOM PRODUCT views' page (release_cycles 10_rcy7; media/productSidebar/) in JSDOM, fed with the state
 * utils/productSidebarModel.ts builds; and the issue page's product scope (media/issueViews/).
 *
 *   PSD-1 PRODUCT: the picker with the products (the selected one chosen), changing it posts pickProduct; name, ref,
 *         description, folder (a click posts revealFolder; *not on this machine*), projects; the releases in work,
 *         planned and the last released, a click posts openRelease; the buttons, Start release… disabled until its
 *         command exists
 *   PSD-2 PRODUCT without products, and with no product selected (the picker offers one to pick)
 *   PSD-3 CANDIDATES: the sections by status with their counts, the categories, each row's chips (category, source,
 *         planned into), blocked; stage and deferred folded, a click on a section head unfolds it; the row buttons and
 *         the toolbar post their messages; the last action's note
 *   PSD-4 CANDIDATES without candidates: the toolbar with Add to candidates, "No candidates yet"; without products: only
 *         the text
 *   PSD-5 the issue views: the scope line (the product's issues and how many others; Whole quest; no products), the
 *         Whole quest box checked and disabled as the scope says, a change posts wholeQuest
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { buildCandidatesState, buildProductState, type CandidateInput } from '../productSidebarModel';
import { model, product } from './_releaseViewStub';

const ROOT = join(__dirname, '..', '..', '..');
const asset = (folder: string, file: string): string => readFileSync(join(ROOT, 'media', folder, file), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function setup(mode: 'product' | 'candidates'): { w: Win; posted: Array<Record<string, unknown>> } {
    const body = asset('productSidebar', 'index.html').split('<body>')[1].split('<script')[0];
    const dom = new JSDOM(`<!DOCTYPE html><body>${body}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    const posted: Array<Record<string, unknown>> = [];
    w.acquireVsCodeApi = () => ({ postMessage: (m: Record<string, unknown>) => posted.push(JSON.parse(JSON.stringify(m))) });
    w.__INIT__ = { mode };
    w.eval(asset('productSidebar', 'main.js'));
    return { w, posted };
}
const send = (w: Win, state: unknown): void => { w.dispatchEvent(new w.MessageEvent('message', { data: JSON.parse(JSON.stringify({ type: 'state', state })) })); };
const q = (w: Win, sel: string): Win => w.document.querySelector(sel);
const all = (w: Win, sel: string): Win[] => [...w.document.querySelectorAll(sel)];
const text = (el: Win): string => el.textContent.replace(/\s+/g, ' ').trim();

const PRODUCTS = [{ id: 'app', name: 'The App', description: 'The customer app.', folder: 'products/app', projects: ['app_client', 'app_server'] }, { id: 'core', name: 'Core' }];
function productState(o: { selected?: string; commands?: { startRelease: boolean; releaseLines: boolean }; marks?: string[] } = {}) {
    const inWork = model('1.5.0', { status: 'inWork', light: 'needsYou', releaseTodo: { id: 'r', title: 'r', status: 'group', process: { process: 'tom_specs', run: 'rel-app-1_5_0', phase: 'phase3', phaseIteration: 1, step: 'review', stepIteration: 1, completed: false, decision: false, gatesPassed: [], variables: {} } } });
    return buildProductState({
        quest: 'q', products: PRODUCTS, selected: o.selected ?? 'app', commands: o.commands ?? { startRelease: false, releaseLines: true },
        view: product({ inWork: [inWork], planned: [model('1.6.0', { status: 'planned', light: 'waiting' })], released: [model('1.4.0')], releasedTotal: 3, marks: (o.marks ?? []) as never, repository: 'app_repo' }),
    });
}
const cand = (o: Partial<CandidateInput> & { member: string }): CandidateInput => ({ holder: 'q/cand', holderKind: 'candidates', flow: 'accepted', record: o.member, ...o });

describe('the @TOM PRODUCT views\' page (10_rcy7)', () => {
    test('PSD-1: PRODUCT', () => {
        const { w, posted } = setup('product');
        assert.deepEqual(posted, [{ type: 'ready' }]);
        send(w, productState());
        const options = all(w, 'select.pick option');
        assert.deepEqual(options.map((o) => [o.value, o.selected]), [['app@q', true], ['core@q', false]]);
        const sel = q(w, 'select.pick');
        sel.value = 'core@q';
        sel.dispatchEvent(new w.Event('change', { bubbles: true }));
        assert.deepEqual(posted.at(-1), { type: 'pickProduct', ref: 'core@q' });
        assert.equal(text(q(w, '.name').parentNode), 'The App app@q');
        assert.match(text(w.document.body), /The customer app\./);
        assert.match(text(w.document.body), /Projects: app_client, app_server/);
        q(w, 'a.folder').click();
        assert.deepEqual(posted.at(-1), { type: 'revealFolder', folder: 'products/app' });
        assert.deepEqual(all(w, '.rel').map(text), ['1.5.0 minor needs you phase3 › review', '1.6.0 minor waiting', '1.4.0 minor idle']);
        assert.match(text(w.document.body), /2 earlier \(RELEASES\)/);
        all(w, '.rel')[0].click();
        assert.deepEqual(posted.at(-1), { type: 'openRelease', ref: 'app@1.5.0', quest: 'q' });
        const buttons = all(w, 'button.act');
        assert.deepEqual(buttons.map((b) => [text(b), b.disabled]), [['Start release…', true], ['Release planning', false], ['Release lines', false], ['Manage…', false]]);
        buttons.forEach((b) => b.click());
        assert.deepEqual(posted.slice(-3).map((m) => m.type), ['releasePlanning', 'releaseLines', 'manage'], 'Start release… disabled posts nothing');
        // Not on this machine.
        const away = setup('product');
        send(away.w, productState({ marks: ['notOnThisMachine'] }));
        assert.match(text(away.w.document.body), /Folder: products\/app not on this machine \(app_repo\)/);
    });

    test('PSD-2: no products, no product selected', () => {
        const none = setup('product');
        send(none.w, buildProductState({ quest: 'q', products: [], commands: { startRelease: false, releaseLines: false } }));
        assert.equal(text(none.w.document.body), 'No products: this quest records none (PRODUCT MANAGEMENT adds one).');
        const unselected = setup('product');
        send(unselected.w, buildProductState({ quest: 'q', products: PRODUCTS, commands: { startRelease: false, releaseLines: false } }));
        assert.deepEqual(all(unselected.w, 'select.pick option').map((o) => o.value), ['', 'app@q', 'core@q']);
        assert.match(text(unselected.w.document.body), /No product selected: pick one\./);
    });

    test('PSD-3: CANDIDATES', () => {
        const { w, posted } = setup('candidates');
        send(w, {
            ...buildCandidatesState({
                quest: 'q', products: PRODUCTS, selected: 'app',
                listed: { ok: true, group: 'cand', candidates: [
                    cand({ member: 'q/t1', title: 'Own work', category: 'B' }),
                    cand({ member: 'q/t2', title: 'A fix', category: 'D', holderKind: 'change_set', holder: 'q/cs', release: 'app@1.5.0' }),
                    cand({ member: 'q/t3', title: 'From core', category: 'A', flow: 'proposed', variables: { requesterQuest: 'core' } }),
                    cand({ member: 'q/t5', title: 'Blocked feature', category: 'C', holder: 'q/stage1', holderKind: 'stage', blockedBy: ['DEP-1'] }),
                ] },
                holderTitle: () => 'Stage 1',
            }),
            note: { ok: true, text: 'q/t9 is a candidate of app@q now.' },
        });
        assert.equal(text(q(w, '.note.ok')), 'q/t9 is a candidate of app@q now.');
        assert.deepEqual(all(w, '.section > .head').map(text), ['▾ proposed 1', '▾ accepted 2', '▸ Stage 1 1']);
        assert.ok(q(w, '.section[data-key="stage:q/stage1"]').classList.contains('folded'));
        assert.deepEqual(all(w, '.section[data-key="flow:accepted"] .cat').map(text), ['B — bInternal', 'D — dFix']);
        const fix = q(w, '.row[data-member="q/t2"]');
        assert.deepEqual([...fix.querySelectorAll('.chip')].map(text), ['D dFix', 'own', 'planned into app@1.5.0']);
        assert.deepEqual([...q(w, '.row[data-member="q/t3"]').querySelectorAll('.chip')].map(text), ['A aRequest', 'request']);
        assert.equal(text(q(w, '.row[data-member="q/t5"] .blocked')), 'blocked');
        q(w, '.section[data-key="stage:q/stage1"] > .head').click();
        assert.ok(!q(w, '.section[data-key="stage:q/stage1"]').classList.contains('folded'), 'unfolded by hand');
        q(w, '.row[data-member="q/t2"] button[data-type="showInPlanning"]').click();
        assert.deepEqual(posted.at(-1), { type: 'showInPlanning', member: 'q/t2' });
        q(w, '.row[data-member="q/t2"] button[data-type="showInTodoPanel"]').click();
        assert.deepEqual(posted.at(-1), { type: 'showInTodoPanel', record: 'q/t2' });
        q(w, 'button[data-type="add"]').click();
        q(w, 'button[data-type="openPlanning"]').click();
        q(w, 'button[data-type="refresh"]').click();
        assert.deepEqual(posted.slice(-3).map((m) => m.type), ['add', 'openPlanning', 'refresh']);
    });

    test('PSD-4: no candidates, no products', () => {
        const { w } = setup('candidates');
        send(w, buildCandidatesState({ quest: 'q', products: PRODUCTS, selected: 'app', listed: { ok: true, candidates: [] } }));
        assert.ok(q(w, 'button[data-type="add"]'), 'Add to candidates is offered');
        assert.match(text(w.document.body), /No candidates yet\./);
        const none = setup('candidates');
        send(none.w, buildCandidatesState({ quest: 'q', products: [] }));
        assert.equal(q(none.w, 'button[data-type="add"]'), null);
        assert.match(text(none.w.document.body), /^No products/);
    });

    test('PSD-5: the issue views\' product scope', () => {
        const dom = new JSDOM(asset('issueViews', 'index.html').replace(/<script[\s\S]*?<\/script>/g, ''), { runScripts: 'outside-only' });
        const w = dom.window as Win;
        const posted: Array<Record<string, unknown>> = [];
        w.acquireVsCodeApi = () => ({ postMessage: (m: Record<string, unknown>) => posted.push(JSON.parse(JSON.stringify(m))) });
        w.__INIT__ = { mode: 'accepted' };
        w.eval(asset('shared', 'issueEngine.js'));
        w.eval(asset('issueViews', 'main.js'));
        const row = { id: 'APP-1', title: 'Crash', product: 'app', status: 'new', severity: 'normal', archived: false, file: 'issues.q.todo.yaml', changeItems: [] };
        const state = (scope: unknown): void => { w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'state', state: { quest: 'q', rows: [row], files: [], archived: false, scope } } })); };
        state({ kind: 'product', product: 'app', wholeQuest: false, others: 2 });
        assert.match(text(w.document.body), /The issues of app — 2 more in the quest \(Whole quest\)\./);
        const box = q(w, 'input[data-act="wholeQuest"]');
        assert.deepEqual([box.checked, box.disabled], [false, false]);
        box.checked = true;
        box.dispatchEvent(new w.Event('change', { bubbles: true }));
        assert.deepEqual(posted.at(-1), { type: 'wholeQuest', on: true });
        state({ kind: 'wholeQuest', product: 'app', wholeQuest: true, others: 0 });
        assert.match(text(w.document.body), /Whole quest: every issue, app's and the others\./);
        assert.equal(q(w, 'input[data-act="wholeQuest"]').checked, true);
        state({ kind: 'noProducts', wholeQuest: false, others: 0 });
        assert.match(text(w.document.body), /No products: every issue of the quest\./);
        assert.equal(q(w, 'input[data-act="wholeQuest"]').disabled, true);
    });
});
