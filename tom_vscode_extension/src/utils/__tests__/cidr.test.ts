/**
 * The shared address and range parsing (src/utils/cidr.ts).
 *
 *   CIDR-1 addresses: IPv4, IPv6 with `::` and an IPv4 tail and a zone, an IPv4-mapped IPv6 address read as its
 *          IPv4; anything else none
 *   CIDR-2 ranges: a prefix, a single address, the mask applied to the base; a bad prefix or address none;
 *          invalidCidrs names the bad entries
 *   CIDR-3 matching: inside and outside a range, across families never, invalid ranges and addresses match nothing
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { addressInRanges, inCidr, invalidCidrs, parseCidr, parseIpAddress, parseIPv4, parseIPv6 } from '../cidr.js';

describe('cidr', () => {
    test('CIDR-1: addresses', () => {
        assert.equal(parseIPv4('10.8.0.7'), (10n << 24n) | (8n << 16n) | 7n);
        assert.equal(parseIPv4('256.0.0.1'), undefined);
        assert.equal(parseIPv4('10.8.0'), undefined);
        assert.equal(parseIPv6('::1'), 1n);
        assert.equal(parseIPv6('fe80::1%en0'), (0xfe80n << 112n) | 1n);
        assert.equal(parseIPv6('::ffff:10.0.0.1'), (0xffffn << 32n) | (10n << 24n) | 1n);
        assert.equal(parseIPv6('1::2::3'), undefined);
        assert.deepEqual(parseIpAddress('::ffff:192.168.1.2'), { v6: false, value: parseIPv4('192.168.1.2') });
        assert.deepEqual(parseIpAddress('::1'), { v6: true, value: 1n });
        assert.equal(parseIpAddress('localhost'), undefined);
        assert.equal(parseIpAddress(undefined), undefined);
    });

    test('CIDR-2: ranges', () => {
        assert.deepEqual(parseCidr('10.8.1.2/16'), { v6: false, base: (10n << 24n) | (8n << 16n), bits: 16 }, 'the base masked');
        assert.deepEqual(parseCidr('10.8.0.7'), { v6: false, base: parseIPv4('10.8.0.7'), bits: 32 }, 'a single address');
        assert.equal(parseCidr('::1')?.bits, 128);
        assert.equal(parseCidr('0.0.0.0/0')?.bits, 0);
        for (const bad of ['10.0.0.0/33', '10.0.0.0/x', '10.0.0/8', '10.0.0.0/8/1', '', 'fe80::/129']) {
            assert.equal(parseCidr(bad), undefined, bad);
        }
        assert.deepEqual(invalidCidrs(['10.8.0.0/16', 'nope', '192.168.0.0/40']), ['nope', '192.168.0.0/40']);
    });

    test('CIDR-3: matching', () => {
        assert.equal(addressInRanges('10.8.0.7', ['10.8.0.0/16']), true);
        assert.equal(addressInRanges('10.9.0.7', ['10.8.0.0/16']), false);
        assert.equal(addressInRanges('::ffff:10.8.0.7', ['10.8.0.0/16']), true, 'mapped IPv4');
        assert.equal(addressInRanges('::1', ['127.0.0.0/8']), false, 'families never match');
        assert.equal(addressInRanges('10.8.0.7', ['bad', '10.0.0.0/8']), true, 'an invalid range matches nothing, the others still do');
        assert.equal(addressInRanges('not an address', ['0.0.0.0/0']), false);
        assert.equal(inCidr(parseIpAddress('192.168.68.52')!, parseCidr('192.168.0.0/16')!), true);
    });
});
