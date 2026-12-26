/**
 * Pairing per device (src/handlers/remotePairing-handler.ts): the broker's limits and outcomes, the helpers, and an
 * integration test on localhost through the real Remote Server with the real pairing hook.
 *
 *   RPA-1 the limits: three pending pairings at a time, five requests per address an hour; a further request refused
 *         without a notification; the hour passing frees the address; a six-digit code, the notification's text
 *   RPA-2 the outcomes: Allow pairs the device and answers its token once; Deny; no answer (timeout); a page at another
 *         address learns nothing; dismissing the notification is no answer
 *   RPA-3 the cookie (HttpOnly, SameSite=Strict, Secure only on HTTPS), the cookie reader, the next path, the pairing
 *         page rendered from media/remote/ (nonce, first-paint data, the notes)
 *   RPA-4 localhost integration: a browser without a token gets the pairing page (its files served unpaired, other
 *         files 401); POST /pair with a wrong Origin 403; the master's question with the code; Allow → the token cookie,
 *         then pages served, "last seen" noted; Deny and a timeout refuse; over HTTPS the cookie is Secure; the live
 *         channel with the token and the right Origin, refused with a wrong Origin (403) or without a token (401)
 *   RPA-5 revoke: here (the channel closes with 4003 at once, its push subscriptions deleted, the next request gets the pairing page) and from another
 *         window (the window request `remoteRevoke` taken by the master closes the channel)
 */

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/naming-convention -- the stub and the fakes; HTTP header names */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as http from 'http';
import * as https from 'https';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'remote-pairing-')));
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import { WebSocket } from 'ws';
import {
    REMOTE_COOKIE, REMOTE_MAX_PAIRINGS_PER_ADDRESS_HOUR, RemotePairingBroker, cookieValue, createRemotePairingHook, formatPairingCode,
    pairingNotificationText, remoteCookieHeader, renderPairingPage, revokeRemoteDevice, safeNextPath, type RemotePairingAnswer, type RemotePairingRequest,
} from '../remotePairing-handler.js';
import { REMOTE_CLOSE_REVOKED, startRemoteServer, type RemoteServerPlan } from '../remoteServer-handler.js';
import { RemoteDeviceStore } from '../../services/remoteDeviceStore.js';
import { RemotePushStore } from '../../services/remotePushStore.js';
import { RemoteMasterLock } from '../../services/remoteMasterLock.js';
import { configureWindowRequests, sendWindowRequest, takeWindowRequests } from '../../services/windowRequests.js';
import { createPanelAllowList } from '../../utils/remoteRoutes.js';
import { ensureRemoteServerCertificate, findOpenssl, readRemoteAuthority, remoteAuthorityFolder, remoteMobileconfig } from '../../services/remoteCertificates.js';

const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** A question the test answers by hand. */
function manualAsk() {
    const asked: Array<{ request: RemotePairingRequest; answer: (a: RemotePairingAnswer) => void }> = [];
    const ask = (request: RemotePairingRequest): Promise<RemotePairingAnswer> => new Promise((resolve) => { asked.push({ request, answer: resolve }); });
    return { asked, ask };
}

async function freePort(): Promise<number> {
    for (let i = 0; i < 50; i++) {
        const port = 20000 + Math.floor(Math.random() * 30000);
        const ok = await Promise.all(['127.0.0.1', '::1'].flatMap((h) => [port, port + 1].map((p) => new Promise<boolean>((resolve) => {
            const s = net.createServer();
            s.once('error', () => resolve(false));
            s.listen(p, h, () => s.close(() => resolve(true)));
        }))));
        if (ok.every(Boolean)) { return port; }
    }
    throw new Error('no free port');
}

