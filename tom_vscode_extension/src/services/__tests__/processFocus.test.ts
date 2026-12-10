/**
 * The window's process focus (release_cycles 02b_rcy3, services/processFocus.ts).
 *
 *   PF-1 followed: the process whose item is sending in the lane, else the one whose item is next (pending, then
 *        staged), else the one shown last, else the lane's first open one; another lane's items do not count
 *   PF-2 the shown one is remembered per lane (window state): it is the fallback the next time
 *   PF-3 pin and unpin: a pinned process is the focus whatever sends; kept in the window state (a new instance on the
 *        same state reads it, as after a reload); unpinned, the focus follows again
 *   PF-4 a pinned todo whose process ends (completed, or its entry gone) releases the pin and the focus follows
 *   PF-5 honourPin false (another lane's focus): the pin is not taken there
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { ProcessFocus, followedFocus, focusPinKey, type FocusCandidate, type FocusMemento } from '../processFocus';
import type { LightQueueItem } from '../../utils/processLight';

function memento(): FocusMemento & { values: Map<string, unknown> } {
    const values = new Map<string, unknown>();
    return { values, get: <T>(k: string) => values.get(k) as T | undefined, update: (k, v) => { if (v === undefined) { values.delete(k); } else { values.set(k, v); } } };
}

const P = (todoId: string, extra: Partial<FocusCandidate> = {}): FocusCandidate => ({ todoId, process: 'flow', run: 'lane1', completed: false, ...extra });
const item = (id: string, status: string, todoId: string, run = 'lane1'): LightQueueItem => ({ id, status, run, processRun: { quest: 'q', todoId, process: 'flow', run } });
const PROCS = [P('a1'), P('b1'), P('c1', { completed: true }), P('d1', { run: 'lane2' })];

describe('the window\'s process focus', () => {
    test('PROCESSF-1: followed', () => {
        const follow = (items: LightQueueItem[], lastShown?: { todoId: string; process: string }) => followedFocus({ quest: 'q', lane: 'lane1', items, processes: PROCS, lastShown })?.todoId;
        assert.equal(follow([item('x', 'pending', 'a1'), item('y', 'sending', 'b1')]), 'b1', 'the one sending');
        assert.equal(follow([item('x', 'staged', 'a1'), item('y', 'pending', 'b1'), item('z', 'sending', 'd1', 'lane2')]), 'b1', 'next: pending before staged; another lane\'s sending not');
        assert.equal(follow([item('x', 'staged', 'a1')]), 'a1');
        assert.equal(follow([item('s', 'sent', 'a1')], { todoId: 'b1', process: 'flow' }), 'b1', 'the one shown last');
        assert.equal(follow([], { todoId: 'gone', process: 'flow' }), 'a1', 'else the first open one');
        assert.equal(followedFocus({ quest: 'q', lane: 'empty', items: [], processes: PROCS }), undefined, 'a lane without a todo process');
    });

    test('PROCESSF-2: remembered per lane', () => {
        const state = memento();
        const focus = new ProcessFocus(state);
        assert.equal(focus.resolve({ quest: 'q', lane: 'lane1', items: [item('y', 'sending', 'b1')], processes: PROCS }).key?.todoId, 'b1');
        assert.deepEqual(focus.lastShown('q', 'lane1'), { todoId: 'b1', process: 'flow' });
        assert.equal(focus.resolve({ quest: 'q', lane: 'lane1', items: [], processes: PROCS }).key?.todoId, 'b1', 'nothing queued: the one shown last');
        assert.equal(new ProcessFocus(state).lastShown('q', 'lane1')?.todoId, 'b1', 'window state, kept across a reload');
    });

    test('PROCESSF-3: pin and unpin', () => {
        const state = memento();
        const focus = new ProcessFocus(state);
        focus.pin('q', { todoId: 'a1', process: 'flow' });
        const sending = [item('y', 'sending', 'b1')];
        assert.deepEqual(focus.resolve({ quest: 'q', lane: 'lane1', items: sending, processes: PROCS }), { key: { todoId: 'a1', process: 'flow' }, pinned: true });
        assert.deepEqual(new ProcessFocus(state).pinned('q'), { todoId: 'a1', process: 'flow' }, 'kept across a reload');
        focus.unpin('q');
        assert.equal(state.values.has(focusPinKey('q')), false);
        assert.deepEqual(focus.resolve({ quest: 'q', lane: 'lane1', items: sending, processes: PROCS }), { key: { todoId: 'b1', process: 'flow' }, pinned: false }, 'follows again');
    });

    test('PROCESSF-4: a pinned todo whose process ends', () => {
        const focus = new ProcessFocus(memento());
        focus.pin('q', { todoId: 'c1', process: 'flow' });
        const r = focus.resolve({ quest: 'q', lane: 'lane1', items: [item('y', 'sending', 'b1')], processes: PROCS });
        assert.deepEqual([r.key?.todoId, r.pinned, r.released, focus.pinned('q')], ['b1', false, true, undefined], 'completed: the pin is released');
        focus.pin('q', { todoId: 'gone', process: 'flow' });
        assert.equal(focus.resolve({ quest: 'q', lane: 'lane1', items: [], processes: PROCS }).released, true, 'its entry gone');
    });

    test('PROCESSF-5: another lane\'s focus does not take the pin', () => {
        const focus = new ProcessFocus(memento());
        focus.pin('q', { todoId: 'a1', process: 'flow' });
        const r = focus.resolve({ quest: 'q', lane: 'lane2', items: [], processes: PROCS, honourPin: false });
        assert.deepEqual([r.key?.todoId, r.pinned, focus.pinned('q')?.todoId], ['d1', false, 'a1']);
    });
});
