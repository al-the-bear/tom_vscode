/**
 * The remote control's paired devices (the idea remote_control, part-server, Pairing per device):
 * `~/.tom/remote/devices.json` — `{version: 1, devices: [{id, name, tokenHash, pairedAt, lastSeen, lastAddress,
 * revoked?}]}`. One file of the machine, read and written by every window (a window that is not the master revokes
 * and renames here directly).
 *
 * - {@link RemoteDeviceStore.pair}: a new device with a 256-bit random token; only the token's SHA-256 is stored, the
 *   token itself is answered once (the pairing sends it to the waiting page as its cookie).
 * - {@link RemoteDeviceStore.findByToken}: the device a request's token names (a revoked one never).
 * - {@link RemoteDeviceStore.touch}: "last seen" and the address, written at most once a minute.
 * - {@link RemoteDeviceStore.rename}, {@link RemoteDeviceStore.revoke} (removes the entry: the next request from it
 *   gets the pairing page).
 *
 * A device stays paired until it is revoked: no expiry, no idle limit (Decisions DP-part-server-4). Writes are
 * atomic (`.tmp` + rename) into a `0700` folder, the file `0600`; every change re-reads the file first, so two windows
 * do not undo each other's changes. A damaged file reads as no devices, with a warning, and is kept beside as
 * `devices.json.damaged-<time>` before the next write replaces it. Vscode-free. Tested in
 * `__tests__/remoteDeviceStore.test.ts`.
 */

import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

import { remoteFolder } from './remoteMasterLock';

export const REMOTE_DEVICES_FILE = 'devices.json';
/** "Last seen" is written at most this often (ms). */
export const REMOTE_TOUCH_INTERVAL_MS = 60_000;
/** The longest device name kept. */
export const REMOTE_DEVICE_NAME_MAX = 60;

/** A paired device. */
export interface RemoteDevice {
    id: string;
    name: string;
    /** `sha256:<hex>` of the token. */
    tokenHash: string;
    pairedAt: string;
    lastSeen: string;
    lastAddress: string;
    /** A revoked device a hand-edited file still lists: never authenticated. */
    revoked?: boolean;
}

interface DevicesFile {
    version: 1;
    devices: RemoteDevice[];
}

/** The stored hash of a token. */
export function hashRemoteToken(token: string): string {
    return `sha256:${crypto.createHash('sha256').update(token, 'utf8').digest('hex')}`;
}

