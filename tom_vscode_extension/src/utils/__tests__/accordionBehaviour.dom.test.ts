/**
 * The bottom-panel accordion's behaviour (media/shared/accordion.js, tomAccordion): the one implementation of @CHAT
 * (media/chatPanel/main.js), @LOGS (media/logsPanel/main.js) and every panel built with handlers/accordionPanel.ts
 * (@WS and the others), driven by header and pin clicks in a JSDOM running each panel's real script.
 *
 *   AB-1 the rules on the generic panel: a header click opens a section and closes the open ones that are not
 *        pinned; a pinned section stays open when another opens; a header click closes a pinned section too; the last
 *        open section stays open; the pin button pins (opening a closed section) and unpins; the state is saved
 *        merged into the webview state (a fragment's own key is kept)
 *   AB-2 the one-section panels @CHAT and @LOGS follow the same rules: their last open section stays open, the pin
 *        button pins and unpins, the state is saved merged
 *   AB-3 the consumers' calls: isExpanded / toggleSection (wsPanel's expandSection, the Logs viewer) go through the
 *        accordion
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { getAccordionScript } = require('../../handlers/accordionPanel.js') as typeof import('../../handlers/accordionPanel');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { setExtensionPath } = require('../../handlers/handler_shared.js') as typeof import('../../handlers/handler_shared');

const ROOT = join(__dirname, '..', '..', '..');
setExtensionPath(ROOT);
const media = (...p: string[]): string => readFileSync(join(ROOT, 'media', ...p), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

interface Panel {
    w: Win;
    saved: () => Record<string, unknown>;
    open: () => string[];
    header: (id: string) => void;
    pin: (id: string) => void;
}

function drive(w: Win, saved: () => Record<string, unknown>): Panel {
    const section = (id: string): Win => w.document.querySelector(`[data-section="${id}"]`);
    return {
        w,
        // Plain data: the page's arrays are of the JSDOM window's realm.
        saved: () => JSON.parse(JSON.stringify(saved())) as Record<string, unknown>,
        open: () => [...w.document.querySelectorAll('.accordion-section.expanded')].map((el: Win) => el.getAttribute('data-section')).sort(),
        // The header that shows: the expanded one of an open section, the collapsed (vertical) one of a closed section.
        header: (id) => section(id).querySelector(section(id).classList.contains('expanded') ? '.header-expanded .title' : '.header-collapsed .title').click(),
        pin: (id) => section(id).querySelector('[data-pin]').click(),
    };
}

/** The generic panel with sections a, b, c, d, a open; a fragment's own key already in the webview state. */
function generic(t: { after(fn: () => void): void }): Panel {
    const dom = new JSDOM('<!DOCTYPE html><body><div id="container" class="accordion-container"></div></body>', { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    let saved: Record<string, unknown> = { qlog_tab: 'trail' };
    w.acquireVsCodeApi = () => ({ postMessage: () => undefined, getState: () => saved, setState: (s: Record<string, unknown>) => { saved = s; } });
    const sections = ['a', 'b', 'c', 'd'].map((id) => ({ id, icon: 'note', title: id.toUpperCase(), content: `<p>${id}</p>` }));
    w.eval(getAccordionScript(sections as never, 'a'));
    return drive(w, () => saved);
}

/** A one-section panel loaded from media/<panel>/ (@CHAT: anthropic, @LOGS: logs), its section open. */
function single(t: { after(fn: () => void): void }, panel: 'chatPanel' | 'logsPanel', id: string): Panel {
    const dom = new JSDOM(media(panel, 'index.html').replace(/<script[\s\S]*?<\/script>/g, ''), { runScripts: 'outside-only' });
    const w = dom.window as Win;
    t.after(() => w.close());
    let saved: Record<string, unknown> = { expanded: [id], pinned: [], qlog_tab: 'trail' };
    w.acquireVsCodeApi = () => ({ postMessage: () => undefined, getState: () => saved, setState: (s: Record<string, unknown>) => { saved = s; } });
    w.__INIT__ = {};
    w.eval(media('shared', 'accordion.js') + '\n;\n' + media(panel, 'main.js'));
    return drive(w, () => saved);
}

describe('the bottom-panel accordion behaves the same in every panel', () => {
    test('ACBE-1: the rules (generic panel)', (t) => {
        const p = generic(t);
        assert.deepEqual(p.open(), ['a']);
        p.header('b');
        assert.deepEqual(p.open(), ['b'], 'opening one closes the unpinned others');
        p.pin('b');
        p.header('c');
        assert.deepEqual(p.open(), ['b', 'c'], 'a pinned section stays open when another opens');
        p.header('d');
        assert.deepEqual(p.open(), ['b', 'd'], 'the unpinned c closes, the pinned b stays');
        p.header('b');
        assert.deepEqual(p.open(), ['d'], 'a header click closes a pinned section too');
        assert.deepEqual(p.saved().pinned, ['b'], 'and it stays pinned');
        p.header('d');
        assert.deepEqual(p.open(), ['d'], 'the last open section stays open');
        p.pin('a');
        assert.deepEqual(p.open(), ['a', 'd'], 'pinning a closed section opens it');
        p.pin('a');
        assert.deepEqual(p.saved().pinned, ['b'], 'unpinned');
        assert.deepEqual(p.open(), ['a', 'd'], 'unpinning closes nothing');
        // Saved merged: the fragment's own key is kept.
        assert.equal(p.saved().qlog_tab, 'trail');
        assert.deepEqual((p.saved().expanded as string[]).slice().sort(), ['a', 'd']);
    });

    test('ACBE-2: the one-section panels @CHAT and @LOGS follow the same rules', (t) => {
        for (const [panel, id] of [['chatPanel', 'anthropic'], ['logsPanel', 'logs']] as const) {
            const p = single(t, panel, id);
            assert.deepEqual(p.open(), [id], panel);
            p.header(id);
            assert.deepEqual(p.open(), [id], `${panel}: the last open section stays open`);
            p.pin(id);
            assert.deepEqual(p.saved().pinned, [id], `${panel}: pinned`);
            p.pin(id);
            assert.deepEqual(p.saved().pinned, [], `${panel}: unpinned`);
            assert.equal(p.saved().qlog_tab, 'trail', `${panel}: saved merged`);
        }
    });

    test('ACBE-3: the consumers\' calls go through the accordion', (t) => {
        const p = generic(t);
        assert.equal(p.w.eval('isExpanded("a")'), true);
        p.w.eval('toggleSection("c")');
        assert.deepEqual(p.open(), ['c']);
        const c = single(t, 'chatPanel', 'anthropic');
        assert.equal(c.w.eval('isExpanded("anthropic")'), true);
        c.w.eval('toggleSection("anthropic")');
        assert.deepEqual(c.open(), ['anthropic'], 'the last open section stays open');
        // The Logs viewer polls only while isExpanded('logs') says so.
        const l = single(t, 'logsPanel', 'logs');
        assert.equal(l.w.eval('isExpanded("logs")'), true);
    });
});
