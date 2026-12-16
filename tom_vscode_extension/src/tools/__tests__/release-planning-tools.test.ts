/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The release planning tools (release_cycles 08a_rcy2; services/releasePlanning.ts, tools/release-planning-tools.ts)
 * over the candidates write path's memory world, a stubbed `:spec-change-set` (a memory PRM per release) and stubbed
 * asks.
 *
 *   RPT-1 tomAi_proposeChangeItem: an own todo, a request across two quests, a request as text with its body; the
 *         refusals; the ask outside the planning steps (declined: nothing written), none in a planning step and none
 *         for a call refused anyway
 *   RPT-2 tomAi_decideCandidate: an agent accepts (the tracking flow follows), an agent's refusal is `userOnly`, the
 *         recommendation, your refusal with its reason; `notProposed`, `notACandidate`, `missingReason`
 *   RPT-3 tomAi_planReleaseCandidates: per kind and category, blocked naming what blocks it, not accepted, in another
 *         release, the items flagged for confirmation
 *   RPT-4 a release in work: your take (PRM item taken, change_item, moved), an agent's proposal and your confirmation
 *         (the ask stubbed), remove, drop and move round trips with the PRM and the todo level after each, a stage
 *         group taken as its features; refusals all or nothing; a failing PRM write restores the todo side
 *   RPT-5 a planned release: your take moves the todo, an agent's add records `proposedFor`, confirm, and
 *         materialiseChangeSet
 *   RPT-6 a product without a specification: counted change items, the kind from the change-set group
 *   RPT-7 the tools' answers and timings
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { createPlannedRelease, ensureStageGroup, addOwnTodo, addRequestPointer, candidatesFileName } from '../../services/releaseCandidates';
import {
    RELEASE_CATEGORY_TABLE, materialiseChangeSet, planChangeSet, planningRelease, type ChangeSetOp, type ChangeSetRun, type PlanningCaller, type PlanningPorts,
    type PrmItem,
} from '../../services/releasePlanning';
import {
    decideCandidateImpl, planChangeSetImpl, planReleaseCandidatesImpl, proposeChangeItemImpl, RELEASE_PLANNING_TOOLS_LIST, type PlanningToolDeps,
} from '../release-planning-tools';
import { DW, candidatesFile, flowOf, todoOf, world, type World } from '../../services/__tests__/_candidatesWorld';
import { withTiming } from './_timing.js';

interface Prm { kind: string; status: string; line?: string; items: PrmItem[]; revision: number }

interface Planning {
    w: World;
    prms: Map<string, Prm>;
    spec: Set<string>;
    calls: Array<{ release: string; ops: ChangeSetOp[]; dryRun: boolean }>;
    asked: string[];
    confirmIds?: string[];
    failWrite?: boolean;
    ports: PlanningPorts;
}

const CODES: Record<string, string> = { A: 'aRequest', B: 'bInternal', C: 'cFeature', D: 'dFix', E: 'eCoreIdea', F: 'fDefect' };

/** A memory `:spec-change-set`: the runtime's rules that matter here. */
function applyOps(prm: Prm, ops: ChangeSetOp[]): ChangeSetRun {
    const items = prm.items.map((i) => ({ ...i }));
    const results: Extract<ChangeSetRun, { ok: true }>['ops'] = [];
    for (const [index, op] of ops.entries()) {
        const r = (code: string, message: string): void => { results.push({ index, op: op.op, item: op.item ?? null, status: null, confirm: [], refused: { code, message } }); };
        if (op.op === 'add') {
            const condition = RELEASE_CATEGORY_TABLE[prm.kind]?.[op.category!];
            if (!condition) { r('kindRefusesCategory', `a ${prm.kind} release takes no ${CODES[op.category!]} item`); continue; }
            if (items.some((i) => i.todo === op.todo)) { r('todoInSet', `${op.todo} is in the set`); continue; }
            const id = `CHI-ITEM-${Math.max(0, ...items.map((i) => Number(i.id.split('-').pop()))) + 1}`;
            items.push({ id, todo: op.todo, status: op.status ?? 'proposed', category: CODES[op.category!] });
            results.push({ index, op: 'add', item: id, status: op.status ?? 'proposed', confirm: condition === 'fixSized' ? ['fixSized'] : condition === 'urgent' ? ['urgent'] : [], refused: null });
            continue;
        }
        const item = items.find((i) => i.id === op.item);
        if (!item) { r('unknownItem', `no ${op.item}`); continue; }
        if (op.op === 'take') {
            if (item.status !== 'proposed') { r('wrongStatus', `${item.id} is ${item.status}`); continue; }
            item.status = 'taken';
        } else if (op.op === 'remove') {
            if (!['proposed', 'taken'].includes(item.status!)) { r('wrongStatus', `${item.id} is ${item.status}`); continue; }
            items.splice(items.indexOf(item), 1);
            results.push({ index, op: op.op, item: item.id, status: 'removed', confirm: [], refused: null });
            continue;
        } else {
            if (!['specified', 'realized', 'delivered'].includes(item.status!)) { r('wrongStatus', `${item.id} is ${item.status}`); continue; }
            item.status = op.op === 'drop' ? 'dropped' : 'moved';
        }
        results.push({ index, op: op.op, item: item.id, status: item.status!, confirm: [], refused: null });
    }
    const ok = !results.some((x) => x.refused);
    return { ok: true, applied: ok, revision: `rev${prm.revision}`, ops: results, ...({ items } as object) } as ChangeSetRun & { items?: PrmItem[] };
}

