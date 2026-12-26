/**
 * Web Push to the phone (the idea remote_control, part-notifications, Push notifications): the master window follows
 * the machine's notification log and pushes each new event of a kind switched on to every subscription that is on —
 * except a device with a remote page in front (it sees the change on the page).
 *
 * - **Following the log** ({@link RemotePushService.poll}): a watcher on the log's folder plus a check every 30 s. The
 *   events written so far are taken as known when the service starts, and while this window runs no Remote Server
 *   (only the master pushes; events written while no master ran are not pushed afterwards). Events are known by id, so
 *   a cut log skips nothing and sends nothing twice.
 * - **The settings**: `remoteControl.push.enabled`, `push.events` (the kinds) and `push.contact` (the VAPID contact; no
 *   contact, no push) — utils/remotePushEvents.ts `pushAllowed`.
 * - **The push** ({@link RemotePushService.send}): one entry, or the entries of a 10 s slot as one (utils/
 *   remotePushEvents.ts), with the open count and the open tags; encrypted, signed and posted by services/
 *   remotePushSender.ts; `404`/`410` delete the subscription, every delivery is recorded on it.
 * - **The routes** ({@link RemotePushService.answer}, the server's push hook): `GET /remote/push/key` (the public key),
 *   `POST /remote/push/subscribe` (the device's cookie names the device; a device name's second subscription starts
 *   off), `POST /remote/push/unsubscribe`.
 * - **A test push** ({@link RemotePushService.testPush}): from the Status Page, here or through the window request
 *   `remoteTestPush` from another window.
 */

import * as fs from 'fs';
import type * as http from 'http';
import * as path from 'path';
import * as vscode from 'vscode';

import type { NotificationEvent } from '../utils/notificationEvents';
import type { ResolvedRemoteControlSettings } from '../utils/sendToChatConfig';
import {
    URGENT_PUSH_KINDS, PushCoalescer, combineEntries, cutPushPayload, openRowTag, pushAllowed, pushEntryOf, pushKindOf, pushPayload, type PushEntry,
} from '../utils/remotePushEvents';
import { RemotePushStore, type RemotePushSubscription } from '../services/remotePushStore';
import { deliverPush, loadOrCreateVapidKeys, pushEndpointAllowed, type PushDelivery, type PushRequest, type VapidKeys } from '../services/remotePushSender';
import type { RemotePushHook, RemoteRequestContext } from './remoteServer-handler';

/** How often the log is read besides the watcher (ms). */
export const PUSH_LOG_CHECK_MS = 30_000;
/** The largest subscribe request read (bytes). */
const MAX_BODY_BYTES = 16 * 1024;

/** What the service needs from the window. */
export interface RemotePushDeps {
    /** The notification log (services/notificationLog.ts). */
    logFile(): string | undefined;
    readEvents(file: string): NotificationEvent[];
    store: Pick<RemotePushStore, 'list' | 'get' | 'add' | 'deleteByEndpoint' | 'recordDelivery'>;
    /** The VAPID key pair (made once per machine). */
    vapid(): VapidKeys;
    settings(): Pick<ResolvedRemoteControlSettings, 'push'>;
    /** Whether this window runs the Remote Server (the master): only then is anything pushed. */
    runsHere(): boolean;
    /** The devices with a remote page in front now (the bridge). */
    devicesInFront(): Set<string>;
    /** A paired device's name. */
    deviceName(deviceId: string): string;
    /** The open asks and decisions: the count (the app badge) and their tags. */
    openState(): { open: number; openTags: string[] };
    /** Deliver one push (retries included). */
    deliver(req: PushRequest, vapid: VapidKeys): Promise<PushDelivery>;
    now(): number;
    log(line: string): void;
}

/** What a test push answered, for the Status Page. */
export type TestPushResult = { ok: true; message: string } | { ok: false; message: string };

/** The push of the master window (see the module comment). */
export class RemotePushService implements RemotePushHook {
    private readonly known = new Set<string>();
    private readonly coalescer = new PushCoalescer();
    private watcher?: fs.FSWatcher;
    private timer?: NodeJS.Timeout;
    private flushTimer?: NodeJS.Timeout;
    private started = false;

