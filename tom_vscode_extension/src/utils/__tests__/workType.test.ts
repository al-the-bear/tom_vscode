/**
 * The work type (collab_execution 05_cex1, utils/workType.ts) and its run setting (utils/runQueueSettings.ts).
 *
 *   WT-1 resolving: the run over the quest, the built-in `none`, each source
 *   WT-2 a queued group: its own `work_type`, else the nearest group up its chain, over the run's todo work type
 *   WT-3 invalid: a missing process, another category, a todo process that is no release-todo, group or todo process,
 *        a process whose modes leave out the quest's mode (no mode: every process fits)
 *   WT-4 locked: a release run; a run following a user-led process; a plain run not
 *   WT-5 the runs' predefined category: planning, quest-keeper, quest-master; release-master for a release run's
 *        prompts; a standard run's queued prompts take only their category; the standard runs' creation values
 *   WT-6 the fitting processes, and the todo processes by input
 *   WT-7 the mode change: the unfitting values of each level
 *   WT-8 the run setting: read and written as `work-type`, not copied by Make default, no start value (no workspace
 *        level)
 */

/* eslint-disable @typescript-eslint/naming-convention -- process definition, todo and settings-file keys */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    fittingTodoProcesses, fittingWorkTypes, normalizeWorkTypeSettings, processCategoryFor, resolveWorkType, runPromptCategory,
    standardRunWorkType, workTypeInvalid, workTypeLock, workTypesUnfittingMode, type WorkTypeContext, type WorkTypeProcess,
} from '../workType';
import { BUILTIN_RUN_QUEUE_SETTINGS, DEFAULT_SETTING_FIELDS, applyRunQueueKeys, readRunQueueSettings, runQueueSettingsToKeys } from '../runQueueSettings';

const P = (id: string, categories: string[], kind?: string, modes?: string[]): WorkTypeProcess =>
    ({ id, categories, ...(kind ? { input: { kind } } : {}), ...(modes ? { revisioning_mode: modes } : {}) } as unknown as WorkTypeProcess);
const PROCESSES: WorkTypeProcess[] = [
    P('release_flow', ['todo-execution'], 'release-todo'),
    P('group_flow', ['todo-execution'], 'group'),
    P('todo_flow', ['todo-execution'], 'todo', ['main']),
    P('todo_prompt', ['todo-execution']),
    P('queued', ['queued-prompt-execution']),
    P('chat', ['chat-prompt-execution']),
    P('planning', ['planning']),
    P('release-master', ['release-master']),
    P('design', ['user-process']),
];
const CTX: WorkTypeContext = { processes: PROCESSES };

