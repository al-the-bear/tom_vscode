/**
 * The Markdown Browser's section folding, in a JSDOM running the real webview
 * script (media/markdownBrowser/main.js + blocks.js + marked).
 *
 *   MF-1  every heading starts with a triangle; folding hides its section, not the next sibling section
 *   MF-2  unfolding a section restores its subsections' own folded state
 *   MF-3  fold all / unfold all with one toggle button
 *   MF-4  the level dropdown lists the document's levels; its button folds / unfolds that level only
 *   MF-5  the folded state survives a re-render of the same file and resets for another file
 *   MF-6  the backend's heading transform: ids and levels beyond 6 fold by their true level
 *   MF-7  the indent toggle: headings by level, content one step deeper, spaces from the dropdown (default 2)
 *   MF-8  <details> blocks keep their content inside them (rendered as one group)
 *   MF-9  a large document renders in linear time, in batches that yield to the event loop; it is
 *         lexed in parts, and its blocks keep their file lines across the parts. Linear time is measured
 *         as a ratio, not a limit (vscimpa16): twice the document may take at most 3x the time. The time is
 *         this process's CPU time, not wall-clock time (qrfix7: a full npm test after two installs measured
 *         3.40x on the wall clock): the sizes interleaved for three rounds, the least time of each size
 *         compared, and a ratio at the bound measured once more (the lower counts)
 *   MF-10 blocks are grouped into sections of 150; only a large document lays sections out lazily
 *   MF-12 a large document with the reading notation (a provenance div, two trace citations, a span and a records
 *         div per section) renders in linear time too
 *   MF-13 changing a kind's reading mode writes exactly one attribute (the content area's class), however many
 *         elements of the kind the document holds
 *   MF-11 a heading's +/- open / collapse every section of its level inside its parent section (vscimpb100):
 *         other sections and levels keep their flags, a collapsed section opens with its siblings, the buttons
 *         are hidden where the level has one section in its parent, and they say what they act on
 *
 * The timing check (the window set-up, the documents, measureRatio and linearCheck) is in _mdBrowserTiming.ts. Its
 * own self-tests, MF-9-B (the rule tells linear from quadratic) and MF-9-C (it holds on a busy machine), are in
 * mdBrowserTimingMethod.perf.ts and run on demand: `npm run test:timing-method`, after a change to the check.
 *
 * Sizes (testtiming3): the timing tests set the large-document size to LARGE_AT (20,000 characters, in place of the
 * page's 200,000), so a document of a few hundred sections takes the large path (batches, lexed in parts, laid out
 * lazily). MF-9 renders 400 and 800 sections and measured 1.50x-1.57x, MF-12 150 and 300 and measured 1.62x-1.68x
 * (mbp, 2026-12-29), against the bound of 3.
 *
 * Memory (vscimpb190): the timing tests used to render documents of 2,000–4,000 sections (about 800 MB of heap per
 * window). Every window is closed and collected as soon as its timing is taken (in a `finally`; closeWindow), at
 * most one measurement window is open at a time, and V8 is told not to keep the maps of a closed window for some
 * more collections (`--retain-maps-for-n-gc=0`): those maps hold the window's whole context, so closed windows
 * piled up until several collections had passed and the file peaked at the heap limit (4.1 GB). Each timing test has a time
 * limit, so a render that never ends fails instead of hanging the run.
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { transformMarkdown } from '../markdownHeadings.js';
import {
    LARGE_AT, LINEAR_RATIO, TIMING_TEST_LIMIT, closeWindow, largeAt, largeDoc, linearCheck, notationDoc, setup, show, type Win,
} from './_mdBrowserTiming.js';

const DOC = [
    '# A', '', 'a text', '',
    '## B', '', 'b text', '',
    '### C', '', 'c text', '',
    '## D', '', 'd text', '',
    '# E', '', 'e text',
].join('\n');

/** The visible text of the content, one entry per visible top-level element. */
const visible = (window: Win): string[] =>
    [...window.document.querySelectorAll('#contentArea > .mdb-doc > .mdb-section > *')]
        .filter((el: Win) => !el.classList.contains('mdb-folded-away'))
        .map((el: Win) => el.textContent.trim().replace(/\s+/g, ' '));
