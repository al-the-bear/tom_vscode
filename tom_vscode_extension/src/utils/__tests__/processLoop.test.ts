/**
 * The loop of a process item (utils/processLoop.ts, collab_execution 04_cex3): the next member, fresh from the walk
 * order (utils/todoWalkOrder.ts) after every prompt.
 *
 *   PL-1 the members in walk order; a member this item finished is not run again; done when every one is
 *   PL-2 the table of changes: a todo added after the current one and at the group's end, a group added in the same,
 *        a later and an earlier finished phase (reopened, with a note), a todo completed or cancelled ahead, a
 *        finished todo set back, a rename
 *   PL-3 members that are not plain: an empty group is passed and counted as finished; a hold member (another
 *        quest's, a partner's) is passed with a note; a plain todo among a release todo's groups runs as a one-member
 *        group; a group in a loop over todos is passed
 *   PL-4 holds: a blocked member, a decision-needed or failed one, a later phase waiting
 *   PL-5 the cap: maxIterations, else three times the members at the start; reaching it needs attention
 *   PL-6 a todo iteration: done once its process ended and the todo is completed, else its continuations
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { groupWalkOrder, type WalkLookup, type WalkRecord } from '../todoWalkOrder.js';
import { loopCap, loopFinished, loopStarted, nextLoopMember, openMembers, todoIterationOutcome, type LoopNext, type LoopProgress } from '../processLoop.js';

const rec = (id: string, status: string, extra: Partial<WalkRecord> = {}, quest = 'q'): WalkRecord => ({ quest, id, status, ...extra });
const lookupOf = (records: WalkRecord[]): WalkLookup => (quest, id) => records.find((r) => r.quest === quest && r.id === id);
const order = (group: WalkRecord, records: WalkRecord[]) => groupWalkOrder(group, lookupOf(records));
const fresh = (): LoopProgress => ({ finished: {}, iterations: 0 });
const ref = (n: LoopNext): string => (n.kind === 'member' ? n.member.id : n.kind);
const TODOS = { over: 'todos' as const };
const GROUPS = { over: 'groups' as const };

/** Runs the loop: start a member, finish it with `status`, re-read the order through `records()`; the members run. */
function walk(group: () => WalkRecord, records: () => WalkRecord[], change: (run: string[]) => void = () => undefined, limit = 20): string[] {
    let progress: LoopProgress = { ...fresh(), startMembers: openMembers(order(group(), records())) };
    const run: string[] = [];
    for (let i = 0; i < limit; i++) {
        const next = nextLoopMember(TODOS, order(group(), records()), progress);
        if (next.kind !== 'member') { break; }
        progress = loopStarted(progress, next.member);
        run.push(next.member.id);
        const r = records().find((x) => x.id === next.member.id)!;
        r.status = 'completed';
        progress = loopFinished(progress, [{ ref: next.member.ref, status: 'completed' }]);
        change(run);
    }
    return run;
}

