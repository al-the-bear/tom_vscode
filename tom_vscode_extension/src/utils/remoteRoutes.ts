/**
 * The Remote Server's routes (the idea remote_control, part-server, HTTP routes): one router for every listener.
 *
 * - {@link matchRemoteRoute}: a method and a request URL to the route it names, or why none — an unknown path
 *   (404), a refused path (`..`, an encoded slash or backslash, a hidden segment, a NUL; 400), a wrong method (405).
 * - {@link createPanelAllowList}: the panel ids whose `media/<panelId>/` files may be served. The bridge registers
 *   its pages there; nothing is served by a free path.
 * - {@link remoteStaticFile}: the file a static route serves, inside the extension's folder, or undefined.
 * - {@link remoteSecurityHeaders}: the headers every response carries (Content-Security-Policy, nosniff,
 *   no-referrer; `Cache-Control: no-store` on pages).
 * - {@link isAuthorityRoute}: the two routes the plain port + 1 serves (`/ca.crt`, `/ca.mobileconfig`).
 * - {@link isPushRoute}: `GET /remote/push/key`, `POST /remote/push/subscribe`, `POST /remote/push/unsubscribe`
 *   (part-notifications); the app icons `GET /remote/icons/<file>`.
 *
 * Pure and vscode-free (path joins only). Tested in `__tests__/remoteRoutes.test.ts`.
 */

/* eslint-disable @typescript-eslint/naming-convention -- HTTP header names and file names are keys here */
import * as path from 'path';

/** A route of the Remote Server. */
export type RemoteRoute =
    | { kind: 'start' }
    | { kind: 'windowPage'; windowId: string; panelId: string }
    | { kind: 'mediaFile'; panelId: string; file: string }
    | { kind: 'sharedFile'; file: string }
    | { kind: 'vendorFile'; file: string }
    | { kind: 'remoteFile'; file: RemoteOwnFile }
    | { kind: 'iconFile'; file: string }
    | { kind: 'pushKey' }
    | { kind: 'pushSubscribe' }
    | { kind: 'pushUnsubscribe' }
    | { kind: 'pairPage' }
    | { kind: 'pairPost' }
    | { kind: 'pairWait' }
    | { kind: 'caCert' }
    | { kind: 'caProfile' }
    | { kind: 'live'; pageId?: string };

/** Why no route was matched, with the status it is answered with. */
export type RemoteRouteMiss =
    | { kind: 'notFound'; status: 404 }
    | { kind: 'badPath'; status: 400; reason: string }
    | { kind: 'methodNotAllowed'; status: 405; allow: string };

/** The remote's own files (`GET /remote/<file>`), served from `media/remote/`. */
export const REMOTE_OWN_FILES = ['host.js', 'phone.css', 'nav.js', 'nav.css', 'theme-light.css', 'theme-dark.css', 'sw.js', 'manifest.webmanifest', 'push.js', 'pair.js', 'pair.css', 'runList.js', 'runList.css'] as const;

/** The app icons (`GET /remote/icons/<file>`), served from `media/remote/icons/`. */
export const REMOTE_ICON_FILES: readonly string[] = ['icon-180.png', 'icon-192.png', 'icon-512.png'];

/** The push routes (part-notifications): the public key, subscribe and unsubscribe; the push hook answers them. */
export function isPushRoute(route: RemoteRoute): boolean {
    return route.kind === 'pushKey' || route.kind === 'pushSubscribe' || route.kind === 'pushUnsubscribe';
}

/** The remote's own files an unpaired browser needs: the pairing page's script and stylesheet. */
export const REMOTE_PAIRING_FILES: readonly RemoteOwnFile[] = ['pair.js', 'pair.css'];
export type RemoteOwnFile = typeof REMOTE_OWN_FILES[number];

/**
 * The vendored files (`GET /vendor/<file>`): a fixed map from the served name to its file in the extension's
 * `node_modules` (what the webviews load from there). Any other name is not served.
 */
export const REMOTE_VENDOR_FILES: Readonly<Record<string, string>> = Object.freeze({
    'marked.umd.js': 'node_modules/marked/lib/marked.umd.js',
    'mermaid.min.js': 'node_modules/mermaid/dist/mermaid.min.js',
    'codicon.css': 'node_modules/@vscode/codicons/dist/codicon.css',
    'codicon.ttf': 'node_modules/@vscode/codicons/dist/codicon.ttf',
});

/** A panel id, a window id: letters, digits, `_` and `-`. */
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
/** One segment of a file path below an allowed folder: no hidden files, no `..`. */
const FILE_SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

/** The routes that answer something to a page (pages get `Cache-Control: no-store`). */
export const REMOTE_PAGE_ROUTES: ReadonlySet<RemoteRoute['kind']> = new Set(['start', 'windowPage', 'pairPage']);

/** A route that pairing does not guard: the authority (to install it before anything else) and pairing itself. */
export function isOpenRoute(route: RemoteRoute): boolean {
    return route.kind === 'caCert' || route.kind === 'caProfile' || isPairingRoute(route) || isPairingFile(route);
}

