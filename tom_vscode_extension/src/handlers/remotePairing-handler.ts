/**
 * Pairing per device (the idea remote_control, part-server, Pairing per device; Decisions BP-2, DP-part-server-3 and
 * -4): how a browser becomes a paired device of the Remote Server, how every request is checked, and revoke.
 *
 * - {@link RemotePairingBroker}: the pending pairings. A request gets a six-digit code made for it and an id; the
 *   master window asks `Remote control: pair <device> from <address>? Code 482 913` with **Allow** and **Deny**;
 *   Allow pairs the device (services/remoteDeviceStore.ts) and holds its token until the waiting page fetches it once;
 *   Deny refuses, no answer in two minutes is "nobody answered". At most three pending pairings at a time and five
 *   requests per address an hour; a further request is refused (429) without a notification.
 * - {@link createRemotePairingHook}: the server's pairing hook — the device cookie (`tom_remote`, `HttpOnly`,
 *   `SameSite=Strict`, `Secure` except on plain localhost) checked on every request and WebSocket upgrade, "last seen"
 *   noted at most once a minute (and the cookie renewed with it), the pairing page for an unpaired page request, and the
 *   routes `GET /pair` (the page), `POST /pair` (`{name}` → `{id, code}`; its Origin must be the server's own) and
 *   `GET /pair/wait?id=` (a long poll; on Allow the answer carries the cookie). The page is `media/remote/pair.html`,
 *   `pair.js`, `pair.css`, rendered by utils/webviewLoader.ts's `renderWebviewHtml`.
 * - {@link revokeRemoteDevice}: removes the device from the store, deletes its push subscriptions and closes its live channels at once — here when
 *   this window runs the server, else through the window request `remoteRevoke {deviceId}` to the master window.
 * - {@link registerRemotePairing}: the activation — the hook set on the server, the notification as the broker's ask.
 *
 * Localhost pairs like any other address (DP-part-server-3); a device stays paired until it is revoked
 * (DP-part-server-4).
 */

/* eslint-disable @typescript-eslint/naming-convention -- HTTP header names are keys here */
import * as crypto from 'crypto';
import * as fs from 'fs';
import type * as http from 'http';
import * as path from 'path';
import * as vscode from 'vscode';

import { RemotePushStore } from '../services/remotePushStore';
import { RemoteDeviceStore, cleanDeviceName } from '../services/remoteDeviceStore';
import { RemoteMasterLock, remoteLockLive } from '../services/remoteMasterLock';
import { sendWindowRequest } from '../services/windowRequests';
import { remoteSecurityHeaders } from '../utils/remoteRoutes';
import { generateNonce, renderWebviewHtml } from '../utils/webviewLoader';
import { closeRemoteDeviceHere, setRemoteServerHooks, type RemotePairingHook, type RemoteRequestContext } from './remoteServer-handler';

/** The device cookie. */
export const REMOTE_COOKIE = 'tom_remote';
/** The cookie's lifetime, renewed whenever "last seen" is written: in effect a device stays paired until revoked. */
export const REMOTE_COOKIE_MAX_AGE_S = 400 * 24 * 60 * 60;
/** An unanswered pairing ends after this long (ms). */
export const REMOTE_PAIRING_TIMEOUT_MS = 120_000;
/** At most this many pairings wait for an answer at a time. */
export const REMOTE_MAX_PENDING_PAIRINGS = 3;
/** At most this many pairing requests per address an hour. */
export const REMOTE_MAX_PAIRINGS_PER_ADDRESS_HOUR = 5;
/** A `/pair/wait` long poll answers "pending" after this long (ms); the page asks again. */
export const REMOTE_PAIR_WAIT_MS = 25_000;
/** A decided pairing is kept this long for its page to fetch the outcome (ms). */
export const REMOTE_PAIRING_KEEP_MS = 5 * 60_000;

/** How the master window answered. */
export type RemotePairingAnswer = 'allow' | 'deny' | undefined;

/** A pairing request as the notification shows it. */
export interface RemotePairingRequest {
    id: string;
    name: string;
    address: string;
    code: string;
}

/** The state a waiting page reads. */
export type RemotePairingState =
    | { state: 'pending'; code: string }
    | { state: 'allowed'; deviceId: string; token: string }
    | { state: 'denied' }
    | { state: 'timeout' }
    | { state: 'unknown' };

