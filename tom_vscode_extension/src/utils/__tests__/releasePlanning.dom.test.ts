/**
 * RELEASE PLANNING's page (media/releasePlanning/main.js) in a JSDOM running the real script, fed boards built by the
 * real board model (utils/releasePlanningBoard.ts); the host is the posted messages.
 *
 *   RPD-1 the board: the candidates tree and one column per open release, the cards' chips (category, source, CI id,
 *         status, proposal, level marks, blocked), the buttons (Start release disabled until its tool exists), the
 *         product picker only for several products
 *   RPD-2 a move the board allows is posted (a take; a drop from specified on with `asks`); a refused one shows its
 *         reason on the card and posts nothing
 *   RPD-3 the host's refusal shown on its card; the next board clears it; a selected card (Open in release planning)
 *   RPD-4 the buttons and the filters
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { buildPlanningBoard, type BoardInput } from '../releasePlanningBoard';

const ROOT = join(__dirname, '..', '..', '..');
const asset = (file: string): string => readFileSync(join(ROOT, 'media', 'releasePlanning', file), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function setup(): { w: Win; posted: Array<Record<string, unknown>> } {
    const body = asset('index.html').split('<body>')[1].split('<script')[0];
    const dom = new JSDOM(`<!DOCTYPE html><body>${body}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    const posted: Array<Record<string, unknown>> = [];
    w.acquireVsCodeApi = () => ({ postMessage: (m: Record<string, unknown>) => posted.push(JSON.parse(JSON.stringify(m))) });
    w.eval(asset('main.js'));
    return { w, posted };
}
const send = (w: Win, data: Record<string, unknown>): void => { w.dispatchEvent(new w.MessageEvent('message', { data })); };

function input(products = ['tom_uam']): BoardInput {
    return {
        quest: 'uam', product: 'tom_uam', products, today: '2026-12-15', tools: { startRelease: false, syncSpecTodos: true },
        candidates: [
            { member: 'uam/feat1', record: 'uam/feat1', holder: 'uam/stg', holderKind: 'stage', title: 'Feature one', status: 'not-started', flow: 'accepted', category: 'C' },
            { member: 'uam/feat2', record: 'uam/feat2', holder: 'uam/stg', holderKind: 'stage', title: 'Feature two', status: 'not-started', flow: 'accepted', category: 'C', blockedBy: ['core/k2'] },
            { member: 'uam/own1', record: 'uam/own1', holder: 'uam/cand', holderKind: 'candidates', title: 'Own one', status: 'not-started', flow: 'accepted', category: 'B' },
            { member: 'uam/own2', record: 'uam/own2', holder: 'uam/chs12', holderKind: 'change_set', release: 'tom_uam@1.2.0', title: 'Own two', status: 'in-progress', flow: 'accepted', category: 'B' },
        ],
        releases: [
            { release: 'tom_uam@1.2.0', version: '1.2.0', kind: 'minor', line: '1.x', status: 'inWork', started: true, items: [
                { id: 'CHI-ITEM-1', todo: 'uam/own2', status: 'specified', category: 'bInternal' },
                { id: 'CHI-ITEM-2', todo: 'uam/x', status: 'proposed', category: 'aRequest' },
            ] },
            { release: 'tom_uam@1.3.0', version: '1.3.0', kind: 'minor', line: '1.x', status: 'planned', items: [] },
        ],
        changeItemTodos: [{ record: 'uam/own2', title: 'Own two', changeItem: 'tom_uam@1.2.0#CHI-ITEM-1' }],
    };
}

const board = (products?: string[]) => buildPlanningBoard(input(products));
const cardEl = (w: Win, key: string, col?: string): Win => w.document.querySelector(`.card[data-key="${key}"]${col ? `[data-col="${col}"]` : ''}`);
const columnEl = (w: Win, id: string): Win => w.document.querySelector(`.column[data-col="${id}"]`);

function dragTo(w: Win, card: Win, column: Win): void {
    card.dispatchEvent(new w.Event('dragstart', { bubbles: true }));
    column.dispatchEvent(new w.Event('dragover', { bubbles: true, cancelable: true }));
    column.dispatchEvent(new w.Event('drop', { bubbles: true, cancelable: true }));
}

describe('RELEASE PLANNING page', () => {
    test('RPD-1: the board', () => {
        const { w, posted } = setup();
        assert.deepEqual(posted, [{ type: 'ready' }]);
        send(w, { type: 'board', board: board() });
        assert.deepEqual([...w.document.querySelectorAll('.column')].map((c: Win) => c.dataset.col), ['candidates', 'release:tom_uam@1.2.0', 'release:tom_uam@1.3.0']);
        assert.deepEqual([...w.document.querySelectorAll('.section h3')].map((h: Win) => h.textContent), ['stg', 'Own todos']);
        const own2 = cardEl(w, 'uam/own2');
        assert.deepEqual([...own2.querySelectorAll('.chip')].map((c: Win) => c.textContent), ['CHI-ITEM-1', 'B', 'own', 'specified', 'level']);
        const x = cardEl(w, 'uam/x');
        assert.ok(x.classList.contains('proposal'));
        assert.ok([...x.querySelectorAll('.chip.level-bad')].some((c: Win) => c.textContent === 'ciNoTodo'), 'an item no todo carries');
        assert.match(cardEl(w, 'uam/feat2').textContent, /blocked by core\/k2/);
        assert.equal(w.document.querySelector('button.confirm').dataset.release, 'tom_uam@1.2.0');
        assert.equal(w.document.querySelector('button.start').disabled, true, 'Start release waits for its tool');
        assert.equal(w.document.querySelector('button.abandon').dataset.release, 'tom_uam@1.3.0', 'only a planned release not started');
        assert.equal(w.document.getElementById('syncSpec').disabled, false);
        assert.equal(w.document.getElementById('product'), null);
        send(w, { type: 'board', board: board(['tom_uam', 'tom_uam_web']) });
        assert.ok(w.document.getElementById('product'));
    });

    test('RPD-2: moves allowed are posted, refused ones show their reason', () => {
        const { w, posted } = setup();
        send(w, { type: 'board', board: board() });
        dragTo(w, cardEl(w, 'uam/feat1'), columnEl(w, 'release:tom_uam@1.2.0'));
        assert.deepEqual(posted.at(-1), { type: 'move', key: 'uam/feat1', todo: 'uam/feat1', from: 'candidates', to: 'release:tom_uam@1.2.0', asks: false });
        dragTo(w, cardEl(w, 'uam/own2'), columnEl(w, 'candidates'));
        assert.deepEqual(posted.at(-1), { type: 'move', key: 'uam/own2', todo: 'uam/own2', from: 'release:tom_uam@1.2.0', to: 'candidates', asks: true });
        const before = posted.length;
        dragTo(w, cardEl(w, 'uam/feat2'), columnEl(w, 'release:tom_uam@1.2.0'));
        assert.equal(posted.length, before, 'a refused move posts nothing');
        assert.equal(cardEl(w, 'uam/feat2').querySelector('.refused').textContent, 'Not moved: it is blocked by core/k2.');
        dragTo(w, cardEl(w, 'uam/feat1'), columnEl(w, 'candidates'));
        assert.equal(posted.length, before, 'a drop on its own column does nothing');
    });

    test('RPD-3: the host\'s refusal on its card', () => {
        const { w } = setup();
        send(w, { type: 'board', board: board(), refused: { key: 'uam/own1', reason: 'the PRM moved since it was read' } });
        assert.equal(cardEl(w, 'uam/own1').querySelector('.refused').textContent, 'Not moved: the PRM moved since it was read');
        send(w, { type: 'board', board: board() });
        assert.equal(cardEl(w, 'uam/own1').querySelector('.refused'), null);
        send(w, { type: 'board', board: board(), selected: 'uam/own1' });
        assert.deepEqual([...w.document.querySelectorAll('.card.selected')].map((c: Win) => c.dataset.key), ['uam/own1'], 'the candidate INCOMING REQUESTS opened is selected');
        send(w, { type: 'empty', text: 'Quest uam has no product.' });
        assert.match(w.document.getElementById('root').textContent, /no product/);
    });

    test('RPD-4: the buttons and the filters', () => {
        const { w, posted } = setup();
        send(w, { type: 'board', board: board(['tom_uam', 'tom_uam_web']) });
        cardEl(w, 'uam/own1').querySelector('button.reveal').click();
        assert.deepEqual(posted.at(-1), { type: 'reveal', todo: 'uam/own1' });
        w.document.querySelector('button.confirm').click();
        assert.deepEqual(posted.at(-1), { type: 'confirm', release: 'tom_uam@1.2.0' });
        w.document.querySelector('button.abandon').click();
        assert.deepEqual(posted.at(-1), { type: 'abandon', release: 'tom_uam@1.3.0' });
        w.document.getElementById('newRelease').click();
        assert.deepEqual(posted.at(-1), { type: 'newRelease' });
        w.document.getElementById('syncSpec').click();
        assert.deepEqual(posted.at(-1), { type: 'syncSpec' });
        const product = w.document.getElementById('product');
        product.value = 'tom_uam_web';
        product.dispatchEvent(new w.Event('change', { bubbles: true }));
        assert.deepEqual(posted.at(-1), { type: 'selectProduct', product: 'tom_uam_web' });
        const category = w.document.querySelector('select[data-filter="category"]');
        category.value = 'C';
        category.dispatchEvent(new w.Event('change', { bubbles: true }));
        assert.deepEqual([...w.document.querySelectorAll('.column[data-col="candidates"] .card')].map((c: Win) => c.dataset.key), ['uam/feat1', 'uam/feat2']);
        const blocked = w.document.querySelector('select[data-filter="blocked"]');
        blocked.value = 'blocked';
        blocked.dispatchEvent(new w.Event('change', { bubbles: true }));
        assert.deepEqual([...w.document.querySelectorAll('.column[data-col="candidates"] .card')].map((c: Win) => c.dataset.key), ['uam/feat2']);
        assert.equal(cardEl(w, 'uam/own2').dataset.col, 'release:tom_uam@1.2.0', 'the filters leave the release columns alone');
    });
});
