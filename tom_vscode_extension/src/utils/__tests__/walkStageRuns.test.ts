/**
 * A walk item's own stages (walkstages1; utils/groupWalkStages.ts): the group start, the todos' finished prompts, the
 * group end and a single todo's review, sent inside the item. The helpers every reader of them shares.
 *
 *   WSR-1 a stage's name: *group start*, *finished: <todo>*, *group end*, *review: <todo>*
 *   WSR-2 the entry file's `walk-stage-runs`: written and read back the same; an entry that is not a stage is left out
 *   WSR-3 a stage's answer goes into the stage (resolveAnswerContainer), a sent stage is progress (a reset keeps it),
 *         the sent-prompt label names it, the process light reads it as the item's `stage`
 *   WSR-4 RUNS (runActivity) and the window's queue summary (tomAi_getQuestWindowStatus): a running walk names the
 *         stage in flight; a review runs in the reviewer's session
 *   WSR-5 the done notification's `${itemAnswer}`: the stages' answers as blocks among the todos', in the order they
 *         were answered; a stage without an answer is left out; an item without stages as before
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { parseWalkStageRuns, walkStageLabel, walkStageRunsToYaml, type WalkStageRun } from '../groupWalkStages.js';
import { itemHasInFlightProgress, resolveAnswerContainer } from '../queueErrorTransitions.js';
import { sentStageLabel } from '../sentPrompts.js';
import { itemStage } from '../processLight.js';
import { runActivity } from '../runActivity.js';
import { itemAnswerText } from '../doneNotification.js';
import { summarizeQueue } from '../windowActivity.js';

const AT = '2026-12-15T10:00:00.000Z';
const run = (kind: WalkStageRun['kind'], todo: string, extra: Partial<WalkStageRun> = {}): WalkStageRun => ({ kind, quest: 'q', todo, text: `${kind} text`, at: AT, ...extra });

describe('a walk item\'s stages', () => {
    test('WSR-1: names', () => {
        assert.deepEqual([run('group-start', 'g'), run('todo-finished', 't1'), run('group-end', 'g'), run('review', 't2')].map(walkStageLabel),
            ['group start', 'finished: t1', 'group end', 'review: t2']);
    });

    test('WSR-2: the entry file', () => {
        const runs = [
            run('group-start', 'g', { answerText: 'started', answeredAt: AT }),
            run('review', 't1', { role: 'code_reviewer', session: 'reviewer@r1' }),
        ];
        const yaml = walkStageRunsToYaml(runs);
        assert.deepEqual(yaml[0], { kind: 'group-start', quest: 'q', todo: 'g', text: 'group-start text', at: AT, answer: 'started', 'answered-at': AT });
        assert.deepEqual(parseWalkStageRuns(yaml), runs);
        assert.deepEqual(parseWalkStageRuns([{ kind: 'other', quest: 'q', todo: 't', text: '', at: AT }, ...yaml]), runs, 'not a stage: left out');
        assert.equal(parseWalkStageRuns('x'), undefined);
        assert.equal(parseWalkStageRuns([]), undefined);
    });

    test('WSR-3: the answer, progress, labels', () => {
        const runs = [run('group-start', 'g'), run('todo-finished', 't1')];
        const item = { id: 'w', walkStageRuns: runs, lastDispatched: { kind: 'walkStage' as const, walkStageIndex: 1 } };
        assert.equal(resolveAnswerContainer(item), runs[1], 'the stage takes its answer');
        assert.equal(resolveAnswerContainer({ ...item, lastDispatched: { kind: 'walkStage' as const } }), undefined);
        assert.equal(itemHasInFlightProgress({ walkStageRuns: runs }), true, 'the group start sent is progress');
        assert.equal(itemHasInFlightProgress({ walkStageRuns: [] }), false);
        assert.equal(sentStageLabel(item as never), 'Stage — finished: t1');
        assert.equal(itemStage(item as never), 'stage');
    });

    test('WSR-4: RUNS names the stage in flight', () => {
        const walk = { id: 'w', status: 'sending', run: 'r1', originalText: 'walk the group', walkStageRuns: [run('group-start', 'g')], walkStageActive: 0 };
        assert.equal(runActivity('r1', [walk as never], [], false).detail, 'walk the group — group start');
        assert.equal(runActivity('r1', [{ ...walk, walkStageActive: undefined } as never], [], false).detail, 'walk the group');
        const reviewing = {
            id: 'w', status: 'sending', originalText: 'Do s1', session: 'default@r1', transport: 'anthropic',
            walkStageRuns: [run('review', 's1', { session: 'reviewer@r1' })],
            lastDispatched: { kind: 'walkStage', walkStageIndex: 0, transport: 'anthropic', anthropicProfileId: 'p' },
        };
        const sending = summarizeQueue({ items: [reviewing], autoSend: true }).sending!;
        assert.deepEqual([sending.stage, sending.session], ['stage: review: s1', 'reviewer@r1']);
        const main = summarizeQueue({ items: [{ ...reviewing, lastDispatched: { kind: 'main', transport: 'anthropic' } }], autoSend: true }).sending!;
        assert.deepEqual([main.stage, main.session], ['main', 'default@r1']);
    });

    test('WSR-5: the done notification\'s answer', () => {
        const item = {
            answerText: 'b',
            repetitionAnswers: [{ key: 't1', text: 'a', at: '2026-12-15T10:01:00Z' }, { key: 't2', text: 'b', at: '2026-12-15T10:03:00Z' }],
            walkStageRuns: [
                run('group-start', 'g', { answerText: 'started', answeredAt: '2026-12-15T10:00:30Z' }),
                run('todo-finished', 't1', { answerText: 'fin', answeredAt: '2026-12-15T10:02:00Z' }),
                run('group-end', 'g'),
            ],
        };
        assert.equal(itemAnswerText(item), '### group start\n\nstarted\n\n### t1\n\na\n\n### finished: t1\n\nfin\n\n### t2\n\nb');
        assert.equal(itemAnswerText({ answerText: 'b', repetitionAnswers: item.repetitionAnswers }), '### t1\n\na\n\n### t2\n\nb', 'no stages: as before');
    });
});