function planning(w: World = world()): Planning {
    const p = { w, prms: new Map<string, Prm>(), spec: new Set(['tom_uam', 'tom_core']), calls: [], asked: [] } as unknown as Planning;
    p.ports = {
        candidates: w.ports,
        hasSpecification: (_q, product) => p.spec.has(product),
        readPrm: (_q, product, version) => {
            const prm = p.prms.get(`${product}@${version}`);
            return prm ? { kind: prm.kind, status: prm.status, ...(prm.line ? { line: prm.line } : {}), items: prm.items.map((i) => ({ ...i })) } : undefined;
        },
        changeSet: async (_q, product, version, ops, opts) => {
            const release = `${product}@${version}`;
            p.calls.push({ release, ops, dryRun: opts.dryRun });
            const prm = p.prms.get(release);
            if (!prm) { return { ok: false, code: 'prmMissing', error: 'no PRM' }; }
            if (opts.expectedRevision && opts.expectedRevision !== `rev${prm.revision}`) { return { ok: false, code: 'revisionConflict', error: 'moved' }; }
            if (!opts.dryRun && p.failWrite) { return { ok: false, code: 'failed', error: 'disk full' }; }
            const run = applyOps(prm, ops) as ChangeSetRun & { items?: PrmItem[] };
            if (!opts.dryRun && run.ok && run.applied) { prm.items = run.items!; prm.revision++; }
            return run;
        },
        askConfirm: async (question, items) => { p.asked.push(question); return p.confirmIds ?? items.map((i) => i.id); },
    };
    return p;
}

const AGENT: PlanningCaller = { actor: 'agent', quest: 'uam', planningStep: true };
const USER: PlanningCaller = { actor: 'user', quest: 'uam' };
const inWork = (p: Planning, version = '1.2.0', kind = 'minor'): void => { p.prms.set(`tom_uam@${version}`, { kind, status: 'inWork', line: '1.x', items: [], revision: 1 }); };
const item = (p: Planning, release: string, todo: string): PrmItem | undefined => p.prms.get(release)!.items.find((i) => i.todo === todo);
const memberOfChangeSet = (w: World, release: string): string[] => ((candidatesFile(w, 'uam').find((t) => t.group_kind === 'change_set' && t.release === release)?.comprised_of ?? []) as string[]);

function toolDeps(p: Planning, caller: PlanningCaller, confirmWrite = true): PlanningToolDeps & { asks: string[] } {
    const asks: string[] = [];
    return { ports: p.ports, caller: () => caller, confirmWrite: async (s) => { asks.push(s); return confirmWrite; }, asks };
}

/** A world with an own accepted candidate (own1), a proposed request (core/k1) and an accepted C feature in a stage group. */
function seeded(): Planning {
    const p = planning();
    const w = p.w;
    addOwnTodo(w.ports, { product: 'tom_uam', todo: 'own1' });
    addRequestPointer(w.ports, { product: 'tom_uam', todo: 'core/k1', requester: { quest: 'core' } });
    const stage = ensureStageGroup(w.ports, { product: 'tom_uam', blueprint: 'sbp.tomspecs.yaml', stage: 'STAGE-2' }) as { id: string };
    w.files.uam[candidatesFileName('uam')].push(
        { id: 'feat1', title: 'Feature one', status: 'not-started', description: DW, source: 'tomspecs:sbp.tomspecs.yaml#FPE-ONE' },
        { id: 'feat2', title: 'Feature two', status: 'not-started', description: DW, blocked_by: ['core/k2'] },
    );
    w.ports.update('uam', stage.id, { comprised_of: ['feat1', 'feat2'] });
    for (const f of ['feat1', 'feat2']) { w.ports.update('uam', f, { processes: [{ process: 'candidate', owner: 'tom_uam', status: 'accepted', variables: { category: 'C' } }] }); }
    return p;
}

