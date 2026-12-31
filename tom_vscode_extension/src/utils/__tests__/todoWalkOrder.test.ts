/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The one walk order (utils/todoWalkOrder.ts, collab_execution 04_cex1) and the group walk's stages
 * (utils/groupWalkStages.ts).
 *
 *   WO-1 a group without phases: one phase in `comprised_of` order; done, held (blocked, decision-needed, failed),
 *        passed (the user's) and run members; the review todo last like any member
 *   WO-2 the item's selection: a checked member runs whatever its status, an unchecked one never
 *   WO-3 phases: a later phase's members wait while an earlier one has an open member; members no phase names go
 *        into the last phase; the phase-end signals
 *   WO-4 hold members: a group in another quest and a partner member are never walked, reported with their quest and
 *        state, and the next phase waits for them; the phase ends when every member in either quest is done
 *   WO-5 a release todo walks its release phase todos in its `phases` order, each by its work type; a release phase
 *        todo with a walked group of its own
 *   WO-6 the same members for a GROUP item (collectWalkTodos) and for a loop (groupWalkOrder); a later phase waits
 *        as a blocked todo does
 *   WO-7 the stage texts: sent when there is text or an aspect, else nothing; prompt.stage; the entry file forms
 *   WO-8 a phase passed by hand (Proceed anyway, 08_cex12): its waiting own members take their walk state again, the
 *        hold members and later phases stay as they are
 *   WO-9 a group that is a reference entry (its record in quest r): the members its record names in r — bare or
 *        `r/<id>` — are walked; a member in a third quest and a member r placed in a partner quest stay hold members;
 *        a waiting member is named with its quest
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { groupPhases, groupWalkOrder, passPhasesUpTo, phaseWaitReason, releaseWalkOrder, type WalkLookup, type WalkRecord } from '../todoWalkOrder.js';
import { collectWalkTodos, type TodoIterationSource } from '../queueStep3Utils.js';
import { groupEndText, groupStartText, parseWalkStage, parseWalkStagesDone, promptStageOf, todoFinishedText } from '../groupWalkStages.js';

const lookupOf = (records: WalkRecord[]): WalkLookup => (quest, id) => records.find((r) => r.quest === quest && r.id === id);
const rec = (id: string, status: string, extra: Partial<WalkRecord> = {}, quest = 'q'): WalkRecord => ({ quest, id, status, ...extra });
const states = (o: ReturnType<typeof groupWalkOrder>): string[] => o.members.map((m) => `${m.id}:${m.state}`);

describe('the walk order', () => {
    test('WO-1: a group without phases', () => {
        const group = rec('g', 'group', { comprisedOf: ['a', 'b', 'c', 'd', 'e', 'f', 'g_review'] });
        const order = groupWalkOrder(group, lookupOf([
            rec('a', 'completed'), rec('b', 'not-started', { blockedReason: 'waits for x' }), rec('c', 'decision-needed'),
            rec('d', 'failed'), rec('e', 'not-started', { userAction: true }), rec('f', 'not-started'), rec('g_review', 'not-started'),
        ]));
        assert.deepEqual(states(order), ['a:done', 'b:hold', 'c:hold', 'd:hold', 'e:pass', 'f:run', 'g_review:run'], 'the review todo is the last member');
        assert.deepEqual([order.phases.length, order.currentPhase, order.phaseEnds, order.holds], [1, 0, [], []]);
        assert.deepEqual(groupPhases(group), [['q/a', 'q/b', 'q/c', 'q/d', 'q/e', 'q/f', 'q/g_review']]);
    });

    test('WO-2: the selection', () => {
        const order = groupWalkOrder(rec('g', 'group', { comprisedOf: ['a', 'b', 'c'] }), lookupOf([
            rec('a', 'decision-needed', { forced: true }), rec('b', 'not-started', { excluded: true }), rec('c', 'completed', { forced: true }),
        ]));
        assert.deepEqual(states(order), ['a:run', 'b:excluded', 'c:done']);
    });

    test('WO-3: phases', () => {
        const group = rec('g', 'group', { comprisedOf: ['a', 'b', 'c', 'd'], phases: [['a', 'b'], ['c']] });
        assert.deepEqual(groupPhases(group), [['q/a', 'q/b'], ['q/c', 'q/d']], 'd, in no phase, goes into the last');
        const open = groupWalkOrder(group, lookupOf([rec('a', 'completed'), rec('b', 'not-started', { userAction: true }), rec('c', 'not-started'), rec('d', 'not-started')]));
        assert.deepEqual(states(open), ['a:done', 'b:pass', 'c:waits', 'd:waits'], 'the user\'s open todo keeps the phase open');
        assert.equal(phaseWaitReason(open, open.members[2]), 'waits for phase 1 of q/g: b not completed');
        assert.deepEqual([open.currentPhase, open.phaseEnds], [0, []]);
        const next = groupWalkOrder(group, lookupOf([rec('a', 'completed'), rec('b', 'cancelled'), rec('c', 'not-started'), rec('d', 'completed')]));
        assert.deepEqual(states(next), ['a:done', 'b:done', 'c:run', 'd:done']);
        assert.deepEqual([next.currentPhase, next.phaseEnds], [1, [0]], 'the phase-end signal of phase 1');
        const all = groupWalkOrder(group, lookupOf([rec('a', 'completed'), rec('b', 'completed'), rec('c', 'completed'), rec('d', 'completed')]));
        assert.deepEqual([all.currentPhase, all.phaseEnds], [-1, [0, 1]]);
    });

    test('WO-4: hold members', () => {
        const phase = rec('rp1', 'group', { groupKind: 'release_phase', comprisedOf: ['grp', 'other/og', 'shared', 'last'], phases: [['grp', 'other/og', 'shared'], ['last']] });
        const records = [
            rec('grp', 'not-started'), rec('og', 'in-progress', {}, 'other'), rec('shared', 'not-started', { partnerQuest: 'partner' }), rec('last', 'not-started'),
        ];
        const order = groupWalkOrder(phase, lookupOf(records));
        assert.deepEqual(order.members.map((m) => `${m.ref}:${m.where}:${m.state}`), [
            'q/grp:walked:run', 'other/og:foreign:hold', 'q/shared:partner:hold', 'q/last:walked:waits',
        ]);
        assert.deepEqual(order.holds.map((h) => [h.ref, h.quest, h.status, h.partnerQuest ?? '']), [['other/og', 'other', 'in-progress', ''], ['q/shared', 'q', 'not-started', 'partner']]);
        assert.match(phaseWaitReason(order, order.members[3])!, /grp, other\/og, q\/shared \(run by partner\) not completed/);
        // Every member of phase 1 done, in both quests: the phase ends and the next starts.
        const done = groupWalkOrder(phase, lookupOf([rec('grp', 'completed'), rec('og', 'completed', {}, 'other'), rec('shared', 'cancelled', { partnerQuest: 'partner' }), rec('last', 'not-started')]));
        assert.deepEqual([done.phaseEnds, done.currentPhase, done.members[3].state], [[0], 1, 'run']);
        const onlyForeignOpen = groupWalkOrder(phase, lookupOf([rec('grp', 'completed'), rec('og', 'not-started', {}, 'other'), rec('shared', 'completed', { partnerQuest: 'partner' }), rec('last', 'not-started')]));
        assert.deepEqual([onlyForeignOpen.phaseEnds, onlyForeignOpen.members[3].state], [[], 'waits'], 'the other quest\'s open group holds the next phase');
    });

    test('WO-5: a release todo', () => {
        const release = rec('rel', 'group', { groupKind: 'release', comprisedOf: ['rp2', 'rp1'], phases: [['rp1'], ['rp2']], workType: 'release_run' });
        const records = [
            rec('rp1', 'group', { groupKind: 'release_phase', comprisedOf: ['g1'], workType: 'spec_phase' }),
            rec('rp2', 'group', { groupKind: 'release_phase', comprisedOf: ['t9'] }),
            rec('g1', 'group', { comprisedOf: ['t1'] }), rec('t1', 'not-started'), rec('t9', 'not-started'),
        ];
        const order = releaseWalkOrder(release, lookupOf(records), 'lane_default');
        assert.deepEqual(order.phases.map((p) => [p.id, p.phase, p.workType, p.started, p.done]), [
            ['rp1', 0, 'spec_phase', true, false], ['rp2', 1, 'release_run', false, false],
        ], 'in the release todo\'s phases order; rp2 takes the release todo\'s work type');
        assert.equal(order.current?.id, 'rp1');
        assert.deepEqual(states(order.phases[0].order!), ['g1:group'], 'the group: walked as a group of its own');
        const later = releaseWalkOrder({ ...release, workType: undefined }, lookupOf([{ ...records[0], status: 'completed' }, ...records.slice(1)]), 'lane_default');
        assert.deepEqual(later.phases.map((p) => [p.id, p.workType, p.started, p.done]), [['rp1', 'spec_phase', true, true], ['rp2', 'lane_default', true, false]], 'rp2 starts; the lane\'s work type');
        assert.equal(later.current?.id, 'rp2');
    });

    test('WO-6: a GROUP item and a loop agree', () => {
        const todos: TodoIterationSource[] = [
            { id: 'g', status: 'group', comprisedOf: ['a', 'other/og', 'b', 'c'], phases: [['a', 'other/og'], ['b', 'c']] },
            { id: 'a', status: 'completed' }, { id: 'b', status: 'not-started' }, { id: 'c', status: 'not-started', userAction: true },
            { id: 'og', status: 'in-progress', quest: 'other' },
        ];
        const entries = collectWalkTodos({ kind: 'group', quest: 'q', id: 'g' }, todos);
        const loop = groupWalkOrder({ quest: 'q', id: 'g', status: 'group', comprisedOf: todos[0].comprisedOf, phases: todos[0].phases }, (quest, id) => {
            const t = todos.find((x) => x.id === id && (x.quest ?? 'q') === quest);
            return t ? { quest, id, status: t.status ?? '', ...(t.userAction ? { userAction: true } : {}) } : undefined;
        });
        assert.deepEqual(entries.map((e) => e.id), loop.members.filter((m) => m.where === 'walked').map((m) => m.id), 'the same members in the same order');
        assert.deepEqual(entries.map((e) => [e.id, e.blockedReason ?? '']), [['a', ''], ['b', 'waits for phase 1 of q/g: other/og not completed'], ['c', 'waits for phase 1 of q/g: other/og not completed']]);
        assert.deepEqual(collectWalkTodos({ kind: 'prefix', prefix: 'o' }, todos).map((e) => e.id), [], 'another quest\'s todo is no prefix walk\'s');
        const free = collectWalkTodos({ kind: 'group', quest: 'q', id: 'g' }, todos.map((t) => (t.id === 'og' ? { ...t, status: 'completed' } : t)));
        assert.deepEqual(free.map((e) => e.blockedReason ?? ''), ['', '', ''], 'phase 1 ended: phase 2 runs');
    });

    test('WO-7: the stages', () => {
        const group = { id: 'g', title: 'The group', description: 'Do the group.', guidelines_text: 'Keep it small.', on_done: { finished_prompt: 'Run the checks.' } };
        assert.match(groupStartText(group, 'q', false)!, /^\*\*Group start\*\* — the group g \(The group\) of quest q\.[\s\S]*Do the group\.[\s\S]*## The group's guidelines\n\nKeep it small\./);
        assert.equal(groupStartText({ id: 'g' }, 'q', false), undefined, 'neither text nor aspect: nothing');
        assert.match(groupStartText({ id: 'g' }, 'q', true)!, /Group start/, 'the aspect alone');
        assert.match(groupEndText(group, 'q', false)!, /Group end[\s\S]*Run the checks\./);
        assert.equal(groupEndText({ id: 'g' }, 'q', false), undefined);
        assert.match(groupEndText({ id: 'g' }, 'q', true)!, /Group end/, 'sent with an empty field when the aspect has text');
        assert.match(todoFinishedText({ id: 't', on_done: { finished_prompt: 'Tell the release.' } }, 'q')!, /Todo finished[\s\S]*Tell the release\./);
        assert.equal(todoFinishedText({ id: 't', on_done: { finished_prompt: ' ' } }, 'q'), undefined);
        assert.equal(promptStageOf({ walkStage: { kind: 'group-start', quest: 'q', todo: 'g' } }, undefined), 'group-start');
        assert.equal(promptStageOf({ walkStage: { kind: 'todo-finished', quest: 'q', todo: 't' } }, undefined), 'todo');
        assert.equal(promptStageOf({ repeatCount: 'group:q/g' }, 'a'), 'group-member');
        assert.equal(promptStageOf({ repeatCount: 'todo:q/t' }, 't'), 'todo');
        assert.equal(promptStageOf({ repeatCount: 'p*' }, undefined), '');
        assert.deepEqual(parseWalkStage({ kind: 'group-end', quest: 'q', todo: 'g' }), { kind: 'group-end', quest: 'q', todo: 'g' });
        assert.equal(parseWalkStage({ kind: 'other', quest: 'q', todo: 'g' }), undefined);
        assert.deepEqual(parseWalkStagesDone({ start: true, finished: ['t', 3] }), { start: true, finished: ['t'] });
        assert.equal(parseWalkStagesDone({}), undefined);
    });

    test('WO-8: a phase passed by hand', () => {
        const pt = rec('pt', 'group', { comprisedOf: ['g1', 'o/dep', 'g2', 'g3'], phases: [['g1', 'o/dep'], ['g2'], ['g3']] });
        const order = groupWalkOrder(pt, lookupOf([
            rec('g1', 'completed'), rec('dep', 'group', { comprisedOf: ['x'] }, 'o'),
            rec('g2', 'group', { comprisedOf: ['a'] }), rec('g3', 'not-started'),
        ]));
        assert.deepEqual(states(order), ['g1:done', 'dep:hold', 'g2:waits', 'g3:waits']);
        assert.deepEqual(states(passPhasesUpTo(order, 1)), ['g1:done', 'dep:hold', 'g2:group', 'g3:waits']);
        assert.deepEqual(states(passPhasesUpTo(order, 2)), ['g1:done', 'dep:hold', 'g2:group', 'g3:run']);
    });

    test('WO-9: a reference to another quest\'s group', () => {
        // The reference stands in quest a; its record (in r) names m1 bare, r/m2, t/x (a third quest) and m3 (placed by r in p).
        const reference = rec('dep', 'group', { recordQuest: 'r', comprisedOf: ['m1', 'r/m2', 't/x', 'm3'] }, 'a');
        const records = lookupOf([
            rec('m1', 'not-started', {}, 'r'), rec('m2', 'blocked', { blockedReason: 'waits for r/y' }, 'r'),
            rec('x', 'not-started', {}, 't'), rec('m3', 'not-started', { partnerQuest: 'p' }, 'r'),
        ]);
        const order = groupWalkOrder(reference, records);
        assert.deepEqual(order.members.map((m) => `${m.ref}:${m.where}:${m.state}`), [
            'r/m1:walked:run', 'r/m2:walked:hold', 't/x:foreign:hold', 'r/m3:partner:hold',
        ]);
        assert.deepEqual(order.holds.map((m) => m.ref), ['t/x', 'r/m3']);
        assert.deepEqual(groupPhases(reference), [['r/m1', 'r/m2', 't/x', 'r/m3']], 'a bare member of the record is one of r');
        // Without recordQuest the same members are another quest's: hold members, as before.
        const plain = groupWalkOrder(rec('dep', 'group', { comprisedOf: ['r/m1'] }, 'a'), records);
        assert.deepEqual(plain.members.map((m) => `${m.ref}:${m.where}`), ['r/m1:foreign']);
        // Phases: a waiting member of the record's quest is named with it.
        const phased = rec('dep', 'group', { recordQuest: 'r', comprisedOf: ['m1', 'm4'], phases: [['m1'], ['m4']] }, 'a');
        const two = groupWalkOrder(phased, lookupOf([rec('m1', 'not-started', {}, 'r'), rec('m4', 'not-started', {}, 'r')]));
        assert.deepEqual(states(two), ['m1:run', 'm4:waits']);
        assert.equal(phaseWaitReason(two, two.members[1]), 'waits for phase 1 of a/dep: r/m1 not completed');
    });
});
