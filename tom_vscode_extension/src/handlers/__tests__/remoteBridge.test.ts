/**
 * The Remote Bridge (src/handlers/remoteBridge-handler.ts) and the remote page host (src/handlers/remotePageHost.ts):
 * the bridge with fake connections and a fake test page session, then an integration test on localhost through the
 * Remote Server with the test page of `media/remoteTestPage/`.
 *
 *   RBR-1 the page host: confirm, pick (rows without values and icon markers, a row's button) and input (a refused value asked again,
 *         a button replacing the text) answered by replies; no answer → cancelled with a `cancel` frame; dispose
 *   RBR-2 a session: `open` → `opened` (fresh) and the handler's session; its posts as numbered `post` frames; the
 *         allow-list ("not available on the remote"), the desk-only types (`navigate` or "only at the desk"), the rate
 *         limit, refused frames, a message before `open`
 *   RBR-3 resume: the same session gets what it missed (posts made while detached too); an unknown session or a gap
 *         gets a fresh one; a detached session is disposed after the keep time
 *   RBR-4 an action for another window: a window request with a reply, the reply as a `result` frame (done, refused);
 *         no reply → "not taken", a late reply still sent
 *   RBR-5 `gone` when the page's window closes (with the quest's new window as `next`); serving a page: composed with the
 *         boot data, an unknown page 404, a window page under `/w/all/` 404, a reloaded window redirected
 *   RBR-7 the devices with a page in front: a channel open counts until its page's `visible` frame says false, again
 *         with true; a malformed one refused; gone with the channel (part-notifications: no push to them)
 *   RBR-8 (rmcfollow2) a page's `log` frames are written to the Remote Server channel with the device and the page —
 *         a session's and a relayed page's alike —, at most REMOTE_PAGE_LOGS a connection; nothing is answered
 *   RBR-6 localhost integration: the test page served (and its files) for a paired device; over the live channel its
 *         `ready` reaches its session and its posts come back; an action for a second window through the real request
 *         folder comes back as `result`
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- the fakes */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as http from 'http';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'remote-bridge-')));
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import { WebSocket } from 'ws';
import { createRemotePageHost } from '../remotePageHost.js';
import {
    NOT_ON_REMOTE, ONLY_AT_DESK, RemoteBridge, registerRemotePage, type RemoteBridgeDeps, type RemotePageContext, type RemotePageRegistration, REMOTE_PAGE_LOGS } from '../remoteBridge-handler.js';
import { getRemoteServerHooks, startRemoteServer, type RemoteLiveChannel } from '../remoteServer-handler.js';
import { configureWindowRequests, postWindowRequest, readRequestReply, takeWindowRequests } from '../../services/windowRequests.js';
import type { RemoteWindowInfo } from '../../utils/remoteNav.js';
import type { PageHost } from '../../utils/pageHost.js';

const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** A fake live channel: frames sent to it parsed, frames from the page emitted. */
function fakeChannel(deviceId = 'd1') {
    const frames: any[] = [];
    const closed: Array<[number, string]> = [];
    // Several message listeners, as the real channel keeps them (the relay adds its own beside the bridge's).
    const onMessage: Array<(m: any) => void> = [];
    let onClose: ((code: number) => void) | undefined;
    const channel: RemoteLiveChannel = {
        id: `c${Math.random()}`,
        deviceId,
        send: (text) => { frames.push(JSON.parse(text)); },
        close: (code, reason) => { closed.push([code, reason]); onClose?.(code); },
        onMessage: (l) => { onMessage.push(l); },
        onClose: (l) => { onClose = l; },
    };
    return {
        channel, frames, closed,
        emit: (frame: unknown) => { for (const l of [...onMessage]) { l({ deviceId, message: typeof frame === 'string' ? frame : JSON.stringify(frame) }); } },
        drop: () => onClose?.(1006),
        of: (t: string) => frames.filter((f) => f.t === t),
    };
}

