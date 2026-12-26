/**
 * The remote control card on the Status Page (src/handlers/statusPage-handler.ts with utils/remoteServerCard.ts), on
 * the vscode stub with a sandbox home (the user-global file, `~/.tom/remote/`) and a workspace root file.
 *
 *   RSPC-1 the Status Page shows the card (every window: no server runs here); the ignored `remoteControl` keys of
 *          the root's file listed under Configuration Errors
 *   RSPC-2 `saveRemoteControl` writes the user-global layer only (the root's file unchanged); an invalid form is
 *          refused with its problems and writes nothing; a port change waits for its warning (cancelled: nothing)
 *   RSPC-3 `makeRemoteMaster` writes `masterQuest` after its confirmation
 *   RSPC-4 devices renamed and revoked from a window that is not the master (the store is the machine's file)
 *   RSPC-5 the page's listeners: Save posts every form field by its dotted name; a device's, a URL's buttons carry
 *          their ids; a subscription's switch carries its id and the new state
 *   RSPC-6 push (part-notifications): the card lists a device's subscriptions with their switch and test push; the
 *          switch writes the machine's file from any window; a test push from a window that is not the master goes to
 *          the master as the window request `remoteTestPush`; Renew push key (confirmed) makes a new key and deletes every
 *          subscription
 */

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/naming-convention -- the stub; the form's dotted field names */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from 'yaml';

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'remote-card-')));
const HOME = path.join(SANDBOX, 'home');
const WS = path.join(SANDBOX, 'ws');
fs.mkdirSync(path.join(HOME, '.tom', 'vscode'), { recursive: true });
fs.mkdirSync(path.join(WS, '.tom'), { recursive: true });
fs.mkdirSync(path.join(WS, '_ai', 'quests', 'vscode_extension'), { recursive: true });
const ROOT_FILE = path.join(WS, '.tom', 'tom_vscode_extension.json');
fs.writeFileSync(ROOT_FILE, `${JSON.stringify({ remoteControl: { port: 19555 } }, null, 2)}\n`);
const USER_FILE = path.join(HOME, '.tom', 'vscode', 'tom_vscode_extension.user.yaml');
fs.writeFileSync(USER_FILE, 'remoteControl:\n  enabled: true\n  masterQuest: al_the_bear\n  port: 19400\n');
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const vs = installVscodeStub({ workspaceFolders: [WS] });
(vs.stub as any).workspace.workspaceFile = { fsPath: path.join(WS, 'vscode_extension.code-workspace'), scheme: 'file' };
const win = vs.stub.window as any;

import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { TrailService } from '../../services/trailService.js';
import { setExtensionPath } from '../handler_shared.js';
import { gatherStatusData, getEmbeddedStatusHtml, getStatusPanelListenersScript, handleStatusAction } from '../statusPage-handler.js';
import { JSDOM } from 'jsdom';
import { RemoteDeviceStore } from '../../services/remoteDeviceStore.js';
import { RemotePushStore } from '../../services/remotePushStore.js';
import { loadOrCreateVapidKeys, readVapidPublicKey } from '../../services/remotePushSender.js';
import { RemoteMasterLock } from '../../services/remoteMasterLock.js';
import { configureWindowRequests, takeWindowRequests } from '../../services/windowRequests.js';

setExtensionPath(path.join(__dirname, '..', '..', '..'));
TomAiConfiguration.init({} as never);
TrailService.init({} as never);

const userSection = (): any => (parse(fs.readFileSync(USER_FILE, 'utf8')) ?? {}).remoteControl;
/** Answer the next modal warning with `answer`; the asked texts are collected. */
function answerWarnings(answer: string | undefined): string[] {
    const asked: string[] = [];
    win.showWarningMessage = async (text: string) => { asked.push(text); return answer; };
    return asked;
}
const errors: string[] = [];
win.showErrorMessage = async (text: string) => { errors.push(text); return undefined; };
const FIELDS = { enabled: true, startOnStartup: true, masterQuest: 'al_the_bear', port: '19400', localNetwork: false, lanRanges: '192.168.0.0/16', vpnRanges: '10.8.0.0/16', 'push.enabled': true, 'push.contact': 'me@example.org', 'push.events.runFinished': true };

