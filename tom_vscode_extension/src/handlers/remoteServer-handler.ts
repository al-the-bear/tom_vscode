/**
 * The Remote Server (the idea remote_control, part-server): the one network entry point of the remote control, run in
 * the master quest's window. Built the way the MCP server is (mcpServer-handler.ts): the listeners, a controller and the
 * window's session take their collaborators injected and are unit-tested; `registerRemoteServer` at the end wires them
 * into VS Code.
 *
 * - {@link startRemoteServer}: one listener per address — plain HTTP on localhost, HTTPS on each LAN and VPN address
 *   (the server certificate signed by the shipped authority), and on each of those the plain port + 1 that serves
 *   only `/ca.crt` and `/ca.mobileconfig`. A busy port leaves that listener off and is reported per address ("port
 *   19400 on 192.168.68.52 is in use"); the others start. No upward probing (Decisions BP-9), never `0.0.0.0`
 *   (Decisions IDEA-1). Every request is checked against where it arrived (403 on an address no longer served, 403
 *   on a Host header that names none of the server's addresses), routed (utils/remoteRoutes.ts), guarded by the
 *   pairing hook (401 until the device store and pairing exist), and answered with the security headers.
 * - The live channel: `GET /live` upgraded with the bundled `ws` library (Decisions TD-1; `noServer` on the server's
 *   own listeners, per-message deflate on) after the Origin and device checks; a ping every 25 s, closed on a missed
 *   pong; at most 20 channels per device and 10 new ones a minute (else 429); each text frame handed to the bridge
 *   hook as `{deviceId, pageId, message}`. On stop every channel closes with 4001 "remote control stopped".
 * - {@link RemoteServerController}: start, stop, restart, dispose, status, refresh (addresses and certificate checked
 *   again: every 60 s and on resume) — idempotent like the MCP controller.
 * - {@link registerRemoteServer}: the master lock (services/remoteMasterLock.ts), the start at window start or reload
 *   only when `enabled` and `startOnStartup` are on and the window's quest is the master quest, the reconcile on a
 *   change of the user-global settings file, the `remote` block of the window state file, and the commands
 *   `tomAi.remoteServer.start` / `.stop` / `.restart` (Start and Stop write `enabled`, Decisions DP-part-settings-1).
 *
 * The hooks ({@link setRemoteServerHooks}) are where the later parts plug in: the pairing hook (authenticate a request,
 * answer an unpaired one and the pairing routes) and the bridge hook (serve the start and window pages, take the
 * live channels). Until they exist, unpaired requests get 401 and the pages 503.
 */

/* eslint-disable @typescript-eslint/naming-convention -- HTTP header names and file names are keys here */
import * as fs from 'fs';
import * as http from 'http';
import * as https from 'https';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { WebSocketServer, type WebSocket } from 'ws';

import {
    REMOTE_ADDRESS_CHECK_MS, isServedAddress, remoteHostAllowed, remoteListenAddresses, remoteNetworkAddresses, remoteOriginAllowed,
    resumedFromSleep, sameAddresses, urlHost, type RemoteInterfaces, type RemoteListenAddresses,
} from '../utils/remoteAddresses';
import {
    createPanelAllowList, isAuthorityRoute, isPairingFile, isPairingRoute, isRemoteRoute, matchRemoteRoute, remoteContentType, remoteSecurityHeaders,
    remoteStaticFile, type PanelAllowList, type RemoteRoute,
} from '../utils/remoteRoutes';
import type { ResolvedRemoteControlSettings } from '../utils/sendToChatConfig';
import {
    ensureRemoteServerCertificate, findOpenssl, readRemoteAuthority, remoteAuthorityFolder, remoteMobileconfig,
    type OpensslInfo, type OpensslMissing, type RemoteAuthority,
} from '../services/remoteCertificates';
import { RemoteMasterLock, REMOTE_LOCK_HEARTBEAT_MS, remoteFolder, type RemoteLockOwner } from '../services/remoteMasterLock';
import { getLocalFolder, loadAllWindowStates, writeWindowRemote } from '../services/windowState';
import { REMOTE_CONTROL_SECTION, resolveRemoteControlSettings, userGlobalRemoteControl } from '../utils/remoteControlSettings';
import { TomAiConfiguration } from '../utils/tomAiConfiguration';

// ============================================================================
// Hooks: pairing and the bridge
// ============================================================================

/** The live-channel close codes. */
export const REMOTE_CLOSE_STOPPED = 4001;
export const REMOTE_CLOSE_REVOKED = 4003;
/** Ping interval of the live channels (ms). */
export const REMOTE_PING_MS = 25_000;
/** Per device: at most this many open channels, and this many new ones a minute. */
export const REMOTE_MAX_CHANNELS_PER_DEVICE = 20;
export const REMOTE_MAX_NEW_CHANNELS_PER_MINUTE = 10;

/** One frame from a page, as the bridge gets it. */
export interface RemoteLiveMessage {
    deviceId: string;
    pageId?: string;
    message: string;
}

/** An open live channel, as the bridge sees it. */
export interface RemoteLiveChannel {
    readonly id: string;
    readonly deviceId: string;
    readonly pageId?: string;
    send(frame: string): void;
    close(code: number, reason: string): void;
    onMessage(listener: (message: RemoteLiveMessage) => void): void;
    onClose(listener: (code: number) => void): void;
}

/** What a request hook gets beside the request and the response. */
export interface RemoteRequestContext {
    route: RemoteRoute;
    /** The address the request arrived on and its listener's port. */
    address: string;
    port: number;
    secure: boolean;
    /** Whether an `Origin` header names this server (a form or fetch from one of its own pages). */
    originAllowed: (origin: string | undefined) => boolean;
}

/** Pairing (the device store and pairing todo fills it). */
export interface RemotePairingHook {
    /**
     * The paired device a request comes from (its cookie's token), or undefined. `res` is given for an HTTP request
     * (not for a WebSocket upgrade): the hook may set a header on it (the renewed cookie).
     */
    authenticate(req: http.IncomingMessage, res?: http.ServerResponse): { deviceId: string } | undefined;
    /** Answer a page request of an unpaired device (the pairing page); files and the live channel get 401 anyway. */
    answerUnpaired(req: http.IncomingMessage, res: http.ServerResponse, ctx: RemoteRequestContext): void;
    /** Answer `GET /pair`, `POST /pair`, `GET /pair/wait`. */
    answerPairing(req: http.IncomingMessage, res: http.ServerResponse, ctx: RemoteRequestContext): void;
}

