/**
 * The queue-position rule and the warnings on manual queuing (utils/queuePositionRule.ts,
 * utils/manualQueueWarning.ts, services/manualQueueGuard.ts; collab_execution 02_cex2).
 *
 *   QP-1 an item queued by a running item of the same lane: right after it, after the items that turn already queued,
 *        before the lane's process-move marker; a running item of another lane, or one not sending: the end
 *   QP-2 a message: the front of its lane (before its first item not yet sent); none there: the end
 *   QP-3 a done notification: after its item and the notifications of it already there; its item gone: the end
 *   QP-4 a process-move marker and anything else: the end; a running Proceed's item: before its marker
 *   MW-1 the warnings: planning, a release run while its process item runs, a process into a run that follows another
 *   MW-2 the exemptions: the extension's own items, timers, a planning item's own items, a release run's own items and
 *        its release master's, messages to quest-master or to a release run's release_master; the hooks unset
 *   MW-3 the guard: no warning queues, Queue anyway queues, Cancel or no confirmer queues nothing
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { queueInsertIndex, type PositionItem } from '../queuePositionRule.js';
import { manualQueueWarning, type QueueWarningHooks } from '../manualQueueWarning.js';
import { confirmManualQueue, liveQueueWarning, resetQueueWarningHooks, setManualQueueConfirmer, setQueueWarningHooks } from '../../services/manualQueueGuard.js';

const it = (id: string, status: string, run?: string, extra: Partial<PositionItem> = {}): PositionItem => ({ id, status, ...(run ? { run } : {}), ...extra });

describe('the queue-position rule', () => {
    test('QPR-1: queued by a running item of the same lane', () => {
        const items = [
            it('a', 'sending', 'r1'),
            it('a1', 'pending', 'r1', { queuedByItem: 'a' }),
            it('x', 'pending', 'r1'),
            it('m', 'pending', 'r1', { processMove: { to: 'next' } }),
            it('b', 'pending', 'r2'),
        ];
        assert.equal(queueInsertIndex(items, it('new', 'staged', 'r1', { queuedByItem: 'a' })), 2, 'after a and a1, before x');
        const withMarker = [it('a', 'sending', 'r1'), it('m', 'pending', 'r1', { processMove: { to: 'next' } }), it('x', 'pending', 'r1')];
        assert.equal(queueInsertIndex(withMarker, it('new', 'staged', 'r1', { queuedByItem: 'a' })), 1, 'before the lane\'s marker');
        assert.equal(queueInsertIndex(items, it('new', 'staged', 'r2', { queuedByItem: 'a' })), -1, 'another lane: the end');
        assert.equal(queueInsertIndex([it('a', 'sent', 'r1'), it('x', 'pending', 'r1')], it('new', 'staged', 'r1', { queuedByItem: 'a' })), -1, 'not running: the end');
    });

    test('QPR-2: a message at the front of its lane', () => {
        const items = [it('s', 'sent', 'r1'), it('o', 'pending', 'r2'), it('a', 'sending', 'r1'), it('p', 'pending', 'r1'), it('q', 'staged', 'r1')];
        assert.equal(queueInsertIndex(items, it('msg', 'pending', 'r1'), { message: true }), 3, 'before the first item not yet sent');
        assert.equal(queueInsertIndex([it('s', 'sent', 'r1')], it('msg', 'pending', 'r1'), { message: true }), -1);
        const waiting = [it('a', 'sending', 'r1'), it('m1', 'pending', 'r1', { message: true }), it('m2', 'pending', 'r1', { message: true }), it('p', 'pending', 'r1')];
        assert.equal(queueInsertIndex(waiting, it('m3', 'pending', 'r1'), { message: true }), 3, 'behind the messages already waiting: arrival order (07_cex2)');
    });

    test('QPR-3: a done notification after its item', () => {
        const items = [it('a', 'sent'), it('n1', 'pending', undefined, { notificationOf: 'a' }), it('b', 'pending')];
        assert.equal(queueInsertIndex(items, it('n2', 'pending', undefined, { notificationOf: 'a' })), 2);
        assert.equal(queueInsertIndex(items, it('n3', 'pending', undefined, { notificationOf: 'gone' })), -1);
    });

    test('QPR-4: the end; a Proceed before its marker', () => {
        const items = [it('a', 'sending', 'r1'), it('b', 'pending', 'r1')];
        assert.equal(queueInsertIndex(items, it('m', 'pending', 'r1', { processMove: { to: 'next' }, queuedByItem: 'a' })), -1, 'a marker goes to the end');
        assert.equal(queueInsertIndex(items, it('c', 'pending', 'r1')), -1);
        assert.equal(queueInsertIndex(items, it('c', 'pending', 'r1'), { proceedMarkerIndex: 1 }), 1);
    });
});

describe('the warnings on manual queuing', () => {
    const hooks: QueueWarningHooks = {
        releaseRunBusy: (_quest, run) => run === 'rel-tom_uam-1_1_0',
        runProcess: (_quest, run) => (run === 'chg1' ? 'change' : undefined),
    };

    test('MW-1: the warnings', () => {
        assert.equal(manualQueueWarning({ run: 'planning', origin: 'manual' }, hooks)?.code, 'planningRun');
        assert.equal(manualQueueWarning({ run: 'rel-tom_uam-1_1_0', origin: 'manual' }, hooks)?.code, 'releaseRunBusy');
        assert.equal(manualQueueWarning({ run: 'rel-tom_uam-2_0_0', origin: 'manual' }, hooks), undefined, 'a release run whose process item is not running');
        assert.equal(manualQueueWarning({ run: 'chg1', origin: 'manual', process: 'review' }, hooks)?.code, 'otherProcessRun');
        assert.equal(manualQueueWarning({ run: 'chg1', origin: 'manual', process: 'change' }, hooks), undefined, 'its own process');
        assert.equal(manualQueueWarning({ run: 'chg1', origin: 'manual' }, hooks), undefined, 'a plain prompt');
        assert.equal(manualQueueWarning({ run: 'default', origin: 'manual' }, hooks), undefined);
    });

    test('MW-2: the exemptions', () => {
        assert.equal(manualQueueWarning({ run: 'planning', origin: 'extension' }, hooks), undefined, 'the extension\'s own items');
        assert.equal(manualQueueWarning({ run: 'planning', origin: 'timer' }, hooks), undefined, 'an unattended timer');
        assert.equal(manualQueueWarning({ run: 'planning', origin: 'manual', fromRun: 'planning' }, hooks), undefined, 'a planning item\'s own items');
        assert.equal(manualQueueWarning({ run: 'rel-tom_uam-1_1_0', origin: 'manual', fromRun: 'rel-tom_uam-1_1_0' }, hooks), undefined, 'a release run\'s own items');
        assert.equal(manualQueueWarning({ run: 'rel-tom_uam-1_1_0', origin: 'manual', fromRole: 'release_master' }, hooks), undefined, 'its release master\'s');
        assert.equal(manualQueueWarning({ run: 'rel-tom_uam-1_1_0', origin: 'manual', message: true, role: 'release_master' }, hooks), undefined, 'a message to its release master');
        assert.equal(manualQueueWarning({ run: 'quest-master', origin: 'manual', message: true }, hooks), undefined);
        assert.equal(manualQueueWarning({ run: 'planning', origin: 'manual', fromRun: 'default' }, hooks)?.code, 'planningRun', 'another run\'s item is no exemption');
        assert.equal(manualQueueWarning({ run: 'rel-tom_uam-1_1_0', origin: 'manual' }), undefined, 'hooks unset: the release warning never fires');
    });

    test('MW-3: the guard', async () => {
        resetQueueWarningHooks();
        setManualQueueConfirmer(undefined);
        assert.equal(await confirmManualQueue({ run: 'default', origin: 'manual' }), true, 'no warning: queued');
        assert.equal(await confirmManualQueue({ run: 'planning', origin: 'manual' }), false, 'no confirmer: nothing queued');
        const asked: string[] = [];
        setManualQueueConfirmer(async (w) => { asked.push(w.code); return true; });
        assert.equal(await confirmManualQueue({ run: 'planning', origin: 'manual' }), true, 'Queue anyway');
        setManualQueueConfirmer(async () => false);
        assert.equal(await confirmManualQueue({ run: 'planning', origin: 'manual' }), false, 'Cancel');
        assert.deepEqual(asked, ['planningRun']);
        setQueueWarningHooks({ releaseRunBusy: () => true });
        assert.equal(liveQueueWarning({ run: 'rel-web-1_0_0', origin: 'manual' })?.code, 'releaseRunBusy', 'a later part fills the hook');
        resetQueueWarningHooks();
        setManualQueueConfirmer(undefined);
    });
});
