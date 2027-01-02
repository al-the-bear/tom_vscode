/**
 * Composing a remote page (src/utils/remotePage.ts) and the loader's `cspMeta` option (src/utils/webviewLoader.ts).
 *
 *   RPG-1 a composed page: the theme, the phone stylesheet, the header bar and the host script first in `<head>`
 *         before the page's own scripts; the boot data; the nonce on every script; the page's own CSP replaced by the
 *         remote one (only the server's origin, the live channel to the same host); the server's URIs; `__INIT__`
 *   RPG-2 the fragment shell defines the global `vscode` and holds the fragment; a shell without the marker refused
 *   RPG-3 the loader: `cspMeta` replaces the standard CSP only when given; a page's own CSP is kept without it
 *   RPG-4 (rmcfollow14) the phone's viewport: a page without a viewport `<meta>` (the Runs start page, Notifications,
 *         every fragment-less sidebar page) gets `width=device-width, initial-scale=1`, so the phone lays it out at its
 *         own width and the phone rules (`max-width: 600px`) apply; a page with its own keeps exactly one
 *   RPG-5 (rmcfollow14) the phone stylesheet under 600 px sets `--vscode-font-size` to 16px, the size every page's
 *         `body` reads, and the Runs and Notifications pages carry their one-column, touch-sized phone rules
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { FRAGMENT_MARKER, composeFragmentPage, composeRemotePage, remoteCspDirectives, scriptJson, stripCspMeta, type RemoteBoot } from '../remotePage.js';
import { renderWebviewHtml } from '../webviewLoader.js';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const BOOT: RemoteBoot = {
    page: { windowId: 'w1', panelId: 'remoteTestPage', params: { tab: 'x' } },
    nav: { home: '/', title: 'q1', tabs: [], waitingElsewhere: 0, notifications: { url: '/w/all/userNotifications', open: 0 } },
    readyTypes: ['ready'],
};
const OPTS = { panelId: 'remoteTestPage', nonce: 'N0nce', host: '192.168.68.52:19400', init: { label: '</script>ü' }, boot: BOOT };

describe('composing a remote page', () => {
    test('RPG-1: the composed page', () => {
        const raw = fs.readFileSync(path.join(EXT_ROOT, 'media', 'remoteTestPage', 'index.html'), 'utf8');
        const html = composeRemotePage(raw, OPTS);
        const at = (needle: string): number => { const i = html.indexOf(needle); assert.ok(i >= 0, needle); return i; };
        const host = at('<script src="/remote/host.js" nonce="N0nce"></script>');
        const nav = at('<script src="/remote/nav.js" nonce="N0nce"></script>');
        const pageScript = at('src="/media/remoteTestPage/main.js"');
        assert.ok(host < nav && nav < pageScript, 'the host script and the header bar before the page\'s script');
        assert.ok(at('/remote/theme-light.css" media="(prefers-color-scheme: light)"') < host);
        assert.ok(at('/remote/theme-dark.css" media="(prefers-color-scheme: dark)"') < host);
        assert.ok(at('href="/remote/phone.css"') < host);
        assert.ok(at('href="/remote/nav.css"') < host);
        assert.ok(at(`<script nonce="N0nce">window.__TOM_REMOTE__ = ${scriptJson(BOOT)};</script>`) < host, 'the boot data first');
        assert.ok(!/<script(?![^>]*nonce="N0nce")/.test(html), 'every script has the nonce');
        assert.equal((html.match(/Content-Security-Policy/g) ?? []).length, 1, 'one CSP: the page\'s own replaced');
        assert.match(html, /script-src 'self' 'nonce-N0nce'/);
        assert.match(html, /connect-src 'self' ws:\/\/192\.168\.68\.52:19400 wss:\/\/192\.168\.68\.52:19400/);
        assert.ok(!html.includes("default-src 'none'"), 'not the webview policy');
        assert.match(html, /window\.__INIT__ = \{"label":"\\u003c\/script>ü"\}/, '__INIT__, its </script> escaped');
        assert.ok(!html.includes('{{'), 'every placeholder filled');
        assert.ok(!scriptJson({ a: '</script>ü' }).includes('<'));
        assert.match(scriptJson({ a: 'ü' }), /\\u00fc/);
    });

    test('RPG-2: the fragment shell', () => {
        const shell = fs.readFileSync(path.join(EXT_ROOT, 'media', 'remote', 'fragmentShell.html'), 'utf8');
        assert.ok(shell.includes(FRAGMENT_MARKER));
        const html = composeFragmentPage(shell, '<div id="frag">$& $1 fragment</div>', { ...OPTS, panelId: 'questTodoPanel' });
        assert.match(html, /<script nonce="N0nce">var vscode = acquireVsCodeApi\(\);<\/script>/, 'defines the global vscode');
        assert.ok(html.includes('<div id="frag">$& $1 fragment</div>'), 'the fragment as written');
        assert.ok(html.indexOf('var vscode') < html.indexOf('src="/media/questTodoPanel/main.js"'));
        assert.ok(html.indexOf('src="/remote/host.js"') < html.indexOf('var vscode'), 'acquireVsCodeApi exists before the shell calls it');
        assert.throws(() => composeFragmentPage('<html><head></head><body></body></html>', 'x', OPTS), /no <!--tom-remote-fragment-->/);
    });

    test('RPG-3: the loader\'s cspMeta', () => {
        const params = { cspSource: 'vscode-resource:', nonce: 'n', baseUri: 'b', sharedUri: 's' };
        const plain = renderWebviewHtml('<html><head></head><body></body></html>', params);
        assert.match(plain, /default-src 'none'/, 'the standard CSP without the option');
        const custom = renderWebviewHtml('<html><head></head><body></body></html>', { ...params, cspMeta: '<meta http-equiv="Content-Security-Policy" content="x">' });
        assert.ok(custom.includes('content="x"') && !custom.includes("default-src 'none'"));
        const own = renderWebviewHtml('<html><head><meta http-equiv="Content-Security-Policy" content="own"></head><body></body></html>', { ...params, cspMeta: '<meta x>' });
        assert.ok(own.includes('content="own"') && !own.includes('<meta x>'), 'a page\'s own CSP is kept');
        assert.equal(stripCspMeta('<head><meta http-equiv="Content-Security-Policy" content="a"><title>t</title></head>'), '<head><title>t</title></head>');
        assert.deepEqual(remoteCspDirectives('n', 'evil host"').filter((d) => d.startsWith('connect-src')), ["connect-src 'self'"], 'an odd host is left out');
    });

    test('RPG-4: the phone\'s viewport on every remote page', () => {
        const viewports = (html: string): string[] => html.match(/<meta\b[^>]*name="viewport"[^>]*>/g) ?? [];
        for (const panelId of ['runsOverview', 'userNotifications']) {
            const raw = fs.readFileSync(path.join(EXT_ROOT, 'media', panelId, 'index.html'), 'utf8');
            assert.deepEqual(viewports(raw), [], `${panelId}: the webview page has none of its own`);
            const html = composeRemotePage(raw, { ...OPTS, panelId });
            const found = viewports(html);
            assert.equal(found.length, 1, panelId);
            assert.match(found[0], /content="width=device-width, initial-scale=1, viewport-fit=cover"/);
            assert.ok(html.indexOf(found[0]) < html.indexOf('href="/remote/phone.css"'), 'first in <head>');
        }
        const own = composeRemotePage('<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width"><title>t</title></head><body></body></html>', OPTS);
        assert.deepEqual(viewports(own), ['<meta name="viewport" content="width=device-width">'], 'a page\'s own viewport is kept, no second one');
        const shell = fs.readFileSync(path.join(EXT_ROOT, 'media', 'remote', 'fragmentShell.html'), 'utf8');
        assert.equal(viewports(composeFragmentPage(shell, '<p>x</p>', OPTS)).length, 1, 'the fragment shell\'s own');
    });

    test('RPG-5: the phone sizes', () => {
        const css = (...p: string[]): string => fs.readFileSync(path.join(EXT_ROOT, 'media', ...p), 'utf8');
        const phone = (text: string): string => { const i = text.indexOf('@media (max-width: 600px)'); assert.ok(i >= 0); return text.slice(i); };
        assert.match(phone(css('remote', 'phone.css')), /:root\s*\{[^}]*--vscode-font-size:\s*16px/, 'the size the pages\' body reads');
        for (const page of ['runsOverview', 'userNotifications']) {
            assert.match(css(page, 'style.css'), /body\s*\{[^}]*font-size:\s*var\(--vscode-font-size\)/, `${page} reads the variable`);
        }
        const runs = phone(css('runsOverview', 'style.css'));
        assert.match(runs, /body\.remote \.run \{[^}]*padding: 8px/);
        assert.match(runs, /body\.remote \.window-head \{[^}]*min-height: 44px/);
        assert.match(runs, /body\.remote \.run-line \.subject \{[^}]*white-space: normal/, 'a run\'s subject wraps instead of being cut');
        const notes = phone(css('userNotifications', 'style.css'));
        assert.match(notes, /body\.remote \.row-line \.title \{[^}]*white-space: normal/);
        assert.match(notes, /body\.remote \.row-action[^{]*\{[^}]*min-height: 44px/);
    });
});
