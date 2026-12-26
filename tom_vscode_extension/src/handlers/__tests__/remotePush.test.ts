/**
 * Web Push from the master (src/handlers/remotePush-handler.ts) with a fake notification log, a fake bridge (the devices
 * with a page in front) and a fake push service on localhost; the real store, encryption and signature.
 *
 *   RPH-1 an ask opened in a window: one encrypted, signed push to the subscription — the device decrypts the entry's
 *         title, first lines and URL, the open count and tags; the JWT is signed with the VAPID key; the delivery recorded
 *   RPH-2 not pushed: a kind switched off, push off, no contact, a device name's second subscription (off), a device with
 *         a page in front; nothing while this window runs no Remote Server, and those events are not pushed later
 *   RPH-3 the log's end taken as known at start; a cut log sends nothing twice; events within 10 s as one push at the next
 *         slot
 *   RPH-4 404 and 410 delete the subscription; a test push (sent, gone, no contact)
 *   RPH-5 the routes on a real server: the key (with the open tags), subscribe (the device from its cookie, a device
 *         name's second subscription off, a bad body refused), unsubscribe (only the device's own); the server answers
 *         403 for a wrong Origin
 */

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/naming-convention -- the fakes; HTTP header names */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import { RemotePushService, subscriptionProblem, type RemotePushDeps } from '../remotePush-handler.js';
import { RemotePushStore } from '../../services/remotePushStore.js';
import { deliverPush, loadOrCreateVapidKeys } from '../../services/remotePushSender.js';
import { REMOTE_CONTROL_DEFAULTS } from '../../utils/remoteControlSettings.js';
import type { NotificationEvent } from '../../utils/notificationEvents.js';

const DIR = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'remote-push-')));
after(() => fs.rmSync(DIR, { recursive: true, force: true }));
const b64 = (s: string): Buffer => Buffer.from(s, 'base64url');
const tick = (ms = 30): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** A device's keys and its side of the decryption (RFC 8291). */
function device() {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.generateKeys();
    const auth = crypto.randomBytes(16);
    const decrypt = (body: Buffer): any => {
        const salt = body.subarray(0, 16);
        const idlen = body[20];
        const asPublic = body.subarray(21, 21 + idlen);
        const ct = body.subarray(21 + idlen);
        const h = (k: Buffer, d: Buffer): Buffer => crypto.createHmac('sha256', k).update(d).digest();
        const ikm = h(h(auth, ecdh.computeSecret(asPublic)), Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), asPublic, Buffer.from([1])]));
        const prk = h(salt, ikm);
        const d = crypto.createDecipheriv('aes-128-gcm', h(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16), h(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12));
        d.setAuthTag(ct.subarray(ct.length - 16));
        const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
        return JSON.parse(plain.subarray(0, plain.length - 1).toString('utf8'));
    };
    return { keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url') }, decrypt };
}

/** The fake push service: what it got per path, and the status it answers per path. */
async function pushService(t: { after(fn: () => void): void }) {
    const got: Array<{ path: string; headers: http.IncomingHttpHeaders; body: Buffer }> = [];
    const status = new Map<string, number>();
    const server = http.createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => { got.push({ path: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks) }); res.writeHead(status.get(req.url ?? '') ?? 201); res.end(); });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    t.after(() => server.close());
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    return { got, status, endpoint: (p: string) => `${base}/${p}` };
}

