/**
 * The Package guidelines tab of the Aspect Guidelines editor (07_cex6; media/aspectSectionEditor/). DOM.
 *
 *   PTYT-1 the tabs switch the panes; the types grouped by language, the workspace's first, a custom nature marked;
 *         *Show all known types* adds the types only buildkit knows
 *   PTYT-2 a type's text saved with its button, its project count listing its projects, its aspect picker writing the
 *         package-types level
 *   PTYT-3 the aspect form's Package-bound checkbox goes with Save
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

const DATA = {
    type: 'data',
    sections: [{ id: 'dart', name: 'Dart', label: 'Dart', placement: 'system', defaultOption: 'packages', packageBound: true, options: [{ name: 'packages', text: 'P' }, { name: 'flutter', text: 'F' }], problems: [] }],
    layers: [],
    packageTypes: {
        listed: true,
        catalogue: { sections: [{ id: 'dart', name: 'Dart', label: 'Dart', defaultOption: 'packages', options: ['packages', 'flutter'] }] },
        groups: [
            { language: 'dart', rows: [
                { type: 'dart', label: 'Dart', language: 'dart', inWorkspace: true, custom: false, projects: ['app', 'lib'], text: '', aspects: { dart: 'packages' }, known: false },
                { type: 'tom-flutter', label: 'tom-flutter', language: 'dart', inWorkspace: true, custom: true, projects: ['app'], text: 'Widgets.', aspects: {}, known: false },
            ] },
            { language: 'rust', rows: [{ type: 'rust', label: 'rust', language: 'rust', inWorkspace: false, custom: false, projects: [], text: '', aspects: {}, known: true }] },
        ],
    },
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

describe('the Package guidelines tab', () => {
    test('PTYT-1: tabs, groups, all known types', (t) => {
        const { w } = page(t);
        const doc = w.document;
        assert.equal(doc.getElementById('packagesPane').hidden, true);
        doc.getElementById('tabPackages').click();
        assert.equal(doc.getElementById('packagesPane').hidden, false);
        assert.equal(doc.getElementById('aspectsPane').hidden, true);
        const types = (): string[] => [...doc.querySelectorAll('.pkg-row')].map((r: Win) => r.dataset.type);
        assert.deepEqual(types(), ['dart', 'tom-flutter'], 'the known-only types hidden');
        assert.equal(doc.querySelector('.pkg-row[data-type="tom-flutter"] .pkg-badge').textContent, 'custom');
        assert.equal(doc.querySelector('.pkg-row[data-type="dart"] .pkg-count').textContent, '2 projects');
        const all = doc.getElementById('pkgShowAll');
        all.checked = true;
        all.dispatchEvent(new w.Event('change'));
        assert.deepEqual(types(), ['dart', 'tom-flutter', 'rust']);
        assert.deepEqual([...doc.querySelectorAll('.pkg-group h3')].map((h: Win) => h.textContent), ['dart', 'rust']);
        assert.equal(doc.querySelector('.pkg-row[data-type="rust"] .pkg-count').disabled, true);
    });

    test('PTYT-2: text, projects, aspect choices', (t) => {
        const { w, posted } = page(t);
        const doc = w.document;
        doc.getElementById('tabPackages').click();
        const row = doc.querySelector('.pkg-row[data-type="tom-flutter"]');
        const save = row.querySelector('.pkg-save');
        assert.equal(save.disabled, true, 'unchanged');
        const area = row.querySelector('.pkg-text');
        area.value = 'Widgets and themes.';
        area.dispatchEvent(new w.Event('input'));
        assert.equal(save.disabled, false);
        save.click();
        row.querySelector('.pkg-count').click();
        doc.querySelector('.pkg-row[data-type="dart"] [data-type-aspects]').click();
        w.document.querySelector('.tom-aspect-option[data-section="dart"][data-choice="flutter"]').click();
        const mine = posted.filter((m) => String(m.type).startsWith('packageType'));
        assert.deepEqual(mine, [
            { type: 'packageTypeText', packageType: 'tom-flutter', text: 'Widgets and themes.' },
            { type: 'packageTypeProjects', packageType: 'tom-flutter' },
            { type: 'packageTypeAspect', packageType: 'dart', language: 'dart', section: 'dart', value: ['packages', 'flutter'] },
        ]);
        assert.match(doc.querySelector('.pkg-row[data-type="dart"] .pkg-aspects').textContent, /dart: packages/);
    });

    test('PTYT-3: the Package-bound checkbox', (t) => {
        const { w, posted } = page(t);
        const box = w.document.getElementById('secPackageBound');
        assert.equal(box.checked, true);
        box.checked = false;
        box.dispatchEvent(new w.Event('change'));
        w.document.getElementById('btnSave').click();
        const save = posted.find((m) => m.type === 'save') as { section: Record<string, unknown> };
        assert.equal(save.section.packageBound, undefined, 'unchecked: not sent');
        box.checked = true;
        box.dispatchEvent(new w.Event('change'));
        w.document.getElementById('btnSave').click();
        assert.equal((posted.filter((m) => m.type === 'save').at(-1) as { section: Record<string, unknown> }).section.packageBound, true);
    });
});
