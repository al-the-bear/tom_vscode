/**
 * The relay (the idea remote_control, part-bridge, Window-bound pages; Decisions DP-part-bridge-1): window-bound remote
 * pages (the queue editor of a window, an MD Browser ask waiting in it) run in their own window, and the master only
 * passes their frames through.
 *
 * - **The window's side** ({@link RemoteRelayServer}): at activation each window listens on its own local socket —
 *   `~/.tom/remote/windows/<windowId>.sock` (a Unix domain socket, `0600`) or `\\.\pipe\tom-remote-<windowId>` on
 *   Windows ({@link relayEndpoint}) — writes a secret to `<windowId>.secret` (`0600`) and the `relay` entry
 *   `{socket, secretHash}` into its window state file. A connection's first line must carry that secret (else it is
 *   refused and closed); every later line is one frame of the page, handed to the window's own bridge as a live channel
 *   (handlers/remoteBridge-handler.ts `attach`), so the page session runs here with a remote page host whose frames go
 *   back through the socket. A closing window ends its pages with `gone`; its socket and secret are removed.
 * - **The master's side** ({@link relayPageChannel}): when a remote page of `scope: 'window'` of another window opens,
 *   the bridge connects to that window's socket, sends the secret (read from the window's secret file and checked
 *   against the hash in its state file), then the page's `open` frame and every later frame unchanged; the window's
 *   lines go back to the page unchanged. A close on either side closes the other.
 * - **Stale sockets** ({@link staleRelayFiles}): a window that starts removes the sockets and secrets of windows that
 *   are gone.
 *
 * The lines: newline-delimited JSON. Master → window: `{relay: 'hello', secret, deviceId}`, then the page's frames as
 * written. Window → master: the master frames as written, `{relay: 'refused', reason}` and `{relay: 'close', code,
 * reason}`. A window without a working socket is served by the fallback of the Queue Control section (its todo).
 */

import * as crypto from 'crypto';
import * as fs from 'fs';
import * as net from 'net';
import * as path from 'path';
import * as vscode from 'vscode';

import { remoteFolder } from '../services/remoteMasterLock';
import { loadAllWindowStates, writeWindowRelay } from '../services/windowState';
import { isWindowAlive, windowRelayOf, type WindowRelayEntry } from '../utils/windowHeartbeat';
import type { RemoteLiveChannel, RemoteLiveMessage } from './remoteServer-handler';

/** The first line must arrive within this long (ms). */
export const RELAY_HELLO_TIMEOUT_MS = 5_000;
/** A line above this is refused (bytes): the page frames' limit with room for the JSON around them. */
export const RELAY_MAX_LINE_BYTES = 2 * 1024 * 1024;
/** The window's master frames may be larger (the 8 MB post limit). */
export const RELAY_MAX_REPLY_LINE_BYTES = 9 * 1024 * 1024;

/** The relay folder, `~/.tom/remote/windows/`. */
export function relayFolder(base: string = remoteFolder()): string {
    return path.join(base, 'windows');
}

/** Where a window listens: a socket file in `folder`, or a named pipe on Windows. */
export function relayEndpoint(windowId: string, platform: NodeJS.Platform = process.platform, folder: string = relayFolder()): string {
    return platform === 'win32' ? `\\\\.\\pipe\\tom-remote-${windowId}` : path.join(folder, `${windowId}.sock`);
}

/** A window's secret file. */
export function relaySecretFile(windowId: string, folder: string = relayFolder()): string {
    return path.join(folder, `${windowId}.secret`);
}

/** The stored hash of a relay secret. */
export function hashRelaySecret(secret: string): string {
    return `sha256:${crypto.createHash('sha256').update(secret, 'utf8').digest('hex')}`;
}

/** The files in the relay folder that belong to no live window (its own never). */
export function staleRelayFiles(files: readonly string[], liveWindowIds: ReadonlySet<string>, ownWindowId: string): string[] {
    return files.filter((f) => {
        const m = /^(.+)\.(sock|secret)$/.exec(f);
        return !!m && m[1] !== ownWindowId && !liveWindowIds.has(m[1]);
    });
}

