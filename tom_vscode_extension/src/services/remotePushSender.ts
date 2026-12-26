/**
 * Sending a Web Push message (the idea remote_control, part-notifications; Decisions DP-part-notifications-3: written on
 * Node's own crypto module, no library in the VSIX).
 *
 * - **The VAPID key pair** ({@link loadOrCreateVapidKeys}): a P-256 key pair that identifies the server to the push
 *   services, made once per machine: the private key `~/.tom/remote/vapid.key` (PKCS#8 PEM, owner-only `0600`), the
 *   public key `vapid.pub` (the uncompressed point, base64url — what a page subscribes with). Renewing it
 *   ({@link renewVapidKeys}) invalidates every subscription.
 * - **The signed token** ({@link vapidJwt}): an ES256 JWT `{aud: <the push service's origin>, exp, sub: mailto:<contact>}`
 *   (RFC 8292), sent as `Authorization: vapid t=<jwt>, k=<public key>`.
 * - **The encryption** ({@link encryptPushPayload}): RFC 8291 over the `aes128gcm` content encoding of RFC 8188 — an
 *   ephemeral key agreement with the device's key, the device's auth secret, HKDF-SHA-256 to the content key and nonce,
 *   one record with the delimiter `0x02`. The keys and the salt can be given (the RFC's worked example in the tests).
 * - **The send** ({@link sendPush}): an HTTPS `POST` to the subscription's endpoint with `TTL` (24 h), `Urgency`,
 *   `Content-Encoding: aes128gcm`; the push service's answer read as an outcome — `201`/`2xx` sent, `404`/`410` gone
 *   (the caller deletes the subscription), `413` too large, `429`/`5xx`/no network retry.
 * - **The retries** ({@link deliverPush}): a retry after 1 min, 5 min, 30 min, then dropped; a `413` is sent once more
 *   with the payload cut.
 *
 * Vscode-free. Tested in `__tests__/remotePushSender.test.ts`.
 */

import * as crypto from 'crypto';
import * as fs from 'fs';
import * as http from 'http';
import * as https from 'https';
import * as path from 'path';

import { remoteFolder } from './remoteMasterLock';

export const VAPID_PRIVATE_FILE = 'vapid.key';
export const VAPID_PUBLIC_FILE = 'vapid.pub';

/** The VAPID key pair. */
export interface VapidKeys {
    /** The private key (a crypto key object). */
    privateKey: crypto.KeyObject;
    /** The public key: the uncompressed P-256 point, base64url. */
    publicKey: string;
}

/** The uncompressed point of a P-256 public key. */
function rawPublicKey(key: crypto.KeyObject): Buffer {
    const jwk = key.export({ format: 'jwk' }) as { x: string; y: string };
    return Buffer.concat([Buffer.from([0x04]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]);
}

/** Read the VAPID key pair of `folder` (default `~/.tom/remote/`), making it when there is none. */
export function loadOrCreateVapidKeys(folder: string = remoteFolder()): VapidKeys {
    const priv = path.join(folder, VAPID_PRIVATE_FILE);
    const pub = path.join(folder, VAPID_PUBLIC_FILE);
    if (fs.existsSync(priv)) {
        const privateKey = crypto.createPrivateKey(fs.readFileSync(priv, 'utf8'));
        const publicKey = rawPublicKey(crypto.createPublicKey(privateKey)).toString('base64url');
        if (!fs.existsSync(pub) || fs.readFileSync(pub, 'utf8').trim() !== publicKey) { writeFileAtomic(pub, `${publicKey}\n`, 0o644); }
        return { privateKey, publicKey };
    }
    return renewVapidKeys(folder);
}

/** Make a new VAPID key pair in `folder` (every subscription made with the old one stops working). */
export function renewVapidKeys(folder: string = remoteFolder()): VapidKeys {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    writeFileAtomic(path.join(folder, VAPID_PRIVATE_FILE), privateKey.export({ format: 'pem', type: 'pkcs8' }) as string, 0o600);
    const raw = rawPublicKey(publicKey).toString('base64url');
    writeFileAtomic(path.join(folder, VAPID_PUBLIC_FILE), `${raw}\n`, 0o644);
    return { privateKey, publicKey: raw };
}

/** The public key of `folder` without making one: undefined when there is none yet. */
export function readVapidPublicKey(folder: string = remoteFolder()): string | undefined {
    try { return fs.readFileSync(path.join(folder, VAPID_PUBLIC_FILE), 'utf8').trim() || undefined; } catch { return undefined; }
}

function writeFileAtomic(file: string, text: string, mode: number): void {
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, text, { mode });
    fs.renameSync(tmp, file);
    try { fs.chmodSync(file, mode); } catch { /* not on this file system */ }
}

