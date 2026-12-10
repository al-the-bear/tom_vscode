/**
 * The light of a todo process (release_cycles 02b_rcy3, utils/processLight.ts).
 *
 *   PL-1 idle: no item queued (a sent one does not count); the text is the position and the light
 *   PL-2 running: an item of it is sending (its process item's child too)
 *   PL-3 waiting: its items queued behind other todos' items in its lane — how many ahead; another lane's do not count
 *   PL-4 error: a failed item, or the marker held after one
 *   PL-5 needs you: an open ask of an item, a todo decision, a process item held for the user; a user position with
 *        nothing queued (not while its items run)
 *   PL-6 the items of a todo process (by `processRun`, a process item, its children; another owner not), their stages,
 *        and the lane part's rows with how many are ahead of each
 *   PL-7 a user position: a decision, a user action, a review step's documents
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    itemsOfTodoProcess, itemStage, laneItemsOfTodoProcess, processLight, processLightText, userPosition,
    type LightQueueItem, type TodoProcessRef,
} from '../processLight';
import { EMPTY_PROCESS_STATE, type ProcessDefinition } from '../processDefinition';

const A: TodoProcessRef = { quest: 'q', todoId: 'a1', process: 'flow', run: 'lane1' };
const pr = (todoId: string, run = 'lane1', extra: Record<string, unknown> = {}) => ({ quest: 'q', todoId, process: 'flow', run, ...extra });
const item = (id: string, status: string, todoId: string | undefined, extra: Partial<LightQueueItem> = {}): LightQueueItem =>
    ({ id, status, run: 'lane1', ...(todoId ? { processRun: pr(todoId) } : {}), originalText: `prompt ${id}`, ...extra });

const light = (items: LightQueueItem[], extra: Partial<Parameters<typeof processLight>[0]> = {}) => processLight({ ref: A, items, userStep: false, ...extra });

describe('the light of a todo process', () => {
    test('PRLI-1: idle', () => {
        const r = light([item('s', 'sent', 'a1'), item('x', 'pending', 'b1')]);
        assert.deepEqual([r.light, r.queued], ['idle', 0]);
        assert.equal(processLightText('Build #1 › Code #2', r.light), 'Build #1 › Code #2 · idle');
    });

    test('PRLI-2: running', () => {
        const r = light([item('x', 'pending', 'b1'), item('p', 'sending', 'a1')]);
        assert.deepEqual([r.light, r.sending?.id, r.ahead, r.detail], ['running', 'p', 0, 'prompt p']);
        const parent = { id: 'pi', status: 'todo-blocked', run: 'lane1', process: { id: 'flow', todo: 'q/a1' } };
        const child = { id: 'c', status: 'sending', run: 'lane1', processChild: { item: 'pi' } };
        assert.equal(light([parent, child]).light, 'running', 'a process item\'s child sends for it');
    });

    test('PRLI-3: waiting, with items ahead', () => {
        const r = light([item('x', 'sending', 'b1'), item('y', 'pending', 'b2'), item('z', 'pending', undefined, { run: 'other' }), item('p', 'pending', 'a1'), item('q', 'pending', 'b3')]);
        assert.deepEqual([r.light, r.ahead, r.queued], ['waiting', 2, 1]);
        assert.equal(r.detail, 'waiting in lane lane1, 2 items ahead');
        const front = light([item('p', 'pending', 'a1'), item('x', 'pending', 'b1')]);
        assert.deepEqual([front.light, front.ahead, front.detail], ['waiting', 0, '1 item queued']);
    });

    test('PRLI-4: error', () => {
        assert.equal(light([item('p', 'error', 'a1'), item('q', 'pending', 'a1')]).light, 'error');
        assert.equal(light([], { markerHeld: true }).light, 'error', 'the marker held after a failed item');
        assert.equal(light([item('p', 'error', 'a1')], { askItemIds: ['p'] }).light, 'needs-you', 'an ask before an error');
    });

    test('PRLI-5: needs you', () => {
        assert.equal(light([item('p', 'sending', 'a1')], { askItemIds: ['p'] }).light, 'needs-you', 'an open ask');
        assert.equal(light([item('p', 'decision-needed', 'a1')]).light, 'needs-you', 'its todo\'s decisions');
        const held = { id: 'pi', status: 'todo-blocked', run: 'lane1', process: { id: 'flow', todo: 'a1' }, processHold: { kind: 'child-failed', text: 'a child failed' } };
        assert.equal(light([held]).light, 'needs-you', 'a process item held for the user');
        assert.equal(light([], { userStep: true }).light, 'needs-you', 'a user position with nothing queued');
        assert.equal(light([item('p', 'sending', 'a1')], { userStep: true }).light, 'running', 'not while its items run');
        assert.equal(light([item('x', 'pending', 'b1')], { askItemIds: ['x'] }).light, 'idle', 'another todo\'s ask is not its');
    });

    test('PRLI-6: its items, stages, the lane part', () => {
        const items: LightQueueItem[] = [
            item('x', 'sending', 'b1'),
            item('p1', 'sent', 'a1', { lastDispatched: { kind: 'followUp' } }),
            item('o', 'pending', undefined, { processRun: pr('a1', 'lane1', { owner: 'alice' }) }),
            item('y', 'pending', 'b2'),
            item('m', 'pending', 'a1', { processMove: { to: 'x' } }),
            item('p2', 'pending', 'a1', { lastDispatched: { kind: 'prePrompt' } }),
        ];
        assert.deepEqual(itemsOfTodoProcess(items, A).map((i) => i.id), ['p1', 'm', 'p2'], 'another owner\'s entry is another process');
        assert.deepEqual(['main', 'prePrompt', 'followUp', undefined].map((k) => itemStage(k ? { lastDispatched: { kind: k } } : {})), ['main', 'pre-prompt', 'follow-up', '']);
        assert.deepEqual(laneItemsOfTodoProcess(items, A).map((r) => [r.item.id, r.stage, r.ahead]), [['p1', 'follow-up', 0], ['p2', 'pre-prompt', 3]],
            'the marker left out; p2 waits behind x, o and y');
    });

    test('PRLI-7: a user position', () => {
        const def: ProcessDefinition = {
            id: 'flow', name: 'Flow', summary: '',
            phases: [{ id: 'p1', name: 'P1', steps: [
                { id: 'work', name: 'Work', prompt: 'Work.' },
                { id: 'mine', name: 'Mine', userAction: true },
                { id: 'review', name: 'Review', prompt: 'Review.', documents: [{ label: 'Spec', path: 'doc/spec.md' }] },
            ] }],
        } as unknown as ProcessDefinition;
        const at = (step: string, extra = {}) => ({ ...EMPTY_PROCESS_STATE, process: 'flow', phase: 'p1', step, ...extra });
        assert.equal(userPosition(def, at('work')), false);
        assert.equal(userPosition(def, at('mine')), true, 'a user action');
        assert.equal(userPosition(def, at('review')), true, 'a review step');
        assert.equal(userPosition(def, at('work', { decision: true })), true, 'a decision');
        assert.equal(userPosition(def, at('mine', { completed: true })), false, 'a finished process');
        assert.equal(userPosition(null, at('mine')), false);
    });
});
