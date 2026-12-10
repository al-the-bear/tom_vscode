/**
 * The MD Browser's headings deeper than level 10 (vscimpb162; src/utils/markdownHeadings.ts, media/markdownBrowser):
 * TomSpecs renditions reach level 13 (a screen's Layout section and its elements).
 *
 *   DH-1 a level-11 and a level-13 heading with `<!--[ID]-->`: headings with their id badge, their true level
 *        (`data-level`) and the deepest style (md-h10 + md-hdeep), their full id under their parents, indented by
 *        their level when indenting is on; they fold (the
 *        level-11 fold hides the level-13 heading and the text under it), the fold-level picker lists 11 and 13, and
 *        a `#ID` link reaches the level-13 heading through the folds
 *   DH-2 the Meridian sample's rendition (tom_som_dart_v0/documents/meridian_order_management.tomspecs.md): every
 *        section heading of the file — the ones at levels 11 to 13 too — is a heading with its id; `#SSEL` (the
 *        back-link an irspecs-md rendering carries) reaches the first SSEL heading
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { transformMarkdown } from '../markdownHeadings.js';

const ROOT = join(__dirname, '..', '..', '..');
const asset = (file: string): string => readFileSync(join(ROOT, 'media', 'markdownBrowser', file), 'utf-8');
const MARKED = readFileSync(join(ROOT, 'node_modules', 'marked', 'lib', 'marked.umd.js'), 'utf-8');
const MERIDIAN = join(ROOT, '..', '..', 'ai_build', 'tom_som_dart_v0', 'documents', 'meridian_order_management.tomspecs.md');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function setup(t: { after(fn: () => void): void }): { w: Win; posted: Array<Record<string, unknown>> } {
    const body = asset('index.html').split('<body>')[1].split('<script')[0].replace(/\{\{[a-zA-Z]+\}\}/g, '');
    const dom = new JSDOM(`<!DOCTYPE html><head><style>${asset('style.css')}</style></head><body>${body}</body>`, { runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window as Win;
    t.after(() => w.close());
    const posted: Array<Record<string, unknown>> = [];
    w.acquireVsCodeApi = () => ({ postMessage: (m: Record<string, unknown>) => posted.push(m), setState: () => undefined });
    w.eval(MARKED);
    w.eval(readFileSync(join(ROOT, 'media', 'shared', 'mdQuestions.js'), 'utf-8'));
    w.eval(asset('blocks.js'));
    w.eval(asset('teamReview.js'));
    w.eval(asset('main.js'));
    w.mdbReviewTime = () => '';
    return { w, posted };
}
const send = (w: Win, msg: Record<string, unknown>): void => { w.dispatchEvent(new w.MessageEvent('message', { data: msg })); };
const show = (w: Win, text: string): void => send(w, { type: 'mdContent', content: transformMarkdown(text), filePath: '/ws/doc.md', relativePath: 'doc.md', crlf: false });
const $ = (w: Win, sel: string): Win[] => [...w.document.querySelectorAll(sel)];
/** Whether an element and every ancestor up to the content area are displayed. */
const seen = (w: Win, el: Win): boolean => {
    for (let n = el; n && n.id !== 'contentArea'; n = n.parentElement) { if (w.getComputedStyle(n).display === 'none') { return false; } }
    return true;
};
const heading = (w: Win, fullid: string): Win => $(w, '.md-heading').find((h: Win) => h.dataset.fullid === fullid);

/** The section headings of a Markdown file: `#` lines outside fenced code. */
function headingLines(text: string): Array<{ level: number; id?: string }> {
    const out: Array<{ level: number; id?: string }> = [];
    let fence = '';
    for (const line of text.split(/\r?\n/)) {
        const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
        if (f) { if (!fence) { fence = f[1]; } else if (line.trim().startsWith(fence)) { fence = ''; } continue; }
        if (fence) { continue; }
        const m = /^ {0,3}(#+)[ \t]+(.*)$/.exec(line);
        if (m) { out.push({ level: m[1].length, id: /<!--\[([^\]]+)\]-->/.exec(m[2])?.[1] }); }
    }
    return out;
}

