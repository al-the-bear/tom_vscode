/**
 * The remote's push files in the browser (media/remote/sw.js in a fake service worker scope, media/remote/push.js in
 * JSDOM), with fakes of the push and notification APIs.
 *
 *   RPD-1 sw.js: a push shows the notification from the payload (title, body, tag, the entry's URL), closes the shown
 *         ones whose tag is no longer open, sets the app badge; a click focuses an open remote tab on the entry's URL, or
 *         opens one; a changed subscription is sent again
 *   RPD-2 push.js: on an iPhone outside the installed app the home-screen hint; blocked permission named; else Turn on
 *         notifications — its tap asks the permission, registers /remote/sw.js for /, subscribes with the server's key
 *         and posts the subscription; then "Notifications on"; a page that opens closes stale notifications
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- the fakes */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join } from 'path';
import * as vm from 'vm';
import { JSDOM } from 'jsdom';

const ROOT = join(__dirname, '..', '..', '..');
const read = (...p: string[]): string => readFileSync(join(ROOT, ...p), 'utf-8');
const tick = (ms = 10): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** A notification shown (fake). */
const note = (tag: string, closed: string[]): any => ({ tag, close: () => closed.push(tag) });

describe('the remote\'s push files in the browser', () => {
    test('RPD-1: the service worker', async () => {
        const listeners: Record<string, (e: any) => void> = {};
        const shown: any[] = [];
        const closed: string[] = [];
        const badges: number[] = [];
        const navigated: string[] = [];
        const opened: string[] = [];
        const posted: any[] = [];
        let clientList: any[] = [];
        const self: any = {
            location: { origin: 'https://10.8.0.1:19400' },
            navigator: { setAppBadge: async (n: number) => { badges.push(n); }, clearAppBadge: async () => { badges.push(0); } },
            addEventListener: (type: string, fn: (e: any) => void) => { listeners[type] = fn; },
            skipWaiting: () => undefined,
            clients: { claim: async () => undefined },
            // A strict decoder, as the browser's: wrong padding throws.
            atob: (s: string) => { if (s.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(s)) { throw new Error('invalid characters'); } return Buffer.from(s, 'base64').toString('binary'); },
            registration: {
                showNotification: async (title: string, opts: any) => { shown.push({ title, ...opts }); },
                getNotifications: async () => [note('ask:old', closed), note('ask:open', closed), note('tom-remote-test', closed)],
                pushManager: { subscribe: async (o: any) => ({ toJSON: () => ({ endpoint: 'https://push/new', key: o.applicationServerKey.length }) }) },
            },
        };
        const clients = {
            matchAll: async () => clientList,
            openWindow: async (url: string) => { opened.push(url); },
        };
        const fetch = async (url: string, opts: any = {}): Promise<any> => {
            if (url === '/remote/push/key') { return { json: async () => ({ publicKey: Buffer.alloc(65, 4).toString('base64url') }) }; }
            posted.push([url, opts.method, JSON.parse(opts.body)]);
            return { ok: true };
        };
        // eslint-disable-next-line @typescript-eslint/naming-convention -- the scope's globals
        vm.runInNewContext(read('media', 'remote', 'sw.js'), { self, clients, fetch, URL, Uint8Array, Array, Promise, JSON });
        const run = async (type: string, event: any): Promise<void> => {
            let wait: Promise<unknown> = Promise.resolve();
            listeners[type]({ ...event, waitUntil: (p: Promise<unknown>) => { wait = p; } });
            await wait;
        };
        await run('push', { data: { json: () => ({ v: 1, tag: 'ask:new', title: 'Ship tonight?', body: '1. Ship?', url: '/w/w2/qaPanel?ask=new', open: 2, openTags: ['ask:open', 'ask:new'] }) } });
        assert.deepEqual(shown.map((s) => [s.title, s.body, s.tag, s.data.url]), [['Ship tonight?', '1. Ship?', 'ask:new', '/w/w2/qaPanel?ask=new']]);
        assert.deepEqual(closed, ['ask:old'], 'a shown entry no longer open is closed (the test push stays)');
        assert.deepEqual(badges, [2], 'the app badge');
        // A click: an open remote tab navigated and focused; without one a new window.
        let focused = false;
        clientList = [{ url: 'https://10.8.0.1:19400/', navigate: async (u: string) => { navigated.push(u); return { focus: async () => { focused = true; } }; } }];
        await run('notificationclick', { notification: { close: () => undefined, data: { url: '/w/w2/qaPanel?ask=new' } } });
        assert.deepEqual(navigated, ['/w/w2/qaPanel?ask=new']);
        assert.equal(focused, true);
        clientList = [];
        await run('notificationclick', { notification: { close: () => undefined, data: { url: '/w/all/userNotifications' } } });
        assert.deepEqual(opened, ['/w/all/userNotifications']);
        // A changed subscription: subscribed again with the key and sent.
        await run('pushsubscriptionchange', {});
        assert.deepEqual(posted, [['/remote/push/subscribe', 'POST', { endpoint: 'https://push/new', key: 65 }]]);
        // An unreadable payload still shows something.
        await run('push', { data: { json: () => { throw new Error('x'); } } });
        assert.equal(shown.at(-1).title, 'Tom AI');
    });

    test('RPD-2: Turn on notifications', async (t) => {
        const page = (opts: { ua?: string; sw?: boolean; permission?: string; subscribed?: boolean }): any => {
            const dom = new JSDOM('<body><header><span id="tomNavPush"></span></header></body>', { runScripts: 'outside-only', url: 'https://10.8.0.1:19400/' });
            const w = dom.window as any;
            Object.defineProperty(w.navigator, 'userAgent', { value: opts.ua ?? 'Mozilla/5.0 (Macintosh)', configurable: true });
            t.after(() => w.close());
            const calls: any[] = [];
            let subscription: any = opts.subscribed ? { endpoint: 'x' } : null;
            const shownNotes = [note('ask:old', calls), note('ask:open', calls)];
            const reg = {
                pushManager: {
                    getSubscription: async () => subscription,
                    subscribe: async (o: any) => { calls.push(['subscribe', o.userVisibleOnly, o.applicationServerKey.length]); subscription = { toJSON: () => ({ endpoint: 'https://web.push.apple.com/s', keys: { p256dh: 'P', auth: 'A' } }) }; return subscription; },
                },
                getNotifications: async () => shownNotes,
            };
            if (opts.sw !== false) {
                Object.defineProperty(w.navigator, 'serviceWorker', { value: {
                    getRegistration: async () => reg,
                    register: async (url: string, o: any) => { calls.push(['register', url, o.scope]); return reg; },
                    ready: Promise.resolve(reg),
                }, configurable: true });
                w.PushManager = function () { /* present */ };
                w.Notification = { permission: opts.permission ?? 'default', requestPermission: async () => { calls.push(['permission']); return 'granted'; } };
            }
            w.fetch = async (url: string, o: any = {}) => {
                if (url === '/remote/push/key') { return { ok: true, json: async () => ({ publicKey: Buffer.alloc(65, 4).toString('base64url'), openTags: ['ask:open'] }) }; }
                calls.push(['post', url, JSON.parse(o.body)]);
                return { ok: true, json: async () => ({ ok: true }) };
            };
            w.eval(read('media', 'remote', 'push.js'));
            return { w, calls, slot: () => w.document.getElementById('tomNavPush') };
        };
        const iphone = page({ ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', sw: false });
        await tick();
        assert.equal(iphone.slot().dataset.state, 'install');
        assert.match(iphone.slot().textContent, /install this page on your home screen first — Share › Add to Home Screen/);
        const denied = page({ permission: 'denied' });
        await tick();
        assert.match(denied.slot().textContent, /blocked in this phone's settings/);
        const off = page({});
        await tick();
        const button = off.slot().querySelector('button');
        assert.equal(button.textContent, 'Turn on notifications');
        assert.deepEqual(off.calls.filter((c: any) => typeof c === 'string'), ['ask:old'], 'a page that opens closes stale notifications');
        button.click();
        await tick(30);
        const steps = off.calls.filter((c: any) => Array.isArray(c));
        assert.notEqual(off.slot().dataset.state, 'failed', off.slot().textContent);
        assert.deepEqual(steps, [['permission'], ['register', '/remote/sw.js', '/'], ['subscribe', true, 65], ['post', '/remote/push/subscribe', { endpoint: 'https://web.push.apple.com/s', keys: { p256dh: 'P', auth: 'A' } }]]);
        assert.equal(off.slot().dataset.state, 'on');
        assert.equal(off.slot().textContent, 'Notifications on');
        const on = page({ subscribed: true });
        await tick();
        assert.equal(on.w.__tomRemotePush.state(), 'on');
    });
});
