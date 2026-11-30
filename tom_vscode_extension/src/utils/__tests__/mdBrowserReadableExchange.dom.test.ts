/**
 * MD Browser: Export and Import of a readable rendition (capability `readableExchange`), in a JSDOM running the
 * real webview script (media/markdownBrowser/main.js + blocks.js + marked).
 *
 *   RE-1 the buttons: shown for a TomSpecs document (`*.tomspecs.md`, `*.tomspecs.yaml`), hidden for another file
 *   RE-2 the Export dialog: opens with the stakeholder preset (every kind dropped, deep headings as divs, PDF);
 *        Export posts `readableExport` with those switches; *Everything* keeps every kind; a kind set to unmark or
 *        appendix goes into that list; Cancel posts nothing
 *   RE-3 Import posts `readableImport`; the host's preview lists the conflicts, refusals, PLACED pieces and merged
 *        values (a stale copy says so); Apply is offered only with `canApply` and posts `readableImportApply` with
 *        the preview's token
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

const ROOT = join(__dirname, '..', '..', '..');
const asset = (file: string): string => readFileSync(join(ROOT, 'media', 'markdownBrowser', file), 'utf-8');
const MARKED = readFileSync(join(ROOT, 'node_modules', 'marked', 'lib', 'marked.umd.js'), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function setup(): { w: Win; posted: Win[] } {
    const body = asset('index.html').split('<body>')[1].split('<script')[0].replace(/\{\{[a-zA-Z]+\}\}/g, '');
    const dom = new JSDOM(`<!DOCTYPE html><head><style>${asset('style.css')}</style></head><body>${body}</body>`, { runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window as Win;
    const posted: Win[] = [];
    w.acquireVsCodeApi = () => ({ postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))), setState: () => undefined });
    w.HTMLElement.prototype.scrollIntoView = function scrollIntoView() { /* JSDOM has none */ };
    w.eval(MARKED);
    w.eval(readFileSync(join(ROOT, 'media', 'shared', 'mdQuestions.js'), 'utf-8'));
    w.eval(asset('blocks.js'));
    w.eval(asset('teamReview.js'));
    w.eval(asset('main.js'));
    return { w, posted };
}
const show = (w: Win, filePath: string): void => {
    w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'mdContent', content: '# Doc\n\nText.\n', filePath, crlf: false } }));
};
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const click = (w: Win, el: Win): void => { el.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true })); };
const $ = (w: Win, sel: string): Win => w.document.querySelector(sel);
const ALL = ['provenance', 'trace', 'editorial', 'aside', 'linked', 'derived', 'comments'];

