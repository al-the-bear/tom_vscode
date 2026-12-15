/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The candidates write path (release_cycles 08a_rcy1; services/releaseCandidates.ts), over a memory store of todo
 * files and stubbed planned-release ports.
 *
 *   RCA-1  the candidates group: created on first use in `candidates.<quest>.todo.yaml`, found by group_kind and
 *          product (never by id); a product by id or `<product>@<quest>`; unknown and ambiguous products refused
 *   RCA-2  an own todo: the membership and the flow `accepted` (category B), the record where it is; refused — an
 *          unknown todo, a pointer entry, a change item, a release group, a candidate already, another product's
 *          todo, a root cause without category F, an unknown category
 *   RCA-3  a request as another quest's todo: a pointer in the candidates file, the record's candidate flow
 *          `proposed` (category A, the needed-by release, the requester) and tracking flow `filed`; refused — a
 *          pointer to a pointer, an own todo, a candidate of another product, an id the provider has, a deleted todo
 *   RCA-4  a request as text: filed in the provider's candidates file with its body, a pointer in the requester's own
 *          file; from the product's own quest an accepted own todo; refused — no title, no text, a body without type
 *   RCA-5  the stage and deferred groups: members of the candidates group, found by `source`
 *   RCA-6  the candidate flow: transitions checked by actor, history and notes, the end mapping (accepted →
 *          not-started, refused / withdrawn → cancelled), a reopen, the tracking flow following, an own todo at work
 *          keeping its status; not a candidate refused
 *   RCA-7  planned releases and change sets: the PRM and the change-set group; refusals; the undo of the PRM; take,
 *          back (to its stage group), between change sets; abandon to another release or back; a started release
 *   RCA-8  two writers in sequence (two windows over one store): each write re-reads, nothing is lost
 *   RCA-9  reading: the rows with their holders and flows; a dangling member, a deleted and an archived record
 *   RCA-10 the written files pass the todo schema and the corpus validator's release pass (one candidates group per
 *          product, a todo in one candidates group, a change set inside its candidates group)
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { stringify } from 'yaml';

import {
    abandonPlannedRelease, addOwnTodo, addRequestPointer, addRequestText, candidateCoreStatus, candidatesFileName, createPlannedRelease,
    ensureCandidatesGroup, ensureDeferredGroup, ensureStageGroup, listCandidates, moveBackToCandidates, moveBetweenChangeSets,
    moveToChangeSet, setCandidateFlow,
} from '../releaseCandidates';
import {
    CANDIDATE_FLOW_YAML, FACETS, NOW, TRACKING_FLOW_YAML, DW, candidatesFile, codeOf, flowOf, groupOf, todoOf, world, type World,
} from './_candidatesWorld';

describe('RCA-1 the candidates group', () => {
    test('created on first use, found by group_kind and product', () => {
        const w = world();
        const first = ensureCandidatesGroup(w.ports, 'tom_uam');
        assert.deepEqual(first, { ok: true, quest: 'uam', product: 'tom_uam', id: 'cand_alon-tom-uam', created: true });
        const g = groupOf(w, 'uam', 'tom_uam');
        assert.equal(g.title, 'Candidates of `tom_uam`');
        assert.equal(g.status, 'group');
        assert.deepEqual(g.comprised_of, []);
        assert.deepEqual(ensureCandidatesGroup(w.ports, 'tom_uam@uam'), { ok: true, quest: 'uam', product: 'tom_uam', id: 'cand_alon-tom-uam', created: false });
        // Found by its kind and product, whatever its id.
        g.id = 'renamed_group';
        assert.equal((ensureCandidatesGroup(w.ports, 'tom_uam') as { id: string }).id, 'renamed_group');
        // The other product of the quest gets its own.
        assert.equal((ensureCandidatesGroup(w.ports, 'tom_uam_web') as { id: string }).id, 'cand_alon-tom-uam-web');
    });

    test('unknown and ambiguous products are refused', () => {
        const w = world();
        assert.equal(codeOf(ensureCandidatesGroup(w.ports, 'nothing')), 'unknownProduct');
        assert.equal(codeOf(ensureCandidatesGroup(w.ports, 'tom_core@uam')), 'unknownProduct');
        assert.equal(codeOf(ensureCandidatesGroup(w.ports, 'Not A Product')), 'unknownProduct');
        w.products.web = ['tom_core'];
        assert.equal(codeOf(ensureCandidatesGroup(w.ports, 'tom_core')), 'ambiguousProduct');
        assert.equal(codeOf(ensureCandidatesGroup(w.ports, 'tom_core@core')), undefined);
        assert.equal(w.files.uam[candidatesFileName('uam')], undefined, 'nothing written by a refusal');
    });
});

