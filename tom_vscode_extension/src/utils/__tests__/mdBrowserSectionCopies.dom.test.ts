/**
 * MD Browser: section copies (`@SameAs`, SOM §11; tom_specs section_automation part-navigation) — a section whose
 * `linked` marker holds `Copy of [<holder>](<href>), edit it there` is shown read-only and edited with its holder.
 * In a JSDOM running the real webview script (media/markdownBrowser/main.js + blocks.js + marked).
 *
 *   SC-1 the recognition (blocks.js): the copy's heading, its marker line, the end of its section (deeper headings
 *        inside), the holder's id and href; a holder's `Copied to` and other entries are no copy; code is skipped;
 *        the heading carrying a qualified anchor
 *   SC-2 the read-only rendering: the copy and everything below it carry `mdb-copy`, no block actions in edit
 *        mode, no answer or proposed-answer buttons, the marks' buttons hidden and a click on one posts nothing;
 *        the banner "Copy of <holder> — edit it there"; the holder and the sections after the copy stay editable
 *   SC-3 the holder's `Copied to` entry: a link to the copy's qualified anchor, styled as a linked marker (not
 *        an unknown kind), and following it reaches the copy
 *   SC-4 Go to the holder: in this document it scrolls to the holder; in another it asks the host to follow the link
 *   SC-5 Edit with the holder: the holder's section (below its heading) opens in an editor; Save posts `editHolder`
 *        with its lines, the text shown and the edited text; in another document the editor opens once the host
 *        has shown it at the holder's anchor
 *   SC-6 the Unanswered navigation: a question inside a copy is not counted or reached (answered at its holder)
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { transformMarkdown } from '../markdownHeadings.js';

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
const show = (w: Win, text: string, filePath = '/ws/links.blu.tomspecs.md', anchor?: string): void => {
    w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'mdContent', content: text, filePath, crlf: false, ...(anchor ? { anchor } : {}) } }));
};
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const click = (w: Win, el: Win): void => { el.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true })); };
/** The element the last jump flashed, by its text. */
const flashed = (w: Win): string | undefined => {
    const el = [...w.document.querySelectorAll('#contentArea [style]')].find((e: Win) => /findMatchHighlight/.test(e.style.backgroundColor));
    return el ? (el as Win).textContent.replace(/\s+/g, ' ').trim() : undefined;
};
const unflash = (w: Win): void => { for (const el of w.document.querySelectorAll('[style]')) { (el as Win).style.backgroundColor = ''; } };

const QUESTION = [
    '> **❓ Q-1 — scope:** Which formats?',
    '> - (a) CSV',
    '> - **(b) JSON**',
    '>',
    '> **Answer:**',
];
/** A rendition with a holder (CRIT under ACC) and its copy (CRIT under CSUM), as SOM Markdown writes them. */
const RAW = [
    '<!-- docspec: blueprint/1.0 -->',
    '# <!--[BLU]--> <a id="BLU"></a> Blueprint',
    '',
    '## <!--[ACC]--> <a id="ACC"></a> Acceptance',
    '',
    '### <!--[CRIT]--> <a id="CRIT"></a> Criteria',
    '',
    '[Also in [DET CRIT](links.det.tomspecs.md#CRIT), held there; Copied to [CRIT](#CSUM/CRIT)]{.linked}',
    '',
    'Exports finish in {++5++} s.',
    '',
    ...QUESTION,
    '',
    '## <!--[CSUM]--> <a id="CSUM"></a> Criteria summary',
    '',
    'The criteria at a glance.',
    '',
    '### <!--[CRIT]--> <a id="CSUM/CRIT"></a> Criteria',
    '',
    '[Copy of [CRIT](#CRIT), edit it there]{.linked}',
    '',
    'Exports finish in {++5++} s.',
    '',
    ...QUESTION,
    '',
    '#### <!--[SUB]--> <a id="CSUM/CRIT/SUB"></a> Detail',
    '',
    'Inside the copy too.',
    '',
    '## <!--[AFTER]--> <a id="AFTER"></a> After',
    '',
    'Editable again.',
    '',
];
const TEXT = transformMarkdown(RAW.join('\n'));
const LINE = (needle: string, from = 0): number => RAW.findIndex((l, i) => i >= from && l.includes(needle));
const HOLDER = LINE('<a id="CRIT">');
const COPY = LINE('<a id="CSUM/CRIT">');
const AFTER = LINE('<a id="AFTER">');
const SUMMARY = LINE('<a id="CSUM">');

