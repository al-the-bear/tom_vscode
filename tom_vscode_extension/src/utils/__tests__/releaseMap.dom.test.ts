/**
 * The WORKSPACE RELEASE MAP page (release_cycles 10_rcy8; media/releaseMap/) in JSDOM, fed with the map
 * utils/releaseMap.ts builds from the stubbed scenario.
 *
 *   RMD-1 the drawing: a node per release in its column, external and quest nodes marked, the cycle's nodes marked;
 *         edges coloured by state, the cycle's thicker, the broken one marked; the cycle and the deadline conflict named
 *   RMD-2 the clicks: a node posts openNode, an edge (in the drawing and in the table) posts openEdge
 *   RMD-3 the filters: Planned releases and the quest post options; the product dims the other products' nodes;
 *         ↻ posts refresh; no release in work, and no release view: said
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { buildReleaseMap } from '../releaseMap';
import { scenario } from './_releaseMapFixture';

const ROOT = join(__dirname, '..', '..', '..');
const asset = (file: string): string => readFileSync(join(ROOT, 'media', 'releaseMap', file), 'utf-8');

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
const send = (w: Win, data: unknown): void => { w.dispatchEvent(new w.MessageEvent('message', { data: JSON.parse(JSON.stringify(data)) })); };
const q = (w: Win, sel: string): Win => w.document.querySelector(sel);
const all = (w: Win, sel: string): Win[] => [...w.document.querySelectorAll(sel)];
const click = (w: Win, el: Win): void => { el.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); };

function shown(o: { includePlanned?: boolean; quest?: string } = {}): { w: Win; posted: Array<Record<string, unknown>> } {
    const v = setup();
    send(v.w, { type: 'map', map: buildReleaseMap(scenario(), o), options: { includePlanned: !!o.includePlanned, ...(o.quest ? { quest: o.quest } : {}) }, quests: ['core', 'q'] });
    return v;
}

describe('the WORKSPACE RELEASE MAP page (10_rcy8)', () => {
    test('RMD-1: the drawing', () => {
        const { w, posted } = shown();
        assert.deepEqual(posted, [{ type: 'ready' }]);
        const nodes = all(w, 'g.node');
        assert.deepEqual(nodes.map((n) => n.getAttribute('data-id')).sort(), ['app@1.3.1', 'app@1.5.0', 'core@2.4.0', 'quest:core', 'quest:uam']);
        assert.ok(q(w, 'g.node[data-id="app@1.3.1"]').classList.contains('external'));
        assert.ok(q(w, 'g.node[data-id="quest:uam"]').classList.contains('quest'));
        assert.ok(q(w, 'g.node[data-id="app@1.5.0"]').classList.contains('onCycle'));
        assert.equal(q(w, 'g.node[data-id="app@1.5.0"] circle').getAttribute('class'), 'light-waiting');
        const edge = (id: string): Win => q(w, `path.edge:not(.hit)[data-id="${id}"]`);
        assert.ok(edge('app@1.5.0#DEP-1').classList.contains('state-atRisk'));
        assert.ok(edge('app@1.5.0#DEP-1').classList.contains('cycle'));
        assert.ok(edge('app@1.5.0#DEP-2').classList.contains('state-agreed'));
        assert.ok(edge('app@1.5.0#DEP-3').classList.contains('state-refused'));
        assert.ok(edge('core@2.4.0#DEP-1').classList.contains('broken'));
        assert.ok(edge('app@1.5.0#partner:core').classList.contains('kind-partner'));
        assert.match(q(w, '.warn.cycle').textContent, /Cycle: app@1\.5\.0 → core@2\.4\.0/);
        assert.match(q(w, '.warn.deadline').textContent, /app@1\.5\.0 needs core@2\.4\.0 by 2027-03-15, planned 2027-06-01/);
        assert.equal(all(w, 'table.edges tr.edge-row').length, 7);
    });

    test('RMD-2: the clicks', () => {
        const { w, posted } = shown();
        click(w, q(w, 'g.node[data-id="core@2.4.0"] rect'));
        assert.deepEqual(posted.at(-1), { type: 'openNode', id: 'core@2.4.0' });
        click(w, q(w, 'path.edge.hit[data-id="app@1.5.0#DEP-1"]'));
        assert.deepEqual(posted.at(-1), { type: 'openEdge', id: 'app@1.5.0#DEP-1' });
        click(w, q(w, 'tr.edge-row[data-id="app@1.5.0#partner:core"] td'));
        assert.deepEqual(posted.at(-1), { type: 'openEdge', id: 'app@1.5.0#partner:core' });
    });

    test('RMD-3: the filters', () => {
        const { w, posted } = shown();
        const planned = q(w, 'input.planned');
        planned.checked = true;
        planned.dispatchEvent(new w.Event('change', { bubbles: true }));
        assert.deepEqual(posted.at(-1), { type: 'options', includePlanned: true, quest: '' });
        const quest = q(w, 'select.quest');
        quest.value = 'core';
        quest.dispatchEvent(new w.Event('change', { bubbles: true }));
        assert.deepEqual(posted.at(-1), { type: 'options', includePlanned: true, quest: 'core' });
        const prod = q(w, 'select.product');
        prod.value = 'core';
        prod.dispatchEvent(new w.Event('change', { bubbles: true }));
        assert.ok(q(w, 'g.node[data-id="app@1.5.0"]').classList.contains('hidden'), 'another product dimmed');
        assert.ok(!q(w, 'g.node[data-id="core@2.4.0"]').classList.contains('hidden'));
        assert.equal(q(w, 'select.product').value, 'core', 'kept across the redraw');
        click(w, q(w, 'button.refresh'));
        assert.deepEqual(posted.at(-1), { type: 'refresh' });
        const none = setup();
        send(none.w, { type: 'map', map: { nodes: [], edges: [], cycles: [], deadlineConflicts: [], quests: [], products: [], columns: 0 }, options: { includePlanned: false, quest: 'uam' }, quests: ['uam'] });
        assert.match(none.w.document.body.textContent, /No release in work in quest uam\./);
        const empty = setup();
        send(empty.w, { type: 'empty', text: 'This window has no Tom root or no _ai: there are no releases to map.' });
        assert.match(empty.w.document.body.textContent, /no releases to map/);
    });
});