/** The bridge (the Remote Bridge todo fills it). */
export interface RemoteBridgeHook {
    /** Answer `GET /` and `GET /w/<windowId>/<panelId>` for a paired device. */
    servePage(req: http.IncomingMessage, res: http.ServerResponse, ctx: RemoteRequestContext & { deviceId: string }): void;
    /** Take a new live channel. */
    attach(channel: RemoteLiveChannel): void;
}

/** Web Push (the push todo fills it): the push routes of a paired device. */
export interface RemotePushHook {
    /** Answer `GET /remote/push/key`, `POST /remote/push/subscribe`, `POST /remote/push/unsubscribe`. */
    answer(req: http.IncomingMessage, res: http.ServerResponse, ctx: RemoteRequestContext & { deviceId: string }): void;
}

/** The hooks a running server consults on every request (read at request time, so a later part can set them). */
export interface RemoteServerHooks {
    pairing: RemotePairingHook;
    bridge: RemoteBridgeHook;
    /** The push routes (unset: {@link NO_PUSH}). */
    push?: RemotePushHook;
    /** The panels whose `media/<panelId>/` files are served; the bridge registers its pages. */
    panels: PanelAllowList;
}

function answerText(res: http.ServerResponse, status: number, text: string, headers: Record<string, string> = {}): void {
    if (res.headersSent) { res.end(); return; }
    res.writeHead(status, { ...remoteSecurityHeaders(), 'Content-Type': 'text/plain; charset=utf-8', ...headers });
    res.end(text.endsWith('\n') ? text : `${text}\n`);
}

/** Until pairing exists: nobody is paired, every guarded request is 401. */
export const NO_PAIRING: RemotePairingHook = {
    authenticate: () => undefined,
    answerUnpaired: (_req, res) => answerText(res, 401, 'This device is not paired with the remote control.'),
    answerPairing: (_req, res) => answerText(res, 401, 'Pairing is not available yet.'),
};

/** Until the bridge exists: no pages; a live channel is closed at once. */
export const NO_BRIDGE: RemoteBridgeHook = {
    servePage: (_req, res) => answerText(res, 503, 'The remote pages are not available yet.'),
    attach: (channel) => channel.close(1013, 'the remote bridge is not available yet'),
};

/** Until push runs in the master: the push routes answer 503. */
export const NO_PUSH: RemotePushHook = {
    answer: (_req, res) => answerText(res, 503, 'Push notifications are not available on this machine now.'),
};

const hooks: RemoteServerHooks = { pairing: NO_PAIRING, bridge: NO_BRIDGE, push: NO_PUSH, panels: createPanelAllowList() };

/** The hooks the server uses (the pairing and bridge parts set theirs). */
export function getRemoteServerHooks(): RemoteServerHooks {
    return hooks;
}

/** Set some of the hooks; `undefined` puts back the stub. */
export function setRemoteServerHooks(next: { pairing?: RemotePairingHook | null; bridge?: RemoteBridgeHook | null; push?: RemotePushHook | null }): void {
    if (next.pairing !== undefined) { hooks.pairing = next.pairing ?? NO_PAIRING; }
    if (next.bridge !== undefined) { hooks.bridge = next.bridge ?? NO_BRIDGE; }
    if (next.push !== undefined) { hooks.push = next.push ?? NO_PUSH; }
}

// ============================================================================
// The plan and the listeners
// ============================================================================

/** What the server is started with: the port, the addresses, the TLS material (absent: HTTPS off) and the authority. */
export interface RemoteServerPlan {
    port: number;
    addresses: RemoteListenAddresses;
    tls?: { cert: string; key: string };
    /** The authority, served on `/ca.crt` and `/ca.mobileconfig`. */
    authority?: { certPem: string; mobileconfig: string; fingerprint256: string };
    /** What keeps it from running fully, known before binding (addresses not found, HTTPS off and why). */
    problems: string[];
}

/** One bound listener. */
export interface RemoteListenerInfo {
    address: string;
    port: number;
    kind: 'http' | 'https' | 'authority';
    url: string;
}

/** A running Remote Server. */
export interface RunningRemoteServer {
    readonly port: number;
    readonly listeners: readonly RemoteListenerInfo[];
    /** The plan's problems and the bind problems (a port in use per address). */
    readonly problems: readonly string[];
    /** The open live channels. */
    readonly channelCount: number;
    /** Take a new plan: listeners for new addresses, none for vanished ones, a new certificate on the HTTPS ones. */
    update(plan: RemoteServerPlan): Promise<void>;
    /** Close a device's live channels (revoke). */
    closeDeviceChannels(deviceId: string, code?: number, reason?: string): number;
    /** Close every channel (4001) and every listener. */
    close(): Promise<void>;
}

/** The dependencies of a server's request handling. */
export interface RemoteServerDeps {
    extensionRoot: string;
    hooks?: RemoteServerHooks;
    log?: (line: string) => void;
}

/** A URL's address part for a listener. */
function listenerUrl(kind: RemoteListenerInfo['kind'], address: string, port: number): string {
    if (kind === 'http') { return `http://${address === '127.0.0.1' || address === '::1' ? 'localhost' : urlHost(address)}:${port}/`; }
    if (kind === 'https') { return `https://${urlHost(address)}:${port}/`; }
    return `http://${urlHost(address)}:${port}/ca.crt`;
}

/** The text a failed bind is reported with. */
export function bindProblem(address: string, port: number, error: unknown): string {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'EADDRINUSE') { return `port ${port} on ${address} is in use`; }
    if (code === 'EADDRNOTAVAIL') { return `${address} is not available on this machine`; }
    if (code === 'EACCES') { return `port ${port} on ${address} may not be used (permission denied)`; }
    return `cannot listen on ${address} port ${port}: ${(error as Error | undefined)?.message ?? String(error)}`;
}

function listen(server: net.Server, address: string, port: number): Promise<void> {
    return new Promise((resolve, reject) => {
        const onError = (e: Error): void => { server.off('listening', onListening); reject(e); };
        const onListening = (): void => { server.off('error', onError); resolve(); };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen({ port, host: address, exclusive: true });
    });
}

function closeServer(server: http.Server): Promise<void> {
    return new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
    });
}

/** The address a request's socket arrived on (an IPv4-mapped IPv6 address as its IPv4). */
function localAddressOf(req: http.IncomingMessage): string | undefined {
    const a = req.socket.localAddress;
    return a?.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, '');
}

/** The state a request handler reads (the live addresses and authority; changed by `update`). */
export interface RemoteHandlerState {
    plan: RemoteServerPlan;
    deps: RemoteServerDeps;
}