describe('MD Browser: section copies (@SameAs)', () => {
    test('MBSC-1: the recognition', () => {
        const { w } = setup();
        const lines = TEXT.split('\n');
        assert.deepEqual(JSON.parse(JSON.stringify(w.mdbSectionCopies(lines))), [
            { heading: COPY, marker: COPY + 2, end: AFTER, level: 3, holderId: 'CRIT', holderHref: '#CRIT' },
        ]);
        assert.equal(w.mdbSectionEnd(lines, HOLDER), SUMMARY, 'the holder ends at the next level-2 heading');
        assert.equal(w.mdbHeadingWithAnchor(lines, 'CSUM/CRIT'), COPY);
        assert.equal(w.mdbHeadingWithAnchor(lines, 'CRIT'), HOLDER);
        assert.equal(w.mdbHeadingWithAnchor(lines, 'NONE'), -1);
        assert.deepEqual(JSON.parse(JSON.stringify(w.mdbLinkedEntries('[Also in [X](a.md#X), held there; Copied to [CRIT](#CSUM/CRIT)]{.linked}'))),
            ['Also in [X](a.md#X), held there', 'Copied to [CRIT](#CSUM/CRIT)']);
        assert.equal(w.mdbLinkedEntries('Copy of [CRIT](#CRIT), edit it there'), null, 'no marker without its braces');
        assert.equal(w.mdbHeadingLevel('<div class="heading9" id="x">Deep</div>'), 9);
        // A copy entry among others, a cross-file holder, and a marker inside fenced code.
        const mixed = ['## <a id="S/C"></a> C', '', '[Derived from [X](#X); Copy of [C](other.tomspecs.md#C), edit it there]{.linked}', 'text',
            '```', '## <a id="K"></a> K', '[Copy of [C](#C), edit it there]{.linked}', '```'];
        assert.deepEqual(JSON.parse(JSON.stringify(w.mdbSectionCopies(mixed))), [
            { heading: 0, marker: 2, end: 8, level: 2, holderId: 'C', holderHref: 'other.tomspecs.md#C' },
        ]);
    });

    test('MBSC-2: the copy is read-only, with its banner', async () => {
        const { w, posted } = setup();
        w.document.getElementById('editModeBtn').click();
        show(w, TEXT);
        await sleep(20);
        const doc = w.document.getElementById('contentArea');
        const copies = [...doc.querySelectorAll('.mdb-block.mdb-copy')] as Win[];
        assert.ok(copies.length >= 4, 'the copy\'s blocks, its subsection included');
        assert.ok(copies.some((b) => /Inside the copy too/.test(b.textContent)));
        assert.equal(doc.querySelectorAll('.mdb-copy .mdb-block-actions').length, 0, 'no edit or insert buttons');
        assert.equal(doc.querySelectorAll('.mdb-copy .mdb-answer-btn').length, 0, 'no answer button in the copy');
        assert.equal(doc.querySelectorAll('.mdb-answer-btn').length, 1, 'the holder keeps its answer button');
        const blocksAfter = [...doc.querySelectorAll('.mdb-block')].filter((b: Win) => /Editable again/.test(b.textContent)) as Win[];
        assert.ok(blocksAfter[0].querySelector('.mdb-block-actions') && !blocksAfter[0].classList.contains('mdb-copy'), 'after the copy: editable');
        const banners = [...doc.querySelectorAll('.mdb-copy-banner')] as Win[];
        assert.equal(banners.length, 1);
        assert.match(banners[0].textContent.replace(/\s+/g, ' '), /Copy of CRIT — edit it there/);
        assert.deepEqual([...banners[0].querySelectorAll('.mdb-copy-btn')].map((b: Win) => b.textContent.trim()), ['Go to the holder', 'Edit with the holder']);
        // The copy's mark keeps its look, its buttons are hidden, and a click on one posts nothing.
        const copyMark = copies.map((b) => b.querySelector('.mdb-rm')).find(Boolean);
        assert.ok(copyMark, 'the mark is rendered in the copy');
        assert.equal(w.getComputedStyle(copyMark.querySelector('.mdb-rm-actions')).display, 'none');
        click(w, copyMark.querySelector('.mdb-rm-accept'));
        assert.equal(posted.filter((m) => m.type === 'reviewMark').length, 0, 'a mark in a copy is not decided');
        const holderMark = [...doc.querySelectorAll('.mdb-block:not(.mdb-copy) .mdb-rm')][0] as Win;
        click(w, holderMark.querySelector('.mdb-rm-accept'));
        assert.equal(posted.filter((m) => m.type === 'reviewMark').length, 1, 'the holder\'s mark is');
    });

    test('MBSC-3: the holder links to its copy', async () => {
        const { w } = setup();
        show(w, TEXT);
        await sleep(20);
        const doc = w.document.getElementById('contentArea');
        const marker = [...doc.querySelectorAll('.mdb-linked')].find((m: Win) => /Copied to/.test(m.textContent)) as Win;
        assert.ok(marker, 'the holder\'s linked marker');
        assert.equal(doc.querySelectorAll('.mdb-rs-unknown').length, 0, 'linked is no unknown kind');
        const link = [...marker.querySelectorAll('a')].find((a: Win) => a.textContent === 'CRIT') as Win;
        assert.equal(link.getAttribute('href'), '#CSUM/CRIT');
        unflash(w);
        w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'scrollToAnchor', anchor: 'CSUM/CRIT' } }));
        await sleep(10);
        assert.match(flashed(w) ?? '', /Criteria/);
        assert.ok(w.document.getElementById('CSUM/CRIT'), 'the copy carries its qualified anchor');
    });

    test('MBSC-4: Go to the holder, here and in another document', async () => {
        const { w, posted } = setup();
        show(w, TEXT);
        await sleep(20);
        unflash(w);
        click(w, w.document.querySelector('.mdb-copy-btn[data-copy-action="goto"]'));
        await sleep(10);
        assert.match(flashed(w) ?? '', /Criteria/);
        assert.equal(posted.filter((m) => m.type === 'navigateLink').length, 0, 'in this document: no host round trip');
        show(w, TEXT.replace('[Copy of [CRIT](#CRIT), edit it there]', '[Copy of [CRIT](links.qap.tomspecs.md#CRIT), edit it there]'));
        await sleep(20);
        click(w, w.document.querySelector('.mdb-copy-btn[data-copy-action="goto"]'));
        const nav = posted.filter((m) => m.type === 'navigateLink');
        assert.deepEqual(nav.map((m) => m.href), ['links.qap.tomspecs.md#CRIT']);
    });

    test('MBSC-5: Edit with the holder', async () => {
        const { w, posted } = setup();
        show(w, TEXT);
        await sleep(20);
        click(w, w.document.querySelector('.mdb-copy-btn[data-copy-action="edit"]'));
        const area = w.document.querySelector('.mdb-editor textarea') as Win;
        assert.ok(area, 'the holder\'s editor opens');
        const holderBody = RAW.slice(HOLDER + 1, SUMMARY).join('\n');
        assert.equal(area.value, holderBody);
        area.value = holderBody.replace('{++5++}', '{++4++}');
        click(w, w.document.querySelector('.mdb-editor .mdb-editor-btn'));
        const edits = posted.filter((m) => m.type === 'editHolder');
        assert.equal(edits.length, 1);
        assert.deepEqual([edits[0].filePath, edits[0].anchor, edits[0].startLine, edits[0].endLine], ['/ws/links.blu.tomspecs.md', 'CRIT', HOLDER + 1, SUMMARY]);
        assert.equal(edits[0].expected, holderBody);
        assert.match(edits[0].replacement, /\{\+\+4\+\+\}/);
        assert.equal(posted.filter((m) => m.type === 'applyEdit').length, 0, 'never a plain line edit');

        // The holder in another document: the editor opens once the host shows it at the holder's anchor.
        const other = setup();
        show(other.w, TEXT.replace('[Copy of [CRIT](#CRIT), edit it there]', '[Copy of [CRIT](links.qap.tomspecs.md#CRIT), edit it there]'));
        await sleep(20);
        click(other.w, other.w.document.querySelector('.mdb-copy-btn[data-copy-action="edit"]'));
        assert.deepEqual(other.posted.filter((m) => m.type === 'navigateLink').map((m) => m.href), ['links.qap.tomspecs.md#CRIT']);
        assert.equal(other.w.document.querySelector('.mdb-editor'), null, 'not before the holder is shown');
        show(other.w, TEXT, '/ws/links.qap.tomspecs.md', 'CRIT');
        await sleep(150);
        const opened = other.w.document.querySelector('.mdb-editor textarea') as Win;
        assert.ok(opened, 'opened at the holder');
        assert.equal(opened.value, holderBody);
    });

    test('MBSC-6: the Unanswered navigation skips a copy\'s questions', async () => {
        const { w } = setup();
        show(w, TEXT);
        await sleep(20);
        const doc = w.document.getElementById('contentArea');
        const unanswered = [...doc.querySelectorAll('.mdb-answer-btn[data-unanswered="1"]')] as Win[];
        assert.equal(unanswered.length, 1, 'only the holder\'s question is waiting');
        assert.equal(unanswered[0].closest('.mdb-copy'), null);
    });
});