/** The VAPID JWT (ES256) for the push service at `audience` (its origin), valid until `expiresAt` (seconds). */
export function vapidJwt(opts: { audience: string; subject: string; expiresAt: number }, privateKey: crypto.KeyObject): string {
    const header = Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })).toString('base64url');
    const claims = Buffer.from(JSON.stringify({ aud: opts.audience, exp: opts.expiresAt, sub: opts.subject })).toString('base64url');
    const data = `${header}.${claims}`;
    const signature = crypto.sign('sha256', Buffer.from(data), { key: privateKey, dsaEncoding: 'ieee-p1363' });
    return `${data}.${signature.toString('base64url')}`;
}

/** HMAC-SHA-256. */
function hmac(key: Buffer, data: Buffer): Buffer {
    return crypto.createHmac('sha256', key).update(data).digest();
}

/** The intermediate values of an encryption (the RFC's worked example lists them). */
export interface PushEncryptionTrace {
    ecdhSecret: Buffer;
    prkKey: Buffer;
    ikm: Buffer;
    prk: Buffer;
    cek: Buffer;
    nonce: Buffer;
    header: Buffer;
    ciphertext: Buffer;
}

/** The record size written into the header. */
export const PUSH_RECORD_SIZE = 4096;

/**
 * Encrypt `payload` for the device with public key `uaPublic` (65 bytes) and auth secret `authSecret` (16 bytes), RFC
 * 8291: answers the request body (header and ciphertext) and the intermediate values. `opts.asPrivate` (32 bytes) and
 * `opts.salt` (16 bytes) are random unless given.
 */