/** The pairing routes the pairing hook answers. */
export function isPairingRoute(route: RemoteRoute): boolean {
    return route.kind === 'pairPage' || route.kind === 'pairPost' || route.kind === 'pairWait';
}

/** The pairing page's own files, served to an unpaired browser. */
export function isPairingFile(route: RemoteRoute): boolean {
    return route.kind === 'remoteFile' && REMOTE_PAIRING_FILES.includes(route.file);
}

/** The two routes the plain port + 1 serves. */
export function isAuthorityRoute(route: RemoteRoute): boolean {
    return route.kind === 'caCert' || route.kind === 'caProfile';
}

function badPath(reason: string): RemoteRouteMiss {
    return { kind: 'badPath', status: 400, reason };
}

/** A relative file path below an allowed folder, checked segment by segment; undefined when refused. */
function safeFile(segments: readonly string[]): string | undefined {
    if (!segments.length || !segments.every((s) => FILE_SEGMENT.test(s) && s !== '..' && !s.includes('..'))) { return undefined; }
    return segments.join('/');
}

/**
 * The route `method` and `url` (a request target: path and query) name. The raw path is checked before decoding:
 * encoded slashes and backslashes (`%2F`, `%5C`), a backslash, a NUL and malformed escapes are refused, then every
 * segment is decoded and checked.
 */
export function matchRemoteRoute(method: string | undefined, url: string | undefined): RemoteRoute | RemoteRouteMiss {
    const target = url ?? '/';
    const q = target.indexOf('?');
    const rawPath = q >= 0 ? target.slice(0, q) : target;
    const query = new URLSearchParams(q >= 0 ? target.slice(q + 1) : '');
    if (!rawPath.startsWith('/')) { return badPath('the path does not start with /'); }
    if (/%2f|%5c|%00/i.test(rawPath) || rawPath.includes('\\') || rawPath.includes('\0')) { return badPath('an encoded slash, a backslash or a NUL in the path'); }
    let segments: string[];
    try {
        segments = rawPath.split('/').slice(1).map((s) => decodeURIComponent(s));
    } catch {
        return badPath('a malformed escape in the path');
    }
    if (segments.some((s) => s === '..' || s === '.')) { return badPath('a `..` or `.` segment'); }
    if (segments.length > 1 && segments[segments.length - 1] === '') { segments = segments.slice(0, -1); }
    const m = (method ?? 'GET').toUpperCase();
    const get = (route: RemoteRoute): RemoteRoute | RemoteRouteMiss => (m === 'GET' || m === 'HEAD' ? route : { kind: 'methodNotAllowed', status: 405, allow: 'GET, HEAD' });
    const [first, ...rest] = segments;

    if (segments.length === 1 && first === '') { return get({ kind: 'start' }); }
    switch (first) {
        case 'w': {
            if (rest.length !== 2 || !ID.test(rest[0]) || !ID.test(rest[1])) { return rest.length === 2 ? badPath('a window or panel id with other characters than letters, digits, _ and -') : { kind: 'notFound', status: 404 }; }
            return get({ kind: 'windowPage', windowId: rest[0], panelId: rest[1] });
        }
        case 'media': {
            if (rest[0] === 'shared') {
                const file = safeFile(rest.slice(1));
                return file ? get({ kind: 'sharedFile', file }) : badPath('a refused file path');
            }
            if (rest.length < 2 || !ID.test(rest[0])) { return { kind: 'notFound', status: 404 }; }
            const file = safeFile(rest.slice(1));
            return file ? get({ kind: 'mediaFile', panelId: rest[0], file }) : badPath('a refused file path');
        }
        case 'vendor': {
            if (rest.length === 1 && Object.prototype.hasOwnProperty.call(REMOTE_VENDOR_FILES, rest[0])) { return get({ kind: 'vendorFile', file: rest[0] }); }
            return { kind: 'notFound', status: 404 };
        }
        case 'remote': {
            if (rest.length === 1 && (REMOTE_OWN_FILES as readonly string[]).includes(rest[0])) { return get({ kind: 'remoteFile', file: rest[0] as RemoteOwnFile }); }
            if (rest.length === 2 && rest[0] === 'icons' && REMOTE_ICON_FILES.includes(rest[1])) { return get({ kind: 'iconFile', file: rest[1] }); }
            if (rest.length === 2 && rest[0] === 'push') {
                const post = (route: RemoteRoute): RemoteRoute | RemoteRouteMiss => (m === 'POST' ? route : { kind: 'methodNotAllowed', status: 405, allow: 'POST' });
                if (rest[1] === 'key') { return get({ kind: 'pushKey' }); }
                if (rest[1] === 'subscribe') { return post({ kind: 'pushSubscribe' }); }
                if (rest[1] === 'unsubscribe') { return post({ kind: 'pushUnsubscribe' }); }
            }
            return { kind: 'notFound', status: 404 };
        }
        case 'pair': {
            if (rest.length === 0) {
                if (m === 'POST') { return { kind: 'pairPost' }; }
                return m === 'GET' || m === 'HEAD' ? { kind: 'pairPage' } : { kind: 'methodNotAllowed', status: 405, allow: 'GET, HEAD, POST' };
            }
            if (rest.length === 1 && rest[0] === 'wait') { return get({ kind: 'pairWait' }); }
            return { kind: 'notFound', status: 404 };
        }
        case 'ca.crt': return rest.length ? { kind: 'notFound', status: 404 } : get({ kind: 'caCert' });
        case 'ca.mobileconfig': return rest.length ? { kind: 'notFound', status: 404 } : get({ kind: 'caProfile' });
        case 'live': {
            if (rest.length) { return { kind: 'notFound', status: 404 }; }
            const page = query.get('page') ?? undefined;
            if (m !== 'GET') { return { kind: 'methodNotAllowed', status: 405, allow: 'GET' }; }
            return { kind: 'live', ...(page && ID.test(page) ? { pageId: page } : {}) };
        }
        default: return { kind: 'notFound', status: 404 };
    }
}

