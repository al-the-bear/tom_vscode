/**
 * The Remote Bridge (the idea remote_control, part-bridge): the one path between a remote page and the extension. The
 * Remote Server owns the network (listeners, devices, the WebSocket); the bridge owns everything said on it.
 *
 * - **The registry** ({@link registerRemotePage}): each page the remote serves — `panelId` (its folder under `media/`),
 *   `scope` (`machine`: its session runs in the master; `window`: it shows one window's live state), `compose` (its
 *   HTML and first-paint data; default `media/<panelId>/index.html`), `messages` (the allow-list of message types it
 *   may send from the remote), `navigate` (types that open something in VS Code: the matching remote page, or "only at
 *   the desk", Decisions DP-part-bridge-3) and `createSession(host, ctx)` (the handler's page session). The registry is
 *   the server's allow-list of panel ids for `GET /media/<panelId>/…`.
 * - **Serving a page** (`GET /`, `GET /w/<windowId>/<panelId>`, `GET /w/all/<panelId>`): composed by
 *   utils/remotePage.ts with the header bar's model (utils/remoteNav.ts); a window reloaded since the link was made is
 *   resolved to its quest's new window (a redirect, "the window was reloaded"); a gone window says so.
 * - **Page sessions**, one per connection: the `open` frame names the page; a `resume` within
 *   {@link REPLAY_KEEP_MS} gets the posts it missed, else a fresh session (the host script re-sends the page's ready
 *   message, the handler posts its whole state). Each session has its remote page host (handlers/remotePageHost.ts).
 * - **The checks** of every message, before the handler's own: a registered panel, the type on its allow-list
 *   (else "not available on the remote", logged), a frame under 1 MB, at most {@link REMOTE_MESSAGES_PER_SECOND} a
 *   second per session; the clipboard messages never reach the master (the host script does them).
 * - **Routing an action** ({@link RemotePageContext.act}): to another window as a window request with a reply; the
 *   reply becomes a `result` frame — done, refused with the owner's reason, or "not taken" after
 *   {@link REMOTE_ACT_TIMEOUT_MS} (a late reply still updates the page). The master's own window is handled by the
 *   handler directly.
 * - **`gone`**: a page whose window closed (and whose quest has no single new window) is told so.
 *
 * Window-bound pages of another window run in that window through the relay (handlers/remoteRelay-handler.ts): the
 * master composes the page, and its live channel is carried unchanged to that window's own bridge; a window without a
 * working relay answers the fallback (the run list from its state file, the Queue Control part).
 */

/* eslint-disable @typescript-eslint/naming-convention -- HTTP header names are keys here */
import * as crypto from 'crypto';
import * as fs from 'fs';
import type * as http from 'http';
import * as path from 'path';
import * as vscode from 'vscode';

import { createRemotePageHost, type RemotePageHost } from './remotePageHost';
import { relayPageChannel, relayTargetOf, type RelayTarget } from './remoteRelay-handler';
import { getRemoteServerHooks, setRemoteServerHooks, type RemoteBridgeHook, type RemoteLiveChannel, type RemoteRequestContext } from './remoteServer-handler';
import { requestTargetOf } from './queueControlHost';
import { RemoteDeviceStore } from '../services/remoteDeviceStore';
import { loadAllWindowStates } from '../services/windowState';
import {
    listWindowInteractions, postWindowRequest, readRequestReply, type RequestHandle, type RequestReply, type WindowRequest,
} from '../services/windowRequests';
import { encodeFrame, parsePageFrame, ReplayBuffer, REPLAY_KEEP_MS, type MasterFrameBody, type RemotePageRef } from '../utils/remoteFrames';
import { REMOTE_ALL_WINDOWS, remoteNavModel, resolveRemoteWindow, tabUrl, type RemoteWindowInfo } from '../utils/remoteNav';
import { composeFragmentPage, composeRemotePage, remoteCspDirectives, REMOTE_READY_TYPES } from '../utils/remotePage';
import { remoteSecurityHeaders } from '../utils/remoteRoutes';
import { isWindowAlive } from '../utils/windowHeartbeat';
import { generateNonce } from '../utils/webviewLoader';
import type { PageHost } from '../utils/pageHost';
import { REMOTE_STOP_MESSAGE, remoteStopConfirm } from '../utils/remoteDevicesPage';

