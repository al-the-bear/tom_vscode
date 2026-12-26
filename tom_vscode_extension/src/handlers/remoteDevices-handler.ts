/**
 * The Devices page of the remote (the idea remote_control, part-settings; Decisions DP-part-settings-2): panel
 * `remoteDevices`, scope `machine`. It lists the paired devices (name, last seen, last address, the device it is shown
 * on marked) and revokes one after a confirmation, through the device store and — when another window serves — the
 * window request `remoteRevoke` (handlers/remotePairing-handler.ts `revokeRemoteDeviceHere`). Pairing and starting stay
 * at the desk. The list is posted again when the device store changes.
 *
 * The rows and the confirmations: utils/remoteDevicesPage.ts; the page: `media/remoteDevices/`.
 */

import type * as vscode from 'vscode';

import { RemoteDeviceStore } from '../services/remoteDeviceStore';
import { remoteFolder } from '../services/remoteMasterLock';
import type { PageHost } from '../utils/pageHost';
import { REMOTE_DEVICES_MESSAGES, REMOTE_DEVICES_PANEL, remoteDevicesModel, revokeDeviceConfirm, type RemoteDeviceLike, type RemoteDevicesModel } from '../utils/remoteDevicesPage';
import { registerRemotePage, type RemotePageRegistration } from './remoteBridge-handler';
import { revokeRemoteDeviceHere } from './remotePairing-handler';
import { watchFolder } from './remoteServer-handler';

/** What a Devices page session reads and does outside itself (injected for the tests). */
export interface RemoteDevicesDeps {
    list(): RemoteDeviceLike[];
    /** Revoke a device: removed from the store, its open pages closed (here, or by the master window). */
    revoke(deviceId: string): { removed: boolean; closed: number | 'sent' | 'noMaster' };
}

/** One Devices page on a paired device (`ownDeviceId`). */
export class RemoteDevicesSession {
    constructor(private readonly host: PageHost, private readonly ownDeviceId: string, private readonly deps: RemoteDevicesDeps) {}

    /** The page's model now. */
    model(): RemoteDevicesModel {
        return remoteDevicesModel(this.deps.list(), this.ownDeviceId);
    }

    /** Post the list to the page. */
    post(): void {
        void this.host.post({ type: 'devices', model: this.model() });
    }

    async onMessage(message: Record<string, unknown> & { type: string }): Promise<void> {
        if (message.type === 'ready') { this.post(); return; }
        if (message.type !== 'revokeDevice') { return; }
        const id = typeof message.deviceId === 'string' ? message.deviceId : '';
        const row = this.model().devices.find((d) => d.id === id);
        if (!row) {
            this.host.notify('warning', 'That device is not paired any more.');
            this.post();
            return;
        }
        if (!(await this.host.confirm(revokeDeviceConfirm(row)))) { return; }
        // The device's own page closes with the revoke: what it is told comes first.
        this.host.notify('info', `${row.name} revoked.`);
        const r = this.deps.revoke(id);
        if (!r.removed) { this.host.notify('warning', `${row.name} could not be revoked.`); }
        this.post();
    }
}

/** The live store and revoke. */
const LIVE_DEVICES_DEPS: RemoteDevicesDeps = {
    list: () => new RemoteDeviceStore().list(),
    revoke: (deviceId) => revokeRemoteDeviceHere(deviceId),
};

/** The Devices page's registration (`deps` and `watch` replaced in the tests). */
export function remoteDevicesRegistration(deps: RemoteDevicesDeps = LIVE_DEVICES_DEPS, watch: (onChange: () => void) => { dispose(): void } = (onChange) => watchFolder(remoteFolder(), onChange, (name) => name === 'devices.json')): RemotePageRegistration {
    return {
        panelId: REMOTE_DEVICES_PANEL,
        scope: 'machine',
        messages: REMOTE_DEVICES_MESSAGES,
        compose: (ctx) => ({ init: { model: remoteDevicesModel(deps.list(), ctx.deviceId) } }),
        createSession(host, ctx) {
            const session = new RemoteDevicesSession(host, ctx.deviceId, deps);
            const watcher = watch(() => session.post());
            return {
                onMessage: (message) => session.onMessage(message),
                dispose: () => watcher.dispose(),
            };
        },
    };
}

/** Register the Devices page with the bridge. */
export function registerRemoteDevicesPage(context: Pick<vscode.ExtensionContext, 'subscriptions'>): void {
    context.subscriptions.push(registerRemotePage(remoteDevicesRegistration()));
}