describe('RCA-2 an own todo', () => {
    test('the membership and the flow accepted, the record where it is', () => {
        const w = world();
        const r = addOwnTodo(w.ports, { product: 'tom_uam', todo: 'own1', reason: 'needed', by: 'user' });
        assert.deepEqual(r, { ok: true, quest: 'uam', product: 'tom_uam', group: 'cand_alon-tom-uam', candidate: 'own1', record: 'uam/own1', flow: 'accepted' });
        assert.deepEqual(groupOf(w, 'uam', 'tom_uam').comprised_of, ['own1']);
        assert.ok(w.files.uam['todos.uam.todo.yaml'].some((t) => t.id === 'own1'), 'the record stays in its file');
        assert.deepEqual(flowOf(todoOf(w, 'uam', 'own1'), 'candidate', 'tom_uam'), {
            process: 'candidate', owner: 'tom_uam', status: 'accepted', history: [{ status: 'accepted', at: NOW, by: 'user' }],
            variables: { category: 'B', reason: 'needed' },
        });
        assert.equal(todoOf(w, 'uam', 'own1')!.status, 'not-started', 'the status is not touched');
    });

    test('refusals, nothing written', () => {
        const w = world();
        addOwnTodo(w.ports, { product: 'tom_uam', todo: 'own1' });
        const before = JSON.stringify(w.files);
        const cases: Array<[Parameters<typeof addOwnTodo>[1], string]> = [
            [{ product: 'tom_uam', todo: 'nope' }, 'unknownTodo'],
            [{ product: 'tom_uam', todo: 'gone' }, 'unknownTodo'],
            [{ product: 'tom_uam', todo: 'k2' }, 'pointerEntry'],
            [{ product: 'tom_uam', todo: 'ci1' }, 'changeItem'],
            [{ product: 'tom_uam', todo: 'rel' }, 'notACandidate'],
            [{ product: 'tom_uam', todo: 'own1' }, 'alreadyCandidate'],
            [{ product: 'tom_uam_web', todo: 'own1' }, 'otherProduct'],
            [{ product: 'tom_uam', todo: 'foreign' }, 'otherProduct'],
            [{ product: 'tom_uam', todo: 'own2', category: 'B', rootCause: 'a typo' }, 'rootCauseWithoutF'],
            [{ product: 'tom_uam', todo: 'own2', category: 'Z' }, 'invalidCategory'],
            [{ product: 'tom_uam', todo: 'own2', neededBy: { release: 'later' } }, 'invalidNeededBy'],
            [{ product: 'nothing', todo: 'own2' }, 'unknownProduct'],
        ];
        for (const [input, code] of cases) { assert.equal(codeOf(addOwnTodo(w.ports, input)), code, JSON.stringify(input)); }
        assert.equal(JSON.stringify(w.files), before);
        // Category F takes a root cause.
        const f = addOwnTodo(w.ports, { product: 'tom_uam', todo: 'own2', category: 'F', rootCause: 'a typo' });
        assert.equal(f.ok, true);
        assert.deepEqual(flowOf(todoOf(w, 'uam', 'own2'), 'candidate', 'tom_uam')!.variables, { category: 'F', rootCause: 'a typo' });
    });
});