/** An action carried to another window answers within this long, else "not taken" (ms). */
export const REMOTE_ACT_TIMEOUT_MS = 30_000;
/** A late reply is still watched for this long after "not taken" (ms). */
export const REMOTE_ACT_LATE_MS = 120_000;
/** At most this many messages a second per session. */
export const REMOTE_MESSAGES_PER_SECOND = 20;
/** A connection must send its `open` frame within this long (ms). */
export const REMOTE_OPEN_TIMEOUT_MS = 10_000;
/** How often open sessions check that their window still exists (ms). */
export const REMOTE_GONE_CHECK_MS = 30_000;

/** The most `log` frames of one live channel written to the output channel (a page in a loop of errors stays readable). */
export const REMOTE_PAGE_LOGS = 30;

/** The answer a message type is refused with. */
export const NOT_ON_REMOTE = 'not available on the remote';
export const ONLY_AT_DESK = 'only at the desk';

/** What a page session and its compose know. */
export interface RemotePageContext {
    page: RemotePageRef;
    deviceId: string;
    deviceName: string;
    /** The page's window; undefined on a machine-wide page (`/w/all/…`). */
    window?: RemoteWindowInfo;
    /** The master's own window id (an action for it is handled directly). */
    ownWindowId: string;
    /**
     * Carry an action to window `windowId` as a window request with a reply; the page gets a `result` frame for the
     * message `ref` (its `seq`). Answers how it went.
     */
    act(ref: number, windowId: string, request: WindowRequest): Promise<RemoteActOutcome>;
}

/** How an action carried to another window went. */
export interface RemoteActOutcome {
    state: 'done' | 'refused' | 'notTaken';
    text: string;
    /** The reply's data (a decision left open: its run and choices). */
    data?: Record<string, unknown>;
}

/** A page's composition: the page HTML (default its `index.html`), a fragment for the shell, its first-paint data. */
export interface RemoteComposition {
    html?: string;
    /** The body of an accordion fragment, composed in `media/remote/fragmentShell.html`. */
    fragment?: string;
    init?: Record<string, unknown>;
    extraStyleUrls?: string[];
    extraScriptUrls?: string[];
}

/** A handler's page session. */
export interface RemotePageSession {
    /** A message of the page (already on its allow-list); `ref` is its frame's `seq`. */
    onMessage(message: Record<string, unknown> & { type: string }, ref: number): void | Promise<void>;
    dispose(): void;
}

/** A page the remote serves. */
export interface RemotePageRegistration {
    panelId: string;
    scope: 'machine' | 'window';
    /** The message types the page may send from the remote. */
    messages: readonly string[];
    /**
     * Types that open something in VS Code: the URL of the remote page that shows it, undefined ("only at the desk"),
     * or null (not one of them: the message goes to the session, e.g. an MD Browser link within the document).
     */
    navigate?: Readonly<Record<string, (message: Record<string, unknown>) => string | undefined | null>>;
    /** The messages that make the page's handler post its whole state (default `ready`, `webviewReady`). */
    readyTypes?: readonly string[];
    compose?(ctx: Omit<RemotePageContext, 'act'>): RemoteComposition;
    createSession(host: PageHost, ctx: RemotePageContext): RemotePageSession;
    /**
     * A window-bound page of another window whose relay does not work: what is served instead, in the master (the
     * queue editor's run list from the window's state file, its buttons window requests). Unset: "no working relay".
     */
    fallback?: Pick<RemotePageRegistration, 'messages' | 'navigate' | 'readyTypes' | 'compose' | 'createSession'>;
}

const registry = new Map<string, RemotePageRegistration>();
let startPanel: string | undefined;

/** Register a page with the bridge (and the server's panel allow-list); the disposable unregisters it. */
export function registerRemotePage(registration: RemotePageRegistration): { dispose(): void } {
    registry.set(registration.panelId, registration);
    getRemoteServerHooks().panels.register(registration.panelId);
    return {
        dispose: () => {
            if (registry.get(registration.panelId) === registration) {
                registry.delete(registration.panelId);
                getRemoteServerHooks().panels.unregister(registration.panelId);
                if (startPanel === registration.panelId) { startPanel = undefined; }
            }
        },
    };
}

