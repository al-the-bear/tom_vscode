/* eslint-disable @typescript-eslint/naming-convention -- YAML keys and dotted prompt-fact names */
/**
 * The package-type store and the send (07_cex6; services/packageTypesStore.ts, services/aspectGuidelinesStore.ts,
 * services/aspectChoiceLevels.ts, services/workspaceProjects.ts, services/projectListingJs.ts,
 * handlers/aspectSectionEditor-handler.ts).
 *
 *   PTS-1 the store on disk: read, a type's text and entry written, the text deleted with '', the folder no aspect
 *   PTS-2 a send with packages: the package-bound aspect only through its type, the types' texts in the system part;
 *         without packages unchanged
 *   PTS-3 package unions and duplicates, a missing package, a custom nature adding its guideline (through the listing)
 *   PTS-4 custom natures in the listing: buildkit's JSON and the JavaScript port reading `natures:` of buildkit.yaml
 *   PTS-5 the editor's messages for the tab: the text, an aspect choice, the projects of a type
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import { readPackageTypes, writePackageType } from '../packageTypesStore';
import { aspectsForSend, readAspectSections } from '../aspectGuidelinesStore';
import { __setAspectChoiceDepsForTests, gatherAspectChoices, packageTypeLevel, promptNamesPackages } from '../aspectChoiceLevels';
import { parseProjectsJson, PROJECTS_FORMAT_VERSION } from '../workspaceProjects';
import { detectNatures, listedProject } from '../projectListingJs';
import { handleAspectSectionEditorMessage, type AspectSectionEditorUi } from '../../handlers/aspectSectionEditor-handler';
import { packageTypesText } from '../../utils/packageTypes';

function store(t: { after(fn: () => void): void }): string {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'package-types-')));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.mkdirSync(path.join(dir, 'dart'));
    fs.writeFileSync(path.join(dir, 'dart', 'aspect.yaml'), 'name: Dart\ndefault: packages\npackage_bound: true\nchoices: [packages, flutter]\n');
    fs.writeFileSync(path.join(dir, 'dart', 'packages.md'), 'Dart packages rules.\n');
    fs.writeFileSync(path.join(dir, 'dart', 'flutter.md'), 'Flutter rules.\n');
    fs.mkdirSync(path.join(dir, 'night'));
    fs.writeFileSync(path.join(dir, 'night', 'aspect.yaml'), 'name: Night\ndefault: on\n');
    fs.writeFileSync(path.join(dir, 'night', 'on.md'), 'Night rules.\n');
    fs.mkdirSync(path.join(dir, 'package_types'));
    fs.writeFileSync(path.join(dir, 'package_types', 'package_types.yaml'), 'dart:\n  language: dart\n  aspects:\n    dart: packages\nflutter:\n  aspects:\n    dart: [packages, flutter]\n');
    fs.writeFileSync(path.join(dir, 'package_types', 'tom-flutter.md'), 'The framework\'s widgets.\n');
    return dir;
}

describe('the package-type store', () => {
    test('PTS-1: the store on disk', (t) => {
        const dir = store(t);
        assert.deepEqual(readAspectSections(dir).sections.map((s) => s.id), ['dart', 'night'], 'package_types/ is no aspect');
        assert.deepEqual(readPackageTypes(dir).types.map((x) => x.type), ['dart', 'flutter', 'tom-flutter']);
        writePackageType(dir, { type: 'go', text: 'Go rules.', language: 'go', aspects: { night: 'remove' } }, '../schema.json');
        const yamlText = fs.readFileSync(path.join(dir, 'package_types', 'package_types.yaml'), 'utf8');
        assert.match(yamlText, /^# yaml-language-server: \$schema=\.\.\/schema\.json\n/);
        assert.deepEqual(readPackageTypes(dir).types.find((x) => x.type === 'go'), { type: 'go', language: 'go', aspects: { night: 'remove' }, text: 'Go rules.\n' });
        writePackageType(dir, { type: 'go', text: '' });
        assert.equal(fs.existsSync(path.join(dir, 'package_types', 'go.md')), false);
        writePackageType(dir, { type: 'dart', label: 'Dart' });
        assert.deepEqual(readPackageTypes(dir).types.find((x) => x.type === 'dart')?.aspects, { dart: 'packages' }, 'the other fields kept');
        assert.throws(() => writePackageType(dir, { type: '../x', text: 'x' }), /no package type name/);
        assert.deepEqual(readPackageTypes(undefined), { types: [], problems: [] });
    });

    test('PTS-2: a send with and without packages', (t) => {
        const dir = store(t);
        const text = packageTypesText(['dart', 'tom-flutter'], readPackageTypes(dir).types);
        const withPackages = aspectsForSend(dir, 'direct', { systemSegments: [], userContent: 'Do it.' }, {}, (x) => x, [], undefined, { named: true, text });
        assert.doesNotMatch(withPackages.assembled.system, /Dart packages rules/, 'no type chose dart');
        assert.match(withPackages.assembled.system, /## Package guidelines\n\n### tom-flutter\n\nThe framework's widgets\./);
        const chosen = aspectsForSend(dir, 'direct', { systemSegments: [], userContent: 'Do it.' }, { packageTypes: { dart: ['+packages', '+flutter'] } }, (x) => x, [], undefined, { named: true });
        assert.match(chosen.assembled.system, /### Dart: packages, flutter/);
        const plain = aspectsForSend(dir, 'direct', { systemSegments: [], userContent: 'Do it.' }, { questDefault: { dart: 'flutter' } }, (x) => x);
        assert.match(plain.assembled.system, /### Dart: flutter/, 'without packages: as before');
        assert.match(plain.assembled.system, /Night rules/, 'an aspect not bound');
        assert.equal(promptNamesPackages({ todoProjects: ['a'] }), true);
        assert.equal(promptNamesPackages({ todoProjects: ['a'], stage: 'group-start' }), false, 'a group\'s own prompt');
        assert.equal(promptNamesPackages({}), false);
    });

    test('PTS-3: unions, duplicates, a missing package, a custom nature', (t) => {
        const dir = store(t);
        writePackageType(dir, { type: 'tom-flutter', aspects: { night: 'on' } });
        const types = readPackageTypes(dir).types;
        __setAspectChoiceDepsForTests({
            aiRoot: () => undefined, runChoices: () => undefined, workspaceChoices: () => undefined,
            listedProjects: () => [
                { name: 'app', language: 'dart', type: 'flutter', natures: ['flutter', 'buildkit', 'tom-flutter'], customNatures: ['tom-flutter'] },
                { name: 'lib', language: 'dart', type: 'dart_package', natures: ['dart_package'] },
            ] as never,
            packageTypeChoices: (type) => types.find((x) => x.type === type)?.aspects,
        });
        t.after(() => __setAspectChoiceDepsForTests(undefined));
        const level = packageTypeLevel(['app', 'lib', 'gone', 'app']);
        assert.deepEqual(level.types, ['dart', 'flutter', 'tom-flutter', 'dart_package']);
        assert.deepEqual(level.choices, { dart: ['+packages', '+flutter'], night: ['+on'] }, 'the union, each choice once; the custom nature adds its choice');
        assert.deepEqual(level.notes, ['package gone not found']);
        assert.deepEqual(level.warnings, [], 'flutter chose every dart choice sent');
        const levels = gatherAspectChoices({ role: '', queued: { kind: 'todo', todoProjects: ['app'] } });
        assert.deepEqual(levels.packageTypes, { dart: ['+packages', '+flutter'], night: ['+on'] });
        assert.match(packageTypesText(level.types, types), /### tom-flutter\n\nThe framework's widgets\./, 'the custom nature\'s own text');
    });

    test('PTS-4: custom natures in the listing', (t) => {
        const json = JSON.stringify({ formatVersion: PROJECTS_FORMAT_VERSION, root: '/r', projects: [
            { id: 'A', name: 'a', path: 'a', absolutePath: '/r/a', language: 'dart', type: 'flutter', natures: ['flutter', 'buildkit', 'tom-flutter'], customNatures: ['tom-flutter'] },
            { id: 'B', name: 'b', path: 'b', absolutePath: '/r/b', language: 'dart', type: 'dart_package', natures: ['dart_package'], customNatures: [] },
        ] });
        const parsed = parseProjectsJson(json).projects;
        assert.deepEqual(parsed[0].customNatures, ['tom-flutter']);
        assert.equal('customNatures' in parsed[1], false, 'none: absent');
        const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'custom-natures-')));
        t.after(() => fs.rmSync(root, { recursive: true, force: true }));
        const pkg = path.join(root, 'pkg');
        fs.mkdirSync(pkg);
        fs.writeFileSync(path.join(pkg, 'pubspec.yaml'), 'name: pkg\nversion: 1.0.0\n');
        fs.writeFileSync(path.join(pkg, 'buildkit.yaml'), 'natures: [tom-framework, tom-server]\n');
        const listed = listedProject(pkg, root, detectNatures(pkg))!;
        assert.deepEqual(listed.customNatures, ['tom-framework', 'tom-server']);
        assert.deepEqual(listed.natures.slice(-2), ['tom-framework', 'tom-server'], 'after the detected natures, as buildkit lists them');
        fs.writeFileSync(path.join(pkg, 'buildkit.yaml'), 'natures: tom-forge\n');
        assert.deepEqual(listedProject(pkg, root, detectNatures(pkg))!.customNatures, ['tom-forge'], 'one name');
    });

    test('PTS-5: the editor\'s messages for the tab', async (t) => {
        const dir = store(t);
        const picked: Array<[string, unknown]> = [];
        const ui: AspectSectionEditorUi = {
            ask: async () => undefined, confirm: async () => false, error: (m) => { throw new Error(m); }, info: () => undefined,
            pickProject: (title, projects) => { picked.push([title, projects]); },
        };
        const env = {
            dir,
            projects: () => [{ name: 'app', path: 'apps/app', language: 'dart', type: 'flutter', natures: ['flutter', 'tom-flutter'], customNatures: ['tom-flutter'] }],
            aspectCatalogue: () => ({ sections: [] }),
        };
        const data = await handleAspectSectionEditorMessage({ type: 'ready' }, env, ui) as { packageTypes: { groups: Array<{ language: string; rows: Array<{ type: string; known: boolean; custom: boolean }> }>; listed: boolean } };
        const rows = data.packageTypes.groups.flatMap((g) => g.rows);
        assert.equal(rows.find((r) => r.type === 'tom-flutter')?.custom, true);
        assert.equal(rows.find((r) => r.type === 'rust')?.known, true, 'a type only buildkit knows');
        assert.equal(rows.find((r) => r.type === 'flutter')?.known, false);
        const saved = await handleAspectSectionEditorMessage({ type: 'packageTypeText', packageType: 'flutter', text: 'Use the theme.' }, env, ui) as { tab: string; savedType: string };
        assert.deepEqual([saved.tab, saved.savedType], ['packages', 'flutter']);
        assert.equal(fs.readFileSync(path.join(dir, 'package_types', 'flutter.md'), 'utf8'), 'Use the theme.\n');
        await handleAspectSectionEditorMessage({ type: 'packageTypeAspect', packageType: 'rust', language: 'rust', section: 'night', value: 'remove' }, env, ui);
        await handleAspectSectionEditorMessage({ type: 'packageTypeAspect', packageType: 'dart', section: 'dart', value: '' }, env, ui);
        const types = readPackageTypes(dir).types;
        assert.deepEqual(types.find((x) => x.type === 'rust'), { type: 'rust', language: 'rust', aspects: { night: 'remove' } });
        assert.equal(types.find((x) => x.type === 'dart')?.aspects, undefined, 'its last choice cleared');
        await handleAspectSectionEditorMessage({ type: 'packageTypeProjects', packageType: 'tom-flutter' }, env, ui);
        assert.deepEqual(picked, [['The projects of type tom-flutter', [{ name: 'app', path: 'apps/app' }]]]);
    });
});
