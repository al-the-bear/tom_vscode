/**
 * The time limit of a chat send (src/handlers/chatQueueTracking.ts).
 *
 *   CHSTL-1 the limit: `anthropic.chatSendTimeoutMinutes` when a whole number ≥ 0 (0: none), else 240
 *   CHSTL-2 the working-time timer: it fires after its time outside the pauses — a pause holds it, the time before
 *           the pause counts, one started paused waits; stopped, it never fires
 *
 * Runs in test:handlers-serial, one file at a time (testtiming11): CHSTL-2 measures real working time in steps of 20 to 120 ms, which files running beside it would stretch.
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { CHAT_SEND_TIMEOUT_MINUTES, chatSendTimeoutMinutes, pausableTimer } from '../chatQueueTracking';

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** A pause switch with listeners, as userWaits offers it. */
function pauseSwitch(initial = false): { paused: () => boolean; set(v: boolean): void; onChange: (l: () => void) => () => void } {
    let value = initial;
    const listeners = new Set<() => void>();
    return {
        paused: () => value,
        set: (v) => { value = v; for (const l of [...listeners]) { l(); } },
        onChange: (l) => { listeners.add(l); return () => listeners.delete(l); },
    };
}

describe('the time limit of a chat send', () => {
    test('CHSTL-1: the limit', () => {
        assert.equal(CHAT_SEND_TIMEOUT_MINUTES, 240);
        assert.equal(chatSendTimeoutMinutes(undefined), 240);
        assert.equal(chatSendTimeoutMinutes(0), 0, '0: no limit');
        assert.equal(chatSendTimeoutMinutes(90.7), 90);
        assert.equal(chatSendTimeoutMinutes(-5), 240);
        assert.equal(chatSendTimeoutMinutes('60'), 240);
    });

    test('CHSTL-2: working time only', async () => {
        const sw = pauseSwitch();
        let fired = 0;
        pausableTimer(80, () => { fired++; }, sw.paused, sw.onChange);
        await wait(40);
        sw.set(true);
        await wait(120);
        assert.equal(fired, 0, 'held while paused');
        sw.set(false);
        await wait(20);
        assert.equal(fired, 0, 'the time before the pause counted, not more');
        await wait(60);
        assert.equal(fired, 1, 'fires once its working time ran');

        const paused = pauseSwitch(true);
        let late = 0;
        pausableTimer(20, () => { late++; }, paused.paused, paused.onChange);
        await wait(60);
        assert.equal(late, 0, 'started paused: waits');
        paused.set(false);
        await wait(50);
        assert.equal(late, 1);

        const stopped = pauseSwitch();
        let never = 0;
        const stop = pausableTimer(20, () => { never++; }, stopped.paused, stopped.onChange);
        stop();
        await wait(50);
        stopped.set(true);
        stopped.set(false);
        await wait(50);
        assert.equal(never, 0, 'stopped: never fires');
    });
});
