/**
 * The remote control's certificates (src/services/remoteCertificates.ts), against the real `openssl` — each flavour
 * found on this machine (macOS's LibreSSL in /usr/bin, an OpenSSL from Homebrew, the PATH's).
 *
 *   RCE-1 `openssl version` read for OpenSSL and LibreSSL; the PATH searched; `openssl` missing or failing reported
 *   RCE-2 the shipped authority read (a CA, its fingerprint) and its name constraints present (critical, the private
 *         ranges and localhost)
 *   RCE-3 a server certificate made per flavour: names localhost, the loopback addresses and the given addresses (an
 *         address outside the constraints left out), 825 days, signed by the authority (`openssl verify` with the
 *         name constraints), the key 0600; kept when nothing changed; made again on an address change, near its end,
 *         on another authority, when unreadable
 *   RCE-4 the .mobileconfig's shape: a com.apple.security.root payload holding the authority's DER, stable UUIDs
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
    REMOTE_SERVER_CERT_DAYS, ensureRemoteServerCertificate, findOpenssl, opensslOnPath, parseOpensslVersion, readRemoteAuthority,
    remoteAuthorityConstraints, remoteAuthorityFolder, remoteMobileconfig, runOpenssl, signableAddresses, subjectAltNames, type OpensslInfo,
} from '../remoteCertificates.js';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'remote-certs-')));
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));
const DAY = 24 * 60 * 60 * 1000;

/** Every distinct `openssl` flavour on this machine. */
async function flavours(): Promise<OpensslInfo[]> {
    const candidates = [...new Set([...opensslOnPath(), '/usr/bin/openssl', '/opt/homebrew/opt/openssl/bin/openssl', '/usr/local/opt/openssl/bin/openssl'])].filter((p) => fs.existsSync(p));
    const out: OpensslInfo[] = [];
    for (const c of candidates) {
        const found = await findOpenssl({ candidates: [c] });
        if (found.found && !out.some((o) => o.flavour === found.flavour)) { out.push(found); }
    }
    return out;
}

