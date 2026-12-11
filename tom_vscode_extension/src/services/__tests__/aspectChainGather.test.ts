/* eslint-disable @typescript-eslint/naming-convention -- prefixed guideline keys, todo YAML keys and dotted prompt-fact names */
/**
 * The new guideline levels as a send gathers them (07_cex5; services/aspectChoiceLevels.ts, services/aspectPromptFacts.ts,
 * services/queuedProcessService.ts guidelineContext).
 *
 *   ACG-1 a todo's send: process type, package types (through the listing, a missing package noted), item, release,
 *         group (the release's group: entry before the group's own), todo
 *   ACG-2 a group's own prompt (its start): release and group, no todo and no package level
 *   ACG-3 the prompt facts prompt.processType and prompt.packages exist, '' by default
 *   ACG-4 with a process: the process-type level read from the todo's process stack — the top-level process's entry
 *         for the type running the prompt, the nested one for the aspects it does not name — and the loop member's
 *         group and todo from the level inputs
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import { __setAspectChoiceDepsForTests, gatherAspectChoices, packageTypeLevel } from '../aspectChoiceLevels';
import { promptFacts } from '../aspectPromptFacts';
import { QueuedProcessService, type ProcessTodoRecord } from '../queuedProcessService';
import { selectProcess, validateProcessDefinition, type ProcessDefinition, type ProcessState } from '../../utils/processDefinition';
import { positionToYaml } from '../../utils/processStateYaml';

const LISTED = [
    { name: 'tom_app', language: 'dart', type: 'flutter', natures: ['flutter', 'git'] },
    { name: 'tom_lib', language: 'dart', type: 'dart_package', natures: ['dart_package'] },
];
const TYPE_CHOICES: Record<string, Record<string, string | string[]>> = { flutter: { dart: 'flutter' }, dart_package: { dart: 'packages' } };

function stub(t: { after(fn: () => void): void }): void {
    __setAspectChoiceDepsForTests({
        aiRoot: () => undefined, runChoices: () => undefined, workspaceChoices: () => undefined,
        listedProjects: () => LISTED, packageTypeChoices: (type) => TYPE_CHOICES[type],
    });
    t.after(() => __setAspectChoiceDepsForTests(undefined));
}

describe('the new levels of a send', () => {
    test('ACG-1: a todo\'s send', (t) => {
        stub(t);
        const levels = gatherAspectChoices({
            role: '',
            queued: {
                kind: 'todo', stage: 'group-member', processType: 'todo',
                processGuidelines: { commit: 'none' },
                todoProjects: ['tom_app', 'tom_lib', 'tom_gone'],
                itemGuidelines: { night: 'on' },
                releaseGuidelines: { commit: 'per-group', 'group:docs': 'brief', 'todo:dart': '+flutter' },
                groupGuidelines: { docs: '+long' },
                todoGuidelines: { dart: '+packages' },
            },
        });
        assert.deepEqual(levels.processType, { commit: 'none' });
        assert.deepEqual(levels.packageTypes, { dart: ['+flutter', '+packages'] }, 'the union of the packages\' types');
        assert.deepEqual(levels.item, { night: 'on' });
        assert.deepEqual(levels.release, { commit: 'per-group' });
        assert.deepEqual(levels.group, { docs: ['brief', 'long'] }, 'the release\'s group: entry, the group\'s own added');
        assert.deepEqual(levels.todo, { dart: ['+flutter', '+packages'] });
        const pkg = packageTypeLevel(['tom_app', 'tom_lib', 'tom_gone']);
        assert.deepEqual(pkg.types, ['dart', 'flutter', 'dart_package']);
        assert.deepEqual(pkg.notes, ['package tom_gone not found']);
        assert.equal(pkg.warnings.length, 1, 'flutter and packages meet');
    });

    test('ACG-2: a group\'s own prompt', (t) => {
        stub(t);
        const levels = gatherAspectChoices({
            role: '',
            queued: { kind: 'queue', stage: 'group-start', todoProjects: ['tom_app'], releaseGuidelines: { commit: 'none', 'group:commit': 'per-group', 'todo:x': 'y' }, groupGuidelines: { docs: 'long' }, todoGuidelines: { dart: 'packages' } },
        });
        assert.deepEqual(levels.release, { commit: 'none' });
        assert.deepEqual(levels.group, { commit: 'per-group', docs: 'long' });
        assert.equal(levels.todo, undefined);
        assert.equal(levels.packageTypes, undefined, 'a group names no packages of its own');
    });

    test('ACG-3: the prompt facts', () => {
        const facts = promptFacts({ 'prompt.processType': 'group', 'prompt.packages': 'dart,flutter' });
        assert.equal(facts['prompt.processType'], 'group');
        assert.equal(facts['prompt.packages'], 'dart,flutter');
        assert.equal(promptFacts()['prompt.processType'], '');
        assert.equal(promptFacts()['prompt.packages'], '');
    });

    test('ACG-4: with a process', () => {
        const def = (raw: Record<string, unknown>): ProcessDefinition => validateProcessDefinition(raw).definition!;
        const TODO_MAIN = def({ id: 'todo_main', categories: ['todo-execution'], input: { kind: 'todo' }, guidelines: { todo: { commit: 'per-todo', dart: 'flutter' } }, phases: [{ id: 'a', steps: [{ id: 's1', prompt: 'One.' }] }] });
        const GROUP_MAIN = def({
            id: 'group_main', categories: ['todo-execution'], input: { kind: 'group' }, guidelines: { group: { commit: 'per-group' }, todo: { commit: 'none' } },
            phases: [{ id: 'a', steps: [{ id: 'todos', loop: { over: 'todos', process: 'todo_main' } }] }],
        });
        const defs = new Map([TODO_MAIN, GROUP_MAIN].map((d) => [d.id, d]));
        const level = (d: ProcessDefinition, step: string, extra: Partial<ProcessState> = {}): ProcessState => ({ ...selectProcess(d), phase: 'a', step, substep: '', ...extra });
        const store = new Map<string, ProcessTodoRecord>([
            ['g', { quest: 'q', id: 'g', status: 'group', entries: [{ process: 'group_main', position: positionToYaml([level(GROUP_MAIN, 'todos'), { ...level(TODO_MAIN, 's1'), inputs: { todo: 'q/m1' } }], { queuedBy: 'p1' }) }] }],
            ['h', { quest: 'q', id: 'h', status: 'group', entries: [{ process: 'group_main', position: positionToYaml([level(GROUP_MAIN, 'todos')], { queuedBy: 'p2' }) }] }],
        ]);
        const service = new QueuedProcessService({
            definition: (id) => defs.get(id), definitions: () => defs,
            readTodo: (quest, id) => (quest === 'q' ? store.get(id) : undefined),
            writeEntries: () => undefined, walkOrder: () => undefined, todosWithEntries: () => [], now: () => new Date('2026-12-11T10:00:00Z'),
        });
        assert.deepEqual(service.guidelineContext({ id: 'p1', status: 'sending', run: 'r1', process: { id: 'group_main', todo: 'g' } }, 'q'), {
            processType: 'todo', guidelines: { commit: 'none', dart: 'flutter' }, groupRef: 'q/g', todoRef: 'q/m1',
        }, 'the group process sets the todo type; the nested todo process fills dart');
        assert.deepEqual(service.guidelineContextOfTodo('q', 'h', 'group_main'), { processType: 'group', guidelines: { commit: 'per-group' }, groupRef: 'q/h' });
        assert.equal(service.guidelineContextOfTodo('q', 'nope', 'group_main'), undefined);
    });
});
