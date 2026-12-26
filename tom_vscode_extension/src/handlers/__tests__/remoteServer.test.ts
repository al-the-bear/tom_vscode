/**
 * The Remote Server (src/handlers/remoteServer-handler.ts): the controller as the MCP controller's tests, the window's
 * session (the master lock, the master quest, Start and Stop writing `enabled`), the activation with the user-global
 * settings file, and an integration test on localhost with real listeners — HTTP on `::1`, HTTPS on `127.0.0.1`
 * standing in for a network address (its certificate made by `openssl` and signed by the shipped authority), the
 * plain port + 1.
 *
 *   RSV-1 the controller: idempotent start, concurrent starts collapse onto one bind, status, stop, restart, refresh
 *         taking a new plan, a failed start reported, onChange on each transition
 *   RSV-2 the session (a Stop from the remote too, naming the device): serves only the master quest with `enabled` on; a live lock of another window refused (the
 *         note), a stale one taken over; the settings reconcile (off → stop and release; listen settings → restart;
 *         turned on → start); Start and Stop write `enabled`; Start outside the master says where it runs
 *   RSV-3 activation: started only with `enabled` and `startOnStartup` on in the master quest's window; the `remote`
 *         block of the window state file; Stop writes `enabled: false` into the user-global file
 *   RSV-4 localhost integration: the authority on the main port and on port + 1 (only there), a request without a
 *         device 401, with the pairing hook's device served (the bridge's page, a registered panel's file with the
 *         security headers), a wrong Host 403, an address no longer served 403, a refused path 400, HTTPS verified
 *         against the shipped authority; the service worker with `Service-Worker-Allowed: /`, the manifest naming this
 *         machine, the icons, the push routes on the push hook (a paired device; a wrong Origin 403)
 *   RSV-5 the live channel: upgraded with the Origin and device checks (wrong Origin 403, no device 401), frames to the
 *         bridge as {deviceId, pageId, message} and back, 10 new channels a minute then 429, revoke closes with 4003,
 *         stop closes with 4001 and frees the ports
 *   RSV-6 a busy port reported per address and the other listeners started; nothing bindable rejects; an address that
 *         vanishes loses its listener
 */

/* eslint-disable @typescript-eslint/naming-convention -- HTTP header names and file names are keys here */
/* eslint-disable @typescript-eslint/no-explicit-any -- the fakes and the stub */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as http from 'http';
import * as https from 'https';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'remote-server-')));
const HOME = path.join(SANDBOX, 'home');
const WS = path.join(SANDBOX, 'ws');
fs.mkdirSync(path.join(HOME, '.tom', 'vscode'), { recursive: true });
fs.mkdirSync(path.join(WS, '_ai', 'quests', 'al_the_bear'), { recursive: true });
fs.mkdirSync(path.join(WS, '.tom'), { recursive: true });
fs.writeFileSync(path.join(WS, '.tom', 'tom_vscode_extension.json'), '{}\n');
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const vs = installVscodeStub({ workspaceFolders: [WS] });
(vs.stub as any).workspace.workspaceFile = { fsPath: path.join(WS, 'al_the_bear.code-workspace'), scheme: 'file' };

import { WebSocket } from 'ws';
import {
    REMOTE_CLOSE_REVOKED, REMOTE_CLOSE_STOPPED, RemoteServerController, createRemoteRequestHandler, createRemoteServerSession, registerRemoteServer,
    startRemoteServer, type RemoteBridgeHook, type RemoteLiveChannel, type RemoteLiveMessage, type RemoteServerHooks, type RemoteServerPlan, type RunningRemoteServer,
} from '../remoteServer-handler.js';
import { REMOTE_CONTROL_DEFAULTS } from '../../utils/remoteControlSettings.js';
import type { ResolvedRemoteControlSettings } from '../../utils/sendToChatConfig.js';
import { createPanelAllowList } from '../../utils/remoteRoutes.js';
import { RemoteMasterLock } from '../../services/remoteMasterLock.js';
import { ensureRemoteServerCertificate, findOpenssl, readRemoteAuthority, remoteAuthorityFolder, remoteMobileconfig } from '../../services/remoteCertificates.js';
import { TomAiConfiguration } from '../../utils/tomAiConfiguration.js';
import { readWindowState } from '../../services/windowState.js';

