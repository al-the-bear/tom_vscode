/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * A todo's events (utils/todoEvents.ts) and their runner (services/todoEventRunner.ts).
 *
 *   EV-1 the triggers of a write: a status change, a flow status change per process, each added member
 *   EV-2 which events a write raises: `when`, narrowed by `from` / `to` and `flow`
 *   EV-3 the plan: unblock (the on_done targets), notify (the filed-by quest and run), dependency_update and
 *        instructions sent (to the event's quest / run, else the todo's quest and the write's run)
 *   EV-4 the runner: a write to `failed` routes the failure; the raised events' writes and sends go through the ports;
 *        nothing without ports
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { failedTransition, planTodoEvents, raisedEvents, writeTriggers, type EventTodo } from '../todoEvents.js';
import { raiseTodoEvents, setTodoEventPorts } from '../../services/todoEventRunner.js';

const base: EventTodo = {
    id: 'w1', title: 'Export', status: 'in-progress', comprised_of: ['a'],
    processes: [{ process: 'negotiation', owner: 'tom_core', status: 'sent' }],
    on_done: { todos: ['b', 'tom_core/c'] }, filed_by: { quest: 'tom_core', run: 'neg' }, source: 'prm:tom_uam@1.1#CI-2',
};

describe('todo events', () => {
    test('EV-1: the triggers of a write', () => {
        const after = { ...base, status: 'failed', comprised_of: ['a', 'x'], processes: [{ process: 'negotiation', owner: 'tom_core', status: 'refused' }] };
        assert.deepEqual(writeTriggers(base, after), [
            { kind: 'status', from: 'in-progress', to: 'failed' },
            { kind: 'flow', flow: 'negotiation', from: 'sent', to: 'refused' },
            { kind: 'member_added', member: 'x' },
        ]);
        assert.deepEqual(writeTriggers(base, base), [], 'no change, no trigger');
    });

    test('EV-2: which events a write raises', () => {
        const on_event = [
            { when: 'status' as const, to: 'failed', action: ['notify' as const] },
            { when: 'status' as const, from: 'blocked', action: ['notify' as const] },
            { when: 'flow' as const, flow: 'negotiation', to: 'refused', instructions: 'Replan.' },
            { when: 'flow' as const, flow: 'tracking', instructions: 'never' },
            { when: 'member_added' as const, action: ['dependency_update' as const] },
        ];
        const after = { ...base, on_event, status: 'failed', comprised_of: ['a', 'x'], processes: [{ process: 'negotiation', owner: 'tom_core', status: 'refused' }] };
        const raised = raisedEvents({ ...base, on_event }, after);
        assert.deepEqual(raised.map((r) => [r.event, r.trigger.kind]), [[on_event[0], 'status'], [on_event[2], 'flow'], [on_event[4], 'member_added']]);
        assert.equal(failedTransition(base, after), true);
        assert.equal(failedTransition(after, after), false, 'only the change to failed');
    });

    test('EV-3: the plan', () => {
        const on_event = [
            { when: 'status' as const, action: ['unblock' as const, 'notify' as const, 'dependency_update' as const], instructions: 'Look.', quest: 'tom_specs', run: 'rel' },
        ];
        const after = { ...base, on_event, status: 'completed' };
        const plan = planTodoEvents('tom_uam', 'default', after, raisedEvents({ ...base, on_event }, after));
        assert.deepEqual(plan.unblock, [['tom_uam', 'b'], ['tom_core', 'c']]);
        assert.deepEqual(plan.sends.map((s) => [s.quest, s.run]), [['tom_core', 'neg'], ['tom_specs', 'rel'], ['tom_specs', 'rel']]);
        assert.match(plan.sends[0].text, /An event of the todo `tom_uam\/w1` — Export was raised \(status in-progress → completed\)/);
        assert.match(plan.sends[1].text, /dependency update for the PRM .*`prm:tom_uam@1\.1#CI-2`/);
        assert.match(plan.sends[2].text, /Look\./);
        const noFiler = planTodoEvents('tom_uam', 'r', { ...after, filed_by: undefined, on_event: [{ when: 'status', action: ['notify'] }] },
            raisedEvents({ ...base, on_event: [{ when: 'status', action: ['notify'] }] }, { ...after, filed_by: undefined, on_event: [{ when: 'status', action: ['notify'] }] }));
        assert.match(noFiler.notes[0], /records no filed-by quest/);
    });

    test('EV-4: the runner', () => {
        assert.equal(raiseTodoEvents('q', base, { ...base, status: 'failed' }), undefined, 'no ports: nothing');
        const log: string[] = [];
        const sent: string[] = [];
        const unblocked: string[] = [];
        const routed: string[] = [];
        setTodoEventPorts({
            currentRun: () => 'walk', unblock: (q, id) => { unblocked.push(`${q}/${id}`); },
            send: (q, r) => { sent.push(`${q}/${r}`); }, routeFailed: (q, t) => { routed.push(`${q}/${t.id}`); }, log: (l) => { log.push(l); },
        });
        try {
            const on_event = [{ when: 'status' as const, to: 'failed', action: ['unblock' as const], instructions: 'Replan it.' }];
            const plan = raiseTodoEvents('tom_uam', { ...base, on_event }, { ...base, on_event, status: 'failed' });
            assert.deepEqual(routed, ['tom_uam/w1'], 'the failure is routed');
            assert.deepEqual(unblocked, ['tom_uam/b', 'tom_core/c']);
            assert.deepEqual(sent, ['tom_uam/walk'], 'instructions to the todo\'s quest and the write\'s run');
            assert.equal(plan?.sends.length, 1);
            assert.ok(log.some((l) => /1 event\(s\) raised/.test(l)));
        } finally { setTodoEventPorts(undefined); }
    });
});
