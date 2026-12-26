/**
 * The relay (src/handlers/remoteRelay-handler.ts) on a real Unix domain socket: a master bridge and a second window's
 * bridge with its relay server in one process, a fake page channel on the master.
 *
 *   RRL-1 the names: the socket in the relay folder, the named pipe on Windows (`\\.\pipe\tom-remote-<windowId>`), the
 *         secret file and its hash; the stale files of gone windows (never the window's own, never a live window's)
 *   RRL-2 a window starts: stale sockets and secrets removed, the secret and the socket `0600`, the `relay` entry with
 *         the secret's hash; the master reads the target only when the secret matches the hash
 *   RRL-3 a connection without the right secret is refused (`wrong secret`, closed), and one whose first line is no
 *         hello; no hello in time closes it
 *   RRL-4 a window-scope page of the second window opens through the relay: the master composes it, its `open` and
 *         `msg` frames reach that window's session, its posts come back unchanged; without a working relay the
 *         master answers the fallback; a socket that is gone ends the page with `gone`
 *   RRL-5 the window closes: the relayed page gets `gone` and is closed, the socket and the secret removed, the
 *         `relay` entry cleared
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- the fakes */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
// A short folder: a Unix socket path has at most 104 bytes on macOS.
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rrl-')));
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import {
    RemoteRelayServer, hashRelaySecret, readRelayTarget, relayEndpoint, relayFolder, relayPageChannel, relaySecretFile, staleRelayFiles,
} from '../remoteRelay-handler.js';
import { RemoteBridge, registerRemotePage, type RemoteBridgeDeps, type RemotePageRegistration } from '../remoteBridge-handler.js';
import type { RemoteLiveChannel } from '../remoteServer-handler.js';
import type { WindowRelayEntry } from '../../utils/windowHeartbeat.js';
import type { PageHost } from '../../utils/pageHost.js';

const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));
const until = async (what: string, ok: () => boolean): Promise<void> => { for (let i = 0; i < 200 && !ok(); i++) { await tick(10); } assert.ok(ok(), what); };

function fakeChannel(deviceId = 'd1') {
    const frames: any[] = [];
    const closed: Array<[number, string]> = [];
    const onMessage: Array<(m: any) => void> = [];
    const onClose: Array<(code: number) => void> = [];
    const channel: RemoteLiveChannel = {
        id: `c${Math.random()}`,
        deviceId,
        send: (text) => { frames.push(JSON.parse(text)); },
        close: (code, reason) => { if (closed.length) { return; } closed.push([code, reason]); for (const l of onClose) { l(code); } },
        onMessage: (l) => { onMessage.push(l); },
        onClose: (l) => { onClose.push(l); },
    };
    return { channel, frames, closed, emit: (f: unknown) => { for (const l of onMessage) { l({ deviceId, message: JSON.stringify(f) }); } }, of: (t: string) => frames.filter((f) => f.t === t) };
}

/** The window-bound test page: its session lives in the window that runs it. */
const sessions: Array<{ window: string; host: PageHost; got: string[]; disposed: boolean }> = [];
const WINDOW_TEST_PAGE: RemotePageRegistration = {
    panelId: 'remoteTestPage',
    scope: 'window',
    messages: ['ready', 'increment'],
    createSession(host, ctx) {
        const s = { window: ctx.ownWindowId, host, got: [] as string[], disposed: false };
        sessions.push(s);
        let count = 0;
        return {
            onMessage: (message) => {
                s.got.push(message.type);
                if (message.type === 'increment') { count += 1; }
                host.post({ type: 'state', label: `in ${ctx.ownWindowId}`, count });
            },
            dispose: () => { s.disposed = true; },
        };
    },
};

const WINDOWS = [{ windowId: 'master', quest: 'al_the_bear', alive: true }, { windowId: 'w2', quest: 'q2', alive: true }];

function bridge(ownWindowId: string, relay?: RemoteBridgeDeps['relay']): RemoteBridge {
    return new RemoteBridge({
        extensionRoot: EXT_ROOT, ownWindowId, windows: () => WINDOWS, deviceName: () => 'Phone',
        postRequest: () => undefined, readReply: () => undefined, waitingElsewhere: () => 0,
        ...(relay ? { relay } : {}),
    });
}

