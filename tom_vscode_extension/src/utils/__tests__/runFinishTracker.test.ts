/**
 * When a run's queue is done (src/utils/runFinishTracker.ts; the `runFinished` event).
 *
 *   RFT-1 a lane that empties after sending finishes: the items sent since it became busy, the last one's preview and id;
 *         once only
 *   RFT-2 no finish while the run still has a pending item (the next one is sent later; then it finishes, counting both)
 *   RFT-3 no finish on a pause (pending left), an error, a held item, an item deleted while sending, a staged item does
 *         not hold it; another run's items do not count; chat sends are no run's work
 *   RFT-4 a Proceed's item counts in its run; the preview is the first line, cut
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { RunFinishTracker, previewOf, type TrackedItem } from '../runFinishTracker.js';

const it = (id: string, status: string, over: Partial<TrackedItem> = {}): TrackedItem => ({ id, status, originalText: `text of ${id}`, ...over });

describe('when a run\'s queue is done', () => {
    test('RFT-1: a lane that empties after sending', () => {
        const t = new RunFinishTracker();
        assert.deepEqual(t.observe([it('a', 'sending')]), []);
        assert.deepEqual(t.observe([it('a', 'sent')]), [{ run: 'default', sent: 1, lastPreview: 'text of a', lastItemId: 'a' }]);
        assert.deepEqual(t.observe([it('a', 'sent')]), [], 'once only');
    });

    test('RFT-2: a pending item left', () => {
        const t = new RunFinishTracker();
        t.observe([it('a', 'sending'), it('b', 'pending')]);
        assert.deepEqual(t.observe([it('a', 'sent'), it('b', 'pending')]), [], 'b is still to come');
        t.observe([it('a', 'sent'), it('b', 'sending')]);
        assert.deepEqual(t.observe([it('a', 'sent'), it('b', 'sent')]), [{ run: 'default', sent: 2, lastPreview: 'text of b', lastItemId: 'b' }]);
    });

    test('RFT-3: no finish', () => {
        const t = new RunFinishTracker();
        t.observe([it('a', 'sending'), it('p', 'pending')]);
        assert.deepEqual(t.observe([it('a', 'sent'), it('p', 'pending')]), [], 'paused: pending left');
        const e = new RunFinishTracker();
        e.observe([it('a', 'sending')]);
        assert.deepEqual(e.observe([it('a', 'error')]), [], 'an error');
        for (const held of ['decision-needed', 'todo-blocked', 'interrupted', 'waiting', 'retry']) {
            const h = new RunFinishTracker();
            h.observe([it('a', 'sending'), it('h', held)]);
            assert.deepEqual(h.observe([it('a', 'sent'), it('h', held)]), [], `a held item (${held})`);
        }
        const d = new RunFinishTracker();
        d.observe([it('a', 'sending')]);
        assert.deepEqual(d.observe([]), [], 'deleted while sending');
        const s = new RunFinishTracker();
        s.observe([it('a', 'sending'), it('st', 'staged')]);
        assert.equal(s.observe([it('a', 'sent'), it('st', 'staged')]).length, 1, 'a staged item does not hold the run');
        const o = new RunFinishTracker();
        o.observe([it('a', 'sending'), it('x', 'pending', { run: 'other' })]);
        assert.deepEqual(o.observe([it('a', 'sent'), it('x', 'pending', { run: 'other' })]).map((f) => f.run), ['default'], 'another run\'s pending items do not count');
        const c = new RunFinishTracker();
        c.observe([it('c', 'chat')]);
        assert.deepEqual(c.observe([it('c', 'chat-sent')]), [], 'a chat send');
    });

    test('RFT-4: a Proceed\'s run, the preview', () => {
        const t = new RunFinishTracker();
        t.observe([it('a', 'sending', { run: 'default', processRun: { run: 'chg1' } })]);
        assert.deepEqual(t.observe([it('a', 'sent', { run: 'default', processRun: { run: 'chg1' } })]).map((f) => f.run), ['chg1']);
        assert.equal(previewOf('\n  first line  \nsecond'), 'first line');
        assert.equal(previewOf('x'.repeat(100), 10), `${'x'.repeat(9)}…`);
        assert.equal(previewOf(undefined), '');
    });
});
