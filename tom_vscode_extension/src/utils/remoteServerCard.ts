/**
 * The remote control card of the Status Page (the idea remote_control, part-settings, The card): built the way
 * utils/mcpServerCard.ts builds the MCP card — a model from the settings and the runtime state
 * ({@link buildRemoteServerCardModel}), then an HTML fragment the Status Page injects ({@link renderRemoteServerCard}).
 *
 * The model reads: the resolved user-global settings and their problems, the master lock, the master window's `remote`
 * block (from its window state file), this window's controller status, the device store, the pending pairings, the
 * shipped authority, the workspace's quests and, once the push part exists, the push store. Every window shows the
 * card; Start, Stop, Restart, the pending pairings and the certificate actions only in the master quest's window;
 * Make this quest the master only elsewhere; Rename and Revoke everywhere.
 *
 * Every text that comes from a device (its name, its address) or from a file is HTML-escaped. The buttons use the
 * page's `data-status-action` wiring (media/statusPage/listeners.js), the form its `data-remote-field` controls.
 *
 * Pure and vscode-free. Tested in `__tests__/remoteServerCard.test.ts`.
 */

import { qrSvg } from './qrSvg';
import { REMOTE_PUSH_KINDS, type RemoteSettingsProblem } from './remoteControlSettings';
import type { RemotePushKind, ResolvedRemoteControlSettings } from './sendToChatConfig';

/** Devices beyond this many start folded. */
export const REMOTE_CARD_UNFOLDED_DEVICES = 5;

/** The card's state line. */
export type RemoteCardState = 'off' | 'noMaster' | 'notMaster' | 'otherWindow' | 'running' | 'partly' | 'stopped';

/** What the card is built from. */
export interface RemoteCardInput {
    ownWindowId: string;
    ownQuest?: string;
    settings: ResolvedRemoteControlSettings;
    /** The problems of the hand-edited settings. */
    settingProblems?: readonly RemoteSettingsProblem[];
    /** The master lock, with whether its holder is up. */
    lock?: { windowId: string; pid: number; quest: string; heartbeat: string; live: boolean };
    /** The master window's `remote` block, VS Code variant and workspace (its window state file). */
    masterRemote?: { running: boolean; urls: string[]; problem?: string };
    masterVariant?: string;
    /** This window's controller. */
    status: { running: boolean; urls: string[]; problems: string[]; note?: string };
    devices: ReadonlyArray<{ id: string; name: string; lastAddress: string; pairedAt: string; lastSeen: string }>;
    /** Pairings waiting for Allow or Deny (the master's broker). */
    pending?: ReadonlyArray<{ id: string; name: string; address: string; code: string }>;
    authority?: { subject: string; fingerprint256: string; validTo: string } | { error: string };
    /** The workspace's quests, for the master quest's choice. */
    quests?: readonly string[];
    /** The push store, when the push part exists. */
    push?: { subscriptions: ReadonlyArray<{ id: string; deviceId: string; enabled: boolean; lastDelivery?: string; endpointHost?: string; lastResult?: string }>; keyState?: string };
    /** Show the authority's QR code large. */
    showAuthorityQr?: boolean;
}

/** One URL of the card. */
export interface RemoteCardUrl {
    url: string;
    local: boolean;
}

/** The card model. */
export interface RemoteServerCardModel {
    state: RemoteCardState;
    stateText: string;
    badge: 'running' | 'stopped' | 'warning';
    /** This window's quest is the master quest. */
    isMasterQuest: boolean;
    /** Start / Stop / Restart / certificate actions shown. */
    masterActions: boolean;
    /** Make this quest the master shown. */
    canBecomeMaster: boolean;
    running: boolean;
    urls: RemoteCardUrl[];
    /** The plain URL that installs the authority on a phone (port + 1 of a network address). */
    /**
     * Where a phone installs the authority, one entry per served network address (the plain port + 1): the iPhone
     * profile (`/ca.mobileconfig`, the QR code) and the plain certificate (`/ca.crt`, other phones).
     */
    authorityInstalls?: Array<{ profileUrl: string; certUrl: string }>;
    problems: string[];
    master?: { quest: string; windowId?: string; variant?: string; up: 'running' | 'notRunning' | 'closed' };
    devices: Array<RemoteCardInput['devices'][number] & { subscriptions: NonNullable<RemoteCardInput['push']>['subscriptions'] }>;
    devicesFolded: boolean;
    pending: NonNullable<RemoteCardInput['pending']>;
    authority?: RemoteCardInput['authority'];
    showAuthorityQr: boolean;
    settings: ResolvedRemoteControlSettings;
    quests: string[];
    pushNote?: string;
    pushKeyState?: string;
    pushAvailable: boolean;
}

