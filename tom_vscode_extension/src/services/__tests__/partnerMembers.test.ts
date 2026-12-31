/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * Partner members (release_cycles 02b_rcy7; services/partnerMembers.ts, utils/releaseTodoMembers.ts,
 * tools/partner-member-tools.ts), with memory ports.
 *
 *   PMEM-1 placing: the pointer written into the partner's file, the placement recorded, the request for the partner's
 *        quest master with the release, the release todo, the member, its phase and the needed-by dates; a partner
 *        without a window here gets it in its inbox (its quest-master run named) and the member shows `placed`
 *   PMEM-2 the refusals: no release todo, a member outside the release todo, a TomSpecs partner (naming its candidates
 *        group), a pointer already there for that release, an id the partner uses itself, an unknown quest
 *   PMEM-3 the answer: queue puts a TODO or GROUP item of the pointer into the run, hold asks the user; either is a dated
 *        note on the record, the placement's state, and an event back to the owner's release
 *   PMEM-4 counting it: every member of a release todo classified walked / partner / foreign, the phase hold's verdict
 *        and text, the walk order taking a partner member as a hold member, a prefix walk passing it
 *   PMEM-5 the edge cases: two releases needing one partner todo (one pointer, two placements, both see the record's
 *        state); the partner deleting the pointer (pointer-removed, an event to the owner, still not walked); the
 *        record deleted (counted as cancelled); the owner removing the placement (the pointer goes with the last one)
 *   PMEM-6 the tools' answers and timings; a retired pointer reaches the listeners with its record
 *   PMEM-7 the partner agent group (relgroups1): set up at the placement, set again when the partner queues the pointer
 *        (each release), taken down once the partner has no placement left in the release; a held answer sets none
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { acceptPartnerMember, partnerPointerRemoved, placePartnerMember, type PartnerMemberPorts } from '../partnerMembers';
import { AgentMessageDelivery, type AgentMessageDeliveryPorts } from '../agentMessageDelivery';
import type { AgentMessageMeta } from '../../utils/agentMessages';
import {
    classifyReleaseMembers, parsePartnerPlacements, partnerOfMember, partnerPlacementsText, waitingSummary, type MemberLookup, type PartnerPlacement,
} from '../../utils/releaseTodoMembers';
import { groupWalkOrder, type WalkRecord } from '../../utils/todoWalkOrder';
import { collectPrefixTodos } from '../../utils/queueStep3Utils';
import { addTodoRetiredListener, notifyTodosRetired } from '../../utils/todoFileWrites';
import { acceptPartnerMemberImpl, placePartnerMemberImpl } from '../../tools/partner-member-tools';
import { withTiming } from '../../tools/__tests__/_timing.js';

type Rec = Record<string, unknown> & { id: string };

interface World {
    p: PartnerMemberPorts;
    todos: Map<string, Map<string, Rec>>;
    deleted: Map<string, Map<string, Rec>>;
    placements: Map<string, PartnerPlacement[]>;
    inbox: Array<{ quest: string; run: string; text: string; release?: string; data: unknown }>;
    items: Array<{ quest: string; run: string; text: string }>;
    ownerEvents: Array<{ owner: string; member: string; text: string; data: Record<string, unknown> }>;
    queued: Array<{ quest: string; run: string; id: string; kind: string; position?: number }>;
    notified: string[];
    openQuests: string[];
    groups: string[];
}