/** Whether a match is a route (not a miss). */
export function isRemoteRoute(match: RemoteRoute | RemoteRouteMiss): match is RemoteRoute {
    return !('status' in match);
}

/** The panel ids whose files may be served: the bridge registers its pages. */
export interface PanelAllowList {
    isAllowed(panelId: string): boolean;
    register(panelId: string): void;
    unregister(panelId: string): void;
    list(): string[];
}

/** A panel allow-list, empty until the bridge registers its pages. */
export function createPanelAllowList(initial: readonly string[] = []): PanelAllowList {
    const ids = new Set(initial.filter((id) => ID.test(id)));
    return {
        isAllowed: (panelId) => ids.has(panelId),
        register: (panelId) => { if (ID.test(panelId)) { ids.add(panelId); } },
        unregister: (panelId) => { ids.delete(panelId); },
        list: () => [...ids].sort(),
    };
}

/**
 * The file a static route serves, under the extension's folder `extensionRoot`: `media/<panelId>/<file>` (only for an
 * allowed panel), `media/shared/<file>`, a vendored file of {@link REMOTE_VENDOR_FILES}, `media/remote/<file>`. Undefined for any other route,
 * a panel not allowed, or a path that would leave its folder.
 */
export function remoteStaticFile(extensionRoot: string, route: RemoteRoute, allow: PanelAllowList): string | undefined {
    let folder: string;
    let file: string;
    switch (route.kind) {
        case 'mediaFile':
            if (!allow.isAllowed(route.panelId) || route.panelId === 'shared' || route.panelId === 'remote') { return undefined; }
            folder = path.join(extensionRoot, 'media', route.panelId); file = route.file; break;
        case 'sharedFile': folder = path.join(extensionRoot, 'media', 'shared'); file = route.file; break;
        case 'vendorFile': {
            const rel = REMOTE_VENDOR_FILES[route.file];
            return rel ? path.join(extensionRoot, ...rel.split('/')) : undefined;
        }
        case 'remoteFile': folder = path.join(extensionRoot, 'media', 'remote'); file = route.file; break;
        case 'iconFile': folder = path.join(extensionRoot, 'media', 'remote', 'icons'); file = route.file; break;
        default: return undefined;
    }
    const full = path.resolve(folder, file);
    const root = path.resolve(folder) + path.sep;
    return full.startsWith(root) ? full : undefined;
}

/** The content type of a served file by its extension. */
export function remoteContentType(file: string): string {
    const ext = path.extname(file).toLowerCase();
    switch (ext) {
        case '.html': return 'text/html; charset=utf-8';
        case '.js': case '.mjs': return 'text/javascript; charset=utf-8';
        case '.css': return 'text/css; charset=utf-8';
        case '.json': return 'application/json; charset=utf-8';
        case '.webmanifest': return 'application/manifest+json; charset=utf-8';
        case '.svg': return 'image/svg+xml';
        case '.png': return 'image/png';
        case '.ico': return 'image/x-icon';
        case '.woff2': return 'font/woff2';
        case '.ttf': return 'font/ttf';
        case '.map': return 'application/json; charset=utf-8';
        case '.crt': return 'application/x-x509-ca-cert';
        case '.mobileconfig': return 'application/x-apple-aspen-config';
        default: return 'application/octet-stream';
    }
}

/**
 * The security headers of a response: a Content-Security-Policy that allows scripts only from the server itself (and
 * the composed host script's `nonce` when given), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
 * and on pages `Cache-Control: no-store`.
 */
export function remoteSecurityHeaders(opts: { page?: boolean; nonce?: string } = {}): Record<string, string> {
    const script = opts.nonce ? `'self' 'nonce-${opts.nonce}'` : `'self'`;
    const headers: Record<string, string> = {
        'Content-Security-Policy': [
            `default-src 'self'`,
            `script-src ${script}`,
            `style-src 'self' 'unsafe-inline'`,
            `img-src 'self' data: blob:`,
            `font-src 'self' data:`,
            `connect-src 'self'`,
            `object-src 'none'`,
            `base-uri 'none'`,
            `frame-ancestors 'none'`,
            `form-action 'self'`,
        ].join('; '),
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
    };
    if (opts.page) { headers['Cache-Control'] = 'no-store'; }
    return headers;
}
