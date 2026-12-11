/**
 * The queued-process runner (utils/queuedProcessRunner.ts, collab_execution 04_cex3): the next action of a process
 * item from the definitions, the run's stack, the walk order, the children and the last answer.
 *
 *   QP-1 the start: a run without a process gets the item's; a process someone else set holds the item (run-busy);
 *        an unknown process is an error
 *   QP-2 the steps: send the position's prompt, wait for its answer, proceed when answered; a failed prompt is an error
 *   QP-3 the session: the item's, a position's own `session`, the review session of a review todo
 *   QP-4 the gate: an agent-decided gate queues the judge, then asks the user when the judge did not decide; a
 *        user-decided gate asks the user; the end of the process finishes it, then the item is finished
 *   QP-5 decision steps: auto goes on through the PROCESS machinery's proceed; a user decision proceeds to its decision
 *        and asks there; an agent-decided user decision queues the judge; a user-action step asks the user
 *   QP-6 children and the slot: open children are waited for, a child's Wait holds; messages, then items placed next
 *   QP-7 holds: a todo hold, a lease wait, a phase hold
 *   QP-8 the loop: each member as a nested level (a one-member group for a plain todo), the level's end back at the
 *        loop step, a hold member passed, past the loop step when done; the cap needs attention
 *   QP-9 an invalid position after a definition change is an error
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { selectProcess, validateProcessDefinition, type ProcessDefinition, type ProcessState } from '../processDefinition.js';
import { nextRunnerAction, positionKey, type RunnerAction, type RunnerInput } from '../queuedProcessRunner.js';
import { groupWalkOrder, type WalkLookup, type WalkRecord } from '../todoWalkOrder.js';
import { loopFinished, type LoopProgress } from '../processLoop.js';

const def = (raw: Record<string, unknown>): ProcessDefinition => {
    const v = validateProcessDefinition(raw);
    assert.deepEqual(v.errors, [], String(raw.id));
    return v.definition!;
};
const WORK = def({
    id: 'work', phases: [
        { id: 'p1', steps: [{ id: 's1', prompt: 'One.' }, { id: 's2', prompt: 'Two.', session: 'own-two' }], gate: { id: 'g', prompt: 'Check.' } },
        { id: 'p2', steps: [{ id: 't', prompt: 'Ship.' }], gate: { id: 'g2', prompt: 'Final check.', decidedBy: 'user' } },
    ],
});
const BRANCHY = def({
    id: 'br', phases: [
        { id: 'p1', steps: [
            { id: 'route', decision: { mode: 'auto', targets: [{ to: 'p2', label: 'Fast', when: { var: 'fast', equals: 'yes' } }, { to: 'p1/x', label: 'Slow', when: { var: 'fast', equals: 'no' } }] } },
            { id: 'x', prompt: 'X.' },
            { id: 'ask', decision: { decidedBy: 'user', targets: [{ to: 'p2', label: 'On' }, { to: 'p1/x', label: 'Again' }] } },
            { id: 'jdg', decision: { decidedBy: 'agent', targets: [{ to: 'p2', label: 'On' }, { to: 'p1/x', label: 'Again' }] } },
            { id: 'sign', userAction: true, name: 'Sign it' },
        ] },
        { id: 'p2', steps: [{ id: 'y', prompt: 'Y.' }] },
    ],
});
const TODO_MAIN = def({ id: 'tm', input: { kind: 'todo' }, categories: ['todo-execution'], phases: [{ id: 'a', steps: [{ id: 'do', prompt: 'Do ${todo-id}.' }] }] });
const GROUP_MAIN = def({ id: 'gm', input: { kind: 'group' }, categories: ['todo-execution'], phases: [{ id: 'a', steps: [{ id: 'todos', loop: { over: 'todos', process: 'tm' } }] }] });
const RELEASE = def({ id: 'rel', input: { kind: 'release-todo' }, categories: ['todo-execution'], phases: [{ id: 'a', steps: [{ id: 'groups', loop: { over: 'groups', process: 'gm', maxIterations: 1 } }] }] });
const DEFS = new Map([WORK, BRANCHY, TODO_MAIN, GROUP_MAIN, RELEASE].map((d) => [d.id, d]));

const at = (d: ProcessDefinition, phase: string, step: string, extra: Partial<ProcessState> = {}): ProcessState =>
    ({ ...selectProcess(d), phase, step, substep: '', ...extra });
const base = (levels: ProcessState[], extra: Partial<RunnerInput> = {}): RunnerInput =>
    ({ itemId: 'item', process: levels[0]?.process || 'work', defs: DEFS, levels, queuedBy: 'item', session: 'item-session', ...extra });
const next = (levels: ProcessState[], extra: Partial<RunnerInput> = {}): RunnerAction => nextRunnerAction(base(levels, extra));
const moved = (a: RunnerAction): ProcessState => {
    assert.equal(a.kind, 'move', JSON.stringify(a));
    const levels = (a as { levels: ProcessState[] }).levels;
    return levels[levels.length - 1];
};
const where = (s: ProcessState): string => `${s.process}:${s.phase}/${s.step}${s.decision ? ' (decision)' : ''}${s.completed ? ' (completed)' : ''}`;
const answered = (s: ProcessState): RunnerInput['sent'] => ({ position: positionKey(s), answer: 'answered' });

describe('the queued-process runner', () => {
    test('QUPRRU-1: the start', () => {
        assert.equal(where(moved(next([], { process: 'work' }))), 'work:p1/s1', 'a run without a process gets the item\'s');
        assert.deepEqual(next([], { process: 'nope' }), { kind: 'error', reason: 'no process "nope" under _ai/processes/' });
        const busy = next([at(WORK, 'p1', 's1')], { queuedBy: 'other', run: 'r1' });
        assert.equal(busy.kind === 'hold' && busy.hold, 'run-busy');
        assert.match(busy.kind === 'hold' ? busy.text : '', /blocked by: run r1 follows work \(/);
        assert.equal(next([at(WORK, 'p1', 's1')], { queuedBy: undefined }).kind, 'hold', 'a user-led process holds it too');
    });

    test('QUPRRU-2: the steps', () => {
        const s1 = at(WORK, 'p1', 's1');
        const send = next([s1]);
        assert.equal(send.kind, 'send');
        assert.match(send.kind === 'send' ? send.prompt : '', /One\./);
        assert.equal(send.kind === 'send' && send.position, positionKey(s1));
        assert.deepEqual(next([s1], { sent: { position: positionKey(s1), answer: 'pending' } }), { kind: 'wait-answer', position: positionKey(s1) });
        assert.equal(where(moved(next([s1], { sent: answered(s1) }))), 'work:p1/s2');
        const failed = next([s1], { sent: { position: positionKey(s1), answer: 'failed' } });
        assert.equal(failed.kind, 'error');
        assert.equal(next([s1], { sent: { position: 'other', answer: 'answered' } }).kind, 'send', 'an answer at another position does not count here');
    });

    test('QUPRRU-3: the session', () => {
        const session = (a: RunnerAction) => (a.kind === 'send' ? a.session : undefined);
        assert.deepEqual(session(next([at(WORK, 'p1', 's1')])), { name: 'item-session', own: 'item' });
        assert.deepEqual(session(next([at(WORK, 'p1', 's2')])), { name: 'own-two', own: 'position' });
        assert.deepEqual(session(next([at(WORK, 'p1', 's2')], { reviewTodo: true })), { name: 'review', own: 'review' });
    });

    test('QUPRRU-4: the gate and the end', () => {
        const gate = at(WORK, 'p1', 'g');
        assert.equal(next([gate]).kind, 'send', 'the gate\'s own prompt first');
        const verdict = moved(next([gate], { sent: answered(gate) }));
        assert.equal(where(verdict), 'work:p1/g (decision)');
        assert.deepEqual(next([verdict], { sent: answered(gate) }), { kind: 'judge', position: positionKey(gate), decision: 'gate' }, 'an agent-decided gate: the judge');
        assert.deepEqual(next([verdict], { sent: answered(gate), judge: 'finished' }), { kind: 'ask-user', what: 'gate', position: positionKey(gate) }, 'the judge did not decide');
        const g2 = at(WORK, 'p2', 'g2', { decision: true });
        assert.equal(next([g2]).kind === 'ask-user' && (next([g2]) as { what: string }).what, 'gate', 'a user-decided gate asks the user');
        const last = at(WORK, 'p2', 't');
        const end = at(WORK, 'p2', 't', { completed: true });
        assert.equal(where(moved(next([last], { sent: answered(last) }))), 'work:p2/g2');
        assert.deepEqual(next([end]), { kind: 'finished' });
        // A process whose last phase has no gate: the end of its last step finishes it.
        const lone = def({ id: 'lone', phases: [{ id: 'a', steps: [{ id: 's', prompt: 'S.' }] }] });
        const defs = new Map([...DEFS, ['lone', lone]]);
        const s = at(lone, 'a', 's');
        const atEnd = moved(nextRunnerAction(base([s], { defs, sent: answered(s) })));
        assert.equal(where(atEnd), 'lone:a/s (decision)');
        assert.equal(where(moved(nextRunnerAction(base([atEnd], { defs, sent: answered(s) })))), 'lone:a/s (completed)');
    });

    test('QUPRRU-5: decision steps and user steps', () => {
        const route = at(BRANCHY, 'p1', 'route');
        const lookup = (v: string) => (name: string) => (name === 'fast' ? v : undefined);
        assert.equal(where(moved(next([route], { conditions: { lookup: lookup('yes') } }))), 'br:p2/y', 'auto: the target whose condition holds');
        assert.equal(where(moved(next([route], { conditions: { lookup: lookup('no') } }))), 'br:p1/x');
        // A user decision: the step proceeds to its decision position (as Proceed does), where the user decides.
        const ask = at(BRANCHY, 'p1', 'ask');
        const asking = moved(next([ask]));
        assert.equal(where(asking), 'br:p1/ask (decision)');
        assert.deepEqual(next([asking]), { kind: 'ask-user', what: 'decision', position: positionKey(ask) }, 'a user decision');
        const jdg = at(BRANCHY, 'p1', 'jdg', { decision: true });
        assert.deepEqual(next([jdg]), { kind: 'judge', position: positionKey(jdg), decision: 'decision' }, 'an agent-decided user decision: the judge');
        assert.deepEqual(next([jdg], { judge: 'finished' }), { kind: 'ask-user', what: 'decision', position: positionKey(jdg) });
        const sign = at(BRANCHY, 'p1', 'sign');
        assert.deepEqual(next([sign]), { kind: 'ask-user', what: 'user-step', position: positionKey(sign) });
    });

    test('QUPRRU-6: children and the slot', () => {
        const s1 = at(WORK, 'p1', 's1');
        const after = { sent: answered(s1) };
        assert.deepEqual(next([s1], { ...after, children: [{ id: 'c1', status: 'pending' }, { id: 'c2', status: 'sent' }] }), { kind: 'wait-children', ids: ['c1'] });
        const wait = next([s1], { ...after, children: [{ id: 'w', status: 'pending', wait: { names: ['a', 'b'], done: 1 } }] });
        assert.deepEqual(wait, { kind: 'hold', hold: 'wait', text: '⏸ wait for a, b (1 of 2)' });
        assert.deepEqual(next([s1], { ...after, slot: { messages: ['m1'], next: ['n1'] } }), { kind: 'slot', entries: [{ id: 'm1', why: 'message' }, { id: 'n1', why: 'next' }] });
        assert.equal(where(moved(next([s1], { ...after, children: [{ id: 'c1', status: 'sent' }] }))), 'work:p1/s2', 'children done: on');
    });

    test('QUPRRU-7: holds', () => {
        const s1 = at(WORK, 'p1', 's1');
        assert.deepEqual(next([s1], { holds: { todo: { kind: 'decision-needed', text: 'q/t1 has open decisions' } } }), { kind: 'hold', hold: 'decision-needed', text: 'q/t1 has open decisions' });
        assert.deepEqual(next([s1], { holds: { lease: 'tom_ai/vscode' } }), { kind: 'hold', hold: 'lease-wait', text: 'waiting for leases: tom_ai/vscode' });
        assert.deepEqual(next([s1], { holds: { phase: 'phase 2 waits' } }), { kind: 'hold', hold: 'phase-hold', text: 'phase 2 waits' });
    });

    test('QUPRRU-8: the loop', () => {
        const recs: WalkRecord[] = [
            { quest: 'q', id: 'a', status: 'not-started' }, { quest: 'q', id: 'b', status: 'not-started', partnerQuest: 'p' },
            { quest: 'q', id: 'c', status: 'not-started' },
        ];
        const lookup: WalkLookup = (quest, id) => recs.find((r) => r.quest === quest && r.id === id);
        const order = () => groupWalkOrder({ quest: 'q', id: 'g', status: 'group', comprisedOf: ['a', 'b', 'c'] }, lookup);
        let progress: LoopProgress = { finished: {}, iterations: 0, startMembers: 3 };
        let levels: ProcessState[] = [at(GROUP_MAIN, 'a', 'todos')];
        const ran: string[] = [];
        for (let i = 0; i < 10; i++) {
            const a = nextRunnerAction(base(levels, { loop: { order: order(), progress } }));
            if (a.kind !== 'move' || !a.member) { break; }
            ran.push(a.member.member.id);
            assert.equal(a.member.pseudoGroup, false);
            progress = a.member.progress;
            levels = a.levels;
            assert.equal(levels.length, 2);
            assert.equal(where(levels[1]), 'tm:a/do');
            assert.deepEqual(levels[1].inputs, { todo: `q/${a.member.member.id}` });
            if (a.member.member.id === 'c') { assert.match(a.notes!.join(), /q\/b is run by p: passed/); }
            // The member's process runs to its end; its level ends back at the loop step.
            const ended = nextRunnerAction(base([levels[0], { ...levels[1], completed: true }]));
            assert.equal(ended.kind === 'move' && ended.ended?.process, 'tm');
            levels = (ended as { levels: ProcessState[] }).levels;
            assert.equal(where(levels[0]), 'gm:a/todos', 'run-again: back at the loop step');
            recs.find((r) => r.id === a.member!.member.id)!.status = 'completed';
            progress = loopFinished(progress, [{ ref: a.member.member.ref, status: 'completed' }]);
        }
        assert.deepEqual(ran, ['a', 'c']);
        const past = nextRunnerAction(base(levels, { loop: { order: order(), progress } }));
        assert.equal(where(moved(past)), 'gm:a/todos (decision)', 'every member done: past the loop step');
        assert.equal(where(moved(nextRunnerAction(base([moved(past)], { loop: { order: order(), progress } })))), 'gm:a/todos (completed)', 'and the process finishes');

        // A loop over groups: a plain todo runs as a one-member group; the cap needs attention.
        const rel = groupWalkOrder({ quest: 'q', id: 'rp', status: 'group', groupKind: 'release_phase', comprisedOf: ['t1', 't2'] },
            (q, id) => ({ quest: q, id, status: 'not-started' }));
        const start = nextRunnerAction(base([at(RELEASE, 'a', 'groups')], { loop: { order: rel, progress: { finished: {}, iterations: 0 } } }));
        assert.equal(start.kind === 'move' && start.member?.pseudoGroup, true);
        assert.deepEqual((start as { levels: ProcessState[] }).levels[1].inputs, { group: 'q/t1', pseudo: 'true' });
        const capped = nextRunnerAction(base([at(RELEASE, 'a', 'groups')], { loop: { order: rel, progress: { finished: Object.fromEntries([['q/t1', 'in-progress']]), iterations: 1 } } }));
        assert.equal(capped.kind === 'hold' && capped.hold, 'needs-attention');
        assert.equal(nextRunnerAction(base([at(GROUP_MAIN, 'a', 'todos')])).kind, 'error', 'a loop without its walk order');
    });

    test('QUPRRU-9: an invalid position', () => {
        const gone = at(WORK, 'p1', 'removed');
        const a = next([gone]);
        assert.equal(a.kind, 'error');
        assert.match(a.kind === 'error' ? a.reason : '', /the step "removed" no longer exists in work › p1/);
        assert.match((next([at(WORK, 'p9', 's1')]) as { reason: string }).reason, /the phase "p9" no longer exists/);
    });
});
