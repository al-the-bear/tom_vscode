/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * INCOMING REQUESTS (release_cycles 08a_rcy4; services/incomingRequests.ts) over the candidates write path's memory
 * world.
 *
 *   IRQ-1 the incoming rows: only proposed candidates of the selected product, pointers resolved to their records,
 *         oldest first, with requester, needed-by, category, recommendation and body
 *   IRQ-2 the view's states: no products, a product to pick, a selection change, an unknown product
 *   IRQ-3 the actions: accept, refuse with its reason (notes, flow, the requester's tracking)
 *   IRQ-4 the Sent tab: a refused and an accepted request, with and without Whole quest
 *   IRQ-5 withdrawing: before it is taken (proposed, accepted: the flow), after (a message to the release master)
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { addOwnTodo, addRequestPointer, addRequestText } from '../releaseCandidates';
import { acceptRequest, incomingRequests, incomingRequestsState, refuseRequest, sentRequests, withdrawRequest } from '../incomingRequests';
import type { PlanningPorts } from '../releasePlanning';
import { flowOf, todoOf, world, type World } from './_candidatesWorld';

function ports(w: World): PlanningPorts {
    return {
        candidates: w.ports, hasSpecification: () => false, readPrm: () => undefined,
        changeSet: async () => ({ ok: false, code: 'none', error: 'no PRM' }), askConfirm: async () => [],
    };
}

/** uam's tom_uam receives: core/k1 (a pointer, proposed later), a text request from web (proposed first), own1 (accepted). */
function seeded(): { w: World; p: PlanningPorts } {
    const w = world();
    // The fixture's own pointer uam/k2 → core/k2 would take the id the request's pointer needs.
    w.files.uam['todos.uam.todo.yaml'] = w.files.uam['todos.uam.todo.yaml'].filter((t) => t.id !== 'k2');
    const p = ports(w);
    addOwnTodo(w.ports, { product: 'tom_uam', todo: 'own1' });
    addRequestText(w.ports, { product: 'tom_uam', title: 'Web hook', text: 'We need it.', requester: { quest: 'web', release: 'tom_uam@1.2.0' }, body: '# Extract', body_type: 'text/markdown' });
    addRequestPointer(w.ports, { product: 'tom_uam', todo: 'core/k1', reason: 'export', requester: { quest: 'core', release: 'tom_core@2.0.0' }, neededBy: { release: 'tom_core@2.0.0', byContract: 'phase4', byImplementation: 'phase7' } });
    addRequestPointer(w.ports, { product: 'tom_uam_web', todo: 'core/k2', requester: { quest: 'core' } });
    // Proposed at different times: the text request first.
    const at = (quest: string, id: string, when: string): void => {
        const t = todoOf(w, quest, id)!;
        const entries = (t.processes as Array<Record<string, unknown>>).map((e) => (e.process === 'candidate' ? { ...e, history: [{ status: 'proposed', at: when, by: 'tool' }] } : e));
        w.ports.update(quest, id, { processes: entries });
    };
    at('uam', 'req_alon-web-hook', '2026-12-10T09:00:00+01:00');
    at('core', 'k1', '2026-12-12T09:00:00+01:00');
    return { w, p };
}

describe('IRQ INCOMING REQUESTS', () => {
    test('IRQ-1: the incoming rows', () => {
        const { w, p } = seeded();
        const r = incomingRequests(p, 'tom_uam@uam');
        assert.equal(r.ok, true);
        const rows = (r as Extract<typeof r, { ok: true }>).requests;
        assert.deepEqual(rows.map((x) => [x.member, x.record]), [['uam/req_alon-web-hook', 'uam/req_alon-web-hook'], ['uam/k1', 'core/k1']], 'proposed only, oldest first, the pointer resolved');
        assert.deepEqual(rows[1], {
            member: 'uam/k1', record: 'core/k1', title: 'Export API', requesterQuest: 'core', requesterRelease: 'tom_core@2.0.0',
            neededBy: { release: 'tom_core@2.0.0', byContract: 'phase4', byImplementation: 'phase7' }, category: 'A', reason: 'export', since: '2026-12-12T09:00:00+01:00',
        });
        assert.deepEqual([rows[0].requesterQuest, rows[0].requesterRelease, rows[0].body, rows[0].bodyType], ['web', 'tom_uam@1.2.0', '# Extract', 'text/markdown']);
        // An agent's recommendation.
        const k1 = todoOf(w, 'core', 'k1')!;
        w.ports.update('core', 'k1', { processes: (k1.processes as Array<Record<string, unknown>>).map((e) => (e.process === 'candidate' ? { ...e, variables: { ...(e.variables as object), recommendation: 'refuse', recommendationReason: 'not ours' } } : e)) });
        const again = incomingRequests(p, 'tom_uam@uam') as { requests: Array<{ recommendation?: unknown }> };
        assert.deepEqual(again.requests[1].recommendation, { decision: 'refuse', reason: 'not ours' });
        // The other product's requests are its own.
        assert.deepEqual((incomingRequests(p, 'tom_uam_web@uam') as { requests: Array<{ record: string }> }).requests.map((x) => x.record), ['core/k2']);
    });

    test('IRQ-2: the view\'s states', () => {
        const { p } = seeded();
        const base = { quest: 'uam', tab: 'incoming' as const, wholeQuest: false, bodyView: (b: unknown) => ({ kind: 'markdown', text: String(b) }) };
        assert.equal(incomingRequestsState(p, { ...base, products: [] }).view, 'noProducts');
        const pick = incomingRequestsState(p, { ...base, products: [{ ref: 'tom_uam@uam', name: 'UAM' }, { ref: 'tom_uam_web@uam', name: 'UAM web' }] });
        assert.deepEqual([pick.view, pick.incoming], ['pick', []]);
        const products = [{ ref: 'tom_uam@uam', name: 'UAM' }, { ref: 'tom_uam_web@uam', name: 'UAM web' }];
        const one = incomingRequestsState(p, { ...base, products, selected: { ref: 'tom_uam@uam', product: 'tom_uam', name: 'UAM' } });
        assert.deepEqual([one.view, one.product, one.incoming.length, one.incoming[0].body], ['requests', { ref: 'tom_uam@uam', name: 'UAM' }, 2, { kind: 'markdown', text: '# Extract' }]);
        // The selection changes: the other product's requests.
        const other = incomingRequestsState(p, { ...base, products, selected: { ref: 'tom_uam_web@uam', product: 'tom_uam_web', name: 'UAM web' } });
        assert.deepEqual(other.incoming.map((r) => r.record), ['core/k2']);
        const gone = incomingRequestsState(p, { ...base, products, selected: { ref: 'nothing@uam', product: 'nothing', name: 'x' } });
        assert.deepEqual([gone.incoming, !!gone.error], [[], true]);
        // A product with no requests.
        const empty = world();
        assert.deepEqual((incomingRequests(ports(empty), 'tom_uam@uam') as { requests: unknown[] }).requests, []);
    });

    test('IRQ-3: accept and refuse', () => {
        const { w, p } = seeded();
        const a = acceptRequest(p, { product: 'tom_uam@uam', member: 'uam/k1', quest: 'uam' });
        assert.deepEqual([a.ok, a.ok && a.flow], [true, 'accepted']);
        assert.equal(flowOf(todoOf(w, 'core', 'k1'), 'tracking', 'core')!.status, 'accepted');
        const rf = refuseRequest(p, { product: 'tom_uam@uam', member: 'uam/req_alon-web-hook', quest: 'uam', reason: 'out of scope' });
        assert.deepEqual([rf.ok, rf.ok && rf.flow], [true, 'refused']);
        const rec = todoOf(w, 'uam', 'req_alon-web-hook')!;
        assert.equal(rec.status, 'cancelled');
        assert.match(String(rec.notes), /proposed → refused \(user\): out of scope/);
        assert.deepEqual((incomingRequests(p, 'tom_uam@uam') as { requests: unknown[] }).requests, [], 'decided requests leave the list');
        assert.equal(refuseRequest(p, { product: 'tom_uam@uam', member: 'uam/k1', quest: 'uam', reason: 'x' }).ok, false, 'an accepted one is no longer refused here');
    });

    test('IRQ-4: the Sent tab', () => {
        const { w, p } = seeded();
        acceptRequest(p, { product: 'tom_uam@uam', member: 'uam/k1', quest: 'uam' });
        refuseRequest(p, { product: 'tom_uam_web@uam', member: 'uam/k2', quest: 'uam', reason: 'no' });
        // core asked for k1 (its own todo, accepted) and k2 (refused); web holds a pointer to its text request.
        const whole = sentRequests(p, 'core', 'tom_core', true);
        assert.deepEqual(whole.map((r) => [r.todo, r.provider, r.status, r.withdraw]), [
            ['core/k1', 'tom_uam@uam', 'accepted', 'flow'], ['core/k2', 'tom_uam_web@uam', 'refused', undefined],
        ]);
        // Only the selected product's: k1 names tom_core's release; k2 carries no product and names none.
        assert.deepEqual(sentRequests(p, 'core', 'tom_core', false).map((r) => r.todo), ['core/k1']);
        w.ports.update('core', 'k2', { product: 'tom_core' });
        assert.deepEqual(sentRequests(p, 'core', 'tom_core', false).map((r) => r.todo), ['core/k1', 'core/k2']);
        const web = sentRequests(p, 'web', 'tom_uam', false);
        assert.deepEqual(web.map((r) => [r.todo, r.record, r.status]), [['web/req_alon-web-hook', 'uam/req_alon-web-hook', 'proposed']], 'a pointer this quest holds to a candidate filed elsewhere');
        assert.deepEqual(sentRequests(p, 'uam', 'tom_uam', true), [], 'the provider sent nothing');
    });

    test('IRQ-5: withdrawing before and after it is taken', async () => {
        const { w, p } = seeded();
        const sent: Array<[string, string, string]> = [];
        const send = async (quest: string, release: string, text: string): Promise<boolean> => { sent.push([quest, release, text]); return true; };
        const proposed = await withdrawRequest(p, { record: 'uam/req_alon-web-hook', quest: 'web' }, send);
        assert.deepEqual(proposed, { ok: true, how: 'flow', record: 'uam/req_alon-web-hook' });
        assert.equal(flowOf(todoOf(w, 'uam', 'req_alon-web-hook'), 'candidate', 'tom_uam')!.status, 'withdrawn');
        assert.equal(flowOf(todoOf(w, 'uam', 'req_alon-web-hook'), 'tracking', 'web')!.status, 'withdrawn');
        // Accepted, not taken: still the flow.
        acceptRequest(p, { product: 'tom_uam@uam', member: 'uam/k1', quest: 'uam' });
        assert.equal((await withdrawRequest(p, { record: 'core/k1', quest: 'core' }, send)).ok, true);
        assert.equal(flowOf(todoOf(w, 'core', 'k1'), 'candidate', 'tom_uam')!.status, 'withdrawn');
        assert.equal(sent.length, 0);
        // Taken (a change item): a message to the provider's release master; the flow untouched.
        w.ports.update('core', 'k2', { change_item: 'tom_uam_web@1.0.1#CHI-ITEM-4' });
        const taken = await withdrawRequest(p, { record: 'core/k2', quest: 'core' }, send);
        assert.deepEqual(taken, { ok: true, how: 'message', record: 'core/k2', changeItem: 'tom_uam_web@1.0.1#CHI-ITEM-4', delivered: true });
        assert.deepEqual(sent.map((s) => [s[0], s[1]]), [['uam', 'tom_uam_web@1.0.1']]);
        assert.match(sent[0][2], /withdraws its request core\/k2/);
        assert.equal(flowOf(todoOf(w, 'core', 'k2'), 'candidate', 'tom_uam_web')!.status, 'proposed');
        assert.equal((await withdrawRequest(p, { record: 'core/nothing', quest: 'core' }, send)).ok, false);
    });
});