/** The panel served at `GET /` (the Start Page's todo sets it). */
export function setRemoteStartPage(panelId: string | undefined): void {
    startPanel = panelId;
}

/** The registered page of `panelId`. */
export function remotePageRegistration(panelId: string): RemotePageRegistration | undefined {
    return registry.get(panelId);
}

/** What the bridge reads and writes outside itself (injected for the tests). */
export interface RemoteBridgeDeps {
    extensionRoot: string;
    ownWindowId: string;
    windows(): RemoteWindowInfo[];
    deviceName(deviceId: string): string;
    postRequest(target: ReturnType<typeof requestTargetOf>, request: WindowRequest): RequestHandle | undefined;
    readReply(handle: RequestHandle): RequestReply | undefined;
    /** Asks open in other windows (the header bar's badge). */
    waitingElsewhere(): number;
    /** The open asks and decisions of USER NOTIFICATIONS (the header bar's Notifications link); unset: none shown. */
    notificationsOpen?(): number;
    /** The relay to other windows (handlers/remoteRelay-handler.ts): their window-bound pages run there. */
    relay?: {
        /** A window's relay target; undefined when it has no working socket. */
        target(windowId: string): RelayTarget | undefined;
        /** Carry a page's channel to the window, its `open` frame first. */
        connect(channel: RemoteLiveChannel, target: RelayTarget, openFrame: string): Promise<boolean>;
    };
    /**
     * Stop the remote control for every device (the header bar's menu, `remoteStop`; Decisions DP-part-settings-2):
     * `enabled: false` written to the user-global layer, the server stopped by the master. `by` names the device.
     * Unset: the message is refused.
     */
    stopRemoteControl?(by: string): Promise<void>;
    log?: (line: string) => void;
    actTimeoutMs?: number;
    actLateMs?: number;
    pollMs?: number;
    keepMs?: number;
    openTimeoutMs?: number;
    goneCheckMs?: number;
}

interface Session {
    id: string;
    registration: RemotePageRegistration;
    page: RemotePageRef;
    deviceId: string;
    window?: RemoteWindowInfo;
    buffer: ReplayBuffer;
    host: RemotePageHost;
    handler?: RemotePageSession;
    channel?: RemoteLiveChannel;
    detachTimer?: NodeJS.Timeout;
    recent: number[];
}

/** Why a page cannot be served for a window, or the window. */
type PageWindow = { ok: true; window?: RemoteWindowInfo; relay?: RelayTarget; fallback?: true } | { ok: false; status: number; text: string; redirect?: string };

/** The registration a page is served with: its own, or its fallback's parts when the window has no working relay. */
function servedRegistration(registration: RemotePageRegistration, w: PageWindow): RemotePageRegistration {
    return w.ok && w.fallback && registration.fallback ? { ...registration, ...registration.fallback } : registration;
}

/** The Remote Bridge (see the module comment). */
export class RemoteBridge implements RemoteBridgeHook {
    private readonly sessions = new Map<string, Session>();
    /** Every open live channel (a page of the master or relayed): its device and whether its page is in front. */
    private readonly channels = new Map<string, { deviceId: string; visible: boolean }>();
    private readonly goneTimer: NodeJS.Timeout;

    constructor(private readonly deps: RemoteBridgeDeps) {
        this.goneTimer = setInterval(() => this.checkGone(), deps.goneCheckMs ?? REMOTE_GONE_CHECK_MS);
        this.goneTimer.unref?.();
    }

    private log(line: string): void {
        this.deps.log?.(`[bridge] ${line}`);
    }

    /** The open and detached sessions. */
    get sessionCount(): number {
        return this.sessions.size;
    }

    /**
     * The devices with a remote page in front now: a live channel open and its page's last `visible` frame true (a page
     * just opened counts as in front). Push skips them: the page shows the change (part-notifications).
     */
    devicesInFront(): Set<string> {
        return new Set([...this.channels.values()].filter((c) => c.visible).map((c) => c.deviceId));
    }