describe('RPT-1 tomAi_proposeChangeItem', () => {
    test('an own todo, a request across two quests, a request as text', async () => {
        const p = planning();
        const own = JSON.parse(await proposeChangeItemImpl(toolDeps(p, AGENT), { product: 'tom_uam', todo: 'own1' }));
        assert.equal(own.ok, true);
        assert.equal(own.flow, 'accepted');
        const fromCore = JSON.parse(await proposeChangeItemImpl(toolDeps(p, { actor: 'agent', quest: 'core', planningStep: true }), { product: 'tom_uam@uam', todo: 'k1', reason: 'export', neededBy: { release: 'tom_core@2.0.0', byContract: 'phase4' } }));
        assert.deepEqual([fromCore.ok, fromCore.flow, fromCore.record], [true, 'proposed', 'core/k1']);
        assert.equal(flowOf(todoOf(p.w, 'core', 'k1'), 'candidate', 'tom_uam')!.variables!.requesterRelease, 'tom_core@2.0.0');
        const text = JSON.parse(await proposeChangeItemImpl(toolDeps(p, { actor: 'agent', quest: 'core', planningStep: true }), {
            product: 'tom_uam', title: 'Tenant export', text: 'Needed.', body: { s: 1 }, body_type: 'application/vnd.tom.tomspecs.fragment+yaml',
        }));
        assert.equal(text.flow, 'proposed');
        assert.ok(p.w.files.core['todos.core.todo.yaml'].some((t) => t.ref === `uam/${text.candidate}`), 'the requester holds a pointer');
    });

    test('refusals', async () => {
        const p = planning();
        const d = toolDeps(p, AGENT);
        await proposeChangeItemImpl(d, { product: 'tom_uam', todo: 'own1' });
        const code = async (x: Parameters<typeof proposeChangeItemImpl>[1]): Promise<string> => JSON.parse(await proposeChangeItemImpl(d, x)).code;
        assert.equal(await code({ product: 'nothing', todo: 'own1' }), 'unknownProduct');
        assert.equal(await code({ product: 'tom_uam', todo: 'own1' }), 'alreadyCandidate');
        assert.equal(await code({ product: 'tom_uam', todo: 'ci1' }), 'changeItem');
        assert.equal(await code({ product: 'tom_uam', todo: 'core/own2' }), 'pointerToPointer');
        assert.equal(await code({ product: 'tom_uam', todo: 'own2', category: 'B', rootCause: 'x' }), 'rootCauseWithoutF');
        assert.equal(await code({ product: 'tom_uam' }), 'missingTodo');
    });

    test('an ask outside the planning steps; declined writes nothing', async () => {
        const p = planning();
        const outside = toolDeps(p, { actor: 'agent', quest: 'uam' }, false);
        const before = JSON.stringify(p.w.files);
        assert.equal(JSON.parse(await proposeChangeItemImpl(outside, { product: 'tom_uam', todo: 'own1' })).code, 'declined');
        assert.equal(outside.asks.length, 1);
        assert.equal(JSON.stringify(p.w.files), before);
        // A call refused anyway is not asked about.
        assert.equal(JSON.parse(await proposeChangeItemImpl(outside, { product: 'nothing', todo: 'own1' })).code, 'unknownProduct');
        assert.equal(JSON.parse(await decideCandidateImpl(outside, { product: 'nothing', candidate: 'x', decision: 'accept' })).code, 'unknownProduct');
        assert.equal(JSON.parse(await planChangeSetImpl(outside, { release: 'x' })).code, 'invalidRelease');
        assert.equal(outside.asks.length, 1);
        const inStep = toolDeps(p, AGENT, false);
        assert.equal(JSON.parse(await proposeChangeItemImpl(inStep, { product: 'tom_uam', todo: 'own1' })).ok, true);
        assert.equal(inStep.asks.length, 0, 'no ask in a planning step');
    });
});

