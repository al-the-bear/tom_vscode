/**
 * The remote control's device store (src/services/remoteDeviceStore.ts) in a scratch folder.
 *
 *   RDS-1 pair: the entry with only the token's hash (the token answered once, 256 bits), found by its token, not by
 *         another; the file 0600 in a 0700 folder, version 1, no work files left
 *   RDS-2 touch: "last seen" and the address written at most once a minute
 *   RDS-3 rename (one line, trimmed, at most 60 characters) and revoke (the entry removed, its token unknown); a
 *         hand-edited `revoked: true` never authenticates
 *   RDS-4 two stores on one file (two windows): each change re-reads, nothing is undone
 *   RDS-5 a damaged file reads as no devices with one warning, and is kept beside before the next write
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { REMOTE_DEVICE_NAME_MAX, RemoteDeviceStore, cleanDeviceName, hashRemoteToken } from '../remoteDeviceStore.js';

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'remote-devices-')));
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));
let n = 0;
const folder = (): string => path.join(SANDBOX, `d${++n}`, '.tom', 'remote');
const T0 = new Date('2026-12-26T09:00:00.000Z');
const at = (ms: number): Date => new Date(T0.getTime() + ms);

describe('the device store', () => {
    test('RDS-1: pair and look up', () => {
        const store = new RemoteDeviceStore(folder());
        const { device, token } = store.pair({ name: 'iPhone Safari', address: '192.168.68.20' }, T0);
        assert.equal(Buffer.from(token, 'base64url').length, 32, '256 bits');
        assert.equal(device.tokenHash, hashRemoteToken(token));
        assert.match(device.tokenHash, /^sha256:[0-9a-f]{64}$/);
        assert.deepEqual({ ...device, id: '' }, { id: '', name: 'iPhone Safari', tokenHash: device.tokenHash, pairedAt: T0.toISOString(), lastSeen: T0.toISOString(), lastAddress: '192.168.68.20' });
        const raw = fs.readFileSync(store.file, 'utf8');
        assert.ok(!raw.includes(token), 'the token itself is never stored');
        assert.equal(JSON.parse(raw).version, 1);
        assert.equal(store.findByToken(token)?.id, device.id);
        assert.equal(store.findByToken('another'), undefined);
        assert.equal(store.findByToken(undefined), undefined);
        if (process.platform !== 'win32') {
            assert.equal(fs.statSync(store.file).mode & 0o777, 0o600);
            assert.equal(fs.statSync(store.folder).mode & 0o777, 0o700);
        }
        assert.deepEqual(fs.readdirSync(store.folder), ['devices.json']);
    });

    test('RDS-2: touch at most once a minute', () => {
        const store = new RemoteDeviceStore(folder());
        const { device } = store.pair({ name: 'Mac Chrome', address: '127.0.0.1' }, T0);
        assert.equal(store.touch(device.id, '10.8.0.5', at(30_000)), false, 'not yet a minute');
        assert.equal(store.get(device.id)?.lastAddress, '127.0.0.1');
        assert.equal(store.touch(device.id, '10.8.0.5', at(60_000)), true);
        assert.deepEqual([store.get(device.id)?.lastSeen, store.get(device.id)?.lastAddress], [at(60_000).toISOString(), '10.8.0.5']);
        assert.equal(store.touch('nobody', '10.8.0.5', at(600_000)), false);
    });

    test('RDS-3: rename and revoke', () => {
        const store = new RemoteDeviceStore(folder());
        const a = store.pair({ name: 'A', address: '127.0.0.1' }, T0);
        const b = store.pair({ name: 'B', address: '127.0.0.1' }, T0);
        assert.equal(store.rename(a.device.id, '  Kitchen\n iPad  '), true);
        assert.equal(store.get(a.device.id)?.name, 'Kitchen iPad');
        assert.equal(cleanDeviceName('x'.repeat(100)).length, REMOTE_DEVICE_NAME_MAX);
        assert.equal(cleanDeviceName('   '), 'Unnamed device');
        assert.equal(store.rename('nobody', 'x'), false);
        assert.equal(store.revoke(a.device.id), true);
        assert.equal(store.findByToken(a.token), undefined, 'a revoked token is unknown');
        assert.deepEqual(store.list().map((d) => d.name), ['B']);
        assert.equal(store.revoke(a.device.id), false);
        // A hand-edited revoked flag.
        const file = JSON.parse(fs.readFileSync(store.file, 'utf8'));
        file.devices[0].revoked = true;
        fs.writeFileSync(store.file, JSON.stringify(file));
        assert.equal(store.findByToken(b.token), undefined);
    });

    test('RDS-4: two windows on one file', () => {
        const f = folder();
        const one = new RemoteDeviceStore(f);
        const two = new RemoteDeviceStore(f);
        const a = one.pair({ name: 'A', address: '127.0.0.1' }, T0);
        assert.equal(two.findByToken(a.token)?.name, 'A', 'the other window sees it');
        const b = two.pair({ name: 'B', address: '127.0.0.1' }, T0);
        one.rename(a.device.id, 'A2');
        assert.deepEqual(two.list().map((d) => d.name).sort(), ['A2', 'B'], 'nothing undone');
        two.revoke(a.device.id);
        assert.equal(one.findByToken(a.token), undefined);
        assert.equal(one.findByToken(b.token)?.name, 'B');
    });

    test('RDS-5: a damaged file', () => {
        const warnings: string[] = [];
        const store = new RemoteDeviceStore(folder(), (m) => warnings.push(m));
        fs.mkdirSync(store.folder, { recursive: true });
        fs.writeFileSync(store.file, '{"version": 1, "devices": [');
        assert.deepEqual(store.list(), []);
        assert.deepEqual(store.list(), []);
        assert.equal(warnings.length, 1, 'warned once');
        assert.match(warnings[0], /cannot be read.*no device is paired/);
        store.pair({ name: 'New', address: '127.0.0.1' }, T0);
        const kept = fs.readdirSync(store.folder).filter((f) => f.startsWith('devices.json.damaged-'));
        assert.equal(kept.length, 1, 'the damaged file kept beside');
        assert.equal(fs.readFileSync(path.join(store.folder, kept[0]), 'utf8'), '{"version": 1, "devices": [');
        assert.deepEqual(store.list().map((d) => d.name), ['New']);
        fs.writeFileSync(store.file, JSON.stringify({ version: 2, devices: [] }));
        assert.deepEqual(store.list(), [], 'another version is not read');
    });
});
