/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys */
/**
 * The review tools with memory ports (07_cex10; services/reviewTools.ts, tools/review-tools.ts).
 *
 *   RVTL-1 the ranges: on main from the commit recorded at the start, limited to the unit's paths, others' commits
 *         marked; on a branch from its base; the context's setting, open review todo and next round
 *   RVTL-2 a verdict: the review file, the review todo completed; a second verdict for the round refused
 *   RVTL-3 a failed round: one rework todo per repository and the next review todo, before the merge todo
 *   RVTL-4 the limit: three failed rounds file the decision on the group and the event item reaches the release's
 *         release master (the quest master without a release); the user's three outcomes
 *   RVTL-5 the deputy: after the delay Another round once and Stop the group, never Accept as it is; a stopped group
 *         is failed and a cancelled group gets no review todo
 *   RVTL-6 the merge: refused before a passed review, allowed after it, and allowed with the review off (named with
 *         its level); a release branch carries its release todo's groups
 *   RVTL-7 a process step standing in for the review: its verdict files the rework but no review todo, and its repeated
 *         step records the next round; a group demanding a review under a no_review process is reviewed once
 *   RVTL-8 the tools' answers and their timings
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { getReviewContext, mergeReviewCheck, recordReview, recordReviewStart, resolveReviewLimit, type ReviewToolPorts } from '../reviewTools';
import { ensureReviewTodo, type FoundTodo } from '../reviewTodos';
import type { ReviewState } from '../../utils/reviewRecords';
import { getReviewContextImpl, recordReviewImpl, resolveReviewLimitImpl, reviewUnitsOfBranch } from '../../tools/review-tools';
import { withTiming } from '../../tools/__tests__/_timing.js';

type Rec = Record<string, unknown> & { id: string };

interface World {
    p: ReviewToolPorts;
    todos: Map<string, Map<string, Rec>>;
    states: Map<string, ReviewState>;
    files: Map<string, string>;
    events: Array<[string, string, string, string]>;
    queued: Array<{ text: string; review?: boolean }>;
    heads: Record<string, string>;
    now: { at: Date };
    processReview?: string;
    branchLog: string[];
}

function world(todos: Record<string, Rec[]>, opts: { branches?: Array<{ repository: string; branch: string; worktree: string; baseSha: string }>; run?: string; delay?: number } = {}): World {
    const store = new Map(Object.entries(todos).map(([q, list]) => [q, new Map(list.map((t) => [t.id, { ...t }]))]));
    const w = { todos: store, states: new Map(), files: new Map(), events: [], queued: [], heads: { 'tom_ai/vscode': 'h1', 'tom_ai/core': 'c1', '/wt/app': 'b9' } as Record<string, string>, now: { at: new Date('2026-12-11T10:00:00Z') }, branchLog: [] } as unknown as World;
    const find = (quest: string, ref: string): FoundTodo | undefined => {
        const slash = ref.indexOf('/');
        const [q, id] = slash > 0 ? [ref.slice(0, slash), ref.slice(slash + 1)] : [quest, ref];
        const r = store.get(q)?.get(id);
        return r ? { quest: q, record: r as never } : undefined;
    };
    const releaseOf = (quest: string, id: string): FoundTodo | undefined => {
        for (const [q, list] of store) {
            for (const t of list.values()) {
                if (t.group_kind === 'release' && (((t.comprised_of as string[] | undefined) ?? []).includes(id) || t.id === id)) { return { quest: q, record: t as never }; }
            }
        }
        return undefined;
    };
    const commits: Record<string, Array<{ sha: string; subject: string; author?: string }>> = {
        'tom_ai/vscode': [{ sha: 'h1', subject: 'feat: m1 done (g1_x-m1)' }, { sha: 'x2', subject: 'chore: someone else' }],
        '/wt/app': [{ sha: 'b9', subject: 'm1 on the branch' }],
    };
    w.p = {
        find, releaseOf,
        runValue: () => opts.run,
        processValue: () => w.processReview,
        questValue: () => undefined, workspaceValue: () => undefined,
        dateCode: () => 'alkk',
        create: (quest, todo) => { store.get(quest)!.set(String(todo.id), todo as Rec); },
        setMembers: (quest, id, members) => { store.get(quest)!.get(id)!.comprised_of = members; },
        update: (quest, id, fields) => { Object.assign(store.get(quest)!.get(id)!, fields); },
        readState: (quest, unit) => w.states.get(`${quest}/${unit}`) ?? { rounds: [] },
        writeState: (quest, unit, s) => { w.states.set(`${quest}/${unit}`, JSON.parse(JSON.stringify(s))); },
        writeFile: (quest, unit, name, text) => { const f = `_ai/quests/${quest}/reviews/${unit}/${name}`; w.files.set(f, text); return f; },
        repositories: async (_q, id) => (id === 'solo' ? [{ repository: 'tom_ai/core', paths: [] }] : [{ repository: 'tom_ai/vscode', paths: ['tom_vscode_extension'] }]),
        head: async (repo) => w.heads[repo],
        commits: async (repo, from, to, paths) => { void from; void to; void paths; return commits[repo] ?? []; },
        branches: () => opts.branches ?? [],
        resourcesByRepository: async () => ({ 'tom_ai/vscode': ['git://h/o/vscode#tom_vscode_extension/'] }),
        sendEvent: (t, text) => { w.events.push([t.quest, t.run, t.role, text]); },
        // As the release routing (utils/releaseEventRouting.ts) answers for these fixtures: the release run, else the quest master.
        route: (quest, id) => {
            const r = releaseOf(quest, id)?.record as { release?: string } | undefined;
            const m = r?.release ? /^(.+)@(\d+)\.(\d+)\.(\d+)$/.exec(r.release) : null;
            return m
                ? [{ quest, run: `rel-${m[1]}-${m[2]}_${m[3]}_${m[4]}`, role: 'release_master', category: 'release-master', release: r!.release }]
                : [{ quest, run: 'quest-master', role: 'quest_master', category: 'quest-master' }];
        },
        branchLog: (_q, id, _run, detail) => { w.branchLog.push(`${id}: ${detail}`); },
        notify: () => undefined, log: () => undefined,
        now: () => w.now.at,
        deputyDelayMinutes: () => opts.delay ?? 15,
        queueAfter: (_q, _run, items) => { w.queued.push(...items); },
    };
    return w;
}

const GROUP = (extra: Partial<Rec> = {}): Record<string, Rec[]> => ({
    q: [
        { id: 'g', status: 'group', review: 'review', role: 'coder', comprised_of: ['g1_x-m1', 'g2_x-m2', 'merge_x-g'], ...extra },
        { id: 'g1_x-m1', status: 'completed', title: 'M1', description: 'Do m1.\n\nDONE WHEN m1.' }, { id: 'g2_x-m2', status: 'completed' },
        { id: 'merge_x-g', status: 'not-started', tags: ['merge'] },
    ],
});
const B = { severity: 'blocking' as const, repository: 'tom_ai/vscode', text: 'a bug', change: 'fix it' };
const A = { severity: 'advisory' as const, repository: 'tom_ai/core', text: 'a name' };
const members = (w: World) => w.todos.get('q')!.get('g')!.comprised_of as string[];
const reviewTodoOf = (w: World): string => members(w).find((m) => typeof w.todos.get('q')!.get(m)?.review_round === 'number' && w.todos.get('q')!.get(m)!.status !== 'completed')!;

/** A group through `failed` rounds, each reviewed by its review todo. */
async function failRounds(w: World, n: number): Promise<void> {
    for (let r = 1; r <= n; r++) {
        if (r === 1) { ensureReviewTodo(w.p, 'q', 'g', 'r1'); }
        const res = await recordReview(w.p, { quest: 'q', ref: 'g', run: 'r1', round: r, verdict: 'failed', findings: [B] });
        assert.equal(res.ok, true, JSON.stringify(res));
    }
}

