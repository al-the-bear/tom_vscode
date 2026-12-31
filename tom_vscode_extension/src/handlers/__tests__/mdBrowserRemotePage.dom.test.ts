/**
 * The MD Browser page with and without the `desk` capability, and its one-column layout (media/markdownBrowser/;
 * the idea remote_control, part-mdbrowser), in JSDOM on the test host (handlers/mdBrowserTestHost.ts).
 *
 *   MBRP-1 the remote capabilities (no `desk`): Open in Editor, Open in External Viewer and the picker's Browse are
 *          hidden and post nothing; a long comment's preview-editor button is hidden by the style sheet; the edit
 *          and review controls stay
 *   MBRP-2 every capability (VS Code): the desk buttons show and post `openInEditor` / `openExternal`
 *   MBRP-3 the one column: the style sheet's 600 px block (the toolbar's title and menu, the ask bar on top as at
 *          the desk — never fixed, the first element of the page — and compact: its title on a line of its own, small
 *          buttons that wrap only when they do not fit beside Keep this file (rmcfollow6: a bar at the bottom sat
 *          between an answer field and the keyboard); the Answer field of at least four lines, tables scrolling, the
 *          heading id badges hidden); the title names the document; the menu toggles the rest of the toolbar; an ask
 *          bar shown marks the page, and its click posts `askAnswer` with Keep this file
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM, VirtualConsole } from 'jsdom';

import { buildMdBrowserTestHostHtml } from '../mdBrowserTestHost.js';
import { MD_BROWSER_REMOTE_CAPABILITIES } from '../../utils/mdBrowserRemote.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261226_03_rmc6_page-')));
after(() => { fs.rmSync(SANDBOX, { recursive: true, force: true }); });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;
const DOC = ['# Remote review', '', '| a | b |', '| --- | --- |', '| 1 | 2 |', '', 'Text.', ''].join('\n');

let files = 0;
async function open(capabilities?: readonly string[]): Promise<Win> {
    const file = path.join(SANDBOX, `host-${++files}.html`);
    fs.writeFileSync(file, buildMdBrowserTestHostHtml({ extensionRoot: EXT, document: DOC, documentPath: 'remote.md', ...(capabilities ? { capabilities } : {}) }));
    const dom = await JSDOM.fromFile(file, { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
    const w = dom.window as Win;
    await new Promise<void>((resolve) => { if (w.document.readyState === 'complete') { resolve(); } else { w.addEventListener('load', () => resolve()); } });
    for (let i = 0; i < 100 && !w.document.querySelector('.markdown-body h1, #content h1, h1'); i++) { await new Promise((r) => setTimeout(r, 50)); }
    return w;
}
const types = (w: Win): string[] => Array.from(w.__tomHostMessages as Win[], (m) => String(m.type));
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('the MD Browser page on the remote', () => {
    test('MBRP-1: without desk the desk-only controls are hidden and silent', async () => {
        const w = await open(MD_BROWSER_REMOTE_CAPABILITIES);
        try {
            const body = w.document.body;
            assert.ok(body.classList.contains('mdb-no-desk'));
            assert.ok(!body.classList.contains('mdb-no-editing'), 'the edit controls stay');
            assert.ok(!body.classList.contains('mdb-no-reviewMarks'), 'the review controls stay');
            assert.ok(body.classList.contains('mdb-no-readableExchange'));
            for (const id of ['openInEditorBtn', 'openExternalBtn']) {
                const btn = w.document.getElementById(id);
                assert.equal(btn.hidden, true, id);
                btn.click();
            }
            const browse = w.document.getElementById('mdBrowser-other-browse');
            if (browse) { browse.click(); }
            await sleep(20);
            const sent = types(w);
            for (const t of ['openInEditor', 'openExternal', 'mdBrowserBrowseFile']) { assert.ok(!sent.includes(t), t); }
            const css = fs.readFileSync(path.join(EXT, 'media', 'markdownBrowser', 'style.css'), 'utf8');
            assert.match(css, /body\.mdb-no-desk \.mdb-md-btn\[data-md-mode="editor"\]/);
            assert.match(css, /body\.mdb-no-desk #mdBrowser-other-browse/);
        } finally { w.close(); }
    });

    test('MBRP-2: with every capability the desk buttons show and post', async () => {
        const w = await open();
        try {
            assert.ok(!w.document.body.classList.contains('mdb-no-desk'));
            for (const id of ['openInEditorBtn', 'openExternalBtn']) {
                const btn = w.document.getElementById(id);
                assert.equal(btn.hidden, false, id);
                btn.click();
            }
            await sleep(20);
            assert.ok(types(w).includes('openInEditor'));
            assert.ok(types(w).includes('openExternal'));
        } finally { w.close(); }
    });

    test('MBRP-3: the one column', async () => {
        const css = fs.readFileSync(path.join(EXT, 'media', 'markdownBrowser', 'style.css'), 'utf8');
        const narrow = css.slice(css.indexOf('@media (max-width: 600px)'));
        assert.ok(narrow.length > 0, 'the 600 px block');
        assert.match(narrow, /\.action-bar \.nav-area > \.mdb-menu-btn \{ display: inline-flex; \}/);
        // The ask bar on top and compact (rmcfollow6): in the page's flow, first in it, never fixed at the bottom.
        const askRules = narrow.split('\n').filter((l) => /^\s*\.ask-bar[\s{,-]/.test(l)).join('\n');
        assert.doesNotMatch(askRules, /position: fixed|bottom: 0|width: 100%|flex-direction: column/);
        assert.match(narrow, /\.ask-bar \{ gap: 4px 8px; padding: 4px 8px; \}/);
        assert.match(narrow, /\.ask-bar-title \{ flex-basis: 100%;/);
        assert.match(narrow, /\.ask-bar-buttons \{ display: inline-flex; flex-wrap: wrap; gap: 4px; \}/);
        // About 40 % smaller than the first compact bar (round 9 of the iPhone check): 17 px high, the labels at 0.75 em.
        assert.match(narrow, /\.ask-bar-btn \{ padding: 1px 5px; min-height: 17px; font-size: 0\.75em; line-height: 1\.2; \}/);
        assert.doesNotMatch(narrow, /mdb-has-ask-bar \.content-area \{ padding-bottom/, 'no room kept for a bottom bar');
        assert.doesNotMatch(css.slice(css.indexOf('.ask-bar {'), css.indexOf('.ask-bar[hidden]')), /position:/, 'at the desk in the flow too');
        assert.match(fs.readFileSync(path.join(EXT, 'media', 'markdownBrowser', 'index.html'), 'utf8'), /<body>\s*<!--[^>]*-->\s*<div class="ask-bar" id="askBar" hidden><\/div>/, 'the first element of the page');
        assert.match(narrow, /\.mdb-editor textarea \{ min-height: 6\.5em;/);
        assert.match(narrow, /\.markdown-body table \{ display: block; max-width: 100%; overflow-x: auto; \}/);
        assert.match(narrow, /\.markdown-body \.md-heading-id \{ display: none; \}/);
        assert.match(css, /^\.mdb-menu-btn, \.mdb-doc-title \{ display: none; \}/m, 'above 600 px neither shows');

        const w = await open();
        try {
            assert.equal(w.document.getElementById('mdbDocTitle').textContent, 'remote.md');
            const menu = w.document.getElementById('mdbMenuBtn');
            menu.click();
            assert.ok(w.document.body.classList.contains('mdb-menu-open'));
            assert.equal(menu.getAttribute('aria-expanded'), 'true');
            menu.click();
            assert.ok(!w.document.body.classList.contains('mdb-menu-open'));
            // An ask bar shown: the page is marked; its click posts askAnswer with Keep this file.
            w.postMessage({ type: 'askBar', bar: { requestId: 'r1', title: 'Go on?', buttons: [{ id: 'go', label: 'Go' }], keepFile: true } }, '*');
            await sleep(30);
            assert.ok(w.document.body.classList.contains('mdb-has-ask-bar'));
            w.document.querySelector('.ask-bar-btn').click();
            await sleep(20);
            const answer = (w.__tomHostMessages as Win[]).find((m) => m.type === 'askAnswer');
            assert.deepEqual({ requestId: answer.requestId, button: answer.button, keepFile: answer.keepFile }, { requestId: 'r1', button: 'go', keepFile: true });
        } finally { w.close(); }
    });
});
