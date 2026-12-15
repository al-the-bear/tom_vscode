/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The todo panel's release menu and default filter (release_cycles 08a_rcy5; services/todoReleaseMenu.ts,
 * utils/todoPanelScope.ts `scopeToReveal`) over the candidates write path's memory world.
 *
 *   TRM-1 the default filter's ids: the candidates and change-set groups and every member in the quest (stage groups,
 *         pointers, own todos added as candidates); another quest's own todo it requests stays shown; the file
 *   TRM-2 the entries: an own todo, a candidate, a change item, a pointer, a todo proposed elsewhere, a quest without
 *         products
 *   TRM-3 Add to candidates: a todo with `product`; without (the product written first); refused (the product removed
 *         again); no product at all
 *   TRM-4 Propose to product…: the pointer there, the record here carrying the provider's flow; refusals
 *   TRM-5 the reveal's scope: another quest, a product choice that leaves the todo out, a scope that shows it already
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { addOwnTodo, addRequestPointer, candidatesFileName, createPlannedRelease, ensureStageGroup, moveToChangeSet } from '../releaseCandidates';
import { addTodoToCandidates, candidateHiddenIds, isCandidatesFile, proposeTodoToProduct, releaseMenuFor } from '../todoReleaseMenu';
import type { PlanningPorts } from '../releasePlanning';
import { scopeToReveal, type TodoPanelScope } from '../../utils/todoPanelScope';
import { DW, flowOf, todoOf, world, type World } from './_candidatesWorld';

function ports(w: World): PlanningPorts {
    return {
        candidates: w.ports, hasSpecification: () => false, readPrm: () => undefined,
        changeSet: async () => ({ ok: false, code: 'none', error: 'no PRM' }), askConfirm: async () => [],
    };
}

/** A product writer over the memory world, recording its calls. */
function writer(w: World, calls: string[], refuse = false) {
    return async (quest: string, id: string, product: string): Promise<{ ok: boolean; error?: string }> => {
        calls.push(`${quest}/${id}=${product}`);
        if (refuse) { return { ok: false, error: 'refused' }; }
        w.ports.update(quest, id, { product: product || null });
        return { ok: true };
    };
}