describe('RCA-3 a request as another quest\'s todo', () => {
    test('a pointer in the candidates file; the record carries the candidate and the tracking flow', () => {
        const w = world();
        const r = addRequestPointer(w.ports, {
            product: 'tom_uam', todo: 'core/k1', reason: 'the export', requester: { quest: 'core', release: 'tom_core@2.0.0' },
            neededBy: { release: 'tom_core@2.0.0', byContract: 'phase4' },
        });
        assert.equal(r.ok, true);
        assert.deepEqual(candidatesFile(w, 'uam').find((t) => t.id === 'k1'), { id: 'k1', ref: 'core/k1' });
        assert.deepEqual(groupOf(w, 'uam', 'tom_uam').comprised_of, ['k1']);
        const rec = todoOf(w, 'core', 'k1');
        assert.deepEqual(flowOf(rec, 'candidate', 'tom_uam'), {
            process: 'candidate', owner: 'tom_uam', status: 'proposed', history: [{ status: 'proposed', at: NOW, by: 'tool' }],
            variables: { category: 'A', reason: 'the export', neededByRelease: 'tom_core@2.0.0', neededByContract: 'phase4', requesterQuest: 'core', requesterRelease: 'tom_core@2.0.0' },
        });
        assert.equal(flowOf(rec, 'tracking', 'core')!.status, 'filed');
        assert.equal(rec!.status, 'not-started');
    });

    test('refusals', () => {
        const w = world();
        ensureCandidatesGroup(w.ports, 'tom_core');
        assert.equal(codeOf(addOwnTodo(w.ports, { product: 'tom_core', todo: 'k2' })), undefined);
        const before = JSON.stringify(w.files);
        assert.equal(codeOf(addRequestPointer(w.ports, { product: 'tom_uam', todo: 'core/own2', requester: { quest: 'core' } })), 'pointerToPointer');
        assert.equal(codeOf(addRequestPointer(w.ports, { product: 'tom_uam', todo: 'uam/own1', requester: { quest: 'uam' } })), 'ownTodo');
        assert.equal(codeOf(addRequestPointer(w.ports, { product: 'tom_uam', todo: 'core/k2', requester: { quest: 'core' } })), 'otherProduct');
        assert.equal(codeOf(addRequestPointer(w.ports, { product: 'tom_uam', todo: 'core/kd', requester: { quest: 'core' } })), 'refDeleted');
        assert.equal(codeOf(addRequestPointer(w.ports, { product: 'tom_uam', todo: 'core/none', requester: { quest: 'core' } })), 'unknownTodo');
        assert.equal(codeOf(addRequestPointer(w.ports, { product: 'tom_uam', todo: 'k1', requester: { quest: 'core' } })), 'unknownTodo');
        assert.equal(codeOf(addRequestPointer(w.ports, { product: 'tom_uam', todo: 'core/k1', requester: { quest: 'core' }, category: 'C', rootCause: 'x' })), 'rootCauseWithoutF');
        w.files.uam['todos.uam.todo.yaml'].push({ id: 'k1', title: 'Same id', status: 'not-started', description: DW });
        assert.equal(codeOf(addRequestPointer(w.ports, { product: 'tom_uam', todo: 'core/k1', requester: { quest: 'core' } })), 'idTaken');
        w.files.uam['todos.uam.todo.yaml'].pop();
        assert.equal(JSON.stringify(w.files), before);
    });
});

describe('RCA-4 a request as text', () => {
    test('filed in the provider\'s candidates file, a pointer in the requester\'s own file', () => {
        const w = world();
        const r = addRequestText(w.ports, {
            product: 'tom_uam', title: 'Tenant export', text: 'We need it.\n\nDONE WHEN exported.', requester: { quest: 'core' },
            body: { section: 'IIS' }, body_type: 'application/vnd.tom.tomspecs.fragment+yaml',
        });
        assert.deepEqual(r, { ok: true, quest: 'uam', product: 'tom_uam', group: 'cand_alon-tom-uam', candidate: 'req_alon-tenant-export', record: 'uam/req_alon-tenant-export', flow: 'proposed', created: ['uam/req_alon-tenant-export', 'core/req_alon-tenant-export'] });
        const rec = candidatesFile(w, 'uam').find((t) => t.id === 'req_alon-tenant-export')!;
        assert.equal(rec.status, 'not-started');
        assert.equal(rec.product, 'tom_uam');
        assert.equal(rec.body_type, 'application/vnd.tom.tomspecs.fragment+yaml');
        assert.equal(flowOf(rec, 'candidate', 'tom_uam')!.status, 'proposed');
        assert.equal(flowOf(rec, 'candidate', 'tom_uam')!.variables!.category, 'A');
        assert.equal(flowOf(rec, 'tracking', 'core')!.status, 'filed');
        assert.deepEqual(w.files.core['todos.core.todo.yaml'].find((t) => t.id === 'req_alon-tenant-export'), { id: 'req_alon-tenant-export', ref: 'uam/req_alon-tenant-export' });
        assert.deepEqual(groupOf(w, 'uam', 'tom_uam').comprised_of, ['req_alon-tenant-export']);
    });

    test('from the product\'s own quest: an accepted own todo; refusals', () => {
        const w = world();
        const r = addRequestText(w.ports, { product: 'tom_uam', title: 'Own idea', text: 'Do it.', requester: { quest: 'uam' } });
        assert.equal(r.ok && r.flow, 'accepted');
        const rec = candidatesFile(w, 'uam').find((t) => t.id === 'req_alon-own-idea')!;
        assert.equal(flowOf(rec, 'candidate', 'tom_uam')!.variables!.category, 'B');
        assert.equal(flowOf(rec, 'tracking', 'uam'), undefined);
        assert.equal(codeOf(addRequestText(w.ports, { product: 'tom_uam', title: ' ', text: 'x', requester: { quest: 'core' } })), 'missingTitle');
        assert.equal(codeOf(addRequestText(w.ports, { product: 'tom_uam', title: 'x', text: '', requester: { quest: 'core' } })), 'missingText');
        assert.equal(codeOf(addRequestText(w.ports, { product: 'tom_uam', title: 'x', text: 'y', body: 'b', requester: { quest: 'core' } })), 'missingBodyType');
        assert.equal(codeOf(addRequestText(w.ports, { product: 'tom_uam', title: 'Own idea', text: 'again', requester: { quest: 'core' } })), 'idRefused');
    });
});

