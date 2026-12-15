/**
 * INCOMING REQUESTS' page (media/incomingRequests/main.js) in a JSDOM running the real script; the host is the posted
 * messages.
 *
 *   IRD-1 the states: *no products*, the products to pick (a pick posts it), the error and message lines
 *   IRD-2 the Incoming tab: a row's requester, release, needed-by, category, recommendation and body; Accept, Refuse,
 *         Open in release planning, Show
 *   IRD-3 the Sent tab: provider, status, change item; Withdraw only where it applies; Whole quest; the tabs
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

const ROOT = join(__dirname, '..', '..', '..');
const asset = (file: string): string => readFileSync(join(ROOT, 'media', 'incomingRequests', file), 'utf-8');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;

function setup(): { w: Win; posted: Array<Record<string, unknown>> } {
    const body = asset('index.html').split('<body>')[1].split('<script')[0];
    const dom = new JSDOM(`<!DOCTYPE html><body>${body}</body>`, { runScripts: 'outside-only' });
    const w = dom.window as Win;
    const posted: Array<Record<string, unknown>> = [];
    w.acquireVsCodeApi = () => ({ postMessage: (m: Record<string, unknown>) => posted.push(JSON.parse(JSON.stringify(m))) });
    w.eval(asset('main.js'));
    return { w, posted };
}
const send = (w: Win, state: Record<string, unknown>): void => { w.dispatchEvent(new w.MessageEvent('message', { data: { type: 'state', state } })); };
const text = (w: Win): string => w.document.getElementById('root').textContent;

const BASE = { quest: 'uam', products: [{ ref: 'tom_uam@uam', name: 'UAM' }], tab: 'incoming', wholeQuest: false, incoming: [], sent: [] };
const REQUESTS = {
    ...BASE, view: 'requests', product: { ref: 'tom_uam@uam', name: 'UAM' },
    incoming: [{
        member: 'uam/k1', record: 'core/k1', title: 'Export API', requesterQuest: 'core', requesterRelease: 'tom_core@2.0.0', category: 'A',
        neededBy: { release: 'tom_core@2.0.0', byContract: 'phase4', byImplementation: 'phase7' }, since: '2026-12-12T09:00:00+01:00',
        recommendation: { decision: 'refuse', reason: 'not ours' }, body: { kind: 'readable', text: 'IIS › externalInterfaces' },
    }],
    sent: [
        { todo: 'uam/w9', record: 'web/w9', title: 'A web hook', provider: 'tom_web@web', status: 'accepted', withdraw: 'flow' },
        { todo: 'uam/r2', record: 'core/r2', title: 'A crypto call', provider: 'tom_core@core', status: 'accepted', changeItem: 'tom_core@2.0.0#CHI-ITEM-3', withdraw: 'message' },
        { todo: 'uam/r3', record: 'core/r3', title: 'Refused one', provider: 'tom_core@core', status: 'refused' },
    ],
};

describe('INCOMING REQUESTS view', () => {
    test('IRD-1: the states', () => {
        const { w, posted } = setup();
        assert.deepEqual(posted, [{ type: 'ready' }]);
        send(w, { ...BASE, products: [], view: 'noProducts' });
        assert.equal(text(w), 'no products');
        send(w, { ...BASE, view: 'pick', products: [{ ref: 'tom_uam@uam', name: 'UAM' }, { ref: 'tom_uam_web@uam', name: 'UAM web' }] });
        const picks = [...w.document.querySelectorAll('button.pick')];
        assert.deepEqual(picks.map((b: Win) => b.dataset.product), ['tom_uam@uam', 'tom_uam_web@uam']);
        picks[1].click();
        assert.deepEqual(posted.at(-1), { type: 'pickProduct', product: 'tom_uam_web@uam' });
        send(w, { ...REQUESTS, message: 'Accepted core/k1.', error: 'It moved.' });
        assert.equal(w.document.querySelector('.message').textContent, 'Accepted core/k1.');
        assert.equal(w.document.querySelector('.error').textContent, 'It moved.');
        w.document.getElementById('changeProduct').click();
        assert.deepEqual(posted.at(-1), { type: 'changeProduct' });
    });

    test('IRD-2: the Incoming tab', () => {
        const { w, posted } = setup();
        send(w, REQUESTS);
        const row = w.document.querySelector('.row.incoming');
        assert.match(row.textContent, /from core \(tom_core@2\.0\.0\)/);
        assert.match(row.textContent, /needed: tom_core@2\.0\.0, contract by phase4, implemented by phase7/);
        assert.match(row.textContent, /an agent recommends: refuse/);
        assert.equal(row.querySelector('.body').textContent, 'IIS › externalInterfaces');
        assert.equal(w.document.querySelector('.tab.active').textContent, 'Incoming (1)');
        for (const [cls, type] of [['accept', 'accept'], ['refuse', 'refuse'], ['planning', 'openPlanning']]) {
            row.querySelector(`button.${cls}`).click();
            assert.deepEqual(posted.at(-1), { type, member: 'uam/k1' });
        }
        row.querySelector('button.reveal').click();
        assert.deepEqual(posted.at(-1), { type: 'reveal', todo: 'core/k1' });
        send(w, { ...REQUESTS, incoming: [] });
        assert.match(text(w), /No incoming requests/);
    });

    test('IRD-3: the Sent tab', () => {
        const { w, posted } = setup();
        send(w, REQUESTS);
        w.document.querySelector('.tab[data-tab="sent"]').click();
        assert.deepEqual(posted.at(-1), { type: 'tab', tab: 'sent' });
        send(w, { ...REQUESTS, tab: 'sent' });
        const rows = [...w.document.querySelectorAll('.row.sent')];
        assert.deepEqual(rows.map((r: Win) => [r.dataset.record, !!r.querySelector('button.withdraw')]), [['web/w9', true], ['core/r2', true], ['core/r3', false]]);
        assert.match(rows[1].textContent, /to tom_core@core · accepted tom_core@2\.0\.0#CHI-ITEM-3/);
        assert.match(rows[1].querySelector('button.withdraw').title, /release master/);
        rows[0].querySelector('button.withdraw').click();
        assert.deepEqual(posted.at(-1), { type: 'withdraw', record: 'web/w9' });
        const whole = w.document.getElementById('wholeQuest');
        whole.checked = true;
        whole.dispatchEvent(new w.Event('change', { bubbles: true }));
        assert.deepEqual(posted.at(-1), { type: 'wholeQuest', on: true });
        send(w, { ...REQUESTS, tab: 'sent', sent: [] });
        assert.match(text(w), /No requests sent for this product/);
    });
});