    constructor(private readonly deps: RemotePushDeps) {}

    /** Take the log's end as known and follow it. */
    start(): void {
        if (this.started) { return; }
        this.started = true;
        this.markKnown(this.read());
        const file = this.deps.logFile();
        if (file) {
            try {
                fs.mkdirSync(path.dirname(file), { recursive: true });
                this.watcher = fs.watch(path.dirname(file), (_e, name) => { if (!name || String(name) === path.basename(file)) { void this.poll(); } });
                this.watcher.on('error', () => { this.watcher?.close(); this.watcher = undefined; });
                this.watcher.unref?.();
            } catch (e) {
                this.deps.log(`push: the notification log cannot be watched (${(e as Error).message}); it is read every 30 s`);
            }
        }
        this.timer = setInterval(() => { void this.poll(); }, PUSH_LOG_CHECK_MS);
        this.timer.unref?.();
    }

    dispose(): void {
        this.watcher?.close();
        this.watcher = undefined;
        if (this.timer) { clearInterval(this.timer); this.timer = undefined; }
        if (this.flushTimer) { clearTimeout(this.flushTimer); this.flushTimer = undefined; }
        this.started = false;
    }

    private read(): NotificationEvent[] {
        const file = this.deps.logFile();
        if (!file) { return []; }
        try { return this.deps.readEvents(file); } catch { return []; }
    }

    private markKnown(events: readonly NotificationEvent[]): void {
        // Only the ids the log still holds are kept: the set does not grow without end.
        const ids = new Set(events.map((e) => e.id));
        for (const id of [...this.known]) { if (!ids.has(id)) { this.known.delete(id); } }
        for (const id of ids) { this.known.add(id); }
    }

    /** Read the log and push what is new (only while this window runs the Remote Server); answers the pushes started. */
    async poll(): Promise<number> {
        const events = this.read();
        const fresh = events.filter((e) => !this.known.has(e.id));
        this.markKnown(events);
        if (!fresh.length || !this.deps.runsHere()) { return 0; }
        const settings = this.deps.settings();
        let started = 0;
        for (const e of fresh) {
            const kind = pushKindOf(e);
            if (!kind || !pushAllowed(kind, settings)) { continue; }
            const entry = pushEntryOf(e, kind);
            const inFront = this.deps.devicesInFront();
            for (const sub of this.deps.store.list()) {
                if (!sub.push || inFront.has(sub.deviceId)) { continue; }
                const r = this.coalescer.add(sub.id, entry, this.deps.now());
                if (r.send) { void this.send(sub, r.send); started++; } else if (r.dueAt !== undefined) { this.scheduleFlush(r.dueAt); }
            }
        }
        return started;
    }

    private scheduleFlush(at: number): void {
        if (this.flushTimer) { return; }
        this.flushTimer = setTimeout(() => { this.flushTimer = undefined; void this.flush(); }, Math.max(0, at - this.deps.now()));
        this.flushTimer.unref?.();
    }

    /** Send what the 10 s slots held, when its slot has come; answers the pushes started. */
    async flush(): Promise<number> {
        let started = 0;
        const inFront = this.deps.devicesInFront();
        for (const id of this.coalescer.waiting()) {
            const entries = this.coalescer.take(id, this.deps.now());
            if (!entries.length) { continue; }
            const sub = this.deps.store.get(id);
            if (!sub) { this.coalescer.forget(id); continue; }
            if (!sub.push || inFront.has(sub.deviceId)) { continue; }
            void this.send(sub, entries);
            started++;
        }
        if (this.coalescer.waiting().length) { this.scheduleFlush(this.deps.now() + 10_000); }
        return started;
    }

