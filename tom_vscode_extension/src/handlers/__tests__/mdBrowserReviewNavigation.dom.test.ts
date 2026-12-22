/**
 * The MD Browser page's review navigation (04c_woneb3; capability `reviewNavigation`, doc/md_browser_page_protocol.md
 * § 3–5, media/markdownBrowser/main.js): the page in a plain HTML host (src/handlers/mdBrowserTestHost.ts) in a JSDOM.
 *
 *   RN-1 `revealItem` scrolls to and highlights a question, a comment, a conflict block, a proposed answer (by its
 *        question's id), a heading (by its section id), a block by its 0-based line, and an inline mark by its line
 *        and markup; an unknown id or another file reveals nothing
 *   RN-2 a `revealItem` sent with the document, before it is rendered, is revealed once it is
 *   RN-3 `headingInView`: the page reports the heading in view after rendering and as the reader scrolls (with its
 *        file line, section id, words and level), only when it changed
 *   RN-4 `documentChanged`: an `mdContent` with another text of the shown file is reported with the request that
 *        caused it (`applyEdit`, `reviewMark`, ...), else `external`; the same text again, or another file, is not
 *   RN-5 a host that does not declare the capability gets neither report
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM, VirtualConsole } from 'jsdom';

import { buildMdBrowserTestHostHtml } from '../mdBrowserTestHost.js';
import { MD_BROWSER_CAPABILITIES } from '../../utils/mdBrowserProtocol.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261222_04c_woneb3_nav-')));
after(() => { fs.rmSync(SANDBOX, { recursive: true, force: true }); });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(done: () => boolean): Promise<void> {
    for (let i = 0; i < 100 && !done(); i++) { await sleep(50); }
}

const DOC = [
    '# Review',                          // 0
    '',                                  // 1
    'Intro {++ fast ++} and {++ fast ++} text.', // 2
    '',                                  // 3
    '## Details',                        // 4
    '',                                  // 5
    '> **❓ BQ-1 — limit:** Which limit?', // 6
    '> - (a) 100',                       // 7
    '> - **(b)** 150',                   // 8
    '>',                                 // 9
    '> **Answer:**',                     // 10
    '>',                                 // 11
    '> **Proposed answer** (agent, 2026-12-22): (b)', // 12
    '',                                  // 13
    '> ⬆️ **C-12** (bob): check the limit', // 14
    '',                                  // 15
    '## Conflicts',                      // 16
    '',                                  // 17
    '> ⚖️ **X-1 — Conflicting changes:** Limits', // 18
    '> - (base) 100',                    // 19
    '> - (a) **alice:** 200',            // 20
    '>',                                 // 21
    '> **Decision:**',                   // 22
    '',                                  // 23
    'Last line.',                        // 24
    '',
].join('\n');

let files = 0;
async function open(capabilities: readonly string[] = MD_BROWSER_CAPABILITIES): Promise<{ w: Win; close(): void }> {
    const file = path.join(SANDBOX, `host-${++files}.html`);
    fs.writeFileSync(file, buildMdBrowserTestHostHtml({ extensionRoot: EXT, document: DOC, documentPath: 'review.md', capabilities }));
    const dom = await JSDOM.fromFile(file, { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
    const w = dom.window as Win;
    await new Promise<void>((resolve) => { if (w.document.readyState === 'complete') { resolve(); } else { w.addEventListener('load', () => resolve()); } });
    await until(() => !!w.document.querySelector('#contentArea h2'));
    await sleep(100);
    return { w, close: () => w.close() };
}
const posted = (w: Win, type: string): Win[] => (w.__tomHostMessages as Win[]).filter((m) => m.type === type);
/** Send `revealItem` and answer the element highlighted. */
async function reveal(w: Win, item: Record<string, unknown>): Promise<Win> {
    w.__mdbLastReveal = null;
    w.postMessage({ type: 'revealItem', filePath: 'review.md', ...item }, '*');
    await sleep(80);
    return w.__mdbLastReveal;
}
const content = (text: string) => ({ type: 'mdContent', content: text, filePath: 'review.md', relativePath: 'review.md', fileName: 'review.md', liveMode: false, crlf: false, lineMap: null });

