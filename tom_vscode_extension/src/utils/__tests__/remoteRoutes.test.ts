/**
 * The Remote Server's routes (src/utils/remoteRoutes.ts).
 *
 *   RRT-1 every route of the section matched, with its parts; methods (HEAD as GET, POST only on /pair, 405 else)
 *   RRT-2 refused paths: `..`, `.`, encoded slashes and backslashes, a NUL, hidden files, malformed escapes; unknown
 *         paths 404
 *   RRT-3 the panel allow-list: a file of a registered panel served from its folder, an unregistered one not; shared,
 *         vendor (a fixed map) and the remote's own files; never outside the extension's folder
 *   RRT-4 the security headers (CSP with the nonce, nosniff, no-referrer, no-store on pages); the content types
 *   RRT-5 the push routes (the key, subscribe and unsubscribe: POST only), the app icons, push.js; the shipped browser
 *         files and the manifest (start URL /, standalone, the icons, the host named by the server)
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import {
    REMOTE_VENDOR_FILES, createPanelAllowList, isAuthorityRoute, isOpenRoute, isPushRoute, isRemoteRoute, matchRemoteRoute, remoteContentType,
    remoteSecurityHeaders, remoteStaticFile, type RemoteRoute,
} from '../remoteRoutes.js';

const ROOT = path.resolve('/ext');
const EXT = path.resolve(__dirname, '..', '..', '..');

describe('the remote routes', () => {
    test('RRT-1: the routes', () => {
        assert.deepEqual(matchRemoteRoute('GET', '/'), { kind: 'start' });
        assert.deepEqual(matchRemoteRoute('GET', '/w/abc12345_def67890/qaPanel'), { kind: 'windowPage', windowId: 'abc12345_def67890', panelId: 'qaPanel' });
        assert.deepEqual(matchRemoteRoute('GET', '/media/qaPanel/js/main.js?v=3'), { kind: 'mediaFile', panelId: 'qaPanel', file: 'js/main.js' });
        assert.deepEqual(matchRemoteRoute('GET', '/media/shared/tabs.css'), { kind: 'sharedFile', file: 'tabs.css' });
        assert.deepEqual(matchRemoteRoute('GET', '/vendor/codicon.css'), { kind: 'vendorFile', file: 'codicon.css' });
        assert.deepEqual(matchRemoteRoute('GET', '/remote/host.js'), { kind: 'remoteFile', file: 'host.js' });
        assert.deepEqual(matchRemoteRoute('GET', '/remote/manifest.webmanifest'), { kind: 'remoteFile', file: 'manifest.webmanifest' });
        assert.deepEqual(matchRemoteRoute('GET', '/pair'), { kind: 'pairPage' });
        assert.deepEqual(matchRemoteRoute('POST', '/pair'), { kind: 'pairPost' });
        assert.deepEqual(matchRemoteRoute('GET', '/pair/wait?id=1'), { kind: 'pairWait' });
        assert.deepEqual(matchRemoteRoute('GET', '/ca.crt'), { kind: 'caCert' });
        assert.deepEqual(matchRemoteRoute('HEAD', '/ca.mobileconfig'), { kind: 'caProfile' });
        assert.deepEqual(matchRemoteRoute('GET', '/live?page=p1'), { kind: 'live', pageId: 'p1' });
        assert.deepEqual(matchRemoteRoute('GET', '/live?page=a%20b'), { kind: 'live' }, 'a page id with other characters is dropped');
        assert.deepEqual(matchRemoteRoute('POST', '/'), { kind: 'methodNotAllowed', status: 405, allow: 'GET, HEAD' });
        assert.deepEqual(matchRemoteRoute('DELETE', '/pair'), { kind: 'methodNotAllowed', status: 405, allow: 'GET, HEAD, POST' });
        const open = (u: string): boolean => isOpenRoute(matchRemoteRoute('GET', u) as RemoteRoute);
        assert.deepEqual(['/ca.crt', '/pair', '/', '/media/shared/x.css'].map(open), [true, true, false, false]);
        assert.equal(isAuthorityRoute(matchRemoteRoute('GET', '/ca.mobileconfig') as RemoteRoute), true);
        assert.equal(isAuthorityRoute(matchRemoteRoute('GET', '/pair') as RemoteRoute), false);
    });

    test('RRT-5: the push routes and the icons (part-notifications)', () => {
        assert.deepEqual(matchRemoteRoute('GET', '/remote/push/key'), { kind: 'pushKey' });
        assert.deepEqual(matchRemoteRoute('POST', '/remote/push/subscribe'), { kind: 'pushSubscribe' });
        assert.deepEqual(matchRemoteRoute('POST', '/remote/push/unsubscribe'), { kind: 'pushUnsubscribe' });
        assert.deepEqual(matchRemoteRoute('GET', '/remote/push/subscribe'), { kind: 'methodNotAllowed', status: 405, allow: 'POST' });
        assert.deepEqual(matchRemoteRoute('GET', '/remote/push/other'), { kind: 'notFound', status: 404 });
        assert.deepEqual(matchRemoteRoute('GET', '/remote/icons/icon-192.png'), { kind: 'iconFile', file: 'icon-192.png' });
        assert.deepEqual(matchRemoteRoute('GET', '/remote/icons/other.png'), { kind: 'notFound', status: 404 });
        assert.deepEqual(matchRemoteRoute('GET', '/remote/push.js'), { kind: 'remoteFile', file: 'push.js' });
        assert.equal(isPushRoute(matchRemoteRoute('GET', '/remote/push/key') as RemoteRoute), true);
        assert.equal(isPushRoute(matchRemoteRoute('GET', '/remote/sw.js') as RemoteRoute), false);
        assert.equal(isOpenRoute(matchRemoteRoute('POST', '/remote/push/subscribe') as RemoteRoute), false, 'push needs a paired device');
        const allow = createPanelAllowList();
        assert.equal(remoteStaticFile(ROOT, { kind: 'iconFile', file: 'icon-512.png' }, allow), path.join(ROOT, 'media', 'remote', 'icons', 'icon-512.png'));
        for (const f of ['icon-180.png', 'icon-192.png', 'icon-512.png']) { assert.ok(fs.existsSync(path.join(EXT, 'media', 'remote', 'icons', f)), `${f} shipped`); }
        for (const f of ['sw.js', 'push.js', 'manifest.webmanifest']) { assert.ok(fs.existsSync(path.join(EXT, 'media', 'remote', f)), `${f} shipped`); }
        const manifest = JSON.parse(fs.readFileSync(path.join(EXT, 'media', 'remote', 'manifest.webmanifest'), 'utf8'));
        assert.deepEqual([manifest.start_url, manifest.display, manifest.icons.map((i: { sizes: string }) => i.sizes)], ['/', 'standalone', ['180x180', '192x192', '512x512']]);
        assert.match(manifest.name, /^Tom AI Remote — \{\{host\}\}$/, 'the server names the host');
    });

    test('RRT-2: refused and unknown paths', () => {
        for (const bad of ['/media/qaPanel/../../package.json', '/media/qaPanel/%2e%2e/x.js', '/media/qaPanel/a%2Fb.js', '/media/qaPanel/a%5cb.js',
            '/media/qaPanel/a\\b.js', '/media/qaPanel/.env', '/media/shared/./x.css', '/media/qaPanel/x%00.js', '/media/qaPanel/%E0%A4%A', '/w/a b/c', 'relative']) {
            const m = matchRemoteRoute('GET', bad);
            assert.equal(isRemoteRoute(m), false, bad);
            assert.equal((m as { status: number }).status, 400, bad);
        }
        for (const unknown of ['/nothing', '/remote/other.js', '/vendor/lodash.js', '/vendor/../x', '/w/only-one', '/ca.crt/x', '/live/x', '/media/qaPanel']) {
            const m = matchRemoteRoute('GET', unknown);
            assert.equal(isRemoteRoute(m), false, unknown);
            assert.ok([404, 400].includes((m as { status: number }).status), unknown);
        }
    });

    test('RRT-3: the panel allow-list and the files', () => {
        const allow = createPanelAllowList();
        const file = (u: string): string | undefined => remoteStaticFile(ROOT, matchRemoteRoute('GET', u) as RemoteRoute, allow);
        assert.equal(file('/media/qaPanel/main.js'), undefined, 'not registered');
        allow.register('qaPanel');
        allow.register('bad id');
        assert.deepEqual(allow.list(), ['qaPanel']);
        assert.equal(file('/media/qaPanel/js/main.js'), path.join(ROOT, 'media', 'qaPanel', 'js', 'main.js'));
        assert.equal(file('/media/shared/tabs.css'), path.join(ROOT, 'media', 'shared', 'tabs.css'));
        assert.equal(file('/remote/phone.css'), path.join(ROOT, 'media', 'remote', 'phone.css'));
        assert.equal(file('/vendor/codicon.ttf'), path.join(ROOT, ...REMOTE_VENDOR_FILES['codicon.ttf'].split('/')));
        allow.register('remote');
        assert.equal(file('/media/remote/host.js'), undefined, 'the remote folder only through /remote/');
        allow.unregister('qaPanel');
        assert.equal(file('/media/qaPanel/js/main.js'), undefined);
        assert.equal(remoteStaticFile(ROOT, { kind: 'mediaFile', panelId: 'shared', file: '../../x' }, createPanelAllowList(['shared'])), undefined);
        assert.equal(remoteStaticFile(ROOT, { kind: 'sharedFile', file: '../../../etc/passwd' }, allow), undefined, 'never outside its folder');
        assert.equal(remoteStaticFile(ROOT, { kind: 'start' }, allow), undefined);
    });

    test('RRT-4: the security headers and the content types', () => {
        const page = remoteSecurityHeaders({ page: true, nonce: 'n0nce' });
        assert.match(page['Content-Security-Policy'], /script-src 'self' 'nonce-n0nce'/);
        assert.match(page['Content-Security-Policy'], /frame-ancestors 'none'/);
        assert.equal(page['X-Content-Type-Options'], 'nosniff');
        assert.equal(page['Referrer-Policy'], 'no-referrer');
        assert.equal(page['Cache-Control'], 'no-store');
        const file = remoteSecurityHeaders();
        assert.match(file['Content-Security-Policy'], /script-src 'self';/);
        assert.equal(file['Cache-Control'], undefined, 'files may be cached');
        assert.equal(remoteContentType('a/main.js'), 'text/javascript; charset=utf-8');
        assert.equal(remoteContentType('x.mobileconfig'), 'application/x-apple-aspen-config');
        assert.equal(remoteContentType('x.bin'), 'application/octet-stream');
    });
});