/** The test page's session: `ready` → the whole state; `increment`; `act` → an action for window w2. */
const sessions: Array<{ host: PageHost; ctx: RemotePageContext; disposed: boolean; got: string[] }> = [];
const TEST_PAGE: RemotePageRegistration = {
    panelId: 'remoteTestPage',
    scope: 'machine',
    messages: ['ready', 'increment', 'act'],
    navigate: { openFile: (m) => (m.file === 'a.md' ? '/w/all/markdownBrowser?file=a.md' : undefined) },
    compose: () => ({ init: { label: 'first paint' } }),
    createSession(host, ctx) {
        const s = { host, ctx, disposed: false, got: [] as string[] };
        sessions.push(s);
        let count = 0;
        return {
            onMessage: async (message, ref) => {
                s.got.push(message.type);
                if (message.type === 'ready') { host.post({ type: 'state', label: `for ${ctx.deviceName}`, count }); }
                if (message.type === 'increment') { count += 1; host.post({ type: 'state', label: 'counted', count }); }
                if (message.type === 'act') { await ctx.act(ref, 'w2', { type: 'resumeRun', run: 'r1' }); }
            },
            dispose: () => { s.disposed = true; },
        };
    },
};
const WINDOW_PAGE: RemotePageRegistration = { panelId: 'windowPage', scope: 'window', messages: [], createSession: () => ({ onMessage: () => undefined, dispose: () => undefined }) };

let windows: RemoteWindowInfo[] = [
    { windowId: 'w1', quest: 'q1', alive: true },
    { windowId: 'w2', quest: 'q2', alive: true },
];

function bridgeWith(over: Partial<RemoteBridgeDeps> = {}): RemoteBridge {
    return new RemoteBridge({
        extensionRoot: EXT_ROOT,
        ownWindowId: 'w1',
        windows: () => windows,
        deviceName: (id) => (id === 'd1' ? 'iPhone Safari' : 'Other'),
        postRequest: () => ({ id: 'r', file: '', to: 'w2', sentAt: Date.now() }),
        readReply: () => undefined,
        waitingElsewhere: () => 3,
        pollMs: 10,
        ...over,
    });
}

const openFrame = (windowId = 'all', panelId = 'remoteTestPage', extra: Record<string, unknown> = {}) => ({ v: 1, t: 'open', page: { windowId, panelId, params: {} }, ...extra });

