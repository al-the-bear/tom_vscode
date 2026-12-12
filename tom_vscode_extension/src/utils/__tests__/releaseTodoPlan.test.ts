/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The pure release-todo modules (collab_execution 08_cex6; utils/releaseTodoPlan.ts, utils/releaseTodoView.ts).
 *
 *   RTP-1 a good plan: the release todo, its release phase todos in `phases` order, their members by where they live
 *         (walked, foreign, partner), kinds, phases; no error
 *   RTP-2 the checks: two release todos for one release, a release phase todo outside the release todo's `phases`, a
 *         member that is no release phase todo, an unknown release phase, a release phase todo in another group, a
 *         group in two release todos, inconsistent phases (twice, not a member, a dependency into the same phase), a
 *         missing member, a branch mode without repositories, the warnings (no resources, no DONE WHEN, a cancelled
 *         group, a group of another quest deleted)
 *   RTP-3 the phase hold: release, wait with what is missing per quest and per partner (a partner member placed, its
 *         record completed), across release phase todos, a deleted record counted as cancelled, inconsistent phases
 *   RTP-4 the lane: per release phase todo and phase — holds, GROUP and TODO items each followed by their Notify, an
 *         empty or cancelled group's Notify at once, `done-<phase todo>`; hold members get no item
 *   RTP-5 the way rule and the hand changes (lane: removed, added, moved; item: removed, added)
 *   RTP-6 the view: member states, failures from the status and from an item in error, overdue, reviews, the hold,
 *         the way and run, hand changes, the release todo's process position, one quest, `since` (nothingNew)
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    buildReleaseTodoLane, itemHandChanges, laneHandChanges, laneItemKey, phaseHoldVerdict, readReleaseTodoPlan, releasePhaseWay,
    wayChangeRefusal, type PlanLookup, type PlanRecord,
} from '../releaseTodoPlan';
import { buildReleaseTodoView } from '../releaseTodoView';
import type { PartnerPlacement } from '../releaseTodoMembers';

type Rec = Record<string, unknown> & { id: string };

interface Store {
    live: Record<string, Rec[]>;
    deleted?: Record<string, Rec[]>;
    placements?: PartnerPlacement[];
    mode?: string;
}

function lookupOf(s: Store): PlanLookup {
    const find = (q: string, id: string, where: 'live' | 'deleted'): Rec | undefined => (where === 'live' ? s.live : s.deleted ?? {})[q]?.find((t) => t.id === id);
    const record = (q: string, id: string): PlanRecord | undefined => {
        const e = find(q, id, 'live');
        if (e && typeof e.ref === 'string') {
            const [rq, rid] = e.ref.split('/');
            return record(rq, rid);
        }
        if (e) { return { quest: q, id, entry: e }; }
        const d = find(q, id, 'deleted');
        return d ? { quest: q, id, entry: d, deleted: true } : undefined;
    };
    return {
        record,
        quests: () => Object.keys(s.live),
        liveRecords: (q) => (s.live[q] ?? []).filter((t) => typeof t.ref !== 'string').map((t) => ({ quest: q, id: t.id, entry: t })),
        placements: () => s.placements ?? [],
        processPhases: (p) => (p === 'tom_specs' ? ['phase0', 'phase4', 'phaseR'] : undefined),
        revisioningMode: () => s.mode,
    };
}

const DW = 'Do it.\n\nDONE WHEN it is done.';

/** A release todo `rel` of uam with two release phase todos: ph1 (two phases), ph2. */
function store(over: Partial<Store> = {}): Store {
    return {
        live: {
            uam: [
                { id: 'rel', status: 'group', group_kind: 'release', release: 'tom_uam@1.2.0', product: 'tom_uam', comprised_of: ['ph1', 'ph2'], phases: [['ph1'], ['ph2']],
                    processes: [{ process: 'tom_specs', run: 'rel-tom_uam-1_2_0', position: { levels: [{ process: 'tom_specs', phase: 'phase4', step: 'impl' }] } }] },
                { id: 'ph1', status: 'group', group_kind: 'release_phase', release_phase: 'phase4', comprised_of: ['g1', 'core/dep', 'wv', 'g2', 't1'], phases: [['g1', 'core/dep', 'wv'], ['g2', 't1']] },
                { id: 'ph2', status: 'group', group_kind: 'release_phase', release_phase: 'phaseR', comprised_of: ['g3'] },
                { id: 'g1', title: 'Views', status: 'group', comprised_of: ['a1'], resources: ['git://h/o/uam#lib/'] },
                { id: 'a1', status: 'not-started', description: DW },
                { id: 'g2', status: 'group', comprised_of: [], resources: ['git://h/o/uam#lib/'] },
                { id: 't1', status: 'not-started', description: DW, due: '2026-12-01' },
                { id: 'g3', status: 'group', comprised_of: ['b1'], resources: ['git://h/o/uam#doc/'] },
                { id: 'b1', status: 'not-started', description: DW },
                { id: 'wv', title: 'Web view', status: 'not-started', description: DW },
            ],
            core: [{ id: 'dep', status: 'group', comprised_of: ['c1'] }, { id: 'c1', status: 'in-progress' }],
            webwork: [{ id: 'wv', ref: 'uam/wv' }],
        },
        placements: [{ member: 'wv', partner: 'webwork', release: 'tom_uam@1.2.0', releaseTodo: 'rel', placedAt: 't', state: 'placed' }],
        ...over,
    };
}

