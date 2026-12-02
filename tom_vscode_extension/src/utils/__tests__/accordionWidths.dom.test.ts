/**
 * The bottom-panel accordion's widths (vscimpb153; media/shared/accordion.css, media/shared/accordionLayout.js, the
 * generic accordion panel media/accordionPanel/main.js and the @CHAT panel media/chatPanel/main.js), the generic panel
 * run in a JSDOM as handlers/accordionPanel.ts builds its script.
 *
 * JSDOM has no layout, so the widths are computed from the flex rule the sections carry — the CSS's `flex: 1 1 0`
 * for an open section, a drag's inline flex-grow, 18 px for a closed one, 4 px a handle — the way a browser shares a
 * row whose items have a zero basis.
 *
 *   AW-1 the CSS: an open section has a zero basis and a 120 px floor (its content claims no width)
 *   AW-2 two, three and four open sections get equal widths, whatever their content's width; closing one returns
 *        the others to equal shares
 *   AW-3 a drag on a handle moves width between its two sections only (the others keep theirs), never below 120 px;
 *        a re-render with the same open set keeps it; opening or closing a section resets every share
 *   AW-4 one copy: the generic panel inlines the shared script; the @CHAT panel loads it before its main.js and carries
 *        no resize code of its own; both reset the shares when the set of open sections changes
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { getAccordionScript } = require('../../handlers/accordionPanel.js') as typeof import('../../handlers/accordionPanel');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { setExtensionPath } = require('../../handlers/handler_shared.js') as typeof import('../../handlers/handler_shared');

const ROOT = join(__dirname, '..', '..', '..');
setExtensionPath(ROOT);
const read = (...p: string[]): string => readFileSync(join(ROOT, ...p), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

const PANEL_WIDTH = 1200;
const SECTIONS = [
    { id: 'a', icon: 'note', title: 'A', content: '<pre>' + 'x'.repeat(5000) + '</pre>' },
    { id: 'b', icon: 'note', title: 'B', content: '<span>short</span>' },
    { id: 'c', icon: 'note', title: 'C', content: '<table><tr>' + '<td>wide cell</td>'.repeat(200) + '</tr></table>' },
    { id: 'd', icon: 'note', title: 'D', content: '' },
    { id: 'e', icon: 'note', title: 'E', content: '<p>closed one</p>' },
];

function panel(t: { after(fn: () => void): void }): Win {
    const dom = new JSDOM('<!DOCTYPE html><body><div id="container" class="accordion-container"></div></body>', { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    let saved: unknown;
    w.acquireVsCodeApi = () => ({ postMessage: () => undefined, getState: () => saved, setState: (s: unknown) => { saved = s; } });
    w.eval(getAccordionScript(SECTIONS as never, 'a'));
    return w;
}

/** The flex-grow a section has: its inline one after a drag, else the CSS's 1 for an open section. */
function grow(el: Win): number {
    const g = parseFloat(el.style.flexGrow);
    return Number.isFinite(g) && g > 0 ? g : 1;
}

/** The widths the open sections get, by id: the row minus the closed sections and the handles, shared by flex-grow. */
function widths(w: Win): Record<string, number> {
    const doc = w.document;
    const open = [...doc.querySelectorAll('.accordion-section.expanded')] as Win[];
    const closed = doc.querySelectorAll('.accordion-section.collapsed').length;
    const handles = doc.querySelectorAll('.resize-handle').length;
    const free = PANEL_WIDTH - closed * 18 - handles * 4;
    const sum = open.reduce((n, el) => n + grow(el), 0);
    return Object.fromEntries(open.map((el) => [el.getAttribute('data-section'), Math.round(free * grow(el) / sum)]));
}
const allEqual = (ws: Record<string, number>): boolean => new Set(Object.values(ws)).size === 1;
const section = (w: Win, id: string): Win => w.document.querySelector(`[data-section="${id}"]`);
const pin = (w: Win, id: string): void => { section(w, id).querySelector('[data-pin]').click(); };
const toggle = (w: Win, id: string): void => { section(w, id).querySelector('.accordion-section.expanded > .header-expanded, .accordion-section.collapsed > .header-collapsed').click(); };