    /** The page's window for `windowId` (see the module comment). */
    private pageWindow(registration: RemotePageRegistration, windowId: string, params: Record<string, string>): PageWindow {
        const resolved = resolveRemoteWindow(windowId, this.deps.windows(), params.quest);
        switch (resolved.kind) {
            case 'all':
                return registration.scope === 'machine' ? { ok: true } : { ok: false, status: 404, text: `The page ${registration.panelId} shows one window: open it from a window's tabs.` };
            case 'live':
                if (registration.scope === 'window' && resolved.window.windowId !== this.deps.ownWindowId) {
                    // A window-bound page of another window runs in that window, through its relay.
                    const relay = this.deps.relay?.target(resolved.window.windowId);
                    if (!relay && registration.fallback) { return { ok: true, window: resolved.window, fallback: true }; }
                    if (!relay) {
                        return { ok: false, status: 503, text: `The window has no working relay, so its page ${registration.panelId} cannot run there; the run list from its state file is the fallback (Queue Control).` };
                    }
                    return { ok: true, window: resolved.window, relay };
                }
                return { ok: true, window: resolved.window };
            case 'successor':
                return { ok: false, status: 302, text: 'The window was reloaded.', redirect: tabUrl(resolved.window.windowId, registration.panelId, { ...params, reloaded: '1' }) };
            default:
                return { ok: false, status: 404, text: resolved.quest ? `The window is gone, and its quest ${resolved.quest} has no single open window now.` : 'The window is gone.' };
        }
    }

    /** `GET /` and `GET /w/<windowId>/<panelId>` for a paired device. */
    servePage(req: http.IncomingMessage, res: http.ServerResponse, ctx: RemoteRequestContext & { deviceId: string }): void {
        const text = (status: number, body: string, headers: Record<string, string> = {}): void => {
            res.writeHead(status, { ...remoteSecurityHeaders({ page: true }), 'Content-Type': 'text/plain; charset=utf-8', ...headers });
            res.end(`${body}\nHome: /\n`);
        };
        const url = new URL(req.url ?? '/', 'http://local');
        const params: Record<string, string> = {};
        url.searchParams.forEach((v, k) => { params[k] = v; });
        let windowId: string;
        let panelId: string;
        if (ctx.route.kind === 'windowPage') {
            windowId = ctx.route.windowId;
            panelId = ctx.route.panelId;
        } else {
            if (!startPanel) { text(503, 'The start page is not available on the remote yet.'); return; }
            windowId = REMOTE_ALL_WINDOWS;
            panelId = startPanel;
        }
        const registration = registry.get(panelId);
        if (!registration) { text(404, `The page ${panelId} is not available on the remote.`); return; }
        const w = this.pageWindow(registration, windowId, params);
        if (!w.ok) {
            text(w.status, w.text, w.redirect ? { Location: w.redirect } : {});
            return;
        }
        const nonce = generateNonce().replace(/[^A-Za-z0-9_-]/g, '');
        const host = String(req.headers.host ?? '');
        const page: RemotePageRef = { windowId, panelId, params };
        let html: string;
        try {
            html = this.compose(servedRegistration(registration, w), page, ctx.deviceId, w.window, nonce, host);
        } catch (e) {
            this.log(`compose ${panelId} failed: ${(e as Error).message}`);
            text(500, `The page ${panelId} could not be composed.`);
            return;
        }
        res.writeHead(200, {
            ...remoteSecurityHeaders({ page: true, nonce }),
            'Content-Security-Policy': [...remoteCspDirectives(nonce, host), `frame-ancestors 'none'`].join('; '),
            'Content-Type': 'text/html; charset=utf-8',
        });
        res.end(req.method === 'HEAD' ? undefined : html);
    }

