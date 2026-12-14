/**
 * The manual lane's pure rules (collab_execution 08_cex11; utils/releaseManualLane.ts, the record in
 * utils/releaseTodoQueue.ts).
 *
 *   RMLU-1 a re-plan: the staged and pending items go, the sent, running and failed ones stay, an item no longer in
 *          the queue is dropped; the new lane's entries not kept are added in order
 *   RMLU-2 the lane's variables
 *   RMLU-3 the record: its lane read back, replaced by a re-plan with the comment and the other keys kept
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { laneVariables, manualLaneRebuild, type ManualLaneEntry } from '../releaseManualLane';
import { parseReleaseTodoRunRecord, releaseTodoRunText, withLane } from '../releaseTodoQueue';

const entry = (key: string): ManualLaneEntry => ({ key, kind: 'control', control: { kind: 'notify-names', names: [key] } });

describe('the manual lane', () => {
    test('RMLU-1: a re-plan', () => {
        const status: Record<string, string> = { i1: 'sent', i2: 'sending', i3: 'pending', i4: 'staged', i5: 'error' };
        const r = manualLaneRebuild(
            [{ key: 'a', item: 'i1' }, { key: 'b', item: 'i2' }, { key: 'c', item: 'i3' }, { key: 'd', item: 'i4' }, { key: 'e', item: 'i5' }, { key: 'f', item: 'gone' }],
            (id) => status[id],
            ['a', 'b', 'c', 'x', 'd', 'e'].map(entry),
        );
        assert.deepEqual(r.remove, ['i3', 'i4']);
        assert.deepEqual(r.keep.map((s) => s.key), ['a', 'b', 'e']);
        assert.deepEqual(r.add.map((e) => e.key), ['c', 'x', 'd']);
    });

    test('RMLU-2: the variables', () => {
        assert.deepEqual(laneVariables({ release: 'tom_uam@1.2.0', releaseTodo: 'rel1' }), { release: 'tom_uam@1.2.0', releaseTodoId: 'rel1' });
        assert.deepEqual(laneVariables({ releaseTodo: 'rel1' }), { releaseTodoId: 'rel1' });
    });

    test('RMLU-3: the record', () => {
        const text = releaseTodoRunText({ releasePhaseTodo: 'ph4', releaseTodo: 'rel1', run: 'rel-x-1_0_0', way: 'manual', mode: 'main', review: 'off', chosenBy: 'user', placements: [], lane: [{ key: 'a', item: 'i1' }], queuedAt: 'now' });
        assert.deepEqual(parseReleaseTodoRunRecord(text), { way: 'manual', run: 'rel-x-1_0_0', releaseTodo: 'rel1', lane: [{ key: 'a', item: 'i1' }], handChangesReported: [] });
        const replanned = withLane(text, [{ key: 'a', item: 'i1' }, { key: 'b', item: 'i9' }]);
        assert.match(replanned, /^# The queuing of release phase todo ph4/);
        assert.deepEqual(parseReleaseTodoRunRecord(replanned)?.lane, [{ key: 'a', item: 'i1' }, { key: 'b', item: 'i9' }]);
        assert.match(replanned, /queued_at: now\n/);
        assert.equal(parseReleaseTodoRunRecord('nonsense: ['), undefined);
        assert.equal(parseReleaseTodoRunRecord('way: manual\n'), undefined);
    });
});
