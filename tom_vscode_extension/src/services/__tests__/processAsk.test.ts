/**
 * The automatic ask of a queued process (collab_execution 05_cex4, src/services/processAsk.ts).
 *
 *   PASK-1 the ask: a title naming the process, the todo and the item; the decision's message and detail as its one
 *          question; an `answer` choice per option, nothing selected or prefilled, no prompts beside Send answers
 *   PASK-2 the answer: a click takes its option's label, a user step's option is `confirm`; Send answers with a
 *          chosen option takes it; words without an option, an unknown choice and an empty answer take nothing
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { PROCESS_ASK_TOOL, processAskChoice, processAskInput } from '../processAsk';

const ITEM = { id: 'i1', process: { id: 'review_flow', todo: 'q/t1' } };
const DECISION = { message: 'Is the work good enough?', detail: 'Check the tests.', options: [{ label: 'Gate passed', kind: 'gate-passed' }, { label: 'Gate failed', kind: 'gate-failed' }] };

describe('the automatic ask of a queued process', () => {
    test('PASK-1: the ask', () => {
        const input = processAskInput(ITEM, DECISION);
        assert.equal(PROCESS_ASK_TOOL, 'process-ask');
        assert.equal(input.title, 'Queued process review_flow on q/t1 (item i1) waits for you');
        assert.deepEqual(input.questions, ['Is the work good enough?\n\nCheck the tests.']);
        assert.deepEqual(input.choices, [
            { id: 'option-1', label: 'Gate passed', kind: 'answer', question: 1 },
            { id: 'option-2', label: 'Gate failed', kind: 'answer', question: 1 },
        ]);
        assert.equal((input as unknown as Record<string, unknown>).prompts, undefined);
        assert.deepEqual(processAskInput(ITEM, { ...DECISION, detail: ' ' }).questions, ['Is the work good enough?']);
    });

    test('PASK-2: the answer', () => {
        const input = processAskInput(ITEM, DECISION);
        assert.equal(processAskChoice(input, DECISION, 'The user clicked the choice "Gate failed" (id option-2, answer).'), 'Gate failed');
        assert.equal(processAskChoice(input, DECISION, 'The answers, numbered like the questions:\n1. chose "Gate passed" (id option-1) and wrote: fine'), 'Gate passed');
        assert.equal(processAskChoice(input, DECISION, 'The answers, numbered like the questions:\n1. not sure'), undefined);
        assert.equal(processAskChoice(input, DECISION, 'The user clicked the choice "x" (id option-9, answer).'), undefined);
        assert.equal(processAskChoice(input, DECISION, ''), undefined);
        const user = { message: 'Confirm the release notes.', options: [{ label: 'Done', kind: 'confirm' }] };
        assert.equal(processAskChoice(processAskInput(ITEM, user), user, 'The user clicked the choice "Done" (id option-1, answer).'), 'confirm');
    });
});