describe('the MD Browser page: review navigation', () => {
    test('RN-1: revealItem finds and highlights each kind of item', async (t) => {
        const page = await open();
        t.after(() => page.close());
        const { w } = page;
        const text = (el: Win): string => String(el?.textContent || '');
        let el = await reveal(w, { id: 'BQ-1', kind: 'question' });
        assert.match(text(el), /Which limit/, 'the question');
        assert.ok(el.classList.contains('mdb-revealed'), 'highlighted');
        assert.equal(w.document.querySelectorAll('.mdb-revealed').length, 1);
        assert.match(text(await reveal(w, { id: 'C-12' })), /check the limit/, 'the comment');
        assert.match(text(await reveal(w, { id: 'X-1', kind: 'conflict' })), /Conflicting changes/, 'the conflict block');
        el = await reveal(w, { id: 'BQ-1', kind: 'proposedAnswer' });
        assert.match(text(el), /Proposed answer|\(b\)/, 'the block of the proposed answer');
        el = await reveal(w, { id: 'details', kind: 'heading' });
        assert.match(String(el?.tagName), /^H2$/);
        assert.match(text(el), /Details/, 'the heading by its anchor');
        assert.match(text(await reveal(w, { line: 24 })), /Last line/, 'a block by its 0-based line');
        el = await reveal(w, { line: 2, markup: '{++ fast ++}', occurrence: 1 });
        assert.ok(el.classList.contains('mdb-rm'), 'the inline mark');
        const marks = w.document.querySelectorAll('.mdb-rm');
        assert.equal(el, Array.from(marks as ArrayLike<Win>).filter((m) => m.dataset.raw === '{++ fast ++}')[1], 'the second of the identical marks');
        assert.equal(await reveal(w, { id: 'BQ-99' }), null, 'an unknown id');
        w.__mdbLastReveal = null;
        w.postMessage({ type: 'revealItem', filePath: 'other.md', id: 'BQ-1' }, '*');
        await sleep(80);
        assert.equal(w.__mdbLastReveal, null, 'another file\'s item');
        await sleep(2100);
        assert.equal(w.document.querySelectorAll('.mdb-revealed').length, 0, 'the highlight goes after a moment');
    });

    test('RN-2: a reveal sent with the document is done once it is rendered', async (t) => {
        const page = await open();
        t.after(() => page.close());
        const { w } = page;
        const changed = DOC.replace('Last line.', 'The very last line.');
        w.__mdbLastReveal = null;
        w.postMessage(content(changed), '*');
        w.postMessage({ type: 'revealItem', filePath: 'review.md', id: 'X-1' }, '*');
        await until(() => !!w.__mdbLastReveal);
        assert.match(String(w.__mdbLastReveal?.textContent), /Conflicting changes/);
    });

    test('RN-3: headingInView follows the reader', async (t) => {
        const page = await open();
        t.after(() => page.close());
        const { w } = page;
        await until(() => posted(w, 'headingInView').length > 0);
        const first = posted(w, 'headingInView')[0];
        assert.equal(first.filePath, 'review.md');
        assert.ok(first.heading, 'a heading is in view');
        // JSDOM lays nothing out: place the headings as if the reader scrolled to the conflicts.
        const area = w.document.getElementById('contentArea');
        const tops: Record<string, number> = { Review: -400, Details: -200, Conflicts: 300 };
        for (const h of w.document.querySelectorAll('#contentArea h1, #contentArea h2')) {
            const words = Object.keys(tops).find((k) => String(h.textContent).includes(k))!;
            h.getBoundingClientRect = () => ({ top: tops[words], bottom: tops[words] + 20, left: 0, right: 0, width: 0, height: 20 });
            h.getClientRects = () => [h.getBoundingClientRect()]; // laid out: not folded away
        }
        area.getBoundingClientRect = () => ({ top: 0, bottom: 600, left: 0, right: 800, width: 800, height: 600 });
        const before = posted(w, 'headingInView').length;
        area.dispatchEvent(new w.Event('scroll'));
        area.dispatchEvent(new w.Event('scroll'));
        await sleep(400);
        const reports = posted(w, 'headingInView').slice(before);
        assert.equal(reports.length, 1, 'throttled to one report');
        assert.deepEqual(JSON.parse(JSON.stringify(reports[0].heading)), { line: 4, id: 'details', fullId: null, text: 'Details', level: 2 });
        area.dispatchEvent(new w.Event('scroll'));
        await sleep(400);
        assert.equal(posted(w, 'headingInView').length, before + 1, 'the same heading is not reported again');
        tops.Conflicts = 0;
        area.dispatchEvent(new w.Event('scroll'));
        await sleep(400);
        assert.deepEqual(JSON.parse(JSON.stringify(posted(w, 'headingInView').at(-1).heading)), { line: 16, id: 'conflicts', fullId: null, text: 'Conflicts', level: 2 }, 'scrolled on: the conflicts');
    });

    test('RN-4: documentChanged names what changed the text', async (t) => {
        const page = await open();
        t.after(() => page.close());
        const { w } = page;
        assert.equal(posted(w, 'documentChanged').length, 0, 'the first text is no change');
        w.__tomVscodeApi.postMessage({ type: 'applyEdit', editId: 'e1', filePath: 'review.md', startLine: 10, endLine: 11, expected: ['> **Answer:**'], replacement: ['> **Answer:** (b)'] });
        const answered = DOC.replace('> **Answer:**', '> **Answer:** (b)');
        w.postMessage(content(answered), '*');
        await until(() => posted(w, 'documentChanged').length === 1);
        assert.deepEqual(JSON.parse(JSON.stringify(posted(w, 'documentChanged')[0])), { type: 'documentChanged', filePath: 'review.md', contentLength: answered.length, cause: 'applyEdit' });
        await sleep(200);
        w.postMessage(content(answered), '*');
        await sleep(200);
        assert.equal(posted(w, 'documentChanged').length, 1, 'the same text is no change');
        const external = answered + 'More.\n';
        w.postMessage(content(external), '*');
        await until(() => posted(w, 'documentChanged').length === 2);
        assert.equal(posted(w, 'documentChanged')[1].cause, 'external', 'changed on the host\'s side');
        w.postMessage({ ...content('# Other\n'), filePath: 'other.md', relativePath: 'other.md', fileName: 'other.md' }, '*');
        await sleep(300);
        assert.equal(posted(w, 'documentChanged').length, 2, 'another document is no change of this one');
    });

    test('RN-5: without the capability the page reports neither', async (t) => {
        const page = await open(MD_BROWSER_CAPABILITIES.filter((c) => c !== 'reviewNavigation'));
        t.after(() => page.close());
        const { w } = page;
        w.postMessage(content(DOC + 'More.\n'), '*');
        await sleep(500);
        assert.deepEqual([posted(w, 'headingInView').length, posted(w, 'documentChanged').length], [0, 0]);
        assert.ok(w.document.body.classList.contains('mdb-no-reviewNavigation'));
    });
});