describe('the accordion\'s open sections share the width equally', () => {
    test('AW-1: the CSS', () => {
        const css = read('media', 'shared', 'accordion.css');
        assert.match(css, /\.accordion-section\.expanded \{ flex: 1 1 0; min-width: 120px; \}/);
        assert.doesNotMatch(css, /\.accordion-section\.expanded \{[^}]*1 1 auto/);
    });

    test('AW-2: two, three, four open; closing one', (t) => {
        const w = panel(t);
        assert.deepEqual(Object.keys(widths(w)), ['a'], 'one open at first');
        pin(w, 'a');
        toggle(w, 'b');
        assert.equal(Object.keys(widths(w)).length, 2);
        assert.ok(allEqual(widths(w)), `two: ${JSON.stringify(widths(w))}`);
        pin(w, 'b');
        toggle(w, 'c');
        assert.equal(Object.keys(widths(w)).length, 3);
        assert.ok(allEqual(widths(w)), `three: ${JSON.stringify(widths(w))}`);
        pin(w, 'c');
        toggle(w, 'd');
        assert.equal(Object.keys(widths(w)).length, 4);
        assert.ok(allEqual(widths(w)), `four, the wide and the empty content alike: ${JSON.stringify(widths(w))}`);
        // Close c (unpin, then its header): the three others share equally again.
        pin(w, 'c');
        toggle(w, 'c');
        assert.deepEqual(Object.keys(widths(w)).sort(), ['a', 'b', 'd']);
        assert.ok(allEqual(widths(w)), `three after closing one: ${JSON.stringify(widths(w))}`);
    });

    test('AW-3: a drag, kept until the open set changes', (t) => {
        const w = panel(t);
        pin(w, 'a');
        toggle(w, 'b');
        pin(w, 'b');
        toggle(w, 'c');
        pin(w, 'c');
        const before = widths(w);
        const share = before.a;
        for (const id of ['a', 'b', 'c']) { Object.defineProperty(section(w, id), 'offsetWidth', { configurable: true, get: () => share }); }
        const handle = w.document.querySelector('.resize-handle[data-resize-left="a"]');
        assert.equal(handle.getAttribute('data-resize-right'), 'b');
        handle.dispatchEvent(new w.MouseEvent('mousedown', { clientX: 500, bubbles: true }));
        w.document.dispatchEvent(new w.MouseEvent('mousemove', { clientX: 600, bubbles: true }));
        w.document.dispatchEvent(new w.MouseEvent('mouseup', { bubbles: true }));
        const after = widths(w);
        assert.equal(after.a, share + 100, 'the left one grows by the drag');
        assert.equal(after.b, share - 100, 'its neighbour gives it up');
        assert.equal(after.c, before.c, 'the third keeps its share');
        // Far past the neighbour: it keeps 120 px.
        handle.dispatchEvent(new w.MouseEvent('mousedown', { clientX: 500, bubbles: true }));
        w.document.dispatchEvent(new w.MouseEvent('mousemove', { clientX: 5000, bubbles: true }));
        w.document.dispatchEvent(new w.MouseEvent('mouseup', { bubbles: true }));
        assert.equal(widths(w).b, 120, 'never narrower than 120 px');
        // The same open set (a pin of an open section): the drag stays.
        pin(w, 'c');
        pin(w, 'c');
        assert.equal(widths(w).b, 120);
        // Another section opens: every share is equal again.
        toggle(w, 'd');
        assert.ok(allEqual(widths(w)), `after opening one: ${JSON.stringify(widths(w))}`);
        for (const id of ['a', 'b', 'c', 'd']) { assert.equal(section(w, id).style.flex, '', `${id}: no inline flex`); }
    });

    test('AW-4: one copy for both accordions', () => {
        const generic = getAccordionScript(SECTIONS as never, 'a');
        assert.ok(generic.indexOf('function accordionStartResize') >= 0 && generic.indexOf('function accordionStartResize') < generic.indexOf('function render()'), 'the generic panel inlines the shared script first');
        const html = read('media', 'chatPanel', 'index.html');
        assert.ok(html.indexOf('{{sharedUri}}/accordionLayout.js') >= 0 && html.indexOf('{{sharedUri}}/accordionLayout.js') < html.indexOf('{{baseUri}}/main.js'), 'the @CHAT panel loads it before its main.js');
        for (const file of [['media', 'chatPanel', 'main.js'], ['media', 'accordionPanel', 'main.js']]) {
            const src = read(...file);
            assert.doesNotMatch(src, /function startResize|style\.flex = '0 0 '/, `${file.join('/')}: no resize code of its own`);
            assert.match(src, /if \(openKey !== _openKey\) \{ accordionResetShares\(container\); \}/, `${file.join('/')}: resets on a change of the open set`);
            assert.match(src, /accordionUpdateResizeHandles\(document\.getElementById\('container'\), expandedIds\);/);
        }
    });
});
