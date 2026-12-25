/**
 * The remote control's certificates (the idea remote_control, part-server, Encryption; Decisions DP-part-server-1,
 * -2, -6): the shipped authority read, the machine's server certificate made and renewed with `openssl`, and the
 * iPhone profile.
 *
 * - {@link findOpenssl}: `openssl` on the PATH (OpenSSL and macOS's LibreSSL), or why there is none — the server then
 *   keeps HTTPS off with that reason ("install openssl").
 * - {@link readRemoteAuthority}: the extension's `remote/ca/ca.crt` and `ca.key`: subject, SHA-256 fingerprint,
 *   validity; {@link remoteAuthorityConstraints} reads its name constraints through `openssl x509 -text`.
 * - {@link ensureRemoteServerCertificate}: `~/.tom/remote/server.crt` / `server.key` / `server.meta.json` — made when
 *   missing or unreadable, and made again when the address list changed, the authority changed, or fewer than
 *   {@link REMOTE_RENEW_DAYS} days are left; valid {@link REMOTE_SERVER_CERT_DAYS} days; naming `localhost`,
 *   `127.0.0.1`, `::1` and every given address the authority's name constraints allow (an address outside them would
 *   make the whole certificate invalid on the phone, so it is left out and listed in `skipped`).
 * - {@link remoteMobileconfig}: the iPhone profile (`.mobileconfig`) that installs the authority.
 *
 * Keys are files, not VS Code secrets: the server key `0600` in a `0700` folder. Vscode-free; `openssl` is run
 * through an injectable runner. Tested in `__tests__/remoteCertificates.test.ts` (against the real `openssl`).
 */

import { execFile } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

import { addressInRanges, parseIpAddress } from '../utils/cidr';

/** The server certificate's validity: Apple's limit for a server certificate under a user-installed authority. */
export const REMOTE_SERVER_CERT_DAYS = 825;
/** A server certificate with fewer days left is made again. */
export const REMOTE_RENEW_DAYS = 30;
/** The ranges the shipped authority may sign addresses in (its name constraints). */
export const REMOTE_AUTHORITY_RANGES: readonly string[] = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8', '::1/128'];

export const REMOTE_SERVER_CERT_FILE = 'server.crt';
export const REMOTE_SERVER_KEY_FILE = 'server.key';
export const REMOTE_SERVER_META_FILE = 'server.meta.json';

const DAY_MS = 24 * 60 * 60 * 1000;

/** What a run of `openssl` answered. */
export interface OpensslResult {
    code: number;
    stdout: string;
    stderr: string;
}

/** Runs a binary with arguments (injectable for the tests). */
export type OpensslExec = (binary: string, args: readonly string[], cwd?: string) => Promise<OpensslResult>;