    private compose(registration: RemotePageRegistration, page: RemotePageRef, deviceId: string, window: RemoteWindowInfo | undefined, nonce: string, host: string): string {
        const ctx = { page, deviceId, deviceName: this.deps.deviceName(deviceId), ...(window ? { window } : {}), ownWindowId: this.deps.ownWindowId };
        const c = registration.compose?.(ctx) ?? {};
        const nav = remoteNavModel({
            ...(window ? { window } : {}),
            panelId: page.panelId,
            waitingElsewhere: this.deps.waitingElsewhere(),
            ...(this.deps.notificationsOpen ? { notificationsOpen: this.deps.notificationsOpen() } : {}),
            ...(page.params.reloaded ? { note: 'The window was reloaded: this is its new window.' } : {}),
        });
        const opts = {
            panelId: page.panelId,
            nonce,
            host,
            ...(c.init ? { init: c.init } : {}),
            boot: { page, nav, readyTypes: registration.readyTypes ?? REMOTE_READY_TYPES },
            ...(c.extraStyleUrls ? { extraStyleUrls: c.extraStyleUrls } : {}),
            ...(c.extraScriptUrls ? { extraScriptUrls: c.extraScriptUrls } : {}),
        };
        if (c.fragment !== undefined) {
            return composeFragmentPage(fs.readFileSync(path.join(this.deps.extensionRoot, 'media', 'remote', 'fragmentShell.html'), 'utf8'), c.fragment, opts);
        }
        const raw = c.html ?? fs.readFileSync(path.join(this.deps.extensionRoot, 'media', page.panelId, 'index.html'), 'utf8');
        return composeRemotePage(raw, opts);
    }

    /** A new live channel: it must open a page first. */
    attach(channel: RemoteLiveChannel): void {
        let session: Session | undefined;
        const openTimer = setTimeout(() => { if (!session) { channel.close(4400, 'no open frame'); } }, this.deps.openTimeoutMs ?? REMOTE_OPEN_TIMEOUT_MS);
        const send = (frame: MasterFrameBody): void => {
            const text = encodeFrame(frame);
            channel.send(text ?? encodeFrame({ t: 'notify', level: 'error', text: 'A message was too large for the remote.' })!);
        };
        let relayed = false;
        let pageName = '';
        let logged = 0;
        // A page's own report (rmcfollow2): a script error, a tap while disconnected; at most REMOTE_PAGE_LOGS a channel.
        const pageLog = (frame: { level: string; text: string }): void => {
            logged += 1;
            if (logged > REMOTE_PAGE_LOGS) { return; }
            this.log(`device ${channel.deviceId} page ${pageName || '?'}: ${frame.level} — ${frame.text}${logged === REMOTE_PAGE_LOGS ? ' (further page logs of this connection dropped)' : ''}`);
        };
        this.channels.set(channel.id, { deviceId: channel.deviceId, visible: true });
        channel.onMessage((m) => {
            if (relayed) {
                // A relayed page's frames go through unchanged; whether it is in front is still the master's to know, and
                // what the page reports is logged here too (the owning window logs it in its own channel).
                const peek = parsePageFrame(m.message);
                if (peek.ok && peek.frame.t === 'visible') { this.channels.set(channel.id, { deviceId: channel.deviceId, visible: peek.frame.visible }); }
                if (peek.ok && peek.frame.t === 'log') { pageLog(peek.frame); }
                return;
            }
            const parsed = parsePageFrame(m.message);
            if (!parsed.ok) {
                this.log(`device ${channel.deviceId}: refused frame (${parsed.error})`);
                send({ t: 'notify', level: 'error', text: `Refused by the remote: ${parsed.error}.` });
                return;
            }
            const frame = parsed.frame;
            if (frame.t === 'visible') { this.channels.set(channel.id, { deviceId: channel.deviceId, visible: frame.visible }); return; }
            if (frame.t === 'log') { pageLog(frame); return; }
            if (frame.t === 'open') {
                if (session) { send({ t: 'notify', level: 'error', text: 'This connection has a page open already.' }); return; }
                clearTimeout(openTimer);
                pageName = `${frame.page.panelId} of ${frame.page.windowId}`;
                const relay = this.relayOf(frame.page);
                if (relay) {
                    // The page's window runs it: from here on every frame goes through unchanged.
                    relayed = true;
                    this.log(`page ${frame.page.panelId} of window ${frame.page.windowId} relayed for device ${channel.deviceId}`);
                    void this.deps.relay!.connect(channel, relay, m.message);
                    return;
                }
                session = this.open(channel, frame.page, frame.resume, send);
                return;
            }
            if (!session) { channel.close(4400, 'open a page first'); return; }
            if (frame.t === 'reply') { session.host.receiveReply(frame.askId, frame.value); return; }
            this.message(session, frame.seq, frame.message, send);
        });
        channel.onClose(() => {
            this.channels.delete(channel.id);
            clearTimeout(openTimer);
            if (session && session.channel === channel) { this.detach(session); }
        });
    }