describe('RCA-5 the stage and deferred groups', () => {
    test('members of the candidates group, found by source', () => {
        const w = world();
        const s = ensureStageGroup(w.ports, { product: 'tom_uam', blueprint: 'tom_uam/tom_specs/documents/uam.sbp.tomspecs.yaml', stage: 'STG-2' });
        assert.deepEqual(s, { ok: true, quest: 'uam', id: 'candstg_alon-stg-2', created: true });
        const d = ensureDeferredGroup(w.ports, { product: 'tom_uam', blueprint: 'tom_uam/tom_specs/documents/uam.sbp.tomspecs.yaml' });
        assert.deepEqual(d, { ok: true, quest: 'uam', id: 'canddef_alon-deferred', created: true });
        const stage = candidatesFile(w, 'uam').find((t) => t.id === 'candstg_alon-stg-2')!;
        assert.equal(stage.source, 'tomspecs:tom_uam/tom_specs/documents/uam.sbp.tomspecs.yaml#STG-2');
        assert.equal(stage.status, 'group');
        assert.deepEqual(groupOf(w, 'uam', 'tom_uam').comprised_of, ['candstg_alon-stg-2', 'canddef_alon-deferred']);
        stage.id = 'stage_renamed';
        groupOf(w, 'uam', 'tom_uam').comprised_of = ['stage_renamed', 'canddef_alon-deferred'];
        assert.deepEqual(ensureStageGroup(w.ports, { product: 'tom_uam', blueprint: 'tom_uam/tom_specs/documents/uam.sbp.tomspecs.yaml', stage: 'STG-2' }), { ok: true, quest: 'uam', id: 'stage_renamed', created: false });
        assert.equal(codeOf(ensureStageGroup(w.ports, { product: 'tom_uam', blueprint: '', stage: 'x' })), 'missingSource');
    });
});

describe('RCA-6 the candidate flow', () => {
    const requested = (): World => {
        const w = world();
        addRequestPointer(w.ports, { product: 'tom_uam', todo: 'core/k1', requester: { quest: 'core' } });
        return w;
    };

    test('the end mapping', () => {
        const facet = FACETS.get('candidate')!;
        assert.equal(candidateCoreStatus(facet, 'accepted'), 'not-started');
        assert.equal(candidateCoreStatus(facet, 'refused'), 'cancelled');
        assert.equal(candidateCoreStatus(facet, 'withdrawn'), 'cancelled');
        assert.equal(candidateCoreStatus(facet, 'proposed'), 'not-started');
    });

    test('accepted by an agent; the tracking flow follows', () => {
        const w = requested();
        const r = setCandidateFlow(w.ports, { product: 'tom_uam', todo: 'k1', status: 'accepted', by: 'agent', note: 'fits 1.2' });
        assert.deepEqual(r, { ok: true, record: 'core/k1', from: 'proposed', to: 'accepted', tracking: { from: 'filed', to: 'accepted' } });
        const rec = todoOf(w, 'core', 'k1')!;
        assert.deepEqual(flowOf(rec, 'candidate', 'tom_uam')!.history, [{ status: 'proposed', at: NOW, by: 'tool' }, { status: 'accepted', at: NOW, by: 'agent' }]);
        assert.equal(flowOf(rec, 'tracking', 'core')!.status, 'accepted');
        assert.equal(rec.status, 'not-started');
        assert.match(String(rec.notes), /candidate \(tom_uam\): proposed → accepted \(agent\): fits 1\.2/);
        // The record named as <quest>/<id> works the same.
        assert.equal(codeOf(setCandidateFlow(w.ports, { product: 'tom_uam', todo: 'core/k1', status: 'proposed', by: 'user' })), undefined);
    });

    test('a refusal is the user\'s; it cancels; a reopen sets it back', () => {
        const w = requested();
        const agent = setCandidateFlow(w.ports, { product: 'tom_uam', todo: 'k1', status: 'refused', by: 'agent' });
        assert.equal(codeOf(agent), 'transitionRefused');
        assert.deepEqual((agent as { allowed: string[] }).allowed, ['accepted', 'withdrawn']);
        const r = setCandidateFlow(w.ports, { product: 'tom_uam', todo: 'k1', status: 'refused', by: 'user', note: 'not in scope' });
        assert.deepEqual(r, { ok: true, record: 'core/k1', from: 'proposed', to: 'refused', coreStatus: 'cancelled', tracking: { from: 'filed', to: 'refused' } });
        assert.equal(todoOf(w, 'core', 'k1')!.status, 'cancelled');
        const back = setCandidateFlow(w.ports, { product: 'tom_uam', todo: 'k1', status: 'proposed', by: 'user' });
        assert.deepEqual(back, { ok: true, record: 'core/k1', from: 'refused', to: 'proposed', coreStatus: 'not-started', tracking: { from: 'refused', to: 'filed' } });
        const withdrawn = setCandidateFlow(w.ports, { product: 'tom_uam', todo: 'k1', status: 'withdrawn', by: 'agent' });
        assert.equal(withdrawn.ok && withdrawn.coreStatus, 'cancelled');
        assert.equal(flowOf(todoOf(w, 'core', 'k1'), 'tracking', 'core')!.status, 'withdrawn');
    });

    test('an own todo at work keeps its status; not a candidate refused', () => {
        const w = world();
        addOwnTodo(w.ports, { product: 'tom_uam', todo: 'own2' });
        const r = setCandidateFlow(w.ports, { product: 'tom_uam', todo: 'own2', status: 'proposed', by: 'user' });
        assert.deepEqual(r, { ok: true, record: 'uam/own2', from: 'accepted', to: 'proposed' });
        assert.equal(todoOf(w, 'uam', 'own2')!.status, 'in-progress');
        assert.equal(codeOf(setCandidateFlow(w.ports, { product: 'tom_uam', todo: 'own1', status: 'accepted', by: 'user' })), 'notACandidate');
        assert.equal(codeOf(setCandidateFlow(w.ports, { product: 'tom_uam_web', todo: 'own2', status: 'accepted', by: 'user' })), 'notACandidate');
        assert.equal(codeOf(setCandidateFlow(w.ports, { product: 'tom_uam', todo: 'own2', status: 'nonsense', by: 'user' })), 'transitionRefused');
    });
});