describe('the Remote Bridge', () => {
    const registrations = [registerRemotePage(TEST_PAGE), registerRemotePage(WINDOW_PAGE)];
    after(() => { for (const r of registrations) { r.dispose(); } });

    test('RBR-1: the page host', async () => {
        const frames: any[] = [];
        const posts: unknown[] = [];
        const host = createRemotePageHost({ origin: { kind: 'remote', deviceId: 'd1', deviceName: 'Phone' }, send: (f) => frames.push(f), post: (m) => { posts.push(m); return true; }, timeoutMs: 50 });
        assert.deepEqual(host.origin, { kind: 'remote', deviceId: 'd1', deviceName: 'Phone' });
        host.post({ type: 'x' });
        host.notify('warning', 'Careful.');
        assert.deepEqual(posts, [{ type: 'x' }]);
        assert.deepEqual(frames[0], { t: 'notify', level: 'warning', text: 'Careful.' });
        const c = host.confirm({ title: 'Delete?', text: 'Sure?', confirmLabel: 'Delete' });
        const ask = frames.at(-1);
        assert.deepEqual([ask.t, ask.kind, ask.request], ['ask', 'confirm', { title: 'Delete?', text: 'Sure?', confirmLabel: 'Delete' }]);
        assert.equal(host.receiveReply(ask.askId, true), true);
        assert.equal(await c, true);
        assert.equal(host.receiveReply(ask.askId, true), false, 'answered once');
        const p = host.pick({ title: 'Run?', items: [{ label: 'sep', separator: true }, { label: 'default', value: { run: 'default' } }, { label: 'r2', value: { run: 'r2' }, buttons: [{ id: 'remember', tooltip: 'Remember' }] }] });
        const pickAsk = frames.at(-1);
        assert.equal(JSON.stringify(pickAsk.request).includes('"run"'), false, 'the rows go without their values');
        const iconPick = host.pick({ title: 'Silence?', items: [{ label: '$(mute) Silence the workspace', value: true }, { label: 'Cancel', value: false }] });
        const iconAsk = frames.at(-1);
        assert.deepEqual(iconAsk.request.items.map((r: { label: string }) => r.label), ['Silence the workspace', 'Cancel'], 'VS Code\'s icon markers are not sent to the phone');
        host.receiveReply(iconAsk.askId, { index: 0 });
        assert.equal((await iconPick)?.value, true);
        host.receiveReply(pickAsk.askId, { index: 2, button: 'remember' });
        assert.deepEqual(await p, { label: 'r2', value: { run: 'r2' }, buttons: [{ id: 'remember', tooltip: 'Remember' }], button: 'remember' });
        const i = host.input({ title: 'Id', value: 'a', validate: (v) => (v.includes(' ') ? 'One word only.' : undefined), buttons: [{ id: 'fresh', tooltip: 'Fresh' }], onButton: (_id, v) => `${v}_x` });
        host.receiveReply(frames.at(-1).askId, { value: 'a', button: 'fresh' });
        await tick();
        assert.equal(frames.at(-1).request.value, 'a_x', 'the button replaced the text');
        host.receiveReply(frames.at(-1).askId, { value: 'a b' });
        await tick();
        assert.equal(frames.at(-1).request.error, 'One word only.', 'refused: asked again with the reason');
        host.receiveReply(frames.at(-1).askId, { value: 'ab' });
        assert.equal(await i, 'ab');
        const timedOut = host.confirm({ title: 'x', text: '', confirmLabel: 'OK' });
        assert.equal(await timedOut, false, 'no answer: cancelled');
        assert.equal(frames.at(-1).t, 'cancel');
        const open = host.pick({ title: 'y', items: [] });
        host.dispose();
        assert.equal(await open, undefined);
        assert.equal(host.pendingAsks, 0);
        assert.equal(await host.input({ title: 'after' }), undefined, 'nothing asked after dispose');
    });

    test('RBR-2: a session and the checks', async () => {
        sessions.length = 0;
        const bridge = bridgeWith();
        const c = fakeChannel();
        bridge.attach(c.channel);
        c.emit({ t: 'msg', seq: 1, message: { type: 'ready' } });
        assert.deepEqual(c.closed, [[4400, 'open a page first']]);

        const p = fakeChannel();
        bridge.attach(p.channel);
        p.emit(openFrame());
        const opened = p.of('opened')[0];
        assert.equal(opened.fresh, true);
        assert.equal(sessions.length, 1);
        assert.equal(sessions[0].ctx.deviceName, 'iPhone Safari');
        assert.equal(sessions[0].ctx.window, undefined, 'a machine-wide page');
        p.emit({ t: 'msg', seq: 1, message: { type: 'ready' } });
        p.emit({ t: 'msg', seq: 2, message: { type: 'increment' } });
        await tick();
        assert.deepEqual(p.of('post').map((f) => [f.seq, f.message.label, f.message.count]), [[1, 'for iPhone Safari', 0], [2, 'counted', 1]]);
        p.emit({ t: 'msg', seq: 3, message: { type: 'notAllowed' } });
        assert.deepEqual(p.of('result').at(-1), { v: 1, t: 'result', ref: 3, ok: false, state: 'refusedHere', text: NOT_ON_REMOTE });
        assert.deepEqual(sessions[0].got, ['ready', 'increment'], 'the refused type never reached the handler');
        p.emit({ t: 'msg', seq: 4, message: { type: 'openFile', file: 'a.md' } });
        assert.deepEqual(p.of('navigate').at(-1), { v: 1, t: 'navigate', url: '/w/all/markdownBrowser?file=a.md' });
        p.emit({ t: 'msg', seq: 5, message: { type: 'openFile', file: 'x.ts' } });
        assert.equal(p.of('result').at(-1).text, ONLY_AT_DESK);
        p.emit('{not json');
        assert.match(p.of('notify').at(-1).text, /Refused by the remote: not JSON/);
        p.emit(openFrame());
        assert.match(p.of('notify').at(-1).text, /has a page open already/);
        for (let i = 0; i < 25; i++) { p.emit({ t: 'msg', seq: 10 + i, message: { type: 'increment' } }); }
        await tick();
        assert.ok(p.of('result').some((f) => f.text === 'too many messages: slow down'), 'the rate limit');
        bridge.disposeAll();
        assert.equal(sessions[0].disposed, true);
    });

    test('RBR-7: the devices with a page in front (the visible frame)', () => {
        const bridge = bridgeWith();
        const phone = fakeChannel('d1');
        bridge.attach(phone.channel);
        assert.deepEqual([...bridge.devicesInFront()], ['d1'], 'a page just opened is in front');
        phone.emit(openFrame());
        phone.emit({ v: 1, t: 'visible', visible: false });
        assert.deepEqual([...bridge.devicesInFront()], [], 'the phone locked or the app in the background');
        phone.emit({ v: 1, t: 'visible', visible: true });
        assert.deepEqual([...bridge.devicesInFront()], ['d1']);
        phone.emit({ v: 1, t: 'visible', visible: 'yes' });
        assert.match(phone.of('notify').at(-1).text, /visible: true or false is needed/);
        phone.drop();
        assert.deepEqual([...bridge.devicesInFront()], [], 'the channel closed');
        bridge.disposeAll();
    });

    test('RBR-3: resume, a gap, the keep time', async () => {
        sessions.length = 0;
        const bridge = bridgeWith({ keepMs: 80 });
        const a = fakeChannel();
        bridge.attach(a.channel);
        a.emit(openFrame());
        const sessionId = a.of('opened')[0].sessionId;
        a.emit({ t: 'msg', seq: 1, message: { type: 'ready' } });
        await tick();
        a.drop();
        sessions[0].host.post({ type: 'state', label: 'while away', count: 7 });
        const b = fakeChannel();
        bridge.attach(b.channel);
        b.emit(openFrame('all', 'remoteTestPage', { resume: { sessionId, lastSeq: 1 } }));
        assert.deepEqual(b.of('opened')[0], { v: 1, t: 'opened', sessionId, init: {}, fresh: false, lastSeq: 2 });
        assert.deepEqual(b.of('post').map((f) => [f.seq, f.message.label]), [[2, 'while away']], 'what it missed');
        assert.equal(sessions.length, 1, 'the same session');
        // A gap (a lastSeq the buffer cannot answer) and an unknown session: fresh sessions.
        b.drop();
        const c = fakeChannel();
        bridge.attach(c.channel);
        c.emit(openFrame('all', 'remoteTestPage', { resume: { sessionId, lastSeq: 99 } }));
        assert.equal(c.of('opened')[0].fresh, true);
        assert.notEqual(c.of('opened')[0].sessionId, sessionId);
        assert.equal(sessions[0].disposed, true, 'the old session ended');
        const d = fakeChannel('d1');
        bridge.attach(d.channel);
        d.emit(openFrame('all', 'remoteTestPage', { resume: { sessionId: 'unknown', lastSeq: 0 } }));
        assert.equal(d.of('opened')[0].fresh, true);
        // Another device cannot take a session over.
        const e = fakeChannel('d2');
        bridge.attach(e.channel);
        e.emit(openFrame('all', 'remoteTestPage', { resume: { sessionId: d.of('opened')[0].sessionId, lastSeq: 0 } }));
        assert.equal(e.of('opened')[0].fresh, true);
        d.drop();
        await tick(150);
        assert.equal(sessions.at(-2)!.disposed, true, 'detached past the keep time: disposed');
        bridge.disposeAll();
    });

    test('RBR-4: actions for another window', async () => {
        sessions.length = 0;
        const posted: any[] = [];
        let reply: any;
        const bridge = bridgeWith({
            postRequest: (target, request) => { posted.push({ target, request }); return { id: `r${posted.length}`, file: '', to: 'w2', sentAt: Date.now() }; },
            readReply: () => reply,
            actTimeoutMs: 60,
            actLateMs: 500,
        });
        const p = fakeChannel();
        bridge.attach(p.channel);
        p.emit(openFrame());
        reply = { ok: true, window: 'w2', at: '', detail: 'auto-send on' };
        p.emit({ t: 'msg', seq: 1, message: { type: 'act' } });
        await tick(40);
        assert.deepEqual(posted[0], { target: { quest: 'q2' }, request: { type: 'resumeRun', run: 'r1' } }, 'addressed by its quest: survives a reload');
        assert.deepEqual(p.of('result').at(-1), { v: 1, t: 'result', ref: 1, ok: true, state: 'done', text: 'done: auto-send on' });
        reply = { ok: false, window: 'w2', at: '', error: 'already answered' };
        p.emit({ t: 'msg', seq: 2, message: { type: 'act' } });
        await tick(40);
        assert.deepEqual(p.of('result').at(-1), { v: 1, t: 'result', ref: 2, ok: false, state: 'refused', text: 'already answered' });
        reply = undefined;
        p.emit({ t: 'msg', seq: 3, message: { type: 'act' } });
        await tick(120);
        assert.deepEqual(p.of('result').at(-1), { v: 1, t: 'result', ref: 3, ok: false, state: 'notTaken', text: 'not taken: the window may be busy or closed; check the start page' });
        reply = { ok: true, window: 'w2', at: '' };
        await tick(60);
        assert.deepEqual(p.of('result').at(-1), { v: 1, t: 'result', ref: 3, ok: true, state: 'done', text: 'done' }, 'a late reply still updates the page');
        bridge.disposeAll();
    });

    test('RBR-5: gone and serving pages', () => {
        const bridge = bridgeWith();
        const page = fakeChannel();
        bridge.attach(page.channel);
        page.emit(openFrame('w1', 'windowPage'));
        assert.equal(page.of('opened').length, 1, 'a window page of the master\'s own window');
        const other = fakeChannel();
        bridge.attach(other.channel);
        other.emit(openFrame('w2', 'windowPage'));
        assert.match(other.of('gone')[0].reason, /no working relay/, 'no relay: the fallback');
        windows = [{ windowId: 'w1', quest: 'q1', alive: false }, { windowId: 'w9', quest: 'q1', alive: true }, { windowId: 'w2', quest: 'q2', alive: true }];
        bridge.checkGone();
        assert.deepEqual(page.of('gone')[0], { v: 1, t: 'gone', reason: 'The window was reloaded.', next: '/w/w9/windowPage?reloaded=1' });
        assert.deepEqual(page.closed, [[4404, 'window gone']]);
        windows = [{ windowId: 'w1', quest: 'q1', alive: true }, { windowId: 'w2', quest: 'q2', alive: true }];

        const serve = (url: string, route: any): { status: number; headers: any; body: string } => {
            const out = { status: 0, headers: {} as any, body: '' };
            const res: any = { writeHead: (s: number, h: any) => { out.status = s; out.headers = h; }, end: (b?: string) => { out.body = b ?? ''; } };
            bridge.servePage({ url, method: 'GET', headers: { host: 'localhost:19400' } } as any, res, { route, address: '::1', port: 19400, secure: false, originAllowed: () => true, deviceId: 'd1' });
            return out;
        };
        const ok = serve('/w/all/remoteTestPage?tab=x', { kind: 'windowPage', windowId: 'all', panelId: 'remoteTestPage' });
        assert.equal(ok.status, 200);
        assert.match(ok.body, /window\.__TOM_REMOTE__ = \{"page":\{"windowId":"all","panelId":"remoteTestPage","params":\{"tab":"x"\}\},"nav":\{"home":"\/","title":"All windows","tabs":\[\],"waitingElsewhere":3,"notifications":\{"url":"\/w\/all\/userNotifications","open":0\},"qa":\{"url":"\/w\/all\/qaPanel\?scope=workspace"\}\}/, 'a machine-wide page: the link to the workspace quests\' questions and answers (rmcfollow16)');
        assert.match(ok.body, /window\.__INIT__ = \{"label":"first paint"\}/);
        assert.match(ok.headers['Content-Security-Policy'], /connect-src 'self' ws:\/\/localhost:19400 wss:\/\/localhost:19400;/);
        assert.match(ok.headers['Content-Security-Policy'], /; frame-ancestors 'none'$/);
        assert.equal(ok.headers['Cache-Control'], 'no-store');
        assert.equal(serve('/w/w1/nothing', { kind: 'windowPage', windowId: 'w1', panelId: 'nothing' }).status, 404);
        assert.equal(serve('/w/all/windowPage', { kind: 'windowPage', windowId: 'all', panelId: 'windowPage' }).status, 404, 'a window page needs a window');
        windows = [{ windowId: 'w9', quest: 'q1', alive: true }, { windowId: 'w2', quest: 'q2', alive: true }];
        const moved = serve('/w/w1/remoteTestPage?quest=q1', { kind: 'windowPage', windowId: 'w1', panelId: 'remoteTestPage' });
        assert.deepEqual([moved.status, moved.headers.Location], [302, '/w/w9/remoteTestPage?quest=q1&reloaded=1']);
        assert.equal(serve('/', { kind: 'start' }).status, 503, 'no start page registered yet');
        windows = [{ windowId: 'w1', quest: 'q1', alive: true }, { windowId: 'w2', quest: 'q2', alive: true }];
        bridge.disposeAll();
    });

    test('RBR-6: on localhost', async (t) => {
        let port = 0;
        for (let i = 0; i < 30 && !port; i++) {
            const candidate = 20000 + Math.floor(Math.random() * 30000);
            const free = await new Promise<boolean>((resolve) => { const s = net.createServer(); s.once('error', () => resolve(false)); s.listen(candidate, '::1', () => s.close(() => resolve(true))); });
            if (free) { port = candidate; }
        }
        const requests = path.join(SANDBOX, 'windows');
        configureWindowRequests(requests, 'w1');
        const bridge = bridgeWith({ postRequest: (target, request) => postWindowRequest(target, request, { reply: true }), readReply: (h) => readRequestReply(h), pollMs: 50 });
        const server = await startRemoteServer({ port, addresses: { localhost: ['::1'], lan: [], vpn: [], missing: [] }, problems: [] }, {
            extensionRoot: EXT_ROOT,
            hooks: {
                pairing: {
                    authenticate: (req) => (String(req.headers.cookie ?? '').includes('tom_remote=good') ? { deviceId: 'd1' } : undefined),
                    answerUnpaired: (_q, res) => { res.writeHead(401); res.end(); },
                    answerPairing: (_q, res) => { res.writeHead(401); res.end(); },
                },
                bridge,
                panels: getRemoteServerHooks().panels,
            },
        });
        t.after(async () => { bridge.disposeAll(); await server.close(); configureWindowRequests(undefined, undefined); });
        const get = (p: string): Promise<{ status: number; body: string }> => new Promise((resolve, reject) => {
            http.get({ hostname: '::1', port, path: p, headers: { cookie: 'tom_remote=good' }, agent: false }, (res) => {
                let body = '';
                res.on('data', (c) => { body += c; });
                res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
            }).on('error', reject);
        });
        const page = await get('/w/all/remoteTestPage');
        assert.equal(page.status, 200);
        assert.match(page.body, /<script src="\/remote\/host\.js" nonce="[^"]+"><\/script>/);
        assert.equal((await get('/media/remoteTestPage/main.js')).status, 200, 'the registered page\'s files');
        assert.equal((await get('/remote/host.js')).status, 200);
        assert.equal((await get('/remote/nav.css')).status, 200);
        assert.equal((await get('/remote/theme-dark.css')).status, 200);

        sessions.length = 0;
        const ws = new WebSocket(`ws://[::1]:${port}/live?page=remoteTestPage`, { headers: { cookie: 'tom_remote=good' }, origin: `http://localhost:${port}` });
        const frames: any[] = [];
        ws.on('message', (d) => frames.push(JSON.parse(d.toString())));
        await new Promise((r) => ws.once('open', r));
        const until = async (what: string, ok: () => boolean): Promise<void> => { for (let i = 0; i < 200 && !ok(); i++) { await tick(25); } assert.ok(ok(), what); };
        ws.send(JSON.stringify(openFrame()));
        await until('opened', () => frames.some((f) => f.t === 'opened'));
        ws.send(JSON.stringify({ v: 1, t: 'msg', seq: 1, message: { type: 'ready' } }));
        await until('the state posted back', () => frames.some((f) => f.t === 'post'));
        assert.deepEqual(frames.find((f) => f.t === 'post'), { v: 1, t: 'post', seq: 1, message: { type: 'state', label: 'for iPhone Safari', count: 0 } });
        assert.deepEqual(sessions[0].got, ['ready'], 'the message reached its session');

        // An action for the second window: a request file; that window takes it and replies; the page gets `result`.
        ws.send(JSON.stringify({ v: 1, t: 'msg', seq: 2, message: { type: 'act' } }));
        await until('the request written', () => fs.existsSync(path.join(requests, 'requests', '_quest', 'q2')) && fs.readdirSync(path.join(requests, 'requests', '_quest', 'q2')).length > 0);
        configureWindowRequests(requests, 'w2', 'q2');
        const resumed: string[] = [];
        assert.equal(takeWindowRequests({ answerAsk: () => false, resumeRun: (run) => { resumed.push(run); return true; } }), 1);
        configureWindowRequests(requests, 'w1');
        assert.deepEqual(resumed, ['r1']);
        await until('the result', () => frames.some((f) => f.t === 'result'));
        assert.deepEqual(frames.find((f) => f.t === 'result'), { v: 1, t: 'result', ref: 2, ok: true, state: 'done', text: 'done' });
        ws.close();
    });

    test('RBR-8: the page\'s log frames', () => {
        const lines: string[] = [];
        const bridge = bridgeWith({ log: (l) => lines.push(l) });
        const phone = fakeChannel('d1');
        bridge.attach(phone.channel);
        phone.emit(openFrame());
        const before = phone.frames.length;
        phone.emit({ v: 1, t: 'log', level: 'error', text: 'script error: x is undefined (/media/queueEditor/main.js:12:3)' });
        phone.emit({ v: 1, t: 'log', level: 'info', text: 'tap while reconnecting: button.run-tab "lane1"' });
        assert.deepEqual(lines.filter((l) => l.includes(' page ')), [
            '[bridge] device d1 page remoteTestPage of all: error — script error: x is undefined (/media/queueEditor/main.js:12:3)',
            '[bridge] device d1 page remoteTestPage of all: info — tap while reconnecting: button.run-tab "lane1"',
        ]);
        assert.equal(phone.frames.length, before, 'nothing answered');
        for (let i = 0; i < REMOTE_PAGE_LOGS + 5; i++) { phone.emit({ v: 1, t: 'log', level: 'error', text: `loop ${i}` }); }
        assert.equal(lines.filter((l) => l.includes(' page ')).length, REMOTE_PAGE_LOGS, 'capped per connection');
        assert.match(lines.filter((l) => l.includes(' page ')).at(-1)!, /further page logs of this connection dropped/);
        // A relayed page (another window's): logged here too; its frames still go to the owning window unchanged.
        const relayedFrames: string[] = [];
        const relayLines: string[] = [];
        const relaying = bridgeWith({
            log: (l) => relayLines.push(l),
            relay: { connect: async (ch: any) => { ch.onMessage((m: any) => relayedFrames.push(m.message)); } } as never,
        });
        (relaying as any).relayOf = () => ({ windowId: 'w2' });
        const phone2 = fakeChannel('d1');
        relaying.attach(phone2.channel);
        phone2.emit(openFrame('w2', 'windowPage'));
        phone2.emit({ v: 1, t: 'log', level: 'error', text: 'script error in the relayed page' });
        assert.ok(relayLines.some((l) => l.endsWith('error — script error in the relayed page')), relayLines.join('\n'));
        bridge.disposeAll();
        relaying.disposeAll();
    });
});