describe('the work type', () => {
    test('WOTY-1: run over quest, the built-in none', () => {
        const levels = { run: 'chg1', runSettings: { todo: 'todo_flow' }, quest: { todo: 'group_flow', queuedPrompt: 'queued' } };
        assert.deepEqual(resolveWorkType(levels, 'todo', CTX), { value: 'todo_flow', source: 'run' });
        assert.deepEqual(resolveWorkType(levels, 'queuedPrompt', CTX), { value: 'queued', source: 'quest' });
        assert.deepEqual(resolveWorkType(levels, 'chatPrompt', CTX), { value: 'none', source: 'built-in' });
        assert.deepEqual(resolveWorkType({ run: 'chg1', runSettings: { chatPrompt: 'none' }, quest: { chatPrompt: 'chat' } }, 'chatPrompt', CTX), { value: 'none', source: 'run' }, 'none set on the run wins');
    });

    test('WOTY-2: a queued group up its chain', () => {
        const levels = { run: 'chg1', runSettings: { todo: 'todo_flow' } };
        const chain = [{ id: 'g2' }, { id: 'g1', work_type: 'group_flow' }, { id: 'g0', work_type: 'release_flow' }];
        assert.deepEqual(resolveWorkType(levels, 'todo', { ...CTX, groupChain: chain }), { value: 'group_flow', source: 'group', group: 'g1' }, 'the nearest group that sets one');
        assert.deepEqual(resolveWorkType(levels, 'todo', { ...CTX, groupChain: [{ id: 'g2', work_type: 'none' }, ...chain] }), { value: 'none', source: 'group', group: 'g2' }, 'the group\'s own');
        assert.equal(resolveWorkType(levels, 'todo', { ...CTX, groupChain: [{ id: 'g2' }] }).source, 'run', 'no group sets one');
        assert.equal(resolveWorkType(levels, 'queuedPrompt', { ...CTX, groupChain: chain }).source, 'built-in', 'only the todo category');
    });

    test('WOTY-3: invalid', () => {
        assert.match(workTypeInvalid('gone', 'todo', 'chg1', CTX)!, /no process "gone"/);
        assert.match(workTypeInvalid('queued', 'todo', 'chg1', CTX)!, /is no todo-execution process \(its categories: queued-prompt-execution\)/);
        assert.match(workTypeInvalid('todo_prompt', 'todo', 'chg1', CTX)!, /is no release-todo, group or todo process \(its input: prompt\)/);
        for (const ok of ['release_flow', 'group_flow', 'todo_flow', 'none']) { assert.equal(workTypeInvalid(ok, 'todo', 'chg1', CTX), undefined, ok); }
        assert.equal(workTypeInvalid('todo_flow', 'todo', 'chg1', { ...CTX, questMode: 'main' }), undefined);
        assert.match(workTypeInvalid('todo_flow', 'todo', 'chg1', { ...CTX, questMode: 'releasebranch-strict' })!, /runs in the revisioning modes main, not in the quest's releasebranch-strict/);
        assert.equal(workTypeInvalid('group_flow', 'todo', 'chg1', { ...CTX, questMode: 'releasebranch-strict' }), undefined, 'no modes declared: fits every mode');
        const r = resolveWorkType({ run: 'chg1', runSettings: { todo: 'todo_prompt' } }, 'todo', CTX);
        assert.deepEqual([r.value, r.source, /no release-todo, group or todo process/.test(r.invalid ?? '')], ['todo_prompt', 'run', true], 'answered, marked invalid');
    });

    test('WOTY-4: locked', () => {
        assert.match(workTypeLock('rel-tom_uam-1_0_0', CTX)!, /set by its release start and kept for the release's life/);
        assert.match(workTypeLock('chg1', { ...CTX, laneProcesses: ['todo_flow', 'design'] })!, /follows the user-led process design/);
        assert.equal(workTypeLock('chg1', { ...CTX, laneProcesses: ['todo_flow'] }), undefined);
        const r = resolveWorkType({ run: 'rel-tom_uam-1_0_0', runSettings: { todo: 'release_flow' } }, 'todo', CTX);
        assert.deepEqual([r.value, !!r.locked], ['release_flow', true], 'a release run: its release-todo process, locked');
    });

    test('WOTY-5: the runs\' categories', () => {
        assert.deepEqual(['planning', 'quest-keeper', 'quest-master', 'rel-web-1_0_0', 'default', 'chg1'].map(runPromptCategory),
            ['planning', 'quest-keeper', 'quest-master', 'release-master', undefined, undefined]);
        assert.deepEqual([processCategoryFor('todo', 'planning'), processCategoryFor('queuedPrompt', 'planning'), processCategoryFor('queuedPrompt', 'chg1'), processCategoryFor('chatPrompt', 'planning')],
            ['todo-execution', 'planning', 'queued-prompt-execution', 'chat-prompt-execution']);
        assert.equal(workTypeInvalid('planning', 'queuedPrompt', 'planning', CTX), undefined);
        assert.match(workTypeInvalid('queued', 'queuedPrompt', 'planning', CTX)!, /is no planning process/, 'a standard run takes only its category');
        assert.equal(workTypeInvalid('release-master', 'queuedPrompt', 'rel-web-1_0_0', CTX), undefined);
        assert.deepEqual(fittingWorkTypes('queuedPrompt', 'planning', CTX), ['planning']);
        assert.deepEqual(standardRunWorkType('planning', (c) => (c === 'planning' ? 'planning' : undefined)), { todo: 'none', queuedPrompt: 'planning', chatPrompt: 'none' });
        assert.deepEqual(standardRunWorkType('quest-keeper', () => undefined), { todo: 'none', queuedPrompt: 'none', chatPrompt: 'none' });
    });

    test('WOTY-6: the fitting processes', () => {
        assert.deepEqual(fittingWorkTypes('todo', 'chg1', CTX), ['group_flow', 'release_flow', 'todo_flow']);
        assert.deepEqual(fittingTodoProcesses(CTX), { releaseTodo: ['release_flow'], group: ['group_flow'], todo: ['todo_flow'] });
        assert.deepEqual(fittingTodoProcesses({ ...CTX, questMode: 'releasebranch-free' }).todo, [], 'the mode leaves it out');
        assert.deepEqual(fittingWorkTypes('chatPrompt', undefined, CTX), ['chat']);
    });

    test('WOTY-7: the mode change', () => {
        const unfitting = workTypesUnfittingMode([{ run: 'chg1', workType: { todo: 'todo_flow', queuedPrompt: 'queued' } }, { run: 'chg2' }], { todo: 'todo_flow' }, 'releasebranch-strict', PROCESSES);
        assert.deepEqual(unfitting.map((u) => [u.level, u.run ?? null, u.category, u.value]), [['run', 'chg1', 'todo', 'todo_flow'], ['quest', null, 'todo', 'todo_flow']]);
        assert.deepEqual(workTypesUnfittingMode([], { todo: 'todo_flow' }, 'main', PROCESSES), []);
    });

    test('WOTY-8: the run setting', () => {
        assert.deepEqual(normalizeWorkTypeSettings({ todo: ' todo_flow ', queuedPrompt: '', other: 'x', chatPrompt: 3 }), { todo: 'todo_flow' });
        assert.equal(normalizeWorkTypeSettings({}), undefined);
        const s = applyRunQueueKeys(BUILTIN_RUN_QUEUE_SETTINGS, { 'work-type': { todo: 'group_flow', chatPrompt: 'none' } });
        assert.deepEqual(s.workType, { todo: 'group_flow', chatPrompt: 'none' });
        assert.deepEqual(runQueueSettingsToKeys(s)['work-type'], { todo: 'group_flow', chatPrompt: 'none' });
        assert.deepEqual(runQueueSettingsToKeys(BUILTIN_RUN_QUEUE_SETTINGS)['work-type'], {}, 'unset: an empty map');
        assert.equal(applyRunQueueKeys(s, { 'work-type': '' }).workType, undefined, '"" clears it');
        assert.equal(DEFAULT_SETTING_FIELDS.includes('workType'), false, 'not copied by Make default');
        const stored = readRunQueueSettings({ 'work-type': { todo: 'todo_flow' }, runs: { chg1: { 'work-type': { todo: 'group_flow' } }, chg2: {} } });
        assert.equal(stored.start.workType, undefined, 'no workspace level: a top-level value is no start value');
        assert.deepEqual([stored.runs.get('chg1')?.workType, stored.runs.get('chg2')?.workType], [{ todo: 'group_flow' }, undefined]);
    });
});