describe('RCA-7 planned releases and change sets', () => {
    const planned = async (): Promise<World> => {
        const w = world();
        addOwnTodo(w.ports, { product: 'tom_uam', todo: 'own1' });
        const stage = ensureStageGroup(w.ports, { product: 'tom_uam', blueprint: 'sbp.tomspecs.yaml', stage: 'STG-1' }) as { id: string };
        w.files.uam[candidatesFileName('uam')].push({ id: 'feat1', title: 'Feature', status: 'not-started', description: DW });
        w.ports.update('uam', stage.id, { comprised_of: ['feat1'] });
        w.ports.update('uam', 'feat1', { processes: [{ process: 'candidate', owner: 'tom_uam', status: 'accepted', variables: { category: 'C' } }] });
        addRequestPointer(w.ports, { product: 'tom_uam', todo: 'core/k1', requester: { quest: 'core' } });
        assert.equal((await createPlannedRelease(w.ports, { product: 'tom_uam', version: '1.2.0', kind: 'minor' })).ok, true);
        return w;
    };

    test('a planned release: its PRM and its change-set group', async () => {
        const w = await planned();
        assert.deepEqual(w.prms, ['tom_uam@1.2.0 minor']);
        const chs = candidatesFile(w, 'uam').find((t) => t.group_kind === 'change_set')!;
        assert.equal(chs.id, 'chs_alon-tom-uam-1-2-0');
        assert.equal(chs.release, 'tom_uam@1.2.0');
        assert.equal(chs.product, 'tom_uam');
        assert.ok((groupOf(w, 'uam', 'tom_uam').comprised_of as string[]).includes('chs_alon-tom-uam-1-2-0'));
    });

    test('refusals and the undo of the PRM', async () => {
        const w = await planned();
        assert.equal(codeOf(await createPlannedRelease(w.ports, { product: 'tom_uam', version: '1.2.0', kind: 'minor' })), 'changeSetExists');
        assert.equal(codeOf(await createPlannedRelease(w.ports, { product: 'tom_uam', version: '1.3.0', kind: 'emergency' })), 'invalidKind');
        assert.equal(codeOf(await createPlannedRelease(w.ports, { product: 'tom_uam', version: '1.3', kind: 'minor' })), 'invalidRelease');
        w.exists.add('tom_uam@1.3.0');
        assert.equal(codeOf(await createPlannedRelease(w.ports, { product: 'tom_uam', version: '1.3.0', kind: 'minor' })), 'releaseExists');
        w.prmRefusal = { code: 'noBase', error: 'no released base' };
        assert.equal(codeOf(await createPlannedRelease(w.ports, { product: 'tom_uam', version: '1.4.0', kind: 'minor' })), 'noBase');
        w.prmRefusal = undefined;
        w.failCreate = 'chs_';
        const failed = await createPlannedRelease(w.ports, { product: 'tom_uam', version: '1.4.0', kind: 'minor' });
        assert.equal(codeOf(failed), 'writeFailed');
        assert.deepEqual(w.removed, ['tom_uam@1.4.0'], 'the PRM written before is removed again');
        const none = { ...w.ports, planned: undefined };
        assert.equal(codeOf(await createPlannedRelease(none, { product: 'tom_uam', version: '1.5.0', kind: 'minor' })), 'notSupported');
    });

    test('take, back to the stage group, between change sets', async () => {
        const w = await planned();
        assert.equal((await createPlannedRelease(w.ports, { product: 'tom_uam', version: '1.3.0', kind: 'minor' })).ok, true);
        assert.deepEqual(moveToChangeSet(w.ports, { release: 'tom_uam@1.2.0', todo: 'own1' }), { ok: true, todo: 'uam/own1', from: 'uam/cand_alon-tom-uam', to: 'uam/chs_alon-tom-uam-1-2-0' });
        assert.deepEqual(moveToChangeSet(w.ports, { release: 'tom_uam@1.2.0', todo: 'feat1' }), { ok: true, todo: 'uam/feat1', from: 'uam/candstg_alon-stg-1', to: 'uam/chs_alon-tom-uam-1-2-0' });
        assert.deepEqual(todoOf(w, 'uam', 'chs_alon-tom-uam-1-2-0')!.comprised_of, ['own1', 'feat1']);
        assert.deepEqual(todoOf(w, 'uam', 'candstg_alon-stg-1')!.comprised_of, []);
        assert.equal(flowOf(todoOf(w, 'uam', 'feat1'), 'candidate', 'tom_uam')!.variables!.fromGroup, 'candstg_alon-stg-1');
        assert.equal(codeOf(moveToChangeSet(w.ports, { release: 'tom_uam@1.2.0', todo: 'own1' })), 'inChangeSet');
        assert.equal(codeOf(moveToChangeSet(w.ports, { release: 'tom_uam@1.2.0', todo: 'k1' })), 'notAccepted');
        assert.equal(codeOf(moveToChangeSet(w.ports, { release: 'tom_uam@9.0.0', todo: 'k1' })), 'noChangeSet');
        assert.equal(codeOf(moveToChangeSet(w.ports, { release: 'tom_uam@1.2.0', todo: 'own2' })), 'notACandidate');
        assert.equal(codeOf(moveToChangeSet(w.ports, { release: 'tom_uam@1.2.0', todo: 'candstg_alon-stg-1' })), 'notACandidate');
        assert.equal(codeOf(moveToChangeSet(w.ports, { release: 'uam 1.2', todo: 'own1' })), 'invalidRelease');

        assert.deepEqual(moveBackToCandidates(w.ports, { release: 'tom_uam@1.2.0', todo: 'feat1' }), { ok: true, todo: 'uam/feat1', from: 'uam/chs_alon-tom-uam-1-2-0', to: 'uam/candstg_alon-stg-1' });
        assert.deepEqual(todoOf(w, 'uam', 'candstg_alon-stg-1')!.comprised_of, ['feat1']);
        assert.equal(flowOf(todoOf(w, 'uam', 'feat1'), 'candidate', 'tom_uam')!.variables!.fromGroup, undefined);
        assert.equal(codeOf(moveBackToCandidates(w.ports, { release: 'tom_uam@1.2.0', todo: 'feat1' })), 'notInChangeSet');

        assert.deepEqual(moveBetweenChangeSets(w.ports, { release: 'tom_uam@1.2.0', to: 'tom_uam@1.3.0', todo: 'own1' }), { ok: true, todo: 'uam/own1', from: 'uam/chs_alon-tom-uam-1-2-0', to: 'uam/chs_alon-tom-uam-1-3-0' });
        assert.equal(codeOf(moveBetweenChangeSets(w.ports, { release: 'tom_uam@1.3.0', to: 'tom_uam@1.3.0', todo: 'own1' })), 'sameChangeSet');
        assert.equal(codeOf(moveBetweenChangeSets(w.ports, { release: 'tom_uam@1.2.0', to: 'tom_uam@1.3.0', todo: 'own1' })), 'notInChangeSet');
        // Back without a stage group: to the candidates group.
        assert.equal((moveBackToCandidates(w.ports, { release: 'tom_uam@1.3.0', todo: 'own1' }) as { to: string }).to, 'uam/cand_alon-tom-uam');
    });

    test('abandoning a planned release', async () => {
        const w = await planned();
        assert.equal((await createPlannedRelease(w.ports, { product: 'tom_uam', version: '1.3.0', kind: 'minor' })).ok, true);
        moveToChangeSet(w.ports, { release: 'tom_uam@1.2.0', todo: 'own1' });
        moveToChangeSet(w.ports, { release: 'tom_uam@1.2.0', todo: 'feat1' });
        assert.equal(codeOf(abandonPlannedRelease(w.ports, { release: 'tom_uam@1.2.0', releaseStarted: true })), 'releaseStarted');
        const toOther = abandonPlannedRelease(w.ports, { release: 'tom_uam@1.2.0', to: 'tom_uam@1.3.0' });
        assert.deepEqual(toOther, { ok: true, release: 'tom_uam@1.2.0', moved: ['uam/own1', 'uam/feat1'], to: 'tom_uam@1.3.0' });
        assert.deepEqual(todoOf(w, 'uam', 'chs_alon-tom-uam-1-3-0')!.comprised_of, ['own1', 'feat1']);
        assert.ok(!(groupOf(w, 'uam', 'tom_uam').comprised_of as string[]).includes('chs_alon-tom-uam-1-2-0'));
        assert.ok(w.files.uam['candidates-deleted.uam.todo.yaml'].some((t) => t.id === 'chs_alon-tom-uam-1-2-0'), 'deleted recoverably');
        assert.deepEqual(w.removed, ['tom_uam@1.2.0']);
        const back = abandonPlannedRelease(w.ports, { release: 'tom_uam@1.3.0' });
        assert.equal(back.ok && back.to, 'uam/cand_alon-tom-uam');
        assert.deepEqual(todoOf(w, 'uam', 'candstg_alon-stg-1')!.comprised_of, ['feat1'], 'the feature back in its stage group');
        assert.ok((groupOf(w, 'uam', 'tom_uam').comprised_of as string[]).includes('own1'));
        assert.equal(codeOf(abandonPlannedRelease(w.ports, { release: 'tom_uam@1.3.0' })), 'noChangeSet');
    });
});

