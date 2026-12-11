/* eslint-disable @typescript-eslint/naming-convention -- prefixed guideline keys, todo YAML keys and dotted prompt-fact names */
/**
 * The guideline levels along the chain (07_cex5; utils/aspectChainLevels.ts, utils/aspectGuidelines.ts). Pure.
 *
 *   ACL-1 the resolution with each new level: process type, package types, release and group in their order
 *   ACL-2 the chain's maps: prefixed keys applied at the lower level before its own entry; what each scope gets
 *   ACL-3 the process-type level: the bottom process's entry first, a nested one only for aspects not named
 *   ACL-4 the package-types level: the union, a choice once, a remove only when no type names a choice, the warning
 *         only when no single type chose every choice sent
 *   ACL-5 the forms top-down and the alternatives warning: +choice adds (warned), a plain choice replaces, remove
 *   ACL-6 the chain found without a process: a GROUP walk inside a release todo through a pointer; the group holding a
 *         todo; a release walked as a group is the release
 *   ACL-7 the prefixed keys a holder may set; guidelines_text in order per scope
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as YAML from 'yaml';

import {
    chainGuidelinesText, chainKeyProblem, chainLevels, chainScopeOf, chainSourceOf, combineChoices, groupHolding, guidelineProcessTypeOf,
    packageTypesLevel, parseChainKey, processTypeLevel, projectPackageTypes,
} from '../aspectChainLevels.js';
import { ASPECT_LEVELS, aspectMeetingText, resolveAspects, type AspectSection } from '../aspectGuidelines.js';
import { memoryTodoSource, TodoResolver } from '../todoResolver.js';

const aspect = (id: string, choices: string[], defaultOption?: string): AspectSection => ({
    id, name: id, label: id, placement: 'system', ...(defaultOption ? { defaultOption } : {}), options: choices.map((name) => ({ name, text: `${id}:${name}` })),
});
const COMMIT = aspect('commit', ['per-todo', 'per-group', 'none'], 'per-todo');
const DART = aspect('dart', ['packages', 'flutter']);

describe('the guideline levels along the chain', () => {
    test('ACL-1: the resolution with each new level', () => {
        assert.deepEqual([...ASPECT_LEVELS].slice(6), ['role', 'processType', 'packageTypes', 'item', 'release', 'group', 'todo']);
        const one = (levels: Parameters<typeof resolveAspects>[1]) => resolveAspects([COMMIT], levels).sections[0];
        assert.deepEqual([one({ processType: { commit: 'none' } }).option, one({ processType: { commit: 'none' } }).from], ['none', 'processType']);
        assert.equal(one({ role: { commit: 'none' }, processType: { commit: 'per-group' } }).option, 'per-group', 'process type over role');
        assert.equal(one({ processType: { commit: 'none' }, packageTypes: { commit: 'per-group' } }).option, 'per-group', 'package types over process type');
        assert.equal(one({ packageTypes: { commit: 'none' }, item: { commit: 'per-group' } }).option, 'per-group', 'item over package types');
        assert.equal(one({ item: { commit: 'none' }, release: { commit: 'per-group' } }).from, 'release', 'release over item');
        assert.equal(one({ release: { commit: 'none' }, group: { commit: 'per-group' } }).from, 'group', 'group over release');
        assert.equal(one({ group: { commit: 'none' }, todo: { commit: 'remove' } }).removed, true, 'todo over group');
    });

    test('ACL-2: the chain\'s maps', () => {
        assert.deepEqual(parseChainKey('group:commit'), { level: 'group', aspect: 'commit' });
        assert.deepEqual(parseChainKey('commit'), { aspect: 'commit' });
        const maps = {
            release: { commit: 'none', 'group:commit': 'per-group', 'todo:dart': '+flutter' },
            group: { 'todo:dart': 'packages', dart: '+packages' },
            todo: { dart: '+flutter' },
        };
        assert.deepEqual(chainLevels(maps, 'todo'), {
            release: { commit: 'none' },
            group: { commit: 'per-group', dart: '+packages' },
            todo: { dart: ['packages', 'flutter'] },
        }, 'the group\'s todo: entry replaces the release\'s; the todo adds to them');
        assert.deepEqual(chainLevels(maps, 'group'), { release: { commit: 'none' }, group: { commit: 'per-group', dart: '+packages' } });
        assert.deepEqual(chainLevels(maps, 'release'), { release: { commit: 'none' } });
        assert.deepEqual(chainLevels({}, 'todo'), {});
        assert.deepEqual(combineChoices({ a: 'x' }, { a: 'remove', b: '+y' }), { a: 'remove', b: '+y' });
        assert.equal(chainScopeOf('release', 'todo'), 'release');
        assert.equal(chainScopeOf(undefined, 'group-start'), 'group');
        assert.equal(chainScopeOf('group', undefined), 'group');
        assert.equal(chainScopeOf('todo', 'group-member'), 'todo');
        assert.equal(chainScopeOf(undefined, undefined), 'todo');
    });

    test('ACL-3: the process-type level', () => {
        assert.deepEqual([guidelineProcessTypeOf('release-todo'), guidelineProcessTypeOf('group'), guidelineProcessTypeOf('todo'), guidelineProcessTypeOf('issue'), guidelineProcessTypeOf(undefined)],
            ['release', 'group', 'todo', 'prompt', 'prompt']);
        const levels: Parameters<typeof processTypeLevel>[0] = [
            { guidelines: { todo: { commit: 'none' }, group: { commit: 'per-group' } } },
            { guidelines: { todo: { commit: 'per-todo', dart: 'flutter' } } },
        ];
        assert.deepEqual(processTypeLevel(levels, 'todo'), { commit: 'none', dart: 'flutter' }, 'the top-level process wins; the nested one fills what it does not name');
        assert.deepEqual(processTypeLevel(levels, 'group'), { commit: 'per-group' });
        assert.equal(processTypeLevel(levels, 'prompt'), undefined);
        assert.equal(processTypeLevel([], 'todo'), undefined);
    });

    test('ACL-4: the package-types level', () => {
        assert.deepEqual(projectPackageTypes({ language: 'dart', type: 'flutter', natures: ['flutter', 'git', 'buildkit', 'tom-flutter'] }), ['dart', 'flutter', 'tom-flutter']);
        const of: Record<string, Record<string, string | string[]>> = {
            dart: { dart: 'packages' },
            flutter: { dart: '+flutter', docs: 'remove' },
            'tom-flutter': { dart: ['packages', 'flutter'] },
            go: { docs: 'remove' },
        };
        const r = packageTypesLevel(['dart', 'flutter', 'tom-flutter', 'go', 'unknown'], (t) => of[t]);
        assert.deepEqual(r.choices, { dart: ['+packages', '+flutter'], docs: 'remove' }, 'a choice once; a remove when no type names a choice');
        assert.equal(r.warnings.length, 0, 'tom-flutter chose every choice sent: nothing meets');
        const meet = packageTypesLevel(['dart', 'flutter'], (t) => of[t]);
        assert.equal(meet.warnings.length, 1, 'packages and flutter from two types, neither choosing both');
        assert.equal(meet.warnings[0].aspect, 'dart');
        assert.deepEqual(packageTypesLevel(['dart'], (t) => of[t]), { choices: { dart: ['+packages'] }, warnings: [] });
        assert.deepEqual(packageTypesLevel([], () => undefined), { warnings: [] });
    });

    test('ACL-5: the forms top-down and the warning', () => {
        const added = resolveAspects([COMMIT], { processType: { commit: 'none' }, group: { commit: '+per-group' } });
        assert.deepEqual(added.sections[0].options, ['per-group', 'none'], 'both texts are sent');
        assert.equal(added.meetings?.length, 1);
        assert.equal(aspectMeetingText(added.meetings![0]), 'aspect commit: per-group (group) meets none (processType); both texts are sent');
        const replaced = resolveAspects([COMMIT], { processType: { commit: 'none' }, group: { commit: 'per-group' } });
        assert.deepEqual(replaced.sections[0].options, ['per-group']);
        assert.equal(replaced.meetings, undefined, 'a plain choice replaces: no warning');
        const removed = resolveAspects([COMMIT], { group: { commit: '+per-group' }, todo: { commit: 'remove' } });
        assert.equal(removed.sections[0].removed, true);
        assert.equal(removed.meetings, undefined, 'removed: nothing meets');
        const userLevels = resolveAspects([DART], { questDefault: { dart: 'packages' }, run: { dart: '+flutter' } });
        assert.equal(userLevels.meetings, undefined, 'the levels the user sets add without a warning');
        const fromDefault = resolveAspects([COMMIT], { todo: { commit: '+per-group' } });
        assert.deepEqual(fromDefault.meetings?.[0].choices, [{ option: 'per-group', from: 'todo' }, { option: 'per-todo', from: 'sectionDefault' }]);
        const later = resolveAspects([COMMIT], { group: { commit: '+per-group' }, todo: { commit: 'none' } });
        assert.equal(later.meetings, undefined, 'a later replace settles it');
    });

    test('ACL-6: the chain found without a process', () => {
        const source = memoryTodoSource({
            q: {
                'todos.q.todo.yaml': YAML.stringify({ todos: [
                    { id: 'rel', status: 'group', group_kind: 'release', release: 'p@1.0.0', comprised_of: ['grp-ptr'], guidelines: { commit: 'none', 'todo:dart': '+flutter' }, guidelines_text: 'Release text.' },
                    { id: 'grp-ptr', ref: 'o/grp' },
                    { id: 'solo', status: 'not-started' },
                ] }),
            },
            o: {
                'todos.o.todo.yaml': YAML.stringify({ todos: [
                    { id: 'grp', status: 'group', comprised_of: ['m1'], guidelines: { commit: '+per-group' }, guidelines_text: 'Group text.' },
                    { id: 'm1', status: 'not-started', guidelines: { dart: '+packages' }, guidelines_text: 'Todo text.', scope: { projects: ['tom_a'] } },
                ] }),
            },
        });
        const resolver = new TodoResolver(source);
        const chain = chainSourceOf(resolver, source.quests(), { quest: 'o', todoId: 'm1', groupId: 'grp' });
        assert.deepEqual(chain, {
            releaseGuidelines: { commit: 'none', 'todo:dart': '+flutter' },
            groupGuidelines: { commit: '+per-group' },
            todoGuidelines: { dart: '+packages' },
            guidelinesTexts: { release: 'Release text.', group: 'Group text.', todo: 'Todo text.' },
            todoProjects: ['tom_a'],
            release: 'q/rel', group: 'o/grp', todo: 'o/m1',
        }, 'the release reached through the pointer, across quests');
        assert.equal(groupHolding(resolver, source.quests(), 'o', 'm1'), 'o/grp');
        assert.equal(groupHolding(resolver, source.quests(), 'q', 'solo'), undefined);
        assert.deepEqual(chainSourceOf(resolver, source.quests(), { quest: 'q', todoId: 'solo' }), { todo: 'q/solo' }, 'a todo in no chain');
        const asRelease = chainSourceOf(resolver, source.quests(), { quest: 'q', groupId: 'rel' });
        assert.equal(asRelease.release, 'q/rel');
        assert.equal(asRelease.group, undefined, 'a release walked as a group is the release');
        const levels = chainLevels({ release: chain.releaseGuidelines, group: chain.groupGuidelines, todo: chain.todoGuidelines }, 'todo');
        assert.deepEqual(levels, { release: { commit: 'none' }, group: { commit: '+per-group' }, todo: { dart: ['+flutter', '+packages'] } });
    });

    test('ACL-7: prefixed keys and the texts', () => {
        assert.equal(chainKeyProblem('commit', 'todo'), undefined);
        assert.equal(chainKeyProblem('group:commit', 'release'), undefined);
        assert.equal(chainKeyProblem('todo:commit', 'group'), undefined);
        assert.match(chainKeyProblem('group:commit', 'group')!, /a group todo sets "todo:" only/);
        assert.match(chainKeyProblem('todo:commit', 'todo')!, /a todo sets no level below it/);
        assert.match(chainKeyProblem('todo:a:b', 'release')!, /no aspect name/);
        const texts = { release: 'R', group: 'G', todo: 'T' };
        assert.equal(chainGuidelinesText(texts, 'todo'), 'R\n\nG\n\nT');
        assert.equal(chainGuidelinesText(texts, 'group'), 'R\n\nG');
        assert.equal(chainGuidelinesText(texts, 'group', { groupTextInPrompt: true }), 'R', 'a group start carries its own text');
        assert.equal(chainGuidelinesText(texts, 'release'), 'R');
        assert.equal(chainGuidelinesText({ todo: '  ' }, 'todo'), '');
    });
});
