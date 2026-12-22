/* eslint-disable @typescript-eslint/naming-convention -- package type names (dart_package, vscode_extension) and YAML keys */
/**
 * Package-type guidelines (07_cex6; utils/packageTypes.ts, utils/aspectGuidelines.ts package_bound). Pure.
 *
 *   PKT-1 the store's format: entries, texts, a type with only one of them, the problems
 *   PKT-2 the types' texts: each once, in the order named, under its label; none without text
 *   PKT-3 the tab's rows: grouped by language, the workspace's first, custom natures flagged, all known types on demand
 *   PKT-4 a package-bound aspect: for a prompt with packages sent only through the package-types level (its default
 *         and the quest's choice ignored, a higher level refining it); unchanged for a prompt without packages
 *   PKT-5 `package_bound` read from aspect.yaml; a wrong value is a problem
 *   PKT-6 the generator natures (aog2rt1): a package with the nature `d4rt` (or `reflection`) gets the package-bound
 *         aspect `d4rt` (or `reflection`) beside its Dart rules; a plain Dart package gets neither, whatever the quest
 *         default chooses
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { buildPackageTypes, packageTypeGroups, packageTypesText, withPackageTypeEntry, PACKAGE_TYPES_HEADING } from '../packageTypes.js';
import { buildAspectSection, resolveAspects, type AspectSection } from '../aspectGuidelines.js';
import { packageTypesLevel, projectPackageTypes } from '../aspectChainLevels.js';

const DART: AspectSection = {
    id: 'dart', name: 'Dart', label: 'Dart', placement: 'system', defaultOption: 'packages', packageBound: true,
    options: [{ name: 'packages', text: 'P' }, { name: 'flutter', text: 'F' }],
};
const NIGHT: AspectSection = { id: 'night', name: 'Night', label: 'Night', placement: 'user', defaultOption: 'on', options: [{ name: 'on', text: 'on' }] };

describe('package-type guidelines', () => {
    test('PKT-1: the store', () => {
        const r = buildPackageTypes(
            { flutter: { language: 'dart', label: 'Flutter', aspects: { dart: ['packages', 'flutter'] } }, dart: null, bad: 'x', odd: { aspects: { dart: 7 } } },
            { flutter: 'Flutter rules.', 'tom-flutter': 'Framework widgets.', empty: '  ' },
        );
        assert.deepEqual(r.types.map((t) => t.type), ['bad', 'dart', 'empty', 'flutter', 'odd', 'tom-flutter'].filter((t) => t !== 'bad'));
        assert.deepEqual(r.types.find((t) => t.type === 'flutter'), { type: 'flutter', language: 'dart', label: 'Flutter', aspects: { dart: ['packages', 'flutter'] }, text: 'Flutter rules.' });
        assert.deepEqual(r.types.find((t) => t.type === 'tom-flutter'), { type: 'tom-flutter', text: 'Framework widgets.' }, 'a text alone');
        assert.deepEqual(r.types.find((t) => t.type === 'empty'), { type: 'empty' }, 'an empty text is none');
        assert.equal(r.problems.length, 2);
        assert.match(r.problems[0], /bad: a map/);
        assert.match(r.problems[1], /odd: aspects\.dart/);
        assert.match(buildPackageTypes(['x'], {}).problems[0], /a map of package type/);
        assert.deepEqual(withPackageTypeEntry({ a: { label: 'A' } }, 'b', { language: 'go', aspects: {} }), { a: { label: 'A' }, b: { language: 'go' } });
        assert.deepEqual(withPackageTypeEntry({ a: { label: 'A' } }, 'a', {}), {}, 'an empty entry removes the type');
    });

    test('PKT-2: the texts', () => {
        const types = buildPackageTypes({ flutter: { label: 'Flutter' } }, { flutter: 'F rules.\n', 'tom-flutter': 'T rules.', dart: '' }).types;
        assert.equal(packageTypesText(['dart', 'tom-flutter', 'flutter', 'tom-flutter'], types), `${PACKAGE_TYPES_HEADING}\n\n### tom-flutter\n\nT rules.\n\n### Flutter\n\nF rules.`);
        assert.equal(packageTypesText(['dart', 'go'], types), '');
    });

    test('PKT-3: the tab\'s rows', () => {
        const groups = packageTypeGroups({
            types: buildPackageTypes({ cobol: { language: 'cobol' } }, { 'tom-flutter': 'x' }).types,
            projects: [
                { name: 'app', language: 'dart', type: 'flutter', natures: ['flutter', 'git', 'tom-flutter'], customNatures: ['tom-flutter'] },
                { name: 'lib', language: 'dart', type: 'dart_package', natures: ['dart_package', 'buildkit'] },
                { name: 'ext', language: 'typescript', type: 'typescript', natures: ['vscode_extension', 'typescript'] },
            ],
        });
        assert.deepEqual(groups.map((g) => g.language), ['dart', 'typescript', 'cobol'], 'the groups with a workspace type first');
        const dart = groups[0].rows;
        assert.deepEqual(dart.map((r) => r.type), ['dart', 'dart_package', 'flutter', 'tom-flutter']);
        assert.deepEqual(dart.find((r) => r.type === 'dart')!.projects, ['app', 'lib']);
        assert.equal(dart.find((r) => r.type === 'tom-flutter')!.custom, true);
        assert.equal(dart.find((r) => r.type === 'tom-flutter')!.text, 'x');
        assert.equal(groups[2].rows[0].inWorkspace, false);
        const all = packageTypeGroups({ types: [], projects: [{ name: 'lib', language: 'dart', type: 'dart_package', natures: ['dart_package'] }], showAll: true });
        assert.ok(all.some((g) => g.language === 'rust'), 'all known types');
        assert.deepEqual(all[0].rows.map((r) => [r.type, r.inWorkspace]).slice(0, 2), [['dart', true], ['dart_package', true]], 'the workspace\'s first in a group');
    });

    test('PKT-4: a package-bound aspect', () => {
        const one = (levels: Parameters<typeof resolveAspects>[1], packagesNamed?: boolean) => resolveAspects([DART, NIGHT], levels, packagesNamed ? { packagesNamed } : {}).sections;
        assert.deepEqual(one({ questDefault: { dart: 'flutter' } })[0].options, ['flutter'], 'no packages: as before');
        assert.deepEqual(one({})[0].options, ['packages'], 'no packages: its default');
        const none = one({ questDefault: { dart: 'flutter' } }, true);
        assert.deepEqual(none[0].options, [], 'packages, no type chooses it: not sent');
        assert.equal(none[0].from, undefined);
        assert.deepEqual(none[1].options, ['on'], 'an aspect not bound: unchanged');
        assert.deepEqual(one({ questDefault: { dart: 'flutter' }, packageTypes: { dart: ['+packages'] } }, true)[0].options, ['packages'], 'only through the type; the quest\'s choice ignored');
        assert.deepEqual(one({ packageTypes: { dart: ['+packages'] }, todo: { dart: '+flutter' } }, true)[0].options, ['packages', 'flutter'], 'a higher level refines it');
        assert.equal(one({ packageTypes: { dart: ['+packages'] }, todo: { dart: 'remove' } }, true)[0].removed, true);
    });

    test('PKT-6: the generator natures d4rt and reflection', () => {
        // As _ai/aspect_guidelines/package_types/package_types.yaml has them.
        const types = buildPackageTypes({
            dart: { language: 'dart', label: 'Dart', aspects: { dart: 'packages' } },
            d4rt: { language: 'dart', label: 'D4rt', aspects: { d4rt: 'rules' } },
            reflection: { language: 'dart', label: 'Reflection', aspects: { reflection: 'rules' } },
        }, {}).types;
        const choicesOf = (t: string) => types.find((x) => x.type === t)?.aspects;
        const bound = (id: string): AspectSection => ({ id, name: id, label: id, placement: 'system', packageBound: true, options: [{ name: 'rules', text: 'R' }] });
        const sent = (natures: string[]) => {
            const level = packageTypesLevel(projectPackageTypes({ language: 'dart', type: 'dart_package', natures: ['dart_package', ...natures] }), choicesOf);
            return Object.fromEntries(resolveAspects([DART, bound('d4rt'), bound('reflection')], { questDefault: { d4rt: 'rules' }, ...(level.choices ? { packageTypes: level.choices } : {}) }, { packagesNamed: true })
                .sections.map((x) => [x.section, x.options]));
        };
        assert.deepEqual(sent(['buildkit', 'd4rt']), { dart: ['packages'], d4rt: ['rules'], reflection: [] }, 'a D4rt package: its D4rt rules beside its Dart rules');
        assert.deepEqual(sent(['buildkit', 'reflection']), { dart: ['packages'], d4rt: [], reflection: ['rules'] });
        assert.deepEqual(sent(['buildkit']), { dart: ['packages'], d4rt: [], reflection: [] }, 'a plain Dart package: neither, the quest default ignored');
    });

    test('PKT-5: package_bound in aspect.yaml', () => {
        const files = { packages: 'P' };
        assert.equal(buildAspectSection('dart', { name: 'Dart', package_bound: true }, files).section!.packageBound, true);
        assert.equal(buildAspectSection('dart', { name: 'Dart' }, files).section!.packageBound, undefined);
        const bad = buildAspectSection('dart', { name: 'Dart', package_bound: 'yes' }, files);
        assert.match(bad.problems[0], /package_bound must be true or false/);
    });
});
