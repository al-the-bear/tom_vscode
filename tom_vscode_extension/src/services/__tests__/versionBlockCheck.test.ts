/**
 * The version check's timer (verblock1, src/services/versionBlockCheck.ts), with fake timers and a fake round.
 *
 *   VT-1 window start: a round over the quests this window checks, then the timer at the interval; each timer
 *        round sets the next
 *   VT-2 one window per quest: the lowest id of the quest's alive windows; a quest without a window of its own is
 *        checked by every window that walks it; a gone window does not count
 *   VT-3 0 switches it off: no round at start, no timer, no requested round; Check now still runs
 *   VT-4 requested rounds (a todo file changed): many requests, one round after the debounce
 *   VT-5 Check now: every quest of the window, fresh, whatever the ownership
 *   VT-6 the configured interval: a number of 0 or more, else the default 15
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
    DEFAULT_VERSION_CHECK_MINUTES, VERSION_ROUND_DEBOUNCE_MS, VersionBlockCheck, ownsVersionCheck, versionCheckMinutes,
} from '../versionBlockCheck';

/** Fake timers: what is set, fired by hand. */
function fakeTimers() {
    let next = 0;
    const timers = new Map<number, { fn: () => void; ms: number }>();
    return {
        timers,
        setTimer: (fn: () => void, ms: number) => { const id = ++next; timers.set(id, { fn, ms }); return id; },
        clearTimer: (h: unknown) => { timers.delete(h as number); },
        /** Fire every timer set for `ms`. */
        fire(ms: number) { for (const [id, t] of [...timers]) { if (t.ms === ms) { timers.delete(id); t.fn(); } } },
    };
}

function harness(opts: { minutes?: number; quests?: string[]; owned?: string[] } = {}) {
    const t = fakeTimers();
    const rounds: Array<{ quests: string[]; fresh: boolean }> = [];
    let minutes = opts.minutes ?? 15;
    const check = new VersionBlockCheck({
        minutes: () => minutes,
        quests: () => opts.quests ?? ['qa', 'qb'],
        owns: (q) => (opts.owned ?? ['qa', 'qb']).includes(q),
        round: async (quests, fresh) => { rounds.push({ quests, fresh }); return { quests, packages: {}, released: [], cleaned: [] }; },
        log: () => undefined,
        setTimer: t.setTimer,
        clearTimer: t.clearTimer,
    });
    return { check, rounds, t, setMinutes: (m: number) => { minutes = m; } };
}

const settle = () => new Promise((r) => setImmediate(r));

describe('the version check timer', () => {
    test('VT-1: window start, then the interval', async () => {
        const h = harness({ owned: ['qa'] });
        h.check.start();
        await settle();
        assert.deepEqual(h.rounds, [{ quests: ['qa'], fresh: false }], 'only the quests it checks');
        assert.deepEqual([...h.t.timers.values()].map((x) => x.ms), [15 * 60_000]);
        h.t.fire(15 * 60_000);
        await settle();
        assert.equal(h.rounds.length, 2);
        assert.deepEqual([...h.t.timers.values()].map((x) => x.ms), [15 * 60_000], 'the next one set');
        h.setMinutes(30);
        h.t.fire(15 * 60_000);
        await settle();
        assert.deepEqual([...h.t.timers.values()].map((x) => x.ms), [30 * 60_000], 'a changed interval applies from the next wait');
        h.check.dispose();
        assert.equal(h.t.timers.size, 0);
    });

    test('VT-2: one window per quest', () => {
        const windows = [
            { windowId: 'b_m', activeQuest: 'qa', alive: true },
            { windowId: 'a_m', activeQuest: 'qa', alive: true },
            { windowId: '0_gone', activeQuest: 'qa', alive: false },
            { windowId: 'c_m', activeQuest: 'qb', alive: true },
        ];
        assert.equal(ownsVersionCheck('qa', 'a_m', 'qa', windows), true, 'the lowest id of the alive windows of qa');
        assert.equal(ownsVersionCheck('qa', 'b_m', 'qa', windows), false);
        assert.equal(ownsVersionCheck('qb', 'a_m', 'qa', windows), false, 'qb has its own window');
        assert.equal(ownsVersionCheck('qc', 'b_m', 'qa', windows), true, 'a walked quest without a window of its own');
        assert.equal(ownsVersionCheck('qa', '9_new', 'qa', []), true, 'its state file not written yet: itself');
    });

    test('VT-3: 0 switches it off', async () => {
        const h = harness({ minutes: 0 });
        h.check.start();
        h.check.requestRound();
        await settle();
        assert.deepEqual([h.rounds.length, h.t.timers.size], [0, 0]);
        await h.check.checkNow();
        assert.deepEqual(h.rounds, [{ quests: ['qa', 'qb'], fresh: true }], 'Check now still runs');
    });

    test('VT-4: requested rounds', async () => {
        const h = harness();
        h.check.requestRound();
        h.check.requestRound();
        h.check.requestRound();
        assert.deepEqual([...h.t.timers.values()].map((x) => x.ms), [VERSION_ROUND_DEBOUNCE_MS], 'one round for many requests');
        h.t.fire(VERSION_ROUND_DEBOUNCE_MS);
        await settle();
        assert.deepEqual(h.rounds, [{ quests: ['qa', 'qb'], fresh: false }]);
    });

    test('VT-5: Check now', async () => {
        const h = harness({ owned: [] });
        h.check.start();
        await settle();
        assert.equal(h.rounds.length, 0, 'a window that checks none of its quests runs no round');
        await h.check.checkNow();
        assert.deepEqual(h.rounds, [{ quests: ['qa', 'qb'], fresh: true }], 'the user\'s: every quest, fetched fresh');
    });

    test('VT-6: the configured interval', () => {
        assert.deepEqual([versionCheckMinutes(undefined), versionCheckMinutes(-3), versionCheckMinutes('5'), versionCheckMinutes(0), versionCheckMinutes(30)],
            [DEFAULT_VERSION_CHECK_MINUTES, DEFAULT_VERSION_CHECK_MINUTES, DEFAULT_VERSION_CHECK_MINUTES, 0, 30]);
        assert.equal(DEFAULT_VERSION_CHECK_MINUTES, 15);
    });
});
