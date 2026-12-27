/**
 * The remote control's certificate authority shipped in the extension (remote/ca/: ca.crt, ca.key, made by
 * make_remote_ca.sh; the idea remote_control, part-server, Decisions DP-part-server-6).
 *
 *   RCA-1 the certificate: named `Tom AI Remote`, a CA, self-signed, valid 20 years, its key the shipped ca.key
 *   RCA-2 the extensions, read from the DER: basicConstraints critical CA:true pathlen 0, keyUsage critical
 *         keyCertSign + cRLSign only, nameConstraints critical permitting exactly 10/8, 172.16/12, 192.168/16, 127/8,
 *         ::1/128 and `localhost`
 *   RCA-3 the same as `openssl x509 -text` prints it (when openssl is on the PATH)
 *   RCA-4 the files ship: the scripts (making the authority, the manual name-constraint check) are committed beside
 *         them, and .vscodeignore excludes nothing of remote/ca/
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { X509Certificate, createPrivateKey, createPublicKey } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const EXT = join(__dirname, '..', '..', '..');
const CA = join(EXT, 'remote', 'ca');
const crtPem = readFileSync(join(CA, 'ca.crt'), 'utf8');
const cert = new X509Certificate(crtPem);
const der = cert.raw;

const hex = (bytes: number[]): string => Buffer.from(bytes).toString('hex');

/** The extension value (an OCTET STRING's content) of OID 2.5.29.<last>, with whether it is critical. */
function extension(last: number): { critical: boolean; value: Buffer } {
    const oid = Buffer.from([0x06, 0x03, 0x55, 0x1d, last]);
    const at = der.indexOf(oid);
    assert.ok(at >= 0, `extension 2.5.29.${last} present`);
    let i = at + oid.length;
    let critical = false;
    if (der[i] === 0x01) { critical = der[i + 2] === 0xff; i += 3; }
    assert.equal(der[i], 0x04, 'the value is an OCTET STRING');
    let len = der[i + 1];
    let start = i + 2;
    if (len & 0x80) {
        const n = len & 0x7f;
        len = 0;
        for (let k = 0; k < n; k++) { len = (len << 8) | der[i + 2 + k]; }
        start += n;
    }
    return { critical, value: der.subarray(start, start + len) };
}

/** The GeneralSubtree entries of nameConstraints' permittedSubtrees, as `IP:<addr>/<mask>` or `DNS:<name>`. */
function permittedSubtrees(value: Buffer): string[] {
    // NameConstraints ::= SEQUENCE { permittedSubtrees [0] GeneralSubtrees }
    assert.equal(value[0], 0x30);
    let i = 2;
    if (value[1] & 0x80) { i = 2 + (value[1] & 0x7f); }
    assert.equal(value[i], 0xa0, 'permittedSubtrees [0]');
    const end = i + 2 + value[i + 1];
    i += 2;
    const out: string[] = [];
    while (i < end) {
        assert.equal(value[i], 0x30, 'a GeneralSubtree');
        const subEnd = i + 2 + value[i + 1];
        const tag = value[i + 2];
        const len = value[i + 3];
        const body = value.subarray(i + 4, i + 4 + len);
        if (tag === 0x87) {
            const half = len / 2;
            const fmt = (b: Buffer): string => (half === 4 ? [...b].join('.') : [...b].reduce((a: string[], _x, k) => (k % 2 ? a : [...a, b.readUInt16BE(k).toString(16)]), []).join(':'));
            out.push(`IP:${fmt(body.subarray(0, half))}/${fmt(body.subarray(half))}`);
        } else if (tag === 0x82) {
            out.push(`DNS:${body.toString('ascii')}`);
        } else {
            out.push(`tag${tag.toString(16)}`);
        }
        i = subEnd;
    }
    assert.equal(end, value.length, 'nothing after permittedSubtrees: no excludedSubtrees');
    return out;
}

describe('the shipped certificate authority', () => {
    test('RCA-1: the certificate', () => {
        assert.match(cert.subject, /^CN=Tom AI Remote$/m);
        assert.equal(cert.subject, cert.issuer, 'self-signed');
        assert.equal(cert.ca, true);
        assert.ok(cert.verify(cert.publicKey), 'signed by its own key');
        const from = new Date(cert.validFrom).getTime();
        const to = new Date(cert.validTo).getTime();
        const days = Math.round((to - from) / 86_400_000);
        assert.equal(days, 7305, 'valid 20 years');
        // The shipped key is the certificate's.
        const key = createPrivateKey(readFileSync(join(CA, 'ca.key'), 'utf8'));
        assert.ok(cert.checkPrivateKey(key), 'ca.key belongs to ca.crt');
        assert.equal(createPublicKey(key).export({ format: 'pem', type: 'spki' }), cert.publicKey.export({ format: 'pem', type: 'spki' }));
    });

    test('RCA-2: the extensions', () => {
        const basic = extension(19);
        assert.equal(basic.critical, true, 'basicConstraints critical');
        assert.equal(basic.value.toString('hex'), hex([0x30, 0x06, 0x01, 0x01, 0xff, 0x02, 0x01, 0x00]), 'CA:true, pathlen 0');
        const usage = extension(15);
        assert.equal(usage.critical, true, 'keyUsage critical');
        assert.equal(usage.value.toString('hex'), hex([0x03, 0x02, 0x01, 0x06]), 'keyCertSign and cRLSign only');
        const names = extension(30);
        assert.equal(names.critical, true, 'nameConstraints critical');
        assert.deepEqual(permittedSubtrees(names.value), [
            'IP:10.0.0.0/255.0.0.0',
            'IP:172.16.0.0/255.240.0.0',
            'IP:192.168.0.0/255.255.0.0',
            'IP:127.0.0.0/255.0.0.0',
            'IP:0:0:0:0:0:0:0:1/ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
            'DNS:localhost',
        ]);
    });

    test('RCA-3: as openssl prints it', (t) => {
        let text: string;
        try { text = execFileSync('openssl', ['x509', '-noout', '-text'], { input: crtPem, encoding: 'utf8' }); } catch {
            t.skip('openssl is not on the PATH');
            return;
        }
        assert.match(text, /X509v3 Basic Constraints: critical\s+CA:TRUE, pathlen:0/);
        assert.match(text, /X509v3 Key Usage: critical\s+Certificate Sign, CRL Sign/);
        assert.match(text, /X509v3 Name Constraints: critical\s+Permitted:\s+IP:10\.0\.0\.0\/255\.0\.0\.0\s+IP:172\.16\.0\.0\/255\.240\.0\.0\s+IP:192\.168\.0\.0\/255\.255\.0\.0\s+IP:127\.0\.0\.0\/255\.0\.0\.0\s+IP:0:0:0:0:0:0:0:1\/FFFF(:FFFF){7}\s+DNS:localhost/);
    });

    test('RCA-4: the files ship', () => {
        for (const f of ['ca.crt', 'ca.key', 'make_remote_ca.sh', 'test_constraints.sh', 'README.md']) { assert.ok(existsSync(join(CA, f)), `remote/ca/${f}`); }
        const ignore = readFileSync(join(EXT, '.vscodeignore'), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
        assert.deepEqual(ignore.filter((l) => /^remote\b|^\*\*\/\*\.(crt|key)$|^\*\.(crt|key)$/.test(l)), [], '.vscodeignore leaves remote/ca/ in the VSIX');
    });
});