/** The default runner: `execFile`, 30 s at most, never through a shell. */
export const runOpenssl: OpensslExec = (binary, args, cwd) => new Promise((resolve) => {
    execFile(binary, [...args], { cwd, timeout: 30_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
        // An exit status is a number; a binary that cannot run (ENOENT, EACCES) has a string code.
        const status = (err as { code?: unknown } | null)?.code;
        const code = !err ? 0 : typeof status === 'number' ? status : 127;
        resolve({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') || (err && !stderr ? err.message : '') });
    });
});

/** `openssl` found: its path, flavour and version. */
export interface OpensslInfo {
    found: true;
    binary: string;
    flavour: 'OpenSSL' | 'LibreSSL';
    version: string;
}

/** `openssl` not usable, with the reason the Status Page shows. */
export interface OpensslMissing {
    found: false;
    reason: string;
}

/** `openssl version`'s output read: OpenSSL (`OpenSSL 3.4.0 22 Oct 2024 …`) or LibreSSL (`LibreSSL 3.3.6`). */
export function parseOpensslVersion(output: string): { flavour: 'OpenSSL' | 'LibreSSL'; version: string } | undefined {
    const m = /^\s*(OpenSSL|LibreSSL)\s+(\d+\.\d+(?:\.\d+)?[a-z]*)/i.exec(output);
    if (!m) { return undefined; }
    return { flavour: m[1].toLowerCase() === 'libressl' ? 'LibreSSL' : 'OpenSSL', version: m[2] };
}

/** The `openssl` binaries on `PATH`, in its order. */
export function opensslOnPath(pathValue: string | undefined = process.env.PATH, platform: NodeJS.Platform = process.platform): string[] {
    const names = platform === 'win32' ? ['openssl.exe', 'openssl'] : ['openssl'];
    const out: string[] = [];
    for (const dir of (pathValue ?? '').split(path.delimiter).filter(Boolean)) {
        for (const name of names) {
            const candidate = path.join(dir, name);
            try {
                if (fs.statSync(candidate).isFile() && !out.includes(candidate)) { out.push(candidate); }
            } catch { /* not there */ }
        }
    }
    return out;
}

/** The first `openssl` on the PATH that answers `openssl version` (see the module comment). */
export async function findOpenssl(opts: { candidates?: readonly string[]; exec?: OpensslExec } = {}): Promise<OpensslInfo | OpensslMissing> {
    const candidates = opts.candidates ?? opensslOnPath();
    const exec = opts.exec ?? runOpenssl;
    if (!candidates.length) { return { found: false, reason: 'openssl is not on the PATH: install openssl (HTTPS stays off, localhost still serves)' }; }
    const tried: string[] = [];
    for (const binary of candidates) {
        const r = await exec(binary, ['version']);
        const parsed = r.code === 0 ? parseOpensslVersion(r.stdout) : undefined;
        if (parsed) { return { found: true, binary, ...parsed }; }
        tried.push(`${binary}: ${(r.stderr || r.stdout).trim().split('\n')[0] || `exit ${r.code}`}`);
    }
    return { found: false, reason: `no openssl on the PATH answers \`openssl version\` (${tried.join('; ')}): install openssl` };
}

/** The shipped authority. */
export interface RemoteAuthority {
    certFile: string;
    keyFile: string;
    certPem: string;
    subject: string;
    /** `AB:CD:…` (SHA-256 of the DER), as the phone shows it. */
    fingerprint256: string;
    validFrom: string;
    validTo: string;
}

/** The authority's files in the extension: `<extensionRoot>/remote/ca/`. */
export function remoteAuthorityFolder(extensionRoot: string): string {
    return path.join(extensionRoot, 'remote', 'ca');
}

/** Read the authority of `caFolder` (`ca.crt`, `ca.key`); throws with a reason when it is missing or no CA. */
export function readRemoteAuthority(caFolder: string): RemoteAuthority {
    const certFile = path.join(caFolder, 'ca.crt');
    const keyFile = path.join(caFolder, 'ca.key');
    let certPem: string;
    try { certPem = fs.readFileSync(certFile, 'utf8'); } catch (e) {
        throw new Error(`the certificate authority ${certFile} cannot be read: ${(e as Error).message}`);
    }
    if (!fs.existsSync(keyFile)) { throw new Error(`the certificate authority's key ${keyFile} is missing`); }
    const cert = new crypto.X509Certificate(certPem);
    if (!cert.ca) { throw new Error(`${certFile} is no certificate authority`); }
    return { certFile, keyFile, certPem, subject: cert.subject, fingerprint256: cert.fingerprint256, validFrom: cert.validFrom, validTo: cert.validTo };
}

/** The authority's name constraints as `openssl x509 -text` prints them (the `Permitted:` entries); [] when none. */
export async function remoteAuthorityConstraints(openssl: OpensslInfo, certFile: string, exec: OpensslExec = runOpenssl): Promise<{ critical: boolean; permitted: string[] }> {
    const r = await exec(openssl.binary, ['x509', '-in', certFile, '-noout', '-text']);
    if (r.code !== 0) { throw new Error(`openssl x509 failed: ${r.stderr.trim()}`); }
    const lines = r.stdout.split('\n');
    const head = lines.findIndex((l) => /X509v3 Name Constraints/.test(l));
    if (head < 0) { return { critical: false, permitted: [] }; }
    const permitted: string[] = [];
    let inPermitted = false;
    for (const line of lines.slice(head + 1)) {
        const t = line.trim();
        if (/^X509v3 /.test(t) || /^Signature Algorithm/.test(t)) { break; }
        if (/^Permitted:?$/.test(t)) { inPermitted = true; continue; }
        if (/^Excluded:?$/.test(t)) { inPermitted = false; continue; }
        if (inPermitted && t) { permitted.push(t); }
    }
    return { critical: /critical/.test(lines[head]), permitted };
}

/** What the server certificate was made for (`server.meta.json`). */
export interface RemoteServerMeta {
    /** The addresses it names beside localhost, sorted. */
    addresses: string[];
    notBefore: string;
    notAfter: string;
    madeAt: string;
    /** The authority's fingerprint it is signed by. */
    authority: string;
}

/** The server certificate as ensured. */
export interface RemoteServerCertificate {
    status: 'made' | 'kept';
    /** Why it was made: missing, unreadable, addresses, authority, expiring. */
    reason?: 'missing' | 'unreadable' | 'addresses' | 'authority' | 'expiring';
    certFile: string;
    keyFile: string;
    meta: RemoteServerMeta;
    /** Given addresses left out: outside the authority's name constraints. */
    skipped: string[];
}

/** The addresses a certificate under the shipped authority can name: inside its constraints, sorted, once each. */
export function signableAddresses(addresses: readonly string[]): { signable: string[]; skipped: string[] } {
    const signable = new Set<string>();
    const skipped: string[] = [];
    for (const a of addresses) {
        const parsed = parseIpAddress(a);
        if (parsed && addressInRanges(a, REMOTE_AUTHORITY_RANGES)) { signable.add(a.toLowerCase()); } else { skipped.push(a); }
    }
    return { signable: [...signable].sort(), skipped };
}

function readMeta(file: string): RemoteServerMeta | undefined {
    try {
        const m = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<RemoteServerMeta>;
        if (!Array.isArray(m.addresses) || typeof m.notAfter !== 'string' || typeof m.authority !== 'string') { return undefined; }
        return m as RemoteServerMeta;
    } catch {
        return undefined;
    }
}

/** The `subjectAltName` value: localhost, the loopback addresses and `addresses`. */
export function subjectAltNames(addresses: readonly string[]): string {
    const ips = ['127.0.0.1', '::1', ...addresses.filter((a) => a !== '127.0.0.1' && a !== '::1')];
    return ['DNS:localhost', ...ips.map((ip) => `IP:${ip}`)].join(', ');
}

/**
 * Make or keep the server certificate in `folder` for `addresses` (the LAN and VPN addresses; see the module
 * comment). Throws with the reason when `openssl` fails or a file cannot be written; the caller keeps HTTPS off.
 */
export async function ensureRemoteServerCertificate(opts: {
    folder: string;
    authority: RemoteAuthority;
    addresses: readonly string[];
    openssl: OpensslInfo;
    now?: Date;
    exec?: OpensslExec;
    /** Make it again whatever its state (Renew on the Status Page). */
    force?: boolean;
}): Promise<RemoteServerCertificate> {
    const now = opts.now ?? new Date();
    const exec = opts.exec ?? runOpenssl;
    const certFile = path.join(opts.folder, REMOTE_SERVER_CERT_FILE);
    const keyFile = path.join(opts.folder, REMOTE_SERVER_KEY_FILE);
    const metaFile = path.join(opts.folder, REMOTE_SERVER_META_FILE);
    const { signable, skipped } = signableAddresses(opts.addresses);

    const reason = opts.force ? 'addresses' : renewalReason(certFile, keyFile, metaFile, signable, opts.authority, now);
    if (!reason) {
        return { status: 'kept', certFile, keyFile, meta: readMeta(metaFile)!, skipped };
    }

    fs.mkdirSync(opts.folder, { recursive: true, mode: 0o700 });
    const work = fs.mkdtempSync(path.join(opts.folder, '.cert-'));
    try {
        const ext = path.join(work, 'server.ext');
        fs.writeFileSync(ext, [
            '[v3]',
            'basicConstraints = critical,CA:false',
            'keyUsage = critical,digitalSignature,keyEncipherment',
            'extendedKeyUsage = serverAuth',
            `subjectAltName = ${subjectAltNames(signable)}`,
            '',
        ].join('\n'));
        const run = async (args: string[]): Promise<void> => {
            const r = await exec(opts.openssl.binary, args, work);
            if (r.code !== 0) { throw new Error(`openssl ${args[0]} failed: ${(r.stderr || r.stdout).trim().split('\n').slice(0, 3).join(' ')}`); }
        };
        await run(['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-subj', '/CN=Tom AI Remote server/O=Tom AI', '-keyout', 'server.key', '-out', 'server.csr']);
        await run(['x509', '-req', '-in', 'server.csr', '-CA', opts.authority.certFile, '-CAkey', opts.authority.keyFile,
            '-set_serial', `0x${crypto.randomBytes(16).toString('hex').replace(/^[89a-f]/, '1')}`, '-days', String(REMOTE_SERVER_CERT_DAYS), '-sha256',
            '-extfile', 'server.ext', '-extensions', 'v3', '-out', 'server.crt']);

        const pem = fs.readFileSync(path.join(work, 'server.crt'), 'utf8');
        const cert = new crypto.X509Certificate(pem);
        const ca = new crypto.X509Certificate(opts.authority.certPem);
        if (!cert.checkIssued(ca) || !cert.verify(ca.publicKey)) { throw new Error('the server certificate openssl made is not signed by the authority'); }
        const meta: RemoteServerMeta = {
            addresses: signable,
            notBefore: new Date(cert.validFrom).toISOString(),
            notAfter: new Date(cert.validTo).toISOString(),
            madeAt: now.toISOString(),
            authority: opts.authority.fingerprint256,
        };
        const place = (name: string, content: string | Buffer, mode: number): void => {
            const tmp = path.join(opts.folder, `${name}.tmp`);
            fs.writeFileSync(tmp, content, { mode });
            fs.chmodSync(tmp, mode);
            fs.renameSync(tmp, path.join(opts.folder, name));
        };
        place(REMOTE_SERVER_KEY_FILE, fs.readFileSync(path.join(work, 'server.key')), 0o600);
        place(REMOTE_SERVER_CERT_FILE, pem, 0o644);
        place(REMOTE_SERVER_META_FILE, JSON.stringify(meta, null, 2) + '\n', 0o644);
        return { status: 'made', reason, certFile, keyFile, meta, skipped };
    } finally {
        fs.rmSync(work, { recursive: true, force: true });
    }
}

/** Why the certificate in `folder` must be made again, or undefined when it is kept. */
function renewalReason(certFile: string, keyFile: string, metaFile: string, addresses: readonly string[], authority: RemoteAuthority, now: Date): RemoteServerCertificate['reason'] {
    if (!fs.existsSync(certFile) || !fs.existsSync(keyFile) || !fs.existsSync(metaFile)) { return 'missing'; }
    let cert: crypto.X509Certificate;
    try {
        cert = new crypto.X509Certificate(fs.readFileSync(certFile));
        crypto.createPrivateKey(fs.readFileSync(keyFile));
    } catch {
        return 'unreadable';
    }
    const meta = readMeta(metaFile);
    if (!meta) { return 'unreadable'; }
    if (meta.authority !== authority.fingerprint256 || !cert.checkIssued(new crypto.X509Certificate(authority.certPem))) { return 'authority'; }
    const listed = [...meta.addresses].sort();
    if (listed.length !== addresses.length || listed.some((a, i) => a !== addresses[i])) { return 'addresses'; }
    const end = Date.parse(cert.validTo);
    const start = Date.parse(cert.validFrom);
    if (!Number.isFinite(end) || end - now.getTime() < REMOTE_RENEW_DAYS * DAY_MS || now.getTime() < start - DAY_MS) { return 'expiring'; }
    return undefined;
}

/** The iPhone profile that installs the authority as a trusted root (`com.apple.security.root`). */
export function remoteMobileconfig(authority: Pick<RemoteAuthority, 'certPem' | 'fingerprint256'>): string {
    const der = new crypto.X509Certificate(authority.certPem).raw.toString('base64');
    // Stable UUIDs from the fingerprint: installing the same authority again replaces the profile.
    const uuid = (salt: string): string => {
        const h = crypto.createHash('sha256').update(`${salt}:${authority.fingerprint256}`).digest('hex');
        return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`.toUpperCase();
    };
    const wrapped = der.replace(/(.{64})/g, '$1\n\t\t\t');
    return [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
        '<plist version="1.0">',
        '<dict>',
        '\t<key>PayloadContent</key>',
        '\t<array>',
        '\t\t<dict>',
        '\t\t\t<key>PayloadCertificateFileName</key>',
        '\t\t\t<string>tom-ai-remote-ca.crt</string>',
        '\t\t\t<key>PayloadContent</key>',
        `\t\t\t<data>\n\t\t\t${wrapped}\n\t\t\t</data>`,
        '\t\t\t<key>PayloadDescription</key>',
        '\t\t\t<string>The certificate authority of the Tom AI remote control (private addresses and localhost only).</string>',
        '\t\t\t<key>PayloadDisplayName</key>',
        '\t\t\t<string>Tom AI Remote</string>',
        '\t\t\t<key>PayloadIdentifier</key>',
        '\t\t\t<string>de.tom-ai.remote.ca</string>',
        '\t\t\t<key>PayloadType</key>',
        '\t\t\t<string>com.apple.security.root</string>',
        '\t\t\t<key>PayloadUUID</key>',
        `\t\t\t<string>${uuid('payload')}</string>`,
        '\t\t\t<key>PayloadVersion</key>',
        '\t\t\t<integer>1</integer>',
        '\t\t</dict>',
        '\t</array>',
        '\t<key>PayloadDescription</key>',
        `\t<string>Installs the certificate authority Tom AI Remote (SHA-256 ${authority.fingerprint256}). Compare the fingerprint with the Status Page before trusting it.</string>`,
        '\t<key>PayloadDisplayName</key>',
        '\t<string>Tom AI Remote</string>',
        '\t<key>PayloadIdentifier</key>',
        '\t<string>de.tom-ai.remote</string>',
        '\t<key>PayloadRemovalDisallowed</key>',
        '\t<false/>',
        '\t<key>PayloadType</key>',
        '\t<string>Configuration</string>',
        '\t<key>PayloadUUID</key>',
        `\t<string>${uuid('profile')}</string>`,
        '\t<key>PayloadVersion</key>',
        '\t<integer>1</integer>',
        '</dict>',
        '</plist>',
        '',
    ].join('\n');
}
