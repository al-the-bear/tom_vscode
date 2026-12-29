/**
 * Which run controls a run offers (src/utils/queueRunActions.ts; the idea remote_control, part-queue).
 *
 *   QRA-1 per run state: sending / waiting / idle → Pause; paused → Resume; interrupted → Resume (the held turn);
 *         a busy run's Pause says the sending item finishes first
 *   QRA-2 Proceed only for a run that follows a process: not without one, not the default run, not a release lane
 *   QRA-3 Resend for a run with a failed item, naming it and carrying its id
 *   QRA-4 (rmcfollow2) a run whose sending is switched off (`paused`) offers Resume whatever its state: one that waits
 *         for the user or still finishes its item is paused all the same (the phone's run bar kept showing Pause)
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { queueRunActions } from '../queueRunActions';

const actions = (e: Parameters<typeof queueRunActions>[0]): string[] => queueRunActions(e).map((a) => a.action);

describe('the run controls a run offers', () => {
    test('QRA-1: per state', () => {
        for (const state of ['running', 'waiting for user', 'waiting for event', 'waiting on task', 'idle'] as const) {
            assert.deepEqual(actions({ run: 'r1', state }), ['pause'], state);
        }
        assert.deepEqual(actions({ run: 'r1', state: 'paused' }), ['resume']);
        const held = queueRunActions({ run: 'r1', state: 'interrupted' });
        assert.deepEqual(held.map((a) => a.action), ['resume']);
        assert.match(held[0].title, /the held turn goes on/);
        assert.match(queueRunActions({ run: 'r1', state: 'running', busy: true })[0].title, /the item sending now finishes first/);
    });

    test('QRA-2: Proceed only for a run that follows a process', () => {
        assert.deepEqual(actions({ run: 'r1', state: 'idle', process: 'spec', position: 'p1 › draft' }), ['pause', 'proceed']);
        assert.match(queueRunActions({ run: 'r1', state: 'idle', process: 'spec', position: 'p1 › draft' })[1].title, /at p1 › draft/);
        assert.deepEqual(actions({ run: 'r1', state: 'idle' }), ['pause'], 'no process');
        assert.deepEqual(actions({ run: 'default', state: 'idle', process: 'spec' }), ['pause'], 'the default run runs none');
        assert.deepEqual(actions({ run: 'rel-tom_uam-1_2_0', state: 'paused', process: 'tom_specs' }), ['resume'], 'a release lane');
    });

    test('QRA-3: Resend for a failed item', () => {
        const a = queueRunActions({ run: 'r1', state: 'paused', process: 'spec', failed: { item: 'q7', title: 'Do the draft', reason: 'rate limit' } });
        assert.deepEqual(a.map((x) => x.action), ['resume', 'proceed', 'resend']);
        assert.equal(a[2].itemId, 'q7');
        assert.equal(a[2].title, 'Resend the failed item: Do the draft (rate limit)');
    });

    test('QRA-4: a paused run offers Resume in any state', () => {
        for (const state of ['running', 'waiting for user', 'waiting for event', 'waiting on task', 'idle'] as const) {
            const a = queueRunActions({ run: 'default', state, paused: true });
            assert.deepEqual(a.map((x) => x.action), ['resume'], state);
            assert.match(a[0].title, /its sending on again/);
        }
        assert.match(queueRunActions({ run: 'r1', state: 'interrupted', paused: true })[0].title, /the held turn goes on/);
    });
});
