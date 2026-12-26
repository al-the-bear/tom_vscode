/**
 * The remote control's pairing page (media/remote/pair.html, pair.js) in a JSDOM, `fetch` answered by the test.
 *
 *   RPP-1 the device name guessed from the browser; the certificate note only over HTTPS; the notes present
 *   RPP-2 Pair: POST /pair with the name, the code and the countdown shown, the long poll asked again while pending,
 *         Allow → "Paired" and on to `next`
 *   RPP-3 Deny → "Refused", a timeout → "Nobody answered", 429 → its reason; Try again goes back to the form
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- the JSDOM window */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';

const MEDIA = path.resolve(__dirname, '..', '..', '..', 'media', 'remote');
const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** The page with `init`, its fetch answered by `answer` (by URL, in order). */
function page(init: Record<string, unknown>, answers: Array<{ status: number; body: unknown }>, ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1') {
    const html = fs.readFileSync(path.join(MEDIA, 'pair.html'), 'utf8').replace(/<script[^>]*><\/script>/g, '');
    const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://192.168.68.52:19400/w/w1/qaPanel' });
    const w = dom.window as any;
    const calls: Array<{ url: string; init?: any }> = [];
    const replaced: string[] = [];
    w.__INIT__ = init;
    w.fetch = (url: string, opts?: any) => {
        calls.push({ url, init: opts });
        const a = answers.shift() ?? { status: 200, body: { state: 'pending' } };
        return Promise.resolve({ status: a.status, json: () => Promise.resolve(a.body) });
    };
    w.matchMedia = () => ({ matches: false });
    Object.defineProperty(w.navigator, 'userAgent', { value: ua });
    w.__remotePairGo = (u: string) => replaced.push(u);
    w.eval(fs.readFileSync(path.join(MEDIA, 'pair.js'), 'utf8'));
    const $ = (id: string): any => w.document.getElementById(id);
    return { w, $, calls, replaced, submit: () => $('pairForm').dispatchEvent(new w.Event('submit', { cancelable: true })) };
}

describe('the pairing page', () => {
    test('RPP-1: first paint', () => {
        const p = page({ secure: true, localhost: false, next: '/' }, []);
        assert.equal(p.$('pairName').value, 'iPhone Safari');
        assert.equal(p.$('pairCertificateNote').hidden, false);
        assert.match(p.$('pairInstalledNote').textContent, /pair it from inside the installed page/);
        assert.equal(p.$('pairForm').hidden, false);
        assert.equal(p.$('pairWaiting').hidden, true);
        const local = page({ secure: false, localhost: true, next: '/' }, [], 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36');
        assert.equal(local.$('pairName').value, 'Mac Chrome');
        assert.equal(local.$('pairCertificateNote').hidden, true, 'no certificate on plain localhost');
    });

    test('RPP-2: Pair and Allow', async () => {
        const p = page({ secure: true, localhost: false, next: '/w/w1/qaPanel' }, [
            { status: 201, body: { id: 'abc', code: '482 913', timeoutSeconds: 120 } },
            { status: 200, body: { state: 'pending' } },
            { status: 200, body: { state: 'allowed' } },
        ]);
        p.$('pairName').value = '  Kitchen iPad ';
        p.submit();
        await tick(10);
        assert.equal(p.calls[0].url, '/pair');
        assert.equal(p.calls[0].init.method, 'POST');
        assert.deepEqual(JSON.parse(p.calls[0].init.body), { name: 'Kitchen iPad' });
        assert.equal(p.$('pairCode').textContent, '482 913');
        assert.equal(p.$('pairShownName').textContent, 'Kitchen iPad');
        assert.match(p.$('pairCountdown').textContent, /\(2:00 left\)/);
        assert.deepEqual(p.calls.slice(1).map((c) => c.url), ['/pair/wait?id=abc', '/pair/wait?id=abc'], 'asked again while pending');
        assert.equal(p.$('pairOutcomeText').textContent, 'Paired. Opening the remote control…');
        await tick(700);
        assert.deepEqual(p.replaced, ['/w/w1/qaPanel']);
    });

    test('RPP-3: Deny, timeout, refused', async () => {
        for (const [answer, text] of [[{ state: 'denied' }, 'Refused in VS Code.'], [{ state: 'timeout' }, 'Nobody answered in VS Code within two minutes.']] as const) {
            const p = page({ secure: true, next: '/' }, [{ status: 201, body: { id: 'x', code: '000 001' } }, { status: 200, body: answer }]);
            p.submit();
            await tick(10);
            assert.equal(p.$('pairOutcomeText').textContent, text);
            assert.equal(p.$('pairAgain').hidden, false);
            p.$('pairAgain').click();
            assert.equal(p.$('pairForm').hidden, false, 'Try again: the form again');
            assert.deepEqual(p.replaced, []);
        }
        const limited = page({ secure: true, next: '/' }, [{ status: 429, body: { error: 'too many pairing requests from 192.168.68.20 this hour; try again later' } }]);
        limited.submit();
        await tick(10);
        assert.match(limited.$('pairOutcomeText').textContent, /too many pairing requests/);
        assert.equal(limited.calls.length, 1, 'no wait after a refusal');
    });
});
