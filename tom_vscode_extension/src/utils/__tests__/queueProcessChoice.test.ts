/**
 * The process a queued todo, group or walk runs with (release_cycles 02b_rcy4, src/utils/queueProcessChoice.ts); the
 * picker itself is tested with the queue (src/tools/__tests__/queueProcessChoice.queue.test.ts).
 *
 *   QPCHOICE-1 the unit of a repeat count; the choice of a tool argument and of a pin; the pin of a choice
 *   QPCHOICE-2 the preselection chain: the todo's own work_type, else the nearest group up its chain, else the lane's,
 *              else the quest's; a walk the lane's
 *   QPCHOICE-3 the picker: none and the work type first, the processes whose input fits in a section per category,
 *              a process in progress on the todo in this lane preselected as continue; Remember for a todo and a group
 *   QPCHOICE-4 each refusal: the default lane, an unknown process, an input that does not fit, a release lane's
 *              locked work type, a process in progress in another lane; none is never refused
 *   QPCHOICE-5 a walk: the process each walked todo starts (explicit, its own work type, none); the header line
 */

/* eslint-disable @typescript-eslint/naming-convention -- process definition and todo keys */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    choiceOfArgument, choiceOfPin, choicePin, processChoiceRefusal, processPickerModel, queuedUnitOf, walkProcessLine, walkTodoProcess,
} from '../queueProcessChoice';
import type { WorkTypeContext, WorkTypeProcess } from '../workType';

const P = (id: string, categories: string[], kind?: string): WorkTypeProcess =>
    ({ id, categories, ...(kind ? { input: { kind } } : {}) } as unknown as WorkTypeProcess);
const PROCESSES = [
    P('release_flow', ['todo-execution'], 'release-todo'), P('group_flow', ['todo-execution'], 'group'),
    P('todo_flow', ['todo-execution'], 'todo'), P('todo_alt', ['todo-execution', 'planning'], 'todo'), P('prompt_qa', ['queued-prompt-execution'], 'prompt'),
];
const CTX: WorkTypeContext = { processes: PROCESSES };
const TODO = { kind: 'todo' as const, quest: 'q', id: 't1' };
const LEVELS = { run: 'chg1', runSettings: { todo: 'todo_flow' }, quest: { todo: 'group_flow' } };

