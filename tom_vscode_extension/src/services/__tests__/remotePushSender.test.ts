/**
 * Sending a Web Push message (src/services/remotePushSender.ts).
 *
 *   RPS-1 RFC 8291 § 5's worked example reproduced: the ECDH secret, PRK_key, IKM, PRK, CEK, NONCE, the header and the
 *         ciphertext from its keys, salt and auth secret; the device's side decrypts the body again
 *   RPS-2 the VAPID key pair made once per machine (private key owner-only, the public key file), read again the same;
 *         renewed: another key; the JWT's claims and its ES256 signature checked with the public key
 *   RPS-3 the send against a fake push service on localhost: the headers (TTL, Urgency, Content-Encoding, the vapid
 *         Authorization), the body decrypted with the device's key; the answers 201 sent, 404/410 gone, 413 too large,
 *         429/5xx retry, other failed; an endpoint that is no HTTPS URL refused (HTTP only to this machine)
 *   RPS-4 the retries: 429 then 201 sent on the second attempt after the first delay; three retries then given up;
 *         413 sent once more with the payload cut; no network a retry
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';

import {
    VAPID_PRIVATE_FILE, VAPID_PUBLIC_FILE, deliverPush, encryptPushPayload, loadOrCreateVapidKeys, pushEndpointAllowed, pushOutcomeOf, readVapidPublicKey,
    renewVapidKeys, sendPush, vapidJwt, type PushPoster,
} from '../remotePushSender.js';

const b64 = (s: string): Buffer => Buffer.from(s, 'base64url');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-push-sender-'));
after(() => fs.rmSync(DIR, { recursive: true, force: true }));

/** RFC 8291 § 5 (Push Message Encryption Example). */
const RFC = {
    plaintext: 'When I grow up, I want to be a watermelon',
    asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
    asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
    uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
    uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    salt: 'DGv6ra1nlYgDCS1FRnbzlw',
    authSecret: 'BTBZMqHH6r4Tts7J_aSIgg',
    ecdhSecret: 'kyrL1jIIOHEzg3sM2ZWRHDRB62YACZhhSlknJ672kSs',
    prkKey: 'Snr3JMxaHVDXHWJn5wdC52WjpCtd2EIEGBykDcZW32k',
    ikm: 'S4lYMb_L0FxCeq0WhDx813KgSYqU26kOyzWUdsXYyrg',
    prk: '09_eUZGrsvxChDCGRCdkLiDXrReGOEVeSCdCcPBSJSc',
    cek: 'oIhVW04MRdy2XN9CiKLxTg',
    nonce: '4h_95klXJ5E_qnoN',
    header: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
    ciphertext: '8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ',
};

