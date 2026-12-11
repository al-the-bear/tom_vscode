/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys */
/**
 * The review setting and the review todo's plan (07_cex9; utils/reviewSetting.ts). Pure.
 *
 *   RVS-1 the resolver: every level in its order, `default` and anything else passing on, the built-in default
 *         (a release todo's groups reviewed, other work not, a generated wrapper never)
 *   RVS-2 the item's line
 *   RVS-3 the plan: numbered after the last member, round one more than the last review, last before a merge todo;
 *         none while an open review todo exists, for a group held by another quest, a release todo, or no review
 *   RVS-4 the reviewer's session and a review todo's marker
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    groupStem, isReviewerSession, isReviewTodo, planReviewTodo, resolveReviewSetting, reviewerSessionName, reviewLine, singleTodoReviewText,
    type ReviewPlanContext, type ReviewTodoRecord,
} from '../reviewSetting.js';

const ON = { review: true, source: 'group' as const };

describe('the review setting', () => {
    test('RVS-1: the resolver', () => {
        const all = { todo: 'no_review', group: 'review', release: 'no_review', process: 'review', run: 'no_review', quest: 'review', workspace: 'no_review' };
        const order = ['todo', 'group', 'release', 'process', 'run', 'quest', 'workspace'] as const;
        order.forEach((level, i) => {
            const levels = Object.fromEntries(order.slice(i).map((l) => [l, all[l]]));
            assert.deepEqual(resolveReviewSetting(levels), { review: all[level] === 'review', source: level }, level);
        });
        assert.deepEqual(resolveReviewSetting({ todo: 'default', group: null, release: 'maybe', run: 'review' }), { review: true, source: 'run' }, '`default`, null and unknown values pass on');
        assert.deepEqual(resolveReviewSetting({}), { review: false, source: 'built-in' }, 'other work: not reviewed');
        assert.deepEqual(resolveReviewSetting({}, { groupOfRelease: true }), { review: true, source: 'built-in' }, 'a release todo\'s group: reviewed');
        assert.deepEqual(resolveReviewSetting({}, { groupOfRelease: true, generated: true }), { review: false, source: 'built-in' }, 'a generated wrapper: never by default');
        assert.deepEqual(resolveReviewSetting({ group: 'review' }, { generated: true }), { review: true, source: 'group' }, 'an explicit level still reviews it');
        assert.deepEqual(resolveReviewSetting({ release: 'review', process: 'no_review' }), { review: true, source: 'release' }, 'a process\'s no_review does not override an explicit release');
    });

    test('RVS-2: the line', () => {
        assert.equal(reviewLine({ review: true, source: 'release' }), 'review: on, from the release todo');
        assert.equal(reviewLine({ review: false, source: 'built-in' }), 'review: off, from the built-in default');
    });

    test('RVS-3: the plan', () => {
        const group: ReviewTodoRecord = { id: '07_cex_alas-collaboration-guidelines-reviews', title: 'G', status: 'group' };
        const members: ReviewTodoRecord[] = [
            { id: '07_cex1_alas-a', status: 'completed' }, { id: '07_cex2_alas-b', status: 'not-started' },
            { id: 'merge_alkk-g', status: 'not-started', tags: ['merge'] },
        ];
        const ctx: ReviewPlanContext = { quest: 'q', groupQuest: 'q', setting: ON, dateCode: 'alkk', isMerge: (m) => !!m.tags?.includes('merge') };
        const plan = planReviewTodo(group, members, ctx);
        assert.equal(plan.action, 'add');
        if (plan.action !== 'add') { return; }
        assert.equal(plan.todo.id, '07_cex3_alkk-review1-collaboration-guidelines-reviews');
        assert.deepEqual(plan.comprisedOf, ['07_cex1_alas-a', '07_cex2_alas-b', '07_cex3_alkk-review1-collaboration-guidelines-reviews', 'merge_alkk-g'], 'last, before the merge todo');
        assert.deepEqual([plan.todo.review_round, plan.todo.tags, plan.todo.role, plan.todo.status], [1, ['review'], 'code_reviewer', 'not-started']);
        assert.match(String(plan.todo.description), /tomAi_getReviewContext[\s\S]*tomAi_recordReview[\s\S]*DONE WHEN/);
        const taken = planReviewTodo(group, members, { ...ctx, taken: (id) => id.startsWith('07_cex3_') });
        assert.equal(taken.action === 'add' && taken.todo.id, '07_cex4_alkk-review1-collaboration-guidelines-reviews', 'a taken number is skipped');
        const withPassed = [...members.slice(0, 2), { id: '07_cex3_alkk-review1-x', status: 'completed', review_round: 1 }];
        const next = planReviewTodo(group, withPassed, ctx);
        assert.equal(next.action === 'add' && next.todo.review_round, 2, 'the next round');
        assert.equal(next.action === 'add' && next.todo.id, '07_cex4_alkk-review2-collaboration-guidelines-reviews');
        const open = planReviewTodo(group, [...members, { id: 'r', status: 'not-started', review_round: 1 }], ctx);
        assert.deepEqual(open, { action: 'none', why: 'the group has the open review todo r' }, 'added once');
        assert.match((planReviewTodo(group, members, { ...ctx, setting: { review: false, source: 'built-in' } }) as { why: string }).why, /^no review/);
        assert.match((planReviewTodo(group, members, { ...ctx, quest: 'owner', groupQuest: 'partner' }) as { why: string }).why, /held by the quest partner/, 'a hold member: reviewed by its own quest');
        assert.match((planReviewTodo({ ...group, group_kind: 'release' }, members, ctx) as { why: string }).why, /its groups are reviewed/);
        assert.equal(groupStem('g1'), 'g1');
        const bare = planReviewTodo({ id: 'g1', status: 'group' }, [{ id: 't1' }, { id: 't2' }], ctx);
        assert.equal(bare.action === 'add' && bare.todo.id, 't3_alkk-review1-g1');
    });

    test('RVS-4: the session and the marker', () => {
        assert.equal(reviewerSessionName('r1'), 'reviewer@r1');
        assert.equal(reviewerSessionName(undefined), 'reviewer@default');
        assert.equal(isReviewerSession('reviewer@r1'), true);
        assert.equal(isReviewerSession('default@r1'), false);
        assert.equal(isReviewTodo({ review_round: 2 }), true);
        assert.equal(isReviewTodo({ review_round: '1' }), false);
        assert.equal(isReviewTodo(undefined), false);
        assert.match(singleTodoReviewText({ id: 't3', title: 'T3' }, 'q', { review: true, source: 'todo' }), /^\*\*Review\*\* — the todo t3 \(T3\) of quest q[\s\S]*review: on, from the todo[\s\S]*todoId: "t3"/);
    });
});