/** A device name as stored: one line, trimmed, at most {@link REMOTE_DEVICE_NAME_MAX} characters, never empty. */
export function cleanDeviceName(name: unknown): string {
    const text = (typeof name === 'string' ? name : '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
    return text.slice(0, REMOTE_DEVICE_NAME_MAX).trim() || 'Unnamed device';
}

function isDevice(value: unknown): value is RemoteDevice {
    const d = value as Partial<RemoteDevice> | null;
    return !!d && typeof d === 'object' && typeof d.id === 'string' && typeof d.name === 'string' && typeof d.tokenHash === 'string'
        && typeof d.pairedAt === 'string' && typeof d.lastSeen === 'string' && typeof d.lastAddress === 'string';
}

/** The device store in a folder (default `~/.tom/remote/`). */
export class RemoteDeviceStore {
    readonly file: string;
    private cache: { mtimeMs: number; size: number; devices: RemoteDevice[] } | undefined;
    private damaged = false;

    constructor(
        readonly folder: string = remoteFolder(),
        private readonly warn: (message: string) => void = () => { /* quiet */ },
    ) {
        this.file = path.join(folder, REMOTE_DEVICES_FILE);
    }

    /** Every device as stored (revoked ones included). */
    list(): RemoteDevice[] {
        return this.read().map((d) => ({ ...d }));
    }

    /** One device by id. */
    get(id: string): RemoteDevice | undefined {
        const d = this.read().find((x) => x.id === id);
        return d ? { ...d } : undefined;
    }

    /** Pair a new device: its entry and its token (answered once, never stored). */
    pair(input: { name: string; address: string }, now: Date = new Date()): { device: RemoteDevice; token: string } {
        const token = crypto.randomBytes(32).toString('base64url');
        const at = now.toISOString();
        const device: RemoteDevice = {
            id: crypto.randomUUID(),
            name: cleanDeviceName(input.name),
            tokenHash: hashRemoteToken(token),
            pairedAt: at,
            lastSeen: at,
            lastAddress: input.address,
        };
        this.update((devices) => [...devices, device]);
        return { device: { ...device }, token };
    }

    /** The device a token names, or undefined (unknown, revoked, empty). */
    findByToken(token: string | undefined): RemoteDevice | undefined {
        if (!token) { return undefined; }
        const hash = hashRemoteToken(token);
        const want = Buffer.from(hash);
        const d = this.read().find((x) => {
            const have = Buffer.from(x.tokenHash);
            return have.length === want.length && crypto.timingSafeEqual(have, want);
        });
        return d && !d.revoked ? { ...d } : undefined;
    }

    /**
     * Note a request from device `id` at `address`: written only when "last seen" is a minute old or more. True when
     * it was written.
     */
    touch(id: string, address: string, now: Date = new Date()): boolean {
        const d = this.read().find((x) => x.id === id);
        if (!d) { return false; }
        const last = Date.parse(d.lastSeen);
        if (Number.isFinite(last) && now.getTime() - last < REMOTE_TOUCH_INTERVAL_MS) { return false; }
        let written = false;
        this.update((devices) => devices.map((x) => {
            if (x.id !== id) { return x; }
            written = true;
            return { ...x, lastSeen: now.toISOString(), lastAddress: address || x.lastAddress };
        }));
        return written;
    }

    /** Rename device `id`; false when there is none. */
    rename(id: string, name: string): boolean {
        let found = false;
        this.update((devices) => devices.map((x) => {
            if (x.id !== id) { return x; }
            found = true;
            return { ...x, name: cleanDeviceName(name) };
        }));
        return found;
    }

    /** Revoke device `id`: its entry is removed. False when there is none. */
    revoke(id: string): boolean {
        let found = false;
        this.update((devices) => devices.filter((x) => {
            if (x.id !== id) { return true; }
            found = true;
            return false;
        }));
        return found;
    }

    /** The file read (cached by its modification time and size); a damaged file is no devices, with a warning. */
    private read(): RemoteDevice[] {
        let stat: fs.Stats;
        try {
            stat = fs.statSync(this.file);
        } catch {
            this.cache = undefined;
            this.damaged = false;
            return [];
        }
        if (this.cache && this.cache.mtimeMs === stat.mtimeMs && this.cache.size === stat.size) { return this.cache.devices; }
        let devices: RemoteDevice[] = [];
        try {
            const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<DevicesFile>;
            if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.devices)) { throw new Error('not a version 1 device list'); }
            devices = parsed.devices.filter(isDevice);
            this.damaged = false;
        } catch (e) {
            if (!this.damaged) { this.warn(`${this.file} cannot be read (${(e as Error).message}): no device is paired until it is repaired or replaced`); }
            this.damaged = true;
        }
        this.cache = { mtimeMs: stat.mtimeMs, size: stat.size, devices };
        return devices;
    }

    /** Re-read, change, write atomically. */
    private update(change: (devices: RemoteDevice[]) => RemoteDevice[]): void {
        this.cache = undefined;
        const current = this.read();
        if (this.damaged) {
            const kept = `${this.file}.damaged-${new Date().toISOString().replace(/[:.]/g, '-')}`;
            try { fs.renameSync(this.file, kept); this.warn(`the damaged device list is kept as ${kept}`); } catch { /* gone meanwhile */ }
            this.damaged = false;
        }
        const next: DevicesFile = { version: 1, devices: change(current) };
        fs.mkdirSync(this.folder, { recursive: true, mode: 0o700 });
        const tmp = `${this.file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
        fs.renameSync(tmp, this.file);
        this.cache = undefined;
    }
}
