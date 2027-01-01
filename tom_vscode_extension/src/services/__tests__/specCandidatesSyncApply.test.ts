/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * Applying a candidates sync plan (services/specCandidatesSyncApply.ts, release_cycles 09a_rcy2) through the candidates
 * write path, on the in-memory todo store of the dependency fakes.
 *
 *   CSA-1 a first sync: the candidates group made on first use, a stage group and the deferred group inside it, the
 *         candidates in their groups (ids `<stem><n>_<date code>-<feature>`, source, product, the candidate flow
 *         `accepted` with category C), a blocked one with its `blocked_by`
 *   CSA-2 a second sync with nothing to do: nothing written
 *   CSA-3 a candidate moved to a new stage group, one updated (title, blocked_by cleared, status), one cancelled with
 *         its note (never deleted)
 *   CSA-4 a taken candidate is never touched: its own change_item, or its group's — left, named with the reason
 *   CSA-5 a plan of another format named; a create whose group was not made fails alone
 *   CSA-6 (candwrite1) a stage and the deferred group written as the plan gives them — `source` (the deferred list's
 *         `#DFSCP-DEFE-LST`, not `#deferred`), `title`, `description` — so the planner's rule for a live group (its
 *         `title`, `description` and `source` against what it plans: spec_candidates_sync.dart) finds nothing to
 *         update, and applying the plan again writes nothing; the candidates list reads the group as deferred
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { applyCandidatesSyncPlan, candSyncPlanProblem, type CandSyncGroup, type CandSyncPlan } from '../specCandidatesSyncApply.js';
import { isDeferredGroupSource } from '../releaseCandidates.js';
import { depFakes } from './_depApplyFakes.js';

type Json = Record<string, unknown>;
const Q = 'q';
const FILE = `candidates.${Q}.todo.yaml`;
const BP = 'products/app/releases/1.1.0/documents/app.sbp.tomspecs.yaml';

const plan = (over: Partial<CandSyncPlan> = {}): CandSyncPlan => ({
    format: 'candidates-sync-plan', formatVersion: '1.0', quest: Q, product: 'app', blueprint: BP, idStem: 'appcand', candidatesGroup: null,
    releases: ['app@1.0.0'], ensureGroups: [], create: [], update: [], move: [], cancel: [], findings: [], ...over,
});
const group = (key: string, kind: 'candidates' | 'stage' | 'deferred', anchor?: string) => ({
    key, kind, quest: Q, file: FILE, stem: 'appcand', title: kind === 'stage' ? `Stage ${anchor}` : kind === 'deferred' ? 'Deferred features' : 'Candidates of app',
    product: 'app', ...(anchor ? { source: `tomspecs:${BP}#${anchor}`, group: 'candidates' } : {}),
});
const create = (item: string, groupKey: string, extra: Json = {}) => ({
    key: `item/${item}`, kind: (groupKey === 'deferred' ? 'deferred' : 'feature') as 'feature' | 'deferred', item, quest: Q, file: FILE, stem: 'appcand',
    title: `Feature ${item}`, description: `The feature ${item}.`, source: `tomspecs:${BP}#${item}`, product: 'app', category: 'C' as const, group: groupKey,
    status: 'not-started' as const, processes: [{ process: 'candidate', owner: 'app', status: 'accepted' }], ...extra,
});

function fakes() {
    const f = depFakes();
    f.put(Q, `todos.${Q}.todo.yaml`, { id: 'dep1', title: 'a dependency', description: 'd', status: 'in-progress' });
    f.products.set(Q, ['app']);
    return f;
}

function firstPlan(): CandSyncPlan {
    return plan({
        ensureGroups: [group('stage/STAGE-STAG-2', 'stage', 'STAGE-STAG-2'), group('candidates', 'candidates'), group('deferred', 'deferred', 'deferred')],
        create: [
            create('FPE-ITEM-1', 'stage/STAGE-STAG-2'),
            create('FPE-ITEM-3', 'stage/STAGE-STAG-2', { status: 'blocked', blocked_by: [`${Q}/dep1`] }),
            create('DFSCP-ITEM-1', 'deferred'),
        ],
    });
}