describe('the loop', () => {
    test('PRLO-1: the members in walk order', () => {
        const g = rec('g', 'group', { comprisedOf: ['a', 'b', 'c'] });
        const recs = [rec('a', 'completed'), rec('b', 'not-started'), rec('c', 'not-started')];
        const first = nextLoopMember(TODOS, order(g, recs), fresh());
        assert.equal(ref(first), 'b', 'a done member is skipped');
        if (first.kind !== 'member') { throw new Error('a member'); }
        assert.equal(first.pseudoGroup, false);
        const afterB = loopFinished(loopStarted(fresh(), first.member), [{ ref: 'q/b', status: 'in-progress' }]);
        assert.equal(ref(nextLoopMember(TODOS, order(g, recs), afterB)), 'c', 'finished by this item (left in progress): not run again');
        const all = loopFinished(afterB, [{ ref: 'q/c', status: 'in-progress' }]);
        assert.equal(ref(nextLoopMember(TODOS, order(g, recs), all)), 'done');
        assert.equal(openMembers(order(g, recs)), 2);
    });

    test('PRLO-2: the table of changes', () => {
        // A todo added after the current one, and one at the group's end.
        let members = ['a', 'b'];
        let recs = [rec('a', 'not-started'), rec('b', 'not-started')];
        assert.deepEqual(walk(() => rec('g', 'group', { comprisedOf: members }), () => recs, (run) => {
            if (run.length === 1) { members = ['a', 'a2', 'b', 'z']; recs.push(rec('a2', 'not-started'), rec('z', 'not-started')); }
        }), ['a', 'a2', 'b', 'z']);
        // A todo completed or cancelled ahead.
        recs = [rec('a', 'not-started'), rec('b', 'not-started'), rec('c', 'not-started')];
        assert.deepEqual(walk(() => rec('g', 'group', { comprisedOf: ['a', 'b', 'c'] }), () => recs, (run) => {
            if (run.length === 1) { recs[1].status = 'cancelled'; }
        }), ['a', 'c']);
        // A finished todo set back: run again at its place.
        recs = [rec('a', 'not-started'), rec('b', 'not-started')];
        let setBack = false;
        assert.deepEqual(walk(() => rec('g', 'group', { comprisedOf: ['a', 'b'] }), () => recs, (run) => {
            if (run.length === 2 && !setBack) { setBack = true; recs[0].status = 'not-started'; }
        }), ['a', 'b', 'a']);
        // A rename: the new id is a new member.
        members = ['a', 'b'];
        recs = [rec('a', 'not-started'), rec('b', 'not-started')];
        assert.deepEqual(walk(() => rec('g', 'group', { comprisedOf: members }), () => recs, (run) => {
            if (run.length === 1) { members = ['a', 'b_renamed']; recs[1] = rec('b_renamed', 'not-started'); }
        }), ['a', 'b_renamed']);

        // Groups added to a release phase todo's phases: the same, a later and an earlier finished phase.
        const groups = [rec('g1', 'group', { comprisedOf: ['t1'] }), rec('g2', 'group', { comprisedOf: ['t2'] })];
        let phases = [['g1'], ['g2']];
        const rel = (): WalkRecord => rec('rp', 'group', { groupKind: 'release_phase', comprisedOf: phases.flat(), phases });
        let progress: LoopProgress = { ...fresh(), startMembers: openMembers(order(rel(), groups)) };
        const step = (): LoopNext => {
            const n = nextLoopMember(GROUPS, order(rel(), groups), progress);
            if (n.kind === 'member') {
                progress = loopFinished(loopStarted(progress, n.member), [{ ref: n.member.ref, status: 'completed' }]);
                groups.find((x) => x.id === n.member.id)!.status = 'completed';
            }
            return n;
        };
        assert.equal(ref(step()), 'g1');
        groups.push(rec('g1b', 'group', { comprisedOf: ['t3'] }), rec('g3', 'group', { comprisedOf: ['t4'] }));
        phases = [['g1', 'g1b'], ['g2'], ['g3']];
        assert.equal(ref(step()), 'g1b', 'a group added in the same phase');
        assert.equal(ref(step()), 'g2');
        groups.push(rec('g0', 'group', { comprisedOf: ['t5'] }));
        phases = [['g1', 'g1b', 'g0'], ['g2'], ['g3']];
        const reopened = step();
        assert.equal(ref(reopened), 'g0', 'a group added in an earlier, finished phase');
        assert.match(reopened.notes.join('\n'), /phase 1 of q\/rp reopened: g0 was added to it/);
        assert.equal(ref(step()), 'g3', 'a group added in a later phase');
        assert.equal(ref(step()), 'done');
    });

    test('PRLO-3: members that are not plain', () => {
        const rp = rec('rp', 'group', { groupKind: 'release_phase', comprisedOf: ['empty', 'o/og', 'part', 'lone', 'full'] });
        const recs = [
            rec('empty', 'group', { comprisedOf: [] }), rec('og', 'group', { comprisedOf: [] }, 'o'),
            rec('part', 'not-started', { partnerQuest: 'p' }), rec('lone', 'not-started'), rec('full', 'group', { comprisedOf: ['x'] }),
        ];
        const o = order(rp, recs);
        const next = nextLoopMember(GROUPS, o, fresh(), (m) => m.id === 'empty');
        assert.equal(next.kind, 'member');
        assert.equal(ref(next), 'lone');
        assert.equal(next.kind === 'member' && next.pseudoGroup, true, 'a plain todo runs as a one-member group');
        assert.deepEqual(next.finishedNow, ['q/empty'], 'the empty group counts as finished');
        assert.deepEqual(next.notes, [
            'empty has no open member: passed, counted as finished',
            'o/og is a member of quest o: passed, not walked here',
            'q/part is run by p: passed, not walked here',
        ]);
        const later = nextLoopMember(GROUPS, o, loopFinished(fresh(), [{ ref: 'q/empty', status: 'group' }, { ref: 'q/lone', status: 'in-progress' }]), (m) => m.id === 'empty');
        assert.equal(ref(later), 'full');
        assert.equal(later.kind === 'member' && later.pseudoGroup, false);
        const overTodos = nextLoopMember(TODOS, order(rec('g', 'group', { comprisedOf: ['full', 'lone'] }), recs), fresh());
        assert.equal(ref(overTodos), 'lone');
        assert.deepEqual(overTodos.notes, ['full is a group: a loop over todos does not walk it']);
    });

    test('PRLO-4: holds', () => {
        const g = (ids: string[], phases?: string[][]): WalkRecord => rec('g', 'group', { comprisedOf: ids, ...(phases ? { phases } : {}) });
        const blocked = nextLoopMember(TODOS, order(g(['a', 'b']), [rec('a', 'not-started', { blockedReason: 'waits for x' }), rec('b', 'not-started')]), fresh());
        assert.deepEqual([blocked.kind, blocked.kind === 'hold' && blocked.reason, blocked.kind === 'hold' && blocked.text], ['hold', 'todo-blocked', 'q/a (not-started: waits for x)']);
        for (const status of ['decision-needed', 'failed']) {
            const n = nextLoopMember(TODOS, order(g(['a']), [rec('a', status)]), fresh());
            assert.equal(n.kind === 'hold' && n.reason, 'decision-needed', status);
        }
        const user = nextLoopMember(TODOS, order(g(['u', 'b']), [rec('u', 'not-started', { userAction: true }), rec('b', 'not-started')]), fresh());
        assert.equal(ref(user), 'b', 'the user\'s own todo is passed');
        assert.match(user.notes[0], /u is passed \(the user's own\)/);
        const waits = nextLoopMember(TODOS, order(g(['u', 'b'], [['u'], ['b']]), [rec('u', 'not-started', { userAction: true }), rec('b', 'not-started')]), fresh());
        assert.equal(waits.kind === 'hold' && waits.reason, 'phase', 'a later phase waits for the open user todo');
    });

    test('PRLO-5: the cap', () => {
        assert.equal(loopCap({}, { ...fresh(), startMembers: 4 }), 12);
        assert.equal(loopCap({ maxIterations: 5 }, { ...fresh(), startMembers: 4 }), 5);
        assert.equal(loopCap({}, fresh()), 3);
        const o = order(rec('g', 'group', { comprisedOf: ['a'] }), [rec('a', 'not-started')]);
        const capped = nextLoopMember({ over: 'todos', maxIterations: 2 }, o, { ...fresh(), iterations: 2 });
        assert.equal(capped.kind, 'needs-attention');
        assert.match(capped.kind === 'needs-attention' ? capped.text : '', /cap of 2 iterations at q\/a/);
    });

    test('PRLO-6: a todo iteration', () => {
        assert.equal(todoIterationOutcome(false, 'completed', 0), 'running');
        assert.equal(todoIterationOutcome(true, 'completed', 0), 'done');
        assert.equal(todoIterationOutcome(true, 'cancelled', 0), 'done');
        assert.equal(todoIterationOutcome(true, 'in-progress', 1), 'continue');
        assert.equal(todoIterationOutcome(true, 'in-progress', 2), 'needs-attention', 'default two continuations');
        assert.equal(todoIterationOutcome(true, 'in-progress', 2, 3), 'continue');
    });
});