/** HTML-escape a text (device names, addresses, file values). */
export function escapeHtml(value: string): string {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** An ISO time as `YYYY-MM-DD HH:MM` (UTC), or the text as it is. */
function shortTime(iso: string | undefined): string {
    if (!iso) { return ''; }
    const t = Date.parse(iso);
    return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 16).replace('T', ' ') : iso;
}

/** Build the card model (see the module comment). */
export function buildRemoteServerCardModel(input: RemoteCardInput): RemoteServerCardModel {
    const s = input.settings;
    const isMasterQuest = !!s.masterQuest && !!input.ownQuest && s.masterQuest === input.ownQuest;
    const lockLive = !!input.lock?.live;
    const lockOurs = lockLive && input.lock!.windowId === input.ownWindowId;
    const otherServes = isMasterQuest && lockLive && !lockOurs && input.lock!.quest === s.masterQuest;
    const problems = [...input.status.problems];
    let state: RemoteCardState;
    let stateText: string;
    const master = s.masterQuest ? {
        quest: s.masterQuest,
        ...(lockLive && input.lock!.quest === s.masterQuest ? { windowId: input.lock!.windowId } : {}),
        ...(input.masterVariant ? { variant: input.masterVariant } : {}),
        up: (lockLive && input.lock!.quest === s.masterQuest ? (input.masterRemote?.running ? 'running' : 'notRunning') : 'closed') as 'running' | 'notRunning' | 'closed',
    } : undefined;
    if (!s.enabled) {
        state = 'off';
        stateText = 'Off';
    } else if (!s.masterQuest) {
        state = 'noMaster';
        stateText = 'On, but no master quest is set';
    } else if (!isMasterQuest) {
        state = 'notMaster';
        stateText = `Not the master: the master is ${s.masterQuest}, ${master!.up === 'running' ? 'running' : master!.up === 'notRunning' ? 'not running' : 'its window is closed'}`;
        if (input.masterRemote?.problem) { problems.push(input.masterRemote.problem); }
    } else if (otherServes) {
        state = 'otherWindow';
        stateText = 'Master, but another window of this quest serves';
    } else if (input.status.running) {
        state = problems.length ? 'partly' : 'running';
        stateText = problems.length ? 'Partly running' : 'Running';
    } else {
        state = 'stopped';
        stateText = 'Master, not running';
        if (input.status.note) { problems.push(input.status.note); }
    }
    const shownUrls = input.status.running ? input.status.urls : (!isMasterQuest && input.masterRemote?.running ? input.masterRemote.urls : []);
    const urls = shownUrls.filter((u) => !u.endsWith('/ca.crt')).map((url) => ({ url, local: /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(url) }));
    const authorityInstalls = shownUrls.filter((u) => u.endsWith('/ca.crt')).map((certUrl) => ({ profileUrl: certUrl.replace(/ca\.crt$/, 'ca.mobileconfig'), certUrl }));
    const subs = input.push?.subscriptions ?? [];
    const devices = input.devices.map((d) => ({ ...d, subscriptions: subs.filter((p) => p.deviceId === d.id) }));
    return {
        state,
        stateText,
        badge: state === 'running' ? 'running' : state === 'partly' || state === 'otherWindow' || state === 'noMaster' ? 'warning' : 'stopped',
        isMasterQuest,
        masterActions: isMasterQuest,
        canBecomeMaster: !isMasterQuest && !!input.ownQuest && input.ownQuest !== 'default',
        running: input.status.running,
        urls,
        ...(authorityInstalls.length ? { authorityInstalls } : {}),
        problems: [...new Set([...problems, ...(input.settingProblems ?? []).map((p) => `${p.key} ${p.message}`)])],
        ...(master ? { master } : {}),
        devices,
        devicesFolded: devices.length > REMOTE_CARD_UNFOLDED_DEVICES,
        pending: isMasterQuest ? [...(input.pending ?? [])] : [],
        ...(input.authority ? { authority: input.authority } : {}),
        showAuthorityQr: !!input.showAuthorityQr,
        settings: s,
        quests: [...new Set([...(input.quests ?? []), ...(s.masterQuest ? [s.masterQuest] : [])])].sort(),
        ...(s.push.enabled && !s.push.contact ? { pushNote: 'Push is off: set a contact address' } : {}),
        ...(input.push?.keyState ? { pushKeyState: input.push.keyState } : {}),
        pushAvailable: !!input.push,
    };
}

