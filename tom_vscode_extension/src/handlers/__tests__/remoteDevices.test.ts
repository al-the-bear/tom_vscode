/**
 * The remote control from the remote (the idea remote_control, part-settings; Decisions DP-part-settings-2): the Devices
 * page (handlers/remoteDevices-handler.ts, utils/remoteDevicesPage.ts, media/remoteDevices/) and "Stop the remote
 * control" in the header bar's menu (media/remote/nav.js, the bridge's `remoteStop`), with fakes under the vscode stub;
 * the pages in JSDOM.
 *
 *   RDV-1 the model: revoked devices left out, the device itself first and marked, then the most recently seen; the
 *         confirmations (revoke, the device itself; stop: every device until the desk)
 *   RDV-2 the session: `ready` posts the list; Revoke asks the confirmation, revokes through the store, tells the page
 *         and posts the list again; declined, nothing revoked; a device no longer paired is refused
 *   RDV-3 the registration: panel, scope machine, the allow-list, the first-paint model with the device marked, the
 *         device store watched (a change posts the list) and unwatched on dispose
 *   RDV-4 the page: the cards (name, last seen and address, this device), Revoke posting `revokeDevice`, a `devices`
 *         message redrawing it
 *   RDV-5 Stop through the bridge, from a page whose allow-list does not name it: the confirmation asked, then the page
 *         told and the stop run naming the device; declined, nothing stopped; a bridge without the stop refuses it
 *   RDV-6 the header bar's menu: Devices and "Stop the remote control", the menu opening and closing, Stop posting
 *         `remoteStop`
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- the fakes */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import { RemoteDevicesSession, remoteDevicesRegistration, type RemoteDevicesDeps } from '../remoteDevices-handler.js';
import { ONLY_AT_DESK, RemoteBridge, registerRemotePage, type RemotePageRegistration } from '../remoteBridge-handler.js';
import type { RemoteLiveChannel } from '../remoteServer-handler.js';
import { REMOTE_DEVICES_NOTE, REMOTE_STOP_MESSAGE, remoteDevicesModel, remoteStopConfirm, revokeDeviceConfirm, type RemoteDeviceLike } from '../../utils/remoteDevicesPage.js';
import type { PageConfirmRequest, PageHost, PageNotifyLevel } from '../../utils/pageHost.js';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const media = (...p: string[]): string => fs.readFileSync(path.join(EXT_ROOT, 'media', ...p), 'utf8');
const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));

const DEVICES: RemoteDeviceLike[] = [
    { id: 'd2', name: 'iPad', pairedAt: '2026-12-01T10:00:00Z', lastSeen: '2026-12-20T10:00:00Z', lastAddress: '192.168.68.60' },
    { id: 'd1', name: 'iPhone', pairedAt: '2026-11-01T10:00:00Z', lastSeen: '2026-12-10T10:00:00Z', lastAddress: '10.8.0.12' },
    { id: 'd3', name: 'Laptop', pairedAt: '2026-12-02T10:00:00Z', lastSeen: '2026-12-25T10:00:00Z', lastAddress: '192.168.68.61' },
    { id: 'd4', name: 'Old', pairedAt: '2026-01-01T10:00:00Z', lastSeen: '2026-12-26T10:00:00Z', lastAddress: '', revoked: true },
];

function fakeHost(confirmAnswer = true) {
    const posted: any[] = [];
    const notes: Array<[PageNotifyLevel, string]> = [];
    const confirms: PageConfirmRequest[] = [];
    const host: PageHost = {
        origin: { kind: 'remote', deviceId: 'd1', deviceName: 'iPhone' },
        post: (m) => { posted.push(m); return true; },
        notify: (l, t) => { notes.push([l, t]); },
        pick: async () => undefined, input: async () => undefined,
        confirm: async (r) => { confirms.push(r); return confirmAnswer; },
    };
    return { host, posted, notes, confirms };
}

function fakeDeps() {
    let devices = [...DEVICES];
    const revoked: string[] = [];
    const deps: RemoteDevicesDeps = {
        list: () => devices,
        revoke: (id) => { revoked.push(id); const before = devices.length; devices = devices.filter((d) => d.id !== id); return { removed: devices.length < before, closed: 1 }; },
    };
    return { deps, revoked };
}

