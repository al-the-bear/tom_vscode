/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * Queuing a release phase todo (collab_execution 08_cex10; services/releaseTodoQueueService.ts,
 * utils/releaseTodoQueue.ts, tools/release-todo-queue-tools.ts), with memory ports and a stubbed dialog and picker.
 *
 *   RTQ-1 the process way: the dialog's model (mode, fitting processes, the preselected work type, review, members for
 *         partners), one process item in the release's lane, the todo in progress, the record, a dialog token
 *   RTQ-2 the manual way (none): a group walk in the lane; a second queuing refused (`alreadyQueued`)
 *   RTQ-3 Cancel queues nothing and writes nothing
 *   RTQ-4 the release lease: a release lane whose release lacks it refused (held by another lane, by nobody, no leases),
 *         an emergency release needs none, a release phase todo queued outside a release lane claims nothing, another
 *         release's lane refused
 *   RTQ-5 an agent's call: you are told, the dialog opens for you with who asked, the agent's partner proposals
 *         preselected, the call waits until you answer
 *   RTQ-6 members for partners: placed with the request to the partner's quest master, recorded; a member placed already
 *         is shown, not offered; a release phase todo with only own groups offers them to run here
 *   RTQ-7 the plan's checks refuse before anything happens; `workType` without a token refused
 *   RTQ-8 the process ask: silent single fit, silent none, the picker (proposal first), dismissed, an unfitting
 *         proposal; its token accepted by the queuing (no dialog), a token of another release phase todo refused,
 *         a token used once, a token whose process differs from `workType` refused, partners refused with a pick token
 *   RTQ-9 the pure rules: the work type's preselection, the dialog answer's checks, the record text
 *   RTQ-10 the tools' timings
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { pickProcess, queueReleaseTodo, type QueueCaller, type ReleaseTodoQueuePorts } from '../releaseTodoQueueService';
import type { PlanLookup, PlanRecord } from '../../utils/releaseTodoPlan';
import type { PartnerPlacement } from '../../utils/releaseTodoMembers';
import type { PlaceInput } from '../partnerMembers';
import {
    ChoiceTokens, dialogAnswerRefusal, preselectWorkType, releaseTodoRunText, type QueueDialogAnswer, type QueueDialogModel,
} from '../../utils/releaseTodoQueue';
import { withTiming } from '../../tools/__tests__/_timing.js';

type Rec = Record<string, unknown> & { id: string };
const REL = 'tom_uam@1.2.0';
const LANE = 'rel-tom_uam-1_2_0';
const DW = 'Do it.\n\nDONE WHEN done.';

interface World {
    p: ReleaseTodoQueuePorts;
    live: Record<string, Rec[]>;
    placements: PartnerPlacement[];
    fitting: string[];
    runWorkType?: string;
    kind?: string;
    lease: { lane: string; quest: string } | undefined | 'unavailable';
    dialogs: QueueDialogModel[];
    answer: QueueDialogAnswer | undefined;
    /** When set, the dialog waits for this promise (an agent's call waiting for you). */
    gate?: Promise<void>;
    picks: Array<{ title: string; prompt: string; values: string[] }>;
    pickAnswer: string | undefined;
    notified: string[];
    placed: PlaceInput[];
    queued: string[];
    records: Record<string, string>;
}

