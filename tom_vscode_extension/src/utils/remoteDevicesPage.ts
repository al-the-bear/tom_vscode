/**
 * The remote control from the remote (the idea remote_control, part-settings; Decisions DP-part-settings-2): the
 * Devices page — the paired devices, the device itself marked, each with Revoke — and "Stop the remote control" in every
 * remote page's menu, which turns it off for every device until it is started at the desk. Nothing on the remote starts
 * it or pairs a device.
 *
 * Pure: the rows, the confirmations and the names the page, the header bar and the bridge share. No `fs`, no `vscode`.
 */

import type { PageConfirmRequest } from './pageHost';

/** The panel id of the Devices page (machine-wide, `/w/all/remoteDevices`). */
export const REMOTE_DEVICES_PANEL = 'remoteDevices';

/** The messages the Devices page sends. */
export const REMOTE_DEVICES_MESSAGES: readonly string[] = ['ready', 'revokeDevice'];

/** The message the header bar's menu sends from any page; the bridge handles it, never a page's session. */
export const REMOTE_STOP_MESSAGE = 'remoteStop';

/** What this module reads of a stored device. */
export interface RemoteDeviceLike {
    id: string;
    name: string;
    pairedAt: string;
    lastSeen: string;
    lastAddress: string;
    revoked?: boolean;
}

/** One row of the Devices page. */
export interface RemoteDeviceRow {
    id: string;
    name: string;
    pairedAt: string;
    lastSeen: string;
    lastAddress: string;
    /** The device the page is shown on. */
    self: boolean;
}

/** What the Devices page shows. */
export interface RemoteDevicesModel {
    devices: RemoteDeviceRow[];
    note: string;
}

/** The note under the list: what the page can and cannot do. */
export const REMOTE_DEVICES_NOTE = 'Pairing a device and starting the remote control happen at the desk (the Status Page\'s remote control card).';

/** The page's model: the devices not revoked, this one first, then the most recently seen. */
export function remoteDevicesModel(devices: readonly RemoteDeviceLike[], ownDeviceId: string): RemoteDevicesModel {
    const rows = devices.filter((d) => !d.revoked).map((d): RemoteDeviceRow => ({
        id: d.id, name: d.name, pairedAt: d.pairedAt, lastSeen: d.lastSeen, lastAddress: d.lastAddress, self: d.id === ownDeviceId,
    }));
    rows.sort((a, b) => Number(b.self) - Number(a.self) || b.lastSeen.localeCompare(a.lastSeen) || a.name.localeCompare(b.name));
    return { devices: rows, note: REMOTE_DEVICES_NOTE };
}

/** The confirmation before revoking `device` (the device the page is on says that this page closes too). */
export function revokeDeviceConfirm(device: Pick<RemoteDeviceRow, 'name' | 'self'>): PageConfirmRequest {
    return {
        title: `Revoke ${device.name}?`,
        text: device.self
            ? 'This is the device you are using: its pages close at once, and it must be paired again at the desk.'
            : 'Its open pages close at once; the next request from it gets the pairing page.',
        confirmLabel: 'Revoke',
    };
}

/** The confirmation before stopping the remote control from a remote page. */
export function remoteStopConfirm(): PageConfirmRequest {
    return {
        title: 'Stop the remote control?',
        text: 'It ends access for every device, this one included, until it is started again at the desk. Nothing on the remote can start it.',
        confirmLabel: 'Stop',
    };
}