interface PendingPairing {
    request: RemotePairingRequest;
    createdAt: number;
    outcome?: RemotePairingState;
    decidedAt?: number;
    timer?: NodeJS.Timeout;
    waiters: Array<() => void>;
}

/** The six digits shown as `482 913`. */
export function formatPairingCode(code: string): string {
    return `${code.slice(0, 3)} ${code.slice(3)}`;
}

/** The notification's text. */
export function pairingNotificationText(request: Pick<RemotePairingRequest, 'name' | 'address' | 'code'>): string {
    return `Remote control: pair ${request.name} from ${request.address}? Code ${formatPairingCode(request.code)}`;
}

/** Collaborators of the broker. */
export interface RemotePairingBrokerDeps {
    store: Pick<RemoteDeviceStore, 'pair'>;
    /** Ask the user (the master window's notification); undefined: dismissed without an answer. */
    ask: (request: RemotePairingRequest) => Promise<RemotePairingAnswer>;
    timeoutMs?: number;
    now?: () => number;
    log?: (line: string) => void;
    /** A pairing was asked or decided (the Status Page card refreshes). */
    onChange?: () => void;
}

/** The pending pairings and their limits (see the module comment). */
export class RemotePairingBroker {
    private readonly pairings = new Map<string, PendingPairing>();
    /** Request times per address, for the hourly limit. */
    private readonly perAddress = new Map<string, number[]>();

    constructor(private readonly deps: RemotePairingBrokerDeps) {}

    private now(): number {
        return this.deps.now?.() ?? Date.now();
    }

    /** The pairings that wait for an answer. */
    get pendingCount(): number {
        return [...this.pairings.values()].filter((p) => !p.outcome).length;
    }

    /**
     * A new pairing request from `address` for a device named `name`: its id and code, or why it is refused (no
     * notification then).
     */
    request(input: { name: string; address: string }): { ok: true; id: string; code: string } | { ok: false; reason: string } {
        this.prune();
        const now = this.now();
        const recent = (this.perAddress.get(input.address) ?? []).filter((t) => now - t < 60 * 60_000);
        if (recent.length >= REMOTE_MAX_PAIRINGS_PER_ADDRESS_HOUR) {
            this.perAddress.set(input.address, recent);
            return { ok: false, reason: `too many pairing requests from ${input.address} this hour; try again later` };
        }
        if (this.pendingCount >= REMOTE_MAX_PENDING_PAIRINGS) {
            return { ok: false, reason: 'too many pairings wait for an answer; try again in a few minutes' };
        }
        recent.push(now);
        this.perAddress.set(input.address, recent);
        const request: RemotePairingRequest = {
            id: crypto.randomBytes(16).toString('base64url'),
            name: input.name,
            address: input.address,
            code: String(crypto.randomInt(0, 1_000_000)).padStart(6, '0'),
        };
        const pending: PendingPairing = { request, createdAt: now, waiters: [] };
        this.pairings.set(request.id, pending);
        pending.timer = setTimeout(() => this.decide(request.id, { state: 'timeout' }), this.deps.timeoutMs ?? REMOTE_PAIRING_TIMEOUT_MS);
        this.deps.log?.(`pairing ${request.id}: ${request.name} from ${request.address}, code ${request.code}`);
        void this.deps.ask(request).then((answer) => { this.answer(request.id, answer); },
            (e) => this.deps.log?.(`pairing ${request.id}: the question failed: ${(e as Error).message}`));
        this.deps.onChange?.();
        return { ok: true, id: request.id, code: request.code };
    }

    /**
     * Answer pairing `id`: Allow pairs the device, Deny refuses, undefined (dismissed) leaves it waiting. The
     * notification and the Status Page card's buttons both answer here; the first answer counts. True when it decided.
     */
    answer(id: string, answer: RemotePairingAnswer): boolean {
        const pending = this.pairings.get(id);
        if (!pending || pending.outcome || answer === undefined) { return false; }
        if (answer === 'allow') {
            const { device, token } = this.deps.store.pair({ name: pending.request.name, address: pending.request.address });
            this.decide(id, { state: 'allowed', deviceId: device.id, token });
        } else {
            this.decide(id, { state: 'denied' });
        }
        return true;
    }

    /** The pairings that wait for an answer, oldest first (the card's Pairing requests). */
    pendingRequests(): RemotePairingRequest[] {
        return [...this.pairings.values()].filter((p) => !p.outcome).sort((a, b) => a.createdAt - b.createdAt).map((p) => ({ ...p.request }));
    }

