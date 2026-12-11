/**
 * The System aspects tab of the Aspect Guidelines editor and the choice descriptions (07_cex7;
 * media/aspectSectionEditor/, media/shared/aspectPicker.js). DOM.
 *
 *   SAT-1 the Aspects tab shows neither group; the System aspects tab shows *Set by the extension* and *Standard
 *         options* with their aspects
 *   SAT-2 an extension-set aspect's form: its choices fixed (names read-only, no Add / Delete, no rename or delete of
 *         the aspect); a description edited goes with Save
 *   SAT-3 a choice's description in the picker's hover help
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

const ROOT = join(__dirname, '..', '..', '..');
const read = (...p: string[]): string => readFileSync(join(ROOT, ...p), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

const section = (id: string, extra: Record<string, unknown> = {}) => ({
    id, name: id, label: id, placement: 'system', defaultOption: '', problems: [],
    options: [{ name: 'on', text: 'T', mode: 'own', ownText: 'T', description: `${id} on` }], ...extra,
});
const DATA = {
    type: 'data', layers: [], packageTypes: { groups: [] },
    sections: [
        section('commit', { systemGroup: 'standard' }),
        section('dart'),
        section('leases', { systemGroup: 'extension', extensionSet: true }),
        section('night_mode'),
    ],
};

function page(t: { after(fn: () => void): void }): { w: Win; posted: Array<Record<string, unknown>> } {
    const body = read('media', 'aspectSectionEditor', 'index.html').split(/<body[^>]*>/)[1].split('<script')[0];
    const dom = new JSDOM(`<!DOCTYPE html><body>${body}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    const posted: Array<Record<string, unknown>> = [];
    let state: unknown;
    w.__INIT__ = {};
    w.acquireVsCodeApi = () => ({ postMessage: (m: Record<string, unknown>) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => state, setState: (s: unknown) => { state = s; } });
    w.eval(read('media', 'shared', 'aspectPicker.js'));
    w.eval(read('media', 'aspectSectionEditor', 'main.js'));
    w.dispatchEvent(new w.MessageEvent('message', { data: DATA }));
    return { w, posted };
}

const items = (w: Win): string[] => [...w.document.querySelectorAll('#sectionList li')].map((li: Win) => li.dataset.id ? li.dataset.id : `[${li.textContent}]`);

describe('the System aspects tab', () => {
    test('SAT-1: the groups', (t) => {
        const { w } = page(t);
        assert.deepEqual(items(w), ['dart', 'night_mode'], 'the Aspects tab: neither group');
        w.document.getElementById('tabSystem').click();
        assert.deepEqual(items(w), ['[Set by the extension]', 'leases', '[Standard options]', 'commit']);
        assert.equal(w.document.getElementById('aspectsPane').hidden, false);
        assert.equal(w.document.getElementById('btnAdd').disabled, true, 'no new aspect among the system aspects');
    });

    test('SAT-2: an extension-set aspect\'s form', (t) => {
        const { w, posted } = page(t);
        const doc = w.document;
        doc.getElementById('tabSystem').click();
        doc.querySelector('#sectionList li[data-id="leases"]').click();
        assert.equal(doc.querySelector('.opt-name').readOnly, true);
        assert.equal(doc.querySelector('.opt-delete').disabled, true);
        assert.equal(doc.getElementById('btnAddOption').disabled, true);
        assert.equal(doc.getElementById('btnRename').disabled, true);
        assert.equal(doc.getElementById('btnDelete').disabled, true);
        const desc = doc.querySelector('.opt-desc');
        assert.equal(desc.value, 'leases on');
        desc.value = 'Set when leases are on.';
        desc.dispatchEvent(new w.Event('input'));
        doc.getElementById('btnSave').click();
        const save = posted.find((m) => m.type === 'save') as { section: { id: string; options: Array<{ description?: string }> } };
        assert.equal(save.section.id, 'leases');
        assert.equal(save.section.options[0].description, 'Set when leases are on.');
        doc.querySelector('#sectionList li[data-id="commit"]').click();
        assert.equal(doc.querySelector('.opt-name').readOnly, false, 'a standard option is edited freely');
        assert.equal(doc.getElementById('btnRename').disabled, false);
    });

    test('SAT-3: the description in the picker', (t) => {
        const { w } = page(t);
        const P = w.TomAspectPicker;
        const v = P.view({ sections: [{ id: 'commit', name: 'Commit', label: 'Commit', options: ['per-todo', 'none'], descriptions: { none: 'Never commit.' } }] }, {}, 'todo');
        P.open(w.document.createElement('button'), v, { title: 't', onChoose: () => undefined });
        assert.equal(w.document.querySelector('.tom-aspect-option[data-choice="none"]').getAttribute('title'), 'Never commit.');
        assert.equal(w.document.querySelector('.tom-aspect-option[data-choice="per-todo"]').getAttribute('title'), null);
    });
});