/** Split a stream into lines; `onLine` per complete line, `onTooLong` when a line passes `max` bytes. */
function lineReader(max: number, onLine: (line: string) => void, onTooLong: () => void): (chunk: Buffer) => void {
    let pending = '';
    return (chunk) => {
        pending += chunk.toString('utf8');
        let i: number;
        while ((i = pending.indexOf('\n')) >= 0) {
            const line = pending.slice(0, i);
            pending = pending.slice(i + 1);
            if (line) { onLine(line); }
        }
        if (Buffer.byteLength(pending, 'utf8') > max) { pending = ''; onTooLong(); }
    };
}

function safeEqual(a: string, b: string): boolean {
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** What the window's relay server needs. */
export interface RemoteRelayServerDeps {
    windowId: string;
    /** The relay folder (default `~/.tom/remote/windows/`). */
    folder?: string;
    platform?: NodeJS.Platform;
    /** Hand a relayed connection to this window's bridge. */
    attach(channel: RemoteLiveChannel): void;
    /** Write (undefined: remove) the window state file's `relay` entry. */
    writeRelay(relay: WindowRelayEntry | undefined): void;
    /** The windows that are alive now (for the stale files). */
    liveWindowIds(): Set<string>;
    log?: (line: string) => void;
    helloTimeoutMs?: number;
}

interface RelayConnection {
    socket: net.Socket;
    channel?: RemoteLiveChannel;
    closeListeners: Array<(code: number) => void>;
}

/** The window's side of the relay (see the module comment). */
export class RemoteRelayServer {
    readonly endpoint: string;
    readonly secretFile: string;
    private server: net.Server | undefined;
    private secret = '';
    private readonly connections = new Set<RelayConnection>();

    constructor(private readonly deps: RemoteRelayServerDeps) {
        const folder = deps.folder ?? relayFolder();
        this.endpoint = relayEndpoint(deps.windowId, deps.platform ?? process.platform, folder);
        this.secretFile = relaySecretFile(deps.windowId, folder);
    }

    private log(line: string): void {
        this.deps.log?.(`[relay] ${line}`);
    }

    /** The relayed connections open now. */
    get connectionCount(): number {
        return this.connections.size;
    }

    /** Remove the stale files of gone windows, write the secret, listen, name the socket in the window state file. */
    async start(): Promise<void> {
        const folder = path.dirname(this.secretFile);
        fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
        this.cleanStale();
        this.secret = crypto.randomBytes(32).toString('hex');
        const tmp = `${this.secretFile}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, `${this.secret}\n`, { mode: 0o600 });
        fs.renameSync(tmp, this.secretFile);
        const unix = !this.endpoint.startsWith('\\\\.\\pipe\\');
        if (unix) { try { fs.unlinkSync(this.endpoint); } catch { /* none */ } }
        const server = net.createServer((socket) => this.accept(socket));
        await new Promise<void>((resolve, reject) => {
            server.once('error', reject);
            server.listen(this.endpoint, () => { server.off('error', reject); resolve(); });
        });
        if (unix) { fs.chmodSync(this.endpoint, 0o600); }
        server.on('error', (e) => this.log(`socket error: ${e.message}`));
        this.server = server;
        this.deps.writeRelay({ socket: this.endpoint, secretHash: hashRelaySecret(this.secret) });
        this.log(`listening on ${this.endpoint}`);
    }

    /** The stale sockets and secrets of gone windows removed; answers the files removed. */
    cleanStale(): string[] {
        const folder = path.dirname(this.secretFile);
        let files: string[] = [];
        try { files = fs.readdirSync(folder); } catch { return []; }
        const stale = staleRelayFiles(files, this.deps.liveWindowIds(), this.deps.windowId);
        for (const f of stale) {
            try { fs.unlinkSync(path.join(folder, f)); } catch { /* gone meanwhile */ }
        }
        if (stale.length) { this.log(`removed stale relay files: ${stale.join(', ')}`); }
        return stale;
    }

    private accept(socket: net.Socket): void {
        const conn: RelayConnection = { socket, closeListeners: [] };
        this.connections.add(conn);
        const messageListeners: Array<(m: RemoteLiveMessage) => void> = [];
        const writeLine = (text: string): void => { if (!socket.destroyed) { socket.write(`${text}\n`); } };
        const helloTimer = setTimeout(() => { if (!conn.channel) { writeLine(JSON.stringify({ relay: 'refused', reason: 'no hello' })); socket.destroy(); } }, this.deps.helloTimeoutMs ?? RELAY_HELLO_TIMEOUT_MS);
        const refuse = (reason: string): void => {
            this.log(`connection refused: ${reason}`);
            writeLine(JSON.stringify({ relay: 'refused', reason }));
            socket.end();
            setTimeout(() => socket.destroy(), 200).unref?.();
        };
        socket.on('data', lineReader(RELAY_MAX_LINE_BYTES, (line) => {
            if (!conn.channel) {
                let hello: { relay?: unknown; secret?: unknown; deviceId?: unknown };
                try { hello = JSON.parse(line) as typeof hello; } catch { refuse('the first line is no hello'); return; }
                if (hello.relay !== 'hello' || typeof hello.secret !== 'string' || !safeEqual(hello.secret, this.secret)) { refuse('wrong secret'); return; }
                if (typeof hello.deviceId !== 'string' || !hello.deviceId) { refuse('no device'); return; }
                clearTimeout(helloTimer);
                const deviceId = hello.deviceId;
                conn.channel = {
                    id: crypto.randomUUID(),
                    deviceId,
                    send: (frame) => writeLine(frame),
                    close: (code, reason) => { writeLine(JSON.stringify({ relay: 'close', code, reason })); socket.end(); },
                    onMessage: (l) => { messageListeners.push(l); },
                    onClose: (l) => { conn.closeListeners.push(l); },
                };
                this.deps.attach(conn.channel);
                return;
            }
            for (const l of messageListeners) { l({ deviceId: conn.channel.deviceId, message: line }); }
        }, () => refuse('a frame too large')));
        const closed = (): void => {
            clearTimeout(helloTimer);
            if (!this.connections.delete(conn)) { return; }
            for (const l of conn.closeListeners) { l(1006); }
        };
        socket.on('close', closed);
        socket.on('error', () => socket.destroy());
    }

    /** The window closes: every relayed page gets `gone`, the socket and the secret are removed. */
    async dispose(reason = 'The window was closed.'): Promise<void> {
        for (const conn of [...this.connections]) {
            if (!conn.socket.destroyed) {
                conn.socket.write(`${JSON.stringify({ v: 1, t: 'gone', reason, next: '/' })}\n`);
                conn.socket.write(`${JSON.stringify({ relay: 'close', code: 4404, reason: 'window closed' })}\n`);
                conn.socket.end();
            }
            this.connections.delete(conn);
            for (const l of conn.closeListeners) { l(4404); }
        }
        const server = this.server;
        this.server = undefined;
        if (server) { await new Promise<void>((resolve) => server.close(() => resolve())); }
        if (!this.endpoint.startsWith('\\\\.\\pipe\\')) { try { fs.unlinkSync(this.endpoint); } catch { /* gone */ } }
        try { fs.unlinkSync(this.secretFile); } catch { /* gone */ }
        try { this.deps.writeRelay(undefined); } catch { /* the window state file is going too */ }
    }
}

/** A window's relay as the master finds it: the socket and the secret that matches the state file's hash. */
export interface RelayTarget {
    socket: string;
    secret: string;
}

/**
 * The relay target of window `windowId` from its window state entry: the secret file read and checked against the
 * entry's hash. Undefined when the window names no relay or the secret does not match (a stale entry).
 */
export function readRelayTarget(windowId: string, relay: WindowRelayEntry | undefined, folder: string = relayFolder()): RelayTarget | undefined {
    if (!relay) { return undefined; }
    let secret: string;
    try { secret = fs.readFileSync(relaySecretFile(windowId, folder), 'utf8').trim(); } catch { return undefined; }
    return safeEqual(hashRelaySecret(secret), relay.secretHash) ? { socket: relay.socket, secret } : undefined;
}

/**
 * The master's side: carry the page `channel` to the window behind `target`. `openFrame` is the page's `open` frame as
 * it wrote it (sent first after the hello); every later frame of the page goes through unchanged, and so does every
 * frame of the window. Answers once the connection is up (or failed: the page then gets `gone` with the reason).
 */
export function relayPageChannel(channel: RemoteLiveChannel, target: RelayTarget, openFrame: string, log?: (line: string) => void): Promise<boolean> {
    return new Promise((resolve) => {
        const socket = net.createConnection(target.socket);
        let up = false;
        let ended = false;
        const fail = (reason: string): void => {
            if (ended) { return; }
            ended = true;
            log?.(`[relay] ${target.socket}: ${reason}`);
            channel.send(JSON.stringify({ v: 1, t: 'gone', reason: `The window could not be reached: ${reason}.`, next: '/' }));
            channel.close(4404, 'relay failed');
            socket.destroy();
            if (!up) { resolve(false); }
        };
        socket.once('connect', () => {
            up = true;
            socket.write(`${JSON.stringify({ relay: 'hello', secret: target.secret, deviceId: channel.deviceId })}\n`);
            socket.write(`${openFrame}\n`);
            resolve(true);
        });
        socket.on('data', lineReader(RELAY_MAX_REPLY_LINE_BYTES, (line) => {
            if (line.startsWith('{"relay"')) {
                let ctl: { relay?: string; reason?: string; code?: number };
                try { ctl = JSON.parse(line) as typeof ctl; } catch { return; }
                if (ctl.relay === 'refused') { fail(`refused (${ctl.reason ?? 'no reason'})`); return; }
                if (ctl.relay === 'close') {
                    ended = true;
                    channel.close(typeof ctl.code === 'number' ? ctl.code : 1000, ctl.reason ?? '');
                    socket.end();
                }
                return;
            }
            channel.send(line);
        }, () => fail('a frame too large')));
        socket.on('error', (e) => fail(e.message));
        socket.on('close', () => {
            if (!ended) { ended = true; channel.close(4404, 'window closed'); }
        });
        channel.onMessage((m) => { if (!ended && up) { socket.write(`${m.message}\n`); } });
        channel.onClose(() => { ended = true; socket.end(); });
    });
}

/** The live windows' ids from their state files. */
function liveWindowIdsNow(): Set<string> {
    const now = Date.now();
    return new Set(loadAllWindowStates().filter((s) => isWindowAlive(s as unknown as { heartbeat?: string }, now)).map((s) => s.windowId));
}

/** The master's view of each window's relay target, from its window state file. */
export function relayTargetOf(windowId: string): RelayTarget | undefined {
    const state = loadAllWindowStates().find((s) => s.windowId === windowId);
    return state ? readRelayTarget(windowId, windowRelayOf(state)) : undefined;
}

/** The activation: this window's relay, its relayed pages handed to `attach` (this window's bridge). */
export function registerRemoteRelay(context: vscode.ExtensionContext, opts: { windowId: string; attach(channel: RemoteLiveChannel): void; log?: (line: string) => void }): RemoteRelayServer {
    const relay = new RemoteRelayServer({
        windowId: opts.windowId,
        attach: opts.attach,
        writeRelay: (entry) => { writeWindowRelay(opts.windowId, entry); },
        liveWindowIds: liveWindowIdsNow,
        ...(opts.log ? { log: opts.log } : {}),
    });
    relay.start().catch((e) => {
        // The fallback: the window's runs as its state file holds them (the Queue Control section).
        opts.log?.(`[relay] not started: ${(e as Error).message}`);
    });
    context.subscriptions.push({ dispose: () => { void relay.dispose(); } });
    return relay;
}