describe('applying a candidates sync plan', () => {
    test('CSA-1: a first sync makes the groups and the candidates', () => {
        const f = fakes();
        const r = applyCandidatesSyncPlan(f.ports.todos, firstPlan());
        assert.deepEqual(r.errors, []);
        const cands = f.files.get(Q)!.get(FILE)!;
        const cg = cands.find((e) => e.group_kind === 'candidates')!;
        assert.equal(cg.product, 'app');
        assert.deepEqual(r.groups.map((g) => [g.key, g.created]), [['candidates', true], ['stage/STAGE-STAG-2', true], ['deferred', true]], 'the candidates group first');
        const stage = cands.find((e) => e.source === `tomspecs:${BP}#STAGE-STAG-2`)!;
        const deferred = cands.find((e) => e.source === `tomspecs:${BP}#deferred`)!;
        assert.deepEqual(cg.comprised_of, [stage.id, deferred.id], 'the stage and deferred groups inside the candidates group');
        assert.deepEqual(r.created.map((c) => c.todo), [`${Q}/appcand1_alpt-fpe-item-1`, `${Q}/appcand2_alpt-fpe-item-3`, `${Q}/appcand3_alpt-dfscp-item-1`]);
        assert.deepEqual(stage.comprised_of, ['appcand1_alpt-fpe-item-1', 'appcand2_alpt-fpe-item-3']);
        assert.deepEqual(deferred.comprised_of, ['appcand3_alpt-dfscp-item-1']);
        const c1 = f.get(Q, 'appcand1_alpt-fpe-item-1')!;
        assert.equal(f.fileOf(Q, 'appcand1_alpt-fpe-item-1'), FILE);
        assert.deepEqual([c1.title, c1.status, c1.source, c1.product], ['Feature FPE-ITEM-1', 'not-started', `tomspecs:${BP}#FPE-ITEM-1`, 'app']);
        const flow = (c1.processes as Json[])[0];
        assert.deepEqual([flow.process, flow.owner, flow.status, (flow.variables as Json).category], ['candidate', 'app', 'accepted', 'C']);
        const c2 = f.get(Q, 'appcand2_alpt-fpe-item-3')!;
        assert.deepEqual([c2.status, c2.blocked_by], ['blocked', [`${Q}/dep1`]]);
    });

    test('CSA-2: a second sync with nothing to do', () => {
        const f = fakes();
        applyCandidatesSyncPlan(f.ports.todos, firstPlan());
        const before = JSON.stringify([...f.files.get(Q)!]);
        const cg = f.files.get(Q)!.get(FILE)!.find((e) => e.group_kind === 'candidates')!;
        const r = applyCandidatesSyncPlan(f.ports.todos, plan({ candidatesGroup: `${Q}/${String(cg.id)}` }));
        assert.deepEqual([r.groups, r.created, r.updated, r.moved, r.cancelled, r.left, r.errors], [[], [], [], [], [], [], []]);
        assert.equal(JSON.stringify([...f.files.get(Q)!]), before, 'nothing written');
    });

    test('CSA-3: moved, updated, cancelled', () => {
        const f = fakes();
        applyCandidatesSyncPlan(f.ports.todos, firstPlan());
        const cands = f.files.get(Q)!.get(FILE)!;
        const cg = cands.find((e) => e.group_kind === 'candidates')!;
        const stage2 = `${Q}/${String(cands.find((e) => e.source === `tomspecs:${BP}#STAGE-STAG-2`)!.id)}`;
        const ref = (id: string): string => `${Q}/${id}`;
        const r = applyCandidatesSyncPlan(f.ports.todos, plan({
            candidatesGroup: `${Q}/${String(cg.id)}`,
            ensureGroups: [group('stage/STAGE-STAG-3', 'stage', 'STAGE-STAG-3')],
            move: [{ todo: ref('appcand1_alpt-fpe-item-1'), quest: Q, file: FILE, source: `tomspecs:${BP}#FPE-ITEM-1`, item: 'FPE-ITEM-1', from: stage2, to: 'stage/STAGE-STAG-3' }],
            update: [{ todo: ref('appcand2_alpt-fpe-item-3'), quest: Q, file: FILE, source: `tomspecs:${BP}#FPE-ITEM-3`, item: 'FPE-ITEM-3', fields: { title: 'Feature 3, renamed', blocked_by: [], status: 'not-started' } }],
            cancel: [{ todo: ref('appcand3_alpt-dfscp-item-1'), quest: Q, file: FILE, source: `tomspecs:${BP}#DFSCP-ITEM-1`, kind: 'candidate', item: 'DFSCP-ITEM-1', note: 'Cancelled by the candidates sync: the feature was removed from the specification.' }],
        }));
        assert.deepEqual(r.errors, []);
        const stage3 = r.groups.find((g) => g.key === 'stage/STAGE-STAG-3')!.todo;
        assert.deepEqual(r.moved, [{ todo: ref('appcand1_alpt-fpe-item-1'), from: stage2, to: stage3 }]);
        assert.deepEqual(f.get(Q, stage2.split('/')[1])!.comprised_of, ['appcand2_alpt-fpe-item-3']);
        assert.deepEqual(f.get(Q, stage3.split('/')[1])!.comprised_of, ['appcand1_alpt-fpe-item-1']);
        const c2 = f.get(Q, 'appcand2_alpt-fpe-item-3')!;
        assert.deepEqual([c2.title, c2.status, c2.blocked_by], ['Feature 3, renamed', 'not-started', undefined], 'blocked_by cleared');
        const c3 = f.get(Q, 'appcand3_alpt-dfscp-item-1')!;
        assert.equal(f.fileOf(Q, 'appcand3_alpt-dfscp-item-1'), FILE, 'never deleted');
        assert.deepEqual([c3.status, c3.notes], ['cancelled', 'Cancelled by the candidates sync: the feature was removed from the specification.']);
    });

    test('CSA-4: a taken candidate is never touched', () => {
        const f = fakes();
        applyCandidatesSyncPlan(f.ports.todos, firstPlan());
        f.ports.todos.update(Q, 'appcand1_alpt-fpe-item-1', { change_item: 'app@1.1.0#CHI-ITEM-4' });
        // The deferred group taken as a whole: its member is taken with it.
        const deferredId = String(f.files.get(Q)!.get(FILE)!.find((e) => e.source === `tomspecs:${BP}#deferred`)!.id);
        f.ports.todos.update(Q, deferredId, { change_item: 'app@1.1.0#CHI-ITEM-5' });
        const before1 = JSON.stringify(f.get(Q, 'appcand1_alpt-fpe-item-1'));
        const before3 = JSON.stringify(f.get(Q, 'appcand3_alpt-dfscp-item-1'));
        const r = applyCandidatesSyncPlan(f.ports.todos, plan({
            update: [{ todo: `${Q}/appcand1_alpt-fpe-item-1`, quest: Q, file: FILE, source: 's', item: 'FPE-ITEM-1', fields: { title: 'changed' } }],
            cancel: [{ todo: `${Q}/appcand3_alpt-dfscp-item-1`, quest: Q, file: FILE, source: 's', kind: 'candidate', item: 'DFSCP-ITEM-1', note: 'gone' }],
        }));
        assert.deepEqual(r.left.map((l) => l.todo), [`${Q}/appcand1_alpt-fpe-item-1`, `${Q}/appcand3_alpt-dfscp-item-1`]);
        assert.match(r.left[0].reason, /update left out: taken into a release \(change_item app@1\.1\.0#CHI-ITEM-4\)/);
        assert.match(r.left[1].reason, /cancel left out: its group .* is taken into a release \(change_item app@1\.1\.0#CHI-ITEM-5\)/);
        assert.equal(JSON.stringify(f.get(Q, 'appcand1_alpt-fpe-item-1')), before1);
        assert.equal(JSON.stringify(f.get(Q, 'appcand3_alpt-dfscp-item-1')), before3);
        assert.deepEqual([r.updated, r.cancelled], [[], []]);
    });

    test('CSA-5: a plan of another format; a create without its group', () => {
        assert.equal(candSyncPlanProblem(plan()), undefined);
        assert.match(candSyncPlanProblem({ ...plan(), format: 'x' }) ?? '', /format is "x"/);
        assert.match(candSyncPlanProblem({ ...plan(), move: undefined }) ?? '', /no `move` list/);
        const f = fakes();
        const r = applyCandidatesSyncPlan(f.ports.todos, plan({ ensureGroups: [group('candidates', 'candidates')], create: [create('FPE-ITEM-9', 'stage/STAGE-STAG-9'), create('FPE-ITEM-8', 'candidates')] }));
        assert.deepEqual(r.errors.map((e) => [e.op, e.todo]), [['create', 'item/FPE-ITEM-9']]);
        assert.deepEqual(r.created.map((c) => c.item), ['FPE-ITEM-8'], 'the other create goes on');
    });

    test('CSA-6: the groups written as the plan gives them', () => {
        const f = fakes();
        // The groups as tomspecs :spec-candidates-sync plans them (spec_candidates_sync.dart): its titles, descriptions
        // and sources, the deferred group's source the Blueprint's deferred list.
        const planned: CandSyncGroup[] = [
            group('candidates', 'candidates'),
            { ...group('stage/STAGE-STAG-P2-BLUEPRINT', 'stage', 'STAGE-STAG-P2-BLUEPRINT'), title: 'Stage Phase 2 — Solution Blueprint', description: 'The open features of stage STAGE-STAG-P2-BLUEPRINT of the Solution Blueprint.' },
            { ...group('deferred', 'deferred', 'DFSCP-DEFE-LST'), title: 'Deferred features', description: 'The deferred features of the Solution Blueprint.' },
        ];
        const first = plan({ ensureGroups: planned, create: [create('FPE-ITEM-1', 'stage/STAGE-STAG-P2-BLUEPRINT'), create('DFSCP-ITEM-1', 'deferred')] });
        const r = applyCandidatesSyncPlan(f.ports.todos, first);
        assert.deepEqual(r.errors, []);
        const written = (g: CandSyncGroup): Json => f.files.get(Q)!.get(FILE)!.find((e) => e.source === g.source)!;
        for (const g of planned.slice(1)) {
            const w = written(g);
            assert.ok(w, `${g.key} written with the plan's source ${g.source}`);
            // The planner's rule for a live group: an update when one of these differs from what it plans.
            assert.deepEqual({ title: w.title, description: w.description, source: w.source }, { title: g.title, description: g.description, source: g.source }, `${g.key}: nothing for the next sync to update`);
        }
        assert.equal(f.files.get(Q)!.get(FILE)!.filter((e) => String(e.source ?? '').endsWith('#deferred')).length, 0, 'no `#deferred` group beside the planned one');
        assert.ok(isDeferredGroupSource(planned[2].source) && isDeferredGroupSource(`tomspecs:${BP}#deferred`) && !isDeferredGroupSource(planned[1].source), 'read as the deferred group');
        // The next sync, finding every group as planned, plans no group; the same plan applied again finds them all.
        const before = JSON.stringify([...f.files.get(Q)!]);
        const cg = f.files.get(Q)!.get(FILE)!.find((e) => e.group_kind === 'candidates')!;
        const again = applyCandidatesSyncPlan(f.ports.todos, plan({ candidatesGroup: `${Q}/${String(cg.id)}`, ensureGroups: planned.slice(1) }));
        assert.deepEqual(again.groups.map((g) => g.created), [false, false], 'found by the planned source, none made again');
        assert.deepEqual([again.created, again.updated, again.moved, again.cancelled, again.errors], [[], [], [], [], []]);
        assert.equal(JSON.stringify([...f.files.get(Q)!]), before, 'nothing written');
    });
});