describe('RPT-2 tomAi_decideCandidate', () => {
    test('accept, the agent\'s refusal, the recommendation, your refusal', async () => {
        const p = seeded();
        const d = toolDeps(p, AGENT);
        const refused = JSON.parse(await decideCandidateImpl(toolDeps(p, { actor: 'agent', quest: 'uam' }, true), { product: 'tom_uam', candidate: 'k1', decision: 'refuse', reason: 'no' }));
        assert.equal(refused.code, 'userOnly');
        const rec = JSON.parse(await decideCandidateImpl(d, { product: 'tom_uam', candidate: 'k1', decision: 'recommendRefuse', reason: 'out of scope' }));
        assert.deepEqual([rec.ok, rec.flow], [true, 'proposed']);
        const k1 = todoOf(p.w, 'core', 'k1')!;
        assert.equal(flowOf(k1, 'candidate', 'tom_uam')!.variables!.recommendation, 'refuse');
        assert.match(String(k1.notes), /an agent recommends refusing it: out of scope/);
        assert.equal(JSON.parse(await decideCandidateImpl(d, { product: 'tom_uam', candidate: 'k1', decision: 'recommendRefuse' })).code, 'missingReason');
        const user = toolDeps(p, USER);
        assert.equal(JSON.parse(await decideCandidateImpl(user, { product: 'tom_uam', candidate: 'k1', decision: 'refuse' })).code, 'missingReason');
        const yes = JSON.parse(await decideCandidateImpl(user, { product: 'tom_uam', candidate: 'k1', decision: 'refuse', reason: 'not ours' }));
        assert.deepEqual([yes.ok, yes.flow, yes.coreStatus], [true, 'refused', 'cancelled']);
        assert.equal(flowOf(todoOf(p.w, 'core', 'k1'), 'tracking', 'core')!.status, 'refused');
        assert.equal(JSON.parse(await decideCandidateImpl(d, { product: 'tom_uam', candidate: 'k1', decision: 'accept' })).code, 'notProposed');
        assert.equal(JSON.parse(await decideCandidateImpl(d, { product: 'tom_uam', candidate: 'own2', decision: 'accept' })).code, 'notACandidate');
        assert.equal(JSON.parse(await decideCandidateImpl(d, { product: 'tom_uam', candidate: 'own1', decision: 'accept' })).code, 'notProposed');
    });

    test('an agent accepts a request for consideration', async () => {
        const p = seeded();
        const r = JSON.parse(await decideCandidateImpl(toolDeps(p, AGENT), { product: 'tom_uam', candidate: 'core/k1', decision: 'accept', reason: 'fits' }));
        assert.deepEqual([r.ok, r.flow], [true, 'accepted']);
        assert.equal(flowOf(todoOf(p.w, 'core', 'k1'), 'tracking', 'core')!.status, 'accepted');
    });
});

describe('RPT-3 tomAi_planReleaseCandidates', () => {
    test('per kind and category; blocked, not accepted, flagged', async () => {
        const p = seeded();
        inWork(p, '1.2.0', 'minor');
        const minor = JSON.parse(await planReleaseCandidatesImpl(toolDeps(p, AGENT), { product: 'tom_uam', release: 'tom_uam@1.2.0' }));
        const row = (rows: Array<Record<string, unknown>>, m: string): Record<string, unknown> => rows.find((x) => x.member === m)!;
        assert.equal(row(minor.candidates, 'uam/own1').canTake, true);
        assert.equal(row(minor.candidates, 'uam/k1').canTake, false);
        assert.match(String(row(minor.candidates, 'uam/k1').why), /not accepted/);
        assert.equal(row(minor.candidates, 'uam/feat1').canTake, true);
        assert.equal(row(minor.candidates, 'uam/feat2').canTake, false);
        assert.match(String(row(minor.candidates, 'uam/feat2').why), /blocked by core\/k2/);
        assert.deepEqual(row(minor.candidates, 'uam/feat2').blockedBy, ['core/k2']);
        // A patch takes no B and no C; an A item is flagged fixSized.
        inWork(p, '1.1.1', 'patch');
        decideAccept(p);
        const patch = JSON.parse(await planReleaseCandidatesImpl(toolDeps(p, AGENT), { product: 'tom_uam', release: 'tom_uam@1.1.1' }));
        assert.match(String(row(patch.candidates, 'uam/own1').why), /patch release takes no category B/);
        assert.match(String(row(patch.candidates, 'uam/feat1').why), /no category C/);
        assert.deepEqual(row(patch.candidates, 'uam/k1').confirm, ['fixSized']);
        assert.deepEqual(patch.flagged, ['uam/k1']);
        // Without a release: the rows alone; an unknown or closed release refused.
        const plain = JSON.parse(await planReleaseCandidatesImpl(toolDeps(p, AGENT), { product: 'tom_uam' }));
        assert.equal(row(plain.candidates, 'uam/own1').canTake, undefined);
        assert.equal(JSON.parse(await planReleaseCandidatesImpl(toolDeps(p, AGENT), { product: 'tom_uam', release: 'tom_uam@9.0.0' })).code, 'unknownRelease');
        p.prms.get('tom_uam@1.2.0')!.status = 'released';
        assert.equal(JSON.parse(await planReleaseCandidatesImpl(toolDeps(p, AGENT), { product: 'tom_uam', release: 'tom_uam@1.2.0' })).code, 'releaseClosed');
        p.prms.set('tom_uam@1.0.0', { kind: 'initial', status: 'inWork', items: [], revision: 1 });
        assert.equal(JSON.parse(await planReleaseCandidatesImpl(toolDeps(p, AGENT), { product: 'tom_uam', release: 'tom_uam@1.0.0' })).code, 'initialDevelopment');
    });

    test('in another release', async () => {
        const p = seeded();
        inWork(p, '1.2.0');
        await planChangeSet(p.ports, { release: 'tom_uam@1.2.0', add: [{ todo: 'own1' }] }, USER);
        inWork(p, '1.3.0');
        const r = JSON.parse(await planReleaseCandidatesImpl(toolDeps(p, AGENT), { product: 'tom_uam', release: 'tom_uam@1.3.0' }));
        const own = r.candidates.find((x: Record<string, unknown>) => x.member === 'uam/own1');
        assert.equal(own.canTake, false);
        assert.match(String(own.why), /change set of tom_uam@1\.2\.0/);
    });
});