describe('RCA-8 two writers in sequence', () => {
    test('two windows over one store: each write re-reads first, nothing is lost', () => {
        const w = world();
        const a = w.ports;
        const b = { ...w.ports };
        ensureCandidatesGroup(a, 'tom_uam');
        assert.equal(addOwnTodo(b, { product: 'tom_uam', todo: 'own2' }).ok, true);
        assert.equal(addOwnTodo(a, { product: 'tom_uam', todo: 'own1' }).ok, true);
        assert.equal(addRequestPointer(b, { product: 'tom_uam', todo: 'core/k1', requester: { quest: 'core' } }).ok, true);
        assert.deepEqual(groupOf(w, 'uam', 'tom_uam').comprised_of, ['own2', 'own1', 'k1']);
        assert.equal(codeOf(addOwnTodo(a, { product: 'tom_uam', todo: 'own2' })), 'alreadyCandidate', 'the second window sees the first one\'s write');
    });
});

describe('RCA-9 reading', () => {
    test('rows with holders and flows; a dangling member, a deleted and an archived record', async () => {
        const w = world();
        addOwnTodo(w.ports, { product: 'tom_uam', todo: 'own1' });
        addRequestPointer(w.ports, { product: 'tom_uam', todo: 'core/k1', requester: { quest: 'core' } });
        await createPlannedRelease(w.ports, { product: 'tom_uam', version: '1.2.0', kind: 'minor' });
        moveToChangeSet(w.ports, { release: 'tom_uam@1.2.0', todo: 'own1' });
        const g = groupOf(w, 'uam', 'tom_uam');
        g.comprised_of = [...(g.comprised_of as string[]), 'vanished', 'gone', 'old'];
        const r = listCandidates(w.ports, 'tom_uam');
        assert.equal(r.ok, true);
        const rows = (r as unknown as { rows: Array<Record<string, unknown>> }).rows;
        const row = (m: string): Record<string, unknown> | undefined => rows.find((x) => x.member === m);
        assert.equal(row('uam/k1')!.record, 'core/k1');
        assert.equal(row('uam/k1')!.flow, 'proposed');
        assert.equal(row('uam/k1')!.holderKind, 'candidates');
        assert.equal(row('uam/own1')!.holderKind, 'change_set');
        assert.equal(row('uam/own1')!.release, 'tom_uam@1.2.0');
        assert.deepEqual(row('uam/vanished')!.problems, ['refMissing']);
        assert.deepEqual(row('uam/gone')!.problems, ['refDeleted']);
        assert.deepEqual(row('uam/old')!.problems, ['refArchived']);
        assert.deepEqual(listCandidates(w.ports, 'tom_uam_web'), { ok: true, quest: 'uam', product: 'tom_uam_web', rows: [] });
    });
});