    /** The relay target of a window-bound page of another window, when it is served through the relay. */
    private relayOf(page: RemotePageRef): RelayTarget | undefined {
        const registration = registry.get(page.panelId);
        if (!registration || registration.scope !== 'window') { return undefined; }
        const w = this.pageWindow(registration, page.windowId, page.params);
        return w.ok ? w.relay : undefined;
    }

    /** Open (or resume) the session of a page on a channel. */
    private open(channel: RemoteLiveChannel, page: RemotePageRef, resume: { sessionId: string; lastSeq: number } | undefined, send: (f: MasterFrameBody) => void): Session | undefined {
        const registration = registry.get(page.panelId);
        if (!registration) {
            send({ t: 'gone', reason: `The page ${page.panelId} is not available on the remote.`, next: '/' });
            channel.close(4404, 'unknown page');
            return undefined;
        }
        const w = this.pageWindow(registration, page.windowId, page.params);
        if (!w.ok) {
            send({ t: 'gone', reason: w.text, ...(w.redirect ? { next: w.redirect } : { next: '/' }) });
            channel.close(4404, 'window gone');
            return undefined;
        }
        if (resume) {
            const old = this.sessions.get(resume.sessionId);
            const missed = old && old.deviceId === channel.deviceId && old.page.panelId === page.panelId && old.page.windowId === page.windowId ? old.buffer.since(resume.lastSeq) : undefined;
            if (old && missed) {
                if (old.detachTimer) { clearTimeout(old.detachTimer); old.detachTimer = undefined; }
                old.channel?.close(4409, 'resumed elsewhere');
                old.channel = channel;
                send({ t: 'opened', sessionId: old.id, init: {}, fresh: false, lastSeq: old.buffer.lastSeq });
                for (const p of missed) { this.sendPost(old, p.seq, p.message); }
                this.log(`session ${old.id} resumed (${missed.length} missed)`);
                return old;
            }
            if (old) { this.dispose(old); }
        }
        const session: Session = {
            id: crypto.randomUUID(),
            registration: servedRegistration(registration, w),
            page,
            deviceId: channel.deviceId,
            ...(w.window ? { window: w.window } : {}),
            buffer: new ReplayBuffer(),
            host: undefined as unknown as RemotePageHost,
            channel,
            recent: [],
        };
        session.host = createRemotePageHost({
            origin: { kind: 'remote', deviceId: channel.deviceId, deviceName: this.deps.deviceName(channel.deviceId) },
            send: (frame) => { if (session.channel) { session.channel.send(encodeFrame(frame) ?? ''); } },
            post: (message) => {
                const seq = session.buffer.push(message);
                return this.sendPost(session, seq, message);
            },
        });
        this.sessions.set(session.id, session);
        send({ t: 'opened', sessionId: session.id, init: {}, fresh: true, lastSeq: 0 });
        try {
            session.handler = session.registration.createSession(session.host, {
                page, deviceId: channel.deviceId, deviceName: this.deps.deviceName(channel.deviceId), ...(w.window ? { window: w.window } : {}),
                ownWindowId: this.deps.ownWindowId,
                act: (ref, windowId, request) => this.act(session, ref, windowId, request),
            });
        } catch (e) {
            this.log(`session of ${page.panelId} failed to start: ${(e as Error).message}`);
            send({ t: 'notify', level: 'error', text: `The page could not start: ${(e as Error).message}` });
        }
        this.log(`session ${session.id} opened: ${page.panelId} of ${page.windowId} for device ${channel.deviceId}${resume ? ' (fresh: nothing to resume)' : ''}`);
        return session;
    }

    /** Send a numbered post to the session's page, when it is connected. */
    private sendPost(session: Session, seq: number, message: unknown): boolean {
        if (!session.channel) { return false; }
        const text = encodeFrame({ t: 'post', seq, message });
        if (!text) {
            session.channel.send(encodeFrame({ t: 'notify', level: 'error', text: 'An update was too large for the remote.' })!);
            return false;
        }
        session.channel.send(text);
        return true;
    }