    /** The state of pairing `id` for a page at `address` (another address learns nothing). */
    state(id: string, address: string): RemotePairingState {
        const p = this.pairings.get(id);
        if (!p || p.request.address !== address) { return { state: 'unknown' }; }
        return p.outcome ?? { state: 'pending', code: p.request.code };
    }

    /**
     * Wait up to `ms` for pairing `id` to be decided; answers its state. An allowed pairing's token is answered once:
     * the pairing is forgotten after that.
     */
    async wait(id: string, address: string, ms: number = REMOTE_PAIR_WAIT_MS): Promise<RemotePairingState> {
        const p = this.pairings.get(id);
        if (p && p.request.address === address && !p.outcome) {
            await new Promise<void>((resolve) => {
                const timer = setTimeout(resolve, ms);
                p.waiters.push(() => { clearTimeout(timer); resolve(); });
            });
        }
        const s = this.state(id, address);
        if (s.state === 'allowed') { this.pairings.delete(id); }
        return s;
    }

    /** Stop every pending pairing (the server stops): they end as "nobody answered". */
    dispose(): void {
        for (const [id, p] of this.pairings) {
            if (!p.outcome) { this.decide(id, { state: 'timeout' }); }
            if (p.timer) { clearTimeout(p.timer); }
        }
    }

    private decide(id: string, outcome: RemotePairingState): void {
        const p = this.pairings.get(id);
        if (!p || p.outcome) { return; }
        p.outcome = outcome;
        p.decidedAt = this.now();
        if (p.timer) { clearTimeout(p.timer); }
        this.deps.log?.(`pairing ${id}: ${outcome.state}`);
        for (const w of p.waiters.splice(0)) { w(); }
        this.deps.onChange?.();
    }

    private prune(): void {
        const now = this.now();
        for (const [id, p] of this.pairings) {
            if (p.outcome && now - (p.decidedAt ?? now) > REMOTE_PAIRING_KEEP_MS) { this.pairings.delete(id); }
        }
    }
}

/** A request's cookie value by name. */
export function cookieValue(header: string | undefined, name: string): string | undefined {
    for (const part of (header ?? '').split(';')) {
        const i = part.indexOf('=');
        if (i < 0) { continue; }
        if (part.slice(0, i).trim() === name) { return decodeURIComponent(part.slice(i + 1).trim()); }
    }
    return undefined;
}

/** The `Set-Cookie` value of a device token: `Secure` on HTTPS, never on plain localhost. */
export function remoteCookieHeader(token: string, secure: boolean): string {
    return [`${REMOTE_COOKIE}=${token}`, 'Path=/', `Max-Age=${REMOTE_COOKIE_MAX_AGE_S}`, 'HttpOnly', 'SameSite=Strict', ...(secure ? ['Secure'] : [])].join('; ');
}

/** The address a request comes from (an IPv4-mapped IPv6 address as its IPv4). */
export function remoteAddressOf(req: http.IncomingMessage): string {
    return (req.socket.remoteAddress ?? '').replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, '');
}

/** A path on this server to go to after pairing (`/w/...`), never another origin. */
export function safeNextPath(value: string | undefined | null): string {
    if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\') || /[\r\n]/.test(value)) { return '/'; }
    if (value.startsWith('/pair')) { return '/'; }
    return value;
}

/** The pairing page (`media/remote/pair.html`), rendered for one request. */
export function renderPairingPage(extensionRoot: string, opts: { secure: boolean; localhost: boolean; next: string }): { html: string; nonce: string } {
    const raw = fs.readFileSync(path.join(extensionRoot, 'media', 'remote', 'pair.html'), 'utf8');
    const nonce = generateNonce().replace(/[^A-Za-z0-9_-]/g, '');
    const html = renderWebviewHtml(raw, {
        cspSource: "'self'",
        nonce,
        baseUri: '/remote',
        sharedUri: '/media/shared',
        init: { secure: opts.secure, localhost: opts.localhost, next: opts.next },
    });
    return { html, nonce };
}