/** The `_ai/schemas` folder above this checkout, when it is there. */
function schemasFolder(): string | undefined {
    let dir = __dirname;
    for (let i = 0; i < 12; i++) {
        const candidate = path.join(dir, '_ai', 'schemas');
        if (fs.existsSync(path.join(candidate, 'todo_release.py'))) { return candidate; }
        dir = path.dirname(dir);
    }
    return undefined;
}

const VALIDATE = `
import json, os, sys
sys.path.insert(0, sys.argv[1])
import todo_release as trel
from todo_validation import load_schema, read_disk, validator_for
import yaml
ai = sys.argv[2]
validator = validator_for(load_schema())
corpus, schema_errors = {}, []
for quest in os.listdir(os.path.join(ai, "quests")):
    folder = os.path.join(ai, "quests", quest)
    for name in os.listdir(folder):
        if name.endswith(".todo.yaml"):
            p = os.path.join(folder, name)
            data = read_disk(p)
            corpus[p] = data
            for e in validator.iter_errors(data):
                schema_errors.append(f"{name}: {'/'.join(str(x) for x in e.absolute_path)}: {e.message}")
found = trel.check_corpus(corpus, ai)
print(json.dumps({"schema": schema_errors, "errors": [f"{f.kind}: {f.todo_id}: {f.detail}" for f in trel.blocking(found)]}))
`;

