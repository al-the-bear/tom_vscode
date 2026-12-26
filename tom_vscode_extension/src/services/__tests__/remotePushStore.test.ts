/**
 * The push subscriptions (src/services/remotePushStore.ts).
 *
 *   RPST-1 add: a new subscription on; the same endpoint again replaces it (id, switch and creation kept); a device
 *          name's second subscription starts off; the file `subscriptions.json` (0600 in a 0700 folder), written atomically
 *   RPST-2 the switch, delete by device (only its own), delete by endpoint (optionally only a device's), clear
 *   RPST-3 deliveries: the time and result, failures counted and reset
 *   RPST-4 a damaged file reads as no subscriptions with a warning, kept beside before the next write
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { REMOTE_SUBSCRIPTIONS_FILE, RemotePushStore } from '../remotePushStore.js';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-push-store-'));
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));
const keys = { p256dh: 'BPUB', auth: 'AUTH' };
const sub = (deviceId: string, deviceName: string, endpoint: string) => ({ deviceId, deviceName, origin: 'https://10.8.0.1:19400', endpoint, keys });

describe('the push subscriptions', () => {
    test('RPST-1: add, replace, the second of a name', () => {
        const folder = path.join(ROOT, 'a');
        const store = new RemotePushStore(folder);
        assert.deepEqual(store.list(), []);
        const first = store.add(sub('d1', 'iPhone', 'https://push.example/1'), new Date('2026-12-26T10:00:00Z'));
        assert.equal(first.push, true);
        assert.equal(first.failures, 0);
        assert.equal(fs.existsSync(path.join(folder, REMOTE_SUBSCRIPTIONS_FILE)), true);
        if (process.platform !== 'win32') {
            assert.equal(fs.statSync(path.join(folder, REMOTE_SUBSCRIPTIONS_FILE)).mode & 0o777, 0o600);
            assert.equal(fs.statSync(folder).mode & 0o777, 0o700);
        }
        store.setPush(first.id, false);
        const again = store.add({ ...sub('d1', 'iPhone', 'https://push.example/1'), keys: { p256dh: 'NEW', auth: 'A2' } }, new Date('2026-12-27T10:00:00Z'));
        assert.deepEqual([again.id, again.push, again.createdAt, again.keys.p256dh], [first.id, false, '2026-12-26T10:00:00.000Z', 'NEW'], 'replaced by endpoint, its switch kept');
        assert.equal(store.list().length, 1);
        const second = store.add(sub('d2', 'iPhone', 'https://push.example/2'));
        assert.equal(second.push, false, 'a device name\'s second subscription starts off (the VPN address\'s app pushes)');
        const other = store.add(sub('d3', 'iPad', 'https://push.example/3'));
        assert.equal(other.push, true);
        assert.equal(fs.readdirSync(folder).filter((f) => f.endsWith('.tmp')).length, 0, 'no temporary file left');
    });

    test('RPST-2: switch and delete', () => {
        const store = new RemotePushStore(path.join(ROOT, 'b'));
        const a = store.add(sub('d1', 'A', 'https://p/1'));
        store.add(sub('d1', 'A', 'https://p/2'));
        store.add(sub('d2', 'B', 'https://p/3'));
        assert.equal(store.setPush(a.id, false), true);
        assert.equal(store.get(a.id)?.push, false);
        assert.equal(store.setPush('nope', true), false);
        assert.equal(store.deleteByEndpoint('https://p/3', 'd1'), false, 'another device\'s endpoint is not deleted');
        assert.equal(store.deleteByDevice('d1'), 2, 'a revoked device\'s subscriptions');
        assert.deepEqual(store.list().map((s) => s.deviceId), ['d2']);
        assert.equal(store.deleteByEndpoint('https://p/3'), true);
        store.add(sub('d4', 'C', 'https://p/4'));
        assert.equal(store.clear(), 1);
        assert.deepEqual(store.list(), []);
    });

    test('RPST-3: deliveries', () => {
        const store = new RemotePushStore(path.join(ROOT, 'c'));
        const s = store.add(sub('d1', 'A', 'https://p/1'));
        store.recordDelivery(s.id, 'retrying: 503', false, new Date('2026-12-26T10:00:00Z'));
        store.recordDelivery(s.id, 'failed: 503', false, new Date('2026-12-26T10:01:00Z'));
        assert.deepEqual([store.get(s.id)?.failures, store.get(s.id)?.lastResult], [2, 'failed: 503']);
        store.recordDelivery(s.id, 'sent', true, new Date('2026-12-26T10:02:00Z'));
        assert.deepEqual([store.get(s.id)?.failures, store.get(s.id)?.lastResult, store.get(s.id)?.lastSentAt], [0, 'sent', '2026-12-26T10:02:00.000Z']);
    });

    test('RPST-4: a damaged file', () => {
        const folder = path.join(ROOT, 'd');
        fs.mkdirSync(folder, { recursive: true });
        fs.writeFileSync(path.join(folder, REMOTE_SUBSCRIPTIONS_FILE), '{nope');
        const warnings: string[] = [];
        const store = new RemotePushStore(folder, (m) => warnings.push(m));
        assert.deepEqual(store.list(), []);
        assert.match(warnings[0], /cannot be read/);
        store.add(sub('d1', 'A', 'https://p/1'));
        assert.equal(store.list().length, 1);
        assert.ok(fs.readdirSync(folder).some((f) => f.startsWith(`${REMOTE_SUBSCRIPTIONS_FILE}.damaged-`)), 'the damaged file kept beside');
    });
});