const codes = (s: Store): string[] => readReleaseTodoPlan('uam', 'rel', lookupOf(s)).findings.map((f) => `${f.severity}:${f.code}:${f.todo}`);
const set = (s: Store, quest: string, id: string, fields: Record<string, unknown>): Store => {
    s.live[quest] = s.live[quest].map((t) => (t.id === id ? { ...t, ...fields } : t));
    return s;
};

describe('the release-todo plan', () => {
    test('RTP-1: a good plan', () => {
        const plan = readReleaseTodoPlan('uam', 'rel', lookupOf(store()));
        assert.deepEqual(plan.findings, []);
        assert.deepEqual([plan.ok, plan.release, plan.product, plan.process], [true, 'tom_uam@1.2.0', 'tom_uam', 'tom_specs']);
        assert.deepEqual(plan.phaseTodos.map((p) => [p.id, p.releasePhase, p.order]), [['ph1', 'phase4', 0], ['ph2', 'phaseR', 1]]);
        assert.deepEqual(plan.phaseTodos[0].members.map((m) => [m.ref, m.where, m.kind, m.phase, m.partner ?? '', m.empty ?? false]), [
            ['uam/g1', 'walked', 'group', 0, '', false],
            ['core/dep', 'foreign', 'group', 0, '', false],
            ['uam/wv', 'partner', 'todo', 0, 'webwork', false],
            ['uam/g2', 'walked', 'group', 1, '', true],
            ['uam/t1', 'walked', 'todo', 1, '', false],
        ]);
    });

    test('RTP-2: the checks', () => {
        const two = store();
        two.live.core.push({ id: 'rel2', status: 'group', group_kind: 'release', release: 'tom_uam@1.2.0', product: 'tom_uam', comprised_of: [] });
        assert.ok(codes(two).includes('error:releaseTwice:uam/rel'), 'two release todos for one release');
        assert.deepEqual(codes(set(store(), 'uam', 'rel', { phases: [['ph1']] })), ['error:phaseTodoOutsidePhases:uam/rel'], 'a release phase todo outside phases');
        assert.ok(codes(set(store(), 'uam', 'ph2', { group_kind: undefined })).includes('error:notReleasePhase:uam/ph2'));
        assert.ok(codes(set(store(), 'uam', 'ph2', { release_phase: 'phase9' })).includes('error:unknownReleasePhase:uam/ph2'));
        const shared = store();
        shared.live.uam.push({ id: 'other', status: 'group', comprised_of: ['ph2'] });
        assert.ok(codes(shared).includes('error:phaseTodoInOtherGroup:uam/ph2'));
        const inTwo = store();
        inTwo.live.tom_x = [
            { id: 'relx', status: 'group', group_kind: 'release', release: 'tom_x@2.0.0', product: 'tom_x', comprised_of: ['phx'] },
            { id: 'phx', status: 'group', group_kind: 'release_phase', release_phase: 'p', comprised_of: ['core/dep'] },
        ];
        assert.ok(codes(inTwo).includes('error:groupInTwoReleases:core/dep'), 'a group in two release todos');
        assert.ok(codes(set(store(), 'uam', 'ph1', { phases: [['g1', 'core/dep', 'wv', 'g2'], ['g2', 't1']] })).includes('error:phaseTwice:uam/ph1'));
        assert.ok(codes(set(store(), 'uam', 'ph1', { phases: [['g1', 'core/dep', 'wv', 'zz'], ['g2', 't1']] })).includes('error:phaseNotMember:uam/ph1'));
        assert.ok(codes(set(store(), 'uam', 'g2', { blocked_by: ['t1'] })).includes('error:dependencyInPhase:uam/ph1'), 'a dependency into the same phase');
        assert.ok(codes(set(store(), 'uam', 'ph2', { comprised_of: ['g3', 'gone'] })).includes('error:memberMissing:uam/gone'));
        assert.ok(codes(store({ mode: 'releasebranch-strict', live: set(store(), 'uam', 'g1', { resources: undefined }).live })).includes('error:groupWithoutRepository:uam/g1'));
        const warn = codes(set(set(store(), 'uam', 'g1', { resources: undefined }), 'uam', 't1', { description: 'no contract' }));
        assert.ok(warn.includes('warning:groupWithoutResources:uam/g1') && warn.includes('warning:noDoneWhen:uam/t1'));
        assert.ok(codes(set(store(), 'uam', 'g3', { status: 'cancelled' })).includes('warning:memberClosed:uam/g3'), 'a cancelled group');
        const gone = store();
        gone.deleted = { core: gone.live.core.filter((t) => t.id === 'dep') };
        gone.live.core = gone.live.core.filter((t) => t.id !== 'dep');
        assert.deepEqual(codes(gone).filter((c) => c.includes('core/dep')), ['warning:memberDeleted:core/dep'], 'a group of another quest deleted');
        assert.equal(readReleaseTodoPlan('uam', 'nope', lookupOf(store())).findings[0].code, 'releaseTodoMissing');
    });

    test('RTP-3: the phase hold', () => {
        const s = store();
        const at = (phaseTodo: string, phase: number) => phaseHoldVerdict(readReleaseTodoPlan('uam', 'rel', lookupOf(s)), { phaseTodo, phase });
        assert.deepEqual(at('ph1', 0), { verdict: 'release' }, 'the first phase: nothing before it');
        const w = at('ph1', 1);
        assert.equal(w.verdict, 'wait');
        assert.deepEqual((w as { missing: string[] }).missing, ['uam/g1', 'core/dep', 'uam/wv']);
        assert.equal((w as { text: string }).text, 'phase 2 of ph1: waiting for quest uam: 0 of 1 members done; waiting for quest core: 0 of 1 members done; waiting for partner webwork: 0 of 1 placed members done');
        set(s, 'uam', 'g1', { status: 'completed' });
        set(s, 'uam', 'wv', { status: 'completed' });
        assert.equal((at('ph1', 1) as { text: string }).text, 'phase 2 of ph1: waiting for quest core: 0 of 1 members done', 'the partner member\'s record completed');
        s.deleted = { core: s.live.core.filter((t) => t.id === 'dep') };
        s.live.core = s.live.core.filter((t) => t.id !== 'dep');
        assert.deepEqual(at('ph1', 1), { verdict: 'release' }, 'a deleted record counts as cancelled');
        const later = at('ph2', 0);
        assert.equal(later.verdict, 'wait', 'the release phase todos before it count');
        assert.deepEqual((later as { missing: string[] }).missing, ['uam/g2', 'uam/t1']);
        const bad = phaseHoldVerdict(readReleaseTodoPlan('uam', 'rel', lookupOf(set(store(), 'uam', 'g2', { blocked_by: ['t1'] }))), { phaseTodo: 'ph1', phase: 1 });
        assert.equal(bad.verdict, 'inconsistent');
        assert.match((bad as { reason: string }).reason, /uam\/ph1: uam\/g2 \(phase 2\) depends on uam\/t1 \(phase 2\)/);
        assert.equal(phaseHoldVerdict(readReleaseTodoPlan('uam', 'rel', lookupOf(store())), { phaseTodo: 'zz', phase: 0 }).verdict, 'inconsistent');
    });

    test('RTP-4: the lane', () => {
        const s = set(store(), 'uam', 'g3', { status: 'cancelled' });
        const lane = buildReleaseTodoLane(readReleaseTodoPlan('uam', 'rel', lookupOf(s)), lookupOf(s));
        assert.deepEqual(lane.map(laneItemKey), [
            'group:uam/g1', 'notify:g1-ph1',
            'hold:ph1#1', 'notify:g2-ph1', 'todo:uam/t1', 'notify:t1-ph1',
            'notify:done-ph1',
            'hold:ph2#0', 'notify:g3-ph2',
            'notify:done-ph2',
        ], 'holds between phases and release phase todos; an empty and a cancelled group notified at once; hold members get no item');
    });

    test('RTP-5: the way rule and the hand changes', () => {
        assert.deepEqual(releasePhaseWay({ work_type: 'release_todo_main' }, {}, 'none'), { way: 'process', process: 'release_todo_main' });
        assert.deepEqual(releasePhaseWay({}, { work_type: 'x' }), { way: 'process', process: 'x' }, 'the release todo\'s');
        assert.deepEqual(releasePhaseWay({}, {}, 'release_todo_main'), { way: 'process', process: 'release_todo_main' }, 'the lane\'s');
        assert.deepEqual(releasePhaseWay({ work_type: 'none' }, { work_type: 'x' }), { way: 'manual' });
        assert.equal(wayChangeRefusal('ph1', { way: 'manual' }, { way: 'process', process: 'p' }, false), undefined, 'not started: free');
        assert.match(wayChangeRefusal('ph1', { way: 'manual' }, { way: 'process', process: 'p' }, true)!, /keeps the way it started with/);
        assert.match(wayChangeRefusal('ph1', { way: 'process', process: 'a' }, { way: 'process', process: 'b' }, true)!, /keeps its process/);
        const recorded = [{ kind: 'group' as const, ref: 'uam/g1', phaseTodo: 'ph1', phase: 0 }, { kind: 'notify' as const, name: 'g1-ph1' }, { kind: 'phase-hold' as const, phaseTodo: 'ph1', phase: 1 }];
        assert.deepEqual(laneHandChanges(recorded, ['group:uam/g1', 'notify:g1-ph1', 'hold:ph1#1']), []);
        assert.deepEqual(laneHandChanges(recorded, ['hold:ph1#1', 'group:uam/g1', 'group:uam/x']), [
            { kind: 'removed', key: 'notify:g1-ph1' }, { kind: 'added', key: 'group:uam/x' }, { kind: 'moved', key: 'group:uam/g1' }, { kind: 'moved', key: 'hold:ph1#1' },
        ]);
        assert.deepEqual(itemHandChanges('i1', ['i1']), []);
        assert.deepEqual(itemHandChanges('i1', ['i2']), [{ kind: 'removed', key: 'item:i1' }, { kind: 'added', key: 'item:i2' }]);
    });

    test('RTP-6: the view', () => {
        // The lane as recorded at the start, when nothing was done yet.
        const atStart = store();
        const lane = buildReleaseTodoLane(readReleaseTodoPlan('uam', 'rel', lookupOf(atStart)), lookupOf(atStart));
        const s = set(set(store(), 'uam', 'g1', { status: 'completed', updated: '2026-12-01' }), 'uam', 't1', { status: 'failed' });
        const plan = readReleaseTodoPlan('uam', 'rel', lookupOf(s));
        const view = buildReleaseTodoView({
            plan, today: '2026-12-12',
            runs: { ph1: { way: { way: 'manual' }, run: 'rel-tom_uam-1_2_0', lane } },
            // The lane as it is now: what ran is sent, t1's item failed, and g2's Notify was deleted by hand.
            items: lane.map(laneItemKey).filter((k) => k !== 'notify:g2-ph1').map((k, n) => ({
                id: `i${n}`, run: 'rel-tom_uam-1_2_0', laneKey: k,
                status: k === 'todo:uam/t1' ? 'error' : k.endsWith('g1') || k === 'notify:g1-ph1' ? 'sent' : 'pending',
                ...(k === 'todo:uam/t1' ? { ref: 'uam/t1' } : {}),
            })),
            reviewOf: (ref) => (ref === 'uam/g1' ? { state: 'passed', file: 'review-1.md' } : undefined),
        });
        assert.deepEqual(view.process, { process: 'tom_specs', position: 'phase4 › impl', completed: false });
        const ph1 = view.phaseTodos[0];
        assert.deepEqual(ph1.members.map((m) => [m.id, m.state]), [['g1', 'done'], ['dep', 'waiting'], ['wv', 'waiting'], ['g2', 'waiting'], ['t1', 'failed']], 'a group record\'s own status is `group`: waiting until it is done');
        assert.deepEqual([ph1.way, ph1.run, ph1.currentPhase], [{ way: 'manual' }, 'rel-tom_uam-1_2_0', 0]);
        assert.equal(ph1.hold, undefined, 'the release\'s first phase has no hold');
        assert.deepEqual(ph1.members[0].review, { state: 'passed', file: 'review-1.md' });
        assert.deepEqual(view.failures, ['uam/t1']);
        assert.deepEqual(view.overdue, ['uam/t1'], 't1 was due 2026-12-01');
        assert.deepEqual(ph1.handChanges, [{ kind: 'removed', key: 'notify:g2-ph1' }], 'the items that ran are no hand change; the one deleted by hand is');
        assert.equal(view.phaseTodos[1].hold?.verdict, 'wait', 'ph2 waits for ph1');
        const core = buildReleaseTodoView({ plan, today: '2026-12-12', quest: 'core' });
        assert.deepEqual(core.phaseTodos.map((p) => [p.id, p.members.map((m) => m.ref)]), [['ph1', ['core/dep']]]);
        assert.equal(buildReleaseTodoView({ plan, today: '2026-12-12', since: '2026-12-02' }).nothingNew, true, 'nothing updated since');
        assert.equal(buildReleaseTodoView({ plan, today: '2026-12-12', since: '2026-12-01' }).nothingNew, false, 'g1 updated that day');
        assert.equal(buildReleaseTodoView({ plan, today: '2026-12-12' }).nothingNew, undefined);
    });
});
