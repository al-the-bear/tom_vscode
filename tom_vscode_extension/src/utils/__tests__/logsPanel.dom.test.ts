/**
 * The @LOGS bottom panel (media/logsPanel/, src/handlers/logsPanel-handler.ts), with the session logs viewer
 * (media/questLogs/main.js) in a JSDOM running the real scripts; and @CHAT without it.
 *
 *   LP-1 the panel shows one accordion section, Logs, open by default, holding the viewer's HTML (session switch,
 *        tabs); the viewer script, loaded after the panel's, finds its config and asks the host for the session's
 *        Trail once the section is open
 *   LP-2 a saved state keeps only this panel's sections: a collapsed Logs stays collapsed, other ids are dropped;
 *        opening the section keeps the viewer's saved state (`qlog_logs`): the webview state is merged, never replaced
 *   LP-3 @CHAT has only the Anthropic subpanel; a saved state naming only Logs opens the Anthropic subpanel
 *   LP-4 the manifest has the @LOGS panel and view; @CHAT no longer loads the viewer; the host routes the viewer's
 *        messages to questLogs-handler; its page loads the viewer's style and script after its own and the shared
 *        Markdown overlay (the Trail tab's pairs) before the viewer; @WS keeps only the Documentation viewer
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import { setExtensionPath } from '../../handlers/handler_shared.js';
import { getQuestLogsClientConfig, getQuestLogsHtmlFragment } from '../../handlers/questLogs-handler.js';

const ROOT = join(__dirname, '..', '..', '..');
setExtensionPath(ROOT);
const read = (...parts: string[]): string => readFileSync(join(ROOT, ...parts), 'utf-8');
const media = (...parts: string[]): string => read('media', ...parts);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

/** The @LOGS webview with `saved` as its saved state. */
function logsPanel(t: { after(fn: () => void): void }, saved: Record<string, unknown> | undefined) {
    const html = media('logsPanel', 'index.html').replace(/<script[\s\S]*?<\/script>/g, '');
    const dom = new JSDOM(html, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    const posted: Array<Record<string, unknown>> = [];
    let state = saved;
    w.acquireVsCodeApi = () => ({
        postMessage: (m: Record<string, unknown>) => posted.push(JSON.parse(JSON.stringify(m))),
        setState: (s: Record<string, unknown>) => { state = s; },
        getState: () => state,
    });
    w.__INIT__ = { questLogs: { html: getQuestLogsHtmlFragment(), config: getQuestLogsClientConfig(['logs']) } };
    w.eval([media('shared', 'accordion.js'), media('logsPanel', 'main.js'), media('shared', 'mdOverlay.js'), media('questLogs', 'main.js')].join('\n;\n'));
    const section = (id: string): Win => w.document.querySelector(`[data-section="${id}"]`);
    return { w, posted, section, state: () => state };
}

describe('the @LOGS panel', () => {
    test('LP-1: one section, Logs, with the viewer', async (t) => {
        const p = logsPanel(t, undefined);
        const sections = [...p.w.document.querySelectorAll('[data-section]')].map((e: Win) => e.getAttribute('data-section'));
        assert.deepEqual([...new Set(sections)], ['logs']);
        assert.ok(p.section('logs').classList.contains('expanded'), 'open by default');
        assert.ok(p.section('logs').querySelector('#qlog-sessions'), 'the session switch');
        assert.ok(p.section('logs').querySelector('[data-qlog-tab="mdTrail"]'), 'the tabs');
        assert.equal(p.w.qlogViewerList.length, 1, 'only the Logs viewer');
        assert.equal(p.w.qlogViewers[0].id, 'logs');
        await new Promise((r) => setTimeout(r, 10));
        const first = p.posted.filter((m) => m.type === 'qlogRequest')[0];
        assert.equal(first?.viewer, 'logs');
        assert.equal(first?.tab, 'turns');
    });

    test('LP-2: the saved state', (t) => {
        const collapsed = logsPanel(t, { expanded: [], pinned: [] });
        assert.ok(collapsed.section('logs').classList.contains('collapsed'), 'a collapsed Logs stays collapsed');
        const foreign = logsPanel(t, { expanded: ['anthropic', 'logs'], pinned: ['anthropic'], qlog_tab: 'turns' });
        assert.ok(foreign.section('logs').classList.contains('expanded'));
        assert.equal(foreign.section('anthropic'), null);
        // A change saves the state: the pin button (a header click on the only open section keeps it open).
        foreign.w.document.querySelector('[data-section="logs"] [data-pin]').click();
        const saved = JSON.parse(JSON.stringify(foreign.state())) as Record<string, unknown>;
        assert.deepEqual(saved.expanded, ['logs'], 'other panels\' ids are dropped');
        assert.deepEqual(saved.pinned, ['logs']);
        assert.equal(saved.qlog_tab, 'turns', 'the viewer\'s keys are kept (merged, not replaced)');
        // Opening the collapsed section keeps the viewer's own state.
        const viewer = logsPanel(t, { expanded: [], pinned: [], qlog_logs: { tab: 'trail', session: 'op5' } });
        viewer.w.document.querySelector('.header-collapsed[data-toggle="logs"]').click();
        const after = JSON.parse(JSON.stringify(viewer.state())) as Record<string, unknown>;
        assert.deepEqual(after.expanded, ['logs']);
        assert.deepEqual(after.qlog_logs, { tab: 'trail', session: 'op5' });
        assert.equal(viewer.w.qlogViewerList[0].state.tab, 'trail', 'the saved tab is the one shown');
    });
});

describe('@CHAT without the Logs section', () => {
    function chat(t: { after(fn: () => void): void }, expanded: string[]): Win {
        const html = media('chatPanel', 'index.html').replace(/<script[\s\S]*?<\/script>/g, '');
        const dom = new JSDOM(html, { runScripts: 'outside-only' });
        const w = dom.window as Win;
        t.after(() => w.close());
        w.acquireVsCodeApi = () => ({ postMessage: () => undefined, setState: () => undefined, getState: () => ({ expanded, pinned: [] }) });
        w.__INIT__ = {};
        w.eval(media('shared', 'accordion.js') + '\n;\n' + media('chatPanel', 'main.js'));
        return w;
    }

    test('LP-3: only the Anthropic subpanel', (t) => {
        const w = chat(t, ['logs']);
        const sections = [...w.document.querySelectorAll('[data-section]')].map((e: Win) => e.getAttribute('data-section'));
        assert.deepEqual([...new Set(sections)], ['anthropic']);
        assert.ok(w.document.querySelector('[data-section="anthropic"]').classList.contains('expanded'), 'a saved Logs-only state opens the Anthropic subpanel');
        assert.equal(w.document.querySelector('.qlog-session-bar'), null);
    });

    test('LP-4: the manifest and the hosts', () => {
        const pkg = JSON.parse(read('package.json'));
        assert.ok(pkg.contributes.viewsContainers.panel.some((c: Win) => c.id === 'tomAi-logs-panel' && c.title === '@LOGS'));
        assert.deepEqual(pkg.contributes.views['tomAi-logs-panel'].map((v: Win) => [v.id, v.type]), [['tomAi.logsPanel', 'webview']]);
        assert.doesNotMatch(media('chatPanel', 'index.html'), /questLogs/);
        const host = read('src', 'handlers', 'logsPanel-handler.ts');
        assert.match(host, /startsWith\('qlog'\)[\s\S]{0,200}handleQuestLogsMessage\(message, webviewView\.webview\)/);
        assert.match(host, /getQuestLogsClientConfig\(\['logs'\]\)/);
        assert.doesNotMatch(read('src', 'handlers', 'chatPanel-handler.ts'), /handleQuestLogsMessage|getQuestLogsClientConfig/);
        assert.match(read('src', 'extension.ts'), /registerLogsPanel\(context\)/);
        const page = media('logsPanel', 'index.html');
        assert.ok(page.indexOf('/main.js') < page.indexOf('../questLogs/main.js'), 'the viewer script after the panel script');
        assert.match(page, /\.\.\/questLogs\/style\.css/);
        assert.ok(page.indexOf('/mdOverlay.js') >= 0 && page.indexOf('/mdOverlay.js') < page.indexOf('../questLogs/main.js'), 'the overlay before the viewer');
        const ws = read('src', 'handlers', 'wsPanel-handler.ts');
        assert.doesNotMatch(ws, /getQuestLogsHtmlFragment|id: 'logs'/, '@WS has no Logs section');
        assert.match(ws, /getQuestLogsScript\(\['docs'\]\)/);
    });
});