describe('the remote control from the remote', () => {
    test('RDV-1: the model and the confirmations', () => {
        const m = remoteDevicesModel(DEVICES, 'd1');
        assert.deepEqual(m.devices.map((d) => [d.id, d.self]), [['d1', true], ['d3', false], ['d2', false]]);
        assert.deepEqual(m.devices[0], { id: 'd1', name: 'iPhone', pairedAt: '2026-11-01T10:00:00Z', lastSeen: '2026-12-10T10:00:00Z', lastAddress: '10.8.0.12', self: true });
        assert.equal(m.note, REMOTE_DEVICES_NOTE);
        assert.match(m.note, /at the desk/);
        assert.deepEqual(revokeDeviceConfirm({ name: 'iPad', self: false }), { title: 'Revoke iPad?', text: 'Its open pages close at once; the next request from it gets the pairing page.', confirmLabel: 'Revoke' });
        assert.match(revokeDeviceConfirm({ name: 'iPhone', self: true }).text, /the device you are using/);
        const stop = remoteStopConfirm();
        assert.equal(stop.title, 'Stop the remote control?');
        assert.match(stop.text, /ends access for every device/);
        assert.match(stop.text, /until it is started again at the desk/);
        assert.equal(stop.confirmLabel, 'Stop');
    });

    test('RDV-2: the session', async () => {
        const f = fakeHost();
        const d = fakeDeps();
        const s = new RemoteDevicesSession(f.host, 'd1', d.deps);
        await s.onMessage({ type: 'ready' });
        assert.equal(f.posted[0].type, 'devices');
        assert.equal(f.posted[0].model.devices.length, 3);
        await s.onMessage({ type: 'revokeDevice', deviceId: 'd2' });
        assert.deepEqual(f.confirms, [revokeDeviceConfirm({ name: 'iPad', self: false })]);
        assert.deepEqual(d.revoked, ['d2']);
        assert.deepEqual(f.notes, [['info', 'iPad revoked.']]);
        assert.deepEqual(f.posted.at(-1).model.devices.map((x: any) => x.id), ['d1', 'd3'], 'posted again without it');
        const no = fakeHost(false);
        const nd = fakeDeps();
        await new RemoteDevicesSession(no.host, 'd1', nd.deps).onMessage({ type: 'revokeDevice', deviceId: 'd3' });
        assert.deepEqual(nd.revoked, [], 'declined: nothing revoked');
        await s.onMessage({ type: 'revokeDevice', deviceId: 'd4' });
        assert.deepEqual(f.notes.at(-1), ['warning', 'That device is not paired any more.']);
        assert.deepEqual(d.revoked, ['d2'], 'a revoked device is not revoked again');
    });

    test('RDV-3: the registration', async () => {
        const d = fakeDeps();
        let onChange: (() => void) | undefined;
        let disposed = false;
        const reg = remoteDevicesRegistration(d.deps, (fn) => { onChange = fn; return { dispose: () => { disposed = true; } }; });
        assert.equal(reg.panelId, 'remoteDevices');
        assert.equal(reg.scope, 'machine');
        assert.deepEqual(reg.messages, ['ready', 'revokeDevice']);
        const ctx = { page: { windowId: 'all', panelId: 'remoteDevices', params: {} }, deviceId: 'd3', deviceName: 'Laptop', ownWindowId: 'w1' };
        const init = reg.compose!(ctx).init as any;
        assert.deepEqual(init.model.devices.filter((x: any) => x.self).map((x: any) => x.id), ['d3']);
        const f = fakeHost();
        const session = reg.createSession(f.host, { ...ctx, act: async () => ({ state: 'done', text: '' }) });
        onChange!();
        assert.equal(f.posted.at(-1).type, 'devices', 'a store change posts the list');
        session.dispose();
        assert.equal(disposed, true);
    });

    test('RDV-4: the page', async (t) => {
        const dom = new JSDOM(media('remoteDevices', 'index.html').replace(/<script[\s\S]*?<\/script>/g, ''), { runScripts: 'outside-only' });
        const w = dom.window as any;
        t.after(() => w.close());
        const posted: any[] = [];
        w.acquireVsCodeApi = () => ({ postMessage: (m: any) => posted.push(m) });
        w.__INIT__ = { model: remoteDevicesModel(DEVICES, 'd1') };
        w.eval(media('remoteDevices', 'main.js'));
        const cards = (): any[] => [...w.document.querySelectorAll('.device-card')];
        assert.deepEqual(cards().map((c) => c.dataset.device), ['d1', 'd3', 'd2']);
        assert.equal(cards()[0].querySelector('.device-card-self').textContent, 'this device');
        assert.equal(cards()[1].querySelector('.device-card-self'), null);
        assert.match(cards()[0].textContent, /from 10\.8\.0\.12/);
        assert.equal(w.document.getElementById('deviceNote').textContent, REMOTE_DEVICES_NOTE);
        assert.ok(posted.some((m) => m.type === 'ready'));
        cards()[2].querySelector('button').click();
        assert.deepEqual(JSON.parse(JSON.stringify(posted.filter((m) => m.type === 'revokeDevice'))), [{ type: 'revokeDevice', deviceId: 'd2' }]);
        w.postMessage({ type: 'devices', model: { devices: [], note: 'n' } }, '*');
        await tick(20);
        assert.equal(cards().length, 0);
        assert.equal(w.document.querySelector('.device-list-empty').textContent, 'No device is paired.');
        assert.match(media('remoteDevices', 'index.html'), /\{\{baseUri\}\}\/main\.js/);
    });

    test('RDV-5: Stop through the bridge', async () => {
        const page: RemotePageRegistration = { panelId: 'stopTestPage', scope: 'machine', messages: ['ready'], createSession: () => ({ onMessage: () => undefined, dispose: () => undefined }) };
        const reg = registerRemotePage(page);
        const stops: string[] = [];
        const bridge = (stop?: (by: string) => Promise<void>) => new RemoteBridge({
            extensionRoot: EXT_ROOT, ownWindowId: 'w1', windows: () => [], deviceName: () => 'iPhone Safari',
            postRequest: () => undefined, readReply: () => undefined, waitingElsewhere: () => 0,
            ...(stop ? { stopRemoteControl: stop } : {}),
        });
        const channel = () => {
            const frames: any[] = [];
            let onMessage: ((m: any) => void) | undefined;
            const c: RemoteLiveChannel = {
                id: `c${Math.random()}`, deviceId: 'd1', send: (text) => { frames.push(JSON.parse(text)); }, close: () => undefined,
                onMessage: (l) => { onMessage = l; }, onClose: () => undefined,
            };
            return { c, frames, emit: (f: unknown) => onMessage?.({ deviceId: 'd1', message: JSON.stringify(f) }) };
        };
        const open = { v: 1, t: 'open', page: { windowId: 'all', panelId: 'stopTestPage', params: {} } };

        const b = bridge(async (by) => { stops.push(by); });
        const ch = channel();
        b.attach(ch.c);
        ch.emit(open);
        ch.emit({ v: 1, t: 'msg', seq: 1, message: { type: REMOTE_STOP_MESSAGE } });
        await tick(5);
        const ask = ch.frames.find((f) => f.t === 'ask');
        assert.deepEqual([ask.kind, ask.request], ['confirm', remoteStopConfirm()]);
        assert.deepEqual(stops, [], 'nothing before the confirmation');
        ch.emit({ v: 1, t: 'reply', askId: ask.askId, value: true });
        await tick(5);
        assert.deepEqual(stops, ['iPhone Safari']);
        const result = ch.frames.find((f) => f.t === 'result' && f.ref === 1);
        assert.deepEqual([result.ok, result.state], [true, 'done']);
        assert.match(result.text, /start it again at the desk/);

        const declined = channel();
        b.attach(declined.c);
        declined.emit(open);
        declined.emit({ v: 1, t: 'msg', seq: 1, message: { type: REMOTE_STOP_MESSAGE } });
        await tick(5);
        declined.emit({ v: 1, t: 'reply', askId: declined.frames.find((f) => f.t === 'ask').askId, value: false });
        await tick(5);
        assert.deepEqual(stops, ['iPhone Safari'], 'declined: not stopped again');

        const without = channel();
        const nb = bridge();
        nb.attach(without.c);
        without.emit(open);
        without.emit({ v: 1, t: 'msg', seq: 1, message: { type: REMOTE_STOP_MESSAGE } });
        await tick(5);
        assert.deepEqual(without.frames.filter((f) => f.t === 'result').map((f) => [f.ok, f.text]), [[false, ONLY_AT_DESK]]);
        b.disposeAll();
        nb.disposeAll();
        reg.dispose();
    });

    test('RDV-6: the header bar\'s menu', (t) => {
        const dom = new JSDOM('<!DOCTYPE html><body><main>page</main></body>', { runScripts: 'outside-only' });
        const w = dom.window as any;
        t.after(() => w.close());
        const posted: any[] = [];
        w.__tomVscodeApi = { postMessage: (m: any) => posted.push(m) };
        w.__TOM_REMOTE__ = { nav: { home: '/', title: 'q1', tabs: [] } };
        w.eval(media('remote', 'nav.js'));
        const menu = w.document.getElementById('tomNavMenu');
        const button = w.document.getElementById('tomNavMenuButton');
        assert.equal(menu.hidden, true);
        button.click();
        assert.equal(menu.hidden, false);
        assert.equal(button.getAttribute('aria-expanded'), 'true');
        const devices = menu.querySelector('a');
        assert.deepEqual([devices.textContent, devices.getAttribute('href')], ['Devices', '/w/all/remoteDevices']);
        const stop = w.document.getElementById('tomNavStop');
        assert.equal(stop.textContent, 'Stop the remote control');
        stop.click();
        assert.deepEqual(JSON.parse(JSON.stringify(posted)), [{ type: 'remoteStop' }]);
        assert.equal(menu.hidden, true, 'the menu closes');
        button.click();
        w.document.querySelector('main').click();
        assert.equal(menu.hidden, true, 'a click elsewhere closes it');
        assert.doesNotMatch(media('remote', 'nav.js'), /remoteStart|startRemote|\/pair/i, 'nothing on the remote starts it or pairs');
    });
});