const settingsOf = (over: Partial<ResolvedRemoteControlSettings> = {}): ResolvedRemoteControlSettings => ({ ...JSON.parse(JSON.stringify(REMOTE_CONTROL_DEFAULTS)), ...over });
const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** A port free on both loopback addresses, with port + 1 free too. */
async function freePort(): Promise<number> {
    for (let i = 0; i < 50; i++) {
        const port = 20000 + Math.floor(Math.random() * 30000);
        const ok = await Promise.all(['127.0.0.1', '::1'].flatMap((h) => [port, port + 1].map((p) => new Promise<boolean>((resolve) => {
            const s = net.createServer();
            s.once('error', () => resolve(false));
            s.listen(p, h, () => s.close(() => resolve(true)));
        }))));
        if (ok.every(Boolean)) { return port; }
    }
    throw new Error('no free port');
}

/** A fake running server for the controller tests. */
function fakeRunning(port: number, log: string[]): RunningRemoteServer {
    let plans = 0;
    return {
        port,
        listeners: [{ address: '127.0.0.1', port, kind: 'http', url: `http://localhost:${port}/` }],
        get problems() { return plans ? ['VPN address not found (10.8.0.0/16)'] : []; },
        channelCount: 0,
        update: async () => { plans++; log.push('update'); },
        closeDeviceChannels: () => 0,
        close: async () => { log.push('close'); },
    };
}

