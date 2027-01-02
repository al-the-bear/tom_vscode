/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys */
/**
 * A review's records and what a verdict does (07_cex10; utils/reviewRecords.ts). Pure.
 *
 *   RVR-1 the verdict rule: round 1 fails on any finding, later rounds only on a blocking one; malformed input refused
 *   RVR-2 the state: round-trip, failed rounds, the limit with rounds granted beyond it, the last counted verdict
 *   RVR-3 the rework: one todo per repository (round 1 every finding, later the blocking ones), the next review todo
 *         after them and before a merge todo; a process step standing in gets the rework only
 *   RVR-4 the limit's choices: the user any; a deputy after the delay, Another round once, never Accept, not with
 *         "wait for me"
 *   RVR-5 the review file, the follow-up todo, the limit event's text
 *   RVR-6 a finding is one line: text, change and an earlier text folded; the parenthesis labels its parts, the
 *         repository as code, so a path holding `, ` or a check's name is read as a repository (journalwriters)
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    failedRounds, findingHead, followUpTodo, lastVerdict, limitChoiceRefusal, limitEventText, limitReached, numberFindings, oneLine, openFindings,
    parseReviewState, planRework, reviewFileText, reviewStateText, verdictProblem, type ReviewFinding, type ReviewState,
} from '../reviewRecords.js';

const B: ReviewFinding = { severity: 'blocking', repository: 'tom_ai/vscode', text: 'a bug', change: 'fix it' };
const A: ReviewFinding = { severity: 'advisory', repository: 'tom_ai/core', text: 'a name', change: 'rename it' };

describe('the review records', () => {
    test('RVR-1: the verdict rule', () => {
        assert.match(verdictProblem(1, 'passed', [A])!, /round 1 fails on any finding/);
        assert.equal(verdictProblem(2, 'passed', [A]), undefined, 'advisory only, round 2: passes');
        assert.match(verdictProblem(2, 'passed', [B])!, /blocking finding fails/);
        assert.equal(verdictProblem(1, 'failed', [A, B]), undefined);
        assert.equal(verdictProblem(1, 'passed', []), undefined);
        assert.equal(verdictProblem(3, 'inconclusive', []), undefined);
        assert.match(verdictProblem(1, 'great', [])!, /verdict is one of/);
        assert.match(verdictProblem(0, 'failed', [])!, /round is a whole number/);
        assert.match(verdictProblem(1, 'failed', [{ severity: 'major' as never, text: 'x' }])!, /blocking or advisory/);
        assert.match(verdictProblem(1, 'failed', [{ severity: 'blocking', text: ' ' }])!, /needs its text/);
        assert.deepEqual(numberFindings(2, [A, B]).map((f) => f.id), ['R2-1', 'R2-2']);
    });

    test('RVR-2: the state', () => {
        const state: ReviewState = {
            started: { at: 't0', run: 'r1', repositories: { 'tom_ai/vscode': 'aaa' } },
            rounds: [{ round: 1, verdict: 'failed', at: 't1', findings: [A, B] }, { round: 2, verdict: 'inconclusive', at: 't2', findings: [] }],
        };
        assert.deepEqual(parseReviewState(reviewStateText(state)), state);
        assert.deepEqual(parseReviewState('not: [valid'), { rounds: [] });
        assert.deepEqual(parseReviewState(undefined), { rounds: [] });
        assert.equal(failedRounds(state), 1, 'an inconclusive round does not count');
        assert.equal(lastVerdict(state), 'failed');
        const three = { ...state, rounds: [...state.rounds, { round: 3, verdict: 'failed' as const, at: 't3', findings: [B] }, { round: 4, verdict: 'failed' as const, at: 't4', findings: [B] }] };
        assert.equal(limitReached(three), true);
        assert.equal(limitReached({ ...three, extraRounds: 1 }), false, 'a round granted beyond it');
        assert.deepEqual(openFindings(three), [B], 'a later round: the blocking findings stay open');
        assert.deepEqual(openFindings(state), [A, B], 'round 1: every finding');
    });

    test('RVR-3: the rework', () => {
        const members = [{ id: 'g_1_x-a' }, { id: 'g_2_x-b' }, { id: 'g_3_x-review1-g', review: true }, { id: 'merge_x-g', tags: ['merge'] }];
        const findings = numberFindings(1, [B, A, { ...B, text: 'another bug' }]);
        const plan = planRework({
            group: { id: 'g_alas-group', role: 'coder' }, members, round: 1, findings, reviewFile: 'r.md', dateCode: 'alkk',
            isMerge: (m) => !!m.tags?.includes('merge'),
            nextReview: () => ({ title: 'Review round 2', review_round: 2 }),
            resourcesOf: (repo) => (repo === 'tom_ai/vscode' ? ['git://h/o/vscode#ext/'] : undefined),
        });
        assert.deepEqual(plan.rework.map((r) => r.id), ['g_4_alkk-rework1-vscode', 'g_5_alkk-rework1-core'], 'one per repository');
        assert.equal(plan.review?.id, 'g_6_alkk-review2-group');
        assert.deepEqual(plan.comprisedOf, ['g_1_x-a', 'g_2_x-b', 'g_3_x-review1-g', 'g_4_alkk-rework1-vscode', 'g_5_alkk-rework1-core', 'g_6_alkk-review2-group', 'merge_x-g']);
        const vscode = plan.rework[0];
        assert.deepEqual([vscode.rework_round, vscode.role, vscode.resources, vscode.tags], [1, 'coder', ['git://h/o/vscode#ext/'], ['rework']]);
        assert.match(String(vscode.description), /the review file is r\.md[\s\S]*R1-1[\s\S]*Required change: fix it[\s\S]*R1-3/);
        assert.doesNotMatch(String(vscode.description), /a name/);
        const later = planRework({ group: { id: 'g_alas-group' }, members, round: 2, findings: numberFindings(2, [B, A]), reviewFile: 'r2.md', dateCode: 'alkk' });
        assert.deepEqual(later.rework.map((r) => r.id), ['g_4_alkk-rework2-vscode'], 'round 2: only the blocking finding is reworked');
        assert.equal(later.review, undefined, 'a process step standing in: no next review todo');
    });

    test('RVR-4: the limit\'s choices', () => {
        const at = '2026-12-11T10:00:00.000Z';
        const open: ReviewState = { rounds: [], limit: { at, reason: '3 rounds failed' } };
        const t = (m: number) => new Date(Date.parse(at) + m * 60_000);
        assert.equal(limitChoiceRefusal('Accept as it is', 'user', open, t(0), 15), undefined, 'the user any, at once');
        assert.match(limitChoiceRefusal('Accept as it is', 'deputy', open, t(60), 15)!, /never accepts/);
        assert.match(limitChoiceRefusal('Stop the group', 'deputy', open, t(10), 15)!, /user decides first/);
        assert.equal(limitChoiceRefusal('Stop the group', 'deputy', open, t(15), 15), undefined);
        assert.equal(limitChoiceRefusal('Another round', 'deputy', open, t(15), 15), undefined);
        assert.match(limitChoiceRefusal('Another round', 'deputy', { ...open, deputyExtraRounds: 1 }, t(15), 15)!, /once/);
        assert.match(limitChoiceRefusal('Stop the group', 'deputy', open, t(999), Number.POSITIVE_INFINITY)!, /wait for me/);
        assert.match(limitChoiceRefusal('Maybe', 'user', open, t(0), 15)!, /choice is one of/);
        assert.match(limitChoiceRefusal('Stop the group', 'user', { rounds: [] }, t(0), 15)!, /no open review-limit decision/);
    });

    test('RVR-5: the file, the follow-up, the event', () => {
        const file = reviewFileText({
            unit: 'g', quest: 'q', round: 2, verdict: 'failed', at: 't', by: 'agent',
            ranges: [{ repository: 'tom_ai/vscode', on: 'main', from: 'aaaaaaaaaaaa', to: 'bbbbbbbbbbbb', commits: [{ sha: '1', subject: 's', other: true }] }],
            checks: [{ check: 'tests', result: 'failed', note: 'two | fail' }], findings: numberFindings(2, [B]), earlier: [{ id: 'R1-1', text: 'old', status: 'fixed' }],
        });
        assert.match(file, /^# Review round 2 of g/);
        assert.match(file, /`tom_ai\/vscode` \(main\): `aaaaaaaaaa\.\.bbbbbbbbbb`, 1 commit, 1 by others/);
        assert.match(file, /\| 4 \| tests \| failed \| two \\\| fail \|/);
        assert.match(file, /\*\*R2-1\*\* \(blocking; repository `tom_ai\/vscode`\): a bug\n {2}- Required change: fix it/);
        assert.match(file, /\*\*R1-1\*\* fixed: old/);
        const fu = followUpTodo({ groupId: 'g_alas-group', findings: [A], dateCode: 'alkk', kind: 'advisory' });
        assert.deepEqual([fu.id, fu.priority, fu.tags], ['fu_alkk-review-group', 'low', ['review-follow-up']]);
        assert.equal(followUpTodo({ groupId: 'g', findings: [B], dateCode: 'alkk', kind: 'accepted' }).priority, 'medium');
        assert.match(limitEventText('g', 'q', '3 review rounds failed', 15), /within 15 minutes[\s\S]*tomAi_resolveReviewLimit[\s\S]*never Accept as it is/);
    });

    test('RVR-6: one line, an unambiguous parenthesis', () => {
        assert.equal(oneLine('a\n  b\r\nc  '), 'a b c');
        assert.equal(oneLine('x | y\nz', { cell: true }), 'x \\| y z');
        assert.equal(findingHead({ severity: 'advisory' }), 'advisory');
        assert.equal(findingHead({ severity: 'blocking', repository: 'tom_ai/a, tests', check: 'tests' }), 'blocking; repository `tom_ai/a, tests`; check tests');
        assert.equal(findingHead({ severity: 'blocking', repository: 'odd`name' }), 'blocking; repository `` odd`name ``');
        const file = reviewFileText({
            unit: 'g', quest: 'q', round: 1, verdict: 'failed', at: 't', ranges: [], checks: [],
            findings: numberFindings(1, [{ severity: 'blocking', repository: 'r', check: 'tests', text: 'first line\nsecond line', change: 'do\n\nthis' }]),
            earlier: [{ id: 'R0-1', text: 'was\nsplit', status: 'still open' }],
        });
        assert.match(file, /^- \*\*R1-1\*\* \(blocking; repository `r`; check tests\): first line second line$/m);
        assert.match(file, /^ {2}- Required change: do this$/m);
        assert.match(file, /^- \*\*R0-1\*\* still open: was split$/m);
        const fu = followUpTodo({ groupId: 'g', findings: [{ ...B, id: 'R1-1', text: 'a\nb' }], dateCode: 'alkk', kind: 'advisory' });
        assert.match(String(fu.description), /\*\*R1-1\*\* \(blocking; repository `tom_ai\/vscode`\): a b/);
    });
});