describe('RCA-10 the written files pass the schema and the corpus validator', () => {
    const schemas = schemasFolder();
    const python = spawnSync('python3', ['-c', 'import yaml, jsonschema'], { encoding: 'utf-8' });
    const skip = !schemas ? 'no _ai/schemas above this checkout' : python.status !== 0 ? 'python3 with yaml and jsonschema is missing' : false;

    const check = (w: World): { schema: string[]; errors: string[] } => {
        const base = fs.mkdtempSync(path.join(os.tmpdir(), 'release-candidates-'));
        try {
            const ai = path.join(base, '_ai');
            for (const [flow, text] of [['candidate', CANDIDATE_FLOW_YAML], ['tracking', TRACKING_FLOW_YAML]]) {
                fs.mkdirSync(path.join(ai, 'processes', flow), { recursive: true });
                fs.writeFileSync(path.join(ai, 'processes', flow, `${flow}.flow.yaml`), text);
            }
            for (const [quest, files] of Object.entries(w.files)) {
                const folder = path.join(ai, 'quests', quest);
                fs.mkdirSync(folder, { recursive: true });
                fs.writeFileSync(path.join(folder, 'quest.yaml'), stringify({ type: 'folder', repositories: [], products: (w.products[quest] ?? []).map((id) => ({ id, name: id })) }));
                for (const [name, todos] of Object.entries(files)) { fs.writeFileSync(path.join(folder, name), stringify({ quest, created: '2026-12-15', todos })); }
            }
            const run = spawnSync('python3', ['-c', VALIDATE, schemas!, ai], { encoding: 'utf-8' });
            assert.equal(run.status, 0, run.stderr);
            return JSON.parse(run.stdout) as { schema: string[]; errors: string[] };
        } finally {
            fs.rmSync(base, { recursive: true, force: true });
        }
    };

    test('every member kind, a change set and a moved candidate: no finding', { skip }, async () => {
        const w = world();
        addOwnTodo(w.ports, { product: 'tom_uam', todo: 'own1' });
        addRequestPointer(w.ports, { product: 'tom_uam', todo: 'core/k1', requester: { quest: 'core' }, neededBy: { release: 'tom_core@2.0.0' } });
        addRequestText(w.ports, { product: 'tom_uam', title: 'Tenant export', text: 'We need it.', requester: { quest: 'core' } });
        ensureStageGroup(w.ports, { product: 'tom_uam', blueprint: 'sbp.tomspecs.yaml', stage: 'STG-1' });
        ensureDeferredGroup(w.ports, { product: 'tom_uam', blueprint: 'sbp.tomspecs.yaml' });
        await createPlannedRelease(w.ports, { product: 'tom_uam', version: '1.2.0', kind: 'minor' });
        moveToChangeSet(w.ports, { release: 'tom_uam@1.2.0', todo: 'own1' });
        setCandidateFlow(w.ports, { product: 'tom_uam', todo: 'k1', status: 'accepted', by: 'user' });
        ensureCandidatesGroup(w.ports, 'tom_core');
        addOwnTodo(w.ports, { product: 'tom_core', todo: 'k2' });
        assert.deepEqual(check(w), { schema: [], errors: [] });
    });

    test('a second candidates group for a product and a todo in two of them are reported', { skip }, () => {
        const w = world();
        addOwnTodo(w.ports, { product: 'tom_uam', todo: 'own1' });
        w.files.uam[candidatesFileName('uam')].push({ id: 'cand_second', title: 'Second', status: 'group', group_kind: 'candidates', product: 'tom_uam', comprised_of: ['own1'] });
        const errors = check(w).errors.map((e) => e.split(':')[0]).sort();
        assert.deepEqual([...new Set(errors)], ['candidateInTwoGroups', 'candidatesDuplicate']);
    });
});