describe('the Remote Server', () => {
    test('RSV-1: the controller', async () => {
        const log: string[] = [];
        const changes: boolean[] = [];
        let binds = 0;
        const controller = new RemoteServerController({
            plan: async (s) => { log.push(`plan ${s.port}`); return { port: s.port, addresses: { localhost: ['127.0.0.1'], lan: [], vpn: [], missing: [] }, problems: [] }; },
            bind: async (p) => { binds++; await tick(5); return fakeRunning(p.port, log); },
            onChange: (s) => changes.push(s.running),
        });
        assert.deepEqual(controller.status, { running: false, urls: [], problems: [] });
        const [a, b] = await Promise.all([controller.start(settingsOf({ port: 19400 })), controller.start(settingsOf({ port: 19400 }))]);
        assert.equal(a, b);
        assert.equal(binds, 1, 'one bind for two starts');
        assert.equal(await controller.start(settingsOf()), a, 'idempotent');
        assert.deepEqual(controller.status, { running: true, port: 19400, urls: ['http://localhost:19400/'], problems: [], channels: 0 });
        await controller.refresh(settingsOf());
        assert.deepEqual(controller.status.problems, ['VPN address not found (10.8.0.0/16)'], 'refresh took the new plan');
        await controller.restart(settingsOf({ port: 19500 }));
        assert.equal(controller.status.port, 19500);
        await controller.stop();
        await controller.stop();
        assert.equal(controller.isRunning, false);
        assert.deepEqual(changes, [true, true, false, true, false]);
        await controller.refresh(settingsOf());
        const failing = new RemoteServerController({ plan: async () => { throw new Error('no addresses'); }, bind: async () => { throw new Error('never'); } });
        await assert.rejects(failing.start(settingsOf()), /no addresses/);
        assert.deepEqual(failing.status, { running: false, urls: [], problems: ['no addresses'] });
    });

    test('RSV-2: the session', async () => {
        const lockFolder = path.join(SANDBOX, 'lock-session');
        let current = settingsOf({ enabled: true, masterQuest: 'al_the_bear' });
        const written: boolean[] = [];
        const blocks: Array<unknown> = [];
        const told: string[] = [];
        const log: string[] = [];
        const planOf = async (s: ResolvedRemoteControlSettings): Promise<RemoteServerPlan> => ({ port: s.port, addresses: { localhost: ['127.0.0.1'], lan: [], vpn: [], missing: [] }, problems: [] });
        const controller = new RemoteServerController({
            plan: planOf,
            bind: async (p) => fakeRunning(p.port, log),
            onChange: (s) => blocks.push({ running: s.running }),
        });
        const wiring = (windowId: string, quest: string, pid: number) => createRemoteServerSession({
            windowId, quest, extensionRoot: EXT_ROOT, pid,
            readSettings: () => current,
            writeEnabled: (on) => { written.push(on); current = { ...current, enabled: on }; },
            settingsFile: path.join(SANDBOX, 'unused.yaml'),
            writeRemoteBlock: (b) => blocks.push(b),
            log: (l) => log.push(l),
            inform: (m) => told.push(m),
            lock: new RemoteMasterLock(lockFolder, (p) => p !== 999),
            controller,
        });
        const w1 = wiring('w1', 'al_the_bear', 111);
        await w1.reconcile({ startIfOff: true });
        assert.equal(controller.isRunning, true);
        assert.equal(new RemoteMasterLock(lockFolder).read()?.windowId, 'w1');

        // A second window of the master quest: the lock refuses it.
        const other = new RemoteServerController({ plan: planOf, bind: async () => { throw new Error('must not bind'); } });
        const w2 = createRemoteServerSession({
            windowId: 'w2', quest: 'al_the_bear', extensionRoot: EXT_ROOT, pid: 222, readSettings: () => current, writeEnabled: () => undefined,
            settingsFile: '', writeRemoteBlock: (b) => blocks.push(b), log: (l) => log.push(l), inform: (m) => told.push(m),
            lock: new RemoteMasterLock(lockFolder, () => true), controller: other,
        });
        await w2.reconcile({ startIfOff: true });
        assert.equal(other.isRunning, false);
        assert.match(log.join('\n'), /not started: the master runs in another window/);
        assert.match(JSON.stringify(blocks[blocks.length - 1]), /the master runs in another window/);
        await w2.dispose();

        // Listen settings changed: restart; turned off: stop and release.
        current = { ...current, port: 19555 };
        await w1.reconcile();
        assert.equal(controller.status.port, 19555);
        current = { ...current, enabled: false };
        await w1.reconcile();
        assert.equal(controller.isRunning, false);
        assert.equal(new RemoteMasterLock(lockFolder).read(), undefined, 'released');
        current = { ...current, enabled: true };
        await w1.reconcile();
        assert.equal(controller.isRunning, true, 'turned on again: started');
        current = { ...current, masterQuest: 'vscode_extension' };
        await w1.reconcile();
        assert.equal(controller.isRunning, false, 'no longer the master quest');
        assert.equal(blocks[blocks.length - 1], undefined, 'not the master: no remote block');

        // Start and Stop write enabled.
        current = { ...current, enabled: false, masterQuest: 'al_the_bear' };
        await w1.startCommand();
        assert.deepEqual(written, [true]);
        assert.equal(controller.isRunning, true);
        assert.match(told[told.length - 1], /^Remote control started: http:\/\/localhost:19555\//);
        await w1.stopCommand();
        assert.deepEqual(written, [true, false]);
        assert.equal(controller.isRunning, false);
        assert.equal(told[told.length - 1], 'Remote control stopped.');
        // Stopped from the remote (the header bar's menu, 03_rmc10): the same stop, `enabled: false` written, the desk told who.
        await w1.startCommand();
        await w1.stopCommand('iPhone Safari');
        assert.deepEqual(written, [true, false, true, false]);
        assert.equal(controller.isRunning, false);
        assert.equal(told[told.length - 1], 'The remote control was stopped from iPhone Safari: Start it here to turn it on again.');
        const elsewhere = wiring('w3', 'vscode_extension', 333);
        await elsewhere.startCommand();
        assert.equal(controller.isRunning, false);
        assert.match(told[told.length - 1], /runs in the window of the master quest al_the_bear, not here \(vscode_extension\)/);
        // A stale lock (its process gone) is taken over.
        fs.writeFileSync(path.join(lockFolder, 'master.lock'), JSON.stringify({ windowId: 'gone', pid: 999, quest: 'al_the_bear', heartbeat: new Date().toISOString() }));
        await w1.startCommand();
        assert.equal(controller.isRunning, true);
        assert.match(log.join('\n'), /took over the master lock of window gone/);
        await w1.dispose();
        await elsewhere.dispose();
        assert.equal(controller.isRunning, false);
    });

    test('RSV-3: activation', async () => {
        const port = await freePort();
        const userFile = path.join(HOME, '.tom', 'vscode', 'tom_vscode_extension.user.yaml');
        const context = (): any => ({ subscriptions: [] as Array<{ dispose(): unknown }>, extensionPath: EXT_ROOT });
        const write = (rc: Record<string, unknown>): void => { fs.writeFileSync(userFile, `remoteControl:\n${Object.entries(rc).map(([k, v]) => `  ${k}: ${JSON.stringify(v)}`).join('\n')}\n`); };
        TomAiConfiguration.init({ subscriptions: [], extensionPath: EXT_ROOT } as any);
        const dispose = async (ctx: any, session: any): Promise<void> => { await session.dispose(); for (const s of ctx.subscriptions) { s.dispose(); } };
        const base = { enabled: true, startOnStartup: true, masterQuest: 'al_the_bear', port, localNetwork: false, vpnRanges: [] };

        write({ ...base, startOnStartup: false });
        TomAiConfiguration.instance.reload();
        let ctx = context();
        let session = registerRemoteServer(ctx, { windowId: 'wa', quest: 'al_the_bear' });
        await tick(2700);
        assert.equal(session.controller.isRunning, false, 'startOnStartup off: not started');
        assert.match(JSON.stringify(readWindowState('wa')?.remote), /startOnStartup is off/);
        await dispose(ctx, session);

        write(base);
        TomAiConfiguration.instance.reload();
        ctx = context();
        session = registerRemoteServer(ctx, { windowId: 'wb', quest: 'vscode_extension' });
        await tick(2700);
        assert.equal(session.controller.isRunning, false, 'another quest\'s window: not started');
        await dispose(ctx, session);

        ctx = context();
        session = registerRemoteServer(ctx, { windowId: 'wc', quest: 'al_the_bear' });
        await tick(2700);
        assert.equal(session.controller.isRunning, true, 'the master quest, enabled and startOnStartup: started');
        assert.deepEqual(readWindowState('wc')?.remote, { running: true, urls: [`http://localhost:${port}/`] });
        await session.stopCommand();
        TomAiConfiguration.instance.reload();
        assert.match(fs.readFileSync(userFile, 'utf8'), /enabled: false/, 'Stop wrote enabled into the user-global file');
        assert.deepEqual(readWindowState('wc')?.remote, { running: false, urls: [] });
        await dispose(ctx, session);
    });

    test('RSV-4 to RSV-6: on localhost', async (t) => {
        const openssl = await findOpenssl();
        if (!openssl.found) { t.skip('no openssl: the HTTPS listener cannot be tested'); return; }
        const authority = readRemoteAuthority(remoteAuthorityFolder(EXT_ROOT));
        const cert = await ensureRemoteServerCertificate({ folder: path.join(SANDBOX, 'remote'), authority, addresses: ['127.0.0.1'], openssl });
        const port = await freePort();
        const attached: RemoteLiveChannel[] = [];
        const messages: RemoteLiveMessage[] = [];
        const bridge: RemoteBridgeHook = {
            servePage: (_req, res, ctx) => { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end(`page ${ctx.route.kind} for ${ctx.deviceId}`); },
            attach: (ch) => { attached.push(ch); ch.onMessage((m) => { messages.push(m); ch.send(`echo ${m.message}`); }); },
        };
        const hooks: RemoteServerHooks = {
            pairing: {
                authenticate: (req) => {
                    const m = /(?:^|;\s*)tom_remote=(good|other)(?:;|$)/.exec(String(req.headers.cookie ?? ''));
                    return m ? { deviceId: m[1] === 'good' ? 'd1' : 'd2' } : undefined;
                },
                answerUnpaired: (_req, res) => { res.writeHead(401); res.end('pair first'); },
                answerPairing: (_req, res) => { res.writeHead(200); res.end('pairing page'); },
            },
            bridge,
            push: { answer: (_req, res, ctx) => { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end(`push ${ctx.route.kind} for ${ctx.deviceId}`); } },
            panels: createPanelAllowList(['statusPage']),
        };
        const plan = (lan: string[]): RemoteServerPlan => ({
            port,
            addresses: { localhost: ['::1'], lan, vpn: [], missing: [] },
            tls: { cert: fs.readFileSync(cert.certFile, 'utf8'), key: fs.readFileSync(cert.keyFile, 'utf8') },
            authority: { certPem: authority.certPem, mobileconfig: remoteMobileconfig(authority), fingerprint256: authority.fingerprint256 },
            problems: [],
        });
        const server = await startRemoteServer(plan(['127.0.0.1']), { extensionRoot: EXT_ROOT, hooks });
        let serverClosed = false;
        t.after(async () => { if (!serverClosed) { await server.close(); } });
        assert.deepEqual(server.listeners.map((l) => `${l.kind} ${l.url}`).sort(), [
            `authority http://127.0.0.1:${port + 1}/ca.crt`, `http http://localhost:${port}/`, `https https://127.0.0.1:${port}/`,
        ]);

        const get = (url: string, headers: Record<string, string> = {}, method = 'GET'): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> => new Promise((resolve, reject) => {
            // The path is sent as written (new URL() would remove `%2e%2e` segments before the server sees them).
            const m = /^(https?):\/\/(\[[^\]]+\]|[^/:]+):(\d+)(\/.*)$/.exec(url)!;
            const lib = m[1] === 'https' ? https : http;
            const req = lib.request({ protocol: `${m[1]}:`, hostname: m[2].replace(/^\[|\]$/g, ''), port: Number(m[3]), path: m[4], method, headers, ...(m[1] === 'https' ? { ca: authority.certPem, servername: '' } : {}) }, (res) => {
                let body = '';
                res.on('data', (c) => { body += c; });
                res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
            });
            req.on('error', reject);
            req.end();
        });
        const L = `http://[::1]:${port}`;
        const S = `https://127.0.0.1:${port}`;
        const good = { cookie: 'tom_remote=good' };

        await t.test('RSV-4: requests', async () => {
            const ca = await get(`${L}/ca.crt`);
            assert.equal(ca.status, 200);
            assert.equal(ca.body, authority.certPem);
            assert.equal(ca.headers['x-content-type-options'], 'nosniff');
            assert.match(String(ca.headers['content-type']), /x509-ca-cert/);
            assert.match((await get(`${L}/ca.mobileconfig`)).body, /com\.apple\.security\.root/);
            const plain = await get(`http://127.0.0.1:${port + 1}/ca.crt`);
            assert.equal(plain.status, 200, 'the authority on port + 1');
            assert.equal((await get(`http://127.0.0.1:${port + 1}/ca.mobileconfig`)).status, 200);
            assert.equal((await get(`http://127.0.0.1:${port + 1}/`, good)).status, 404, 'port + 1 serves nothing else');
            await assert.rejects(get(`http://[::1]:${port + 1}/ca.crt`), /ECONNREFUSED/, 'no port + 1 on localhost');
            const unpaired = await get(`${L}/`);
            assert.deepEqual([unpaired.status, unpaired.body], [401, 'pair first']);
            assert.equal((await get(`${L}/media/statusPage/main.js`)).status, 401, 'a file without a device');
            assert.deepEqual([(await get(`${L}/pair`)).status, (await get(`${L}/pair`)).body], [200, 'pairing page']);
            const page = await get(`${L}/w/w1_abc/statusPage`, good);
            assert.deepEqual([page.status, page.body], [200, 'page windowPage for d1']);
            const file = await get(`${L}/media/statusPage/main.js`, good);
            assert.equal(file.status, 200);
            assert.equal(file.body, fs.readFileSync(path.join(EXT_ROOT, 'media', 'statusPage', 'main.js'), 'utf8'));
            assert.match(String(file.headers['content-security-policy']), /script-src 'self'/);
            assert.equal(file.headers['referrer-policy'], 'no-referrer');
            assert.equal((await get(`${L}/media/qaPanel/main.js`, good)).status, 404, 'a panel not registered');
            assert.equal((await get(`${L}/media/statusPage/%2e%2e/%2e%2e/package.json`, good)).status, 400);
            assert.equal((await get(`${L}/`, { ...good, host: 'evil.example' })).status, 403, 'a wrong Host header');
            assert.equal((await get(`${L}/`, { ...good, host: `localhost:${port + 7}` })).status, 403, 'a wrong port in the Host header');
            assert.equal((await get(`${L}/live`, good)).status, 426);
            // Push (part-notifications): the service worker covers every page; the manifest names this machine; the
            // push routes go to the push hook for a paired device, a subscription only from one of this server's pages.
            const sw = await get(`${L}/remote/sw.js`, good);
            assert.deepEqual([sw.status, sw.headers['service-worker-allowed']], [200, '/']);
            const manifest = await get(`${L}/remote/manifest.webmanifest`, good);
            assert.equal(JSON.parse(manifest.body).name, `Tom AI Remote — ${os.hostname().replace(/\.local$/, '')}`);
            assert.match(String(manifest.headers['content-type']), /manifest\+json/);
            assert.equal((await get(`${L}/remote/icons/icon-192.png`, good)).status, 200);
            assert.deepEqual([(await get(`${L}/remote/push/key`, good)).body], ['push pushKey for d1']);
            assert.equal((await get(`${L}/remote/push/key`)).status, 401, 'push needs a paired device');
            assert.equal((await get(`${L}/remote/push/subscribe`, { ...good, origin: 'https://evil.example' }, 'POST')).status, 403, 'a wrong Origin');
            assert.deepEqual([(await get(`${L}/remote/push/subscribe`, { ...good, origin: `http://localhost:${port}` }, 'POST')).body], ['push pushSubscribe for d1']);
            const secure = await get(`${S}/`, good);
            assert.deepEqual([secure.status, secure.body], [200, 'page start for d1'], 'HTTPS verified against the shipped authority');
            // An address that is no longer served: 403 before anything else.
            const handler = createRemoteRequestHandler({ plan: plan(['127.0.0.1']), deps: { extensionRoot: EXT_ROOT, hooks } }, port, true);
            let status = 0;
            const res: any = { headersSent: false, writeHead: (s: number) => { status = s; }, end: () => undefined };
            handler({ socket: { localAddress: '192.168.1.99' }, headers: { host: `192.168.1.99:${port}`, cookie: 'tom_remote=good' }, method: 'GET', url: '/' } as any, res);
            assert.equal(status, 403);
        });

        await t.test('RSV-5: the live channel', async () => {
            const open = (opts: { origin?: string; cookie?: string; page?: string } = {}): Promise<{ ws?: WebSocket; status?: number }> => new Promise((resolve) => {
                const ws = new WebSocket(`ws://[::1]:${port}/live${opts.page ? `?page=${opts.page}` : ''}`, {
                    headers: { ...(opts.cookie ? { cookie: opts.cookie } : {}) },
                    ...(opts.origin ? { origin: opts.origin } : {}),
                });
                ws.once('open', () => resolve({ ws }));
                ws.once('unexpected-response', (_req, res) => { resolve({ status: res.statusCode }); ws.terminate(); });
                ws.once('error', () => resolve({}));
            });
            const origin = `http://localhost:${port}`;
            assert.equal((await open({ origin: 'https://evil.example', cookie: 'tom_remote=good' })).status, 403, 'a wrong Origin');
            assert.equal((await open({ cookie: 'tom_remote=good' })).status, 403, 'no Origin');
            assert.equal((await open({ origin })).status, 401, 'no device');
            const { ws } = await open({ origin, cookie: 'tom_remote=good', page: 'p1' });
            assert.ok(ws);
            const echoed = new Promise<string>((resolve) => ws!.once('message', (d) => resolve(d.toString())));
            ws!.send('hello');
            assert.equal(await echoed, 'echo hello');
            assert.deepEqual(messages, [{ deviceId: 'd1', pageId: 'p1', message: 'hello' }]);
            assert.equal(attached[0].deviceId, 'd1');
            assert.equal(server.channelCount, 1);
            // Revoke closes it with 4003.
            const revoked = new Promise<number>((resolve) => ws!.once('close', (code) => resolve(code)));
            assert.equal(server.closeDeviceChannels('d1'), 1);
            assert.equal(await revoked, REMOTE_CLOSE_REVOKED);
            // Ten new channels a minute, then 429.
            const more: WebSocket[] = [];
            for (let i = 0; i < 9; i++) { more.push((await open({ origin, cookie: 'tom_remote=good' })).ws!); }
            assert.equal(more.filter(Boolean).length, 9);
            assert.equal((await open({ origin, cookie: 'tom_remote=good' })).status, 429);
            for (const m of more) { m.terminate(); }
        });

        await t.test('RSV-6: busy ports, vanished addresses, stop', async () => {
            await server.update(plan([]));
            assert.deepEqual(server.listeners.map((l) => l.kind), ['http'], 'the vanished address lost its HTTPS and authority listeners');
            await assert.rejects(get(`${S}/`, good), /ECONNREFUSED|ECONNRESET|socket hang up/, 'a reused keep-alive socket is reset or hung up, a new one refused');
            await server.update(plan(['127.0.0.1']));
            assert.equal(server.listeners.length, 3, 'and gets them back');
            // Stop: open channels closed with 4001, the ports free again.
            const ws = new WebSocket(`ws://[::1]:${port}/live`, { headers: { cookie: 'tom_remote=other' }, origin: `http://localhost:${port}` });
            await new Promise((r) => ws.once('open', r));
            const closed = new Promise<[number, string]>((resolve) => ws.once('close', (code, reason) => resolve([code, reason.toString()])));
            await server.close();
            serverClosed = true;
            assert.deepEqual(await closed, [REMOTE_CLOSE_STOPPED, 'remote control stopped']);
            await assert.rejects(get(`${L}/ca.crt`), /ECONNREFUSED|ECONNRESET|socket hang up/);

            // A port busy on one address: reported, the other listeners start.
            const blocker = net.createServer();
            await new Promise<void>((r) => blocker.listen(port, '127.0.0.1', () => r()));
            try {
                const partial = await startRemoteServer(plan(['127.0.0.1']), { extensionRoot: EXT_ROOT, hooks });
                assert.deepEqual(partial.problems, [`port ${port} on 127.0.0.1 is in use`]);
                assert.deepEqual(partial.listeners.map((l) => l.kind).sort(), ['authority', 'http']);
                assert.equal((await get(`${L}/ca.crt`)).status, 200);
                await partial.close();
                const onlyBusy: RemoteServerPlan = { ...plan([]), addresses: { localhost: ['127.0.0.1'], lan: [], vpn: [], missing: [] } };
                await assert.rejects(startRemoteServer(onlyBusy, { extensionRoot: EXT_ROOT, hooks }), /could not listen anywhere: port \d+ on 127\.0\.0\.1 is in use/);
            } finally {
                await new Promise<void>((r) => blocker.close(() => r()));
            }
        });
    });
});