describe('MD Browser: headings deeper than level 10', () => {
    test('MBDH-1: levels 11 and 13 with ids', (t) => {
        const { w, posted } = setup(t);
        show(w, [
            '# <!--[DOC]--> Doc', '',
            '[to the field](#FLD-THIRTEEN)', '',
            '########## <!--[TEN]--> Ten', '',
            '########### <!--[SSEL]--> Layout', '',
            'Under eleven.', '',
            '############# <!--[FLD-THIRTEEN]--> State selector', '',
            'Under thirteen.', '',
            '## <!--[NEXT]--> Next', '',
        ].join('\n'));
        const h11 = heading(w, 'DOC.TEN.SSEL');
        const h13 = heading(w, 'DOC.TEN.SSEL.FLD-THIRTEEN');
        assert.ok(h11 && h13, 'both are headings, their full ids under their parents');
        assert.equal(h11.getAttribute('data-level'), '11');
        assert.equal(h13.getAttribute('data-level'), '13');
        for (const h of [h11, h13]) {
            assert.ok(h.classList.contains('md-h10') && h.classList.contains('md-hdeep'), 'the deepest style');
        }
        assert.equal(h11.querySelector('.md-heading-id').textContent.trim(), 'SSEL', 'its id badge');
        assert.equal(h13.querySelector('.md-heading-id').textContent.trim(), 'FLD-THIRTEEN');
        assert.doesNotMatch(w.document.getElementById('contentArea').textContent, /#{11}/, 'no paragraph of hashes');
        const options = [...w.document.getElementById('foldLevelSelect').options].map((o: Win) => o.value);
        assert.ok(options.includes('11') && options.includes('13'), 'the fold-level picker lists them');
        // Indent by level: the level-13 heading sits deeper than the level-11 one, which sits deeper than level 10.
        w.document.getElementById('indentBtn').click();
        // The indent sits on the heading's top-level element (the heading or the block holding it).
        const margin = (el: Win): number => {
            for (let n = el; n && n.id !== 'contentArea'; n = n.parentElement) { if (n.style.marginLeft) { return parseFloat(n.style.marginLeft); } }
            return 0;
        };
        assert.ok(margin(h13) > margin(h11) && margin(h11) > margin(heading(w, 'DOC.TEN')), `indented by level: ${margin(heading(w, 'DOC.TEN'))} < ${margin(h11)} < ${margin(h13)}`);
        w.document.getElementById('indentBtn').click();
        // Folding the level-11 heading hides what is under it, the level-13 heading too; the next section stays.
        const under13 = $(w, 'p').find((p: Win) => p.textContent === 'Under thirteen.');
        const fold = h11.querySelector('.mdb-fold-btn');
        assert.ok(fold, 'a fold button');
        fold.click();
        assert.equal(seen(w, h13), false, 'the level-13 heading folded away');
        assert.equal(seen(w, under13), false);
        assert.ok(seen(w, heading(w, 'DOC.NEXT')), 'the next section stays');
        // A #ID link reaches the level-13 heading through the folds.
        w.document.getElementById('foldAllBtn').click();
        $(w, 'a[href="#FLD-THIRTEEN"]')[0].click();
        assert.equal((posted.filter((m) => m.type === 'navigateLink').pop() as Record<string, unknown>).href, '#FLD-THIRTEEN');
        send(w, { type: 'scrollToAnchor', anchor: 'FLD-THIRTEEN', anchorById: true });
        assert.ok(seen(w, h13), 'unfolded and reached');
    });

    test('MBDH-2: the Meridian rendition', (t) => {
        if (!existsSync(MERIDIAN)) { t.skip('the Meridian sample is not in this checkout'); return; }
        const text = readFileSync(MERIDIAN, 'utf-8');
        const lines = headingLines(text);
        const deep = lines.filter((l) => l.level > 10);
        assert.ok(deep.length > 0, 'the rendition has headings past level 10');
        const { w } = setup(t);
        show(w, text);
        const rendered = $(w, '.md-heading');
        assert.equal(rendered.length, lines.length, 'every section heading of the file is a heading');
        const renderedDeep = rendered.filter((h: Win) => Number(h.getAttribute('data-level')) > 10);
        assert.deepEqual(renderedDeep.map((h: Win) => Number(h.getAttribute('data-level'))), deep.map((l) => l.level), 'the deep ones, at their levels');
        assert.deepEqual(renderedDeep.map((h: Win) => h.querySelector('.md-heading-id')?.textContent.trim()), deep.map((l) => l.id), 'each with its id');
        // #SSEL (an irspecs-md rendering's back-link) reaches the first SSEL heading.
        const ssel = rendered.filter((h: Win) => h.querySelector('.md-heading-id')?.textContent.trim() === 'SSEL');
        assert.ok(ssel.length >= 1);
        w.document.getElementById('foldAllBtn').click();
        assert.equal(seen(w, ssel[0]), false, 'folded away first');
        send(w, { type: 'scrollToAnchor', anchor: 'SSEL', anchorById: true });
        assert.ok(seen(w, ssel[0]), '#SSEL reaches the first of them');
        if (ssel.length > 1) { assert.equal(seen(w, ssel[ssel.length - 1]), false, 'not every one: the first'); }
    });
});