    /** A message of the page: the checks, then its handler. */
    private message(session: Session, seq: number, message: Record<string, unknown> & { type: string }, send: (f: MasterFrameBody) => void): void {
        const now = Date.now();
        session.recent = session.recent.filter((t) => now - t < 1000);
        if (session.recent.length >= REMOTE_MESSAGES_PER_SECOND) {
            send({ t: 'result', ref: seq, ok: false, state: 'refusedHere', text: 'too many messages: slow down' });
            return;
        }
        session.recent.push(now);
        const type = message.type;
        // The header bar's Stop, from any page: the bridge's, never a page's session.
        if (type === REMOTE_STOP_MESSAGE) { void this.stopFromRemote(session, seq, send); return; }
        const nav = session.registration.navigate?.[type];
        const url = nav ? nav(message) : null;
        if (url !== null) {
            if (url) { send({ t: 'navigate', url }); } else { send({ t: 'result', ref: seq, ok: false, state: 'refusedHere', text: ONLY_AT_DESK }); }
            return;
        }
        if (!session.registration.messages.includes(type)) {
            this.log(`session ${session.id} (${session.page.panelId}): refused message type "${type}"`);
            send({ t: 'result', ref: seq, ok: false, state: 'refusedHere', text: NOT_ON_REMOTE });
            return;
        }
        try {
            const done = session.handler?.onMessage(message, seq);
            if (done && typeof (done as Promise<void>).catch === 'function') {
                (done as Promise<void>).catch((e) => send({ t: 'notify', level: 'error', text: (e as Error).message }));
            }
        } catch (e) {
            send({ t: 'notify', level: 'error', text: (e as Error).message });
        }
    }

    /**
     * "Stop the remote control" from a remote page: confirmed through the page's dialog (it ends access for every
     * device until Start at the desk), then the page is told and the stop runs — the page's own channel closes with it.
     */
    private async stopFromRemote(session: Session, seq: number, send: (f: MasterFrameBody) => void): Promise<void> {
        const stop = this.deps.stopRemoteControl;
        if (!stop) { send({ t: 'result', ref: seq, ok: false, state: 'refusedHere', text: ONLY_AT_DESK }); return; }
        if (!(await session.host.confirm(remoteStopConfirm()))) { return; }
        const by = this.deps.deviceName(session.deviceId);
        this.log(`session ${session.id}: the remote control stopped from ${by}`);
        send({ t: 'result', ref: seq, ok: true, state: 'done', text: 'The remote control stops now: start it again at the desk.' });
        try {
            await stop(by);
        } catch (e) {
            send({ t: 'notify', level: 'error', text: `The remote control did not stop: ${(e as Error).message}` });
        }
    }

    /** Carry an action to another window; the page gets its `result`. */
    private act(session: Session, ref: number, windowId: string, request: WindowRequest): Promise<RemoteActOutcome> {
        const windows = this.deps.windows().filter((w) => w.alive).map((w) => ({ windowId: w.windowId, quest: w.quest ?? 'default', runs: [] }));
        const handle = this.deps.postRequest(requestTargetOf(windowId, windows, session.window?.windowId === windowId ? session.window.quest : undefined), request);
        const result = (outcome: RemoteActOutcome): void => {
            if (!session.channel) { return; }
            session.channel.send(encodeFrame({ t: 'result', ref, ok: outcome.state === 'done', state: outcome.state, text: outcome.text })!);
        };
        if (!handle) {
            const outcome: RemoteActOutcome = { state: 'notTaken', text: 'the request could not be written' };
            result(outcome);
            return Promise.resolve(outcome);
        }
        const timeout = this.deps.actTimeoutMs ?? REMOTE_ACT_TIMEOUT_MS;
        const late = this.deps.actLateMs ?? REMOTE_ACT_LATE_MS;
        const pollMs = this.deps.pollMs ?? 500;
        const started = Date.now();
        return new Promise((resolve) => {
            let answered = false;
            const poll = setInterval(() => {
                const reply = this.deps.readReply(handle);
                const waited = Date.now() - started;
                if (reply) {
                    clearInterval(poll);
                    const outcome: RemoteActOutcome = reply.ok
                        ? { state: 'done', text: reply.detail ? `done: ${reply.detail}` : 'done', ...(reply.data ? { data: reply.data } : {}) }
                        : { state: 'refused', text: reply.error ?? 'refused', ...(reply.data ? { data: reply.data } : {}) };
                    result(outcome);
                    if (!answered) { answered = true; resolve(outcome); }
                    return;
                }
                if (!answered && waited >= timeout) {
                    answered = true;
                    const outcome: RemoteActOutcome = { state: 'notTaken', text: 'not taken: the window may be busy or closed; check the start page' };
                    result(outcome);
                    resolve(outcome);
                }
                if (waited >= timeout + late) { clearInterval(poll); }
            }, pollMs);
        });
    }