function decideAccept(p: Planning): void {
    const r = p.w.ports.resolver().find('core', 'k1')!;
    const entries = (r.entry.processes as Array<Record<string, unknown>>).map((e) => (e.process === 'candidate' ? { ...e, status: 'accepted' } : e));
    p.w.ports.update('core', 'k1', { processes: entries });
}

describe('RPT-4 a release in work', () => {
    test('your take: the PRM item taken, change_item, the todo moved', async () => {
        const p = seeded();
        inWork(p);
        const r = await planChangeSet(p.ports, { release: 'tom_uam@1.2.0', add: [{ todo: 'own1' }] }, USER);
        assert.deepEqual(r, { ok: true, release: 'tom_uam@1.2.0', mode: 'inWork', items: [{ todo: 'uam/own1', action: 'add', status: 'taken', item: 'CHI-ITEM-1', changeItem: 'tom_uam@1.2.0#CHI-ITEM-1' }] });
        assert.deepEqual(item(p, 'tom_uam@1.2.0', 'uam/own1'), { id: 'CHI-ITEM-1', todo: 'uam/own1', status: 'taken', category: 'bInternal' });
        assert.equal(todoOf(p.w, 'uam', 'own1')!.change_item, 'tom_uam@1.2.0#CHI-ITEM-1');
        assert.deepEqual(memberOfChangeSet(p.w, 'tom_uam@1.2.0'), ['own1'], 'a change-set group made for the release in work');
        assert.deepEqual(p.calls.map((c) => c.dryRun), [true, false], 'the dry run first, then the write');
        assert.deepEqual(p.calls[0].ops, [{ op: 'add', todo: 'uam/own1', category: 'B', title: 'Own one', source: 'team', links: [], status: 'taken' }]);
    });

    test('an agent\'s add is proposed; your confirmation takes it', async () => {
        const p = seeded();
        inWork(p);
        const r = await planChangeSet(p.ports, { release: 'tom_uam@1.2.0', add: [{ todo: 'feat1' }] }, AGENT);
        assert.equal(r.ok && r.items[0].status, 'proposed');
        assert.equal(item(p, 'tom_uam@1.2.0', 'uam/feat1')!.status, 'proposed');
        assert.deepEqual(p.calls[0].ops[0], { op: 'add', todo: 'uam/feat1', category: 'C', title: 'Feature one', source: 'feature', links: ['FPE-ONE', 'STAGE-2'], status: 'proposed' });
        p.confirmIds = [];
        const declined = await planChangeSet(p.ports, { release: 'tom_uam@1.2.0', confirm: ['feat1'] }, AGENT);
        assert.equal(declined.ok && declined.items[0].status, 'declined');
        assert.equal(item(p, 'tom_uam@1.2.0', 'uam/feat1')!.status, 'proposed');
        p.confirmIds = undefined;
        const taken = await planChangeSet(p.ports, { release: 'tom_uam@1.2.0', confirm: ['feat1'] }, AGENT);
        assert.equal(taken.ok && taken.items[0].status, 'taken');
        assert.equal(item(p, 'tom_uam@1.2.0', 'uam/feat1')!.status, 'taken');
        assert.equal(p.asked.length, 2);
        assert.equal(JSON.stringify((await planChangeSet(p.ports, { release: 'tom_uam@1.2.0', confirm: ['feat1'] }, USER) as { items: unknown[] }).items), JSON.stringify([{ todo: 'uam/feat1', action: 'confirm', refused: 'notProposed', error: 'uam/feat1 is no proposal for tom_uam@1.2.0.' }]));
    });

    test('remove, drop and move round trips', async () => {
        const p = seeded();
        inWork(p);
        p.prms.set('tom_uam@1.3.0', { kind: 'minor', status: 'planned', items: [], revision: 1 });
        await createPlannedRelease(p.w.ports, { product: 'tom_uam', version: '1.3.0', kind: 'minor' });
        await planChangeSet(p.ports, { release: 'tom_uam@1.2.0', add: [{ todo: 'own1' }, { todo: 'feat1' }] }, USER);
        // Remove while taken: both sides reversed, back to its stage group.
        const removed = await planChangeSet(p.ports, { release: 'tom_uam@1.2.0', remove: [{ todo: 'feat1' }] }, USER);
        assert.equal(removed.ok && removed.items[0].status, 'removed');
        assert.equal(item(p, 'tom_uam@1.2.0', 'uam/feat1'), undefined);
        assert.equal(todoOf(p.w, 'uam', 'feat1')!.change_item, undefined);
        assert.deepEqual(todoOf(p.w, 'uam', 'candstg_alon-stage-2')!.comprised_of, ['feat2', 'feat1']);
        // From specified on: a drop the agent's call asks you; declined, it is needsUser and nothing changes.
        p.prms.get('tom_uam@1.2.0')!.items.find((i) => i.todo === 'uam/own1')!.status = 'specified';
        p.confirmIds = [];
        const undecided = await planChangeSet(p.ports, { release: 'tom_uam@1.2.0', remove: [{ todo: 'own1', reason: 'not needed' }] }, AGENT);
        assert.equal(undecided.ok && undecided.items[0].status, 'needsUser');
        assert.equal(todoOf(p.w, 'uam', 'own1')!.change_item, 'tom_uam@1.2.0#CHI-ITEM-1');
        assert.equal(codeOf(await planChangeSet(p.ports, { release: 'tom_uam@1.2.0', remove: [{ todo: 'own1' }] }, USER)), 'refused', 'a drop needs its reason');
        p.confirmIds = undefined;
        const dropped = await planChangeSet(p.ports, { release: 'tom_uam@1.2.0', remove: [{ todo: 'own1', reason: 'not needed' }] }, AGENT);
        assert.equal(dropped.ok && dropped.items[0].status, 'dropped');
        assert.equal(item(p, 'tom_uam@1.2.0', 'uam/own1')!.status, 'dropped');
        assert.equal(todoOf(p.w, 'uam', 'own1')!.change_item, undefined);
        assert.ok((candidatesFile(p.w, 'uam').find((t) => t.group_kind === 'candidates')!.comprised_of as string[]).includes('own1'), 'back in the candidates group');
        assert.match(String(todoOf(p.w, 'uam', 'own1')!.notes), /dropped from tom_uam@1\.2\.0: not needed/);
        // A move of a specified item to a planned release: the PRM's move, the todo in the later change set.
        await planChangeSet(p.ports, { release: 'tom_uam@1.2.0', add: [{ todo: 'feat1' }] }, USER);
        p.prms.get('tom_uam@1.2.0')!.items.find((i) => i.todo === 'uam/feat1')!.status = 'specified';
        const moved = await planChangeSet(p.ports, { release: 'tom_uam@1.2.0', move: [{ todo: 'feat1', to: 'tom_uam@1.3.0', reason: 'later' }] }, USER);
        assert.equal(moved.ok && moved.items[0].status, 'moved');
        assert.equal(item(p, 'tom_uam@1.2.0', 'uam/feat1')!.status, 'moved');
        assert.deepEqual(memberOfChangeSet(p.w, 'tom_uam@1.3.0'), ['feat1']);
        assert.equal(todoOf(p.w, 'uam', 'feat1')!.change_item, undefined);
        assert.equal(codeOf(await planChangeSet(p.ports, { release: 'tom_uam@1.3.0', move: [{ todo: 'feat1', to: 'tom_uam@1.2.0' }] }, USER)), 'refused');
    });

    test('a stage group taken as its open features', async () => {
        const p = seeded();
        p.w.ports.update('core', 'k2', { status: 'completed' });
        p.w.ports.update('uam', 'feat2', { blocked_by: null });
        p.prms.set('tom_uam@2.0.0', { kind: 'major', status: 'inWork', items: [], revision: 1 });
        const r = await planChangeSet(p.ports, { release: 'tom_uam@2.0.0', add: [{ todo: 'candstg_alon-stage-2' }] }, USER);
        assert.equal(r.ok, true);
        assert.deepEqual(p.prms.get('tom_uam@2.0.0')!.items.map((i) => [i.todo, i.category]), [['uam/feat1', 'cFeature'], ['uam/feat2', 'cFeature']]);
    });

    test('refusals are all or nothing; a failing PRM write restores the todo side', async () => {
        const p = seeded();
        inWork(p, '1.1.1', 'patch');
        const before = JSON.stringify(p.w.files);
        const r = await planChangeSet(p.ports, { release: 'tom_uam@1.1.1', add: [{ todo: 'own1', category: 'D' }, { todo: 'feat1' }, { todo: 'k1' }, { todo: 'own2' }] }, USER);
        assert.equal(codeOf(r), 'refused');
        const items = (r as { items: Array<{ todo: string; refused?: string }> }).items;
        assert.deepEqual(items.map((i) => [i.todo, i.refused]), [['uam/feat1', 'kindRefusesCategory'], ['uam/k1', 'notAccepted'], ['own2', 'notACandidate']]);
        assert.equal(JSON.stringify(p.w.files), before, 'nothing written');
        assert.equal(p.calls.length, 0, 'the PRM never asked');
        // C blocked in a minor; an unknown and a closed release.
        inWork(p, '1.2.0', 'minor');
        const blocked = await planChangeSet(p.ports, { release: 'tom_uam@1.2.0', add: [{ todo: 'feat2' }] }, USER);
        assert.deepEqual((blocked as { items: Array<{ refused?: string }> }).items.map((i) => i.refused), ['featureBlocked']);
        assert.equal(codeOf(await planChangeSet(p.ports, { release: 'tom_uam@9.9.9', add: [{ todo: 'own1' }] }, USER)), 'unknownRelease');
        assert.equal(codeOf(await planChangeSet(p.ports, { release: 'tom_uam@1.2.0' }, USER)), 'noChanges');
        // The PRM write fails after the todo side was written: restored.
        p.failWrite = true;
        const failed = await planChangeSet(p.ports, { release: 'tom_uam@1.2.0', add: [{ todo: 'own1' }] }, USER);
        assert.equal(codeOf(failed), 'failed');
        assert.equal(todoOf(p.w, 'uam', 'own1')!.change_item, undefined);
        assert.deepEqual(memberOfChangeSet(p.w, 'tom_uam@1.2.0'), [], 'the todo side restored');
        assert.ok((candidatesFile(p.w, 'uam').find((t) => t.group_kind === 'candidates')!.comprised_of as string[]).includes('own1'));
        assert.equal(item(p, 'tom_uam@1.2.0', 'uam/own1'), undefined);
    });
});