describe('the remote certificates', () => {
    test('RCE-1: finding openssl', async () => {
        assert.deepEqual(parseOpensslVersion('OpenSSL 3.4.0 22 Oct 2024 (Library: OpenSSL 3.4.0 22 Oct 2024)\n'), { flavour: 'OpenSSL', version: '3.4.0' });
        assert.deepEqual(parseOpensslVersion('LibreSSL 3.3.6\n'), { flavour: 'LibreSSL', version: '3.3.6' });
        assert.deepEqual(parseOpensslVersion('OpenSSL 1.1.1w  11 Sep 2023'), { flavour: 'OpenSSL', version: '1.1.1w' });
        assert.equal(parseOpensslVersion('something else'), undefined);
        const missing = await findOpenssl({ candidates: [] });
        assert.equal(missing.found, false);
        assert.match(!missing.found ? missing.reason : '', /install openssl/);
        const broken = await findOpenssl({ candidates: ['/x/openssl'], exec: async () => ({ code: 127, stdout: '', stderr: 'not found' }) });
        assert.match(!broken.found ? broken.reason : '', /\/x\/openssl: not found/);
        const libre = await findOpenssl({ candidates: ['/y/openssl'], exec: async () => ({ code: 0, stdout: 'LibreSSL 2.8.3\n', stderr: '' }) });
        assert.deepEqual(libre, { found: true, binary: '/y/openssl', flavour: 'LibreSSL', version: '2.8.3' });
        const bin = path.join(SANDBOX, 'bin');
        fs.mkdirSync(bin, { recursive: true });
        fs.writeFileSync(path.join(bin, process.platform === 'win32' ? 'openssl.exe' : 'openssl'), '');
        assert.deepEqual(opensslOnPath(['/no/such/dir', bin].join(path.delimiter)).map((p) => path.dirname(p)), [bin]);
        const none = await runOpenssl(path.join(SANDBOX, 'no-such-binary'), ['version']);
        assert.notEqual(none.code, 0, 'a binary that cannot run');
    });

    test('RCE-2: the shipped authority', async (t) => {
        const ca = readRemoteAuthority(remoteAuthorityFolder(EXT_ROOT));
        assert.match(ca.subject, /CN=Tom AI Remote/);
        assert.match(ca.fingerprint256, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
        assert.throws(() => readRemoteAuthority(path.join(SANDBOX, 'none')), /cannot be read/);
        const [openssl] = await flavours();
        if (!openssl) { t.skip('no openssl on this machine'); return; }
        const c = await remoteAuthorityConstraints(openssl, ca.certFile);
        assert.equal(c.critical, true);
        const text = c.permitted.join(' | ');
        for (const want of ['10.0.0.0', '172.16.0.0', '192.168.0.0', '127.0.0.0', 'localhost']) {
            assert.ok(text.includes(want), `${want} in ${text}`);
        }
    });

    test('RCE-3: the server certificate, per openssl flavour', async (t) => {
        const found = await flavours();
        if (!found.length) { t.skip('no openssl on this machine'); return; }
        const authority = readRemoteAuthority(remoteAuthorityFolder(EXT_ROOT));
        assert.deepEqual(signableAddresses(['192.168.68.52', '84.12.3.4', 'fd00::5', '10.8.0.7']), { signable: ['10.8.0.7', '192.168.68.52'], skipped: ['84.12.3.4', 'fd00::5'] });
        assert.equal(subjectAltNames(['10.8.0.7']), 'DNS:localhost, IP:127.0.0.1, IP:::1, IP:10.8.0.7');
        for (const openssl of found) {
            await t.test(openssl.flavour, async () => {
                const folder = path.join(SANDBOX, `server-${openssl.flavour}`);
                const now = new Date();
                const made = await ensureRemoteServerCertificate({ folder, authority, addresses: ['192.168.68.52', '10.8.0.7', '84.12.3.4'], openssl, now });
                assert.equal(made.status, 'made');
                assert.equal(made.reason, 'missing');
                assert.deepEqual(made.skipped, ['84.12.3.4']);
                const cert = new crypto.X509Certificate(fs.readFileSync(made.certFile));
                assert.equal(cert.subjectAltName, 'DNS:localhost, IP Address:127.0.0.1, IP Address:0:0:0:0:0:0:0:1, IP Address:10.8.0.7, IP Address:192.168.68.52');
                assert.equal(cert.ca, false);
                const ca = new crypto.X509Certificate(authority.certPem);
                assert.ok(cert.checkIssued(ca) && cert.verify(ca.publicKey), 'signed by the authority');
                const days = Math.round((Date.parse(cert.validTo) - Date.parse(cert.validFrom)) / DAY);
                assert.equal(days, REMOTE_SERVER_CERT_DAYS);
                const verify = await runOpenssl(openssl.binary, ['verify', '-CAfile', authority.certFile, made.certFile]);
                assert.equal(verify.code, 0, `openssl verify (name constraints honoured): ${verify.stdout}${verify.stderr}`);
                if (process.platform !== 'win32') {
                    assert.equal(fs.statSync(made.keyFile).mode & 0o777, 0o600);
                    assert.equal(fs.statSync(folder).mode & 0o777, 0o700);
                }
                assert.deepEqual(made.meta.addresses, ['10.8.0.7', '192.168.68.52']);
                assert.equal(fs.readdirSync(folder).filter((f) => f.startsWith('.cert-') || f.endsWith('.tmp')).length, 0, 'no work files left');

                const kept = await ensureRemoteServerCertificate({ folder, authority, addresses: ['10.8.0.7', '192.168.68.52'], openssl, now });
                assert.equal(kept.status, 'kept');
                const moved = await ensureRemoteServerCertificate({ folder, authority, addresses: ['10.8.0.7', '192.168.68.60'], openssl, now });
                assert.deepEqual([moved.status, moved.reason], ['made', 'addresses']);
                assert.match(new crypto.X509Certificate(fs.readFileSync(moved.certFile)).subjectAltName ?? '', /192\.168\.68\.60/, 'names the new address');
                const nearEnd = await ensureRemoteServerCertificate({ folder, authority, addresses: ['10.8.0.7', '192.168.68.60'], openssl, now: new Date(now.getTime() + (REMOTE_SERVER_CERT_DAYS - 10) * DAY) });
                assert.deepEqual([nearEnd.status, nearEnd.reason], ['made', 'expiring']);
                const meta = JSON.parse(fs.readFileSync(path.join(folder, 'server.meta.json'), 'utf8'));
                fs.writeFileSync(path.join(folder, 'server.meta.json'), JSON.stringify({ ...meta, authority: 'AA:BB' }));
                const other = await ensureRemoteServerCertificate({ folder, authority, addresses: ['10.8.0.7', '192.168.68.60'], openssl, now });
                assert.deepEqual([other.status, other.reason], ['made', 'authority']);
                fs.writeFileSync(path.join(folder, 'server.key'), 'not a key');
                const broken = await ensureRemoteServerCertificate({ folder, authority, addresses: ['10.8.0.7', '192.168.68.60'], openssl, now });
                assert.deepEqual([broken.status, broken.reason], ['made', 'unreadable']);
                const forced = await ensureRemoteServerCertificate({ folder, authority, addresses: ['10.8.0.7', '192.168.68.60'], openssl, now, force: true });
                assert.equal(forced.status, 'made');
            });
        }
        // openssl failing: the reason, nothing placed.
        const failing = path.join(SANDBOX, 'server-failing');
        await assert.rejects(ensureRemoteServerCertificate({
            folder: failing, authority, addresses: ['10.8.0.7'], openssl: found[0], exec: async () => ({ code: 1, stdout: '', stderr: 'unable to load key' }),
        }), /openssl req failed: unable to load key/);
        assert.deepEqual(fs.readdirSync(failing), []);
    });

    test('RCE-4: the .mobileconfig', () => {
        const authority = readRemoteAuthority(remoteAuthorityFolder(EXT_ROOT));
        const profile = remoteMobileconfig(authority);
        assert.match(profile, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<!DOCTYPE plist/);
        assert.match(profile, /<string>com\.apple\.security\.root<\/string>/);
        assert.match(profile, /<string>Configuration<\/string>/);
        assert.ok(profile.includes(authority.fingerprint256));
        const data = /<data>([\s\S]*?)<\/data>/.exec(profile)![1].replace(/\s+/g, '');
        assert.equal(data, new crypto.X509Certificate(authority.certPem).raw.toString('base64'));
        const uuids = [...profile.matchAll(/<key>PayloadUUID<\/key>\s*<string>([0-9A-F-]+)<\/string>/g)].map((m) => m[1]);
        assert.equal(uuids.length, 2);
        assert.notEqual(uuids[0], uuids[1]);
        assert.equal(remoteMobileconfig(authority), profile, 'stable');
    });
});