describe('TRM the todo panel and release planning', () => {
    test('TRM-1: the ids the default filter hides', async () => {
        const w = world();
        addOwnTodo(w.ports, { product: 'tom_uam', todo: 'own1' });
        addRequestPointer(w.ports, { product: 'tom_uam', todo: 'core/k1', requester: { quest: 'core' } });
        const stage = ensureStageGroup(w.ports, { product: 'tom_uam', blueprint: 'sbp.tomspecs.yaml', stage: 'STAGE-1' }) as { id: string };
        w.files.uam[candidatesFileName('uam')].push({ id: 'feat1', title: 'F', status: 'not-started', description: DW });
        w.ports.update('uam', stage.id, { comprised_of: ['feat1'] });
        await createPlannedRelease(w.ports, { product: 'tom_uam', version: '1.2.0', kind: 'minor' });
        const uam = candidateHiddenIds(w.ports.resolver(), 'uam');
        assert.deepEqual([...uam].sort(), ['cand_alon-tom-uam', 'candstg_alon-stage-1', 'chs_alon-tom-uam-1-2-0', 'feat1', 'k1', 'own1'].sort());
        assert.ok(!uam.has('own2'), 'an ordinary todo stays shown');
        // core's own todo it requested from uam is core's work: shown in core.
        assert.deepEqual([...candidateHiddenIds(w.ports.resolver(), 'core')], []);
        // A member taken into the change set stays hidden.
        w.ports.update('uam', 'own1', { processes: [{ process: 'candidate', owner: 'tom_uam', status: 'accepted' }] });
        moveToChangeSet(w.ports, { release: 'tom_uam@1.2.0', todo: 'own1' });
        assert.ok(candidateHiddenIds(w.ports.resolver(), 'uam').has('own1'));
        assert.deepEqual(['candidates.uam.todo.yaml', 'uam/candidates-archived.uam.todo.yaml', 'todos.uam.todo.yaml'].map(isCandidatesFile), [true, true, false]);
    });

    test('TRM-2: the entries', async () => {
        const w = world();
        const p = ports(w);
        assert.deepEqual(releaseMenuFor(p, 'uam', 'own1', ['tom_uam']), { addToCandidates: true, propose: true });
        addOwnTodo(w.ports, { product: 'tom_uam', todo: 'own1' });
        assert.deepEqual(releaseMenuFor(p, 'uam', 'own1', ['tom_uam']), { addToCandidates: false, propose: false, showInPlanning: { product: 'tom_uam@uam', candidate: 'uam/own1' } });
        assert.deepEqual(releaseMenuFor(p, 'uam', 'ci1', ['tom_uam']), { addToCandidates: false, propose: false, showInPlanning: { product: 'tom_uam@uam', candidate: 'uam/ci1' } }, 'a change item');
        assert.deepEqual(releaseMenuFor(p, 'uam', 'k2', ['tom_uam']), { addToCandidates: false, propose: false }, 'a pointer');
        assert.deepEqual(releaseMenuFor(p, 'uam', 'foreign', ['tom_uam', 'tom_uam_web']), { addToCandidates: true, propose: true, product: 'tom_uam_web' });
        // core's todo proposed to uam: shown in planning there, no add or propose.
        addRequestPointer(w.ports, { product: 'tom_uam', todo: 'core/k1', requester: { quest: 'core' } });
        assert.deepEqual(releaseMenuFor(p, 'core', 'k1', ['tom_core']), { addToCandidates: false, propose: false, showInPlanning: { product: 'tom_uam@uam', candidate: 'uam/k1' } });
        assert.deepEqual(releaseMenuFor(p, 'web', 'w1', []), { addToCandidates: false, propose: false, none: 'quest web has no products' });
        assert.equal(releaseMenuFor(p, 'uam', 'gone', ['tom_uam']).none, 'uam/gone is no live todo');
    });

    test('TRM-3: Add to candidates', async () => {
        const w = world();
        const p = ports(w);
        const calls: string[] = [];
        // A todo with product: that product's group, nothing written on the todo.
        const withProduct = await addTodoToCandidates(p, { quest: 'uam', id: 'foreign', product: 'tom_uam' }, writer(w, calls));
        assert.deepEqual([withProduct.ok, withProduct.ok && withProduct.product], [true, 'tom_uam_web']);
        assert.deepEqual(calls, []);
        assert.equal(flowOf(todoOf(w, 'uam', 'foreign'), 'candidate', 'tom_uam_web')!.variables!.category, 'B');
        // Without product: written first, as Move to product… writes it; the category chosen.
        const without = await addTodoToCandidates(p, { quest: 'uam', id: 'own1', product: 'tom_uam', category: 'D' }, writer(w, calls));
        assert.equal(without.ok, true);
        assert.deepEqual(calls, ['uam/own1=tom_uam']);
        assert.equal(todoOf(w, 'uam', 'own1')!.product, 'tom_uam');
        assert.equal(flowOf(todoOf(w, 'uam', 'own1'), 'candidate', 'tom_uam')!.variables!.category, 'D');
        // Refused: the product written for it is removed again.
        const refused = await addTodoToCandidates(p, { quest: 'uam', id: 'ci1', product: 'tom_uam' }, writer(w, calls));
        assert.deepEqual([refused.ok, !refused.ok && refused.code], [false, 'changeItem']);
        assert.deepEqual(calls.slice(-2), ['uam/ci1=tom_uam', 'uam/ci1=']);
        assert.equal(todoOf(w, 'uam', 'ci1')!.product, undefined);
        assert.equal((await addTodoToCandidates(p, { quest: 'uam', id: 'own2' }, writer(w, calls))).ok, false, 'no product');
        const notWritten = await addTodoToCandidates(p, { quest: 'uam', id: 'own2', product: 'tom_uam' }, writer(w, [], true));
        assert.deepEqual([notWritten.ok, !notWritten.ok && notWritten.code], [false, 'productNotWritten']);
    });

    test('TRM-4: Propose to product…', () => {
        const w = world();
        const p = ports(w);
        const r = proposeTodoToProduct(p, { quest: 'core', id: 'k1', product: 'tom_uam@uam', reason: 'export', category: 'A', neededBy: { release: 'tom_core@2.0.0', byContract: 'phase4' } });
        assert.deepEqual([r.ok, r.ok && r.flow], [true, 'proposed']);
        assert.ok(w.files.uam[candidatesFileName('uam')].some((t) => t.ref === 'core/k1'), 'a pointer in the provider\'s candidates file');
        const flow = flowOf(todoOf(w, 'core', 'k1'), 'candidate', 'tom_uam')!;
        assert.deepEqual([flow.status, flow.variables!.reason, flow.variables!.neededByContract], ['proposed', 'export', 'phase4'], 'the record here carries the provider\'s flow');
        assert.equal(proposeTodoToProduct(p, { quest: 'uam', id: 'own1', product: 'tom_uam@uam', reason: 'x' }).ok, false, 'the own quest: Add to candidates');
        assert.equal(proposeTodoToProduct(p, { quest: 'core', id: 'k1', product: 'tom_uam@uam', reason: 'again' }).ok, false, 'a candidate already');
        assert.equal(proposeTodoToProduct(p, { quest: 'core', id: 'k2', product: 'tom_uam', reason: 'x' }).ok, false, 'not <product>@<quest>');
    });

    test('TRM-5: the reveal\'s scope', () => {
        const one = (quest: string, product?: string): TodoPanelScope => ({ kind: 'one', quest, files: { live: true, archived: false, deleted: false }, order: 'combined', ...(product !== undefined ? { product } : {}) } as TodoPanelScope);
        assert.equal(scopeToReveal(one('uam'), 'uam', { product: 'tom_uam' }, ['uam']), undefined, 'shown already');
        const otherQuest = scopeToReveal(one('core'), 'uam', {}, ['core'])!;
        assert.deepEqual([otherQuest.kind, otherQuest.quest, otherQuest.product], ['one', 'uam', undefined]);
        assert.equal(scopeToReveal(one('uam', 'tom_uam_web'), 'uam', { product: 'tom_uam' }, ['uam'])!.product, 'tom_uam', 'to the todo\'s product');
        assert.equal(scopeToReveal(one('uam', 'tom_uam'), 'uam', {}, ['uam'])!.product, '', 'to the quest\'s own todos');
        const several = scopeToReveal({ kind: 'workspace', productByQuest: { uam: 'tom_uam_web' } } as unknown as TodoPanelScope, 'uam', { product: 'tom_uam' }, ['uam', 'core'])!;
        assert.deepEqual(several.productByQuest, { uam: 'tom_uam' });
    });
});