    /** Push `entries` (as one) to subscription `sub`; the outcome recorded on it, a gone subscription deleted. */
    async send(sub: RemotePushSubscription, entries: readonly PushEntry[]): Promise<PushDelivery | undefined> {
        const contact = this.deps.settings().push.contact;
        if (!contact) { return undefined; }
        const entry = combineEntries(entries);
        const { open, openTags } = this.deps.openState();
        const req: PushRequest = {
            endpoint: sub.endpoint,
            keys: sub.keys,
            payload: cutPushPayload(pushPayload(entry, open, openTags)),
            contact,
            urgency: URGENT_PUSH_KINDS.includes(entry.kind) ? 'high' : 'normal',
        };
        let delivery: PushDelivery;
        try {
            delivery = await this.deps.deliver(req, this.deps.vapid());
        } catch (e) {
            delivery = { outcome: { kind: 'failed', reason: (e as Error).message }, attempts: 1 };
        }
        const o = delivery.outcome;
        if (o.kind === 'gone') {
            this.deps.store.deleteByEndpoint(sub.endpoint);
            this.coalescer.forget(sub.id);
            this.deps.log(`push: the subscription of ${sub.deviceName || sub.deviceId} is gone (${o.status}): deleted`);
        } else if (o.kind === 'sent') {
            this.deps.store.recordDelivery(sub.id, 'sent', true);
        } else {
            const reason = 'reason' in o ? o.reason : `the push service answered ${o.status}`;
            this.deps.store.recordDelivery(sub.id, `failed: ${reason}`, false);
            this.deps.log(`push to ${sub.deviceName || sub.deviceId} failed: ${reason}`);
        }
        return delivery;
    }

    /** A test push to subscription `id` (the Status Page), whatever kinds are switched on; needs a contact. */
    async testPush(id: string): Promise<TestPushResult> {
        const sub = this.deps.store.get(id);
        if (!sub) { return { ok: false, message: 'This subscription is gone.' }; }
        if (!this.deps.settings().push.contact) { return { ok: false, message: 'Set a contact address first (remoteControl.push.contact): Apple\'s push service refuses a push without one.' }; }
        const entry: PushEntry = { kind: 'message', tag: 'tom-remote-test', title: 'Test push from Tom AI', body: `Sent at ${new Date(this.deps.now()).toLocaleTimeString()} to ${sub.deviceName || 'this device'}.`, url: '/w/all/userNotifications' };
        const delivery = await this.send(sub, [entry]);
        const o = delivery?.outcome;
        if (o?.kind === 'sent') { return { ok: true, message: `Test push sent to ${sub.deviceName || sub.deviceId}.` }; }
        if (o?.kind === 'gone') { return { ok: false, message: 'The push service says this subscription is gone: it was deleted; turn notifications on again on the device.' }; }
        return { ok: false, message: `The test push failed: ${o && 'reason' in o ? o.reason : 'no answer'}` };
    }

    /** The push routes of a paired device (the server's push hook). */
    answer(req: http.IncomingMessage, res: http.ServerResponse, ctx: RemoteRequestContext & { deviceId: string }): void {
        const json = (status: number, body: unknown): void => {
            /* eslint-disable-next-line @typescript-eslint/naming-convention -- HTTP header names */
            res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify(body));
        };
        if (ctx.route.kind === 'pushKey') {
            // The open tags too: a page that opens closes the shown notifications of entries no longer open.
            try { json(200, { publicKey: this.deps.vapid().publicKey, openTags: this.deps.openState().openTags }); } catch (e) { json(500, { ok: false, error: `no push key: ${(e as Error).message}` }); }
            return;
        }
        readJsonBody(req).then((body) => {
            if (!body) { json(400, { ok: false, error: 'a JSON body is needed' }); return; }
            if (ctx.route.kind === 'pushUnsubscribe') {
                const endpoint = typeof body.endpoint === 'string' ? body.endpoint : '';
                json(200, { ok: true, removed: endpoint ? this.deps.store.deleteByEndpoint(endpoint, ctx.deviceId) : false });
                return;
            }
            const problem = subscriptionProblem(body);
            if (problem) { json(400, { ok: false, error: problem }); return; }
            const keys = body.keys as { p256dh: string; auth: string };
            const stored = this.deps.store.add({
                deviceId: ctx.deviceId,
                deviceName: this.deps.deviceName(ctx.deviceId),
                origin: typeof req.headers.origin === 'string' ? req.headers.origin : '',
                endpoint: body.endpoint as string,
                keys: { p256dh: keys.p256dh, auth: keys.auth },
            });
            this.deps.log(`push: ${stored.deviceName || stored.deviceId} subscribed (${new URL(stored.endpoint).host}, push ${stored.push ? 'on' : 'off'})`);
            json(200, { ok: true, id: stored.id, push: stored.push });
        }, () => json(400, { ok: false, error: 'the body could not be read' }));
    }
}

