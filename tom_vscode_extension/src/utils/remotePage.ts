/**
 * Composing a remote page (the idea remote_control, part-bridge, One loader composes every page): the page of
 * `media/<panelId>/` as VS Code shows it, rendered by utils/webviewLoader.ts's `renderWebviewHtml` with the server's
 * URIs (`/media/<panelId>`, `/media/shared`), and put first in `<head>` (`headFirst`):
 *
 * - the theme (`/remote/theme-light.css`, `/remote/theme-dark.css`, chosen by the device's `prefers-color-scheme`:
 *   the `--vscode-*` variables the pages read), the phone stylesheet `/remote/phone.css` and the header bar's
 *   `/remote/nav.css`;
 * - the boot data `window.__TOM_REMOTE__` (the page, the header bar's model, the messages that reload the page's state);
 * - the remote host script `/remote/host.js` (the message API the page acquires) and the header bar `/remote/nav.js`;
 * - the phone's viewport `<meta>` ({@link REMOTE_VIEWPORT_META}) when the page has none: a webview needs none, but
 *   without it a phone lays the page out at a desktop width (980 px on iOS) and shrinks it, and no phone rule
 *   (`max-width: 600px`) applies.
 *
 * The page's own CSP `<meta>` (written for a webview) is replaced by the remote policy ({@link remoteCspDirectives}):
 * scripts only from the server and with the page's nonce, the live channel to the same host. A page that is an
 * accordion fragment without an `index.html` of its own goes into `media/remote/fragmentShell.html`
 * ({@link composeFragmentPage}), which defines the global `vscode` those pages take from their wrapper.
 *
 * Pure (strings in, string out) and vscode-free. Tested in `__tests__/remotePage.test.ts`.
 */

import { renderWebviewHtml } from './webviewLoader';
import type { RemoteNavModel } from './remoteNav';
import type { RemotePageRef } from './remoteFrames';

/** The messages a page posts when it loads: a fresh session after a reconnect re-sends the one the page sent. */
export const REMOTE_READY_TYPES: readonly string[] = ['ready', 'webviewReady'];

/** What `window.__TOM_REMOTE__` holds. */
export interface RemoteBoot {
    page: RemotePageRef;
    nav: RemoteNavModel;
    readyTypes: readonly string[];
}

/** What a page is composed with. */
export interface RemotePageOptions {
    panelId: string;
    nonce: string;
    /** The request's Host (`192.168.68.52:19400`): the live channel's address in the CSP. */
    host: string;
    /** The page's first-paint data (`window.__INIT__`). */
    init?: Record<string, unknown>;
    boot: RemoteBoot;
    /** Extra stylesheet / script URLs the page needs (vendored files: `/vendor/…`). */
    extraStyleUrls?: string[];
    extraScriptUrls?: string[];
}

/** `value` as JSON for an inline script: `<` and every non-ASCII character escaped. */
export function scriptJson(value: unknown): string {
    return JSON.stringify(value).replace(/[<\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

/** The remote CSP's directives for a page with `nonce` served to `host`. */
export function remoteCspDirectives(nonce: string, host: string): string[] {
    const safeHost = /^[A-Za-z0-9.:[\]-]+$/.test(host) ? host : '';
    return [
        `default-src 'self'`,
        `script-src 'self' 'nonce-${nonce}'`,
        `style-src 'self' 'unsafe-inline'`,
        `img-src 'self' data: blob:`,
        `font-src 'self' data:`,
        `connect-src 'self'${safeHost ? ` ws://${safeHost} wss://${safeHost}` : ''}`,
        `object-src 'none'`,
        `base-uri 'none'`,
        `form-action 'self'`,
    ];
}

/** A page's CSP `<meta>` tags removed. */
export function stripCspMeta(html: string): string {
    return html.replace(/<meta\b[^>]*http-equiv\s*=\s*["']?Content-Security-Policy["']?[^>]*>\s*/gi, '');
}

/** The viewport of a remote page on a phone: its own width, not scaled. */
export const REMOTE_VIEWPORT_META = '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">';

/** Whether `html` has a viewport `<meta>` of its own. */
function hasViewportMeta(html: string): boolean {
    return /<meta\b[^>]*\bname\s*=\s*["']?viewport\b/i.test(html);
}

/** The snippets the remote puts first in `<head>`, in order. */
export function remoteHeadFirst(boot: RemoteBoot): string[] {
    return [
        '<link rel="stylesheet" href="/remote/theme-light.css" media="(prefers-color-scheme: light)">',
        '<link rel="stylesheet" href="/remote/theme-dark.css" media="(prefers-color-scheme: dark)">',
        '<link rel="stylesheet" href="/remote/phone.css">',
        '<link rel="stylesheet" href="/remote/nav.css">',
        // The home-screen app (part-notifications: push reaches an iPhone page only once it is installed).
        '<link rel="manifest" href="/remote/manifest.webmanifest">',
        '<link rel="apple-touch-icon" href="/remote/icons/icon-180.png">',
        '<meta name="apple-mobile-web-app-capable" content="yes">',
        `<script>window.__TOM_REMOTE__ = ${scriptJson(boot)};</script>`,
        '<script src="/remote/host.js"></script>',
        '<script src="/remote/nav.js"></script>',
        '<script src="/remote/push.js"></script>',
    ];
}

/** Compose `raw` (a page's `index.html`) as a remote page (see the module comment). */
export function composeRemotePage(raw: string, opts: RemotePageOptions): string {
    return renderWebviewHtml(stripCspMeta(raw), {
        cspSource: "'self'",
        nonce: opts.nonce,
        baseUri: `/media/${opts.panelId}`,
        sharedUri: '/media/shared',
        ...(opts.init !== undefined ? { init: opts.init } : {}),
        ...(opts.extraStyleUrls?.length ? { extraStyleUrls: opts.extraStyleUrls } : {}),
        ...(opts.extraScriptUrls?.length ? { extraScriptUrls: opts.extraScriptUrls } : {}),
        headFirst: [...(hasViewportMeta(raw) ? [] : [REMOTE_VIEWPORT_META]), ...remoteHeadFirst(opts.boot)],
        cspMeta: `<meta http-equiv="Content-Security-Policy" content="${remoteCspDirectives(opts.nonce, opts.host).join('; ')}">`,
    });
}

/** The marker in `fragmentShell.html` the fragment's HTML replaces. */
export const FRAGMENT_MARKER = '<!--tom-remote-fragment-->';

/** Compose an accordion fragment (`fragmentHtml`, its body) inside the shell `shellRaw` as a remote page. */
export function composeFragmentPage(shellRaw: string, fragmentHtml: string, opts: RemotePageOptions): string {
    if (!shellRaw.includes(FRAGMENT_MARKER)) { throw new Error(`the fragment shell has no ${FRAGMENT_MARKER}`); }
    return composeRemotePage(shellRaw.replace(FRAGMENT_MARKER, () => fragmentHtml), opts);
}