describe('MD Browser: Export / Import of a readable rendition', () => {
    test('RE-1: the buttons, for TomSpecs documents only', async () => {
        const { w } = setup();
        show(w, '/ws/tom_uam.qap.tomspecs.md');
        await sleep(10);
        assert.equal($(w, '#readableExchange').hidden, false);
        show(w, '/ws/notes.md');
        await sleep(10);
        assert.equal($(w, '#readableExchange').hidden, true);
        show(w, '/ws/tom_uam.qap.tomspecs.yaml');
        await sleep(10);
        assert.equal($(w, '#readableExchange').hidden, false);
    });

    test('RE-2: the Export dialog', async () => {
        const { w, posted } = setup();
        show(w, '/ws/tom_uam.qap.tomspecs.md');
        await sleep(10);
        click(w, $(w, '#exportBtn'));
        assert.equal($(w, '#exchangeDialog').hidden, false);
        assert.deepEqual([...w.document.querySelectorAll('#exchangeDialog select[data-kind]')].map((s: Win) => [s.dataset.kind, s.value]), ALL.map((k) => [k, 'drop']));
        assert.equal($(w, '#xHeadingDivs').checked, true);
        assert.equal($(w, 'input[name="xFormat"]:checked').value, 'pdf');
        click(w, $(w, '[data-exchange="export"]'));
        assert.equal($(w, '#exchangeDialog').hidden, true);
        assert.deepEqual(posted.filter((m) => m.type === 'readableExport'), [{
            type: 'readableExport', filePath: '/ws/tom_uam.qap.tomspecs.md', drop: ALL, unmark: [], appendix: [], appendixReferences: false, headingDivs: true, format: 'pdf',
        }]);

        click(w, $(w, '#exportBtn'));
        click(w, $(w, '[data-preset="full"]'));
        $(w, 'select[data-kind="editorial"]').value = 'unmark';
        $(w, 'select[data-kind="provenance"]').value = 'appendix';
        $(w, '#xAppendixRefs').checked = true;
        $(w, 'input[name="xFormat"][value="html"]').checked = true;
        click(w, $(w, '[data-exchange="export"]'));
        const second = posted.filter((m) => m.type === 'readableExport')[1];
        assert.deepEqual([second.drop, second.unmark, second.appendix, second.appendixReferences, second.headingDivs, second.format], [[], ['editorial'], ['provenance'], true, false, 'html']);

        click(w, $(w, '#exportBtn'));
        click(w, $(w, '[data-exchange="cancel"]'));
        assert.equal(posted.filter((m) => m.type === 'readableExport').length, 2, 'Cancel posts nothing');
    });

    test('RE-3: Import, its preview and Apply', async () => {
        const { w, posted } = setup();
        show(w, '/ws/tom_uam.qap.tomspecs.md');
        await sleep(10);
        click(w, $(w, '#importBtn'));
        assert.deepEqual(posted.filter((m) => m.type === 'readableImport'), [{ type: 'readableImport', filePath: '/ws/tom_uam.qap.tomspecs.md' }]);
        const preview = (p: Win, token = 't-1'): void => { w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'readableImportPreview', token, source: 'qap.readable.md', preview: p } })); };
        preview({
            ok: true, file: 'tom_uam/qap.tomspecs.yaml', revision: 'abc', stale: true, canApply: false,
            merged: [{ label: 'QAP/a/content', message: '0 pieces put back' }],
            placed: [{ label: 'QAP/a/content', message: 'trace put back after the edited text — check it: (-> AC-7)' }],
            conflicts: [{ label: 'QAP/b/content', code: 'sentenceRemoved', message: 'the sentence holding a citation was removed', excerpts: { original: 'O', exported: 'B', edited: 'E' } }],
            refusals: [],
        });
        const dialog = $(w, '#exchangeDialog');
        assert.equal(dialog.hidden, false);
        const text = dialog.textContent.replace(/\s+/g, ' ');
        assert.match(text, /merged three-way/);
        assert.match(text, /Conflicts — nothing is written while there are any \(1\)/);
        assert.match(text, /sentenceRemoved/);
        assert.match(text, /Original: O/);
        assert.match(text, /PLACED\) \(1\)/);
        assert.match(text, /Values merged \(1\)/);
        assert.equal($(w, '[data-exchange="apply"]').disabled, true, 'no Apply while there are conflicts');
        click(w, $(w, '[data-exchange="apply"]'));
        assert.equal(posted.filter((m) => m.type === 'readableImportApply').length, 0);
        click(w, $(w, '[data-exchange="cancel"]'));

        preview({ ok: true, file: 'tom_uam/qap.tomspecs.yaml', revision: 'abc', stale: false, canApply: true, merged: [{ label: 'QAP/a/content', message: '0 pieces put back' }], placed: [], conflicts: [], refusals: [] }, 't-2');
        click(w, $(w, '[data-exchange="apply"]'));
        assert.deepEqual(posted.filter((m) => m.type === 'readableImportApply'), [{ type: 'readableImportApply', filePath: '/ws/tom_uam.qap.tomspecs.md', token: 't-2' }]);
        assert.equal($(w, '#exchangeDialog').hidden, true);

        preview({ ok: false, error: 'not a readable rendition', file: '', stale: false, canApply: false, merged: [], placed: [], conflicts: [], refusals: [] }, 't-3');
        assert.match($(w, '#exchangeDialog').textContent, /not a readable rendition/);
    });
});