const heading = (window: Win, text: string): Win =>
    [...window.document.querySelectorAll('h1, h2, h3')].find((h: Win) => h.textContent.trim() === text);
const toggle = (window: Win, text: string): void => heading(window, text).querySelector('.mdb-fold-btn').click();

describe('Markdown Browser folding', () => {
    test('MF-1: a triangle per heading; folding hides the section', () => {
        const w = setup();
        show(w, DOC);
        assert.equal(w.document.querySelectorAll('.mdb-fold-btn').length, 5);
        toggle(w, 'B');
        assert.deepEqual(visible(w), ['A', 'a text', 'B', 'D', 'd text', 'E', 'e text']);
        assert.ok(heading(w, 'B').querySelector('.codicon-chevron-right'));
    });

    test('MF-2: subsections keep their own state', () => {
        const w = setup();
        show(w, DOC);
        toggle(w, 'C');
        toggle(w, 'A');
        assert.deepEqual(visible(w), ['A', 'E', 'e text']);
        toggle(w, 'A');
        assert.deepEqual(visible(w), ['A', 'a text', 'B', 'b text', 'C', 'D', 'd text', 'E', 'e text'], 'C stays folded');
    });

    test('MF-3: fold all / unfold all', () => {
        const w = setup();
        show(w, DOC);
        const btn = w.document.getElementById('foldAllBtn');
        btn.click();
        assert.deepEqual(visible(w), ['A', 'E']);
        assert.ok(btn.querySelector('.codicon-expand-all'), 'the button now offers unfold');
        btn.click();
        assert.equal(visible(w).length, 10);
    });

    test('MF-4: fold one level', () => {
        const w = setup();
        show(w, DOC);
        const select = w.document.getElementById('foldLevelSelect');
        assert.deepEqual([...select.options].map((o: Win) => o.textContent), ['H1', 'H2', 'H3']);
        assert.equal(select.value, '2', 'level 2 preselected');
        w.document.getElementById('foldLevelBtn').click();
        assert.deepEqual(visible(w), ['A', 'a text', 'B', 'D', 'E', 'e text']);
        assert.ok(w.document.getElementById('foldLevelBtn').querySelector('.codicon-unfold'));
        select.value = '1';
        select.dispatchEvent(new w.Event('change'));
        assert.ok(w.document.getElementById('foldLevelBtn').querySelector('.codicon-fold'), 'level 1 is still open');
        w.document.getElementById('foldLevelBtn').click();
        assert.deepEqual(visible(w), ['A', 'E']);
        w.document.getElementById('foldLevelBtn').click();
        assert.deepEqual(visible(w), ['A', 'a text', 'B', 'D', 'E', 'e text'], 'level 2 still folded');
    });

    test('MF-5: state across re-renders', () => {
        const w = setup();
        show(w, DOC);
        toggle(w, 'B');
        show(w, `${DOC}\n\nmore`);
        assert.ok(!visible(w).includes('b text'), 'same file: B stays folded');
        show(w, DOC, '/ws/other.md');
        assert.ok(visible(w).includes('b text'), 'another file starts unfolded');
    });

    test('MF-6: transformed headings, levels beyond 6', () => {
        const w = setup();
        const raw = ['## <!--[SEC]--> Section', '', 'sec text', '', '####### Deep', '', 'deep text', '', '######## Deeper', '', 'deeper text', '', '## Next'].join('\n');
        show(w, transformMarkdown(raw));
        const select = w.document.getElementById('foldLevelSelect');
        assert.deepEqual([...select.options].map((o: Win) => o.textContent), ['H2', 'H7', 'H8']);
        select.value = '7';
        select.dispatchEvent(new w.Event('change'));
        w.document.getElementById('foldLevelBtn').click();
        const text = visible(w).join(' | ');
        assert.ok(!text.includes('deep text') && !text.includes('deeper text'), text);
        assert.ok(text.includes('sec text') && text.includes('Next'), text);
    });

    test('MF-7: indent by heading level', () => {
        const w = setup();
        show(w, DOC);
        const margins = (): string[] => [...w.document.querySelectorAll('#contentArea > .mdb-doc > .mdb-section > *')].map((el: Win) => el.style.marginLeft);
        assert.ok(margins().every((m) => m === ''), 'off by default');
        const select = w.document.getElementById('indentSizeSelect');
        assert.equal(select.value, '2');
        w.document.getElementById('indentBtn').click();
        // A, a text, B, b text, C, c text, D, d text, E, e text
        assert.deepEqual(margins(), ['0ch', '2ch', '2ch', '4ch', '4ch', '6ch', '2ch', '4ch', '0ch', '2ch']);
        select.value = '4';
        select.dispatchEvent(new w.Event('change'));
        assert.deepEqual(margins().slice(0, 4), ['0ch', '4ch', '4ch', '8ch']);
        show(w, `${DOC}\n\nmore`);
        assert.equal(margins()[margins().length - 1], '4ch', 'kept across a re-render');
        w.document.getElementById('indentBtn').click();
        assert.ok(margins().every((m) => m === ''), 'off again');
    });

    test('MF-8: details keep their content', () => {
        const w = setup();
        show(w, '## Tool\n\n<details><summary>result</summary>\n\n```text\nbig output\n```\n\n</details>\n\nafter');
        const details = w.document.querySelectorAll('details');
        assert.equal(details.length, 1);
        assert.ok(details[0].querySelector('pre'), 'the code block is inside <details>');
        assert.ok(!w.document.querySelector('details') .open, 'collapsed, as written');
    });

    test('MF-9: a large document renders in linear time, in batches', TIMING_TEST_LIMIT, async (t) => {
        const N = 400;
        assert.ok(largeDoc(N).length > LARGE_AT, 'both sizes are large documents: lexed in parts, laid out lazily');
        const m = await linearCheck(N, { expectBatches: true, patch: largeAt });
        const w = m.window;
        try {
            assert.equal(w.document.querySelectorAll('.mdb-fold-btn').length, 2 * N);
            const lastTitle = `Section ${2 * N - 1}`;
            assert.equal(heading(w, lastTitle).dataset.foldKey, `2|${lastTitle}#1`);
            const last = heading(w, lastTitle).closest('.mdb-block');
            assert.equal(last.__mdbBlock.startLine, 4 * (2 * N - 1), 'file lines hold across the lexed parts');
        } finally {
            closeWindow(w);
        }
        t.diagnostic(m.message);
        assert.ok(m.ratio < LINEAR_RATIO, m.message);
    });

    test('MF-12: a large document with the reading notation renders in linear time', TIMING_TEST_LIMIT, async (t) => {
        const N = 150;
        assert.ok(notationDoc(N).length > LARGE_AT, 'both sizes are large documents');
        const m = await linearCheck(N, { make: notationDoc, expectBatches: true, patch: largeAt });
        const w = m.window;
        try {
            assert.equal(w.document.querySelectorAll('.mdb-rd[data-kind="provenance"]').length, 2 * N);
            assert.equal(w.document.querySelectorAll('.mdb-rs[data-kind="trace"]').length, 4 * N);
            assert.equal(w.document.querySelectorAll('.mdb-rd[data-kind="records"] table').length, 2 * N);
        } finally {
            closeWindow(w);
        }
        t.diagnostic(m.message);
        assert.ok(m.ratio < LINEAR_RATIO, m.message);
    });

    test('MF-13: a reading mode change writes one attribute', async () => {
        const w = setup();
        show(w, notationDoc(300));
        const area = w.document.getElementById('contentArea');
        while (area.getAttribute('aria-busy') === 'true') { await new Promise((r) => setTimeout(r, 5)); }
        w.document.getElementById('readKindBtn').click();
        const select = w.document.querySelector('#readKindPop select[data-read-kind="provenance"][data-read-part="block"]');
        assert.ok(select, 'the provenance row');
        const records: Win[] = [];
        const observer = new w.MutationObserver((list: Win[]) => records.push(...list));
        observer.observe(w.document.body, { subtree: true, attributes: true, childList: true, characterData: true });
        select.value = 'shown';
        select.dispatchEvent(new w.Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 0));
        records.push(...observer.takeRecords());
        observer.disconnect();
        assert.equal(records.length, 1, `one mutation, not one per element (${records.length}: ${records.map((r) => r.type + ' ' + (r.target.id || r.target.className)).join(', ')})`);
        assert.equal(records[0].target, area);
        assert.equal(records[0].attributeName, 'class');
        assert.ok(!area.classList.contains('mdb-read-provenance-collapsed'));
        assert.ok(area.classList.contains('mdb-read-provenance-marker'), 'the spans keep their mode');
        w.close();
    });

    test('MF-10: sections', () => {
        const w = setup();
        const parts: string[] = [];
        for (let i = 0; i < 400; i++) { parts.push(`para ${i}`, ''); }
        show(w, parts.join('\n'));
        const sections = [...w.document.querySelectorAll('.mdb-doc > .mdb-section')];
        assert.deepEqual(sections.map((s: Win) => s.children.length), [150, 150, 100]);
        assert.ok(!w.document.querySelector('.mdb-doc').classList.contains('mdb-large'), 'a small document is laid out whole');
        assert.match(sections[0].style.containIntrinsicSize, /^auto \d+px$/);
    });

    test('MF-11: +/- open / collapse the sections of one level inside the parent', () => {
        const w = setup();
        show(w, ['# A', '', 'a', '', '## B', '', 'b', '', '### C', '', 'c', '', '### C2', '', 'c2', '',
            '## D', '', 'd', '', '# E', '', 'e', '', '## F', '', 'f'].join('\n'));
        const box = (t: string): Win => heading(w, t).querySelector('.mdb-fold-level');
        const level = (t: string, op: 'open' | 'close'): void => box(t).querySelector(`[data-op="${op}"]`).click();
        assert.deepEqual(['A', 'B', 'C', 'C2', 'D', 'E', 'F'].map((t) => box(t).hidden), [false, false, false, false, false, false, true],
            'F is the only level-2 section in E');
        assert.equal(box('B').querySelector('[data-op="open"]').title, 'Open all level 2 sections in "A"');
        assert.equal(box('A').querySelector('[data-op="close"]').title, 'Collapse all level 1 sections in the document');
        assert.ok(box('C').querySelector('.codicon-add') && box('C').querySelector('.codicon-remove'));
        assert.equal(box('C').querySelector('button').tagName, 'BUTTON', 'keyboard-reachable');
        toggle(w, 'C2');
        level('B', 'close');
        assert.deepEqual(visible(w), ['A', 'a', 'B', 'D', 'E', 'e', 'F', 'f'], 'B and D collapsed; E\'s section untouched');
        level('D', 'open');
        assert.deepEqual(visible(w), ['A', 'a', 'B', 'b', 'C', 'c', 'C2', 'D', 'd', 'E', 'e', 'F', 'f'], 'reopened; C2 keeps its own flag');
        toggle(w, 'B');
        level('B', 'open');
        assert.ok(visible(w).includes('b'), '+ on a collapsed section opens it with its siblings');
        level('C', 'open');
        assert.ok(visible(w).includes('c2'), 'C2 opened with C');
        level('A', 'close');
        assert.deepEqual(visible(w), ['A', 'E']);
        level('E', 'open');
        assert.deepEqual(visible(w), ['A', 'a', 'B', 'b', 'C', 'c', 'C2', 'c2', 'D', 'd', 'E', 'e', 'F', 'f'], 'both level-1 sections open, the inner flags as they were');
    });
});
