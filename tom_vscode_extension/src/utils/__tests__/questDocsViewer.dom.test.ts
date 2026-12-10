/**
 * The @WS Documentation section (media/questLogs/docs.html, media/questLogs/main.js, the Documents pane of
 * media/wsPanel/docsPane.html and media/wsPanel/main.js): its tabs, the toolbar every tab shares and the Show source
 * toggle.
 *
 *   QD-1 the tabs: Documents (the default), then the quest documents; the toolbar's buttons are there on every tab
 *   QD-2 a quest-document tab opens rendered; Show source is pressed per tab (kept while the panel lives, not saved)
 *        and asks for the source; a reply for the other view is not painted
 *   QD-3 Open in MD Browser, Open in external viewer, Open in editor post the tab's request
 *   QD-4 a link of the rendered text posts `qlogOpenLink`; an `#anchor` scrolls to its heading and posts nothing
 *   QD-5 on the Documents tab the buttons go to the pane (`qdocPaneAction`): the file shown rendered, Show source shows
 *        its text area and back renders what it holds; the MD Browser, external viewer and editor buttons post the
 *        pane's file; the pane's own toolbar has no Preview in overlay, Open in MD viewer or Open in editor
 */

import test, { afterEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import * as path from 'path';
import { readFileSync } from 'fs';
import { setExtensionPath } from '../../handlers/handler_shared.js';
import { getQuestDocsHtmlFragment, getQuestLogsScript } from '../../handlers/questLogs-handler.js';
import { questLogTabsOf } from '../questLogFiles.js';
import { stripHtmlComments } from '../webviewLoader.js';

const EXT = path.resolve(__dirname, '..', '..', '..');
setExtensionPath(EXT);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Posted = Record<string, any>;

const open: Win[] = [];
afterEach(() => { while (open.length) { open.pop().close(); } });

const PANE = stripHtmlComments(readFileSync(path.join(EXT, 'media', 'wsPanel', 'docsPane.html'), 'utf-8')).split('{{PICKER}}').join('<select id="docs-file"></select>');

/** The section with its scripts, after they started (the viewer starts itself on a timer, the panel's script wires its listeners). */
async function mount(withPanel = false): Promise<{ win: Win; posted: Posted[]; paneCalls: unknown[][] }> {
    const dom = new JSDOM(`<!DOCTYPE html><body>${getQuestDocsHtmlFragment(PANE)}</body>`, { runScripts: 'outside-only' });
    const win: Win = dom.window;
    open.push(win);
    const posted: Posted[] = [];
    const paneCalls: unknown[][] = [];
    let state = {};
    win.vscode = { postMessage: (m: Posted) => posted.push(m), getState: () => state, setState: (s: object) => { state = s; } };
    win.isExpanded = () => true;
    win.HTMLElement.prototype.scrollIntoView = function () { win.__scrolledTo = this.textContent; };
    win.eval(getQuestLogsScript(['docs']));
    if (withPanel) {
        // The panel's script: the Documents pane (media/wsPanel/main.js), its picker stood in for.
        win.docs_getSelectedFile = () => 'guide.md';
        win.docs_getEffectiveGroup = () => 'workspace';
        win.eval(readFileSync(path.join(EXT, 'media', 'wsPanel', 'main.js'), 'utf-8'));
    } else {
        win.qdocPaneAction = (...args: unknown[]) => { paneCalls.push(args); };
    }
    await new Promise((resolve) => win.setTimeout(resolve, 0));
    return { win, posted, paneCalls };
}

const lastOf = (posted: Posted[], type: string) => [...posted].reverse().find((m) => m.type === type);
const click = (win: Win, id: string) => win.document.getElementById(id).click();

describe('@WS Documentation', () => {
    test('QDV-1: the tabs and the toolbar', async () => {
        const { win } = await mount();
        const tabs = [...win.document.querySelectorAll('#qdoc-tabs [data-qlog-tab]')].map((t: Win) => t.getAttribute('data-qlog-tab'));
        assert.deepEqual(tabs, ['documents', ...questLogTabsOf('docs').map((t) => t.id)]);
        assert.equal(win.qlogViewerList[0].state.tab, 'documents');
        for (const id of ['qdoc-refresh', 'qdoc-mdbrowser', 'qdoc-external', 'qdoc-source', 'qdoc-open']) {
            assert.equal(win.document.getElementById(id).hidden, false, `${id} on the Documents tab`);
        }
        assert.deepEqual(['Refresh from disk', 'Open in MD Browser', 'Open in external viewer', 'Show source', 'Open in editor'],
            ['qdoc-refresh', 'qdoc-mdbrowser', 'qdoc-external', 'qdoc-source', 'qdoc-open'].map((id) => win.document.getElementById(id).title));
    });

    test('QDV-2: rendered first, Show source per tab', async () => {
        const { win, posted } = await mount();
        const viewer = win.qlogViewerList[0];
        viewer.select.tab('overview');
        assert.equal(lastOf(posted, 'qlogRequest')?.source, false, 'opens rendered');
        const toggle = win.document.getElementById('qdoc-source');
        assert.equal(toggle.getAttribute('aria-pressed'), 'false');
        toggle.click();
        assert.equal(toggle.getAttribute('aria-pressed'), 'true');
        assert.deepEqual([lastOf(posted, 'qlogRequest')?.tab, lastOf(posted, 'qlogRequest')?.source, lastOf(posted, 'qlogRequest')?.force], ['overview', true, true]);
        const body = win.document.getElementById('qdoc-body');
        viewer.onMessage({ type: 'qlogContent', viewer: 'docs', tab: 'overview', source: false, exists: true, newestAt: 'start', fileName: 'overview.q.md', bytes: 3, html: '<h1>rendered</h1>' });
        assert.doesNotMatch(body.innerHTML, /rendered/, 'a reply for the rendered view is not painted under Show source');
        viewer.onMessage({ type: 'qlogContent', viewer: 'docs', tab: 'overview', source: true, exists: true, newestAt: 'start', fileName: 'overview.q.md', bytes: 3, html: '<pre class="qlog-source"># source</pre>' });
        assert.match(body.innerHTML, /qlog-source/);
        viewer.select.tab('progress');
        assert.equal(toggle.getAttribute('aria-pressed'), 'false', 'another tab: its own choice');
        assert.equal(lastOf(posted, 'qlogRequest')?.source, false);
        viewer.select.tab('overview');
        assert.equal(toggle.getAttribute('aria-pressed'), 'true', 'kept per tab');
        assert.equal(lastOf(posted, 'qlogRequest')?.source, true);
        assert.equal(JSON.stringify(win.vscode.getState()).includes('source'), false, 'not saved');
    });

    test('QDV-3: the file buttons of a quest-document tab', async () => {
        const { win, posted } = await mount();
        win.qlogViewerList[0].select.tab('shortDescription');
        for (const [id, type] of [['qdoc-mdbrowser', 'qlogOpenInMdBrowser'], ['qdoc-external', 'qlogOpenExternal'], ['qdoc-open', 'qlogOpenInEditor']]) {
            click(win, id);
            assert.deepEqual([lastOf(posted, type)?.viewer, lastOf(posted, type)?.tab], ['docs', 'shortDescription'], id);
        }
    });

    test('QDV-4: links of the rendered text', async () => {
        const { win, posted } = await mount();
        const viewer = win.qlogViewerList[0];
        viewer.select.tab('overview');
        viewer.onMessage({ type: 'qlogContent', viewer: 'docs', tab: 'overview', source: false, exists: true, newestAt: 'start', fileName: 'overview.q.md', bytes: 3,
            html: '<p><a href="notes/quest-notes.md">notes</a> <a href="#scope-and-limits">down</a></p><h2>Scope and limits</h2>' });
        const links = win.document.querySelectorAll('#qdoc-body a');
        links[0].click();
        assert.deepEqual([lastOf(posted, 'qlogOpenLink')?.href, lastOf(posted, 'qlogOpenLink')?.tab], ['notes/quest-notes.md', 'overview']);
        const before = posted.length;
        links[1].click();
        assert.equal(posted.length, before, 'an anchor posts nothing');
        assert.equal(win.__scrolledTo, 'Scope and limits');
    });

    test('QDV-5: the Documents pane', async () => {
        const stand = await mount();
        click(stand.win, 'qdoc-mdbrowser');
        click(stand.win, 'qdoc-source');
        assert.deepEqual(stand.paneCalls, [['documents', 'openInMdBrowser', false], ['documents', 'source', true]]);

        const { win, posted } = await mount(true);
        const pane = win.document.getElementById('qdoc-documents-pane');
        for (const title of ['Preview in overlay', 'Open in MD viewer', 'Open in editor']) {
            assert.equal(pane.querySelector(`[title="${title}"]`), null, `no ${title} in the pane's own toolbar`);
        }
        win.dispatchEvent(new win.MessageEvent('message', { data: { type: 'docsContent', content: '# Guide', html: '<h1>Guide</h1>' } }));
        const textarea = win.document.getElementById('docs-text');
        const rendered = win.document.getElementById('docs-rendered');
        assert.deepEqual([rendered.hidden, textarea.hidden, rendered.innerHTML], [false, true, '<h1>Guide</h1>'], 'rendered first');
        click(win, 'qdoc-source');
        assert.deepEqual([rendered.hidden, textarea.hidden, textarea.value], [true, false, '# Guide'], 'Show source: the text to edit');
        textarea.value = '# Guide 2';
        textarea.dispatchEvent(new win.Event('input'));
        click(win, 'qdoc-source');
        assert.equal(lastOf(posted, 'renderDocsMarkdown')?.content, '# Guide 2', 'back to rendered: what the text area holds');
        assert.equal(rendered.hidden, false);
        for (const [id, type] of [['qdoc-mdbrowser', 'openDocsInMdBrowser'], ['qdoc-external', 'openDocsExternal'], ['qdoc-open', 'openDocsInEditor'], ['qdoc-refresh', 'loadDocsFile']]) {
            click(win, id);
            assert.deepEqual([lastOf(posted, type)?.file, lastOf(posted, type)?.group], ['guide.md', 'workspace'], id);
        }
        win.dispatchEvent(new win.MessageEvent('message', { data: { type: 'docsRendered', html: '<p><a href="other.md">other</a></p>' } }));
        rendered.querySelector('a').click();
        assert.deepEqual([lastOf(posted, 'docsOpenLink')?.href, lastOf(posted, 'docsOpenLink')?.file], ['other.md', 'guide.md']);
    });
});