describe('RPT-5 a planned release', () => {
    test('your take moves the todo; an agent\'s add records proposedFor; confirm; materialise', async () => {
        const p = seeded();
        p.prms.set('tom_uam@1.3.0', { kind: 'minor', status: 'planned', items: [], revision: 1 });
        await createPlannedRelease(p.w.ports, { product: 'tom_uam', version: '1.3.0', kind: 'minor' });
        assert.equal((planningRelease(p.ports, 'tom_uam@1.3.0') as { mode: string }).mode, 'planned');
        const mine = await planChangeSet(p.ports, { release: 'tom_uam@1.3.0', add: [{ todo: 'own1' }] }, USER);
        assert.deepEqual(mine.ok && mine.items, [{ todo: 'uam/own1', action: 'add', status: 'taken' }]);
        assert.deepEqual(memberOfChangeSet(p.w, 'tom_uam@1.3.0'), ['own1']);
        assert.equal(p.calls.length, 0, 'no PRM written while planned');
        const agent = await planChangeSet(p.ports, { release: 'tom_uam@1.3.0', add: [{ todo: 'feat1' }] }, AGENT);
        assert.deepEqual(agent.ok && agent.items, [{ todo: 'uam/feat1', action: 'add', status: 'proposed' }]);
        assert.equal(flowOf(todoOf(p.w, 'uam', 'feat1'), 'candidate', 'tom_uam')!.variables!.proposedFor, 'tom_uam@1.3.0');
        assert.deepEqual(memberOfChangeSet(p.w, 'tom_uam@1.3.0'), ['own1'], 'a proposal is not taken');
        // The release starts: the members become taken items, the proposal a proposed one.
        p.prms.get('tom_uam@1.3.0')!.status = 'inWork';
        const m = await materialiseChangeSet(p.ports, 'tom_uam@1.3.0');
        assert.equal(m.ok, true);
        assert.deepEqual(p.prms.get('tom_uam@1.3.0')!.items.map((i) => [i.todo, i.status]), [['uam/own1', 'taken'], ['uam/feat1', 'proposed']]);
        assert.equal(todoOf(p.w, 'uam', 'feat1')!.change_item, 'tom_uam@1.3.0#CHI-ITEM-2');
        assert.equal(flowOf(todoOf(p.w, 'uam', 'feat1'), 'candidate', 'tom_uam')!.variables!.proposedFor, undefined);
        assert.deepEqual(memberOfChangeSet(p.w, 'tom_uam@1.3.0'), ['own1', 'feat1']);
        assert.deepEqual((await materialiseChangeSet(p.ports, 'tom_uam@1.3.0') as { items: unknown[] }).items, [], 'a second run writes nothing');
    });

    test('a proposal confirmed by you while planned; withdrawn', async () => {
        const p = seeded();
        p.prms.set('tom_uam@1.3.0', { kind: 'minor', status: 'planned', items: [], revision: 1 });
        await createPlannedRelease(p.w.ports, { product: 'tom_uam', version: '1.3.0', kind: 'minor' });
        await planChangeSet(p.ports, { release: 'tom_uam@1.3.0', add: [{ todo: 'feat1' }, { todo: 'own1' }] }, AGENT);
        const withdrawn = await planChangeSet(p.ports, { release: 'tom_uam@1.3.0', remove: [{ todo: 'own1' }] }, USER);
        assert.equal(withdrawn.ok && withdrawn.items[0].status, 'proposalWithdrawn');
        const ok = await planChangeSet(p.ports, { release: 'tom_uam@1.3.0', confirm: ['feat1'] }, USER);
        assert.equal(ok.ok && ok.items[0].status, 'taken');
        assert.deepEqual(memberOfChangeSet(p.w, 'tom_uam@1.3.0'), ['feat1']);
        assert.equal(p.asked.length, 0, 'your own confirm asks nothing');
    });
});

