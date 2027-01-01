/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) *   RTW-8 (relphid1) the ids by TD-106: the release todo `<product>_r<version>_<date code>-<description>`, a release phase
 *         todo `<product>_r<version>_p<phase>_<date code>-<description>` — phase3 → p3-1 (the process has phase3-2),
 *         phase3-2 → p3-2, phase4 → p4-1, phase7 → p7, phasee → pe; the description from the title (its *Phase 3.1 —*
 *         lead-in and its *of Tom UAM 1.0.0* dropped), from the default title *Phase 3.1 of <release>* without one
 */
/**
 * The release-todo tools (collab_execution 08_cex7; services/releaseTodoWriter.ts, tools/release-todo-tools.ts), with
 * memory ports and a stubbed confirmation.
 *
 *   RTW-1 creating the release todo: in the quest holding the product, with its fields and notes, no release phase
 *         todos; refused — a second one for the release, another quest calling, no PRM, an unknown product, a bad
 *         release
 *   RTW-2 release phase todos added (ordered by the release process's phases) and removed (a large change: confirmed,
 *         declined); a second one for a phase and a phase the process does not have refused
 *   RTW-3 members: an own group, a group of another quest, a partner member; reorder, move (started work confirmed),
 *         remove, repeat a todo; a change to another quest's group refused naming the dependency update; a change
 *         breaking the checks refused with its findings; every change in the release todo's notes
 *   RTW-4 the rights per caller: another quest; once the process runs only the release's lane and the user
 *   RTW-5 the state: the view, one quest, counts without detail, `since` and `nothingNew`
 *   RTW-6 the tools' answers and timings
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    createReleaseTodo, getReleaseState, updateReleaseTodo, type ReleaseTodoWriterPorts, type WriterCaller,
} from '../releaseTodoWriter';
import type { PlanLookup, PlanRecord } from '../../utils/releaseTodoPlan';
import type { PartnerPlacement } from '../../utils/releaseTodoMembers';
import { createReleaseTodoImpl, getReleaseStateImpl, updateReleaseTodoImpl } from '../../tools/release-todo-tools';
import type { ReleaseModel } from '../../utils/releaseView';
import { withTiming } from '../../tools/__tests__/_timing.js';
import { defaultPhaseTodoTitle, idDescription, releasePhaseNumber, releasePhaseTodoId, releaseTodoId } from '../../utils/releaseTodoIds';

type Rec = Record<string, unknown> & { id: string };

interface World {
    p: ReleaseTodoWriterPorts;
    live: Record<string, Rec[]>;
    placements: PartnerPlacement[];
    confirms: string[];
    answer: boolean;
    prm: boolean;
}

const DW = 'Do it.\n\nDONE WHEN done.';

function world(): World {
    const w = {
        live: {
            uam: [
                { id: 'g1', title: 'Views', status: 'group', comprised_of: ['a1'], resources: ['git://h/o/uam#lib/'] },
                { id: 'a1', status: 'not-started', description: DW },
                { id: 'g2', status: 'group', comprised_of: ['a2'], resources: ['git://h/o/uam#lib/'] },
                { id: 'a2', status: 'in-progress', description: DW },
                { id: 't1', status: 'completed', description: DW },
                { id: 'wv', status: 'not-started', description: DW },
            ],
            core: [{ id: 'dep', status: 'group', comprised_of: ['c1'] }, { id: 'c1', status: 'completed', description: DW }],
            webwork: [{ id: 'wv', ref: 'uam/wv' }],
        },
        placements: [{ member: 'wv', partner: 'webwork', release: 'tom_uam@1.2.0', releaseTodo: 'x', placedAt: 't', state: 'placed' }] as PartnerPlacement[],
        confirms: [] as string[], answer: true, prm: true,
    } as unknown as World;
    const record = (q: string, id: string): PlanRecord | undefined => {
        const e = w.live[q]?.find((t) => t.id === id);
        if (e && typeof e.ref === 'string') { const [rq, rid] = e.ref.split('/'); return record(rq, rid); }
        return e ? { quest: q, id, entry: e } : undefined;
    };
    const lookup: PlanLookup = {
        record,
        quests: () => Object.keys(w.live),
        liveRecords: (q) => (w.live[q] ?? []).filter((t) => typeof t.ref !== 'string').map((t) => ({ quest: q, id: t.id, entry: t })),
        placements: () => w.placements,
        processPhases: (p) => (p === 'tom_specs' ? ['phase0', 'phase4', 'phaseR'] : undefined),
    };
    w.p = {
        lookup,
        productQuest: (product) => (product === 'tom_uam' ? 'uam' : undefined),
        prmExists: () => w.prm,
        dateCode: () => 'alnm',
        create: (quest, todo) => { w.live[quest].push(todo as Rec); },
        update: (quest, id, fields) => {
            const t = w.live[quest].find((x) => x.id === id)!;
            for (const [k, v] of Object.entries(fields)) { if (v === null) { delete t[k]; } else { t[k] = v; } }
        },
        confirm: async (question, detail) => { w.confirms.push(`${question} ${detail}`); return w.answer; },
        now: () => new Date('2026-12-14T10:00:00Z'),
    };
    return w;
}

const UAM: WriterCaller = { quest: 'uam' };
const REL = 'tom_uam@1.2.0';
const RID = 'tom_uam_r1-2-0_alnm-release-of-tom-uam';
const find = (w: World, q: string, id: string): Rec | undefined => w.live[q].find((t) => t.id === id);

/** A world with the release todo created and its process started (a `tom_specs` entry, running). */
function withRelease(running = false): World {
    const w = world();
    const r = createReleaseTodo(w.p, { release: REL, title: 'Release 1.2.0 of Tom UAM' }, UAM);
    assert.equal(r.ok, true, JSON.stringify(r));
    const rel = find(w, 'uam', RID)!;
    rel.processes = [{ process: 'tom_specs', run: 'rel-tom_uam-1_2_0', position: { levels: [{ process: 'tom_specs', phase: 'phase0', step: 's', ...(running ? {} : { completed: true }) }] } }];
    return w;
}