function sendJson(res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
    const text = JSON.stringify(body);
    res.writeHead(status, { ...remoteSecurityHeaders({ page: true }), 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': String(Buffer.byteLength(text)), ...headers });
    res.end(text);
}

function readBody(req: http.IncomingMessage, limit = 4096): Promise<string | undefined> {
    return new Promise((resolve) => {
        let body = '';
        let over = false;
        req.on('data', (chunk: Buffer) => {
            if (over) { return; }
            body += chunk.toString('utf8');
            if (body.length > limit) { over = true; }
        });
        req.on('end', () => resolve(over ? undefined : body));
        req.on('error', () => resolve(undefined));
    });
}

/** Collaborators of the pairing hook. */
export interface RemotePairingHookDeps {
    extensionRoot: string;
    store: RemoteDeviceStore;
    broker: RemotePairingBroker;
    log?: (line: string) => void;
}

/** The server's pairing hook (see the module comment). */
export function createRemotePairingHook(deps: RemotePairingHookDeps): RemotePairingHook {
    const servePage = (req: http.IncomingMessage, res: http.ServerResponse, ctx: RemoteRequestContext, next: string): void => {
        const localhost = ctx.address === '127.0.0.1' || ctx.address === '::1';
        let page: { html: string; nonce: string };
        try {
            page = renderPairingPage(deps.extensionRoot, { secure: ctx.secure, localhost, next });
        } catch (e) {
            res.writeHead(500, { ...remoteSecurityHeaders({ page: true }), 'Content-Type': 'text/plain; charset=utf-8' });
            res.end(`The pairing page cannot be read: ${(e as Error).message}\n`);
            return;
        }
        res.writeHead(200, { ...remoteSecurityHeaders({ page: true, nonce: page.nonce }), 'Content-Type': 'text/html; charset=utf-8' });
        res.end(req.method === 'HEAD' ? undefined : page.html);
    };
    return {
        authenticate(req, res) {
            const device = deps.store.findByToken(cookieValue(req.headers.cookie, REMOTE_COOKIE));
            if (!device) { return undefined; }
            const secure = !!(req.socket as { encrypted?: boolean }).encrypted;
            if (deps.store.touch(device.id, remoteAddressOf(req)) && res && !res.headersSent) {
                // The cookie renewed with "last seen": a device in use never reaches the cookie's end.
                res.setHeader('Set-Cookie', remoteCookieHeader(cookieValue(req.headers.cookie, REMOTE_COOKIE)!, secure));
            }
            return { deviceId: device.id };
        },
        answerUnpaired(req, res, ctx) {
            servePage(req, res, ctx, safeNextPath(req.url));
        },
        answerPairing(req, res, ctx) {
            const url = new URL(req.url ?? '/', 'http://local');
            switch (ctx.route.kind) {
                case 'pairPage':
                    servePage(req, res, ctx, safeNextPath(url.searchParams.get('next')));
                    return;
                case 'pairPost': {
                    if (!ctx.originAllowed(req.headers.origin)) { sendJson(res, 403, { error: 'wrong Origin' }); return; }
                    void readBody(req).then((body) => {
                        let name: unknown;
                        try { name = body ? (JSON.parse(body) as { name?: unknown }).name : undefined; } catch { name = undefined; }
                        if (body === undefined || typeof name !== 'string') { sendJson(res, 400, { error: 'send {"name": "<device name>"}' }); return; }
                        const r = deps.broker.request({ name: cleanDeviceName(name), address: remoteAddressOf(req) });
                        if (!r.ok) { sendJson(res, 429, { error: r.reason }); return; }
                        sendJson(res, 201, { id: r.id, code: formatPairingCode(r.code), timeoutSeconds: Math.round(REMOTE_PAIRING_TIMEOUT_MS / 1000) });
                    });
                    return;
                }
                case 'pairWait': {
                    const id = url.searchParams.get('id') ?? '';
                    void deps.broker.wait(id, remoteAddressOf(req)).then((s) => {
                        if (res.destroyed) { return; }
                        if (s.state === 'allowed') {
                            deps.log?.(`device ${s.deviceId} paired from ${remoteAddressOf(req)}`);
                            sendJson(res, 200, { state: 'allowed' }, { 'Set-Cookie': remoteCookieHeader(s.token, ctx.secure) });
                            return;
                        }
                        sendJson(res, s.state === 'unknown' ? 404 : 200, s.state === 'pending' ? { state: 'pending' } : { state: s.state });
                    });
                    return;
                }
                default:
                    sendJson(res, 404, { error: 'not found' });
            }
        },
    };
}

/** Collaborators of {@link revokeRemoteDevice}. */
export interface RemoteRevokeDeps {
    store: Pick<RemoteDeviceStore, 'revoke'>;
    /** The push subscriptions (services/remotePushStore.ts): a revoked device's are deleted. */
    push?: Pick<RemotePushStore, 'deleteByDevice'>;
    /** Close the device's channels here; undefined when this window runs no server. */
    closeHere: (deviceId: string) => number | undefined;
    lock: Pick<RemoteMasterLock, 'read'>;
    /** Send a window request (services/windowRequests.ts). */
    send: (windowId: string, request: { type: 'remoteRevoke'; deviceId: string }) => boolean;
    ownWindowId: string;
}

/**
 * Revoke device `deviceId` from any window: removed from the store (the next request gets the pairing page), its push
 * subscriptions deleted (it gets no more pushes), and its open live channels closed at once — here when this window
 * serves, else by the master window through `remoteRevoke`.
 */
export function revokeRemoteDevice(deviceId: string, deps: RemoteRevokeDeps): { removed: boolean; closed: number | 'sent' | 'noMaster'; subscriptions: number } {
    const removed = deps.store.revoke(deviceId);
    const subscriptions = deps.push ? deps.push.deleteByDevice(deviceId) : 0;
    const here = deps.closeHere(deviceId);
    if (here !== undefined) { return { removed, closed: here, subscriptions }; }
    const lock = deps.lock.read();
    if (!lock || !remoteLockLive(lock) || lock.windowId === deps.ownWindowId) { return { removed, closed: 'noMaster', subscriptions }; }
    return { removed, closed: deps.send(lock.windowId, { type: 'remoteRevoke', deviceId }) ? 'sent' : 'noMaster', subscriptions };
}

let activeStore: RemoteDeviceStore | undefined;
let activeBroker: RemotePairingBroker | undefined;

/** The pairings waiting in this window (the master's), for the Status Page card. */
export function listPendingPairings(): RemotePairingRequest[] {
    return activeBroker?.pendingRequests() ?? [];
}

/** Answer a pairing from the Status Page card (Allow / Deny), as the notification's buttons do. */
export function answerRemotePairing(id: string, answer: 'allow' | 'deny'): boolean {
    return activeBroker?.answer(id, answer) ?? false;
}

/** Rename a device in the store (any window: the store is one file of the machine). */
export function renameRemoteDeviceHere(deviceId: string, name: string): boolean {
    return (activeStore ?? new RemoteDeviceStore()).rename(deviceId, name);
}
let ownWindow = '';

/** Revoke a device from this window (the Status Page card, the Devices page). */
export function revokeRemoteDeviceHere(deviceId: string): { removed: boolean; closed: number | 'sent' | 'noMaster'; subscriptions: number } {
    return revokeRemoteDevice(deviceId, {
        store: activeStore ?? new RemoteDeviceStore(),
        push: new RemotePushStore(),
        closeHere: closeRemoteDeviceHere,
        lock: new RemoteMasterLock(),
        send: (windowId, request) => sendWindowRequest(windowId, request),
        ownWindowId: ownWindow,
    });
}

/** The activation: the pairing hook on the server, the notification with Allow / Deny as the broker's question. */
export function registerRemotePairing(context: vscode.ExtensionContext, opts: { windowId: string; log?: (line: string) => void; onChange?: () => void }): { broker: RemotePairingBroker; store: RemoteDeviceStore } {
    ownWindow = opts.windowId;
    const log = opts.log ?? (() => { /* quiet */ });
    const store = new RemoteDeviceStore(undefined, (m) => { log(m); void vscode.window.showWarningMessage(`Remote control: ${m}`); });
    activeStore = store;
    const broker = new RemotePairingBroker({
        store,
        log,
        ...(opts.onChange ? { onChange: opts.onChange } : {}),
        ask: async (request) => {
            const answer = await vscode.window.showInformationMessage(pairingNotificationText(request), 'Allow', 'Deny');
            return answer === 'Allow' ? 'allow' : answer === 'Deny' ? 'deny' : undefined;
        },
    });
    setRemoteServerHooks({ pairing: createRemotePairingHook({ extensionRoot: context.extensionPath, store, broker, log }) });
    activeBroker = broker;
    context.subscriptions.push({ dispose: () => { broker.dispose(); setRemoteServerHooks({ pairing: null }); activeStore = undefined; activeBroker = undefined; } });
    return { broker, store };
}
