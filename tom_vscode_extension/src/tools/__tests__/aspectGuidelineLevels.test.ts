/* eslint-disable @typescript-eslint/naming-convention -- prefixed guideline keys, todo YAML keys and dotted prompt-fact names */
/**
 * tomAi_getAspectGuidelines and the setting tools with the levels along the chain (07_cex5;
 * tools/aspect-guideline-tools.ts).
 *
 *   AGL-1 the answer names the new levels, their choices and the alternatives that meet (`warnings`)
 *   AGL-2 `settable`: the aspects a caller may set at a level, never an extension-set one; an unknown level refused
 *   AGL-3 the prefixed keys each holder may set: a release todo group: and todo:, a group todo:, a todo and an item none
 *   AGL-4 the holder of a todo's guidelines from its record
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    getAspectGuidelinesImpl, guidelinesHolderOf, guidelinesRefusal, SETTABLE_LEVELS, TOOL_ASPECT_LEVELS, type AspectGuidelineToolsDeps,
} from '../aspect-guideline-tools';
import type { AspectSection } from '../../utils/aspectGuidelines';

const SECTIONS: AspectSection[] = [
    { id: 'commit', name: 'Commit', label: 'Commit', placement: 'system', defaultOption: 'per-todo', options: ['per-todo', 'per-group', 'none'].map((name) => ({ name, text: name })) },
    { id: 'dart', name: 'Dart', label: 'Dart', placement: 'system', options: ['packages', 'flutter'].map((name) => ({ name, text: name })) },
];
const reader = () => ({ sections: SECTIONS, problems: [] });
const deps = (levels: Record<string, Record<string, string | string[]>>): AspectGuidelineToolsDeps => ({
    readSections: reader,
    folder: () => '/ai/aspect_guidelines',
    levels: () => ({ levels, context: { questId: 'q', todoId: 't', groupId: 'q/g', releaseId: 'q/r' }, notes: [] }),
});
const call = (d: AspectGuidelineToolsDeps, input: Record<string, unknown> = {}) => JSON.parse(getAspectGuidelinesImpl(d, input)) as Record<string, unknown>;

describe('the aspect guideline tool along the chain', () => {
    test('AGL-1: the new levels and the warnings', () => {
        assert.deepEqual(TOOL_ASPECT_LEVELS.slice(7), ['processType', 'packageTypes', 'item', 'release', 'group', 'todo']);
        const r = call(deps({ processType: { commit: 'none' }, packageTypes: { dart: ['+flutter'] }, release: { dart: 'packages' }, group: { commit: '+per-group' } }));
        assert.equal(r.ok, true);
        const sel = r.selection as Array<{ aspect: string; choice: string; choices?: string[]; from: string }>;
        assert.deepEqual(sel.find((s) => s.aspect === 'commit')?.choices, ['per-group', 'none']);
        assert.equal(sel.find((s) => s.aspect === 'dart')?.from, 'release');
        assert.deepEqual(r.warnings, ['aspect commit: per-group (group) meets none (processType); both texts are sent']);
        assert.deepEqual(r.context, { questId: 'q', todoId: 't', groupId: 'q/g', releaseId: 'q/r' });
        const cut = call(deps({ processType: { commit: 'none' }, group: { commit: 'per-group' } }), { level: 'packageTypes' });
        assert.equal((cut.selection as Array<{ aspect: string; choice: string }>).find((s) => s.aspect === 'commit')?.choice, 'none', 'cut below the group');
    });

    test('AGL-2: settable', () => {
        assert.deepEqual([...SETTABLE_LEVELS], ['release', 'group', 'todo', 'item', 'processType', 'packageType']);
        const r = call(deps({}), { settable: 'release' });
        const settable = r.settable as { level: string; prefixedKeys?: string[]; defaultForm?: string; aspects: Array<{ id: string; choices: Array<{ name: string }> }> };
        assert.equal(settable.level, 'release');
        assert.deepEqual(settable.prefixedKeys, ['group:<aspect>', 'todo:<aspect>']);
        assert.match(settable.defaultForm!, /^\+choice/);
        assert.deepEqual(settable.aspects.map((a) => [a.id, a.choices.map((c) => c.name)]), [['commit', ['per-todo', 'per-group', 'none']], ['dart', ['packages', 'flutter']]]);
        const item = call(deps({}), { settable: 'item' }).settable as { prefixedKeys?: string[]; defaultForm?: string };
        assert.equal(item.prefixedKeys, undefined);
        assert.equal(item.defaultForm, undefined, 'an item replaces by default');
        assert.deepEqual((call(deps({}), { settable: 'group' }).settable as { prefixedKeys: string[] }).prefixedKeys, ['todo:<aspect>']);
        const bad = call(deps({}), { settable: 'window' });
        assert.equal(bad.ok, false);
        assert.match(String(bad.error), /Unknown settable level "window"/);
    });

    test('AGL-3: the prefixed keys per holder', () => {
        assert.equal(guidelinesRefusal({ commit: 'none', 'group:commit': '+per-group', 'todo:dart': '+flutter' }, reader, 'release'), undefined);
        assert.equal(guidelinesRefusal({ commit: 'none', 'todo:dart': 'packages' }, reader, 'group'), undefined);
        assert.match(guidelinesRefusal({ 'group:commit': 'none' }, reader, 'group')!, /a group todo sets "todo:" only/);
        assert.match(guidelinesRefusal({ 'todo:commit': 'none' }, reader, 'todo')!, /a todo sets no level below it/);
        assert.match(guidelinesRefusal({ 'todo:commit': 'none' }, reader)!, /a queue item's guidelines name aspects only/);
        assert.match(guidelinesRefusal({ 'todo:dart': 'nope' }, reader, 'release')!, /"nope" is no choice of "dart".*the "todo:" entries/);
        assert.match(guidelinesRefusal({ 'group:ghost': 'x' }, reader, 'release')!, /"ghost" is no guideline aspect/);
        assert.equal(guidelinesRefusal({ 'todo:dart': '+flutter' }, undefined, 'group'), undefined, 'without a store only the form');
        assert.equal(guidelinesRefusal({ commit: '+per-group' }, reader, 'todo'), undefined);
    });

    test('AGL-4: the holder of a todo', () => {
        assert.equal(guidelinesHolderOf({ group_kind: 'release', status: 'group' }), 'release');
        assert.equal(guidelinesHolderOf({ status: 'group' }), 'group');
        assert.equal(guidelinesHolderOf({ comprised_of: ['a'] }), 'group');
        assert.equal(guidelinesHolderOf({ status: 'not-started' }), 'todo');
        assert.equal(guidelinesHolderOf(undefined), 'todo');
    });
});