describe('the review tools', () => {
    test('RVTL-1: the ranges and the context', async () => {
        const w = world(GROUP());
        assert.equal(await recordReviewStart(w.p, 'q', 'g', 'r1'), true);
        assert.equal(await recordReviewStart(w.p, 'q', 'g', 'r1'), false, 'a later start keeps the first');
        w.heads['tom_ai/vscode'] = 'h2';
        ensureReviewTodo(w.p, 'q', 'g', 'r1');
        const ctx = await getReviewContext(w.p, { quest: 'q', ref: 'g', run: 'r1' });
        assert.ok(!('error' in ctx));
        if ('error' in ctx) { return; }
        assert.deepEqual(ctx.ranges.map((r) => [r.repository, r.on, r.from, r.to, r.paths]), [['tom_ai/vscode', 'main', 'h1', 'h2', ['tom_vscode_extension']]]);
        assert.deepEqual(ctx.ranges[0].commits.map((c) => [c.sha, !!c.other]), [['h1', false], ['x2', true]], 'a commit naming no member: someone else\'s');
        assert.deepEqual([ctx.setting.review, ctx.setting.source, ctx.reviewedBy, ctx.nextRound, ctx.unit.kind], [true, 'group', 'review-todo', 1, 'group']);
        assert.equal(ctx.openReviewTodo, reviewTodoOf(w));
        assert.match(ctx.members[0].description ?? '', /DONE WHEN m1/);
        const branch = world(GROUP(), { branches: [{ repository: 'app', branch: 'fixture/g', worktree: '/wt/app', baseSha: 'b0' }] });
        const bctx = await getReviewContext(branch.p, { quest: 'q', ref: 'g', run: 'r1' }) as { ranges: Array<{ on: string; from: string; to: string; branch?: string }> };
        assert.deepEqual(bctx.ranges.map((r) => [r.on, r.from, r.to, r.branch]), [['branch', 'b0', 'b9', 'fixture/g']], 'on a branch: from its base; no main range recorded');
    });

    test('RVTL-2: a verdict, and a second one refused', async () => {
        const w = world(GROUP());
        ensureReviewTodo(w.p, 'q', 'g', 'r1');
        const review = reviewTodoOf(w);
        const res = await recordReview(w.p, { quest: 'q', ref: 'g', run: 'r1', round: 1, verdict: 'passed', checks: [{ check: 'tests', result: 'passed' }] });
        assert.deepEqual(res, { ok: true, unit: 'q/g', round: 1, verdict: 'passed', file: '_ai/quests/q/reviews/g/review-1.md', completed: review });
        assert.equal(w.todos.get('q')!.get(review)!.status, 'completed');
        assert.match(w.files.get('_ai/quests/q/reviews/g/review-1.md')!, /Verdict:\*\* passed/);
        assert.deepEqual(w.branchLog, ['g: review round 1 passed']);
        const again = await recordReview(w.p, { quest: 'q', ref: 'g', run: 'r1', round: 1, verdict: 'failed', findings: [B] });
        assert.deepEqual(again, { ok: false, code: 'roundRecorded', error: 'Round 1 of g has its verdict already; a second one is refused.' });
        assert.equal((await recordReview(w.p, { quest: 'q', ref: 'g', run: 'r1', round: 2, verdict: 'passed', findings: [B] }) as { code: string }).code, 'invalidVerdict');
    });

    test('RVTL-3: a failed round files the rework and the next review', async () => {
        const w = world(GROUP());
        ensureReviewTodo(w.p, 'q', 'g', 'r1');
        const res = await recordReview(w.p, { quest: 'q', ref: 'g', run: 'r1', round: 1, verdict: 'failed', findings: [B, A] }) as { rework: string[]; nextReview: string };
        assert.deepEqual(res.rework, ['g4_alkk-rework1-vscode', 'g5_alkk-rework1-core'], 'one per repository');
        assert.equal(res.nextReview, 'g6_alkk-review2-g');
        assert.deepEqual(members(w).slice(-4), ['g4_alkk-rework1-vscode', 'g5_alkk-rework1-core', 'g6_alkk-review2-g', 'merge_x-g']);
        const rework = w.todos.get('q')!.get('g4_alkk-rework1-vscode')!;
        assert.deepEqual([rework.rework_round, rework.role, rework.resources], [1, 'coder', ['git://h/o/vscode#tom_vscode_extension/']]);
        assert.equal(w.todos.get('q')!.get('g6_alkk-review2-g')!.review_round, 2);
        const second = await recordReview(w.p, { quest: 'q', ref: 'g', run: 'r1', round: 2, verdict: 'passed', findings: [A] }) as { completed: string; followUp: string };
        assert.equal(second.completed, 'g6_alkk-review2-g');
        assert.equal(second.followUp, 'fu_alkk-review-g', 'round 2 advisory findings: a low-priority follow-up');
        assert.match(w.files.get('_ai/quests/q/reviews/g/review-2.md')!, /\*\*R1-1\*\* fixed: a bug/);
    });

    test('RVTL-4: the limit and the user\'s outcomes', async () => {
        const inRelease = (): Record<string, Rec[]> => ({ q: [...GROUP().q, { id: 'rel', status: 'group', group_kind: 'release', release: 'app@1.2.0', comprised_of: ['g'] }] });
        const w = world(inRelease());
        await failRounds(w, 3);
        const g = w.todos.get('q')!.get('g')!;
        assert.equal(g.status, 'decision-needed');
        assert.match((g.decisions as Array<{ summary: string }>)[0].summary, /^Review of g: 3 review rounds failed/);
        assert.equal(w.events.length, 1);
        assert.deepEqual(w.events[0].slice(0, 3), ['q', 'rel-app-1_2_0', 'release_master'], 'the event item reaches the release\'s release master');
        const noRelease = world(GROUP());
        await failRounds(noRelease, 3);
        assert.deepEqual(noRelease.events[0].slice(0, 3), ['q', 'quest-master', 'quest_master']);
        // The user's three outcomes, answered on the group's decision.
        const answer = (x: World, text: string) => { (x.todos.get('q')!.get('g')!.decisions as Array<Record<string, unknown>>)[0].decision = text; };
        const another = world(GROUP()); await failRounds(another, 3); answer(another, '(a) one more');
        const a = resolveReviewLimit(another.p, { quest: 'q', ref: 'g', run: 'r1' }) as { choice: string; by: string; filed: string[] };
        assert.deepEqual([a.choice, a.by], ['Another round', 'user']);
        assert.ok(a.filed.some((f) => /rework/.test(f)) && a.filed.some((f) => /review/.test(f)), JSON.stringify(a.filed));
        assert.equal(another.todos.get('q')!.get('g')!.status, 'group');
        assert.equal(another.states.get('q/g')!.extraRounds, 1);
        const stop = world(GROUP()); await failRounds(stop, 3); answer(stop, 'Stop the group, it went wrong');
        assert.equal((resolveReviewLimit(stop.p, { quest: 'q', ref: 'g', run: 'r1' }) as { choice: string }).choice, 'Stop the group');
        assert.equal(stop.todos.get('q')!.get('g')!.status, 'failed');
        const accept = world(GROUP()); await failRounds(accept, 3); answer(accept, '(c) good enough');
        const c = resolveReviewLimit(accept.p, { quest: 'q', ref: 'g', run: 'r1' }) as { choice: string; filed: string[] };
        assert.deepEqual([c.choice, c.filed], ['Accept as it is', ['fu_alkk-review-g']]);
        assert.match(String(accept.todos.get('q')!.get('fu_alkk-review-g')!.description), /accepted as it is[\s\S]*a bug/);
        assert.ok(!members(accept).includes('fu_alkk-review-g'), 'the follow-up is outside the group');
    });

    test('RVTL-5: the deputy, a stopped and a cancelled group', async () => {
        const w = world(GROUP());
        await failRounds(w, 3);
        const deputy = (choice: string) => resolveReviewLimit(w.p, { quest: 'q', ref: 'g', run: 'r1', choice, reason: 'unattended' }) as { ok: boolean; error?: string; choice?: string };
        assert.match(deputy('Another round').error!, /user decides first/);
        w.now.at = new Date('2026-12-11T10:20:00Z');
        assert.match(deputy('Accept as it is').error!, /never accepts/);
        assert.equal((resolveReviewLimit(w.p, { quest: 'q', ref: 'g', run: 'r1', choice: 'Stop the group' }) as { code: string }).code, 'noReason');
        assert.deepEqual([deputy('Another round').ok, w.states.get('q/g')!.deputyExtraRounds], [true, 1]);
        // The granted round fails too: the limit again; the deputy may not grant another, but may stop the group.
        const round4 = await recordReview(w.p, { quest: 'q', ref: 'g', run: 'r1', round: 4, verdict: 'failed', findings: [B] }) as { limit: string };
        assert.match(round4.limit, /4 review rounds failed/);
        w.now.at = new Date('2026-12-11T11:00:00Z');
        assert.match(deputy('Another round').error!, /once/);
        assert.equal(deputy('Stop the group').choice, 'Stop the group');
        assert.equal(w.todos.get('q')!.get('g')!.status, 'failed');
        assert.equal(ensureReviewTodo(w.p, 'q', 'g', 'r1').action, 'none', 'a failed group gets no review todo');
        const cancelled = world(GROUP({ status: 'cancelled' }));
        assert.match((ensureReviewTodo(cancelled.p, 'q', 'g', 'r1') as { why: string }).why, /is cancelled/);
        const wait = world(GROUP(), { delay: Number.POSITIVE_INFINITY });
        await failRounds(wait, 3);
        wait.now.at = new Date('2026-12-12T10:00:00Z');
        assert.match((resolveReviewLimit(wait.p, { quest: 'q', ref: 'g', run: 'r1', choice: 'Stop the group', reason: 'x' }) as { error: string }).error, /wait for me/);
    });

    test('RVTL-6: the merge', async () => {
        const w = world(GROUP());
        ensureReviewTodo(w.p, 'q', 'g', 'r1');
        assert.deepEqual(mergeReviewCheck(w.p, [{ quest: 'q', id: 'g' }], 'r1'), { passed: false, reason: 'the review of g has no verdict yet' });
        await recordReview(w.p, { quest: 'q', ref: 'g', run: 'r1', round: 1, verdict: 'failed', findings: [B] });
        assert.match(mergeReviewCheck(w.p, [{ quest: 'q', id: 'g' }], 'r1').reason!, /not passed \(its last round failed\)/);
        await recordReview(w.p, { quest: 'q', ref: 'g', run: 'r1', round: 2, verdict: 'passed' });
        assert.deepEqual(mergeReviewCheck(w.p, [{ quest: 'q', id: 'g' }], 'r1'), { passed: true });
        const off = world(GROUP({ review: 'no_review' }));
        assert.deepEqual(mergeReviewCheck(off.p, [{ quest: 'q', id: 'g' }], 'r1'), { passed: true, reason: 'review off (g: review: off, from the group)' });
        const rel = world({ q: [...GROUP().q, { id: 'rel', status: 'group', group_kind: 'release', release: 'app@1.2.0', comprised_of: ['g', 'solo', 'ph'] }, { id: 'solo', status: 'not-started' }, { id: 'ph', status: 'group', group_kind: 'release_phase', comprised_of: [] }] });
        const units = reviewUnitsOfBranch({ find: rel.p.find, releaseTodos: () => ['rel'] }, 'q', { kind: 'release', branch: 'release/1.2.0', release: 'app@1.2.0' });
        assert.deepEqual(units, [{ quest: 'q', id: 'g' }], 'a release branch: its groups');
        assert.deepEqual(reviewUnitsOfBranch({ find: rel.p.find }, 'q', { kind: 'fixture', branch: 'fixture/g' }), [{ quest: 'q', id: 'g' }]);
    });

    test('RVTL-7: a process step standing in, and a group reviewed once', async () => {
        const w = world(GROUP({ review: undefined }));
        w.processReview = 'no_review';
        assert.equal(ensureReviewTodo(w.p, 'q', 'g', 'r1').action, 'none', 'the process reviews in its own step');
        const ctx = await getReviewContext(w.p, { quest: 'q', ref: 'g', run: 'r1' }) as { reviewedBy: string; nextRound: number };
        assert.deepEqual([ctx.reviewedBy, ctx.nextRound], ['process-step', 1]);
        const first = await recordReview(w.p, { quest: 'q', ref: 'g', run: 'r1', round: 1, verdict: 'failed', findings: [B], by: 'process step' }) as { rework: string[]; nextReview?: string; completed?: string };
        assert.deepEqual([first.rework, first.nextReview, first.completed], [['g3_alkk-rework1-vscode'], undefined, undefined], 'the rework, no review todo: the step repeats');
        const repeated = await recordReview(w.p, { quest: 'q', ref: 'g', run: 'r1', round: 2, verdict: 'passed' });
        assert.equal(repeated.ok, true, 'the repeated step records round 2');
        // A group that demands a review explicitly under the same process: its built-in review todo, and the step leaves it.
        const demand = world(GROUP({ review: 'review' }));
        demand.processReview = 'no_review';
        assert.equal(ensureReviewTodo(demand.p, 'q', 'g', 'r1').action, 'add');
        const dctx = await getReviewContext(demand.p, { quest: 'q', ref: 'g', run: 'r1' }) as { reviewedBy: string; setting: { source: string }; openReviewTodo: string };
        assert.deepEqual([dctx.reviewedBy, dctx.setting.source], ['review-todo', 'group']);
        assert.equal(ensureReviewTodo(demand.p, 'q', 'g', 'r1').action, 'none', 'reviewed once');
    });

    test('RVTL-8: the tools', async () => {
        const w = world(GROUP());
        ensureReviewTodo(w.p, 'q', 'g', 'r1');
        const ctx = JSON.parse(await withTiming('tomAi_getReviewContext:typical', () => getReviewContextImpl(w.p, { groupId: 'g' }, { quest: 'q', run: 'r1' })));
        assert.equal(ctx.ok, true);
        assert.equal(JSON.parse(await getReviewContextImpl(w.p, {}, { quest: 'q', run: 'r1' })).code, 'noUnit');
        const rec = JSON.parse(await withTiming('tomAi_recordReview:typical', () => recordReviewImpl(w.p, { groupId: 'g', round: 1, verdict: 'failed', findings: [B] }, { quest: 'q', run: 'r1', by: 'agent' })));
        assert.equal(rec.ok, true);
        const lim = JSON.parse(await withTiming('tomAi_resolveReviewLimit:typical', () => Promise.resolve(resolveReviewLimitImpl(w.p, { groupId: 'g', choice: 'Stop the group', reason: 'x' }, { quest: 'q', run: 'r1' }))));
        assert.equal(lim.code, 'refused', 'no open decision');
    });
});