describe('pairing per device', () => {
    test('RPA-1: the limits', async () => {
        let now = 1_000_000;
        const { asked, ask } = manualAsk();
        const broker = new RemotePairingBroker({ store: new RemoteDeviceStore(path.join(SANDBOX, 'rpa1')), ask, now: () => now });
        const results = [1, 2, 3, 4].map((i) => broker.request({ name: `D${i}`, address: `192.168.1.${i}` }));
        assert.deepEqual(results.map((r) => r.ok), [true, true, true, false]);
        assert.match(!results[3].ok ? results[3].reason : '', /too many pairings wait/);
        assert.equal(asked.length, 3, 'the fourth asked nothing');
        assert.match(results[0].ok ? results[0].code : '', /^\d{6}$/);
        assert.equal(broker.pendingCount, 3);
        broker.dispose();

        const b2 = new RemotePairingBroker({ store: new RemoteDeviceStore(path.join(SANDBOX, 'rpa1b')), ask: async () => 'deny', now: () => now });
        const fromOne: Array<ReturnType<RemotePairingBroker['request']>> = [];
        for (let i = 0; i <= REMOTE_MAX_PAIRINGS_PER_ADDRESS_HOUR; i++) {
            fromOne.push(b2.request({ name: 'X', address: '10.8.0.9' }));
            await tick(); // each one denied before the next: only the hourly limit counts
        }
        assert.deepEqual(fromOne.map((r) => r.ok), [true, true, true, true, true, false]);
        assert.match(!fromOne[5].ok ? fromOne[5].reason : '', /too many pairing requests from 10\.8\.0\.9 this hour/);
        assert.equal(b2.request({ name: 'Y', address: '10.8.0.10' }).ok, true, 'another address is not limited');
        now += 60 * 60_000 + 1;
        assert.equal(b2.request({ name: 'X', address: '10.8.0.9' }).ok, true, 'an hour later');
        b2.dispose();
        assert.equal(formatPairingCode('482913'), '482 913');
        assert.equal(pairingNotificationText({ name: 'iPhone Safari', address: '192.168.68.20', code: '482913' }), 'Remote control: pair iPhone Safari from 192.168.68.20? Code 482 913');
    });

    test('RPA-2: the outcomes', async () => {
        const store = new RemoteDeviceStore(path.join(SANDBOX, 'rpa2'));
        const { asked, ask } = manualAsk();
        const broker = new RemotePairingBroker({ store, ask, timeoutMs: 150 });
        const a = broker.request({ name: 'iPhone Safari', address: '127.0.0.1' });
        assert.ok(a.ok);
        assert.deepEqual(broker.state(a.id, '127.0.0.1'), { state: 'pending', code: a.code });
        assert.deepEqual(broker.state(a.id, '127.0.0.2'), { state: 'unknown' }, 'another address learns nothing');
        const waiting = broker.wait(a.id, '127.0.0.1', 5000);
        asked[0].answer('allow');
        const allowed = await waiting;
        assert.equal(allowed.state, 'allowed');
        assert.equal(allowed.state === 'allowed' && store.findByToken(allowed.token)?.name, 'iPhone Safari');
        assert.deepEqual(await broker.wait(a.id, '127.0.0.1', 10), { state: 'unknown' }, 'the token is answered once');

        const d = broker.request({ name: 'Mac', address: '127.0.0.1' });
        assert.ok(d.ok);
        asked[1].answer('deny');
        assert.deepEqual(await broker.wait(d.id, '127.0.0.1', 5000), { state: 'denied' });

        const t = broker.request({ name: 'Slow', address: '127.0.0.1' });
        assert.ok(t.ok);
        asked[2].answer(undefined);
        assert.deepEqual(await broker.wait(t.id, '127.0.0.1', 5000), { state: 'timeout' }, 'dismissed, then nobody answered');
        asked[2].answer('allow');
        await tick(5);
        assert.equal(store.list().length, 1, 'a late Allow pairs nothing');
        broker.dispose();
    });

    test('RPA-3: cookie, next path, page', () => {
        assert.equal(remoteCookieHeader('tok', false), `${REMOTE_COOKIE}=tok; Path=/; Max-Age=34560000; HttpOnly; SameSite=Strict`);
        assert.match(remoteCookieHeader('tok', true), /; SameSite=Strict; Secure$/);
        assert.equal(cookieValue('a=1; tom_remote=abc%3D; b=2', 'tom_remote'), 'abc=');
        assert.equal(cookieValue('a=1', 'tom_remote'), undefined);
        assert.equal(safeNextPath('/w/w1/qaPanel'), '/w/w1/qaPanel');
        for (const bad of ['//evil.example/', 'https://evil.example/', '/pair', '/pair/wait', '', null, '/a\\b']) { assert.equal(safeNextPath(bad), '/', String(bad)); }
        const page = renderPairingPage(EXT_ROOT, { secure: true, localhost: false, next: '/w/w1/qaPanel' });
        assert.match(page.html, new RegExp(`'nonce-${page.nonce}'`));
        assert.match(page.html, /<script nonce="[^"]+">window.__INIT__ = \{"secure":true,"localhost":false,"next":"\/w\/w1\/qaPanel"\};<\/script>/);
        assert.match(page.html, /src="\/remote\/pair\.js" defer/);
        assert.match(page.html, /href="\/remote\/pair\.css"/);
        assert.match(page.html, /installed home-screen page keeps its own storage/);
        assert.match(page.html, /Clicked through the certificate warning\? That works for browsing, but not for push notifications/);
        assert.match(page.html, /id="pairName"/);
    });

    test('RPA-4 and RPA-5: on localhost', async (t) => {
        const port = await freePort();
        const store = new RemoteDeviceStore(path.join(SANDBOX, 'rpa4'));
        const { asked, ask } = manualAsk();
        const broker = new RemotePairingBroker({ store, ask, timeoutMs: 400 });
        const openssl = await findOpenssl();
        const authority = readRemoteAuthority(remoteAuthorityFolder(EXT_ROOT));
        const cert = openssl.found ? await ensureRemoteServerCertificate({ folder: path.join(SANDBOX, 'remote'), authority, addresses: ['127.0.0.1'], openssl }) : undefined;
        const plan: RemoteServerPlan = {
            port,
            addresses: { localhost: ['::1'], lan: cert ? ['127.0.0.1'] : [], vpn: [], missing: [] },
            ...(cert ? { tls: { cert: fs.readFileSync(cert.certFile, 'utf8'), key: fs.readFileSync(cert.keyFile, 'utf8') } } : {}),
            authority: { certPem: authority.certPem, mobileconfig: remoteMobileconfig(authority), fingerprint256: authority.fingerprint256 },
            problems: [],
        };
        const server = await startRemoteServer(plan, {
            extensionRoot: EXT_ROOT,
            hooks: {
                pairing: createRemotePairingHook({ extensionRoot: EXT_ROOT, store, broker }),
                bridge: { servePage: (_q, res, ctx) => { res.writeHead(200); res.end(`page for ${ctx.deviceId}`); }, attach: () => undefined },
                panels: createPanelAllowList(['statusPage']),
            },
        });
        t.after(async () => { broker.dispose(); await server.close(); });
        const L = `http://[::1]:${port}`;
        const origin = `http://localhost:${port}`;
        const request = (url: string, opts: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> => new Promise((resolve, reject) => {
            const m = /^(https?):\/\/(\[[^\]]+\]|[^/:]+):(\d+)(\/.*)$/.exec(url)!;
            const lib = m[1] === 'https' ? https : http;
            const req = lib.request({ hostname: m[2].replace(/^\[|\]$/g, ''), port: Number(m[3]), path: m[4], method: opts.method ?? 'GET', headers: opts.headers ?? {}, agent: false, ...(m[1] === 'https' ? { ca: authority.certPem } : {}) }, (res) => {
                let body = '';
                res.on('data', (c) => { body += c; });
                res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
            });
            req.on('error', reject);
            req.end(opts.body);
        });
        /** Pair through the routes: POST, the question answered, the wait's answer. */
        const pair = async (base: string, pageOrigin: string, answer: RemotePairingAnswer | 'none'): Promise<{ status: number; body: any; cookie?: string }> => {
            const posted = await request(`${base}/pair`, { method: 'POST', headers: { origin: pageOrigin, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Test Browser' }) });
            assert.equal(posted.status, 201, posted.body);
            const { id, code } = JSON.parse(posted.body);
            assert.match(code, /^\d{3} \d{3}$/);
            const waiting = request(`${base}/pair/wait?id=${encodeURIComponent(id)}`);
            await tick(20);
            const question = asked[asked.length - 1];
            assert.equal(formatPairingCode(question.request.code), code, 'the question shows the page\'s code');
            assert.equal(question.request.name, 'Test Browser');
            if (answer !== 'none') { question.answer(answer); }
            const w = await waiting;
            const setCookie = w.headers['set-cookie']?.[0];
            return { status: w.status, body: JSON.parse(w.body), ...(setCookie ? { cookie: setCookie } : {}) };
        };

        await t.test('RPA-4: pairing', async () => {
            const unpaired = await request(`${L}/w/w1/statusPage`);
            assert.equal(unpaired.status, 200);
            assert.match(unpaired.body, /Pair this device/, 'the pairing page');
            assert.match(unpaired.body, /"next":"\/w\/w1\/statusPage"/);
            assert.equal(unpaired.headers['cache-control'], 'no-store');
            assert.match(String(unpaired.headers['content-security-policy']), /'nonce-/);
            assert.equal((await request(`${L}/remote/pair.js`)).status, 200, 'the page\'s script served unpaired');
            assert.equal((await request(`${L}/remote/pair.css`)).status, 200);
            assert.equal((await request(`${L}/remote/host.js`)).status, 401, 'other files need a device');
            assert.equal((await request(`${L}/media/statusPage/main.js`)).status, 401);
            const wrongOrigin = await request(`${L}/pair`, { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{"name":"x"}' });
            assert.equal(wrongOrigin.status, 403);
            const askedBefore = asked.length;
            assert.equal((await request(`${L}/pair`, { method: 'POST', headers: { origin }, body: 'not json' })).status, 400);
            assert.equal(asked.length, askedBefore, 'nothing asked');

            const allowed = await pair(L, origin, 'allow');
            assert.deepEqual(allowed.body, { state: 'allowed' });
            assert.match(allowed.cookie ?? '', /^tom_remote=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=\d+; HttpOnly; SameSite=Strict$/, 'no Secure on plain localhost');
            const token = /^tom_remote=([^;]+)/.exec(allowed.cookie!)![1];
            const device = store.findByToken(token)!;
            assert.equal(device.name, 'Test Browser');
            assert.equal(device.lastAddress, '::1');
            const page = await request(`${L}/w/w1/statusPage`, { headers: { cookie: `tom_remote=${token}` } });
            assert.deepEqual([page.status, page.body], [200, `page for ${device.id}`]);
            assert.equal((await request(`${L}/media/statusPage/main.js`, { headers: { cookie: `tom_remote=${token}` } })).status, 200);
            assert.equal((await request(`${L}/w/w1/statusPage`, { headers: { cookie: 'tom_remote=forged' } })).body.includes('Pair this device'), true, 'a forged token gets the pairing page');

            const denied = await pair(L, origin, 'deny');
            assert.deepEqual([denied.body, denied.cookie], [{ state: 'denied' }, undefined]);
            const timedOut = await pair(L, origin, 'none');
            assert.deepEqual([timedOut.body, timedOut.cookie], [{ state: 'timeout' }, undefined]);
            assert.equal((await request(`${L}/pair/wait?id=nothing`)).status, 404);

            if (cert) {
                const secure = await pair(`https://127.0.0.1:${port}`, `https://127.0.0.1:${port}`, 'allow');
                assert.match(secure.cookie ?? '', /; Secure$/, 'over HTTPS the cookie is Secure');
            } else {
                t.diagnostic('no openssl: the HTTPS pairing is not tested');
            }
        });

        await t.test('RPA-5: the live channel and revoke', async () => {
            // Five requests per address an hour: the pairings above used up ::1's; this device pairs on its own store entry.
            const { device, token } = store.pair({ name: 'Phone', address: '::1' });
            const open = (o: { origin?: string; cookie?: string }): Promise<{ ws?: WebSocket; status?: number }> => new Promise((resolve) => {
                const ws = new WebSocket(`ws://[::1]:${port}/live?page=p1`, { headers: o.cookie ? { cookie: o.cookie } : {}, ...(o.origin ? { origin: o.origin } : {}) });
                ws.once('open', () => resolve({ ws }));
                ws.once('unexpected-response', (_q, res) => { resolve({ status: res.statusCode }); ws.terminate(); });
                ws.once('error', () => resolve({}));
            });
            assert.equal((await open({ origin, cookie: 'tom_remote=forged' })).status, 401, 'without a valid token');
            assert.equal((await open({ origin: 'https://evil.example', cookie: `tom_remote=${token}` })).status, 403, 'a wrong Origin');
            const first = await open({ origin, cookie: `tom_remote=${token}` });
            assert.ok(first.ws, 'the token and the right Origin');

            // Revoked here: closed at once.
            const closed = new Promise<number>((resolve) => first.ws!.once('close', (code) => resolve(code)));
            // Its push subscriptions go with it (part-notifications); another device's stay.
            const pushStore = new RemotePushStore(path.join(SANDBOX, 'push'));
            pushStore.add({ deviceId: device.id, deviceName: 'Phone', origin, endpoint: 'https://push.example/1', keys: { p256dh: 'P', auth: 'A' } });
            pushStore.add({ deviceId: device.id, deviceName: 'Phone', origin, endpoint: 'https://push.example/2', keys: { p256dh: 'P', auth: 'A' } });
            pushStore.add({ deviceId: 'other-device', deviceName: 'iPad', origin, endpoint: 'https://push.example/3', keys: { p256dh: 'P', auth: 'A' } });
            const here = revokeRemoteDevice(device.id, {
                store, push: pushStore, closeHere: (id) => server.closeDeviceChannels(id), lock: new RemoteMasterLock(path.join(SANDBOX, 'nolock')),
                send: () => { throw new Error('not sent'); }, ownWindowId: 'master',
            });
            assert.deepEqual(here, { removed: true, closed: 1, subscriptions: 2 });
            assert.deepEqual(pushStore.list().map((p) => p.deviceId), ['other-device'], 'a revoked device\'s subscriptions are deleted');
            assert.equal(await closed, REMOTE_CLOSE_REVOKED);
            assert.match((await request(`${L}/`, { headers: { cookie: `tom_remote=${token}` } })).body, /Pair this device/, 'the next request gets the pairing page');

            // Revoked from another window: the window request reaches the master, which closes the channel.
            const second = store.pair({ name: 'Tablet', address: '::1' });
            const ch = await open({ origin, cookie: `tom_remote=${second.token}` });
            assert.ok(ch.ws);
            const closed2 = new Promise<number>((resolve) => ch.ws!.once('close', (code) => resolve(code)));
            const lockFolder = path.join(SANDBOX, 'lock5');
            const lock = new RemoteMasterLock(lockFolder);
            lock.take({ windowId: 'masterW', pid: process.pid, quest: 'al_the_bear' });
            const requests = path.join(SANDBOX, 'windows');
            configureWindowRequests(requests, 'otherW');
            const fromOther = revokeRemoteDevice(second.device.id, { store, closeHere: () => undefined, lock, send: (w, r) => sendWindowRequest(w, r), ownWindowId: 'otherW' });
            assert.deepEqual(fromOther, { removed: true, closed: 'sent', subscriptions: 0 });
            assert.equal(store.findByToken(second.token), undefined, 'removed from the store by the other window');
            configureWindowRequests(requests, 'masterW');
            const taken = takeWindowRequests({
                answerAsk: () => false, resumeRun: () => false,
                remoteRevoke: (id) => ({ ok: server.closeDeviceChannels(id) > 0 }),
            });
            assert.equal(taken, 1);
            assert.equal(await closed2, REMOTE_CLOSE_REVOKED);
            configureWindowRequests(undefined, undefined);
        });
    });
});
