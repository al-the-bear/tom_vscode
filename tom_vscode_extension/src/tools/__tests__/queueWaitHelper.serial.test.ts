/**
 * The queue tests' wait helper (testtiming2): tools/__tests__/_queueWait.ts.
 *
 *   QWH-1 waitForQueue returns as soon as the predicate holds, polling, not after a fixed time
 *   QWH-2 past the timeout it fails naming what it waited for
 *   QWH-3 a predicate that throws fails at once with its error and what it checked
 *   QWH-4 settleQueue returns once nothing changed for quietMs, sooner (idleQuietMs) when the queue is idle; a
 *         change starts the quiet time again; `extra` is watched too
 *   QWH-5 a queue that keeps changing fails at the timeout naming its state
 *
 * Runs in test:tools-serial, one file at a time (testtiming11): QWH-1, QWH-3 and QWH-4 bound real elapsed time (under 500 and 1000 ms), which files running beside it would stretch.
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { settleQueue, waitForQueue, type QueueSettleSource } from './_queueWait.js';

describe('the queue wait helper', () => {
    test('QWH-1: waitForQueue returns when the predicate holds', async () => {
        let n = 0;
        const start = Date.now();
        await waitForQueue(() => ++n >= 3, { what: 'three polls' });
        assert.equal(n, 3);
        assert.ok(Date.now() - start < 500, 'polled, not slept');
        await waitForQueue(() => true);
    });

    test('QWH-2: a timeout names what was waited for', async () => {
        const start = Date.now();
        await assert.rejects(waitForQueue(() => false, { timeoutMs: 60, what: 'item a sent' }),
            /waitForQueue: timed out after 60 ms waiting for item a sent/);
        assert.ok(Date.now() - start >= 60);
    });

    test('QWH-3: a predicate that throws fails at once', async () => {
        const start = Date.now();
        await assert.rejects(waitForQueue(() => { throw new Error('no such item'); }, { timeoutMs: 5000, what: 'item b' }),
            /waitForQueue: checking item b threw: no such item/);
        assert.ok(Date.now() - start < 1000, 'not after the timeout');
    });

    test('QWH-4: settling', async () => {
        let state = 0;
        let idle = false;
        const source: QueueSettleSource = { snapshot: () => String(state), idle: () => idle };
        let start = Date.now();
        await settleQueue({ source, quietMs: 150, idleQuietMs: 20 });
        const busyTime = Date.now() - start;
        assert.ok(busyTime >= 150 && busyTime < 1000, `quiet for quietMs: ${busyTime}`);

        idle = true;
        start = Date.now();
        await settleQueue({ source, quietMs: 1000, idleQuietMs: 20 });
        assert.ok(Date.now() - start < 500, 'idle: idleQuietMs is enough');

        idle = false;
        const timer = setInterval(() => { state += 1; }, 20);
        setTimeout(() => clearInterval(timer), 200);
        start = Date.now();
        await settleQueue({ source, quietMs: 100 });
        assert.ok(Date.now() - start >= 280, 'every change starts the quiet time again');

        let turns = 0;
        setTimeout(() => { turns = 1; }, 60);
        start = Date.now();
        await settleQueue({ source, quietMs: 100, extra: () => turns });
        assert.ok(Date.now() - start >= 150, 'extra is watched');
    });

    test('QWH-5: a queue that never settles fails at the timeout', async () => {
        let state = 0;
        const source: QueueSettleSource = { snapshot: () => String(++state), idle: () => false };
        await assert.rejects(settleQueue({ source, timeoutMs: 100 }), /settleQueue: the queue did not settle within 100 ms/);
    });
});