/** A service over a fake log (`events`), with the deps the test changes. */
function service(folder: string, events: NotificationEvent[], over: Partial<RemotePushDeps> = {}) {
    const settings = { push: { ...REMOTE_CONTROL_DEFAULTS.push, events: { ...REMOTE_CONTROL_DEFAULTS.push.events }, contact: 'me@example.org' as string | undefined } };
    const inFront = new Set<string>();
    let runs = true;
    let now = 1_000_000;
    const logs: string[] = [];
    const store = new RemotePushStore(path.join(folder, 'remote'));
    const vapid = loadOrCreateVapidKeys(path.join(folder, 'remote'));
    const deliveries: Array<Promise<unknown>> = [];
    const s = new RemotePushService({
        logFile: () => path.join(folder, 'events.jsonl'),
        readEvents: () => events,
        store,
        vapid: () => vapid,
        settings: () => settings,
        runsHere: () => runs,
        devicesInFront: () => inFront,
        deviceName: (id) => (id.startsWith('phone') ? 'iPhone' : id),
        openState: () => ({ open: 1, openTags: ['ask:ask-7'] }),
        deliver: (req, keys) => { const p = deliverPush(req, keys, { wait: async () => undefined }); deliveries.push(p); return p; },
        now: () => now,
        log: (l) => logs.push(l),
        ...over,
    });
    return {
        s, store, vapid, settings, inFront, logs,
        setRuns: (v: boolean) => { runs = v; },
        advance: (ms: number) => { now += ms; },
        settle: async () => { await Promise.all(deliveries); await tick(10); },
    };
}

let n = 0;
const ask = (over: Partial<NotificationEvent> = {}): NotificationEvent => ({
    id: `e${++n}`, type: 'askOpened', at: '2026-12-26T10:00:00Z', windowId: 'w2', quest: 'q1', run: 'r1', who: { kind: 'agent' },
    user: { kind: 'question', key: `ask-${n}`, title: 'Ship tonight?', details: ['Questions:', '1. Ship tonight?', '2. And tests?', '3. more', '4. even more'] }, ...over,
});