/** The device's side (RFC 8291 § 3.4 in reverse): decrypt `body` with its private key and auth secret. */
function decrypt(body: Buffer, uaPrivate: Buffer, authSecret: Buffer): string {
    const salt = body.subarray(0, 16);
    const idlen = body[20];
    const asPublic = body.subarray(21, 21 + idlen);
    const ciphertext = body.subarray(21 + idlen);
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.setPrivateKey(uaPrivate);
    const uaPublic = ecdh.getPublicKey();
    const secret = ecdh.computeSecret(asPublic);
    const h = (k: Buffer, d: Buffer): Buffer => crypto.createHmac('sha256', k).update(d).digest();
    const ikm = h(h(authSecret, secret), Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic, Buffer.from([1])]));
    const prk = h(salt, ikm);
    const cek = h(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
    const nonce = h(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
    const decipher = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
    decipher.setAuthTag(ciphertext.subarray(ciphertext.length - 16));
    const plain = Buffer.concat([decipher.update(ciphertext.subarray(0, ciphertext.length - 16)), decipher.final()]);
    assert.equal(plain[plain.length - 1], 2, 'the last record\'s delimiter');
    return plain.subarray(0, plain.length - 1).toString('utf8');
}

/** A device key pair and auth secret. */
function device(): { publicKey: string; privateKey: Buffer; auth: string } {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.generateKeys();
    return { publicKey: ecdh.getPublicKey().toString('base64url'), privateKey: ecdh.getPrivateKey(), auth: crypto.randomBytes(16).toString('base64url') };
}

describe('sending a Web Push message', () => {
    test('RPS-1: RFC 8291\'s worked example', () => {
        const { body, trace } = encryptPushPayload(Buffer.from(RFC.plaintext), b64(RFC.uaPublic), b64(RFC.authSecret), { asPrivate: b64(RFC.asPrivate), salt: b64(RFC.salt) });
        assert.equal(trace.ecdhSecret.toString('base64url'), RFC.ecdhSecret);
        assert.equal(trace.prkKey.toString('base64url'), RFC.prkKey);
        assert.equal(trace.ikm.toString('base64url'), RFC.ikm);
        assert.equal(trace.prk.toString('base64url'), RFC.prk);
        assert.equal(trace.cek.toString('base64url'), RFC.cek);
        assert.equal(trace.nonce.toString('base64url'), RFC.nonce);
        assert.equal(trace.header.toString('base64url'), RFC.header);
        assert.equal(trace.ciphertext.toString('base64url'), RFC.ciphertext);
        assert.equal(body.toString('base64url'), Buffer.concat([b64(RFC.header), b64(RFC.ciphertext)]).toString('base64url'));
        assert.equal(decrypt(body, b64(RFC.uaPrivate), b64(RFC.authSecret)), RFC.plaintext);
        // The public key the RFC gives for its sender's private key.
        const ecdh = crypto.createECDH('prime256v1');
        ecdh.setPrivateKey(b64(RFC.asPrivate));
        assert.equal(ecdh.getPublicKey().toString('base64url'), RFC.asPublic);
    });

    test('RPS-2: the VAPID key pair and the JWT', () => {
        const folder = path.join(DIR, 'keys');
        assert.equal(readVapidPublicKey(folder), undefined, 'none yet');
        const keys = loadOrCreateVapidKeys(folder);
        assert.equal(b64(keys.publicKey).length, 65, 'the uncompressed point');
        assert.equal(readVapidPublicKey(folder), keys.publicKey);
        if (process.platform !== 'win32') {
            assert.equal(fs.statSync(path.join(folder, VAPID_PRIVATE_FILE)).mode & 0o777, 0o600, 'owner-only');
        }
        assert.ok(fs.existsSync(path.join(folder, VAPID_PUBLIC_FILE)));
        assert.equal(loadOrCreateVapidKeys(folder).publicKey, keys.publicKey, 'made once: read again the same');
        const jwt = vapidJwt({ audience: 'https://push.example.net', subject: 'mailto:me@example.org', expiresAt: 2_000_000_000 }, keys.privateKey);
        const [h, c, s] = jwt.split('.');
        assert.deepEqual(JSON.parse(b64(h).toString()), { typ: 'JWT', alg: 'ES256' });
        assert.deepEqual(JSON.parse(b64(c).toString()), { aud: 'https://push.example.net', exp: 2_000_000_000, sub: 'mailto:me@example.org' });
        const pub = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64(keys.publicKey).subarray(1, 33).toString('base64url'), y: b64(keys.publicKey).subarray(33).toString('base64url') }, format: 'jwk' });
        assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${c}`), { key: pub, dsaEncoding: 'ieee-p1363' }, b64(s)), 'signed with the private key');
        assert.notEqual(renewVapidKeys(folder).publicKey, keys.publicKey, 'renewed: another key');
    });

    test('RPS-3: the send against a fake push service', async (t) => {
        const keys = loadOrCreateVapidKeys(path.join(DIR, 'send'));
        const ua = device();
        let answer = 201;
        const got: Array<{ headers: http.IncomingHttpHeaders; body: Buffer }> = [];
        const server = http.createServer((req, res) => {
            const chunks: Buffer[] = [];
            req.on('data', (c: Buffer) => chunks.push(c));
            req.on('end', () => { got.push({ headers: req.headers, body: Buffer.concat(chunks) }); res.writeHead(answer); res.end('x'); });
        });
        await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
        t.after(() => server.close());
        const endpoint = `http://127.0.0.1:${(server.address() as { port: number }).port}/push/abc`;
        const req = { endpoint, keys: { p256dh: ua.publicKey, auth: ua.auth }, payload: '{"v":1,"title":"Ship tonight?"}', contact: 'me@example.org', urgency: 'high' as const };
        assert.deepEqual(await sendPush(req, keys), { kind: 'sent', status: 201 });
        const h = got[0].headers;
        assert.equal(h.ttl, '86400');
        assert.equal(h.urgency, 'high');
        assert.equal(h['content-encoding'], 'aes128gcm');
        assert.match(String(h.authorization), new RegExp(`^vapid t=[^.]+\\.[^.]+\\.[^,]+, k=${keys.publicKey}$`));
        const claims = JSON.parse(b64(String(h.authorization).split('t=')[1].split('.')[1]).toString());
        assert.equal(claims.aud, new URL(endpoint).origin);
        assert.equal(claims.sub, 'mailto:me@example.org');
        assert.equal(decrypt(got[0].body, ua.privateKey, b64(ua.auth)), req.payload, 'the device decrypts it');
        for (const [status, kind] of [[404, 'gone'], [410, 'gone'], [413, 'tooLarge'], [429, 'retry'], [503, 'retry'], [400, 'failed']] as const) {
            answer = status;
            assert.equal((await sendPush(req, keys)).kind, kind, `${status}: ${kind}`);
        }
        assert.equal(pushOutcomeOf(204).kind, 'sent');
        assert.equal((await sendPush({ ...req, endpoint: 'http://push.example.net/x' }, keys)).kind, 'failed', 'HTTP only to this machine');
        assert.equal(pushEndpointAllowed('https://web.push.apple.com/abc'), true);
        assert.equal(pushEndpointAllowed('ftp://x'), false);
    });

    test('RPS-4: the retries', async () => {
        const keys = loadOrCreateVapidKeys(path.join(DIR, 'retry'));
        const ua = device();
        const req = { endpoint: 'https://push.example.net/s1', keys: { p256dh: ua.publicKey, auth: ua.auth }, payload: 'x'.repeat(50), contact: 'mailto:me@example.org', urgency: 'normal' as const };
        const waits: number[] = [];
        const wait = async (ms: number): Promise<void> => { waits.push(ms); };
        const answers = (list: Array<number | Error>): { poster: PushPoster; bodies: number[] } => {
            const bodies: number[] = [];
            return { bodies, poster: async (_u, _h, body) => { bodies.push(body.length); const a = list.shift() ?? 201; if (a instanceof Error) { throw a; } return { status: a, text: '' }; } };
        };
        let p = answers([429, 201]);
        assert.deepEqual(await deliverPush(req, keys, { poster: p.poster, wait }), { outcome: { kind: 'sent', status: 201 }, attempts: 2 });
        assert.deepEqual(waits, [60_000], 'one minute before the retry');
        waits.length = 0;
        p = answers([500, 502, 503, 504]);
        const given = await deliverPush(req, keys, { poster: p.poster, wait });
        assert.equal(given.outcome.kind, 'failed');
        assert.match((given.outcome as { reason: string }).reason, /given up after 3 retries/);
        assert.equal(given.attempts, 4);
        assert.deepEqual(waits, [60_000, 300_000, 1_800_000]);
        p = answers([413, 201]);
        const cut = await deliverPush(req, keys, { poster: p.poster, wait, cut: (s) => s.slice(0, 10) });
        assert.deepEqual(cut, { outcome: { kind: 'sent', status: 201 }, attempts: 2 });
        assert.ok(p.bodies[1] < p.bodies[0], 'sent again, smaller');
        waits.length = 0;
        p = answers([new Error('ENETUNREACH'), 201]);
        assert.equal((await deliverPush(req, keys, { poster: p.poster, wait })).outcome.kind, 'sent', 'no network: retried');
        p = answers([410]);
        assert.deepEqual(await deliverPush(req, keys, { poster: p.poster, wait }), { outcome: { kind: 'gone', status: 410 }, attempts: 1 });
    });
});
