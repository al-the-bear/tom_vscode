/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * Failures, stops and changes of a release todo (collab_execution 08_cex13; services/releaseTodoControl.ts, the tool's
 * logic in tools/release-todo-control-tools.ts), on memory ports.
 *
 *   RTC-1 a failed item: its release phase todo and member found from the record; the release master told by an event
 *         naming the member; an item of no release is nothing
 *   RTC-2 Retry: the item sent again, its lane's auto-send on
 *   RTC-3 Cancel group: manual — the member and its open todos cancelled, the walk marked done, its Notify carrying
 *         `outcome: cancelled`, the lane resumed; process — the running member ended through the queue, cancelled
 *   RTC-4 Pause / Resume: the auto-send of the release todo's lanes; nothing queued: refused
 *   RTC-5 Abort: unsent items removed, a running item waited for (its prompt finishes) and then removed, a process item
 *         aborted, the release phase todos back to `group`, their records removed, the run's auto-send put back; another
 *         quest's group untouched and its quest master told; a partner placement offered — kept when declined, ended and
 *         its partner told when accepted
 *   RTC-6 completion: a release phase todo completed once its members are done in every quest (a deleted one counts),
 *         the release todo once all its release phase todos are
 *   RTC-7 hand changes: a lane slot removed before it was sent, slots reordered, a member completed while its walk
 *         waits, the process item replaced — each reported once; cleared sent items are no change
 *   RTC-8 withdraw: aborted with the placements ended, the release todo and its release phase todos cancelled, the
 *         release's agent groups taken down ("release withdrawn")
 *   RTC-9 the tool: its refusals, each action by release todo, release and item; its timing
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    abortReleaseTodo, cancelFailedMember, pauseReleaseTodo, releaseFailureOf, reportFailure, reportHandChanges, resumeReleaseTodo, retryFailed,
    settleReleaseTodos, withdrawReleaseTodo, type ControlItem, type ReleaseControlPorts,
} from '../releaseTodoControl';
import type { PlanLookup, PlanRecord } from '../../utils/releaseTodoPlan';
import type { PartnerPlacement } from '../../utils/releaseTodoMembers';
import { releaseTodoRunText } from '../../utils/releaseTodoQueue';
import { releaseTodoActionImpl } from '../../tools/release-todo-control-tools';
import { withTiming } from '../../tools/__tests__/_timing.js';

type Rec = Record<string, unknown> & { id: string };
const REL = 'tom_uam@1.2.0';
const LANE = 'rel-tom_uam-1_2_0';

interface World {
    p: ReleaseControlPorts;
    live: Record<string, Rec[]>;
    deleted: Record<string, Rec[]>;
    placements: PartnerPlacement[];
    records: Record<string, string>;
    items: ControlItem[];
    autoSend: Record<string, boolean>;
    log: string[];
    events: Array<{ todo: string; text: string; data: Record<string, unknown> }>;
    messages: Array<{ quest: string; text: string }>;
    confirmAnswer: boolean;
    notifyData: Record<string, Record<string, unknown>>;
}

