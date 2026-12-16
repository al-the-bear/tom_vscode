/**
 * The work type applied to queue items (collab_execution 05_cex3, utils/workTypeItems.ts).
 *
 *   WTI-1 the unit: a TODO item, a GROUP item, a prompt; the category (todo, queued prompt, chat prompt)
 *   WTI-2 not looked up: process items, a running process's items, control items, the extension's own (the informed
 *         session's read-in, compaction and re-seed; not the heartbeat or a what-changed prompt), chat sends,
 *         walks and repeats, prompts with pre-prompts or follow-ups, the default lane
 *   WTI-3 looked up: a todo takes the run's todo work type; a queued group's own `work_type` beats the run's;
 *         a prompt the queued-prompt one, a chat Send the chat-prompt one; none when nothing is set
 *   WTI-4 the pin: taken instead of the lookup; an unfitting pin is invalid
 *   WTI-5 locks: a run following a user-led process skips its prompts' process (the todo work type stays); a release
 *         lane is locked
 *   WTI-6 the header line
 *   WTI-7 the process picker: preselection, the fitting processes per queued kind and mode, not shown when locked,
 *         for a process's item, or with nothing beside the effective one; an agent's pin is a proposal
 *   WTI-8 the group chain: nearest first, breadth first, each once, other quests qualified
 *   WTI-9 a run's work-type line from tomAi_getWorkType's answer
 */

/* eslint-disable @typescript-eslint/naming-convention -- process definition and todo keys */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    fittingForUnit, itemWorkType, itemWorkTypeCategory, itemWorkTypeLine, pinIsProposal, processPickerChoice, workTypeExclusion,
    workTypeGroupChain, workTypeLineView, workTypeUnitOf, type WorkTypeItem,
} from '../workTypeItems';
import type { WorkTypeContext, WorkTypeProcess } from '../workType';

const P = (id: string, categories: string[], kind?: string, modes?: string[]): WorkTypeProcess =>
    ({ id, categories, ...(kind ? { input: { kind } } : {}), ...(modes ? { revisioning_mode: modes } : {}) } as unknown as WorkTypeProcess);
const PROCESSES: WorkTypeProcess[] = [
    P('release_flow', ['todo-execution'], 'release-todo'),
    P('group_flow', ['todo-execution'], 'group'),
    P('todo_flow', ['todo-execution'], 'todo', ['main']),
    P('todo_free', ['todo-execution'], 'todo', ['releasebranch-free']),
    P('prompt_qa', ['queued-prompt-execution'], 'prompt'),
    P('chat_qa', ['chat-prompt-execution'], 'prompt'),
    P('design', ['user-process']),
];
const CTX: WorkTypeContext = { processes: PROCESSES };
const TODO: WorkTypeItem = { status: 'pending', run: 'chg1', repeatCount: 'todo:q/x1_a' };
const GROUP: WorkTypeItem = { status: 'pending', run: 'chg1', repeatCount: 'group:q/g1' };
const PROMPT: WorkTypeItem = { status: 'pending', run: 'chg1', repeatCount: 1 };
const LEVELS = { run: 'chg1', runSettings: { todo: 'todo_flow', queuedPrompt: 'prompt_qa' }, quest: { chatPrompt: 'chat_qa' } };