function world(): World {
    const w = {
        live: {
            uam: [
                { id: 'rel1', status: 'group', group_kind: 'release', release: REL, product: 'tom_uam', comprised_of: ['ph4'], phases: [['ph4']] },
                { id: 'ph4', title: 'Implementation', status: 'group', group_kind: 'release_phase', release_phase: 'phase4', comprised_of: ['g1', 'a3', 'wv'] },
                { id: 'g1', title: 'Views', status: 'group', comprised_of: ['a1'] },
                { id: 'a1', status: 'not-started', description: DW },
                { id: 'a3', title: 'Docs', status: 'not-started', description: DW },
                { id: 'wv', title: 'Web view', status: 'not-started', description: DW },
            ],
            webwork: [{ id: 'wv', ref: 'uam/wv' }],
            core: [],
        },
        placements: [{ member: 'wv', partner: 'webwork', release: REL, releaseTodo: 'rel1', placedAt: 't', state: 'placed' }] as PartnerPlacement[],
        fitting: ['release_todo_run'],
        lease: { lane: LANE, quest: 'uam' },
        dialogs: [], answer: { workType: 'release_todo_run', partners: {} }, picks: [], pickAnswer: undefined,
        notified: [], placed: [], queued: [], records: {},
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
    const find = (q: string, id: string): Rec => w.live[q].find((t) => t.id === id)!;
    w.p = {
        lookup,
        fittingProcesses: () => w.fitting,
        modeLine: () => 'main (from the quest)',
        runTodoWorkType: () => w.runWorkType,
        reviewLine: () => 'review: on, from the built-in',
        releaseKind: () => w.kind,
        releaseLeaseHolder: async () => w.lease,
        partnerQuests: (owner) => Object.keys(w.live).filter((q) => q !== owner),
        dialog: async (model) => { w.dialogs.push(model); if (w.gate) { await w.gate; } return w.answer; },
        pick: async (o) => { w.picks.push({ title: o.title, prompt: o.prompt, values: o.items.map((i) => i.value) }); return w.pickAnswer; },
        notifyUser: (title, text) => { w.notified.push(`${title}: ${text}`); },
        placePartner: async (input) => {
            w.placed.push(input);
            w.placements.push({ member: input.member, partner: input.partnerQuest, release: REL, releaseTodo: input.releaseTodo, placedAt: 't', state: 'placed' });
            return { ok: true, action: 'placed', pointer: `${input.partnerQuest}/${input.member}`, pointerCreated: true, placement: w.placements[w.placements.length - 1], delivered: 'queued' };
        },
        queueProcessItem: async (quest, run, process, todo) => { w.queued.push(`process ${process} ${quest}/${todo} in ${run}`); return { ok: true, itemId: `i${w.queued.length}` }; },
        queueManual: async (plan, run, todo) => { w.queued.push(`manual ${plan.quest}/${todo} in ${run}`); return { ok: true, itemId: `i${w.queued.length}`, lane: [{ key: 'group:uam/g1', item: `i${w.queued.length}` }] }; },
        setInProgress: (quest, todo) => { find(quest, todo).status = 'in-progress'; },
        setTodoStatus: (quest, todo, status) => { find(quest, todo).status = status; },
        readRunRecord: (quest, todo) => w.records[`${quest}/${todo}`],
        writeRunRecord: (quest, todo, text) => { w.records[`${quest}/${todo}`] = text; },
        tokens: new ChoiceTokens(),
        now: () => new Date('2026-12-14T10:00:00Z'),
    };
    return w;
}

const YOU: QueueCaller = { quest: 'uam' };
const AGENT: QueueCaller = { quest: 'uam', agent: 'uam/planning' };
type Answer = Record<string, unknown> & { ok: boolean; code?: string };
const queue = async (w: World, input: Record<string, unknown>, caller = YOU): Promise<Answer> => (await queueReleaseTodo(w.p, { releasePhaseTodo: 'ph4', ...input }, caller)) as Answer;

describe('queuing a release phase todo', () => {
    test('RTQ-1: the process way', async () => {
        const w = world();
        const r = await queue(w, {});
        assert.equal(r.ok, true, JSON.stringify(r));
        const m = w.dialogs[0];
        assert.deepEqual([m.release, m.releaseTodo, m.run, m.mode, m.workTypes, m.workType, m.review], [REL, 'rel1', LANE, 'main (from the quest)', ['release_todo_run'], 'release_todo_run', 'review: on, from the built-in']);
        assert.deepEqual(m.partnerRows.map((x) => `${x.member}:${x.kind}${x.placed ? `:placed in ${x.placed.partner}` : ''}`), ['g1:group', 'a3:todo', 'wv:todo:placed in webwork']);
        assert.deepEqual(m.partnerQuests, ['webwork', 'core']);
        assert.equal(m.askedBy, undefined);
        assert.deepEqual(w.queued, [`process release_todo_run uam/ph4 in ${LANE}`]);
        assert.deepEqual([r.run, r.way, r.process, r.item, r.chosenBy, r.record], [LANE, 'process', 'release_todo_run', 'i1', 'user', 'config/release-todo-run.ph4.yaml']);
        assert.equal(w.live.uam.find((t) => t.id === 'ph4')!.status, 'in-progress');
        const rec = w.records['uam/ph4'];
        assert.match(rec, /^# The queuing of release phase todo ph4/);
        assert.match(rec, /release_todo: rel1\n/);
        assert.match(rec, /way: process\nprocess: release_todo_run\nitem: i1\n/);
        assert.match(rec, /chosen_by: user\n/);
        assert.match(String(r.token), /^rtq-/);
        assert.deepEqual(w.notified, [], 'you queued: nothing to tell');
    });

    test('RTQ-2: the manual way', async () => {
        const w = world();
        w.answer = { workType: 'none', partners: {} };
        const r = await queue(w, {});
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.deepEqual([r.way, r.process], ['manual', undefined]);
        assert.deepEqual(w.queued, [`manual uam/ph4 in ${LANE}`]);
        assert.match(w.records['uam/ph4'], /way: manual\n/);
        assert.match(w.records['uam/ph4'], /lane:\n {2}- key: group:uam\/g1\n {4}item: i1\n/, 'the manual lane recorded');
        const again = await queue(w, {});
        assert.equal(again.code, 'alreadyQueued');
        assert.equal(w.queued.length, 1);
    });

    test('RTQ-3: Cancel queues nothing', async () => {
        const w = world();
        w.answer = undefined;
        const r = await queue(w, {});
        assert.equal(r.code, 'cancelled');
        assert.deepEqual([w.queued, w.placed, w.records], [[], [], {}]);
        assert.equal(w.live.uam.find((t) => t.id === 'ph4')!.status, 'group');
    });

    test('RTQ-4: the release lease', async () => {
        const held = world();
        held.lease = { lane: 'rel-tom_uam-1_1_0', quest: 'uam' };
        const r = await queue(held, {});
        assert.equal(r.code, 'noReleaseLease');
        assert.match(String(r.error), /does not hold its release lease named:\/\/release\/tom_uam@1\.x \(the lane rel-tom_uam-1_1_0 of quest uam holds it\)/);
        assert.deepEqual([held.dialogs.length, held.queued.length], [0, 0], 'refused before the dialog');
        const none = world();
        none.lease = undefined;
        assert.equal((await queue(none, {})).code, 'noReleaseLease');
        const off = world();
        off.lease = 'unavailable';
        assert.equal((await queue(off, {})).code, 'noLeases');
        const emergency = world();
        emergency.lease = undefined;
        emergency.kind = 'emergency';
        assert.equal((await queue(emergency, {})).ok, true, 'an emergency release holds no lease');
        const outside = world();
        outside.lease = undefined;
        const r2 = await queue(outside, { run: 'chg1' });
        assert.equal(r2.ok, true, 'outside a release lane nothing is claimed or checked');
        assert.deepEqual(outside.queued, ['process release_todo_run uam/ph4 in chg1']);
        assert.equal((await queue(world(), { run: 'rel-tom_uam-1_3_0' })).code, 'otherReleaseLane');
    });

    test('RTQ-5: an agent\'s call waits for you', async () => {
        const w = world();
        let release!: () => void;
        w.gate = new Promise((r) => { release = r; });
        w.answer = { workType: 'release_todo_run', partners: { a3: 'core' } };
        const pending = queue(w, { partners: { a3: 'core' } }, AGENT);
        await new Promise((r) => setTimeout(r, 10));
        assert.equal(w.dialogs.length, 1, 'the dialog is open for you');
        assert.equal(w.dialogs[0].askedBy, 'uam/planning');
        assert.equal(w.dialogs[0].partnerRows.find((x) => x.member === 'a3')!.proposed, 'core', 'the agent\'s proposal preselected');
        assert.match(w.notified[0], /uam\/planning asks to queue ph4 \(tom_uam@1\.2\.0\) in rel-tom_uam-1_2_0/);
        assert.deepEqual(w.queued, [], 'nothing before you answer');
        release();
        const r = await pending;
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.match(w.records['uam/ph4'], /asked_by: uam\/planning\n/);
    });

    test('RTQ-6: members for partners', async () => {
        const w = world();
        w.answer = { workType: 'release_todo_run', partners: { g1: 'core' } };
        const r = await queue(w, {});
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.deepEqual(w.placed, [{ owner: 'uam', releaseTodo: 'rel1', member: 'g1', partnerQuest: 'core', note: 'queued with release phase todo ph4' }]);
        assert.deepEqual(r.placements, [{ member: 'g1', partner: 'core', delivered: 'queued' }]);
        assert.match(w.records['uam/ph4'], /placements:\n {2}- member: g1\n {4}partner: core\n {4}delivered: queued\n/);
        // A member placed already is shown, not offered; one sent there again is refused.
        const twice = world();
        twice.answer = { workType: 'release_todo_run', partners: { wv: 'core' } };
        const r2 = await queue(twice, {});
        assert.equal(r2.code, 'invalidChoice');
        assert.match(String(r2.error), /wv is placed in webwork already/);
        // Only own groups: offered to run here, nothing placed.
        const own = world();
        own.live.uam.find((t) => t.id === 'ph4')!.comprised_of = ['g1'];
        own.placements = [];
        const r3 = await queue(own, {});
        assert.equal(r3.ok, true);
        assert.deepEqual(own.dialogs[0].partnerRows.map((x) => [x.member, x.placed, x.proposed]), [['g1', undefined, undefined]]);
        assert.deepEqual([own.placed, r3.placements], [[], []]);
    });

    test('RTQ-7: the checks first; workType only with a token', async () => {
        const w = world();
        w.live.uam.find((t) => t.id === 'ph4')!.comprised_of = ['g1', 'core/nope'];
        const r = await queue(w, {});
        assert.equal(r.code, 'planRefused');
        assert.ok(Array.isArray(r.findings) && (r.findings as unknown[]).length > 0);
        assert.deepEqual([w.dialogs.length, w.queued.length], [0, 0]);
        const code = async (input: Record<string, unknown>): Promise<string | undefined> => (await queue(world(), input)).code;
        assert.equal(await code({ workType: 'release_todo_run' }), 'tokenRequired');
        assert.equal(await code({ releasePhaseTodo: 'g1' }), 'notReleasePhaseTodo');
        assert.equal(await code({ releasePhaseTodo: '' }), 'noReleasePhaseTodo');
        const done = world();
        done.live.uam.find((t) => t.id === 'ph4')!.status = 'completed';
        assert.equal((await queue(done, {})).code, 'phaseDone');
    });

    test('RTQ-8: the process ask and its token', async () => {
        const w = world();
        const single = await pickProcess(w.p, { level: 'release-todo' }, AGENT);
        assert.deepEqual([single.ok, single.process, single.askedUser], [true, 'release_todo_run', false], 'one fitting process: answered at once');
        assert.equal(w.picks.length, 0);
        w.fitting = [];
        assert.deepEqual([(await pickProcess(w.p, { level: 'group' }, AGENT)).process, w.picks.length], ['none', 0]);
        w.fitting = ['a_proc', 'b_proc'];
        w.pickAnswer = 'b_proc';
        const picked = await pickProcess(w.p, { level: 'release-todo', proposal: 'b_proc', todo: 'ph4' }, AGENT);
        assert.deepEqual([picked.process, picked.askedUser], ['b_proc', true]);
        assert.deepEqual(w.picks[0].values, ['b_proc', 'a_proc', 'none'], 'the proposal first');
        assert.match(w.picks[0].prompt, /^uam\/planning asks: /);
        w.pickAnswer = undefined;
        assert.equal((await pickProcess(w.p, { level: 'todo' }, AGENT)).code, 'dismissed');
        assert.equal((await pickProcess(w.p, { level: 'todo', proposal: 'zz' }, AGENT)).code, 'unfittingProposal');
        assert.equal((await pickProcess(w.p, { level: 'phase' }, AGENT)).code, 'invalidLevel');
        // The token: accepted without the dialog, once.
        const r = await queue(w, { workType: 'b_proc', token: picked.token }, AGENT);
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.deepEqual([w.dialogs.length, r.chosenBy, r.process, r.token], [0, 'token', 'b_proc', undefined]);
        assert.deepEqual(w.notified, [], 'no dialog, nothing to tell');
        const reused = world();
        reused.p.tokens = w.p.tokens;
        reused.fitting = ['a_proc', 'b_proc'];
        assert.equal((await queue(reused, { workType: 'b_proc', token: picked.token }, AGENT)).code, 'unknownToken');
        // A token of another release phase todo, a different process, partners beside a pick token.
        w.pickAnswer = 'a_proc';
        const other = await pickProcess(w.p, { level: 'release-todo', todo: 'ph9' }, AGENT);
        const fresh = world();
        fresh.p.tokens = w.p.tokens;
        fresh.fitting = ['a_proc', 'b_proc'];
        fresh.pickAnswer = 'a_proc';
        assert.equal((await queue(fresh, { workType: 'a_proc', token: other.token }, AGENT)).code, 'tokenOtherTodo');
        const loose = await pickProcess(fresh.p, { level: 'release-todo' }, AGENT);
        assert.equal((await queue(fresh, { workType: 'b_proc', token: loose.token }, AGENT)).code, 'tokenMismatch');
        const loose2 = await pickProcess(fresh.p, { level: 'release-todo' }, AGENT);
        assert.equal((await queue(fresh, { token: loose2.token, partners: { g1: 'core' } }, AGENT)).code, 'partnersNeedDialog');
        const groupLevel = await pickProcess(fresh.p, { level: 'group' }, AGENT);
        assert.equal((await queue(fresh, { token: groupLevel.token }, AGENT)).code, 'tokenOtherLevel');
    });

    test('RTQ-9: the pure rules', () => {
        assert.equal(preselectWorkType('b', 'a', ['a', 'b']), 'b', 'its own work_type');
        assert.equal(preselectWorkType('none', 'a', ['a']), 'none');
        assert.equal(preselectWorkType('zz', 'a', ['a', 'b']), 'a', 'an own value that does not fit: the run\'s');
        assert.equal(preselectWorkType(undefined, 'zz', ['a']), 'a', 'the only fitting process');
        assert.equal(preselectWorkType(undefined, undefined, ['a', 'b']), 'none');
        const model = { workTypes: ['a'], partnerQuests: ['core'], partnerRows: [{ member: 'g1', kind: 'group' as const }, { member: 'wv', kind: 'todo' as const, placed: { partner: 'webwork', state: 'placed' } }] };
        assert.equal(dialogAnswerRefusal(model, { workType: 'a', partners: { g1: 'core' } }), undefined);
        assert.match(String(dialogAnswerRefusal(model, { workType: 'b', partners: {} })), /none of the fitting processes/);
        assert.match(String(dialogAnswerRefusal(model, { workType: 'none', partners: { zz: 'core' } })), /no member/);
        assert.match(String(dialogAnswerRefusal(model, { workType: 'none', partners: { g1: 'nowhere' } })), /no partner quest nowhere/);
        const text = releaseTodoRunText({ releasePhaseTodo: 'p', releaseTodo: 'r', run: 'x', way: 'manual', mode: 'main', review: 'off', chosenBy: 'user', placements: [], queuedAt: 'now' });
        assert.match(text, /release_phase_todo: p\nrelease_todo: r\nrun: x\nway: manual\nrevisioning_mode: main\nreview: off\nchosen_by: user\nplacements: \[\]\nqueued_at: now\n$/);
        let clock = 0;
        const tokens = new ChoiceTokens(() => clock);
        const t = tokens.issue({ kind: 'pick', quest: 'uam', level: 'release-todo', workType: 'a' });
        clock = 61 * 60_000;
        assert.equal(tokens.take(t, 'uam', 'ph4').ok, false, 'older than an hour');
        const t2 = tokens.issue({ kind: 'pick', quest: 'uam', level: 'release-todo', workType: 'a' });
        const c = tokens.take(t2, 'core', 'ph4');
        assert.equal(c.ok ? '' : c.code, 'tokenOtherQuest');
    });

    test('RTQ-10: the tools\' timings', async () => {
        const w = world();
        const r = await withTiming('tomAi_queueReleaseTodo:typical', () => queue(w, {}));
        assert.equal(r.ok, true);
        const p = await withTiming('tomAi_pickProcess:typical', () => pickProcess(world().p, { level: 'release-todo' }, AGENT));
        assert.equal(p.ok, true);
    });
});