describe('the remote control card on the Status Page', () => {
    test('RSPC-1: the card and the ignored keys', async () => {
        TomAiConfiguration.instance.reload();
        const status = await gatherStatusData();
        assert.equal(status.remoteControl?.state, 'notMaster', 'this window\'s quest is not the master');
        const html = getEmbeddedStatusHtml(status);
        assert.match(html, /data-section="remoteControl" data-remote-card/);
        assert.match(html, /Not the master: the master is al_the_bear, its window is closed/);
        assert.ok(status.configErrors.includes('remoteControl.port in the root\'s file is ignored: the remote control is set up in the user-global file only'));
    });

    test('RSPC-2: saving the settings', async () => {
        const rootBefore = fs.readFileSync(ROOT_FILE, 'utf8');
        await handleStatusAction('saveRemoteControl', { fields: FIELDS });
        assert.deepEqual(userSection(), {
            enabled: true, startOnStartup: true, localNetwork: false, masterQuest: 'al_the_bear', port: 19400,
            lanRanges: ['192.168.0.0/16'], vpnRanges: ['10.8.0.0/16'], push: { enabled: true, contact: 'me@example.org', events: { runFinished: true } },
        });
        assert.equal(fs.readFileSync(ROOT_FILE, 'utf8'), rootBefore, 'the root\'s file is not written');
        const before = fs.readFileSync(USER_FILE, 'utf8');
        await handleStatusAction('saveRemoteControl', { fields: { ...FIELDS, port: '80' } });
        assert.match(errors.at(-1) ?? '', /^Remote control settings not saved: remoteControl\.port is 80/);
        assert.equal(fs.readFileSync(USER_FILE, 'utf8'), before, 'nothing written');
        const asked = answerWarnings(undefined);
        await handleStatusAction('saveRemoteControl', { fields: { ...FIELDS, port: '19500' } });
        assert.match(asked[0], /^Change the remote control's port from 19400 to 19500\?/);
        assert.equal(userSection().port, 19400, 'cancelled: the port kept');
        answerWarnings('Change the port');
        await handleStatusAction('saveRemoteControl', { fields: { ...FIELDS, port: '19500' } });
        assert.equal(userSection().port, 19500);
    });

    test('RSPC-3: Make this quest the master', async () => {
        const asked = answerWarnings('Make it the master');
        await handleStatusAction('makeRemoteMaster', {});
        assert.match(asked[0], /^Make vscode_extension the remote control's master quest\?/);
        assert.equal(userSection().masterQuest, 'vscode_extension');
    });

    test('RSPC-4: rename and revoke from any window', async () => {
        const store = new RemoteDeviceStore();
        const { device } = store.pair({ name: 'Phone', address: '10.8.0.9' });
        await handleStatusAction('renameRemoteDevice', { deviceId: device.id, name: 'Kitchen iPad' });
        assert.equal(store.get(device.id)?.name, 'Kitchen iPad');
        const html = getEmbeddedStatusHtml(await gatherStatusData());
        assert.match(html, new RegExp(`data-status-action="revokeRemoteDevice" data-remote-device="${device.id}"`));
        answerWarnings(undefined);
        await handleStatusAction('revokeRemoteDevice', { deviceId: device.id });
        assert.ok(store.get(device.id), 'not confirmed: kept');
        const asked = answerWarnings('Revoke');
        await handleStatusAction('revokeRemoteDevice', { deviceId: device.id });
        assert.equal(asked[0], 'Revoke Kitchen iPad?');
        assert.equal(store.get(device.id), undefined, 'revoked');
    });

    test('RSPC-6: push on the card', async () => {
        const devices = new RemoteDeviceStore();
        const { device } = devices.pair({ name: 'iPhone', address: '10.8.0.7' });
        const push = new RemotePushStore();
        const sub = push.add({ deviceId: device.id, deviceName: 'iPhone', origin: 'https://10.8.0.1:19400', endpoint: 'https://web.push.apple.com/s1', keys: { p256dh: 'P', auth: 'A' } });
        let html = getEmbeddedStatusHtml(await gatherStatusData());
        assert.match(html, /Push to web\.push\.apple\.com: <strong>on<\/strong>/);
        assert.match(html, new RegExp(`data-status-action="sendRemoteTestPush" data-remote-subscription="${sub.id}"`));
        assert.match(html, /No push key yet: it is made when the first device turns notifications on\./);
        await handleStatusAction('setRemotePushEnabled', { subscriptionId: sub.id, on: false });
        assert.equal(new RemotePushStore().get(sub.id)?.push, false, 'switched off in the machine\'s file');
        html = getEmbeddedStatusHtml(await gatherStatusData());
        assert.match(html, new RegExp(`data-remote-subscription="${sub.id}" data-remote-push-on="true"`));
        // A test push from this window (not the master): the master sends it.
        const lock = new RemoteMasterLock();
        lock.take({ windowId: 'masterW', pid: process.pid, quest: 'al_the_bear' });
        const requests = path.join(SANDBOX, 'windows');
        configureWindowRequests(requests, 'thisW');
        await handleStatusAction('sendRemoteTestPush', { subscriptionId: sub.id });
        configureWindowRequests(requests, 'masterW');
        const asked: string[] = [];
        assert.equal(takeWindowRequests({ answerAsk: () => false, resumeRun: () => false, remoteTestPush: (id) => { asked.push(id); return { ok: true }; } }), 1);
        assert.deepEqual(asked, [sub.id]);
        configureWindowRequests(undefined, undefined);
        lock.release({ windowId: 'masterW', pid: process.pid });
        // Renew push key: confirmed, a new key and no subscription left.
        const before = loadOrCreateVapidKeys().publicKey;
        answerWarnings(undefined);
        await handleStatusAction('renewRemotePushKey', {});
        assert.equal(new RemotePushStore().list().length, 1, 'not confirmed: nothing changes');
        const asked2 = answerWarnings('Renew push key');
        await handleStatusAction('renewRemotePushKey', {});
        assert.equal(asked2[0], 'Renew the push key?');
        assert.notEqual(readVapidPublicKey(), before);
        assert.deepEqual(new RemotePushStore().list(), []);
        devices.revoke(device.id);
    });

    test('RSPC-5: the page\'s listeners', async (t) => {
        const store = new RemoteDeviceStore();
        const { device } = store.pair({ name: 'Tablet', address: '10.8.0.5' });
        const dom = new JSDOM(`<body>${getEmbeddedStatusHtml(await gatherStatusData())}</body>`, { runScripts: 'outside-only' });
        const w = dom.window as any;
        t.after(() => w.close());
        const posted: any[] = [];
        w.vscode = { postMessage: (m: any) => posted.push(JSON.parse(JSON.stringify(m))) };
        w.eval(getStatusPanelListenersScript());
        w.eval('attachStatusPanelListeners()');
        const doc = w.document;
        const card = doc.querySelector('[data-remote-card]');
        card.querySelector('[data-remote-field="port"]').value = '19600';
        card.querySelector('[data-remote-field="push.events.answer"]').checked = true;
        card.querySelector('[data-status-action="saveRemoteControl"]').click();
        const save = posted.pop();
        assert.equal(save.action, 'saveRemoteControl');
        assert.equal(save.fields.port, '19600');
        assert.equal(save.fields['push.events.answer'], true);
        assert.equal(save.fields.enabled, true);
        assert.equal(typeof save.fields['push.contact'], 'string');
        card.querySelector(`[data-status-action="renameRemoteDevice"][data-remote-device="${device.id}"]`).click();
        assert.deepEqual(posted.pop(), { type: 'statusAction', action: 'renameRemoteDevice', deviceId: device.id });
        // A subscription's switch: its id and the new state.
        const fake = doc.createElement('button');
        fake.setAttribute('data-status-action', 'setRemotePushEnabled');
        fake.setAttribute('data-remote-subscription', 's9');
        fake.setAttribute('data-remote-push-on', 'false');
        card.appendChild(fake);
        w.eval('attachStatusPanelListeners()');
        fake.click();
        assert.deepEqual(posted.pop(), { type: 'statusAction', action: 'setRemotePushEnabled', subscriptionId: 's9', on: false });
        store.revoke(device.id);
    });
});