    /** A closed connection: the session is kept for a resume. */
    private detach(session: Session): void {
        session.channel = undefined;
        session.detachTimer = setTimeout(() => this.dispose(session), this.deps.keepMs ?? REPLAY_KEEP_MS);
        session.detachTimer.unref?.();
    }

    private dispose(session: Session): void {
        if (session.detachTimer) { clearTimeout(session.detachTimer); }
        this.sessions.delete(session.id);
        session.host.dispose();
        try { session.handler?.dispose(); } catch (e) { this.log(`session ${session.id}: dispose failed: ${(e as Error).message}`); }
    }

    /** Tell the pages whose window closed (`gone`), with the quest's new window when there is one. */
    checkGone(): void {
        for (const session of [...this.sessions.values()]) {
            if (!session.window) { continue; }
            const w = this.pageWindow(session.registration, session.window.windowId, session.page.params);
            if (w.ok) { continue; }
            if (session.channel) {
                session.channel.send(encodeFrame({ t: 'gone', reason: w.text, next: w.redirect ?? '/' })!);
                session.channel.close(4404, 'window gone');
            }
            this.dispose(session);
        }
    }

    /** End every session (the server stops). */
    disposeAll(): void {
        clearInterval(this.goneTimer);
        for (const s of [...this.sessions.values()]) { this.dispose(s); }
    }
}

/** The windows of this machine as the bridge sees them, from their state files. */
export function liveRemoteWindows(now: number = Date.now()): RemoteWindowInfo[] {
    return loadAllWindowStates().map((s) => ({
        windowId: s.windowId,
        ...(s.activeQuest ? { quest: s.activeQuest } : {}),
        ...(s.workspace ? { workspace: s.workspace } : {}),
        alive: isWindowAlive(s as unknown as { heartbeat?: string }, now),
    }));
}

/** The activation: the bridge as the server's bridge hook. */
export function registerRemoteBridge(context: vscode.ExtensionContext, opts: { windowId: string; log?: (line: string) => void; stopRemoteControl?: (by: string) => Promise<void> }): RemoteBridge {
    const devices = new RemoteDeviceStore();
    const bridge = new RemoteBridge({
        extensionRoot: context.extensionPath,
        ownWindowId: opts.windowId,
        windows: () => liveRemoteWindows(),
        deviceName: (id) => devices.get(id)?.name ?? 'a paired device',
        postRequest: (target, request) => postWindowRequest(target, request, { reply: true }),
        readReply: (handle) => readRequestReply(handle),
        waitingElsewhere: () => listWindowInteractions().filter((w) => w.windowId !== opts.windowId).reduce((n, w) => n + w.interactions.length, 0),
        notificationsOpen: () => {
            try {
                // eslint-disable-next-line @typescript-eslint/no-require-imports
                return (require('./userNotifications-handler') as typeof import('./userNotifications-handler')).currentUserRows().filter((r) => r.state === 'open').length;
            } catch { return 0; }
        },
        relay: {
            target: (windowId) => relayTargetOf(windowId),
            connect: (channel, target, openFrame) => relayPageChannel(channel, target, openFrame, opts.log),
        },
        ...(opts.log ? { log: opts.log } : {}),
        ...(opts.stopRemoteControl ? { stopRemoteControl: opts.stopRemoteControl } : {}),
    });
    setRemoteServerHooks({ bridge });
    context.subscriptions.push({ dispose: () => { bridge.disposeAll(); setRemoteServerHooks({ bridge: null }); } });
    return bridge;
}
