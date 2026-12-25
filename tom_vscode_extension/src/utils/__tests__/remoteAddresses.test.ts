/**
 * The Remote Server's addresses (src/utils/remoteAddresses.ts).
 *
 *   RAD-1 interfaces against the ranges: localhost always, the LAN addresses, the VPN range taken out of the LAN ranges,
 *         internal and link-local addresses never, the local network off; a range without an interface named missing
 *   RAD-2 IPv6: an address in a configured IPv6 range served, a zone dropped; an address list change told apart
 *   RAD-3 the served-address check (an IPv4-mapped address as its IPv4)
 *   RAD-4 the Host-header check: localhost and the served addresses with the port or none; another name, another port,
 *         a public address refused; the Origin check of a WebSocket upgrade
 *   RAD-5 a timer tick after sleep
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    isServedAddress, parseHostHeader, remoteHostAllowed, remoteListenAddresses, remoteNetworkAddresses, remoteOriginAllowed,
    resumedFromSleep, sameAddresses, urlHost, type RemoteInterfaces,
} from '../remoteAddresses.js';

const RANGES = { localNetwork: true, lanRanges: ['192.168.0.0/16', '172.16.0.0/12', '10.0.0.0/8'], vpnRanges: ['10.8.0.0/16'] };
const IFACES: RemoteInterfaces = {
    lo0: [{ address: '127.0.0.1', family: 'IPv4', internal: true }, { address: '::1', family: 'IPv6', internal: true }],
    en0: [
        { address: 'fe80::1c2b:3aff:fe4d:5e6f%en0', family: 'IPv6', internal: false },
        { address: '192.168.68.52', family: 'IPv4', internal: false },
    ],
    utun3: [{ address: '10.8.0.7', family: 'IPv4', internal: false }],
    en5: [{ address: '84.12.3.4', family: 'IPv4', internal: false }],
};

describe('the remote addresses', () => {
    test('RAD-1: interfaces against the ranges', () => {
        assert.deepEqual(remoteListenAddresses(IFACES, RANGES), { localhost: ['127.0.0.1', '::1'], lan: ['192.168.68.52'], vpn: ['10.8.0.7'], missing: [] });
        const off = remoteListenAddresses(IFACES, { ...RANGES, localNetwork: false });
        assert.deepEqual([off.lan, off.vpn], [[], ['10.8.0.7']], 'the local network off: no LAN address');
        const noVpn = remoteListenAddresses({ en0: IFACES.en0 }, RANGES);
        assert.deepEqual(noVpn.missing, ['VPN address not found (10.8.0.0/16)']);
        const nothing = remoteListenAddresses({}, RANGES);
        assert.equal(nothing.missing.length, 2);
        assert.match(nothing.missing[0], /local network address not found/);
        assert.deepEqual(remoteNetworkAddresses(remoteListenAddresses(IFACES, RANGES)), ['10.8.0.7', '192.168.68.52']);
    });

    test('RAD-2: IPv6 and address changes', () => {
        const v6 = remoteListenAddresses({ en0: [{ address: 'fd00::5%en0', family: 'IPv6', internal: false }, { address: 'FE80::1', family: 6, internal: false }] }, { localNetwork: true, lanRanges: ['fd00::/8'], vpnRanges: [] });
        assert.deepEqual(v6.lan, ['fd00::5']);
        assert.equal(sameAddresses(['192.168.1.2', '10.8.0.7'], ['10.8.0.7', '192.168.1.2', '10.8.0.7']), true);
        assert.equal(sameAddresses(['192.168.1.2'], ['192.168.1.3']), false);
        assert.equal(urlHost('fd00::5'), '[fd00::5]');
        assert.equal(urlHost('10.8.0.7'), '10.8.0.7');
    });

    test('RAD-3: the served-address check', () => {
        const a = remoteListenAddresses(IFACES, RANGES);
        assert.equal(isServedAddress('192.168.68.52', a), true);
        assert.equal(isServedAddress('::ffff:10.8.0.7', a), true);
        assert.equal(isServedAddress('::1', a), true);
        assert.equal(isServedAddress('192.168.68.53', a), false, 'an address no longer configured');
        assert.equal(isServedAddress(undefined, a), false);
    });

    test('RAD-4: the Host header and the Origin', () => {
        const a = remoteListenAddresses(IFACES, RANGES);
        assert.deepEqual(parseHostHeader('[::1]:19400'), { name: '::1', port: 19400 });
        assert.deepEqual(parseHostHeader('LOCALHOST'), { name: 'localhost' });
        for (const ok of ['localhost:19400', 'localhost', '127.0.0.1:19400', '[::1]:19400', '192.168.68.52:19400', '10.8.0.7']) {
            assert.equal(remoteHostAllowed(ok, 19400, a), true, ok);
        }
        for (const bad of ['evil.example:19400', 'localhost:19401', '84.12.3.4:19400', '192.168.68.53:19400', '', undefined, 'localhost:19400/x']) {
            assert.equal(remoteHostAllowed(bad, 19400, a), false, String(bad));
        }
        assert.equal(remoteOriginAllowed('https://192.168.68.52:19400', 19400, a), true);
        assert.equal(remoteOriginAllowed('http://localhost:19400', 19400, a), true);
        assert.equal(remoteOriginAllowed('https://evil.example', 19400, a), false);
        assert.equal(remoteOriginAllowed('https://192.168.68.52', 19400, a), false, 'the default port is not the server\'s');
        assert.equal(remoteOriginAllowed(undefined, 19400, a), false);
        assert.equal(remoteOriginAllowed('null', 19400, a), false);
    });

    test('RAD-5: resumed from sleep', () => {
        assert.equal(resumedFromSleep(0, 60_500, 60_000), false);
        assert.equal(resumedFromSleep(0, 20 * 60_000, 60_000), true);
    });
});
