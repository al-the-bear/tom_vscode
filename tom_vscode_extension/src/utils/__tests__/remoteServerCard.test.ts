/**
 * The remote control card (src/utils/remoteServerCard.ts).
 *
 *   RSC-1 the state lines: off, on without a master, not the master (running / not running / window closed), another
 *         window of the master quest serves, running, partly running (a port in use), openssl missing (HTTPS off),
 *         master not running with its note
 *   RSC-2 the buttons: Start / Stop / Restart and the certificate renewal only in the master quest's window, Make this
 *         quest the master only elsewhere, Rename and Revoke everywhere; pending pairings only in the master
 *   RSC-3 the URLs with Copy and a QR code, Open on this machine for the localhost URL, the authority's install URL
 *         (port + 1) with its QR code (larger on request), the URLs of the master shown in another window
 *   RSC-4 devices: with their times and address, folded beyond five, subscriptions under their device with their switch
 *         and test push; a device name with markup escaped
 *   RSC-5 push: "Push is off: set a contact address", the push key, the subscription count, Renew push key; the
 *         authority (fingerprint, constraints) or its error; the settings form with the current values (the event kinds
 *         among them), the port remembered for the warning, the quests to choose from
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { buildRemoteServerCardModel, escapeHtml, renderRemoteServerCard, type RemoteCardInput } from '../remoteServerCard.js';
import { REMOTE_CONTROL_DEFAULTS } from '../remoteControlSettings.js';
import type { ResolvedRemoteControlSettings } from '../sendToChatConfig.js';

const NOW = new Date().toISOString();
const settingsOf = (over: Partial<ResolvedRemoteControlSettings> = {}): ResolvedRemoteControlSettings => ({ ...JSON.parse(JSON.stringify(REMOTE_CONTROL_DEFAULTS)), enabled: true, masterQuest: 'al_the_bear', push: { enabled: true, contact: 'me@example.org', events: { ...REMOTE_CONTROL_DEFAULTS.push.events } }, ...over });
const URLS = ['http://localhost:19400/', 'https://192.168.68.52:19400/', 'http://192.168.68.52:19401/ca.crt'];
const base = (over: Partial<RemoteCardInput> = {}): RemoteCardInput => ({
    ownWindowId: 'w1',
    ownQuest: 'al_the_bear',
    settings: settingsOf(),
    lock: { windowId: 'w1', pid: 1, quest: 'al_the_bear', heartbeat: NOW, live: true },
    status: { running: true, urls: URLS, problems: [] },
    devices: [],
    authority: { subject: 'CN=Tom AI Remote, O=Tom AI', fingerprint256: 'AB:CD', validTo: 'Dec 18 2046' },
    quests: ['al_the_bear', 'vscode_extension'],
    ...over,
});
const card = (over: Partial<RemoteCardInput> = {}) => {
    const model = buildRemoteServerCardModel(base(over));
    return { model, html: renderRemoteServerCard(model) };
};
const actions = (html: string): string[] => [...html.matchAll(/data-status-action="([^"]+)"/g)].map((m) => m[1]);

describe('the remote control card', () => {
    test('RSC-1: the state lines', () => {
        assert.deepEqual([card({ settings: settingsOf({ enabled: false }) }).model.state, card({ settings: settingsOf({ enabled: false }) }).model.stateText], ['off', 'Off']);
        assert.equal(card({ settings: settingsOf({ masterQuest: undefined }) }).model.stateText, 'On, but no master quest is set');
        const elsewhere = (over: Partial<RemoteCardInput>) => card({ ownWindowId: 'w2', ownQuest: 'vscode_extension', status: { running: false, urls: [], problems: [] }, ...over }).model;
        assert.equal(elsewhere({ masterRemote: { running: true, urls: URLS } }).stateText, 'Not the master: the master is al_the_bear, running');
        assert.equal(elsewhere({ masterRemote: { running: false, urls: [], problem: 'port 19400 on 192.168.68.52 is in use' } }).stateText, 'Not the master: the master is al_the_bear, not running');
        assert.deepEqual(elsewhere({ masterRemote: { running: false, urls: [], problem: 'port 19400 on 192.168.68.52 is in use' } }).problems, ['port 19400 on 192.168.68.52 is in use'], 'the master\'s problem shown');
        assert.equal(elsewhere({ lock: undefined }).stateText, 'Not the master: the master is al_the_bear, its window is closed');
        assert.equal(elsewhere({ lock: { windowId: 'w1', pid: 1, quest: 'al_the_bear', heartbeat: NOW, live: false } }).master?.up, 'closed', 'a stale lock');
        const twice = card({ ownWindowId: 'w3', status: { running: false, urls: [], problems: [] }, lock: { windowId: 'w1', pid: 1, quest: 'al_the_bear', heartbeat: NOW, live: true } }).model;
        assert.deepEqual([twice.state, twice.stateText, twice.badge], ['otherWindow', 'Master, but another window of this quest serves', 'warning']);
        assert.deepEqual([card().model.state, card().model.stateText, card().model.badge], ['running', 'Running', 'running']);
        const busy = card({ status: { running: true, urls: URLS.slice(0, 1), problems: ['port 19400 on 192.168.68.52 is in use'] } });
        assert.deepEqual([busy.model.state, busy.model.stateText, busy.model.badge], ['partly', 'Partly running', 'warning']);
        assert.match(busy.html, /<li>port 19400 on 192\.168\.68\.52 is in use<\/li>/);
        const noOpenssl = card({ status: { running: true, urls: URLS.slice(0, 1), problems: ['HTTPS off: openssl is not on the PATH: install openssl (HTTPS stays off, localhost still serves)'] } });
        assert.equal(noOpenssl.model.state, 'partly');
        assert.match(noOpenssl.html, /HTTPS off: openssl is not on the PATH: install openssl/);
        assert.equal(noOpenssl.model.authorityInstalls, undefined, 'no network address: no install URL');
        assert.match(noOpenssl.html, /The install address appears when the master serves a network address/);
        const stopped = card({ status: { running: false, urls: [], problems: [], note: 'the master runs in another window (window w9, process 4)' }, lock: undefined }).model;
        assert.deepEqual([stopped.state, stopped.problems], ['stopped', ['the master runs in another window (window w9, process 4)']]);
        assert.deepEqual(card({ settingProblems: [{ key: 'remoteControl.port', message: 'is 80, not a port from 1024 to 65534' }] }).model.problems, ['remoteControl.port is 80, not a port from 1024 to 65534']);
    });

    test('RSC-2: the buttons', () => {
        const master = actions(card().html);
        for (const a of ['startRemoteServer', 'stopRemoteServer', 'restartRemoteServer', 'renewRemoteCertificate', 'saveRemoteAuthorityCertificate', 'saveRemoteControl']) { assert.ok(master.includes(a), a); }
        assert.ok(!master.includes('makeRemoteMaster'));
        const other = card({ ownWindowId: 'w2', ownQuest: 'vscode_extension', status: { running: false, urls: [], problems: [] }, pending: [{ id: 'p1', name: 'Phone', address: '10.8.0.9', code: '482913' }] });
        const otherActions = actions(other.html);
        for (const a of ['startRemoteServer', 'stopRemoteServer', 'restartRemoteServer', 'renewRemoteCertificate', 'allowRemotePairing']) { assert.ok(!otherActions.includes(a), `${a} only in the master`); }
        assert.ok(otherActions.includes('makeRemoteMaster'));
        assert.equal(card({ ownQuest: 'default', ownWindowId: 'w2' }).model.canBecomeMaster, false, 'a window without a quest cannot be the master');
        const withPending = card({ pending: [{ id: 'p1', name: 'Phone', address: '10.8.0.9', code: '482913' }] }).html;
        assert.match(withPending, /Phone from 10\.8\.0\.9 — code <strong>482 913<\/strong>/);
        assert.match(withPending, /data-status-action="allowRemotePairing" data-remote-pairing="p1"/);
        assert.match(withPending, /data-status-action="denyRemotePairing" data-remote-pairing="p1"/);
    });

    test('RSC-3: the URLs and QR codes', () => {
        const { model, html } = card();
        assert.deepEqual(model.urls, [{ url: 'http://localhost:19400/', local: true }, { url: 'https://192.168.68.52:19400/', local: false }]);
        assert.deepEqual(model.authorityInstalls, [{ profileUrl: 'http://192.168.68.52:19401/ca.mobileconfig', certUrl: 'http://192.168.68.52:19401/ca.crt' }]);
        assert.match(html, /data-status-action="copyRemoteUrl" data-remote-url="https:\/\/192\.168\.68\.52:19400\/"/);
        assert.equal((html.match(/<svg /g) ?? []).length, 3, 'a QR code per URL and the authority\'s');
        assert.ok(actions(html).includes('openRemoteStartPage'));
        assert.match(html, /aria-label="QR code that installs the certificate authority \(http:\/\/192\.168\.68\.52:19401\/ca\.mobileconfig\)"/, 'the QR code is the iPhone profile');
        assert.match(html, /open it in <b>Safari<\/b>/, 'the card says to open it in Safari');
        // One install entry, and one QR code, per network address (the LAN and the VPN).
        const both = card({ status: { running: true, urls: [...URLS, 'https://10.8.0.7:19400/', 'http://10.8.0.7:19401/ca.crt'], problems: [] } });
        assert.deepEqual(both.model.authorityInstalls!.map((i) => i.profileUrl), ['http://192.168.68.52:19401/ca.mobileconfig', 'http://10.8.0.7:19401/ca.mobileconfig']);
        assert.equal((both.html.match(/aria-label="QR code that installs the certificate authority/g) ?? []).length, 2);
        assert.match(card({ showAuthorityQr: true }).html, /sp-remote-qr sp-remote-qr-large/);
        const other = card({ ownWindowId: 'w2', ownQuest: 'vscode_extension', status: { running: false, urls: [], problems: [] }, masterRemote: { running: true, urls: URLS } }).model;
        assert.equal(other.urls.length, 2, 'the master\'s URLs in another window');
        assert.ok(!actions(card({ status: { running: true, urls: ['https://10.8.0.7:19400/'], problems: [] } }).html).includes('openRemoteStartPage'), 'no localhost URL: no Open on this machine');
    });

    test('RSC-4: devices', () => {
        const devices = Array.from({ length: 6 }, (_, i) => ({ id: `d${i}`, name: i === 0 ? '<img src=x onerror=alert(1)>' : `Phone ${i}`, lastAddress: '10.8.0.9', pairedAt: '2026-12-20T10:00:00.000Z', lastSeen: '2026-12-26T09:30:00.000Z' }));
        const { model, html } = card({ devices, push: { subscriptions: [{ id: 's1', deviceId: 'd1', enabled: true, lastDelivery: '2026-12-26T09:00:00.000Z', endpointHost: 'web.push.apple.com', lastResult: 'sent' }, { id: 's2', deviceId: 'd2', enabled: false, endpointHost: 'fcm.googleapis.com' }] } });
        assert.equal(model.devicesFolded, true, 'more than five fold');
        assert.ok(!html.includes('<img src=x'), 'markup escaped');
        assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
        assert.match(html, /Paired 2026-12-20 10:00, last seen 2026-12-26 09:30 from 10\.8\.0\.9/);
        assert.match(html, /Push to web\.push\.apple\.com: <strong>on<\/strong>, last delivery 2026-12-26 09:00 \(sent\)/);
        // Each subscription: its switch and a test push (part-notifications).
        assert.match(html, /data-status-action="setRemotePushEnabled" data-remote-subscription="s1" data-remote-push-on="false"[^>]*>Switch off</);
        assert.match(html, /data-status-action="setRemotePushEnabled" data-remote-subscription="s2" data-remote-push-on="true"[^>]*>Switch on</);
        assert.match(html, /data-status-action="sendRemoteTestPush" data-remote-subscription="s1">Send test push</);
        assert.match(html, /No push: turn notifications on in the remote app on this device/, 'a device without a subscription');
        assert.match(html, /data-status-action="renameRemoteDevice" data-remote-device="d3"/);
        assert.match(html, /data-status-action="revokeRemoteDevice" data-remote-device="d3"/);
        assert.ok(!html.includes('<details class="sp-remote-device" open>'));
        const few = card({ devices: devices.slice(1, 3) });
        assert.equal(few.model.devicesFolded, false);
        assert.match(few.html, /<details class="sp-remote-device" open>/);
        assert.match(card({ ownWindowId: 'w2', ownQuest: 'vscode_extension', devices: devices.slice(1, 2) }).html, /revokeRemoteDevice/, 'Revoke in every window');
        assert.equal(escapeHtml('<"&\'>'), '&lt;&quot;&amp;&#39;&gt;');
    });

    test('RSC-5: push, the authority, the form', () => {
        const noContact = card({ settings: settingsOf({ push: { enabled: true, events: { ...REMOTE_CONTROL_DEFAULTS.push.events } } }) });
        assert.equal(noContact.model.pushNote, 'Push is off: set a contact address');
        assert.match(noContact.html, /Push is off: set a contact address/);
        assert.equal(card().model.pushNote, undefined);
        const { html } = card();
        assert.match(html, /SHA-256 <code class="sp-remote-fingerprint">AB:CD<\/code>/);
        assert.match(html, /name-constrained to the private ranges 10\.0\.0\.0\/8, 172\.16\.0\.0\/12, 192\.168\.0\.0\/16, 127\.0\.0\.0\/8 and localhost/);
        assert.match(card({ authority: { error: 'the certificate authority /x/ca.crt cannot be read' } }).html, /cannot be read/);
        assert.match(html, /data-remote-form data-remote-port="19400"/);
        assert.match(html, /<input type="checkbox" data-remote-field="enabled" checked>/);
        assert.match(html, /<option value="al_the_bear" selected>al_the_bear<\/option>/);
        assert.match(html, /<option value="vscode_extension">vscode_extension<\/option>/);
        assert.match(html, /data-remote-field="lanRanges" value="192\.168\.0\.0\/16, 172\.16\.0\.0\/12, 10\.0\.0\.0\/8"/);
        assert.match(html, /data-remote-field="push\.events\.runFinished">/, 'an event kind off');
        assert.match(html, /data-remote-field="push\.events\.question" checked>/);
        assert.match(html, /Saved to the user-global file only/);
        assert.match(html, /data-section="remoteControl"/);
        // The push part: the key, the count, Renew push key.
        const push = card({ push: { subscriptions: [], keyState: 'Push key ready (BPxyz…).' } }).html;
        assert.match(push, /Push key ready \(BPxyz…\)\./);
        assert.match(push, /0 subscriptions; a device name's second subscription starts switched off/);
        assert.match(push, /data-status-action="renewRemotePushKey"/);
        assert.doesNotMatch(card().html, /renewRemotePushKey/, 'no push store read: no push buttons');
    });
});