/** Why a subscription body is refused, or undefined. */
export function subscriptionProblem(body: Record<string, unknown>): string | undefined {
    if (typeof body.endpoint !== 'string' || !pushEndpointAllowed(body.endpoint)) { return 'endpoint: an HTTPS URL is needed'; }
    const keys = body.keys as { p256dh?: unknown; auth?: unknown } | undefined;
    if (!keys || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string') { return 'keys: p256dh and auth are needed'; }
    const p = Buffer.from(keys.p256dh, 'base64url');
    if (p.length !== 65 || p[0] !== 4) { return 'keys.p256dh: an uncompressed P-256 public key is needed'; }
    if (Buffer.from(keys.auth, 'base64url').length !== 16) { return 'keys.auth: 16 bytes are needed'; }
    return undefined;
}

/** A small JSON request body; undefined when it is not a JSON object or too large. */
function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown> | undefined> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        let size = 0;
        req.on('data', (c: Buffer) => {
            size += c.length;
            if (size > MAX_BODY_BYTES) { resolve(undefined); req.destroy(); return; }
            chunks.push(c);
        });
        req.on('end', () => {
            try {
                const v = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
                resolve(v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : undefined);
            } catch { resolve(undefined); }
        });
        req.on('error', reject);
    });
}

let activeService: RemotePushService | undefined;

/** This window's push service (the Status Page's test push). */
export function getRemotePushService(): RemotePushService | undefined {
    return activeService;
}

/** The open asks and decisions of USER NOTIFICATIONS: their count and tags. */
function liveOpenState(): { open: number; openTags: string[] } {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { currentUserRows } = require('./userNotifications-handler') as typeof import('./userNotifications-handler');
        const open = currentUserRows().filter((r) => r.state === 'open');
        return { open: open.length, openTags: open.map((r) => openRowTag(r)) };
    } catch { return { open: 0, openTags: [] }; }
}

/** The activation: the service in every window (it pushes only while this window runs the Remote Server) and the server's push hook. */
export function registerRemotePush(context: vscode.ExtensionContext, opts: {
    readSettings: () => Pick<ResolvedRemoteControlSettings, 'push'>;
    runsHere: () => boolean;
    devicesInFront: () => Set<string>;
    deviceName: (deviceId: string) => string;
    log: (line: string) => void;
}): RemotePushService {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const log = require('../services/notificationLog') as typeof import('../services/notificationLog');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const server = require('./remoteServer-handler') as typeof import('./remoteServer-handler');
    const store = new RemotePushStore(undefined, (m) => opts.log(`push: ${m}`));
    const service = new RemotePushService({
        logFile: () => log.notificationLogFile(),
        readEvents: (file) => log.readNotificationEvents(file),
        store,
        vapid: () => loadOrCreateVapidKeys(),
        settings: opts.readSettings,
        runsHere: opts.runsHere,
        devicesInFront: opts.devicesInFront,
        deviceName: opts.deviceName,
        openState: liveOpenState,
        deliver: (req, vapid) => deliverPush(req, vapid, { cut: (payload) => shorterPayload(payload) }),
        now: Date.now,
        log: opts.log,
    });
    service.start();
    activeService = service;
    server.setRemoteServerHooks({ push: service });
    context.subscriptions.push({ dispose: () => { service.dispose(); server.setRemoteServerHooks({ push: null }); if (activeService === service) { activeService = undefined; } } });
    return service;
}

/** A payload cut to half its size (a push service answered 413). */
function shorterPayload(payload: string): string {
    try {
        const p = JSON.parse(payload) as Parameters<typeof cutPushPayload>[0];
        return cutPushPayload(p, Math.max(512, Math.floor(Buffer.byteLength(payload) / 2)));
    } catch { return payload; }
}
