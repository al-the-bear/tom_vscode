/**
 * The queue's window requests from a phone (src/handlers/queueControlHost.ts, src/services/windowRequests.ts; the
 * idea remote_control, part-queue), under the vscode stub.
 *
 *   QCR-1 resendItem: `resend` sends the item's last stage again, `pending` sets it back to pending, `retryNow` retries
 *         a parked item (a rate limit's `waiting`, a back-off's `retry`); without `itemId` the run's first failed (or
 *         parked) item; no such item refused; the manager's refusal ("Cannot resend now: …") is the reply's error
 *   QCR-2 proceedRun: `expect` that is no longer the run's position refused ("the process moved on meanwhile")
 *   QCR-3 the requests carry their fields: `proceedRun` with `expect` and `confirmed`, `resendItem` with its run, item,
 *         mode and `by`, each reaching the window's handler and answered with a reply; an unknown mode refused
 */

import * as fs from 'fs';
import * as path from 'path';
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import { proceedHere, resendItemWith, type ResendQueue } from '../queueControlHost.js';
import { configureWindowRequests, postWindowRequest, readRequestReply, takeWindowRequests, type WindowRequest, type WindowRequestHandlers } from '../../services/windowRequests.js';

const EXT = path.join(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261226_03_rmc8_qcr-')));
after(() => { configureWindowRequests(undefined, undefined); fs.rmSync(SANDBOX, { recursive: true, force: true }); });

function queue(items: Array<{ id: string; status: string; run?: string }>, busy = false) {
    const calls: string[] = [];
    const q: ResendQueue = {
        items,
        resendLastPrompt: async (id) => { if (busy) { throw new Error('Cannot resend now: item q2 of its lane is sending.'); } calls.push(`resend ${id}`); },
        resetItemToPending: (id) => { calls.push(`pending ${id}`); return true; },
        retryWaitingNow: async (id) => { calls.push(`retryWaiting ${id}`); return true; },
        retryRetryingNow: async (id) => { calls.push(`retryRetrying ${id}`); return true; },
    };
    return { q, calls };
}

describe('the queue\'s window requests from a phone', () => {
    test('QCR-1: resendItem', async () => {
        const items = [{ id: 'a', status: 'sent', run: 'r1' }, { id: 'b', status: 'error', run: 'r1' }, { id: 'c', status: 'error', run: 'r2' }, { id: 'd', status: 'retry', run: 'r1' }, { id: 'e', status: 'waiting', run: 'r2' }];
        const one = queue(items);
        assert.deepEqual(await resendItemWith(one.q, 'r1', undefined, 'resend'), { ok: true, detail: 'the item b: its last stage sent again' });
        assert.deepEqual(await resendItemWith(one.q, 'r2', 'c', 'pending'), { ok: true, detail: 'the item c is pending again' });
        assert.deepEqual(await resendItemWith(one.q, 'r1', undefined, 'retryNow'), { ok: true, detail: 'the item d is retried now' });
        assert.deepEqual(await resendItemWith(one.q, 'r2', undefined, 'retryNow'), { ok: true, detail: 'the item e is retried now' });
        assert.deepEqual(one.calls, ['resend b', 'pending c', 'retryRetrying d', 'retryWaiting e']);
        assert.deepEqual(await resendItemWith(one.q, 'r3', undefined, 'resend'), { ok: false, error: 'run r3 has no failed item' });
        assert.deepEqual(await resendItemWith(one.q, 'r3', undefined, 'retryNow'), { ok: false, error: 'run r3 has no item waiting for a retry' });
        assert.deepEqual(await resendItemWith(one.q, 'r1', 'zz', 'resend'), { ok: false, error: 'the item zz is not in the queue' });
        const busy = queue(items, true);
        assert.deepEqual(await resendItemWith(busy.q, 'r1', 'b', 'resend'), { ok: false, error: 'Cannot resend now: item q2 of its lane is sending.' });
    });

    test('QCR-2: proceedRun with a position that moved on', async () => {
        const r = await proceedHere('r1', { expect: 'p1 › draft' });
        assert.equal(r.ok, false);
        assert.match((r as { error: string }).error, /^the process moved on meanwhile: it is at no position now$/);
    });

    test('QCR-3: the requests carry their fields', async () => {
        configureWindowRequests(SANDBOX, 'w5', 'q1');
        const got: unknown[] = [];
        const handlers: WindowRequestHandlers = {
            answerAsk: () => true,
            resumeRun: () => true,
            proceedRun: (run, by, opts) => { got.push(['proceed', run, by, opts]); return { ok: true, detail: 'Proceed to draft queued' }; },
            resendItem: (run, itemId, mode, by) => { got.push(['resend', run, itemId, mode, by]); return { ok: false, error: 'Cannot resend now: busy' }; },
        };
        const send = async (request: WindowRequest) => {
            const handle = postWindowRequest('w5', request, { reply: true, watch: false })!;
            takeWindowRequests(handlers);
            for (let i = 0; i < 50; i++) { const reply = readRequestReply(handle); if (reply) { return reply; } await new Promise((r) => setTimeout(r, 10)); }
            throw new Error('no reply');
        };
        assert.equal((await send({ type: 'proceedRun', run: 'r1', by: 'remote:iPhone', expect: 'p1 › draft', confirmed: true })).detail, 'Proceed to draft queued');
        await send({ type: 'proceedRun', run: 'r1', by: 'item q/r' });
        const refused = await send({ type: 'resendItem', run: 'r1', itemId: 'b', mode: 'resend', by: 'remote:iPhone' });
        assert.deepEqual([refused.ok, refused.error], [false, 'Cannot resend now: busy']);
        await send({ type: 'resendItem', run: 'r1', mode: 'retryNow', by: 'remote:iPhone' });
        assert.equal((await send({ type: 'resendItem', run: 'r1', mode: 'bogus', by: 'x' } as never)).ok, false, 'an unknown mode');
        assert.deepEqual(got, [
            ['proceed', 'r1', 'remote:iPhone', { expect: 'p1 › draft', confirmed: true }],
            ['proceed', 'r1', 'item q/r', {}],
            ['resend', 'r1', 'b', 'resend', 'remote:iPhone'],
            ['resend', 'r1', undefined, 'retryNow', 'remote:iPhone'],
        ]);
    });
});