function world(): World {
    const w = {
        todos: new Map<string, Map<string, Rec>>(), deleted: new Map<string, Map<string, Rec>>(), placements: new Map(),
        inbox: [], items: [], ownerEvents: [], queued: [], notified: [], openQuests: ['uam'], groups: [],
    } as unknown as World;
    const put = (quest: string, list: Rec[]): void => { w.todos.set(quest, new Map(list.map((t) => [t.id, { ...t }]))); };
    put('uam', [
        { id: 'rel120', title: 'Release 1.2.0', status: 'group', group_kind: 'release', release: 'tom_uam@1.2.0', comprised_of: ['ph1', 'ph2'], phases: [['ph1'], ['ph2']], due: '2027-02-01' },
        { id: 'rel130', title: 'Release 1.3.0', status: 'group', group_kind: 'release', release: 'tom_uam@1.3.0', comprised_of: ['ph3'] },
        { id: 'ph1', title: 'Build', status: 'group', group_kind: 'release_phase', comprised_of: ['g1', 'core/x1'], due: '2027-01-15' },
        { id: 'ph2', title: 'Ship', status: 'group', group_kind: 'release_phase', comprised_of: ['t9'] },
        { id: 'ph3', title: 'Next', status: 'group', group_kind: 'release_phase', comprised_of: ['wv1'] },
        { id: 'g1', title: 'Views', status: 'group', comprised_of: ['wv1', 'wv2', 'own1'] },
        { id: 'wv1', title: 'Web view one', status: 'not-started', due: '2027-01-10' },
        { id: 'wv2', title: 'Web view two', status: 'completed' },
        { id: 'own1', title: 'Our own', status: 'not-started' },
        { id: 't9', title: 'Ship it', status: 'not-started' },
        { id: 'loose', status: 'not-started' },
    ]);
    put('core', [{ id: 'x1', status: 'in-progress' }]);
    put('webwork', [{ id: 'mine', title: 'A webwork todo', status: 'not-started' }]);
    put('specs', [{ id: 'cand', status: 'group', group_kind: 'candidates', product: 'tom_x', comprised_of: [] }]);
    const deliveryPorts = {
        store: { exchanges: () => [], open: () => { throw new Error('none'); }, delivered: () => undefined, close: () => undefined },
        windowQuest: () => 'uam',
        questWindowOpen: (q: string) => w.openQuests.includes(q),
        queue: {
            waitingItem: () => undefined, runningTaker: () => undefined, messageWaiting: () => false, messageRunning: () => false,
            enqueue: async (run: string, body: string) => { w.items.push({ quest: 'uam', run, text: body }); return `i${w.items.length}`; },
            waitingMessages: () => [], replaceReminder: () => false,
        },
        toInbox: (quest: string, run: string, body: string, meta: AgentMessageMeta) => { w.inbox.push({ quest, run, text: body, release: meta.release, data: meta.data }); },
        supervisorsHere: () => [], reminderMinutes: () => 0, now: () => new Date(),
    } as unknown as AgentMessageDeliveryPorts;
    const delivery = new AgentMessageDelivery(deliveryPorts);
    w.p = {
        entry: (quest, id) => w.todos.get(quest)?.get(id),
        record: (quest, id) => {
            const e = w.todos.get(quest)?.get(id);
            if (e && typeof e.ref === 'string') {
                const [q, i] = e.ref.split('/');
                const r = w.todos.get(q)?.get(i) ?? w.deleted.get(q)?.get(i);
                return r ? { quest: q, id: i, entry: r, ...(w.deleted.get(q)?.has(i) ? { deleted: true } : {}) } : undefined;
            }
            if (e) { return { quest, id, entry: e }; }
            const d = w.deleted.get(quest)?.get(id);
            return d ? { quest, id, entry: d, deleted: true } : undefined;
        },
        questExists: (q) => w.todos.has(q),
        tomSpecsProduct: (q) => (q === 'specs' ? { product: 'tom_x', candidates: 'cand' } : undefined),
        createPointer: (quest, id, ref) => { w.todos.get(quest)!.set(id, { id, ref }); },
        deletePointer: (quest, id) => {
            const e = w.todos.get(quest)?.get(id);
            if (!e) { return { ok: false, error: 'not found' }; }
            w.todos.get(quest)!.delete(id);
            if (!w.deleted.has(quest)) { w.deleted.set(quest, new Map()); }
            w.deleted.get(quest)!.set(id, e);
            return { ok: true };
        },
        readPlacements: (q) => parsePartnerPlacements(partnerPlacementsText(w.placements.get(q) ?? [])),
        writePlacements: (q, list) => { w.placements.set(q, list.map((x) => ({ ...x }))); },
        sendRequest: async (partner, text, data, release) => (await delivery.sendEvent({ quest: partner, run: 'quest-master' }, text, { data, release })).delivered,
        sendOwnerEvent: (owner, member, text, data) => { w.ownerEvents.push({ owner, member, text, data }); },
        appendNote: (quest, id, line) => {
            const t = w.todos.get(quest)!.get(id)!;
            t.notes = t.notes ? `${String(t.notes)}\n${line}` : line;
        },
        queueItem: async (quest, run, id, kind, position) => { w.queued.push({ quest, run, id, kind, ...(position !== undefined ? { position } : {}) }); return { ok: true, itemId: `q${w.queued.length}` }; },
        notifyUser: (title, text) => { w.notified.push(`${title}: ${text}`); },
        partnerGroup: (op, release, owner, partner) => { w.groups.push(`${op} ${release} ${owner} ${partner}`); },
        now: () => new Date('2026-12-11T10:00:00Z'),
    };
    return w;
}