/** Serve a file with the security headers, or 404. */
function serveFile(req: http.IncomingMessage, res: http.ServerResponse, file: string | undefined): void {
    if (!file) { answerText(res, 404, 'Not found.'); return; }
    // The home-screen app's manifest names this machine ("Tom AI Remote — <host>").
    if (path.basename(file) === 'manifest.webmanifest') {
        fs.readFile(file, 'utf8', (err, text) => {
            if (err) { answerText(res, 404, 'Not found.'); return; }
            const body = text.replace(/\{\{host\}\}/g, os.hostname().replace(/\.local$/, '').replace(/["\\]/g, ''));
            res.writeHead(200, { ...remoteSecurityHeaders(), 'Content-Type': remoteContentType(file), 'Content-Length': String(Buffer.byteLength(body)) });
            res.end(req.method === 'HEAD' ? undefined : body);
        });
        return;
    }
    fs.stat(file, (err, stat) => {
        if (err || !stat.isFile()) { answerText(res, 404, 'Not found.'); return; }
        // The service worker covers every page (`/`), not only `/remote/`; it is never cached (a new one takes over).
        const worker = path.basename(file) === 'sw.js' ? { 'Service-Worker-Allowed': '/', 'Cache-Control': 'no-cache' } : {};
        res.writeHead(200, { ...remoteSecurityHeaders(), 'Content-Type': remoteContentType(file), 'Content-Length': String(stat.size), ...worker });
        if (req.method === 'HEAD') { res.end(); return; }
        fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
    });
}

/** Answer the authority's routes from the plan. */
function serveAuthority(req: http.IncomingMessage, res: http.ServerResponse, route: RemoteRoute, plan: RemoteServerPlan): void {
    if (!plan.authority) { answerText(res, 404, 'The certificate authority is not available.'); return; }
    const body = route.kind === 'caCert' ? plan.authority.certPem : plan.authority.mobileconfig;
    const file = route.kind === 'caCert' ? 'tom-ai-remote-ca.crt' : 'tom-ai-remote.mobileconfig';
    res.writeHead(200, {
        ...remoteSecurityHeaders(),
        'Content-Type': remoteContentType(file),
        // Inline: Safari on an iPhone hands an inline profile or certificate to Settings (Profile Downloaded); as an
        // attachment it only lands in Files.
        'Content-Disposition': `inline; filename="${file}"`,
        'Content-Length': String(Buffer.byteLength(body)),
    });
    res.end(req.method === 'HEAD' ? undefined : body);
}

/**
 * The request handler of a main listener (`secure`: HTTPS). Exported for the tests: the order of the checks is the
 * contract — served address, Host header, route, open routes, pairing, then the route itself.
 */
export function createRemoteRequestHandler(state: RemoteHandlerState, port: number, secure: boolean): (req: http.IncomingMessage, res: http.ServerResponse) => void {
    return (req, res) => {
        const h = state.deps.hooks ?? hooks;
        const address = localAddressOf(req) ?? '';
        if (!isServedAddress(address, state.plan.addresses)) { answerText(res, 403, 'This address is not served by the remote control.'); return; }
        if (!remoteHostAllowed(req.headers.host, port, state.plan.addresses)) { answerText(res, 403, 'Wrong Host header.'); return; }
        const match = matchRemoteRoute(req.method, req.url);
        if (!isRemoteRoute(match)) {
            answerText(res, match.status, match.kind === 'badPath' ? `Refused path: ${match.reason}.` : match.kind === 'methodNotAllowed' ? 'Method not allowed.' : 'Not found.',
                match.kind === 'methodNotAllowed' ? { Allow: match.allow } : {});
            return;
        }
        const route = match;
        const ctx: RemoteRequestContext = { route, address, port, secure, originAllowed: (origin) => remoteOriginAllowed(origin, port, state.plan.addresses) };
        if (isAuthorityRoute(route)) { serveAuthority(req, res, route, state.plan); return; }
        if (isPairingFile(route)) { serveFile(req, res, remoteStaticFile(state.deps.extensionRoot, route, h.panels)); return; }
        if (isPairingRoute(route)) { h.pairing.answerPairing(req, res, ctx); return; }
        const device = h.pairing.authenticate(req, res);
        if (!device) {
            if (route.kind === 'start' || route.kind === 'windowPage') { h.pairing.answerUnpaired(req, res, ctx); return; }
            answerText(res, 401, 'This device is not paired with the remote control.');
            return;
        }
        switch (route.kind) {
            case 'start':
            case 'windowPage':
                h.bridge.servePage(req, res, { ...ctx, deviceId: device.deviceId });
                return;
            case 'live':
                answerText(res, 426, 'The live channel needs a WebSocket upgrade.', { Upgrade: 'websocket' });
                return;
            case 'pushKey':
            case 'pushSubscribe':
            case 'pushUnsubscribe':
                // A subscription is changed only from one of this server's own pages (or its service worker).
                if (route.kind !== 'pushKey' && !ctx.originAllowed(req.headers.origin)) { answerText(res, 403, 'Wrong Origin header.'); return; }
                (h.push ?? NO_PUSH).answer(req, res, { ...ctx, deviceId: device.deviceId });
                return;
            default:
                serveFile(req, res, remoteStaticFile(state.deps.extensionRoot, route, h.panels));
        }
    };
}

/** The handler of the plain port + 1: `/ca.crt` and `/ca.mobileconfig` only. */
function createAuthorityHandler(state: RemoteHandlerState, port: number): (req: http.IncomingMessage, res: http.ServerResponse) => void {
    return (req, res) => {
        const address = localAddressOf(req) ?? '';
        if (!isServedAddress(address, state.plan.addresses)) { answerText(res, 403, 'This address is not served by the remote control.'); return; }
        if (!remoteHostAllowed(req.headers.host, port, state.plan.addresses)) { answerText(res, 403, 'Wrong Host header.'); return; }
        const match = matchRemoteRoute(req.method, req.url);
        if (isRemoteRoute(match) && isAuthorityRoute(match)) { serveAuthority(req, res, match, state.plan); return; }
        answerText(res, 404, 'This port serves only /ca.crt and /ca.mobileconfig.');
    };
}

/** Refuse an upgrade with a status line. */
function refuseUpgrade(socket: import('stream').Duplex, status: number, text: string): void {
    const reason = http.STATUS_CODES[status] ?? 'Refused';
    socket.end(`HTTP/1.1 ${status} ${reason}\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\nContent-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`);
}

interface ChannelEntry {
    channel: RemoteLiveChannel;
    ws: WebSocket;
    alive: boolean;
}

/**
 * Start the Remote Server for `plan` (see the module comment). Resolves once every listener is bound or has failed;
 * the failures are in `problems`. Rejects only when not a single listener could start.
 */
export async function startRemoteServer(plan: RemoteServerPlan, deps: RemoteServerDeps): Promise<RunningRemoteServer> {
    const state: RemoteHandlerState = { plan, deps };
    const log = deps.log ?? (() => { /* quiet */ });
    const bound = new Map<string, { server: http.Server; info: RemoteListenerInfo }>();
    let bindProblems: string[] = [];
    const channels = new Map<string, ChannelEntry>();
    const opened = new Map<string, number[]>();
    const wss = new WebSocketServer({ noServer: true, perMessageDeflate: true, maxPayload: 4 * 1024 * 1024 });

    const onUpgrade = (port: number, secure: boolean) => (req: http.IncomingMessage, socket: import('stream').Duplex, head: Buffer): void => {
        const h = deps.hooks ?? hooks;
        const address = localAddressOf(req) ?? '';
        if (!isServedAddress(address, state.plan.addresses)) { refuseUpgrade(socket, 403, 'This address is not served by the remote control.'); return; }
        if (!remoteHostAllowed(req.headers.host, port, state.plan.addresses)) { refuseUpgrade(socket, 403, 'Wrong Host header.'); return; }
        const match = matchRemoteRoute(req.method, req.url);
        if (!isRemoteRoute(match) || match.kind !== 'live') { refuseUpgrade(socket, 404, 'Not found.'); return; }
        if (!remoteOriginAllowed(req.headers.origin, port, state.plan.addresses)) { refuseUpgrade(socket, 403, 'Wrong Origin.'); return; }
        const device = h.pairing.authenticate(req);
        if (!device) { refuseUpgrade(socket, 401, 'This device is not paired with the remote control.'); return; }
        const now = Date.now();
        const recent = (opened.get(device.deviceId) ?? []).filter((t) => now - t < 60_000);
        const open = [...channels.values()].filter((c) => c.channel.deviceId === device.deviceId).length;
        if (open >= REMOTE_MAX_CHANNELS_PER_DEVICE || recent.length >= REMOTE_MAX_NEW_CHANNELS_PER_MINUTE) {
            refuseUpgrade(socket, 429, 'Too many live channels from this device.');
            return;
        }
        recent.push(now);
        opened.set(device.deviceId, recent);
        wss.handleUpgrade(req, socket, head, (ws) => {
            const id = crypto.randomUUID();
            const messageListeners: Array<(m: RemoteLiveMessage) => void> = [];
            const closeListeners: Array<(code: number) => void> = [];
            const pageId = match.pageId;
            const channel: RemoteLiveChannel = {
                id,
                deviceId: device.deviceId,
                ...(pageId ? { pageId } : {}),
                send: (frame) => { if (ws.readyState === ws.OPEN) { ws.send(frame); } },
                close: (code, reason) => { ws.close(code, reason); },
                onMessage: (l) => { messageListeners.push(l); },
                onClose: (l) => { closeListeners.push(l); },
            };
            const entry: ChannelEntry = { channel, ws, alive: true };
            channels.set(id, entry);
            ws.on('pong', () => { entry.alive = true; });
            ws.on('message', (data, isBinary) => {
                if (isBinary) { return; }
                const message = data.toString();
                for (const l of messageListeners) { l({ deviceId: device.deviceId, ...(pageId ? { pageId } : {}), message }); }
            });
            ws.on('close', (code) => {
                channels.delete(id);
                for (const l of closeListeners) { l(code); }
            });
            ws.on('error', (e) => log(`live channel ${id}: ${e.message}`));
            log(`live channel ${id} opened (device ${device.deviceId}${pageId ? `, page ${pageId}` : ''}, ${secure ? 'https' : 'http'} ${address})`);
            (deps.hooks ?? hooks).bridge.attach(channel);
        });
    };

    const ping = setInterval(() => {
        for (const entry of channels.values()) {
            if (!entry.alive) { entry.ws.terminate(); continue; }
            entry.alive = false;
            try { entry.ws.ping(); } catch { /* closing */ }
        }
    }, REMOTE_PING_MS);
    ping.unref?.();

    const wanted = (p: RemoteServerPlan): Array<{ key: string; kind: RemoteListenerInfo['kind']; address: string; port: number }> => {
        const out: Array<{ key: string; kind: RemoteListenerInfo['kind']; address: string; port: number }> = [];
        for (const a of p.addresses.localhost) { out.push({ key: `http ${a}`, kind: 'http', address: a, port: p.port }); }
        if (p.tls) {
            for (const a of remoteNetworkAddresses(p.addresses)) {
                out.push({ key: `https ${a}`, kind: 'https', address: a, port: p.port });
                out.push({ key: `authority ${a}`, kind: 'authority', address: a, port: p.port + 1 });
            }
        }
        return out;
    };

    const bindAll = async (p: RemoteServerPlan): Promise<void> => {
        bindProblems = [];
        for (const w of wanted(p)) {
            if (bound.has(w.key)) { continue; }
            const server: http.Server = w.kind === 'https'
                ? https.createServer({ cert: p.tls!.cert, key: p.tls!.key }, createRemoteRequestHandler(state, w.port, true))
                : http.createServer(w.kind === 'http' ? createRemoteRequestHandler(state, w.port, false) : createAuthorityHandler(state, w.port));
            if (w.kind !== 'authority') { server.on('upgrade', onUpgrade(w.port, w.kind === 'https')); }
            server.on('clientError', (_e, socket) => { socket.destroy(); });
            try {
                await listen(server, w.address, w.port);
                const info: RemoteListenerInfo = { address: w.address, port: w.port, kind: w.kind, url: listenerUrl(w.kind, w.address, w.port) };
                bound.set(w.key, { server, info });
                log(`listening: ${info.url} (${w.kind} on ${w.address})`);
            } catch (e) {
                const code = (e as NodeJS.ErrnoException).code;
                // ::1 missing on a machine without IPv6 loopback is no problem worth showing; it is logged.
                if (!(code === 'EADDRNOTAVAIL' && w.address === '::1')) { bindProblems.push(bindProblem(w.address, w.port, e)); }
                log(`not listening on ${w.address} port ${w.port}: ${bindProblem(w.address, w.port, e)}`);
            }
        }
    };

    await bindAll(plan);
    if (!bound.size) {
        clearInterval(ping);
        wss.close();
        throw new Error(`the remote control could not listen anywhere: ${[...plan.problems, ...bindProblems].join('; ') || 'no address to listen on'}`);
    }

    const running: RunningRemoteServer = {
        port: plan.port,
        get listeners() { return [...bound.values()].map((b) => b.info); },
        get problems() { return [...state.plan.problems, ...bindProblems]; },
        get channelCount() { return channels.size; },
        async update(next: RemoteServerPlan): Promise<void> {
            const keep = new Set(wanted(next).map((w) => w.key));
            for (const [key, b] of [...bound]) {
                if (!keep.has(key)) {
                    bound.delete(key);
                    await closeServer(b.server);
                    log(`stopped listening: ${b.info.url} (address gone)`);
                }
            }
            const tlsChanged = !!next.tls && (next.tls.cert !== state.plan.tls?.cert || next.tls.key !== state.plan.tls?.key);
            state.plan = next;
            if (tlsChanged) {
                for (const b of bound.values()) {
                    if (b.info.kind === 'https') { (b.server as https.Server).setSecureContext({ cert: next.tls!.cert, key: next.tls!.key }); }
                }
            }
            await bindAll(next);
        },
        closeDeviceChannels(deviceId, code = REMOTE_CLOSE_REVOKED, reason = 'device revoked'): number {
            let n = 0;
            for (const entry of channels.values()) {
                if (entry.channel.deviceId === deviceId) { entry.ws.close(code, reason); n++; }
            }
            return n;
        },
        async close(): Promise<void> {
            clearInterval(ping);
            const closing = [...channels.values()].map((entry) => new Promise<void>((resolve) => {
                const timer = setTimeout(() => { entry.ws.terminate(); resolve(); }, 1000);
                entry.ws.once('close', () => { clearTimeout(timer); resolve(); });
                entry.ws.close(REMOTE_CLOSE_STOPPED, 'remote control stopped');
            }));
            await Promise.all(closing);
            channels.clear();
            wss.close();
            const servers = [...bound.values()];
            bound.clear();
            await Promise.all(servers.map((b) => closeServer(b.server)));
            log('stopped');
        },
    };
    return running;
}

// ============================================================================
// The plan from the machine: addresses, authority, server certificate
// ============================================================================

/** The machine's inputs of a plan (injectable for the tests). */
export interface RemotePlannerDeps {
    extensionRoot: string;
    /** `~/.tom/remote/`. */
    folder?: string;
    interfaces?: () => RemoteInterfaces;
    findOpenssl?: () => Promise<OpensslInfo | OpensslMissing>;
    now?: () => Date;
    log?: (line: string) => void;
}

/** Makes a plan for the settings; `force` makes the server certificate again. */
export type RemotePlanner = (settings: ResolvedRemoteControlSettings, opts?: { force?: boolean }) => Promise<RemoteServerPlan>;

/**
 * The production planner: the interfaces against the ranges, the shipped authority, and the server certificate made
 * or kept for the network addresses. A missing `openssl`, an unreadable authority or a failed certificate turn HTTPS
 * off with the reason; localhost still serves. `openssl` is looked up again only while it was missing.
 */
export function createRemotePlanner(deps: RemotePlannerDeps): RemotePlanner {
    let openssl: OpensslInfo | OpensslMissing | undefined;
    const log = deps.log ?? (() => { /* quiet */ });
    return async (settings, opts = {}) => {
        const addresses = remoteListenAddresses((deps.interfaces ?? os.networkInterfaces)() as RemoteInterfaces, settings);
        const problems = [...addresses.missing];
        let authority: RemoteAuthority | undefined;
        try {
            authority = readRemoteAuthority(remoteAuthorityFolder(deps.extensionRoot));
        } catch (e) {
            problems.push(`HTTPS off: ${(e as Error).message}`);
        }
        const plan: RemoteServerPlan = {
            port: settings.port,
            addresses,
            problems,
            ...(authority ? { authority: { certPem: authority.certPem, mobileconfig: remoteMobileconfig(authority), fingerprint256: authority.fingerprint256 } } : {}),
        };
        const network = remoteNetworkAddresses(addresses);
        if (!authority || !network.length) { return plan; }
        if (!openssl?.found) { openssl = await (deps.findOpenssl ?? (() => findOpenssl()))(); }
        if (!openssl.found) {
            problems.push(`HTTPS off: ${openssl.reason}`);
            return plan;
        }
        try {
            const cert = await ensureRemoteServerCertificate({
                folder: deps.folder ?? remoteFolder(), authority, addresses: network, openssl, ...(deps.now ? { now: deps.now() } : {}), ...(opts.force ? { force: true } : {}),
            });
            if (cert.status === 'made') { log(`server certificate made (${cert.reason}) for ${cert.meta.addresses.join(', ')}, valid until ${cert.meta.notAfter}`); }
            if (cert.skipped.length) { problems.push(`not in the certificate (outside the authority's private ranges): ${cert.skipped.join(', ')}`); }
            plan.tls = { cert: fs.readFileSync(cert.certFile, 'utf8'), key: fs.readFileSync(cert.keyFile, 'utf8') };
        } catch (e) {
            problems.push(`HTTPS off: the server certificate could not be made: ${(e as Error).message}`);
        }
        return plan;
    };
}

// ============================================================================
// The controller
// ============================================================================

/** The status the Status Page and the window state file show. */
export interface RemoteServerRuntimeStatus {
    running: boolean;
    port?: number;
    urls: string[];
    problems: string[];
    channels?: number;
}

/** Collaborators of {@link RemoteServerController}. */
export interface RemoteServerControllerDeps {
    plan: RemotePlanner;
    bind: (plan: RemoteServerPlan) => Promise<RunningRemoteServer>;
    onChange?: (status: RemoteServerRuntimeStatus) => void;
    log?: (line: string) => void;
}

/** Which settings change the listeners: a change of any of them restarts a running server. */
export function remoteListenSettingsChanged(a: ResolvedRemoteControlSettings, b: ResolvedRemoteControlSettings): boolean {
    return a.port !== b.port || a.localNetwork !== b.localNetwork || !sameAddresses(a.lanRanges, b.lanRanges) || !sameAddresses(a.vpnRanges, b.vpnRanges);
}

/**
 * Owns the one Remote Server of the window: at most one running at a time, every transition notifies `onChange`,
 * duplicate starts collapse onto the one in flight; `refresh` takes the current addresses and certificate.
 */
export class RemoteServerController {
    private running: RunningRemoteServer | undefined;
    private pending: Promise<RunningRemoteServer> | undefined;
    private lastProblem: string[] = [];

    constructor(private readonly deps: RemoteServerControllerDeps) {}

    get status(): RemoteServerRuntimeStatus {
        if (!this.running) { return { running: false, urls: [], problems: [...this.lastProblem] }; }
        return {
            running: true,
            port: this.running.port,
            urls: [...new Set(this.running.listeners.map((l) => l.url))],
            problems: [...this.running.problems],
            channels: this.running.channelCount,
        };
    }

    get isRunning(): boolean {
        return !!this.running;
    }

    /** The running server (for revoke and the bridge). */
    get server(): RunningRemoteServer | undefined {
        return this.running;
    }

    async start(settings: ResolvedRemoteControlSettings): Promise<RunningRemoteServer> {
        if (this.running) { return this.running; }
        if (this.pending) { return this.pending; }
        this.pending = (async () => {
            try {
                const plan = await this.deps.plan(settings);
                const server = await this.deps.bind(plan);
                this.running = server;
                this.lastProblem = [];
                this.deps.log?.(`started: ${[...new Set(server.listeners.map((l) => l.url))].join(', ')}${server.problems.length ? ` — ${server.problems.join('; ')}` : ''}`);
                return server;
            } catch (e) {
                this.lastProblem = [(e as Error).message];
                throw e;
            } finally {
                this.notify();
            }
        })();
        try { return await this.pending; } finally { this.pending = undefined; }
    }

    async stop(): Promise<void> {
        if (this.pending) { await this.pending.catch(() => undefined); }
        const server = this.running;
        if (!server) { return; }
        this.running = undefined;
        await server.close();
        this.deps.log?.('stopped');
        this.notify();
    }

    async restart(settings: ResolvedRemoteControlSettings): Promise<RunningRemoteServer> {
        await this.stop();
        return this.start(settings);
    }

    /** The addresses and the certificate checked again; the listeners follow. No-op when stopped. */
    async refresh(settings: ResolvedRemoteControlSettings, opts: { force?: boolean } = {}): Promise<void> {
        const server = this.running;
        if (!server) { return; }
        const before = JSON.stringify(this.status);
        await server.update(await this.deps.plan(settings, opts));
        if (JSON.stringify(this.status) !== before) { this.notify(); }
    }

    async dispose(): Promise<void> {
        await this.stop();
    }

    private notify(): void {
        this.deps.onChange?.(this.status);
    }
}

let activeController: RemoteServerController | undefined;
let masterNote: string | undefined;

/** Register (or clear) the controller whose status the Status Page reads. */
export function setActiveRemoteServerController(controller: RemoteServerController | undefined): void {
    activeController = controller;
}

/** The live status for the Status Page: the controller's, with why this window does not serve when it does not. */
export function getRemoteServerStatus(): RemoteServerRuntimeStatus & { note?: string } {
    const status = activeController?.status ?? { running: false, urls: [], problems: [] };
    return masterNote && !status.running ? { ...status, note: masterNote } : status;
}

/**
 * Close a device's live channels in this window (revoke; the window request `remoteRevoke`): how many were closed, or
 * undefined when this window runs no server.
 */
/** Whether this window runs the Remote Server now (it is the master: only it pushes). */
export function remoteServerRunsHere(): boolean {
    return !!activeController?.server;
}

/** The resolved remote control settings of the user-global file, now. */
export function readRemoteControlSettingsNow(): ResolvedRemoteControlSettings {
    return resolveRemoteControlSettings(userGlobalRemoteControl(TomAiConfiguration.instance.layers())).settings;
}

export function closeRemoteDeviceHere(deviceId: string): number | undefined {
    const server = activeController?.server;
    return server ? server.closeDeviceChannels(deviceId, REMOTE_CLOSE_REVOKED, 'device revoked') : undefined;
}

/** The running server's address check interval, exported for the wiring and the tests. */
export { REMOTE_ADDRESS_CHECK_MS };

// ============================================================================
// The VS Code wiring
// ============================================================================

/** What the wiring needs from the window (injected so the module stays testable). */
export interface RemoteServerWiring {
    windowId: string;
    quest: string | undefined;
    extensionRoot: string;
    /** The resolved user-global settings, read now. */
    readSettings: () => ResolvedRemoteControlSettings;
    /** Write `remoteControl.enabled` to the user-global file. */
    writeEnabled: (enabled: boolean) => void;
    /** The user-global file, watched for changes. */
    settingsFile: string;
    /** Write the window state file's `remote` block (undefined: remove it). */
    writeRemoteBlock: (remote: { running: boolean; urls: string[]; problem?: string } | undefined) => void;
    log: (line: string) => void;
    /** Tell the user (a command's result). */
    inform: (message: string, level?: 'info' | 'warning' | 'error') => void;
    /** The server's state changed (the Status Page card refreshes). */
    onStatusChange?: () => void;
    /** Overrides for the tests. */
    lock?: RemoteMasterLock;
    controller?: RemoteServerController;
    pid?: number;
}

/** The running wiring: its state transitions, for the commands and the tests. */
export interface RemoteServerSession {
    readonly controller: RemoteServerController;
    /** The server's log line writer (the output channel "Tom AI: Remote Server"). */
    readonly log: (line: string) => void;
    readonly windowId: string;
    readonly quest: string | undefined;
    /** Make the server certificate again (the card's Renew the server certificate); no-op when stopped. */
    renewCertificate(): Promise<void>;
    /** Bring the server in line with the settings (`startIfOff`: a stopped server is started when everything allows it). */
    reconcile(opts?: { startIfOff?: boolean }): Promise<void>;
    startCommand(): Promise<void>;
    stopCommand(by?: string): Promise<void>;
    restartCommand(): Promise<void>;
    dispose(): Promise<void>;
}

/** Whether this window serves: the master quest's window, the remote control on. */
function servesHere(settings: ResolvedRemoteControlSettings, quest: string | undefined): boolean {
    return !!settings.enabled && !!settings.masterQuest && !!quest && settings.masterQuest === quest;
}

/**
 * The wiring (see the module comment), with its collaborators injected: the commands and the activation in `registerRemoteServer` call
 * into it. At start it serves only when `enabled` and `startOnStartup` are on and the window's quest is the master
 * quest; on a settings change it stops when that no longer holds, restarts when the listen settings changed, and starts
 * when the remote control was turned on or this quest became the master.
 */
export function createRemoteServerSession(w: RemoteServerWiring): RemoteServerSession {
    const lock = w.lock ?? new RemoteMasterLock();
    const owner: RemoteLockOwner = { windowId: w.windowId, pid: w.pid ?? process.pid, quest: w.quest ?? '' };
    let settings = w.readSettings();
    let disposed = false;
    const publish = (status: RemoteServerRuntimeStatus): void => {
        // Why: the window state file is deleted when the window closes; a write after that would bring it back.
        if (disposed) { return; }
        const isMaster = !!settings.masterQuest && settings.masterQuest === w.quest;
        if (!isMaster) { w.writeRemoteBlock(undefined); w.onStatusChange?.(); return; }
        const problems = [...status.problems, ...(masterNote && !status.running ? [masterNote] : [])];
        w.writeRemoteBlock({ running: status.running, urls: status.urls, ...(problems.length ? { problem: problems.join('; ') } : {}) });
        w.onStatusChange?.();
    };
    const controller = w.controller ?? new RemoteServerController({
        plan: createRemotePlanner({ extensionRoot: w.extensionRoot, log: w.log }),
        bind: (plan) => startRemoteServer(plan, { extensionRoot: w.extensionRoot, log: w.log }),
        onChange: (status) => publish(status),
        log: w.log,
    });
    setActiveRemoteServerController(controller);

    let heartbeat: NodeJS.Timeout | undefined;
    let addressTimer: NodeJS.Timeout | undefined;
    let lastTick = Date.now();

    const stopTimers = (): void => {
        if (heartbeat) { clearInterval(heartbeat); heartbeat = undefined; }
        if (addressTimer) { clearInterval(addressTimer); addressTimer = undefined; }
    };
    const stopAndRelease = async (): Promise<void> => {
        stopTimers();
        await controller.stop();
        lock.release(owner);
    };
    const startHere = async (): Promise<boolean> => {
        const taken = lock.take(owner);
        if (!taken.taken) {
            masterNote = taken.message;
            w.log(`not started: ${taken.message}`);
            publish(controller.status);
            return false;
        }
        masterNote = undefined;
        if (taken.takenOver) { w.log(`took over the master lock of window ${taken.takenOver.windowId} (process ${taken.takenOver.pid} gone)`); }
        try {
            await controller.start(settings);
        } catch (e) {
            lock.release(owner);
            w.log(`start failed: ${(e as Error).message}`);
            publish(controller.status);
            return false;
        }
        heartbeat = setInterval(() => {
            if (!lock.beat(owner)) {
                w.log('the master lock is no longer this window\'s: stopping');
                masterNote = 'the master lock was taken by another window';
                void stopAndRelease().then(() => publish(controller.status));
            }
        }, REMOTE_LOCK_HEARTBEAT_MS);
        heartbeat.unref?.();
        lastTick = Date.now();
        addressTimer = setInterval(() => {
            const now = Date.now();
            if (resumedFromSleep(lastTick, now, REMOTE_ADDRESS_CHECK_MS)) { w.log('resumed from sleep: addresses and certificate checked again'); }
            lastTick = now;
            void controller.refresh(settings).catch((e) => w.log(`address check failed: ${(e as Error).message}`));
        }, REMOTE_ADDRESS_CHECK_MS);
        addressTimer.unref?.();
        return true;
    };

    const session: RemoteServerSession = {
        controller,
        log: w.log,
        windowId: w.windowId,
        quest: w.quest,
        async renewCertificate(): Promise<void> {
            await controller.refresh(w.readSettings(), { force: true });
        },
        async reconcile(opts = {}): Promise<void> {
            if (disposed) { return; }
            const previous = settings;
            settings = w.readSettings();
            if (!servesHere(settings, w.quest)) {
                masterNote = undefined;
                await stopAndRelease();
                publish(controller.status);
                return;
            }
            if (controller.isRunning) {
                if (remoteListenSettingsChanged(previous, settings)) {
                    w.log('listen settings changed: restarting');
                    await stopAndRelease();
                    await startHere();
                }
                return;
            }
            const turnedOn = !servesHere(previous, w.quest);
            if (opts.startIfOff || turnedOn) { await startHere(); }
        },
        async startCommand(): Promise<void> {
            settings = w.readSettings();
            if (!settings.enabled) {
                w.writeEnabled(true);
                settings = { ...settings, enabled: true };
            }
            if (!settings.masterQuest || settings.masterQuest !== w.quest) {
                w.inform(settings.masterQuest
                    ? `The remote control is on; it runs in the window of the master quest ${settings.masterQuest}, not here (${w.quest ?? 'no quest'}).`
                    : 'The remote control is on, but no master quest is set (remoteControl.masterQuest in the user-global file).', 'warning');
                return;
            }
            if (controller.isRunning) { w.inform(`The remote control runs: ${controller.status.urls.join(', ')}`); return; }
            const ok = await startHere();
            const status = controller.status;
            if (ok) {
                w.inform(`Remote control started: ${status.urls.join(', ')}${status.problems.length ? ` — ${status.problems.join('; ')}` : ''}`, status.problems.length ? 'warning' : 'info');
            } else {
                w.inform(`The remote control did not start: ${masterNote ?? status.problems.join('; ')}`, 'error');
            }
        },
        async stopCommand(by?: string): Promise<void> {
            // `enabled: false` in the user-global layer: every window's watcher sees it, the master stops, and it stays
            // off through reloads until Start. From the remote (`by` a device), the desk is told who stopped it.
            w.writeEnabled(false);
            settings = { ...w.readSettings(), enabled: false };
            masterNote = undefined;
            const was = controller.isRunning;
            await stopAndRelease();
            publish(controller.status);
            w.inform(by ? `The remote control was stopped from ${by}: Start it here to turn it on again.` : was ? 'Remote control stopped.' : 'The remote control is off.', by ? 'warning' : 'info');
        },
        async restartCommand(): Promise<void> {
            settings = w.readSettings();
            if (!servesHere(settings, w.quest)) { await session.startCommand(); return; }
            await stopAndRelease();
            const ok = await startHere();
            w.inform(ok ? `Remote control restarted: ${controller.status.urls.join(', ')}` : `The remote control did not start: ${masterNote ?? controller.status.problems.join('; ')}`, ok ? 'info' : 'error');
        },
        async dispose(): Promise<void> {
            if (disposed) { return; }
            disposed = true;
            await stopAndRelease();
            if (activeController === controller) { setActiveRemoteServerController(undefined); }
        },
    };
    return session;
}

let activeSession: RemoteServerSession | undefined;

/** This window's remote control session (the Status Page card's actions). */
export function getRemoteServerSession(): RemoteServerSession | undefined {
    return activeSession;
}

/**
 * `onChange` only when `signature()` differs from the one at its last call (or at the start): what the remote control
 * card shows, without the heartbeats that change every few seconds.
 */
export function remoteCardChangeFilter(signature: () => string, onChange: () => void): () => void {
    let last = signature();
    return () => {
        const now = signature();
        if (now === last) { return; }
        last = now;
        onChange();
    };
}

/** What the card shows of the stores and the master's window: the lock's owner, the master's `remote` block, the devices, the subscriptions. */
export function liveRemoteCardSignature(folder: string = remoteFolder()): string {
    const read = (file: string): string => { try { return fs.readFileSync(path.join(folder, file), 'utf8'); } catch { return ''; } };
    const lock = new RemoteMasterLock(folder).read();
    const master = lock ? loadAllWindowStates().find((w) => w.windowId === lock.windowId) : undefined;
    return JSON.stringify([lock ? [lock.windowId, lock.pid, lock.quest] : null, master ? (master as { remote?: unknown }).remote ?? null : null, read('devices.json'), read(path.join('push', 'subscriptions.json'))]);
}

/** Watch a folder's files (`filter` by name); `onChange` debounced. Nothing when the folder cannot be watched. */
export function watchFolder(folder: string, onChange: () => void, filter: (name: string) => boolean = () => true, debounceMs = 300): { dispose(): void } {
    let timer: NodeJS.Timeout | undefined;
    let watcher: fs.FSWatcher | undefined;
    if (folder) {
        try {
            fs.mkdirSync(folder, { recursive: true });
            watcher = fs.watch(folder, (_event, name) => {
                if (name && !filter(name.toString())) { return; }
                if (timer) { clearTimeout(timer); }
                timer = setTimeout(onChange, debounceMs);
            });
            watcher.on('error', () => { /* folder gone */ });
        } catch { /* not watchable */ }
    }
    return { dispose: () => { if (timer) { clearTimeout(timer); } watcher?.close(); } };
}

/** Watch a file through its folder (it may not exist yet, and editors replace it); `onChange` debounced. */
export function watchSettingsFile(file: string, onChange: () => void, debounceMs = 300): { dispose(): void } {
    let timer: NodeJS.Timeout | undefined;
    let watcher: fs.FSWatcher | undefined;
    const fire = (): void => {
        if (timer) { clearTimeout(timer); }
        timer = setTimeout(onChange, debounceMs);
    };
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        watcher = fs.watch(path.dirname(file), (_event, name) => {
            if (!name || name.toString() === path.basename(file)) { fire(); }
        });
        watcher.on('error', () => { /* folder gone: no more events */ });
    } catch { /* not watchable: settings changes apply on the commands and the next reload */ }
    return { dispose: () => { if (timer) { clearTimeout(timer); } watcher?.close(); } };
}

/**
 * Activation: the session for this window, its commands, the settings watcher; at start the server comes up only when
 * `enabled` and `startOnStartup` are on and this window's quest is the master quest.
 */
export function registerRemoteServer(context: vscode.ExtensionContext, opts: { windowId: string; quest: string | undefined; onStatusChange?: () => void }): RemoteServerSession {
    const channel = vscode.window.createOutputChannel('Tom AI: Remote Server');
    context.subscriptions.push(channel);
    const log = (line: string): void => { channel.appendLine(`${new Date().toISOString()} ${line}`); };
    const config = TomAiConfiguration.instance;
    const readSettings = (): ResolvedRemoteControlSettings => resolveRemoteControlSettings(userGlobalRemoteControl(config.layers())).settings;
    const session = createRemoteServerSession({
        windowId: opts.windowId,
        quest: opts.quest,
        extensionRoot: context.extensionPath,
        readSettings,
        writeEnabled: (enabled) => config.writeLayer('userGlobal', { op: 'set', path: [REMOTE_CONTROL_SECTION, 'enabled'], value: enabled }),
        settingsFile: config.userGlobalConfigPath,
        writeRemoteBlock: (remote) => { writeWindowRemote(opts.windowId, remote); },
        log,
        ...(opts.onStatusChange ? { onStatusChange: opts.onStatusChange } : {}),
        inform: (message, level = 'info') => {
            if (level === 'error') { void vscode.window.showErrorMessage(message); } else if (level === 'warning') { void vscode.window.showWarningMessage(message); } else { void vscode.window.showInformationMessage(message); }
        },
    });
    const run = (what: string, fn: () => Promise<void>) => async (): Promise<void> => {
        try { await fn(); } catch (e) { log(`${what} failed: ${(e as Error).message}`); void vscode.window.showErrorMessage(`Remote control: ${what} failed: ${(e as Error).message}`); }
    };
    context.subscriptions.push(
        vscode.commands.registerCommand('tomAi.remoteServer.start', run('start', () => session.startCommand())),
        vscode.commands.registerCommand('tomAi.remoteServer.stop', run('stop', () => session.stopCommand())),
        vscode.commands.registerCommand('tomAi.remoteServer.restart', run('restart', () => session.restartCommand())),
        watchSettingsFile(config.userGlobalConfigPath, () => {
            void session.reconcile().catch((e) => log(`reconcile failed: ${(e as Error).message}`)).finally(() => opts.onStatusChange?.());
        }),
        // The card's stores (the lock, the devices, the push subscriptions) and the window state files (the master's
        // `remote` block): the Status Page refreshes, debounced, only when what the card shows changed — every window
        // rewrites its state file and the lock its heartbeat every few seconds, and each refresh replaced the page.
        ...(opts.onStatusChange ? (() => {
            const changed = remoteCardChangeFilter(liveRemoteCardSignature, opts.onStatusChange!);
            return [watchFolder(remoteFolder(), changed), watchFolder(getLocalFolder() ?? '', changed, (name) => name.endsWith('.window-state.json'))];
        })() : []),
        { dispose: () => { void session.dispose(); } },
    );
    const initial = readSettings();
    if (initial.enabled && initial.startOnStartup && initial.masterQuest && initial.masterQuest === opts.quest) {
        setTimeout(() => { void session.reconcile({ startIfOff: true }).catch((e) => log(`start failed: ${(e as Error).message}`)); }, 2500);
    } else if (initial.masterQuest && initial.masterQuest === opts.quest) {
        writeWindowRemote(opts.windowId, { running: false, urls: [], ...(initial.enabled ? { problem: 'not started at window start (startOnStartup is off)' } : {}) });
    }
    activeSession = session;
    context.subscriptions.push({ dispose: () => { if (activeSession === session) { activeSession = undefined; } } });
    return session;
}