describe('RPT-6 a product without a specification', () => {
    test('counted change items; the kind from the change-set group', async () => {
        const p = seeded();
        p.spec.delete('tom_uam');
        await createPlannedRelease(p.w.ports, { product: 'tom_uam', version: '1.2.0', kind: 'patch' });
        const t = planningRelease(p.ports, 'tom_uam@1.2.0') as { mode: string; kind: string };
        assert.deepEqual([t.mode, t.kind], ['noSpec', 'patch']);
        const refused = await planChangeSet(p.ports, { release: 'tom_uam@1.2.0', add: [{ todo: 'own1' }] }, USER);
        assert.deepEqual((refused as { items: Array<{ refused?: string }> }).items.map((i) => i.refused), ['kindRefusesCategory'], 'the category table applies');
        const r = await planChangeSet(p.ports, { release: 'tom_uam@1.2.0', add: [{ todo: 'own1', category: 'D' }, { todo: 'feat1', category: 'F' }] }, USER);
        assert.equal(r.ok, true);
        assert.equal(todoOf(p.w, 'uam', 'own1')!.change_item, 'tom_uam@1.2.0#CHI-ITEM-1');
        assert.equal(todoOf(p.w, 'uam', 'feat1')!.change_item, 'tom_uam@1.2.0#CHI-ITEM-2');
        assert.equal(p.calls.length, 0, 'no PRM');
        const back = await planChangeSet(p.ports, { release: 'tom_uam@1.2.0', remove: [{ todo: 'own1' }] }, USER);
        assert.equal(back.ok && back.items[0].status, 'removed');
        assert.equal(todoOf(p.w, 'uam', 'own1')!.change_item, undefined);
    });
});