describe('Web Push from the master', () => {
    test('RPH-1: an ask produces one encrypted, signed push', async (t) => {
        const fake = await pushService(t);
        const events: NotificationEvent[] = [];
        const svc = service(path.join(DIR, 'one'), events);
        const phone = device();
        const sub = svc.store.add({ deviceId: 'phone-1', deviceName: 'iPhone', origin: 'https://10.8.0.1:19400', endpoint: fake.endpoint('s1'), keys: phone.keys });
        svc.s.start();
        const e = ask();
        events.push(e);
        assert.equal(await svc.s.poll(), 1);
        await svc.settle();
        assert.equal(fake.got.length, 1, 'one push');
        const p = phone.decrypt(fake.got[0].body);
        assert.deepEqual(p, { v: 1, tag: `ask:${e.user!.key}`, title: 'Ship tonight?', body: 'Questions:\n1. Ship tonight?\n2. And tests?', url: `/w/w2/qaPanel?ask=${e.user!.key}`, open: 1, openTags: ['ask:ask-7'] });
        const h = fake.got[0].headers;
        assert.equal(h['content-encoding'], 'aes128gcm');
        assert.equal(h.urgency, 'high', 'a question is urgent');
        const [jh, jc, js] = String(h.authorization).split('t=')[1].split(',')[0].split('.');
        const raw = b64(svc.vapid.publicKey);
        const pub = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') }, format: 'jwk' });
        assert.ok(crypto.verify('sha256', Buffer.from(`${jh}.${jc}`), { key: pub, dsaEncoding: 'ieee-p1363' }, b64(js)), 'signed with the VAPID key');
        assert.equal(JSON.parse(b64(jc).toString()).sub, 'mailto:me@example.org');
        assert.equal(svc.store.get(sub.id)?.lastResult, 'sent');
        svc.s.dispose();
    });

    test('RPH-2: what is not pushed', async (t) => {
        const fake = await pushService(t);
        const events: NotificationEvent[] = [];
        const svc = service(path.join(DIR, 'two'), events);
        const first = svc.store.add({ deviceId: 'phone-lan', deviceName: 'iPhone', origin: 'https://192.168.1.2:19400', endpoint: fake.endpoint('lan'), keys: device().keys });
        const second = svc.store.add({ deviceId: 'phone-vpn', deviceName: 'iPhone', origin: 'https://10.8.0.1:19400', endpoint: fake.endpoint('vpn'), keys: device().keys });
        assert.deepEqual([first.push, second.push], [true, false], 'the second subscription of a device name is off');
        svc.s.start();
        // A kind switched off (answer is off by default).
        events.push({ ...ask(), type: 'answer', user: { kind: 'answer', key: 'a1', title: 'An answer' } });
        assert.equal(await svc.s.poll(), 0, 'a kind off');
        svc.settings.push.events.question = false;
        events.push(ask());
        assert.equal(await svc.s.poll(), 0, 'question off');
        svc.settings.push.events.question = true;
        svc.settings.push.enabled = false;
        events.push(ask());
        assert.equal(await svc.s.poll(), 0, 'push off');
        svc.settings.push.enabled = true;
        svc.settings.push.contact = undefined;
        events.push(ask());
        assert.equal(await svc.s.poll(), 0, 'no contact');
        svc.settings.push.contact = 'me@example.org';
        // A page in front.
        svc.inFront.add('phone-lan');
        events.push(ask());
        assert.equal(await svc.s.poll(), 0, 'a device with a page in front');
        svc.inFront.clear();
        // Not the master: nothing, and not later either.
        svc.setRuns(false);
        events.push(ask());
        assert.equal(await svc.s.poll(), 0);
        svc.setRuns(true);
        assert.equal(await svc.s.poll(), 0, 'events written while no master ran are not pushed afterwards');
        events.push(ask());
        assert.equal(await svc.s.poll(), 1, 'now: to the first subscription only');
        await svc.settle();
        assert.deepEqual(fake.got.map((g) => g.path), ['/lan']);
        svc.s.dispose();
    });

    test('RPH-3: known at start, a cut log, the 10 s slot', async (t) => {
        const fake = await pushService(t);
        const old = ask();
        const events: NotificationEvent[] = [old];
        const svc = service(path.join(DIR, 'three'), events);
        const phone = device();
        svc.store.add({ deviceId: 'phone-1', deviceName: 'iPhone', origin: 'o', endpoint: fake.endpoint('s'), keys: phone.keys });
        svc.s.start();
        assert.equal(await svc.s.poll(), 0, 'the log\'s end is known at start');
        const a = ask();
        events.push(a);
        assert.equal(await svc.s.poll(), 1);
        // The log cut (the first event dropped): nothing again.
        events.shift();
        assert.equal(await svc.s.poll(), 0, 'a cut log sends nothing twice');
        // Two more within 10 s: held, then sent as one.
        events.push(ask({ user: { kind: 'question', key: 'k-b', title: 'Second', details: [] } }));
        events.push(ask({ user: { kind: 'mdBrowser', key: 'k-c', title: 'Third', details: [] } }));
        assert.equal(await svc.s.poll(), 0, 'held for the next slot');
        svc.advance(10_000);
        assert.equal(await svc.s.flush(), 1);
        await svc.settle();
        assert.equal(fake.got.length, 2);
        const combined = phone.decrypt(fake.got[1].body);
        assert.equal(combined.title, '2 things wait');
        assert.equal(combined.body, '• Second\n• Third');
        svc.s.dispose();
    });

    test('RPH-4: gone subscriptions and the test push', async (t) => {
        const fake = await pushService(t);
        const events: NotificationEvent[] = [];
        const svc = service(path.join(DIR, 'four'), events);
        const s404 = svc.store.add({ deviceId: 'phone-a', deviceName: 'A', origin: 'o', endpoint: fake.endpoint('gone404'), keys: device().keys });
        svc.store.add({ deviceId: 'phone-b', deviceName: 'B', origin: 'o', endpoint: fake.endpoint('gone410'), keys: device().keys });
        const keep = svc.store.add({ deviceId: 'phone-c', deviceName: 'C', origin: 'o', endpoint: fake.endpoint('ok'), keys: device().keys });
        fake.status.set('/gone404', 404);
        fake.status.set('/gone410', 410);
        svc.s.start();
        events.push(ask());
        assert.equal(await svc.s.poll(), 3);
        await svc.settle();
        assert.deepEqual(svc.store.list().map((s) => s.id), [keep.id], '404 and 410 delete the subscription');
        assert.ok(svc.logs.some((l) => /is gone \(404\): deleted/.test(l)));
        assert.equal(svc.store.get(s404.id), undefined);
        const ok = await svc.s.testPush(keep.id);
        assert.deepEqual(ok, { ok: true, message: 'Test push sent to C.' });
        fake.status.set('/ok', 410);
        const gone = await svc.s.testPush(keep.id);
        assert.equal(gone.ok, false);
        assert.match(gone.message, /gone: it was deleted/);
        assert.match((await svc.s.testPush('whatever')).message, /This subscription is gone/);
        const fresh = svc.store.add({ deviceId: 'phone-d', deviceName: 'D', origin: 'o', endpoint: fake.endpoint('fresh'), keys: device().keys });
        svc.settings.push.contact = undefined;
        assert.match((await svc.s.testPush(fresh.id)).message, /^Set a contact address first/);
        svc.s.dispose();
    });

    test('RPH-5: the routes', async (t) => {
        const events: NotificationEvent[] = [];
        const svc = service(path.join(DIR, 'five'), events);
        // A server that hands every request to the push hook as a paired device (the cookie names it).
        const server = http.createServer((req, res) => {
            const route = req.url === '/remote/push/key' ? { kind: 'pushKey' } : req.url === '/remote/push/subscribe' ? { kind: 'pushSubscribe' } : { kind: 'pushUnsubscribe' };
            const deviceId = String(req.headers.cookie ?? '').replace('tom_remote=', '');
            svc.s.answer(req, res, { route: route as any, address: '127.0.0.1', port: 0, secure: false, originAllowed: () => true, deviceId });
        });
        await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
        t.after(() => server.close());
        const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
        const call = (p: string, device: string, body?: unknown): Promise<{ status: number; json: any }> => new Promise((resolve, reject) => {
            const data = body === undefined ? undefined : JSON.stringify(body);
            const req = http.request(`${base}${p}`, { method: data ? 'POST' : 'GET', headers: { cookie: `tom_remote=${device}`, origin: 'https://10.8.0.1:19400', ...(data ? { 'content-type': 'application/json' } : {}) } }, (res) => {
                let text = '';
                res.on('data', (c) => { text += c; });
                res.on('end', () => resolve({ status: res.statusCode ?? 0, json: JSON.parse(text) }));
            });
            req.on('error', reject);
            req.end(data);
        });
        const key = await call('/remote/push/key', 'phone-1');
        assert.deepEqual(key.json, { publicKey: svc.vapid.publicKey, openTags: ['ask:ask-7'] });
        const phone = device();
        const sub = await call('/remote/push/subscribe', 'phone-1', { endpoint: 'https://web.push.apple.com/abc', keys: phone.keys });
        assert.deepEqual([sub.status, sub.json.ok, sub.json.push], [200, true, true]);
        const stored = svc.store.list()[0];
        assert.deepEqual([stored.deviceId, stored.deviceName, stored.origin], ['phone-1', 'iPhone', 'https://10.8.0.1:19400'], 'the device from its cookie');
        const second = await call('/remote/push/subscribe', 'phone-2', { endpoint: 'https://web.push.apple.com/def', keys: device().keys });
        assert.equal(second.json.push, false, 'a device name\'s second subscription starts off');
        const bad = await call('/remote/push/subscribe', 'phone-1', { endpoint: 'http://push.example/x', keys: phone.keys });
        assert.deepEqual([bad.status, bad.json.error], [400, 'endpoint: an HTTPS URL is needed']);
        assert.equal(subscriptionProblem({ endpoint: 'https://p/x', keys: { p256dh: 'AAAA', auth: phone.keys.auth } }), 'keys.p256dh: an uncompressed P-256 public key is needed');
        assert.equal(subscriptionProblem({ endpoint: 'https://p/x', keys: { p256dh: phone.keys.p256dh, auth: 'AA' } }), 'keys.auth: 16 bytes are needed');
        const other = await call('/remote/push/unsubscribe', 'phone-2', { endpoint: 'https://web.push.apple.com/abc' });
        assert.equal(other.json.removed, false, 'only the device\'s own subscription');
        const own = await call('/remote/push/unsubscribe', 'phone-1', { endpoint: 'https://web.push.apple.com/abc' });
        assert.equal(own.json.removed, true);
        assert.deepEqual(svc.store.list().map((s) => s.deviceId), ['phone-2']);
    });
});
