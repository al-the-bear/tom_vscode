/**
 * A group walk's member waits (rmcfollow21; services/queueLeases.ts memberSkipStart / memberSkipAfterWait), pure.
 *
 *   MSK-1 the first member waits its first wait, then the next member is tried; every following one waits the next
 *         wait; after the last one the walk rests the retry interval and starts again at the first, which then waits
 *         only the next wait (its first wait had once)
 *   MSK-2 the start: no state → the first member; a member no longer open → the first; a rest that is over → the first,
 *         its wait counted from the rest's end
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { memberSkipAfterWait, memberSkipStart, type MemberWaitTimes } from '../queueLeases.js';

const T: MemberWaitTimes = { firstMs: 300_000, nextMs: 15_000, retryMs: 60_000 };
const at = (s: number): Date => new Date(Date.UTC(2026, 11, 31, 8, 0, s));
const order = ['m1', 'm2', 'm3'];

describe('a group walk\'s member waits', () => {
    test('MSK-1: first wait, next waits, the rest, the first again', () => {
        let skip = memberSkipStart(undefined, order, at(0));
        let r = memberSkipAfterWait(skip, order, at(100), T);
        assert.deepEqual(r.step, { kind: 'wait', ms: 200_000 }, 'm1 waits its first wait');
        r = memberSkipAfterWait(skip, order, at(300), T);
        assert.deepEqual(r.step, { kind: 'try', todo: 'm2' });
        assert.deepEqual(r.skip.longWaited, ['m1']);
        skip = r.skip;
        assert.deepEqual(memberSkipAfterWait(skip, order, at(310), T).step, { kind: 'wait', ms: 5_000 }, 'm2 waits the next wait');
        skip = memberSkipAfterWait(skip, order, at(315), T).skip;
        assert.equal(skip.trying, 'm3');
        r = memberSkipAfterWait(skip, order, at(330), T);
        assert.deepEqual(r.step, { kind: 'rest', ms: 60_000 }, 'the round is over: rest');
        assert.equal(r.skip.restUntil, at(390).toISOString());
        skip = memberSkipStart(r.skip, order, at(391));
        assert.deepEqual([skip.trying, skip.restUntil], ['m1', undefined], 'after the rest: the first again');
        assert.deepEqual(memberSkipAfterWait(skip, order, at(395), T).step, { kind: 'wait', ms: 10_000 }, 'only the next wait now, from the rest\'s end');
    });

    test('MSK-2: the start', () => {
        assert.deepEqual(memberSkipStart(undefined, order, at(0)), { trying: 'm1', since: at(0).toISOString(), longWaited: [] });
        const gone = memberSkipStart({ trying: 'mx', since: at(0).toISOString(), longWaited: ['m1'] }, order, at(5));
        assert.deepEqual([gone.trying, gone.since, gone.longWaited], ['m1', at(5).toISOString(), ['m1']]);
        const resting = { trying: 'm1', since: at(60).toISOString(), longWaited: ['m1'], restUntil: at(60).toISOString() };
        assert.equal(memberSkipStart(resting, order, at(30)), resting, 'still resting: unchanged');
    });
});