describe('the process of a queued todo, group or walk', () => {
    test('QPCHOICE-1: units and choices', () => {
        assert.deepEqual(queuedUnitOf('todo:q/t1'), TODO);
        assert.deepEqual(queuedUnitOf('group:q/g1'), { kind: 'group', quest: 'q', id: 'g1' });
        assert.deepEqual(queuedUnitOf('w*'), { kind: 'walk', prefix: 'w' });
        assert.equal(queuedUnitOf(3), undefined);
        assert.deepEqual(choiceOfArgument(undefined), { choice: 'workType' });
        assert.deepEqual(choiceOfArgument(' '), { choice: 'workType' });
        assert.deepEqual(choiceOfArgument('none'), { choice: 'none' });
        assert.deepEqual(choiceOfArgument('todo_flow'), { choice: 'explicit', process: 'todo_flow' });
        assert.deepEqual([choiceOfPin(undefined), choiceOfPin('none'), choiceOfPin('x')], ['workType', 'none', 'explicit']);
        assert.deepEqual([choicePin('none'), choicePin('workType', 'x'), choicePin('explicit', 'x')], ['none', undefined, 'x']);
    });

    test('QPCHOICE-2: the preselection chain', () => {
        const model = (groupChain: Array<{ id: string; work_type?: string }>, levels: object = LEVELS) =>
            processPickerModel({ unit: TODO, todo: { id: 't1', status: 'not-started' }, levels, ctx: { ...CTX, groupChain } });
        assert.deepEqual(model([{ id: 't1', work_type: 'todo_alt' }, { id: 'g1', work_type: 'group_flow' }]).workType, { value: 'todo_alt', source: 'group', group: 't1' }, 'the todo\'s own');
        assert.deepEqual(model([{ id: 't1' }, { id: 'g1', work_type: 'group_flow' }]).workType, { value: 'group_flow', source: 'group', group: 'g1' }, 'the nearest group');
        assert.deepEqual(model([{ id: 't1' }]).workType, { value: 'todo_flow', source: 'run' }, 'the lane');
        assert.deepEqual(model([], { run: 'chg1', quest: { todo: 'group_flow' } }).workType, { value: 'group_flow', source: 'quest' }, 'the quest');
        const walk = processPickerModel({ unit: { kind: 'walk', prefix: 'w' }, levels: LEVELS, ctx: { ...CTX, groupChain: [{ id: 'x', work_type: 'todo_alt' }] } });
        assert.equal(walk.workType.value, 'todo_flow', 'a walk: the lane (each todo looks its own up when reached)');
        assert.equal(walk.remember, false);
        assert.equal(model([]).preselected, 'workType');
    });

    test('QPCHOICE-3: the picker', () => {
        const m = processPickerModel({ unit: TODO, todo: { id: 't1', status: 'in-progress', processes: [{ process: 'todo_alt', run: 'chg1' }] }, levels: LEVELS, ctx: CTX });
        assert.deepEqual(m.entries.map((e) => e.key), ['none', 'workType', 'continue:todo_alt', 'explicit:todo-execution:group_flow', 'explicit:todo-execution:todo_flow'],
            'a todo: todo and group processes, by category; the one in progress as continue, not again');
        assert.equal(m.preselected, 'continue:todo_alt');
        assert.equal(m.entries[2].continues, true);
        assert.equal(m.remember, true);
        const other = processPickerModel({ unit: TODO, todo: { id: 't1', status: 'in-progress', processes: [{ process: 'todo_alt', run: 'chg2' }] }, levels: LEVELS, ctx: CTX });
        assert.equal(other.preselected, 'workType', 'in progress in another lane: not continued here');
        const group = processPickerModel({ unit: { kind: 'group', quest: 'q', id: 'g1' }, todo: { id: 'g1', status: 'group' }, levels: LEVELS, ctx: CTX });
        assert.deepEqual(group.entries.filter((e) => e.section).map((e) => e.process), ['group_flow']);
        const release = processPickerModel({ unit: TODO, todo: { id: 'r1', status: 'group', groupKind: 'release_phase' }, levels: LEVELS, ctx: CTX });
        assert.deepEqual(release.entries.filter((e) => e.section).map((e) => e.process), ['release_flow']);
        const planning = processPickerModel({ unit: TODO, todo: { id: 't1', status: 'not-started' }, levels: LEVELS, ctx: CTX });
        assert.deepEqual(planning.entries.filter((e) => e.section).map((e) => `${e.section}:${e.process}`),
            ['todo-execution:group_flow', 'todo-execution:todo_alt', 'todo-execution:todo_flow', 'planning:todo_alt'], 'a process with two categories in each');
    });

    test('QPCHOICE-4: the refusals', () => {
        const base = { unit: TODO, run: 'chg1', processes: PROCESSES, todo: { id: 't1', status: 'not-started' } };
        assert.equal(processChoiceRefusal({ ...base, process: 'none', run: 'default' }), undefined);
        assert.equal(processChoiceRefusal({ ...base, process: 'todo_flow', run: 'default' })?.code, 'defaultLaneNoProcess');
        assert.equal(processChoiceRefusal({ ...base, process: 'gone' })?.code, 'unknownProcess');
        assert.equal(processChoiceRefusal({ ...base, process: 'prompt_qa' })?.code, 'processInputMismatch');
        assert.equal(processChoiceRefusal({ ...base, process: 'release_flow' })?.code, 'processInputMismatch');
        assert.equal(processChoiceRefusal({ ...base, unit: { kind: 'group', quest: 'q', id: 'g1' }, todo: { id: 'g1', status: 'group' }, process: 'todo_flow' })?.code, 'processInputMismatch');
        assert.equal(processChoiceRefusal({ ...base, process: 'group_flow' }), undefined, 'a group process on a single todo (its wrapper)');
        assert.equal(processChoiceRefusal({ ...base, unit: { kind: 'walk', prefix: 'w' }, todo: undefined, process: 'group_flow' }), undefined);
        assert.equal(processChoiceRefusal({ ...base, run: 'rel-app-1_2_0', effective: 'todo_flow', process: 'todo_alt' })?.code, 'workTypeLocked');
        assert.equal(processChoiceRefusal({ ...base, run: 'rel-app-1_2_0', effective: 'todo_flow', process: 'todo_flow' }), undefined);
        assert.equal(processChoiceRefusal({ ...base, run: 'rel-app-1_2_0', process: 'todo_flow' })?.code, 'workTypeLocked', 'another quest\'s release lane');
        const running = { id: 't1', status: 'in-progress', processes: [{ process: 'todo_flow', run: 'chg2' }] };
        const r = processChoiceRefusal({ ...base, todo: running, process: 'todo_flow' });
        assert.equal(r?.code, 'processInOtherLane');
        assert.match(r!.error, /lane chg2/);
        assert.equal(processChoiceRefusal({ ...base, todo: running, process: 'todo_flow', run: 'chg2' }), undefined, 'continued in its lane');
        assert.equal(processChoiceRefusal({ ...base, todo: { ...running, processes: [{ process: 'todo_flow', run: 'chg2', status: 'completed' }] }, process: 'todo_flow' }), undefined, 'a finished one does not count');
    });

    test('QPCHOICE-5: a walk', () => {
        const resolve = () => ({ value: 'todo_alt', source: 'group' as const, group: 'w1' });
        assert.equal(walkTodoProcess({ repeatCount: 'w*', processChoice: 'explicit', workType: 'todo_flow' }, resolve), 'todo_flow');
        assert.equal(walkTodoProcess({ repeatCount: 'w*', processChoice: 'workType' }, resolve), 'todo_alt');
        assert.equal(walkTodoProcess({ repeatCount: 'w*', processChoice: 'workType' }, () => ({ value: 'none', source: 'built-in' as const })), undefined);
        assert.equal(walkTodoProcess({ repeatCount: 'w*', processChoice: 'none', workType: 'none' }, resolve), undefined);
        assert.equal(walkTodoProcess({ repeatCount: 'w*' }, resolve), undefined, 'no choice stored: as before');
        assert.equal(walkTodoProcess({ repeatCount: 'todo:q/t1', processChoice: 'explicit', workType: 'todo_flow' }, resolve), undefined, 'not a walk');
        assert.equal(walkProcessLine({ repeatCount: 'w*', processChoice: 'explicit', workType: 'todo_flow' }), 'process: todo_flow on each walked todo (explicit)');
        assert.equal(walkProcessLine({ repeatCount: 'w*', processChoice: 'workType' }), 'process: each walked todo\'s work type');
        assert.equal(walkProcessLine({ repeatCount: 'w*', processChoice: 'none' }), 'process: none (a plain walk)');
        assert.equal(walkProcessLine({ repeatCount: 'todo:q/t1', processChoice: 'none' }), undefined);
    });
});