describe('the release-todo tools', () => {
    test('RTW-1: creating the release todo', () => {
        const w = world();
        const r = createReleaseTodo(w.p, { release: REL, title: 'Release 1.2.0 of Tom UAM', review: 'review', correlationId: 'iss-7' }, UAM);
        assert.deepEqual(r, { ok: true, quest: 'uam', id: RID, release: REL, warnings: [] });
        const rel = find(w, 'uam', RID)!;
        assert.deepEqual([rel.group_kind, rel.release, rel.product, rel.status, rel.comprised_of, rel.review, rel.origin_correlation_id], ['release', REL, 'tom_uam', 'group', [], 'review', 'iss-7']);
        assert.match(String(rel.notes), /^2026-12-14: created by tomAi_createReleaseTodo/);
        const code = (x: unknown): string => (x as { code: string }).code;
        assert.equal(code(createReleaseTodo(w.p, { release: REL, title: 'again' }, UAM)), 'releaseTwice', 'a release has exactly one');
        const w2 = world();
        assert.equal(code(createReleaseTodo(w2.p, { release: REL, title: 't' }, { quest: 'core' })), 'notOwner');
        w2.prm = false;
        assert.equal(code(createReleaseTodo(w2.p, { release: REL, title: 't' }, UAM)), 'prmMissing');
        assert.equal(code(createReleaseTodo(w2.p, { release: 'nope@1.0.0', title: 't' }, UAM)), 'unknownProduct');
        assert.equal(code(createReleaseTodo(w2.p, { release: 'tom_uam@1.2', title: 't' }, UAM)), 'invalidRelease');
    });

    test('RTW-2: release phase todos', async () => {
        const w = withRelease();
        const r = await updateReleaseTodo(w.p, { release: REL, changes: [{ op: 'addPhaseTodo', releasePhase: 'phaseR' }, { op: 'addPhaseTodo', releasePhase: 'phase4', title: 'Implementation' }] }, UAM);
        assert.ok(r.ok, JSON.stringify(r));
        const ph4 = 'tom_uam_r1-2-0_p4_alnm-implementation';
        const phR = 'tom_uam_r1-2-0_pr_alnm-phase-r';
        const rel = find(w, 'uam', RID)!;
        assert.deepEqual(rel.phases, [[ph4], [phR]], 'ordered by the release process\'s phases');
        assert.deepEqual([find(w, 'uam', ph4)!.group_kind, find(w, 'uam', ph4)!.release_phase, find(w, 'uam', ph4)!.title], ['release_phase', 'phase4', 'Implementation']);
        const code = async (changes: never[]): Promise<string> => ((await updateReleaseTodo(w.p, { release: REL, changes }, UAM)) as { code?: string }).code ?? 'ok';
        assert.equal(await code([{ op: 'addPhaseTodo', releasePhase: 'phase4' }] as never[]), 'phaseTodoTwice');
        assert.equal(await code([{ op: 'addPhaseTodo', releasePhase: 'phase9' }] as never[]), 'unknownReleasePhase');
        w.answer = false;
        assert.equal(await code([{ op: 'removePhaseTodo', phaseTodo: phR }] as never[]), 'declined', 'a large change, declined');
        assert.match(w.confirms[0], /remove the release phase todo tom_uam_r1-2-0_pr_alnm-phase-r/);
        assert.deepEqual(find(w, 'uam', RID)!.phases, [[ph4], [phR]], 'nothing written');
        w.answer = true;
        const removed = await updateReleaseTodo(w.p, { release: REL, changes: [{ op: 'removePhaseTodo', phaseTodo: phR }], reason: 'no release step needed' }, UAM);
        assert.equal((removed as { confirmed?: boolean }).confirmed, true);
        assert.deepEqual([find(w, 'uam', RID)!.phases, find(w, 'uam', phR)!.status], [[[ph4]], 'cancelled']);
        assert.match(String(find(w, 'uam', RID)!.notes), /removed the release phase todo tom_uam_r1-2-0_pr_alnm-phase-r\. Reason: no release step needed/);
    });

    test('RTW-3: members', async () => {
        const w = withRelease();
        await updateReleaseTodo(w.p, { release: REL, changes: [{ op: 'addPhaseTodo', releasePhase: 'phase4' }, { op: 'addPhaseTodo', releasePhase: 'phaseR' }] }, UAM);
        const ph4 = 'tom_uam_r1-2-0_p4_alnm-phase-4';
        const phR = 'tom_uam_r1-2-0_pr_alnm-phase-r';
        const add = await updateReleaseTodo(w.p, { release: REL, changes: [
            { op: 'addMember', phaseTodo: ph4, member: 'g1' },
            { op: 'addMember', phaseTodo: ph4, member: 'core/dep' },
            { op: 'addMember', phaseTodo: ph4, member: 'wv' },
            { op: 'addMember', phaseTodo: ph4, member: 'g2', phase: 1 },
            { op: 'addMember', phaseTodo: phR, member: 't1' },
        ] }, UAM);
        assert.ok(add.ok, JSON.stringify(add));
        assert.deepEqual([find(w, 'uam', ph4)!.comprised_of, find(w, 'uam', ph4)!.phases], [['g1', 'core/dep', 'wv', 'g2'], [['g1', 'core/dep', 'wv'], ['g2']]], 'an own group, a group of core, a partner member; a second phase');
        assert.equal((await updateReleaseTodo(w.p, { release: REL, changes: [{ op: 'reorder', phaseTodo: ph4, phase: 0, members: ['wv', 'g1', 'core/dep'] }] }, UAM)).ok, true);
        assert.deepEqual((find(w, 'uam', ph4)!.phases as string[][])[0], ['wv', 'g1', 'core/dep']);
        w.confirms.length = 0;
        const moved = await updateReleaseTodo(w.p, { release: REL, changes: [{ op: 'moveMember', member: 'g2', to: phR, phase: 0 }] }, UAM);
        assert.equal((moved as { confirmed?: boolean }).confirmed, true, 'g2 has started work: confirmed');
        assert.match(w.confirms[0], /move uam\/g2, which has started work/);
        assert.deepEqual([find(w, 'uam', ph4)!.phases, find(w, 'uam', phR)!.comprised_of], [[['wv', 'g1', 'core/dep']], ['t1', 'g2']]);
        const repeat = await updateReleaseTodo(w.p, { release: REL, changes: [{ op: 'repeatTodo', todo: 't1' }] }, UAM);
        assert.equal(repeat.ok, true);
        assert.equal(find(w, 'uam', 't1')!.status, 'not-started');
        const foreign = await updateReleaseTodo(w.p, { release: REL, changes: [{ op: 'repeatTodo', todo: 'core/c1' }] }, UAM) as { code: string; error: string };
        assert.equal(foreign.code, 'foreignGroup');
        assert.match(foreign.error, /quest core's: only that quest changes it\. Ask for the change through the release's PRM and the dependency update/);
        assert.equal((await updateReleaseTodo(w.p, { release: REL, changes: [{ op: 'removeMember', phaseTodo: phR, member: 't1' }] }, UAM)).ok, true);
        // A change that breaks the checks: g9 belongs to another release todo already.
        w.live.uam.push({ id: 'g9', status: 'group', comprised_of: ['a1'], resources: ['git://h/o/uam#lib/'] });
        w.live.core.push({ id: 'relx', status: 'group', group_kind: 'release', release: 'tom_x@1.0.0', product: 'tom_x', comprised_of: ['phx'] }, { id: 'phx', status: 'group', group_kind: 'release_phase', release_phase: 'p', comprised_of: ['uam/g9'] });
        const broken = await updateReleaseTodo(w.p, { release: REL, changes: [{ op: 'addMember', phaseTodo: phR, member: 'g9' }] }, UAM) as { code: string; findings: Array<{ code: string }> };
        assert.equal(broken.code, 'planRefused');
        assert.ok(broken.findings.some((f) => f.code === 'groupInTwoReleases'), 'g9 would be in two release todos: refused with the findings');
        assert.ok(!(find(w, 'uam', phR)!.comprised_of as string[]).includes('g9'), 'nothing written');
        const notes = String(find(w, 'uam', RID)!.notes).split('\n');
        assert.ok(notes.length >= 6 && notes.every((l) => l.startsWith('2026-12-14: ')), 'every change in the notes');
    });

    test('RTW-4: the rights per caller', async () => {
        const w = withRelease(true);
        const change = [{ op: 'addPhaseTodo' as const, releasePhase: 'phase4' }];
        const code = async (caller: WriterCaller): Promise<string> => ((await updateReleaseTodo(w.p, { release: REL, changes: change }, caller)) as { code?: string }).code ?? 'ok';
        assert.equal(await code({ quest: 'core' }), 'notOwner');
        assert.equal(await code({ quest: 'uam', run: 'default' }), 'releaseRunning', 'the process runs: not another lane');
        assert.equal(await code({ quest: 'uam' }), 'releaseRunning', 'nor outside the queue');
        assert.equal(await code({ quest: 'uam', run: 'rel-tom_uam-1_2_0' }), 'ok', 'the release\'s lane');
        assert.equal(((await updateReleaseTodo(w.p, { release: REL, changes: [{ op: 'addPhaseTodo', releasePhase: 'phaseR' }] }, { quest: 'uam', byUser: true })) as { ok: boolean }).ok, true, 'the user\'s action (the editor)');
        assert.match(String(find(w, 'uam', RID)!.notes), /\(run rel-tom_uam-1_2_0\)[\s\S]*\(your action\)/);
    });

    test('RTW-5: the state', async () => {
        const w = withRelease();
        await updateReleaseTodo(w.p, { release: REL, changes: [{ op: 'addPhaseTodo', releasePhase: 'phase4' }] }, UAM);
        const ph4 = 'tom_uam_r1-2-0_p4_alnm-phase-4';
        await updateReleaseTodo(w.p, { release: REL, changes: [{ op: 'addMember', phaseTodo: ph4, member: 'g1' }, { op: 'addMember', phaseTodo: ph4, member: 'core/dep' }] }, UAM);
        const state = getReleaseState(w.p, { release: REL }) as { ok: true; releaseTodo: { phaseTodos: Array<{ id: string; members: Array<{ ref: string; state: string }> }>; process?: { process: string } } };
        assert.equal(state.ok, true);
        assert.deepEqual(state.releaseTodo.phaseTodos[0].members.map((m) => [m.ref, m.state]), [['uam/g1', 'waiting'], ['core/dep', 'waiting']]);
        assert.equal(state.releaseTodo.process?.process, 'tom_specs');
        const core = getReleaseState(w.p, { release: REL, quest: 'core' }) as typeof state;
        assert.deepEqual(core.releaseTodo.phaseTodos[0].members.map((m) => m.ref), ['core/dep']);
        const counts = getReleaseState(w.p, { release: REL, detail: false }) as unknown as { releaseTodo: { phaseTodos: Array<{ members: unknown[]; memberCounts: Record<string, number> }> } };
        assert.deepEqual([counts.releaseTodo.phaseTodos[0].members, counts.releaseTodo.phaseTodos[0].memberCounts], [[], { waiting: 2 }]);
        find(w, 'uam', 'g1')!.updated = '2026-12-14';
        assert.equal((getReleaseState(w.p, { release: REL, since: '2026-12-14' }) as { releaseTodo: { nothingNew: boolean } }).releaseTodo.nothingNew, false);
        assert.equal((getReleaseState(w.p, { release: REL, since: '2026-12-15' }) as { releaseTodo: { nothingNew: boolean } }).releaseTodo.nothingNew, true);
        assert.equal((getReleaseState(w.p, { release: 'tom_x@1.0.0' }) as { code: string }).code, 'noReleaseTodo');
    });

    test('RTW-6: the tools', async () => {
        const w = world();
        const created = JSON.parse(await withTiming('tomAi_createReleaseTodo:typical', () => createReleaseTodoImpl(w.p, { release: REL, title: 'Release' }, UAM)));
        assert.equal(created.ok, true);
        const updated = JSON.parse(await withTiming('tomAi_updateReleaseTodo:typical', () => updateReleaseTodoImpl(w.p, { release: REL, changes: [{ op: 'addPhaseTodo', releasePhase: 'p1' }] }, UAM)));
        assert.equal(updated.ok, true, 'no process yet: any phase name');
        assert.equal(JSON.parse(await updateReleaseTodoImpl(w.p, { release: REL }, UAM)).code, 'noChanges');
        const state = JSON.parse(await withTiming('tomAi_getReleaseState:typical', () => getReleaseStateImpl(w.p, { release: REL })));
        assert.equal(state.ok, true);
    });

    test('RTW-7: the release view\'s part of the state (10_rcy12)', async () => {
        const w = withRelease();
        const model = {
            ref: REL, product: 'tom_uam', quest: 'uam', version: '1.2.0', status: 'inWork', prmStatus: 'inWork', light: 'needsYou', reasons: ['gate 3 waits'],
            atRisk: false, atRiskReasons: [], marks: [], phaseTodos: [], results: [{ check: 'dep-check', file: '/r', at: '2026-12-15T09:00:00Z', result: {} }],
            prm: { release: { kind: 'minor', line: '1.x', base: '1.1.0' }, changeItems: [{ id: 'CHI-ITEM-1' }], providers: [], dependencyChanges: [{ id: 'DEP-1' }], syncPoints: [], takenIn: [], owedReplays: [], replays: [], deliveryRecord: {}, defects: [] },
        } as unknown as ReleaseModel;
        const view = (ref: string): ReleaseModel | undefined => (ref === REL ? model : ref === 'tom_uam@1.3.0' ? { ...model, ref } : undefined);
        const full = JSON.parse(await getReleaseStateImpl(w.p, { release: REL, detail: 'full' }, view));
        assert.equal(full.ok, true);
        assert.ok(full.releaseTodo, 'the release todo\'s part');
        assert.deepEqual([full.release.light, full.release.prm.release.kind], ['needsYou', 'minor'], 'the whole model');
        const summary = JSON.parse(await getReleaseStateImpl(w.p, { release: REL, detail: 'summary' }, view));
        assert.deepEqual(summary.release.counts, { changeItems: 1, dependencyChanges: 1, syncPoints: 0, owedReplays: 0, defects: 0 });
        assert.deepEqual([summary.release.kind, summary.release.prm, summary.release.results], ['minor', undefined, [{ check: 'dep-check', at: '2026-12-15T09:00:00Z' }]]);
        assert.ok(summary.releaseTodo.phaseTodos.every((p: { members: unknown[] }) => p.members.length === 0), 'summary: member counts');
        const noTodo = JSON.parse(await getReleaseStateImpl(w.p, { release: 'tom_uam@1.3.0' }, view));
        assert.deepEqual([noTodo.ok, noTodo.releaseTodo, noTodo.release.ref], [true, null, 'tom_uam@1.3.0'], 'no release todo yet: the view\'s part alone');
        assert.equal(JSON.parse(await getReleaseStateImpl(w.p, { release: 'tom_x@1.0.0' }, view)).code, 'noReleaseTodo');
        const later = JSON.parse(await getReleaseStateImpl(w.p, { release: REL, since: '2099-01-01' }, view));
        assert.equal(later.releaseTodo.nothingNew, true, '`since` still answers nothingNew');
    });

    test('RTW-8: the ids by TD-106', async () => {
        // The tom_specs process's phases (its definition): phase3, phase4, phase5 and phase6 have a second part.
        const TOM_SPECS = ['phase0', 'phase1', 'phase2', 'phase3', 'phase3-2', 'phase4', 'phase4-2', 'phase5', 'phase5-2', 'phase6', 'phase6-2', 'phase7', 'phase8', 'phases', 'phasee', 'phasee-off', 'phaser', 'phasee-2'];
        assert.deepEqual(['phase3', 'phase3-2', 'phase4', 'phase7', 'phase8', 'phaser', 'phasee', 'phasee-off', 'phase0'].map((p) => releasePhaseNumber(p, TOM_SPECS)),
            ['3-1', '3-2', '4-1', '7', '8', 'r', 'e-1', 'e-off', '0']);
        assert.equal(releasePhaseNumber('phase3'), '3', 'no process known: no part');
        assert.equal(idDescription('Phase 3.1 — Detailed Specifications of Tom UAM 1.0.0', '1.0.0', 'x'), 'detailed-specifications');
        assert.equal(idDescription('Phase 3.1 of tom_uam@1.0.0', '1.0.0', 'x'), 'phase-3-1');
        assert.equal(idDescription('Tom UAM 1.0.0 (initial)', '1.0.0', 'x'), 'tom-uam-initial');
        assert.equal(idDescription('1.0.0', '1.0.0', 'phase 7'), 'phase-7', 'nothing left: the fallback');
        assert.equal(releasePhaseTodoId('tom_uam', '1.0.0', 'phase3', TOM_SPECS, 'alßp', 'Phase 3.1 — Detailed Specifications of Tom UAM 1.0.0'), 'tom_uam_r1-0-0_p3-1_alßp-detailed-specifications');
        assert.equal(releasePhaseTodoId('tom_uam', '1.0.0', 'phase3-2', TOM_SPECS, 'alßp', 'Phase 3.2 — Earlier Results Brought Level of Tom UAM 1.0.0'), 'tom_uam_r1-0-0_p3-2_alßp-earlier-results-brought-level');
        assert.equal(releasePhaseTodoId('tom_uam', '1.0.0', 'phase7', TOM_SPECS, 'alßp', 'Phase 7 — Application Candidate of Tom UAM 1.0.0'), 'tom_uam_r1-0-0_p7_alßp-application-candidate');
        assert.equal(defaultPhaseTodoTitle('tom_uam@1.0.0', 'phase4', TOM_SPECS), 'Phase 4.1 of tom_uam@1.0.0');
        assert.equal(releaseTodoId('tom_uam', '1.0.0', 'alßp', 'Tom UAM 1.0.0 (initial)'), 'tom_uam_r1-0-0_alßp-tom-uam-initial');
        // Through tomAi_updateReleaseTodo, with the process's phases: the ids and the titles.
        const w = withRelease();
        (w.p.lookup as { processPhases: (p: string) => string[] | undefined }).processPhases = (p) => (p === 'tom_specs' ? TOM_SPECS : undefined);
        const r = await updateReleaseTodo(w.p, { release: REL, changes: [
            { op: 'addPhaseTodo', releasePhase: 'phase3', title: 'Phase 3.1 — Detailed Specifications of Tom UAM 1.2.0' },
            { op: 'addPhaseTodo', releasePhase: 'phase3-2' },
            { op: 'addPhaseTodo', releasePhase: 'phase7' },
        ] }, UAM);
        assert.ok(r.ok, JSON.stringify(r));
        const ids = ['tom_uam_r1-2-0_p3-1_alnm-detailed-specifications', 'tom_uam_r1-2-0_p3-2_alnm-phase-3-2', 'tom_uam_r1-2-0_p7_alnm-phase-7'];
        assert.deepEqual(find(w, 'uam', RID)!.comprised_of, ids);
        assert.deepEqual(ids.map((id) => find(w, 'uam', id)!.title), ['Phase 3.1 — Detailed Specifications of Tom UAM 1.2.0', 'Phase 3.2 of tom_uam@1.2.0', 'Phase 7 of tom_uam@1.2.0']);
        // Every id fits the todo schema's id pattern.
        const pattern = /^(?:[a-z][a-z0-9_äñößü-]*|[0-9][a-z0-9_äñößü-]*[a-zäñößü][a-z0-9_äñößü-]*)$/;
        for (const id of [...ids, RID]) { assert.match(id, pattern, id); }
    });
});