function world(): World {
    const w = {
        live: {
            uam: [
                { id: 'rel1', status: 'group', group_kind: 'release', release: REL, product: 'tom_uam', comprised_of: ['ph4'], phases: [['ph4']] },
                { id: 'ph4', status: 'in-progress', group_kind: 'release_phase', release_phase: 'phase4', comprised_of: ['g1', 'q2/dep', 'wv', 'g2'], phases: [['g1', 'q2/dep', 'wv'], ['g2']] },
                { id: 'g1', status: 'group', comprised_of: ['a1', 'a9'] },
                { id: 'a1', status: 'in-progress' }, { id: 'a9', status: 'completed' },
                { id: 'g2', status: 'group', comprised_of: ['a2'] },
                { id: 'a2', status: 'not-started' },
                { id: 'wv', status: 'not-started' },
            ],
            q2: [{ id: 'dep', status: 'group', comprised_of: ['d1'] }, { id: 'd1', status: 'not-started' }],
            webwork: [{ id: 'wv', ref: 'uam/wv' }],
        },
        deleted: {} as Record<string, Rec[]>,
        placements: [{ member: 'wv', partner: 'webwork', release: REL, releaseTodo: 'rel1', placedAt: 't', state: 'placed' }] as PartnerPlacement[],
        records: {} as Record<string, string>,
        items: [] as ControlItem[],
        autoSend: { [LANE]: true } as Record<string, boolean>,
        log: [] as string[], events: [] as World['events'], messages: [] as World['messages'], confirmAnswer: true, notifyData: {},
    } as unknown as World;
    const record = (q: string, id: string): PlanRecord | undefined => {
        const e = w.live[q]?.find((t) => t.id === id);
        if (e && typeof e.ref === 'string') { const [rq, rid] = e.ref.split('/'); return record(rq, rid); }
        if (e) { return { quest: q, id, entry: e }; }
        const d = w.deleted[q]?.find((t) => t.id === id);
        return d ? { quest: q, id, entry: d, deleted: true } : undefined;
    };
    const lookup: PlanLookup = {
        record,
        quests: () => Object.keys(w.live),
        liveRecords: (q) => (w.live[q] ?? []).filter((t) => typeof t.ref !== 'string').map((t) => ({ quest: q, id: t.id, entry: t })),
        placements: () => w.placements,
    };
    const find = (q: string, id: string): Rec | undefined => w.live[q]?.find((t) => t.id === id);
    w.p = {
        lookup,
        records: () => Object.entries(w.records).map(([phaseTodo, text]) => ({ phaseTodo, text })),
        writeRecord: (_q, todo, text) => { w.records[todo] = text; },
        deleteRecord: (_q, todo) => { delete w.records[todo]; },
        items: () => w.items,
        retry: async (id) => { w.log.push(`retry ${id}`); return { ok: true }; },
        markDone: (id, answer) => { w.log.push(`done ${id}: ${answer}`); const i = w.items.find((x) => x.id === id); if (i) { i.status = 'sent'; } },
        removeItem: (id) => { w.log.push(`remove ${id}`); w.items = w.items.filter((i) => i.id !== id); },
        abortProcessItem: (id) => { w.log.push(`abort ${id}`); const i = w.items.find((x) => x.id === id); if (i) { i.status = 'sent'; } },
        cancelProcessMember: (id) => { w.log.push(`cancel member of ${id}`); return { ok: true, member: 'uam/g1' }; },
        setNotifyData: (id, data) => { w.notifyData[id] = data; },
        runAutoSend: (run) => w.autoSend[run] ?? true,
        setRunAutoSend: (run, on) => { w.autoSend[run] = on; w.log.push(`${run} ${on ? 'on' : 'off'}`); },
        turnEnded: async (id) => { w.log.push(`turn of ${id} ended`); const i = w.items.find((x) => x.id === id); if (i) { i.turnRunning = false; } },
        setTodoStatus: (q, id, status) => { const t = find(q, id); if (t) { t.status = status; } w.log.push(`${q}/${id} ${status}`); },
        sendEvent: (_q, todo, text, data) => { w.events.push({ todo, text, data }); },
        messageQuestMaster: (quest, text) => { w.messages.push({ quest, text }); },
        removePlacement: async (_o, _r, member, partner) => { w.log.push(`unplace ${partner}/${member}`); w.placements = w.placements.filter((p) => p.member !== member); return { ok: true }; },
        confirm: async (question) => { w.log.push(`ask: ${question}`); return w.confirmAnswer; },
        takeDownAgentGroups: (release, reason) => { w.log.push(`groups down ${release}: ${reason}`); },
        now: () => new Date('2026-12-14T10:00:00Z'),
    };
    return w;
}