export function encryptPushPayload(payload: Buffer, uaPublic: Buffer, authSecret: Buffer, opts: { asPrivate?: Buffer; salt?: Buffer } = {}): { body: Buffer; trace: PushEncryptionTrace } {
    const ecdh = crypto.createECDH('prime256v1');
    if (opts.asPrivate) { ecdh.setPrivateKey(opts.asPrivate); } else { ecdh.generateKeys(); }
    const asPublic = ecdh.getPublicKey();
    const salt = opts.salt ?? crypto.randomBytes(16);
    const ecdhSecret = ecdh.computeSecret(uaPublic);
    // RFC 8291 § 3.4: the auth secret mixed in, then the key info naming both public keys.
    const prkKey = hmac(authSecret, ecdhSecret);
    const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0', 'utf8'), uaPublic, asPublic]);
    const ikm = hmac(prkKey, Buffer.concat([keyInfo, Buffer.from([1])]));
    // RFC 8188 § 2.2–2.3: the content-encryption key and the nonce.
    const prk = hmac(salt, ikm);
    const cek = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'), Buffer.from([1])])).subarray(0, 16);
    const nonce = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: nonce\0', 'utf8'), Buffer.from([1])])).subarray(0, 12);
    const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
    const ciphertext = Buffer.concat([cipher.update(Buffer.concat([payload, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
    const rs = Buffer.alloc(4);
    rs.writeUInt32BE(PUSH_RECORD_SIZE, 0);
    const header = Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic]);
    return { body: Buffer.concat([header, ciphertext]), trace: { ecdhSecret, prkKey, ikm, prk, cek, nonce, header, ciphertext } };
}

/** A push to send. */
export interface PushRequest {
    endpoint: string;
    keys: { p256dh: string; auth: string };
    /** The plaintext (the payload JSON). */
    payload: string;
    /** The VAPID contact, `mailto:<address>` or an address (`mailto:` added). */
    contact: string;
    urgency: 'high' | 'normal';
    /** Seconds the push service keeps it (default 24 h). */
    ttl?: number;
}

/** What the push service answered. */
export type PushOutcome =
    | { kind: 'sent'; status: number }
    | { kind: 'gone'; status: 404 | 410 }
    | { kind: 'tooLarge'; status: 413 }
    | { kind: 'retry'; status?: number; reason: string }
    | { kind: 'failed'; status?: number; reason: string };

/** How a push is posted (tests post to a fake push service). */
export type PushPoster = (url: URL, headers: Record<string, string>, body: Buffer) => Promise<{ status: number; text: string }>;

/** The live poster: HTTPS (HTTP only for a push service on this machine, the tests' fake one). */
export const nodePushPoster: PushPoster = (url, headers, body) => new Promise((resolve, reject) => {
    const lib = url.protocol === 'http:' ? http : https;
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the HTTP header name
    const req = lib.request(url, { method: 'POST', headers: { ...headers, 'Content-Length': String(body.length) }, timeout: 30_000 }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8').slice(0, 500) }));
    });
    req.on('timeout', () => req.destroy(new Error('the push service did not answer in time')));
    req.on('error', reject);
    req.end(body);
});

/** Whether `endpoint` may be posted to: HTTPS, or HTTP to this machine. */
export function pushEndpointAllowed(endpoint: string): boolean {
    try {
        const u = new URL(endpoint);
        return u.protocol === 'https:' || (u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]'));
    } catch { return false; }
}

/** The push service's answer as an outcome. */
export function pushOutcomeOf(status: number, text = ''): PushOutcome {
    if (status >= 200 && status < 300) { return { kind: 'sent', status }; }
    if (status === 404 || status === 410) { return { kind: 'gone', status }; }
    if (status === 413) { return { kind: 'tooLarge', status }; }
    if (status === 429 || status >= 500) { return { kind: 'retry', status, reason: `the push service answered ${status}${text ? `: ${text.trim().slice(0, 120)}` : ''}` }; }
    return { kind: 'failed', status, reason: `the push service answered ${status}${text ? `: ${text.trim().slice(0, 120)}` : ''}` };
}

/** Send one push: encrypted, signed, posted; answers the push service's outcome. */
export async function sendPush(req: PushRequest, vapid: VapidKeys, poster: PushPoster = nodePushPoster, now: () => number = Date.now): Promise<PushOutcome> {
    if (!pushEndpointAllowed(req.endpoint)) { return { kind: 'failed', reason: 'the endpoint is no HTTPS URL' }; }
    const url = new URL(req.endpoint);
    let body: Buffer;
    try {
        body = encryptPushPayload(Buffer.from(req.payload, 'utf8'), Buffer.from(req.keys.p256dh, 'base64url'), Buffer.from(req.keys.auth, 'base64url')).body;
    } catch (e) {
        return { kind: 'failed', reason: `the subscription's keys cannot be used: ${(e as Error).message}` };
    }
    const subject = req.contact.startsWith('mailto:') ? req.contact : `mailto:${req.contact}`;
    const jwt = vapidJwt({ audience: url.origin, subject, expiresAt: Math.floor(now() / 1000) + 12 * 3600 }, vapid.privateKey);
    const headers = {
        /* eslint-disable @typescript-eslint/naming-convention -- HTTP header names */
        'TTL': String(req.ttl ?? 24 * 3600),
        'Urgency': req.urgency,
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        'Authorization': `vapid t=${jwt}, k=${vapid.publicKey}`,
        /* eslint-enable @typescript-eslint/naming-convention */
    };
    try {
        const answer = await poster(url, headers, body);
        return pushOutcomeOf(answer.status, answer.text);
    } catch (e) {
        return { kind: 'retry', reason: `push service not reachable (${(e as Error).message})` };
    }
}

/** The waits before each retry (1 min, 5 min, 30 min); then the push is dropped. */
export const PUSH_RETRY_DELAYS_MS: readonly number[] = [60_000, 300_000, 1_800_000];

/** What a delivery ended in: the outcome, how many sends it took, and whether the payload was cut. */
export interface PushDelivery {
    outcome: PushOutcome;
    attempts: number;
}

/**
 * Deliver a push: sent, else retried after {@link PUSH_RETRY_DELAYS_MS} on a retry outcome, a `413` sent once more with
 * `cut(payload)`; `gone` and `failed` end it. `wait` is how a delay passes (the tests pass at once).
 */
export async function deliverPush(
    req: PushRequest,
    vapid: VapidKeys,
    opts: { poster?: PushPoster; wait?: (ms: number) => Promise<void>; cut?: (payload: string) => string; delays?: readonly number[] } = {},
): Promise<PushDelivery> {
    const wait = opts.wait ?? ((ms) => new Promise<void>((r) => { const t = setTimeout(r, ms); t.unref?.(); }));
    const delays = opts.delays ?? PUSH_RETRY_DELAYS_MS;
    let current = req;
    let attempts = 0;
    let cutOnce = false;
    for (let retry = 0; ; ) {
        attempts++;
        const outcome = await sendPush(current, vapid, opts.poster);
        if (outcome.kind === 'tooLarge' && !cutOnce && opts.cut) {
            cutOnce = true;
            current = { ...current, payload: opts.cut(current.payload) };
            continue;
        }
        if (outcome.kind !== 'retry' || retry >= delays.length) {
            return { outcome: outcome.kind === 'retry' ? { kind: 'failed', ...(outcome.status ? { status: outcome.status } : {}), reason: `${outcome.reason}; given up after ${delays.length} retries` } : outcome, attempts };
        }
        await wait(delays[retry]);
        retry++;
    }
}