describe('the work type applied to queue items', () => {
    test('WTI-1: the unit and its category', () => {
        assert.deepEqual(workTypeUnitOf(TODO), { kind: 'todo', quest: 'q', id: 'x1_a' });
        assert.deepEqual(workTypeUnitOf(GROUP), { kind: 'group', quest: 'q', id: 'g1' });
        assert.deepEqual(workTypeUnitOf(PROMPT), { kind: 'prompt' });
        assert.equal(itemWorkTypeCategory(TODO), 'todo');
        assert.equal(itemWorkTypeCategory(GROUP), 'todo');
        assert.equal(itemWorkTypeCategory(PROMPT), 'queuedPrompt');
        assert.equal(itemWorkTypeCategory({ ...PROMPT, workTypeCategory: 'chatPrompt' }), 'chatPrompt');
    });

    test('WTI-2: the items whose work type is not looked up', () => {
        const cases: Array<[WorkTypeItem, RegExp]> = [
            [{ ...TODO, process: { id: 'p', todo: 'q/x' } }, /process item/],
            [{ ...PROMPT, processChild: { item: 'i', position: 'a' } }, /running process/],
            [{ ...PROMPT, processRun: { run: 'chg1' } }, /running process/],
            [{ ...PROMPT, processItem: true }, /running process/],
            [{ ...PROMPT, control: { kind: 'notify' } }, /control/],
            [{ ...PROMPT, processMove: { to: 'x' } }, /control/],
            [{ ...PROMPT, keeperKind: 'read-in' }, /extension/],
            [{ ...PROMPT, keeperKind: 'compaction' }, /extension/],
            [{ ...PROMPT, keeperKind: 'reseed' }, /extension/],
            [{ ...PROMPT, notificationOf: 'i1' }, /extension/],
            [{ ...PROMPT, status: 'chat' }, /chat send/],
            [{ ...PROMPT, repeatCount: 'x1_*' }, /walk/],
            [{ ...PROMPT, repeatCount: 3 }, /repeated/],
            [{ ...PROMPT, prePrompts: [{}] }, /pre-prompts/],
            [{ ...PROMPT, inProcessSlot: true }, /slot/],
            [{ ...PROMPT, run: 'default' }, /default lane/],
            [{ ...TODO, run: undefined }, /default lane/],
        ];
        for (const [item, why] of cases) {
            assert.match(workTypeExclusion(item) ?? '', why, JSON.stringify(item));
            assert.equal(itemWorkType(item, LEVELS, CTX).applies, false);
        }
        assert.equal(workTypeExclusion(TODO), undefined);
        // The heartbeat and the what-changed prompts run through the quest-keeper lane's work type (09_cex3).
        assert.equal(workTypeExclusion({ ...PROMPT, keeperKind: 'heartbeat' }), undefined);
        assert.equal(workTypeExclusion({ ...PROMPT, keeperKind: 'what-changed' }), undefined);
        assert.equal(workTypeExclusion({ ...PROMPT, repeatCount: '1' }), undefined, 'a repeat count of one is no repeat');
    });

    test('WTI-3: each lookup path, and a group\'s work_type beating the run\'s', () => {
        assert.deepEqual(itemWorkType(TODO, LEVELS, CTX), { applies: true, category: 'todo', value: 'todo_flow', source: 'run' });
        const group = itemWorkType(GROUP, LEVELS, { ...CTX, groupChain: [{ id: 'g1', work_type: 'group_flow' }] });
        assert.deepEqual(group, { applies: true, category: 'todo', value: 'group_flow', source: 'group', group: 'g1' });
        assert.deepEqual(itemWorkType(PROMPT, LEVELS, CTX), { applies: true, category: 'queuedPrompt', value: 'prompt_qa', source: 'run' });
        assert.deepEqual(itemWorkType({ ...PROMPT, workTypeCategory: 'chatPrompt' }, LEVELS, CTX), { applies: true, category: 'chatPrompt', value: 'chat_qa', source: 'quest' });
        assert.equal(itemWorkType(PROMPT, { run: 'chg1' }, CTX).value, 'none', 'nothing set: none');
        // A group chain only counts for todos.
        assert.equal(itemWorkType(PROMPT, LEVELS, { ...CTX, groupChain: [{ id: 'g1', work_type: 'group_flow' }] }).value, 'prompt_qa');
    });

    test('WTI-4: the pin', () => {
        assert.deepEqual(itemWorkType({ ...TODO, workType: 'group_flow' }, LEVELS, CTX), { applies: true, category: 'todo', value: 'group_flow', source: 'pin' });
        assert.equal(itemWorkType({ ...PROMPT, workType: 'none' }, LEVELS, CTX).value, 'none');
        const wrong = itemWorkType({ ...PROMPT, workType: 'todo_flow' }, LEVELS, CTX);
        assert.equal(wrong.source, 'pin');
        assert.ok(wrong.invalid, 'a todo process pinned on a prompt does not fit');
        assert.ok(itemWorkType({ ...TODO, workType: 'gone' }, LEVELS, CTX).invalid, 'a missing process');
    });

    test('WTI-5: the locks', () => {
        const userLed = { ...CTX, laneProcesses: ['design'] };
        const prompt = itemWorkType(PROMPT, LEVELS, userLed);
        assert.equal(prompt.value, 'none');
        assert.equal(prompt.skippedByLock, true);
        assert.ok(prompt.locked);
        assert.equal(itemWorkType(TODO, LEVELS, userLed).value, 'todo_flow', 'the todo work type is not skipped');
        const release = itemWorkType({ ...TODO, run: 'rel-app-1.2.0' }, { ...LEVELS, run: 'rel-app-1.2.0' }, CTX);
        assert.ok(release.locked, 'a release lane is locked');
        assert.notEqual(release.skippedByLock, true);
    });

    test('WTI-6: the header line', () => {
        assert.equal(itemWorkTypeLine(itemWorkType(TODO, LEVELS, CTX)), 'work type: todo_flow (run)');
        assert.equal(itemWorkTypeLine(itemWorkType(GROUP, LEVELS, { ...CTX, groupChain: [{ id: 'g1', work_type: 'group_flow' }] })), 'work type: group_flow (group g1)');
        assert.match(itemWorkTypeLine(itemWorkType(PROMPT, LEVELS, { ...CTX, laneProcesses: ['design'] })), /skipped: the run follows a user-led process/);
        assert.match(itemWorkTypeLine(itemWorkType({ ...TODO, workType: 'gone' }, LEVELS, CTX)), /^work type: gone \(pin\) — /);
        assert.equal(itemWorkTypeLine(itemWorkType({ ...TODO, run: 'default' }, LEVELS, CTX)), '');
    });

    test('WTI-7: the process picker', () => {
        assert.deepEqual(fittingForUnit({ kind: 'todo' }, CTX).sort(), ['group_flow', 'todo_flow', 'todo_free'], 'a group process fits a single todo too');
        assert.deepEqual(fittingForUnit({ kind: 'group' }, CTX), ['group_flow']);
        assert.deepEqual(fittingForUnit({ kind: 'release-todo' }, CTX), ['release_flow']);
        assert.deepEqual(fittingForUnit({ kind: 'todo', mode: 'main' }, CTX).sort(), ['group_flow', 'todo_flow'], 'the mode leaves out todo_free');
        const shown = processPickerChoice({ kind: 'todo' }, LEVELS, CTX);
        assert.equal(shown.show, true);
        assert.equal(shown.preselected, 'todo_flow');
        assert.equal(processPickerChoice({ kind: 'todo' }, { ...LEVELS, run: 'rel-app-1.0.0' }, CTX).show, false, 'locked');
        assert.equal(processPickerChoice({ kind: 'todo' }, LEVELS, CTX, { fromProcess: true }).show, false, 'an item of a process');
        const only = processPickerChoice({ kind: 'release-todo' }, { run: 'chg1', runSettings: { todo: 'release_flow' } }, CTX);
        assert.equal(only.show, false, 'nothing beside the effective one');
        assert.equal(pinIsProposal(TODO, 'group_flow', 'todo_flow'), true);
        assert.equal(pinIsProposal(TODO, 'todo_flow', 'todo_flow'), false);
        assert.equal(pinIsProposal(PROMPT, 'prompt_qa', 'none'), false, 'a prompt pin is no proposal');
    });

    test('WTI-8: the group chain', () => {
        const todos: Record<string, { work_type?: string; partOf: string[] }> = {
            'q/x1': { partOf: ['g1', 'other/h1'] },
            'q/g1': { work_type: 'group_flow', partOf: ['g0'] },
            'other/h1': { partOf: [] },
            'q/g0': { work_type: 'release_flow', partOf: ['g1'] },
        };
        const chain = workTypeGroupChain({ quest: 'q', id: 'x1' }, (q, id) => todos[`${q}/${id}`]);
        assert.deepEqual(chain, [
            { id: 'x1' }, { id: 'g1', work_type: 'group_flow' }, { id: 'other/h1' }, { id: 'g0', work_type: 'release_flow' },
        ]);
    });

    test('WTI-9: a run\'s work-type line', () => {
        const line = workTypeLineView('chg1', {
            effective: {
                todo: { value: 'group_flow', source: 'group', group: 'g1' },
                queuedPrompt: { value: 'prompt_qa', source: 'run' },
                chatPrompt: { value: 'gone', source: 'quest', invalid: 'no process gone' },
            },
            locked: 'a release lane',
        });
        assert.deepEqual(line, {
            run: 'chg1', locked: 'a release lane', fields: [
                { category: 'todo', label: 'Todo', value: 'group_flow', source: 'group g1' },
                { category: 'queuedPrompt', label: 'Queued prompt', value: 'prompt_qa', source: 'run' },
                { category: 'chatPrompt', label: 'Chat prompt', value: 'gone', source: 'quest', invalid: 'no process gone' },
            ],
        });
        assert.match(workTypeLineView('default', { effective: {} }).note ?? '', /runs no process/, 'the default lane\'s note');
    });
});
