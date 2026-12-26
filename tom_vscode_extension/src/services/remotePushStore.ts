/**
 * The remote control's push subscriptions (the idea remote_control, part-notifications, Push notifications):
 * `~/.tom/remote/subscriptions.json` — `{version: 1, subscriptions: [{id, deviceId, deviceName, origin, endpoint,
 * keys: {p256dh, auth}, createdAt, push, lastSentAt?, lastResult?, failures}]}`. One file of the machine, read and
 * written by every window (a window that is not the master switches a subscription here directly).
 *
 * - {@link RemotePushStore.add}: a subscription from a device; the same endpoint again replaces the earlier one (its id
 *   and switch kept). A device name's second subscription starts switched off (Decisions DP-part-notifications-4: an
 *   iPhone pairing over the LAN and the VPN address is two devices of one name, each address its own installed app).
 * - {@link RemotePushStore.setPush}: the push switch per subscription.
 * - {@link RemotePushStore.deleteByDevice} (a revoked device), {@link RemotePushStore.deleteByEndpoint} (the push
 *   service answered 404 / 410, the page unsubscribed), {@link RemotePushStore.clear} (a renewed push key).
 * - {@link RemotePushStore.recordDelivery}: the last delivery's time and result, the failures in a row.
 *
 * Writes are atomic (`.tmp` + rename) into a `0700` folder, the file `0600`; every change re-reads the file first. A
 * damaged file reads as no subscriptions, with a warning, and is kept beside before the next write. Vscode-free.
 * Tested in `__tests__/remotePushStore.test.ts`.
 */

import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

import { remoteFolder } from './remoteMasterLock';

export const REMOTE_SUBSCRIPTIONS_FILE = 'subscriptions.json';

/** A push subscription of a paired device. */
export interface RemotePushSubscription {
    id: string;
    deviceId: string;
    /** The device's name when it subscribed (the second subscription of a name starts off). */
    deviceName: string;
    /** The page origin that subscribed (the address the device paired over). */
    origin: string;
    /** The push service's URL for this subscription. */
    endpoint: string;
    /** The device's public key (P-256, base64url) and its auth secret (16 bytes, base64url). */
    keys: { p256dh: string; auth: string };
    createdAt: string;
    /** The push switch of this subscription (the Status Page). */
    push: boolean;
    lastSentAt?: string;
    /** The last delivery's result: `sent`, `gone`, `retrying: …`, `failed: …`. */
    lastResult?: string;
    /** Failed deliveries in a row. */
    failures: number;
}

interface SubscriptionsFile {
    version: 1;
    subscriptions: RemotePushSubscription[];
}

/** What a device sends when it subscribes. */
export interface RemotePushSubscriptionInput {
    deviceId: string;
    deviceName: string;
    origin: string;
    endpoint: string;
    keys: { p256dh: string; auth: string };
}

function isSubscription(value: unknown): value is RemotePushSubscription {
    const s = value as Partial<RemotePushSubscription> | null;
    return !!s && typeof s === 'object' && typeof s.id === 'string' && typeof s.deviceId === 'string' && typeof s.endpoint === 'string'
        && !!s.keys && typeof s.keys.p256dh === 'string' && typeof s.keys.auth === 'string';
}

/** The subscription store in a folder (default `~/.tom/remote/`). */
export class RemotePushStore {
    readonly file: string;
    private damaged = false;

    constructor(
        readonly folder: string = remoteFolder(),
        private readonly warn: (message: string) => void = () => { /* quiet */ },
    ) {
        this.file = path.join(folder, REMOTE_SUBSCRIPTIONS_FILE);
    }

    /** Every subscription. */
    list(): RemotePushSubscription[] {
        return this.read().map((s) => ({ ...s, keys: { ...s.keys } }));
    }

    /** One subscription by id. */
    get(id: string): RemotePushSubscription | undefined {
        return this.list().find((s) => s.id === id);
    }