const codeOf = (r: { ok: boolean; code?: string }): string | undefined => (r.ok ? undefined : r.code);

describe('RPT-7 the tools', () => {
    test('registered, their answers and timings', async () => {
        assert.deepEqual(RELEASE_PLANNING_TOOLS_LIST.map((t) => [t.name, t.readOnly]), [
            ['tomAi_proposeChangeItem', false], ['tomAi_decideCandidate', false], ['tomAi_planReleaseCandidates', true], ['tomAi_planChangeSet', false], ['tomAi_syncSpecTodos', false],
        ]);
        const p = seeded();
        inWork(p);
        const d = toolDeps(p, AGENT);
        const proposed = JSON.parse(await withTiming('tomAi_proposeChangeItem:typical', () => proposeChangeItemImpl(d, { product: 'tom_uam', todo: 'own2' })));
        assert.equal(proposed.ok, true);
        const decided = JSON.parse(await withTiming('tomAi_decideCandidate:typical', () => decideCandidateImpl(d, { product: 'tom_uam', candidate: 'k1', decision: 'accept' })));
        assert.equal(decided.flow, 'accepted');
        const listed = JSON.parse(await withTiming('tomAi_planReleaseCandidates:typical', () => planReleaseCandidatesImpl(d, { product: 'tom_uam', release: 'tom_uam@1.2.0' })));
        assert.equal(listed.kind, 'minor');
        const planned = JSON.parse(await withTiming('tomAi_planChangeSet:typical', () => planChangeSetImpl(toolDeps(p, USER), { release: 'tom_uam@1.2.0', add: [{ todo: 'own2' }] })));
        assert.equal(planned.items[0].status, 'taken');
        assert.equal(JSON.parse(await planChangeSetImpl(toolDeps(p, { actor: 'agent', quest: 'uam' }, false), { release: 'tom_uam@1.2.0', add: [{ todo: 'own1' }] })).code, 'declined');
    });
});