const Q = 'uam';
const manualRecord = (lane: Array<[string, string]>, extra: Record<string, unknown> = {}): string => releaseTodoRunText({
    releasePhaseTodo: 'ph4', releaseTodo: 'rel1', release: REL, run: LANE, way: 'manual', item: lane[0]?.[1], mode: 'main', review: 'off', chosenBy: 'user',
    placements: [], lane: lane.map(([key, item]) => ({ key, item })), queuedAt: 't', ...extra,
});
const processRecord = (item: string): string => releaseTodoRunText({
    releasePhaseTodo: 'ph4', releaseTodo: 'rel1', release: REL, run: LANE, way: 'process', process: 'phase_main', item, mode: 'main', review: 'off', chosenBy: 'user', placements: [], queuedAt: 't',
});
const LANE_SLOTS: Array<[string, string]> = [['group:uam/g1', 'i1'], ['notify:g1-ph4', 'i2'], ['wait:ph4#1', 'i3'], ['hold:ph4#1', 'i4'], ['group:uam/g2', 'i5'], ['notify:g2-ph4', 'i6']];
const itemsOf = (statuses: Record<string, string>): ControlItem[] => Object.entries(statuses).map(([id, status]) => ({ id, status, run: LANE }));

describe('failures, stops and changes of a release todo', () => {
    test('RTC-1: a failed item', () => {
        const w = world();
        w.records.ph4 = manualRecord(LANE_SLOTS);
        assert.deepEqual(releaseFailureOf(w.p, Q, 'i1'), { phaseTodo: 'ph4', releaseTodo: 'rel1', way: 'manual', release: REL, member: 'uam/g1' });
        assert.equal(releaseFailureOf(w.p, Q, 'zz'), undefined);
        const f = reportFailure(w.p, Q, 'i1', 'the API refused');
        assert.equal(f?.member, 'uam/g1');
        assert.equal(w.events.length, 1);
        assert.match(w.events[0].text, /the walk of uam\/g1 of release phase todo uam\/ph4 \(tom_uam@1\.2\.0\) failed: the API refused/);
        assert.deepEqual([w.events[0].todo, w.events[0].data.kind, w.events[0].data.member], ['ph4', 'release-item-failed', 'uam/g1']);
        assert.equal(reportFailure(w.p, Q, 'zz', 'x'), undefined);
        const p = world();
        p.records.ph4 = processRecord('pi1');
        assert.deepEqual(releaseFailureOf(p.p, Q, 'pi1'), { phaseTodo: 'ph4', releaseTodo: 'rel1', way: 'process', release: REL });
    });

    test('RTC-2: Retry', async () => {
        const w = world();
        w.records.ph4 = manualRecord(LANE_SLOTS);
        w.autoSend[LANE] = false;
        assert.deepEqual(await retryFailed(w.p, Q, 'i1'), { ok: true, action: 'retry', item: 'i1' });
        assert.deepEqual(w.log, ['retry i1', `${LANE} on`]);
        assert.equal((await retryFailed(w.p, Q, 'zz')).code, 'notReleaseItem');
    });

    test('RTC-3: Cancel group', async () => {
        const w = world();
        w.records.ph4 = manualRecord(LANE_SLOTS);
        w.items = itemsOf({ i1: 'error', i2: 'pending', i3: 'pending' });
        const r = await cancelFailedMember(w.p, Q, 'i1');
        assert.deepEqual(r, { ok: true, action: 'cancel-group', member: 'uam/g1' });
        assert.deepEqual(w.live.uam.filter((t) => ['g1', 'a1', 'a9'].includes(t.id)).map((t) => `${t.id}:${t.status}`), ['g1:cancelled', 'a1:cancelled', 'a9:completed']);
        assert.ok(w.log.includes('done i1: cancelled by the user: uam/g1 counted as finished'));
        assert.deepEqual(w.notifyData, { i2: { outcome: 'cancelled' } });
        assert.equal(w.autoSend[LANE], true);
        assert.equal((await cancelFailedMember(w.p, Q, 'i2')).code, 'notMemberItem', 'a Notify walks no member');
        const p = world();
        p.records.ph4 = processRecord('pi1');
        const pr = await cancelFailedMember(p.p, Q, 'pi1');
        assert.deepEqual(pr, { ok: true, action: 'cancel-group', member: 'uam/g1' });
        assert.ok(p.log.includes('cancel member of pi1'));
        assert.equal(p.live.uam.find((t) => t.id === 'g1')!.status, 'cancelled');
    });

    test('RTC-4: Pause and Resume', () => {
        const w = world();
        w.records.ph4 = manualRecord(LANE_SLOTS);
        assert.deepEqual(pauseReleaseTodo(w.p, Q, 'rel1'), { ok: true, action: 'pause', runs: [LANE] });
        assert.equal(w.autoSend[LANE], false);
        assert.deepEqual(resumeReleaseTodo(w.p, Q, 'rel1'), { ok: true, action: 'resume', runs: [LANE] });
        assert.equal(w.autoSend[LANE], true);
        assert.equal(pauseReleaseTodo(world().p, Q, 'rel1').code, 'notQueued');
    });

    test('RTC-5: Abort', async () => {
        const w = world();
        w.records.ph4 = manualRecord(LANE_SLOTS);
        w.items = [...itemsOf({ i1: 'sent', i2: 'sent', i3: 'pending', i4: 'pending', i5: 'staged', i6: 'pending', other: 'pending' })];
        w.items.find((i) => i.id === 'i3')!.status = 'sending';
        w.items.find((i) => i.id === 'i3')!.turnRunning = true;
        w.confirmAnswer = false;
        const r = await abortReleaseTodo(w.p, Q, 'rel1');
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.deepEqual(r.removed, ['i3', 'i4', 'i5', 'i6']);
        assert.ok(w.log.indexOf('turn of i3 ended') < w.log.indexOf('remove i3'), 'the running prompt finished first');
        assert.deepEqual(w.items.map((i) => i.id), ['i1', 'i2', 'other'], 'sent items and other work stay');
        assert.equal(w.live.uam.find((t) => t.id === 'ph4')!.status, 'group');
        assert.deepEqual(w.records, {}, 'the record gone: a later queuing may start');
        assert.equal(w.autoSend[LANE], true, 'the run\'s auto-send put back');
        assert.deepEqual(w.live.q2.map((t) => `${t.id}:${t.status}`), ['dep:group', 'd1:not-started'], 'another quest\'s group untouched');
        assert.deepEqual(r.questsTold, ['q2']);
        assert.match(w.messages[0].text, /no longer waits for your group dep; nothing of yours was changed/);
        assert.ok(w.log.includes('ask: Remove the partner member wv from webwork?'));
        assert.deepEqual([r.partnersRemoved, w.placements.length], [[], 1], 'declined: the placement stays');
        // Accepted: the placement ended and the partner told; a process item aborted after its turn.
        const p = world();
        p.records.ph4 = processRecord('pi1');
        p.items = [{ id: 'pi1', status: 'sending', run: LANE, process: { id: 'phase_main', todo: 'ph4' }, turnRunning: true }];
        const pr = await abortReleaseTodo(p.p, Q, 'rel1');
        assert.deepEqual(pr.aborted, ['pi1']);
        assert.ok(p.log.indexOf('turn of pi1 ended') < p.log.indexOf('abort pi1'));
        assert.deepEqual(pr.partnersRemoved, ['webwork/wv']);
        assert.ok(p.messages.some((m) => m.quest === 'webwork' && /Partner request withdrawn/.test(m.text)));
        assert.equal((await abortReleaseTodo(world().p, Q, 'nope')).code, 'notQueued');
    });

    test('RTC-6: completion', () => {
        const w = world();
        assert.deepEqual(settleReleaseTodos(w.p, Q), [], 'members open');
        for (const id of ['g1', 'g2', 'wv']) { w.live.uam.find((t) => t.id === id)!.status = 'completed'; }
        assert.deepEqual(settleReleaseTodos(w.p, Q), [], 'the group of q2 still open');
        w.deleted.q2 = w.live.q2.filter((t) => t.id === 'dep');
        w.live.q2 = w.live.q2.filter((t) => t.id !== 'dep');
        assert.deepEqual(settleReleaseTodos(w.p, Q), ['ph4', 'rel1'], 'a deleted group counts as cancelled');
        assert.deepEqual([w.live.uam[0].status, w.live.uam[1].status], ['completed', 'completed']);
        assert.deepEqual(settleReleaseTodos(w.p, Q), [], 'done already');
    });

    test('RTC-7: hand changes', () => {
        const w = world();
        w.records.ph4 = manualRecord(LANE_SLOTS);
        // i1, i2 sent and cleared from the queue (g1 done); i4 (the hold) removed by hand; i5, i6 reordered.
        w.live.uam.find((t) => t.id === 'g1')!.status = 'completed';
        w.items = itemsOf({ i3: 'pending', i6: 'pending', i5: 'pending' });
        const first = reportHandChanges(w.p, Q);
        assert.deepEqual(first.map((r) => r.changes.map((c) => `${c.kind} ${c.key}`)), [['removed hold:ph4#1', 'moved group:uam/g2', 'moved notify:g2-ph4']]);
        assert.match(w.events[0].text, /lane of release phase todo uam\/ph4 was changed by hand: removed hold:ph4#1; moved group:uam\/g2; moved notify:g2-ph4/);
        assert.deepEqual(reportHandChanges(w.p, Q), [], 'reported once');
        // A member completed by hand while its walk waits.
        w.live.uam.find((t) => t.id === 'g2')!.status = 'completed';
        assert.deepEqual(reportHandChanges(w.p, Q)[0].changes, [{ kind: 'completed', key: 'group:uam/g2' }]);
        // The process way: the item gone and another item running the release phase todo.
        const p = world();
        p.records.ph4 = processRecord('pi1');
        p.items = [{ id: 'pi9', status: 'pending', process: { id: 'phase_main', todo: 'uam/ph4' } }];
        assert.deepEqual(reportHandChanges(p.p, Q)[0].changes, [{ kind: 'removed', key: 'item:pi1' }, { kind: 'added', key: 'item:pi9' }]);
        // Everything sent and cleared: no change.
        const done = world();
        done.records.ph4 = manualRecord(LANE_SLOTS);
        for (const id of ['g1', 'g2']) { done.live.uam.find((t) => t.id === id)!.status = 'completed'; }
        assert.deepEqual(reportHandChanges(done.p, Q), []);
    });

    test('RTC-8: withdraw', async () => {
        const w = world();
        w.records.ph4 = manualRecord(LANE_SLOTS);
        w.items = itemsOf({ i3: 'pending' });
        const r = await withdrawReleaseTodo(w.p, Q, 'rel1');
        assert.equal(r.ok, true);
        assert.deepEqual(r.cancelled, ['ph4', 'rel1']);
        assert.deepEqual([w.live.uam[0].status, w.live.uam[1].status], ['cancelled', 'cancelled']);
        assert.ok(!w.log.some((l) => l.startsWith('ask:')), 'no question: a withdrawn release ends its placements');
        assert.ok(w.log.includes('unplace webwork/wv'));
        assert.ok(w.messages.some((m) => m.quest === 'webwork' && /was withdrawn/.test(m.text)));
        assert.ok(w.log.includes(`groups down ${REL}: release withdrawn`), 'the release\'s agent groups taken down (relgroups1)');
    });

    test('RTC-9: the tool', async () => {
        const w = world();
        w.records.ph4 = manualRecord(LANE_SLOTS);
        w.items = itemsOf({ i1: 'error' });
        const code = async (input: Record<string, unknown>): Promise<string | undefined> => (await releaseTodoActionImpl(w.p, Q, input)).code as string | undefined;
        assert.equal(await code({ action: 'explode' }), 'invalidAction');
        assert.equal(await code({ action: 'retry' }), 'noItem');
        assert.equal(await code({ action: 'pause' }), 'noReleaseTodo');
        assert.deepEqual(await releaseTodoActionImpl(w.p, Q, { action: 'pause', release: REL }), { ok: true, action: 'pause', runs: [LANE] });
        assert.deepEqual(await releaseTodoActionImpl(w.p, Q, { action: 'resume', item: 'i1' }), { ok: true, action: 'resume', runs: [LANE] });
        const r = await withTiming('tomAi_releaseTodoAction:typical', () => releaseTodoActionImpl(w.p, Q, { action: 'retry', item: 'i1' }));
        assert.equal(r.ok, true);
    });
});