function button(action: string, label: string, opts: { primary?: boolean; data?: Record<string, string>; title?: string } = {}): string {
    // `remoteUrl` → `data-remote-url`.
    const data = Object.entries(opts.data ?? {}).map(([k, v]) => ` data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}="${escapeHtml(v)}"`).join('');
    return `<button class="sp-btn${opts.primary ? ' primary' : ''}" data-status-action="${action}"${data}${opts.title ? ` title="${escapeHtml(opts.title)}"` : ''}>${escapeHtml(label)}</button>`;
}

function check(field: string, label: string, on: boolean): string {
    return `<label class="sp-remote-check"><input type="checkbox" data-remote-field="${field}"${on ? ' checked' : ''}> ${escapeHtml(label)}</label>`;
}

const PUSH_KIND_LABELS: Readonly<Record<RemotePushKind, string>> = {
    question: 'A question waits', mdBrowser: 'An MD Browser ask', processDecision: 'A process decision', decisionTodo: 'A decision-needed todo',
    attention: 'Needs attention', failed: 'An item failed', checkpoint: 'A checkpoint', queueHeld: 'A queue held',
    answer: 'An answer', message: 'A message', runFinished: 'A run finished',
};

/** The card as an HTML fragment (a `.sp-section` of the Status Page). */
export function renderRemoteServerCard(m: RemoteServerCardModel): string {
    const out: string[] = [];
    const badgeClass = m.badge === 'running' ? 'sp-running' : m.badge === 'warning' ? 'sp-warning' : 'sp-stopped';
    out.push(`<div class="sp-section sp-remote-card" data-section="remoteControl" data-remote-card>`);
    out.push(`<div class="sp-section-header"><span class="sp-section-title">📱 Remote Control</span><span class="sp-badge ${badgeClass}" data-remote-state="${m.state}">${escapeHtml(m.stateText)}</span></div>`);
    if (m.problems.length) {
        out.push(`<ul class="sp-remote-problems">${m.problems.map((p) => `<li>${escapeHtml(p)}</li>`).join('')}</ul>`);
    }
    // The master.
    if (m.master) {
        const up = m.master.up === 'running' ? 'running' : m.master.up === 'notRunning' ? 'not running' : 'its window is closed';
        out.push(`<div class="sp-remote-row">Master quest: <strong>${escapeHtml(m.master.quest)}</strong>${m.master.windowId ? ` — window ${escapeHtml(m.master.windowId)}` : ''}${m.master.variant ? ` (${escapeHtml(m.master.variant)})` : ''}, ${up}</div>`);
    }
    // The controls.
    const controls: string[] = [];
    if (m.masterActions) {
        controls.push(button('startRemoteServer', 'Start', { primary: !m.running }), button('stopRemoteServer', 'Stop', { primary: m.running }), button('restartRemoteServer', 'Restart'));
    }
    if (m.canBecomeMaster) { controls.push(button('makeRemoteMaster', 'Make this quest the master')); }
    if (m.urls.some((u) => u.local)) { controls.push(button('openRemoteStartPage', 'Open on this machine')); }
    if (controls.length) { out.push(`<div class="sp-controls">${controls.join('')}</div>`); }
    // The URLs.
    if (m.urls.length) {
        out.push(`<div class="sp-remote-urls">${m.urls.map((u) => `<div class="sp-remote-url"><code>${escapeHtml(u.url)}</code>${button('copyRemoteUrl', 'Copy', { data: { remoteUrl: u.url } })}<div class="sp-remote-qr">${qrSvg(u.url, { cell: 3, title: `QR code of ${u.url}` })}</div></div>`).join('')}</div>`);
    }
    // Pending pairings (master only).
    if (m.pending.length) {
        out.push(`<div class="sp-remote-subtitle">Pairing requests</div>`);
        for (const p of m.pending) {
            out.push(`<div class="sp-remote-row">${escapeHtml(p.name)} from ${escapeHtml(p.address)} — code <strong>${escapeHtml(p.code.slice(0, 3))} ${escapeHtml(p.code.slice(3))}</strong> ${button('allowRemotePairing', 'Allow', { primary: true, data: { remotePairing: p.id } })}${button('denyRemotePairing', 'Deny', { data: { remotePairing: p.id } })}</div>`);
        }
    }
    // Devices.
    out.push(`<div class="sp-remote-subtitle">Paired devices (${m.devices.length})</div>`);
    if (!m.devices.length) { out.push(`<div class="sp-hint">No device is paired yet: open a URL above on the device.</div>`); }
    for (const d of m.devices) {
        const subs = d.subscriptions.length
            ? `<div class="sp-remote-subs">${d.subscriptions.map((p) => `<div class="sp-remote-sub" data-remote-sub="${escapeHtml(p.id)}">Push to ${escapeHtml(p.endpointHost ?? 'a push service')}: <strong>${p.enabled ? 'on' : 'off'}</strong>`
                + `${p.lastDelivery ? `, last delivery ${escapeHtml(shortTime(p.lastDelivery))}${p.lastResult ? ` (${escapeHtml(p.lastResult)})` : ''}` : ''} `
                + button('setRemotePushEnabled', p.enabled ? 'Switch off' : 'Switch on', { data: { remoteSubscription: p.id, remotePushOn: p.enabled ? 'false' : 'true' }, title: p.enabled ? 'No more pushes to this subscription' : 'Push to this subscription' })
                + button('sendRemoteTestPush', 'Send test push', { data: { remoteSubscription: p.id } })
                + '</div>').join('')}</div>`
            : '<div class="sp-hint">No push: turn notifications on in the remote app on this device.</div>';
        out.push(`<details class="sp-remote-device"${m.devicesFolded ? '' : ' open'}><summary>${escapeHtml(d.name)} <span class="sp-hint">${escapeHtml(d.lastAddress)}</span></summary>`
            + `<div class="sp-remote-row">Paired ${escapeHtml(shortTime(d.pairedAt))}, last seen ${escapeHtml(shortTime(d.lastSeen))} from ${escapeHtml(d.lastAddress)}</div>${subs}`
            + `<div class="sp-controls">${button('renameRemoteDevice', 'Rename', { data: { remoteDevice: d.id } })}${button('revokeRemoteDevice', 'Revoke', { data: { remoteDevice: d.id } })}</div></details>`);
    }
    // Push.
    out.push(`<div class="sp-remote-subtitle">Push notifications</div>`);
    if (m.pushNote) { out.push(`<div class="sp-hint sp-remote-warning">${escapeHtml(m.pushNote)}</div>`); }
    out.push(`<div class="sp-hint">${m.pushAvailable ? escapeHtml(m.pushKeyState ?? 'Push key ready.') : 'Push subscriptions appear here once a device turns notifications on.'}</div>`);
    if (m.pushAvailable) {
        const subs = m.devices.reduce((n, d) => n + d.subscriptions.length, 0);
        out.push(`<div class="sp-hint">${subs} subscription${subs === 1 ? '' : 's'}; a device name's second subscription starts switched off (one pushing app per phone). Which events push: the settings below.</div>`);
        out.push(`<div class="sp-controls">${button('renewRemotePushKey', 'Renew push key', { title: 'A new push key: every device must turn notifications on again' })}</div>`);
    }
    // The certificate authority.
    out.push(`<div class="sp-remote-subtitle">Certificate authority</div>`);
    if (m.authority && 'error' in m.authority) {
        out.push(`<div class="sp-remote-warning">${escapeHtml(m.authority.error)}</div>`);
    } else if (m.authority) {
        out.push(`<div class="sp-remote-row">${escapeHtml(m.authority.subject)}, shipped with the extension, valid until ${escapeHtml(m.authority.validTo)}; name-constrained to the private ranges 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 127.0.0.0/8 and localhost.</div>`);
        out.push(`<div class="sp-remote-row">SHA-256 <code class="sp-remote-fingerprint">${escapeHtml(m.authority.fingerprint256)}</code> — compare it on the phone before trusting the authority.</div>`);
    }
    if (m.authorityInstalls?.length) {
        out.push(`<div class="sp-remote-row">Install it on a phone once, over any address it reaches now (a phone on the VPN: the VPN address): the profile is the same on every address, so a second install replaces the first and one install serves the LAN and the VPN alike. On an iPhone scan the QR code and open it in <b>Safari</b> (Chrome only downloads the file): allow the download, install it in <i>Settings › Profile Downloaded</i>, then turn on full trust in <i>Settings › General › About › Certificate Trust Settings</i>. Other phones: the certificate itself.</div>`);
        for (const install of m.authorityInstalls) {
            out.push(`<div class="sp-remote-row">iPhone profile: <code>${escapeHtml(install.profileUrl)}</code> · certificate: <code>${escapeHtml(install.certUrl)}</code></div>`);
            out.push(`<div class="sp-remote-qr${m.showAuthorityQr ? ' sp-remote-qr-large' : ''}">${qrSvg(install.profileUrl, { cell: m.showAuthorityQr ? 6 : 3, title: `QR code that installs the certificate authority (${install.profileUrl})` })}</div>`);
        }
    } else {
        out.push(`<div class="sp-hint">The install address appears when the master serves a network address (port + 1).</div>`);
    }
    const caControls = [button('saveRemoteAuthorityCertificate', 'Save ca.crt…')];
    if (m.authorityInstalls?.length) { caControls.push(button('showRemoteAuthorityQr', m.showAuthorityQr ? 'Smaller QR code' : 'Larger QR code')); }
    if (m.masterActions) { caControls.push(button('renewRemoteCertificate', 'Renew the server certificate')); }
    out.push(`<div class="sp-controls">${caControls.join('')}</div>`);
    // The settings form (user-global only).
    const s = m.settings;
    const questOptions = [`<option value=""${s.masterQuest ? '' : ' selected'}>(none)</option>`, ...m.quests.map((q) => `<option value="${escapeHtml(q)}"${q === s.masterQuest ? ' selected' : ''}>${escapeHtml(q)}</option>`)].join('');
    out.push(`<div class="sp-section-header sp-collapsible" data-collapse="remoteSettings"><span class="sp-collapse-icon">▶</span><span class="sp-section-title">Remote control settings</span></div>`);
    out.push(`<div id="sp-remoteSettings-content" class="sp-collapsed sp-remote-form" data-remote-form data-remote-port="${s.port}">`);
    out.push(`<div class="sp-hint">Saved to the user-global file only (~/.tom/vscode/tom_vscode_extension.user.yaml): every window of this machine reads the same values.</div>`);
    out.push(`<div class="sp-settings-row">${check('enabled', 'On', s.enabled)}${check('startOnStartup', 'Start when the master window starts', s.startOnStartup)}${check('localNetwork', 'Serve the local network', s.localNetwork)}</div>`);
    out.push(`<div class="sp-settings-row"><label>Master quest:</label><select data-remote-field="masterQuest">${questOptions}</select><label>Port:</label><input type="number" min="1024" max="65534" data-remote-field="port" value="${s.port}"></div>`);
    out.push(`<div class="sp-settings-row"><label>LAN ranges:</label><input type="text" data-remote-field="lanRanges" value="${escapeHtml(s.lanRanges.join(', '))}"><label>VPN ranges:</label><input type="text" data-remote-field="vpnRanges" value="${escapeHtml(s.vpnRanges.join(', '))}"></div>`);
    out.push(`<div class="sp-settings-row">${check('push.enabled', 'Push notifications', s.push.enabled)}<label>Contact (e-mail):</label><input type="email" data-remote-field="push.contact" value="${escapeHtml(s.push.contact ?? '')}"></div>`);
    out.push(`<div class="sp-settings-row sp-remote-events">${REMOTE_PUSH_KINDS.map((k) => check(`push.events.${k}`, PUSH_KIND_LABELS[k], s.push.events[k])).join('')}</div>`);
    out.push(`<div class="sp-controls">${button('saveRemoteControl', 'Save', { primary: true })}</div>`);
    out.push(`</div>`);
    out.push(`</div>`);
    return out.join('\n');
}
