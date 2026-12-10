/**
 * Collapsing items in the Prompt Queue editor (pefix4; media/queueEditor/main.js toggleDetails / collapseAll /
 * expandAll, media/shared/queueEntryRenderFunctions.js renderEntry and renderGroupMembers).
 *
 *   QC-1 the triangle collapses one item (its details hidden, the chevron turned, the host told) and expands it
 *        again; the collapsed state survives a state push from the host, keyed by item id
 *   QC-2 Collapse all collapses every item of the tab, a walk too: its member list becomes one summary line
 *        (sent, the member being sent, how many are to come); a state push keeps it; Expand all opens them all
 *   QC-3 the ids the host remembers as collapsed (`collapsedIds`) start collapsed
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

const media = (...parts: string[]): string => readFileSync(join(__dirname, '..', '..', '..', 'media', ...parts), 'utf-8');

function editor(t: { after(fn: () => void): void }, items: unknown[], collapsedIds: string[] = []): { w: Win; posted: Win[] } {
    const html = media('queueEditor', 'index.html').replace(/<script[\s\S]*?<\/script>/g, '');
    const dom = new JSDOM(html, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    const posted: Win[] = [];
    w.acquireVsCodeApi = () => ({ postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))), setState: () => undefined, getState: () => ({}) });
    w.__INIT__ = {
        state: { items, autoSend: false, processRuns: ['default'], currentRun: 'default', collapsedIds },
        queueDefaultPickerHtml: '<select id="queueDefault-transport-profile"></select>',
        addFormPickerHtml: '<select id="addForm-transport-profile"></select>',
    };
    w.eval([media('shared', 'queueEntryUtils.js'), media('shared', 'queueEntryRenderFunctions.js'), media('shared', 'queueEntryMessageHandlers.js'), media('queueEditor', 'main.js')].join('\n;\n'));
    return { w, posted };
}

const base = { type: 'normal', template: '(None)', createdAt: '2026-11-19T10:00:00.000Z', run: 'default' };
const A = { ...base, id: 'a', status: 'pending', originalText: 'prompt A', expandedText: 'prompt A' };
const B = { ...base, id: 'b', status: 'staged', originalText: 'prompt B', expandedText: 'prompt B' };
const WALK = {
    ...base, id: 'g', status: 'sending', originalText: 'walk', expandedText: 'walk', repeatCount: 'group:q1/grp1',
    groupMembers: [
        { id: 'm1', status: 'completed', marker: 'sent', outcome: 'completed' },
        { id: 'm2', status: 'in-progress', marker: 'sending' },
        { id: 'm3', status: 'not-started', marker: 'todo', checked: true },
        { id: 'm4', status: 'not-started', marker: 'todo', checked: false },
    ],
};

const itemEl = (w: Win, id: string): Win => w.document.querySelector(`.queue-item[data-qid="${id}"]`);
const collapsed = (w: Win, id: string): boolean => !!itemEl(w, id).querySelector(':scope > .details-hidden');
const triangle = (w: Win, id: string): Win => itemEl(w, id).querySelector('[onclick^="toggleDetails"]');
const click = (w: Win, el: Win): void => { w.eval(el.getAttribute('onclick')); };
/** A state push from the host, as sendState posts it (the items changed). */
const pushState = (w: Win, items: unknown[]): void => {
    w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'state', items, autoSend: false, processRuns: ['default'], currentRun: 'default' } }));
};

describe('collapsing queue items', () => {
    test('QUCO-1: the triangle, and a state push', (t) => {
        const { w, posted } = editor(t, [A, B]);
        assert.equal(collapsed(w, 'a'), false);
        click(w, triangle(w, 'a'));
        assert.equal(collapsed(w, 'a'), true, 'collapsed');
        assert.match(triangle(w, 'a').className, /codicon-chevron-right/);
        assert.equal(collapsed(w, 'b'), false, 'the other item stays open');
        assert.deepEqual(posted.filter((m) => m.type === 'setDetailsExpanded'), [{ type: 'setDetailsExpanded', id: 'a', expanded: false }]);
        pushState(w, [{ ...A, originalText: 'prompt A changed' }, B]);
        assert.match(itemEl(w, 'a').textContent, /prompt A changed/, 'the push was rendered');
        assert.equal(collapsed(w, 'a'), true, 'still collapsed after the state push');
        click(w, triangle(w, 'a'));
        assert.equal(collapsed(w, 'a'), false, 'expanded again');
        assert.match(triangle(w, 'a').className, /codicon-chevron-down/);
    });

    test('QUCO-2: Collapse all and Expand all, a walk included', (t) => {
        const { w, posted } = editor(t, [A, B, WALK]);
        assert.ok(itemEl(w, 'g').querySelector('.gm-row'), 'the walk lists its members while expanded');
        w.eval('collapseAll()');
        for (const id of ['a', 'b', 'g']) { assert.equal(collapsed(w, id), true, `${id} collapsed`); }
        assert.equal(itemEl(w, 'g').querySelector('.gm-row'), null, 'no member rows while collapsed');
        assert.equal(itemEl(w, 'g').querySelector('.gm-collapsed').textContent, 'Members (4): 1 sent, → m2, 1 to come');
        assert.deepEqual(posted.filter((m) => m.type === 'setAllDetailsExpanded'), [{ type: 'setAllDetailsExpanded', ids: ['a', 'b', 'g'], expanded: false }]);
        pushState(w, [A, B, WALK]);
        for (const id of ['a', 'b', 'g']) { assert.equal(collapsed(w, id), true, `${id} stays collapsed after a state push`); }
        w.eval('expandAll()');
        for (const id of ['a', 'b', 'g']) { assert.equal(collapsed(w, id), false, `${id} expanded`); }
        assert.equal(itemEl(w, 'g').querySelectorAll('.gm-row').length, 4, 'the member list is back');
    });

    test('QUCO-3: the remembered collapsed ids', (t) => {
        const { w } = editor(t, [A, B], ['b']);
        assert.equal(collapsed(w, 'a'), false);
        assert.equal(collapsed(w, 'b'), true);
    });
});