    /**
     * Add a subscription; one with the same endpoint is replaced (its id and switch kept). A new one starts on, unless
     * another subscription of a device of the same name exists already (it starts off). Answers the stored entry.
     */
    add(input: RemotePushSubscriptionInput, now: Date = new Date()): RemotePushSubscription {
        let stored: RemotePushSubscription | undefined;
        this.update((subs) => {
            const earlier = subs.find((s) => s.endpoint === input.endpoint);
            const sameName = subs.some((s) => s.endpoint !== input.endpoint && s.deviceName === input.deviceName);
            stored = {
                id: earlier?.id ?? crypto.randomUUID(),
                deviceId: input.deviceId,
                deviceName: input.deviceName,
                origin: input.origin,
                endpoint: input.endpoint,
                keys: { p256dh: input.keys.p256dh, auth: input.keys.auth },
                createdAt: earlier?.createdAt ?? now.toISOString(),
                push: earlier ? earlier.push : !sameName,
                failures: 0,
            };
            return [...subs.filter((s) => s.endpoint !== input.endpoint), stored];
        });
        return { ...stored!, keys: { ...stored!.keys } };
    }

    /** Switch subscription `id`'s push on or off; false when there is none. */
    setPush(id: string, on: boolean): boolean {
        let found = false;
        this.update((subs) => subs.map((s) => {
            if (s.id !== id) { return s; }
            found = true;
            return { ...s, push: on };
        }));
        return found;
    }

    /** Delete every subscription of device `deviceId` (it was revoked); answers how many. */
    deleteByDevice(deviceId: string): number {
        let n = 0;
        this.update((subs) => subs.filter((s) => {
            if (s.deviceId !== deviceId) { return true; }
            n++;
            return false;
        }));
        return n;
    }

    /** Delete the subscription of `endpoint` (gone at the push service, or unsubscribed); `deviceId`: only that device's. */
    deleteByEndpoint(endpoint: string, deviceId?: string): boolean {
        let found = false;
        this.update((subs) => subs.filter((s) => {
            if (s.endpoint !== endpoint || (deviceId !== undefined && s.deviceId !== deviceId)) { return true; }
            found = true;
            return false;
        }));
        return found;
    }

    /** Delete every subscription (the push key was renewed: none of them can be used any more); answers how many. */
    clear(): number {
        let n = 0;
        this.update((subs) => { n = subs.length; return []; });
        return n;
    }

    /** Record a delivery to subscription `id`: its time and result; `ok` resets the failures, else counts one. */
    recordDelivery(id: string, result: string, ok: boolean, now: Date = new Date()): void {
        this.update((subs) => subs.map((s) => (s.id !== id ? s : { ...s, lastSentAt: now.toISOString(), lastResult: result, failures: ok ? 0 : s.failures + 1 })));
    }

    private read(): RemotePushSubscription[] {
        let text: string;
        try { text = fs.readFileSync(this.file, 'utf8'); } catch { this.damaged = false; return []; }
        try {
            const parsed = JSON.parse(text) as Partial<SubscriptionsFile>;
            if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.subscriptions)) { throw new Error('not a version 1 subscription list'); }
            this.damaged = false;
            return parsed.subscriptions.filter(isSubscription).map((s) => ({ ...s, deviceName: s.deviceName ?? '', origin: s.origin ?? '', push: s.push !== false, failures: typeof s.failures === 'number' ? s.failures : 0 }));
        } catch (e) {
            if (!this.damaged) { this.warn(`${this.file} cannot be read (${(e as Error).message}): no push subscription until it is repaired or replaced`); }
            this.damaged = true;
            return [];
        }
    }

    private update(change: (subs: RemotePushSubscription[]) => RemotePushSubscription[]): void {
        const current = this.read();
        if (this.damaged) {
            const kept = `${this.file}.damaged-${new Date().toISOString().replace(/[:.]/g, '-')}`;
            try { fs.renameSync(this.file, kept); this.warn(`the damaged subscription list is kept as ${kept}`); } catch { /* gone meanwhile */ }
            this.damaged = false;
        }
        const next: SubscriptionsFile = { version: 1, subscriptions: change(current) };
        fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 });
        const tmp = `${this.file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
        fs.renameSync(tmp, this.file);
    }
}
