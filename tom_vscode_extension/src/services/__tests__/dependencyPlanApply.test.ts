/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * Applying a dependency update plan (services/dependencyPlanApply.ts, release_cycles 09a_rcy1) on an in-memory todo
 * store behind the real resolver, the candidates write path and the partner placement running as they do live.
 *
 *   DPA-1 candidate (internal TomSpecs): the todo in the owner's quest (id `<stem>_<n>_<date code>-dep-1-candidate`,
 *         source, body, due, the tracking flow at its start, on_event); placed through the candidates write path —
 *         a reference todo in the provider product's candidates group, the record's candidate flow `proposed` and
 *         tracking flow `filed`; the applied record names it with the flow its state follows
 *   DPA-2 change (internal, other process): the members before their group, the group with comprised_of and phases
 *         (a member of a later entry in its planned phase); no release todo: the group stands alone (the answer says
 *         so), the pointer in the partner's file and the request to its quest master; with a release todo: the group
 *         joins it and is placed as a partner member (the placement recorded, the partner-member request)
 *   DPA-3 fork (change, pull request as the user's with its flow, recheck with due and reminders), negotiation (the
 *         user's, its flow), external product (watch with its reminder; the optional request asked: declined, skipped;
 *         confirmed, created)
 *   DPA-4 all or nothing per entry: a failing write removes what the entry wrote (recoverably) and the other entries
 *         go on; a refused placement rolls its candidate back; a member of a failed group's entry fails too
 *   DPA-5 update (the tracking flow's status, a moved entry's source) and messages (a withdrawn entry to the
 *         provider's quest master); `entries` and `parts` narrow what is applied
 *   DPA-6 the ids: one number sequence per stem in the owner's quest, archived and deleted ids counted
 *   DPA-7 a plan of another format or version is named, not applied
 *   DPA-8 a tracking status is always one of the tracking flow's: an older plan's entry states mapped (agreed is
 *         accepted, available delivered), one the flow lacks not written and named in `skipped`
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { TRACKING_STATUSES, applyDependencyPlan, depPlanProblem, depTodoId, trackingStatusOf } from '../dependencyPlanApply.js';
import { OWNER, STEM, fakesWithQuests, fullPlan } from './_depApplyFakes.js';

type Json = Record<string, unknown>;
const id = (n: number, entry: number, role: string): string => depTodoId(STEM, n, 'alpt', { entry: `DEP-${entry}`, role: role as never });

describe('applying a dependency update plan', () => {
    test('DPA-1: a candidate', async () => {
        const f = fakesWithQuests();
        const r = await applyDependencyPlan(f.ports, fullPlan(), { parts: ['create', 'place'], entries: ['DEP-1'] });
        const cid = id(1, 1, 'candidate');
        assert.equal(cid, 'appdep120_1_alpt-dep-1-candidate');
        assert.deepEqual(r.entries.map((e) => [e.entry, e.ok, e.error]), [['DEP-1', true, undefined]]);
        const t = f.get(OWNER, cid)!;
        assert.equal(f.fileOf(OWNER, cid), 'todos.own.todo.yaml', 'always in the owner\'s quest');
        assert.equal(t.source, 'tomspecs:products/app/releases/1.2.0/app.prm.tomspecs.yaml#DEP-1');
        assert.equal(t.body_type, 'application/vnd.tom.tomspecs.fragment+yaml');
        assert.equal(t.due, '2027-03-01');
        assert.equal(t.status, 'not-started');
        assert.deepEqual(t.on_event, fullPlan().create[0].on_event);
        const processes = t.processes as Json[];
        assert.deepEqual(processes.map((p) => [p.process, p.owner, p.status]), [['tracking', OWNER, 'filed'], ['candidate', 'core', 'proposed']], 'tracking filed, candidate proposed (written by the candidates write path)');
        assert.equal((processes[1].variables as Json).category, 'A');
        // The reference todo in core's candidates group.
        const pointer = f.get('core', cid)!;
        assert.equal(pointer.ref, `${OWNER}/${cid}`);
        assert.equal(f.fileOf('core', cid), 'candidates.core.todo.yaml');
        const group = [...f.files.get('core')!.get('candidates.core.todo.yaml')!].find((e) => e.group_kind === 'candidates')!;
        assert.ok((group.comprised_of as string[]).includes(cid));
        assert.deepEqual(r.entries[0].placed.map((p) => p.kind), ['candidatesGroup']);
        assert.deepEqual(r.applied, {
            format: 'dependency-update-applied', formatVersion: '1.0',
            created: [{ key: 'DEP-1/candidate', entry: 'DEP-1', todo: `${OWNER}/${cid}`, flow: 'candidate@core', flowStatus: 'proposed', status: 'not-started' }],
        });
    });

    test('DPA-2: a change group, standing alone and joining the release todo', async () => {
        const f = fakesWithQuests();
        const r = await applyDependencyPlan(f.ports, fullPlan(), { parts: ['create', 'place'], entries: ['DEP-2', 'DEP-3'] });
        assert.ok(r.entries.every((e) => e.ok), JSON.stringify(r.entries));
        // The ids in plan order: the group 1, DEP-2's member 2, DEP-3's member 3; the members are written first.
        const group = id(1, 2, 'group');
        const m2 = id(2, 2, 'change');
        const m3 = id(3, 3, 'change');
        const g = f.get(OWNER, group)!;
        assert.equal(g.status, 'group');
        assert.deepEqual(g.comprised_of, [m2, m3]);
        assert.deepEqual(g.phases, [[m2], [m3]], 'DEP-3 in the phase the plan names');
        assert.deepEqual(r.notes, [`${OWNER}/${group} stands alone: app@1.2.0 has no release todo yet; it joins one when it is created.`]);
        // Without a release todo: the pointer and the request.
        assert.equal(f.get('partner', group)!.ref, `${OWNER}/${group}`);
        assert.equal(f.requests.length, 1);
        assert.match(f.requests[0].text, /\*\*Dependency changes\*\* — release app@1\.2\.0 of quest own needs work from quest partner/);
        assert.equal(f.requests[0].data.kind, 'dependency-group');
        assert.deepEqual(r.applied.created.map((c) => c.key), ['DEP-2/change', 'group/PRV-PROV-2', 'DEP-3/change']);

        // With a release todo: the group joins its first release phase todo and is placed as a partner member.
        const g2 = fakesWithQuests();
        g2.put(OWNER, 'todos.own.todo.yaml', { id: 'rel120', title: 'Release', description: 'r', status: 'group', group_kind: 'release', release: 'app@1.2.0', comprised_of: ['ph1'], phases: [['ph1']] });
        g2.put(OWNER, 'todos.own.todo.yaml', { id: 'ph1', title: 'Phase 1', description: 'p', status: 'group', group_kind: 'release_phase', release_phase: 'phase1', comprised_of: [] });
        const r2 = await applyDependencyPlan(g2.ports, fullPlan(), { parts: ['create', 'place'], entries: ['DEP-2'] });
        assert.ok(r2.entries[0].ok, JSON.stringify(r2.entries));
        assert.deepEqual(g2.joins, [{ release: 'app@1.2.0', group: `${OWNER}/${group}` }]);
        assert.deepEqual(g2.get(OWNER, 'ph1')!.comprised_of, [group]);
        assert.deepEqual(r2.notes, [`${OWNER}/${group} joined the release todo ${OWNER}/rel120 (release phase todo ph1).`]);
        assert.equal(g2.placements.get(OWNER)?.[0].member, group, 'the placement recorded');
        assert.match(g2.requests[0].text, /\*\*Partner member\*\*/);
    });

    test('DPA-3: fork, negotiation, external product', async () => {
        const f = fakesWithQuests();
        const r = await applyDependencyPlan(f.ports, fullPlan(), { parts: ['create', 'place'], entries: ['DEP-4', 'DEP-5', 'DEP-6'] });
        assert.ok(r.entries.every((e) => e.ok), JSON.stringify(r.entries));
        const pr = f.get(OWNER, id(2, 4, 'pullRequest'))!;
        assert.equal(pr.user_action, true);
        assert.deepEqual((pr.processes as Json[]).map((p) => [p.process, p.status]), [['tracking', 'filed'], ['pull-request', 'open']]);
        const recheck = f.get(OWNER, id(3, 4, 'recheck'))!;
        assert.deepEqual([recheck.due, recheck.reminders], ['2027-06-01', [{ before: 'P7D' }]]);
        const negotiation = f.get(OWNER, id(4, 5, 'negotiation'))!;
        assert.equal(negotiation.user_action, true);
        assert.equal(r.applied.created.find((c) => c.entry === 'DEP-5')!.flow, 'negotiation@own');
        const watch = f.get(OWNER, id(5, 6, 'watch'))!;
        assert.deepEqual(watch.remind, { rule: 'monthly', every: 1, day: 1 });
        assert.deepEqual(f.asked.map((c) => c.key), ['DEP-6/request'], 'the optional request is asked');
        assert.deepEqual(r.entries.find((e) => e.entry === 'DEP-6')!.skipped, ['DEP-6/request'], 'declined: not created');
        const confirmed = fakesWithQuests();
        confirmed.optionalAnswer = true;
        const r2 = await applyDependencyPlan(confirmed.ports, fullPlan(), { parts: ['create'], entries: ['DEP-6'] });
        assert.deepEqual(r2.applied.created.map((c) => c.key), ['DEP-6/watch', 'DEP-6/request']);
        assert.equal(confirmed.get(OWNER, id(2, 6, 'request'))!.user_action, true);
    });

    test('DPA-4: all or nothing per entry', async () => {
        const f = fakesWithQuests();
        f.failCreate = /dep-4-recheck/;
        const r = await applyDependencyPlan(f.ports, fullPlan(), { parts: ['create', 'place'], entries: ['DEP-4', 'DEP-5'] });
        const fork = r.entries.find((e) => e.entry === 'DEP-4')!;
        assert.equal(fork.ok, false);
        assert.match(fork.error ?? '', /the write of appdep120_3_alpt-dep-4-recheck failed/);
        assert.deepEqual(fork.rolledBack, [`${OWNER}/${id(2, 4, 'pullRequest')}`, `${OWNER}/${id(1, 4, 'change')}`]);
        assert.equal(f.fileOf(OWNER, id(1, 4, 'change')), 'todos-deleted.own.todo.yaml', 'removed recoverably');
        assert.deepEqual(fork.created, []);
        assert.ok(r.entries.find((e) => e.entry === 'DEP-5')!.ok, 'the other entry goes on');
        assert.deepEqual(r.applied.created.map((c) => c.entry), ['DEP-5'], 'only what stands is handed back');

        // A refused placement rolls its candidate back: core has no product.
        const p = fakesWithQuests();
        p.products.set('core', []);
        const r2 = await applyDependencyPlan(p.ports, fullPlan(), { parts: ['create', 'place'], entries: ['DEP-1'] });
        assert.equal(r2.entries[0].ok, false);
        assert.match(r2.entries[0].error ?? '', /quest core has no product for the provider PRV-PROV-1/);
        assert.equal(p.fileOf(OWNER, id(1, 1, 'candidate')), 'todos-deleted.own.todo.yaml');

        // The group's entry fails: the member of the later entry has no group to join.
        const g = fakesWithQuests();
        g.failCreate = /dep-2-group/;
        const r3 = await applyDependencyPlan(g.ports, fullPlan(), { parts: ['create'], entries: ['DEP-2', 'DEP-3'] });
        assert.deepEqual(r3.entries.map((e) => e.ok), [false, false]);
        assert.match(r3.entries[1].error ?? '', /its group group\/PRV-PROV-2 was not created/);
        assert.equal(g.fileOf(OWNER, id(3, 3, 'change')), 'todos-deleted.own.todo.yaml');
    });

    test('DPA-5: update, messages, entries and parts', async () => {
        const f = fakesWithQuests();
        f.put(OWNER, 'todos.own.todo.yaml', { id: 'old', title: 'o', description: 'o', status: 'in-progress', source: 'tomspecs:x#DEP-9', processes: [{ process: 'tracking', owner: OWNER, status: 'filed', history: [] }] });
        const plan = fullPlan();
        plan.update = [{ entry: 'DEP-9', todo: `${OWNER}/old`, quest: OWNER, file: 'todos.own.todo.yaml', fields: { processes: [{ process: 'tracking', owner: OWNER, status: 'withdrawn' }], source: 'tomspecs:y#DEP-9' } }];
        plan.messages = [{ entry: 'DEP-9', to: 'questMaster', quest: 'partner', text: 'DEP-9 is withdrawn.' }];
        const r = await applyDependencyPlan(f.ports, plan, { parts: ['update', 'messages'] });
        assert.deepEqual(r.entries.map((e) => [e.entry, e.updated, e.messages]), [['DEP-9', [`${OWNER}/old`], ['partner (queued)']]]);
        const old = f.get(OWNER, 'old')!;
        assert.equal(old.source, 'tomspecs:y#DEP-9');
        assert.deepEqual((old.processes as Json[])[0].status, 'withdrawn');
        assert.equal(((old.processes as Json[])[0].history as Json[]).length, 1);
        assert.equal(f.requests[0].text, 'DEP-9 is withdrawn.');
        assert.equal(r.applied.created.length, 0, 'update and messages create nothing');
        // The file tool's parts and an entry filter: only DEP-1's create and place.
        const g = fakesWithQuests();
        const r2 = await applyDependencyPlan(g.ports, plan, { parts: ['create', 'place'], entries: ['DEP-1'] });
        assert.deepEqual(r2.entries.map((e) => e.entry), ['DEP-1']);
        assert.equal(g.requests.length, 0, 'no messages');
    });

    test('DPA-6: the ids continue the stem\'s numbering', async () => {
        const f = fakesWithQuests();
        f.put(OWNER, 'todos-archived.own.todo.yaml', { id: 'appdep120_4_aaaa-old', title: 'o', description: 'o', status: 'completed' });
        f.put(OWNER, 'todos-deleted.own.todo.yaml', { id: 'appdep120_7_aaab-gone', title: 'g', description: 'g', status: 'cancelled' });
        const r = await applyDependencyPlan(f.ports, fullPlan(), { parts: ['create'], entries: ['DEP-5'] });
        assert.deepEqual(r.applied.created.map((c) => c.todo), [`${OWNER}/appdep120_8_alpt-dep-5-negotiation`]);
    });

    test('DPA-7: a plan of another format', () => {
        assert.equal(depPlanProblem(fullPlan()), undefined);
        assert.match(depPlanProblem({ ...fullPlan(), format: 'x' }) ?? '', /format is "x"/);
        assert.match(depPlanProblem({ ...fullPlan(), formatVersion: '2.0' }) ?? '', /version "2\.0" is not 1\.x/);
        assert.match(depPlanProblem({ ...fullPlan(), place: undefined }) ?? '', /no `place` list/);
    });

    test('DPA-8: only the tracking flow\'s statuses are written', async () => {
        assert.deepEqual(TRACKING_STATUSES, ['filed', 'accepted', 'in-work', 'delivered', 'refused', 'withdrawn']);
        assert.deepEqual(['agreed', 'available', 'in-work', 'to-file', 'bogus'].map(trackingStatusOf), ['accepted', 'delivered', 'in-work', undefined, undefined]);
        const f = fakesWithQuests();
        const tracked = (status: string) => ({ title: 't', description: 't', status: 'in-progress', processes: [{ process: 'tracking', owner: OWNER, status, history: [] }] });
        f.put(OWNER, 'todos.own.todo.yaml', { id: 'grp', ...tracked('filed') });
        f.put(OWNER, 'todos.own.todo.yaml', { id: 'odd', ...tracked('filed') });
        const plan = fullPlan();
        const update = (todo: string, status: string) => ({ entry: 'DEP-9', todo: `${OWNER}/${todo}`, quest: OWNER, file: 'todos.own.todo.yaml', fields: { processes: [{ process: 'tracking', owner: OWNER, status }] } });
        plan.update = [update('grp', 'available'), update('odd', 'to-file')];
        const r = await applyDependencyPlan(f.ports, plan, { parts: ['update'] });
        assert.equal(((f.get(OWNER, 'grp')!.processes as Json[])[0]).status, 'delivered', 'available is delivered');
        assert.equal(((f.get(OWNER, 'odd')!.processes as Json[])[0]).status, 'filed', 'a status the flow lacks is not written');
        assert.deepEqual(r.entries[0].updated, [`${OWNER}/grp`]);
        assert.match(r.entries[0].skipped.join('\n'), /odd: the tracking status "to-file" is none of the flow's/);
    });
});