describe('the relay', () => {
    const registration = registerRemotePage(WINDOW_TEST_PAGE);
    after(() => registration.dispose());

    test('RRL-1: the names', () => {
        assert.equal(relayEndpoint('w1', 'darwin', '/h/.tom/remote/windows'), path.join('/h/.tom/remote/windows', 'w1.sock'));
        assert.equal(relayEndpoint('w1', 'linux', '/h/.tom/remote/windows'), path.join('/h/.tom/remote/windows', 'w1.sock'));
        assert.equal(relayEndpoint('ab12cd34_ef56', 'win32', 'C:\\Users\\u\\.tom\\remote\\windows'), '\\\\.\\pipe\\tom-remote-ab12cd34_ef56');
        assert.equal(relaySecretFile('w1', '/h/r'), path.join('/h/r', 'w1.secret'));
        assert.equal(relayFolder('/h/.tom/remote'), path.join('/h/.tom/remote', 'windows'));
        assert.match(hashRelaySecret('abc'), /^sha256:[0-9a-f]{64}$/);
        assert.deepEqual(staleRelayFiles(['old.sock', 'old.secret', 'live.sock', 'own.sock', 'own.secret', 'notes.txt', 'x.sock.tmp'], new Set(['live']), 'own'), ['old.sock', 'old.secret']);
    });

    test('RRL-2: a window starts', async () => {
        const folder = path.join(SANDBOX, 'start');
        fs.mkdirSync(folder, { recursive: true });
        for (const f of ['gone.sock', 'gone.secret', 'alive.sock', 'alive.secret']) { fs.writeFileSync(path.join(folder, f), 'x'); }
        let entry: WindowRelayEntry | undefined;
        const relay = new RemoteRelayServer({ windowId: 'w2', folder, attach: () => undefined, writeRelay: (e) => { entry = e; }, liveWindowIds: () => new Set(['alive']) });
        await relay.start();
        try {
            assert.deepEqual(fs.readdirSync(folder).sort(), ['alive.secret', 'alive.sock', 'w2.secret', 'w2.sock'], 'the gone window\'s files removed');
            assert.equal(fs.statSync(relay.endpoint).isSocket(), true);
            assert.equal(fs.statSync(relay.endpoint).mode & 0o777, 0o600);
            assert.equal(fs.statSync(relay.secretFile).mode & 0o777, 0o600);
            const secret = fs.readFileSync(relay.secretFile, 'utf8').trim();
            assert.equal(secret.length, 64);
            assert.deepEqual(entry, { socket: relay.endpoint, secretHash: hashRelaySecret(secret) });
            assert.deepEqual(readRelayTarget('w2', entry, folder), { socket: relay.endpoint, secret });
            assert.equal(readRelayTarget('w2', { ...entry!, secretHash: hashRelaySecret('other') }, folder), undefined, 'a hash that does not match: no target');
            assert.equal(readRelayTarget('w2', undefined, folder), undefined);
            assert.equal(readRelayTarget('nobody', entry, folder), undefined);
        } finally {
            await relay.dispose();
        }
    });

    test('RRL-3: refused connections', async () => {
        const folder = path.join(SANDBOX, 'refuse');
        const attached: RemoteLiveChannel[] = [];
        const relay = new RemoteRelayServer({ windowId: 'w2', folder, attach: (c) => attached.push(c), writeRelay: () => undefined, liveWindowIds: () => new Set(), helloTimeoutMs: 150 });
        await relay.start();
        const talk = (first: string | undefined): Promise<{ lines: string[]; closed: boolean }> => new Promise((resolve) => {
            const sock = net.createConnection(relay.endpoint);
            const lines: string[] = [];
            sock.on('data', (d) => lines.push(...d.toString().split('\n').filter(Boolean)));
            sock.on('close', () => resolve({ lines, closed: true }));
            sock.on('connect', () => { if (first !== undefined) { sock.write(`${first}\n`); } });
        });
        try {
            const wrong = await talk(JSON.stringify({ relay: 'hello', secret: 'not-it', deviceId: 'd1' }));
            assert.deepEqual(wrong.lines.map((l) => JSON.parse(l)), [{ relay: 'refused', reason: 'wrong secret' }]);
            assert.equal(wrong.closed, true);
            const garbage = await talk('GET / HTTP/1.1');
            assert.deepEqual(garbage.lines.map((l) => JSON.parse(l)), [{ relay: 'refused', reason: 'the first line is no hello' }]);
            const silent = await talk(undefined);
            assert.deepEqual(silent.lines.map((l) => JSON.parse(l)), [{ relay: 'refused', reason: 'no hello' }], 'no hello in time');
            assert.equal(attached.length, 0, 'nothing reached the bridge');
        } finally {
            await relay.dispose();
        }
    });

    test('RRL-4 and RRL-5: a window-bound page through the relay', async () => {
        sessions.length = 0;
        const folder = path.join(SANDBOX, 'pages');
        let entry: WindowRelayEntry | undefined;
        const windowBridge = bridge('w2');
        const relay = new RemoteRelayServer({ windowId: 'w2', folder, attach: (c) => windowBridge.attach(c), writeRelay: (e) => { entry = e; }, liveWindowIds: () => new Set(['master', 'w2']) });
        await relay.start();
        let relayOn = true;
        const master = bridge('master', {
            target: (windowId) => (relayOn && windowId === 'w2' ? readRelayTarget('w2', entry, folder) : undefined),
            connect: (channel, target, openFrame) => relayPageChannel(channel, target, openFrame),
        });

        // The master composes the page; without a relay it answers the fallback.
        const serve = (): { status: number; body: string } => {
            const out = { status: 0, body: '' };
            master.servePage({ url: '/w/w2/remoteTestPage', method: 'GET', headers: { host: 'localhost:19400' } } as any,
                { writeHead: (s: number) => { out.status = s; }, end: (b?: string) => { out.body = b ?? ''; } } as any,
                { route: { kind: 'windowPage', windowId: 'w2', panelId: 'remoteTestPage' }, address: '::1', port: 19400, secure: false, originAllowed: () => true, deviceId: 'd1' });
            return out;
        };
        assert.equal(serve().status, 200);
        relayOn = false;
        const fallback = serve();
        assert.equal(fallback.status, 503);
        assert.match(fallback.body, /no working relay.*fallback/);
        relayOn = true;

        const page = fakeChannel();
        master.attach(page.channel);
        page.emit({ v: 1, t: 'open', page: { windowId: 'w2', panelId: 'remoteTestPage', params: {} } });
        await until('opened through the relay', () => page.of('opened').length === 1);
        assert.equal(page.of('opened')[0].fresh, true);
        assert.equal(sessions.length, 1);
        assert.equal(sessions[0].window, 'w2', 'the session runs in the window that owns the page');
        assert.equal(master.sessionCount, 0, 'none in the master');
        page.emit({ v: 1, t: 'msg', seq: 1, message: { type: 'ready' } });
        page.emit({ v: 1, t: 'msg', seq: 2, message: { type: 'increment' } });
        await until('the posts back', () => page.of('post').length === 2);
        assert.deepEqual(page.of('post').map((f) => [f.seq, f.message.label, f.message.count]), [[1, 'in w2', 0], [2, 'in w2', 1]]);
        assert.deepEqual(sessions[0].got, ['ready', 'increment']);
        page.emit({ v: 1, t: 'msg', seq: 3, message: { type: 'notAllowed' } });
        await until('refused in the window', () => page.of('result').length === 1);
        assert.equal(page.of('result')[0].text, 'not available on the remote', 'the window\'s bridge checks the allow-list');
        assert.equal(relay.connectionCount, 1);

        // The window closes: the page gets gone and is closed; the socket and the secret are removed.
        await relay.dispose();
        await until('gone', () => page.of('gone').length === 1);
        assert.deepEqual(page.of('gone')[0], { v: 1, t: 'gone', reason: 'The window was closed.', next: '/' });
        await until('closed', () => page.closed.length === 1);
        assert.equal(page.closed[0][0], 4404);
        assert.equal(fs.existsSync(relay.endpoint), false);
        assert.equal(fs.existsSync(relay.secretFile), false);
        assert.equal(entry, undefined, 'the relay entry cleared');
        await until('the window\'s session detached', () => windowBridge.sessionCount <= 1);

        // A socket that is gone: the page ends with gone and the reason.
        const late = fakeChannel();
        const ok = await relayPageChannel(late.channel, { socket: path.join(folder, 'nobody.sock'), secret: 'x' }, '{"t":"open"}');
        assert.equal(ok, false);
        assert.match(late.of('gone')[0].reason, /^The window could not be reached: /);
        assert.equal(late.closed[0][0], 4404);
        master.disposeAll();
        windowBridge.disposeAll();
    });
});