const place = (w: World, member: string, partner = 'webwork', releaseTodo = 'rel120', extra: Record<string, unknown> = {}) =>
    placePartnerMember(w.p, { owner: 'uam', releaseTodo, member, partnerQuest: partner, ...extra });

/** The classification's lookup over the world (the pointer resolved, a deleted record marked). */
const lookupOf = (w: World): MemberLookup => (quest, id) => {
    const r = w.p.record(quest, id);
    return r ? { status: String(r.entry.status ?? ''), ...(Array.isArray(r.entry.comprised_of) ? { comprisedOf: r.entry.comprised_of as string[] } : {}), ...(r.deleted ? { deleted: true } : {}) } : undefined;
};

describe('partner members', () => {
    test('PMEM-1: placing', async () => {
        const w = world();
        const r = await place(w, 'wv1', 'webwork', 'rel120', { note: 'the views first' });
        assert.ok(r.ok && r.action === 'placed', JSON.stringify(r));
        if (!r.ok || r.action !== 'placed') { return; }
        assert.deepEqual([r.pointer, r.pointerCreated, r.delivered], ['webwork/wv1', true, 'inbox']);
        assert.deepEqual(w.todos.get('webwork')!.get('wv1'), { id: 'wv1', ref: 'uam/wv1' }, 'the pointer: the member\'s id and the record');
        assert.deepEqual(w.placements.get('uam'), [{ member: 'wv1', partner: 'webwork', release: 'tom_uam@1.2.0', releaseTodo: 'rel120', placedAt: '2026-12-11T10:00:00.000Z', state: 'placed', note: 'the views first' }]);
        // No window of webwork here: the request waits in its inbox, for its quest-master run.
        assert.equal(w.inbox.length, 1);
        const req = w.inbox[0];
        assert.deepEqual([req.quest, req.run, req.release], ['webwork', 'quest-master', 'tom_uam@1.2.0']);
        assert.match(req.text, /release of quest uam waits to be integrated: release tom_uam@1\.2\.0 \(release todo `uam\/rel120`\) needs the todo `wv1` \(Web view one\)/);
        assert.match(req.text, /Its phase in the release: ph1 \(Build\)/);
        assert.match(req.text, /Needed by: the member: 2027-01-10; its phase ph1: 2027-01-15; the release: 2027-02-01/);
        assert.match(req.text, /From uam: the views first/);
        assert.match(req.text, /tomAi_acceptPartnerMember \{pointer: "wv1", action: "queue", run\}/);
        assert.deepEqual((req.data as Rec).phase, 'ph1');
        assert.equal(partnerOfMember(w.placements.get('uam')!, 'wv1'), 'webwork', 'the member shows placed: run by webwork');
        // A group: the request names it as one.
        const g = world();
        assert.ok((await place(g, 'g1')).ok);
        assert.match(g.inbox[0].text, /needs the group `g1` \(Views\)/);
    });

    test('PMEM-2: the refusals', async () => {
        const w = world();
        const code = async (r: Promise<unknown>): Promise<string> => (await r as { code?: string }).code ?? 'ok';
        assert.equal(await code(place(w, 'wv1', 'webwork', 'g1')), 'notReleaseTodo');
        assert.equal(await code(place(w, 'loose')), 'notInRelease', 'not in the release todo');
        assert.equal(await code(place(w, 't9', 'webwork', 'rel130')), 'notInRelease', 'in another release todo only');
        const specs = await place(w, 'wv1', 'specs') as { code: string; error: string };
        assert.equal(specs.code, 'tomSpecsPartner');
        assert.match(specs.error, /runs tom_specs with releases \(product tom_x\)[\s\S]*candidates group `specs\/cand`/);
        assert.equal(await code(place(w, 'wv1', 'nope')), 'unknownQuest');
        assert.equal(await code(place(w, 'wv1', 'uam')), 'sameQuest');
        w.todos.get('webwork')!.set('own1', { id: 'own1', status: 'not-started' });
        assert.equal(await code(place(w, 'own1')), 'idTaken', 'the partner uses the id itself');
        assert.equal(await code(place(w, 'wv1')), 'ok');
        assert.equal(await code(place(w, 'wv1')), 'alreadyPlaced', 'the pointer is there for this release');
        assert.equal(w.placements.get('uam')!.length, 1, 'nothing written by a refusal');
    });

    test('PMEM-3: the answer', async () => {
        const w = world();
        await place(w, 'wv1');
        await place(w, 'g1', 'webwork');
        const queued = await acceptPartnerMember(w.p, { partner: 'webwork', pointer: 'wv1', action: 'queue', run: 'views', position: 0 });
        assert.deepEqual(queued, { ok: true, action: 'queue', record: 'uam/wv1', releases: ['tom_uam@1.2.0'], itemId: 'q1', run: 'views' });
        assert.deepEqual(w.queued[0], { quest: 'webwork', run: 'views', id: 'wv1', kind: 'todo', position: 0 }, 'a TODO item of the pointer');
        assert.equal(w.todos.get('uam')!.get('wv1')!.notes, '2026-12-11: partner webwork queued it in its run views (item q1)', 'a dated note on the record');
        assert.equal(w.placements.get('uam')!.find((p) => p.member === 'wv1')!.state, 'queued');
        assert.deepEqual([w.ownerEvents[0].owner, w.ownerEvents[0].member, w.ownerEvents[0].data.action], ['uam', 'wv1', 'queue']);
        assert.match(w.ownerEvents[0].text, /Partner member queued/);
        await acceptPartnerMember(w.p, { partner: 'webwork', pointer: 'g1', action: 'queue' });
        assert.deepEqual([w.queued[1].kind, w.queued[1].run], ['group', 'default'], 'a group: a GROUP item; the run defaults to default');
        const w2 = world();
        await place(w2, 'wv1');
        const held = await acceptPartnerMember(w2.p, { partner: 'webwork', pointer: 'wv1', action: 'hold', note: 'after the holidays' });
        assert.equal(held.ok, true);
        assert.equal(w2.queued.length, 0, 'held: nothing queued');
        assert.match(w2.notified[0], /^Partner member uam\/wv1 held: Quest webwork holds uam\/wv1 \(release tom_uam@1\.2\.0 of quest uam\)/);
        assert.equal(w2.todos.get('uam')!.get('wv1')!.notes, '2026-12-11: partner webwork holds it for the user to decide: after the holidays');
        assert.equal(w2.placements.get('uam')![0].state, 'held');
        assert.match(w2.ownerEvents[0].text, /Partner member held/);
        assert.equal((await acceptPartnerMember(w2.p, { partner: 'webwork', pointer: 'mine', action: 'queue' }) as { code: string }).code, 'notAPointer');
    });

    test('PMEM-4: counting it', async () => {
        const w = world();
        await place(w, 'wv1');
        const members = classifyReleaseMembers('uam', 'rel120', lookupOf(w), w.placements.get('uam')!);
        assert.deepEqual(members.map((m) => [m.ref, m.kind, m.status, m.placement ?? '']), [
            ['uam/ph1', 'walked', 'group', ''],
            ['uam/g1', 'walked', 'group', ''],
            ['uam/wv1', 'partner', 'not-started', 'placed'],
            ['uam/wv2', 'walked', 'completed', ''],
            ['uam/own1', 'walked', 'not-started', ''],
            ['core/x1', 'foreign', 'in-progress', ''],
            ['uam/ph2', 'walked', 'group', ''],
            ['uam/t9', 'walked', 'not-started', ''],
        ]);
        const phase1 = members.filter((m) => m.ref !== 'uam/ph2' && m.ref !== 'uam/t9' && m.ref !== 'uam/ph1');
        assert.deepEqual(waitingSummary(phase1), { holds: true, text: 'waiting for partner webwork: 0 of 1 placed members done; waiting for quest core: 0 of 1 members done' });
        await place(w, 'own1');
        w.todos.get('uam')!.get('wv1')!.status = 'completed';
        const again = classifyReleaseMembers('uam', 'rel120', lookupOf(w), w.placements.get('uam')!).filter((m) => m.parent === 'uam/g1');
        assert.deepEqual(waitingSummary(again), { holds: true, text: 'waiting for partner webwork: 1 of 2 placed members done' });
        w.todos.get('uam')!.get('own1')!.status = 'cancelled';
        assert.deepEqual(waitingSummary(classifyReleaseMembers('uam', 'rel120', lookupOf(w), w.placements.get('uam')!).filter((m) => m.parent === 'uam/g1')), { holds: false, text: '' });
        // The walk order: a partner member is a hold member; a prefix walk passes it.
        const placements = w.placements.get('uam')!;
        const lookup = (quest: string, id: string): WalkRecord | undefined => {
            const r = w.p.record(quest, id);
            return r ? { quest, id, status: String(r.entry.status), ...(Array.isArray(r.entry.comprised_of) ? { comprisedOf: r.entry.comprised_of as string[] } : {}), ...(quest === 'uam' && partnerOfMember(placements, id) ? { partnerQuest: partnerOfMember(placements, id) } : {}) } : undefined;
        };
        w.todos.get('uam')!.get('wv1')!.status = 'not-started';
        const order = groupWalkOrder(lookup('uam', 'g1')!, lookup);
        assert.deepEqual(order.members.map((m) => [m.id, m.where, m.state]), [['wv1', 'partner', 'hold'], ['wv2', 'walked', 'done'], ['own1', 'partner', 'done']]);
        assert.deepEqual(order.holds.map((m) => [m.id, m.partnerQuest]), [['wv1', 'webwork'], ['own1', 'webwork']]);
        const prefix = collectPrefixTodos('wv', [{ id: 'wv1', status: 'not-started', partnerQuest: 'webwork' }, { id: 'wv2', status: 'not-started' }]);
        assert.deepEqual(prefix.map((e) => e.id), ['wv2'], 'a prefix walk passes the partner member');
    });

    test('PMEM-5: the edge cases', async () => {
        const w = world();
        // Two releases need one partner todo: one pointer, two placements; both see the record's state.
        const first = await place(w, 'wv1');
        const second = await place(w, 'wv1', 'webwork', 'rel130');
        assert.deepEqual([(first as { pointerCreated: boolean }).pointerCreated, (second as { pointerCreated: boolean }).pointerCreated], [true, false]);
        assert.deepEqual(w.placements.get('uam')!.map((p) => p.release), ['tom_uam@1.2.0', 'tom_uam@1.3.0']);
        w.todos.get('uam')!.get('wv1')!.status = 'completed';
        for (const rel of ['rel120', 'rel130']) {
            const m = classifyReleaseMembers('uam', rel, lookupOf(w), w.placements.get('uam')!).find((x) => x.id === 'wv1')!;
            assert.deepEqual([m.kind, m.status], ['partner', 'completed'], `${rel} sees the record's state`);
        }
        w.todos.get('uam')!.get('wv1')!.status = 'not-started';
        // The partner deletes the pointer: pointer-removed, an event to the owner, still not walked.
        w.p.deletePointer('webwork', 'wv1');
        assert.deepEqual(partnerPointerRemoved(w.p, 'webwork', 'wv1', 'uam/wv1'), ['tom_uam@1.2.0', 'tom_uam@1.3.0']);
        assert.deepEqual(w.placements.get('uam')!.map((p) => p.state), ['pointer-removed', 'pointer-removed']);
        assert.match(w.ownerEvents.at(-1)!.text, /Partner pointer removed\*\* — quest webwork deleted its pointer `wv1` to `uam\/wv1`/);
        assert.equal(partnerOfMember(w.placements.get('uam')!, 'wv1'), 'webwork', 'still not walked by the owner');
        assert.deepEqual(partnerPointerRemoved(w.p, 'webwork', 'wv1', 'uam/wv1'), [], 'told once');
        // Placed again: the pointer written anew, the placement placed, the request sent again.
        const requests = w.inbox.length;
        const re = await place(w, 'wv1');
        assert.deepEqual([re.ok, (re as { pointerCreated: boolean }).pointerCreated], [true, true]);
        assert.deepEqual(w.placements.get('uam')!.map((p) => `${p.release}:${p.state}`), ['tom_uam@1.3.0:pointer-removed', 'tom_uam@1.2.0:placed']);
        assert.equal(w.inbox.length, requests + 1);
        // The record deleted: the pointer resolves to it in the -deleted file; the hold counts it as cancelled.
        const v = world();
        await place(v, 'wv1');
        v.deleted.set('uam', new Map([['wv1', { ...v.todos.get('uam')!.get('wv1')! }]]));
        v.todos.get('uam')!.delete('wv1');
        const gone = classifyReleaseMembers('uam', 'rel120', lookupOf(v), v.placements.get('uam')!).find((m) => m.id === 'wv1')!;
        assert.deepEqual([gone.kind, gone.status], ['partner', 'cancelled']);
        assert.equal(v.p.record('webwork', 'wv1')?.deleted, true, 'the pointer resolves to the deleted record');
        // The owner removes the placements: the pointer goes with the last; the listener's call then changes nothing.
        const r = world();
        await place(r, 'wv1');
        await place(r, 'wv1', 'webwork', 'rel130');
        const one = await placePartnerMember(r.p, { owner: 'uam', releaseTodo: 'rel120', member: 'wv1', partnerQuest: 'webwork', remove: true });
        assert.deepEqual([one.ok, (one as { pointerDeleted: boolean }).pointerDeleted], [true, false], 'another release still needs it');
        const last = await placePartnerMember(r.p, { owner: 'uam', releaseTodo: 'rel130', member: 'wv1', partnerQuest: 'webwork', remove: true });
        assert.deepEqual([last.ok, (last as { pointerDeleted: boolean }).pointerDeleted], [true, true]);
        assert.equal(r.todos.get('webwork')!.has('wv1'), false);
        assert.deepEqual(partnerPointerRemoved(r.p, 'webwork', 'wv1', 'uam/wv1'), [], 'ended by the owner: no event');
        assert.equal(partnerOfMember(r.placements.get('uam')!, 'wv1'), undefined, 'the owner walks it again');
    });

    test('PMEM-7: the partner agent group', async () => {
        const w = world();
        await place(w, 'wv1');
        await place(w, 'g1');
        assert.deepEqual(w.groups, ['set tom_uam@1.2.0 uam webwork', 'set tom_uam@1.2.0 uam webwork'], 'set up at each placement (written once, the same record)');
        await place(w, 'wv1', 'webwork', 'rel130');
        assert.equal(w.groups.at(-1), 'set tom_uam@1.3.0 uam webwork', 'another release: its own partner group');
        w.groups.length = 0;
        await acceptPartnerMember(w.p, { partner: 'webwork', pointer: 'wv1', action: 'queue', run: 'views' });
        assert.deepEqual(w.groups, ['set tom_uam@1.2.0 uam webwork', 'set tom_uam@1.3.0 uam webwork'], 'queued: the quest master of this window entered for each release');
        w.groups.length = 0;
        await acceptPartnerMember(w.p, { partner: 'webwork', pointer: 'g1', action: 'hold' });
        assert.deepEqual(w.groups, [], 'held: no group written');
        await placePartnerMember(w.p, { owner: 'uam', releaseTodo: 'rel120', member: 'wv1', partnerQuest: 'webwork', remove: true });
        assert.deepEqual(w.groups, [], 'g1 is still placed in 1.2.0: the group stays');
        await placePartnerMember(w.p, { owner: 'uam', releaseTodo: 'rel120', member: 'g1', partnerQuest: 'webwork', remove: true });
        assert.deepEqual(w.groups, ['remove tom_uam@1.2.0 uam webwork'], 'the last placement in 1.2.0: taken down');
    });

    test('PMEM-6: the tools and the retire listener', async () => {
        const w = world();
        const placed = JSON.parse(await withTiming('tomAi_placePartnerMember:typical', () => placePartnerMemberImpl(w.p, { releaseTodo: 'rel120', member: 'wv1', partnerQuest: 'webwork' }, 'uam')));
        assert.equal(placed.ok, true);
        assert.equal(JSON.parse(await placePartnerMemberImpl(w.p, { releaseTodo: 'rel120' }, 'uam')).code, 'missingInput');
        assert.equal(JSON.parse(await placePartnerMemberImpl(w.p, { releaseTodo: 'rel120', member: 'wv1', partnerQuest: 'webwork' }, undefined)).code, 'noQuest');
        const accepted = JSON.parse(await withTiming('tomAi_acceptPartnerMember:typical', () => acceptPartnerMemberImpl(w.p, { pointer: 'wv1', action: 'hold' }, 'webwork')));
        assert.equal(accepted.ok, true);
        assert.equal(JSON.parse(await acceptPartnerMemberImpl(w.p, { pointer: 'wv1', action: 'maybe' }, 'webwork')).code, 'invalidAction');
        const seen: string[] = [];
        const stop = addTodoRetiredListener((todos) => { for (const t of todos) { seen.push(`${t.quest}/${t.id}->${t.ref ?? ''}`); } });
        try {
            notifyTodosRetired([{ quest: 'webwork', id: 'wv1', processes: [], kind: 'deleted', ref: 'uam/wv1' }]);
        } finally { stop(); }
        notifyTodosRetired([{ quest: 'webwork', id: 'x', processes: [], kind: 'deleted' }]);
        assert.deepEqual(seen, ['webwork/wv1->uam/wv1'], 'every retired todo, without processes too; none after stopping');
    });
});
