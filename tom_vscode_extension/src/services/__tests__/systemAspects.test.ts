/* eslint-disable @typescript-eslint/naming-convention -- dotted prompt-fact names and aspect.yaml keys */
/**
 * The standard options and the extension-set aspects (07_cex7; the aspects in `_ai/aspect_guidelines/`,
 * utils/aspectGuidelines.ts, services/aspectSectionsEdit.ts, handlers/aspectSectionEditor-handler.ts).
 *
 *   SYS-1 the workspace's aspects: commit, group_start and group_end with their defaults, every choice described; the
 *         extension-set aspects marked
 *   SYS-2 each choice reaching the right stage: commit at every stage, group_start only at a group's start, group_end
 *         only at its end (`remove_when` on prompt.stage); `none` sends nothing
 *   SYS-3 the refusals: the tools' `guidelines`, the process validator, the pickers (applyAspectChoice, the
 *         catalogue); the queue's own item-level choice still resolves
 *   SYS-4 the editor: descriptions read and written, an extension-set aspect keeps its choices, name and file
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import { conditionEvaluator, readAspectSections } from '../aspectGuidelinesStore';
import { readSectionsForEdit, sectionYamlText } from '../aspectSectionsEdit';
import { assembleAspects, resolveAspects, systemAspectGroup, type AspectLevelChoices } from '../../utils/aspectGuidelines';
import { aspectCatalogueOf } from '../../utils/aspectChoices';
import { applyAspectChoice, type AspectChoiceWriters } from '../../utils/aspectPickerChoice';
import { processGuidelinesProblems } from '../../utils/processSettings';
import { guidelinesRefusal } from '../../tools/aspect-guideline-tools';
import { handleAspectSectionEditorMessage, type AspectSectionEditorUi } from '../../handlers/aspectSectionEditor-handler';
import { packageTypeDescription } from '../../utils/packageTypes';

const EXT = path.resolve(__dirname, '..', '..', '..');
const STORE = path.resolve(EXT, '..', '..', '..', '_ai', 'aspect_guidelines');
const SYSTEM = ['agent_role', 'branches', 'commit', 'group_end', 'group_start', 'leases'];

describe('the system aspects', () => {
    const sections = readAspectSections(STORE).sections;
    const byId = (id: string) => sections.find((s) => s.id === id)!;

    test('SYS-1: the aspects as the workspace has them', () => {
        assert.deepEqual([byId('commit').defaultOption, byId('group_start').defaultOption, byId('group_end').defaultOption], ['per-todo', 'note-start', 'closing-check']);
        assert.deepEqual(byId('commit').options.map((o) => o.name), ['per-todo', 'per-group', 'none']);
        for (const id of SYSTEM) {
            for (const o of byId(id).options) { assert.ok(o.description?.trim(), `${id}/${o.name} has a description`); }
            assert.equal(byId(id).placement, 'system', id);
        }
        assert.deepEqual(SYSTEM.map((id) => systemAspectGroup(byId(id))), ['extension', 'extension', 'standard', 'standard', 'standard', 'extension']);
        assert.equal(systemAspectGroup(byId('night_mode')), undefined);
        for (const id of ['agent_role', 'branches', 'leases']) { assert.equal(byId(id).extensionSet, true, id); }
        assert.equal(packageTypeDescription('\n## Flutter apps\nmore'), 'Flutter apps', 'a package type\'s description: its first line');
    });

    test('SYS-2: each choice at its stage', () => {
        const at = (stage: string, choices: AspectLevelChoices = {}) => {
            const evaluate = conditionEvaluator(sections, choices, { facts: { 'prompt.stage': stage } });
            const resolution = resolveAspects(sections, choices, { evaluate });
            const sent = assembleAspects(sections, resolution).sections;
            return Object.fromEntries(['commit', 'group_start', 'group_end'].map((id) => [id, sent.find((s) => s.section === id)?.option ?? '']));
        };
        assert.deepEqual(at('todo'), { commit: 'per-todo', group_start: '', group_end: '' });
        assert.deepEqual(at('group-member'), { commit: 'per-todo', group_start: '', group_end: '' });
        assert.deepEqual(at('group-start'), { commit: 'per-todo', group_start: 'note-start', group_end: '' });
        assert.deepEqual(at('group-end'), { commit: 'per-todo', group_start: '', group_end: 'closing-check' });
        assert.deepEqual(at(''), { commit: 'per-todo', group_start: '', group_end: '' }, 'a chat or plain prompt');
        assert.deepEqual(at('group-member', { group: { commit: 'per-group' } }), { commit: 'per-group', group_start: '', group_end: '' }, 'a group\'s choice reaches its members');
        assert.deepEqual(at('group-end', { processType: { commit: 'none', group_end: 'none' } }), { commit: 'none', group_start: '', group_end: '' }, '`none` of group_end sends nothing');
        assert.deepEqual(at('group-start', { group: { group_start: 'none' } }).group_start, '');
    });

    test('SYS-3: the refusals', () => {
        const reader = () => ({ sections, problems: [] });
        for (const id of ['branches', 'agent_role', 'leases']) {
            assert.match(guidelinesRefusal({ [id]: 'on' }, reader, 'todo')!, /set by the extension/, id);
            assert.match(guidelinesRefusal({ [`todo:${id}`]: 'on' }, reader, 'release')!, /set by the extension/, `todo:${id}`);
            assert.match(processGuidelinesProblems({ todo: { [id]: 'on' } }, { sections })[0].message, /set by the extension/);
        }
        assert.equal(guidelinesRefusal({ commit: 'per-group' }, reader, 'group'), undefined, 'a standard option is chosen freely');
        const writers = { sections: () => sections } as unknown as AspectChoiceWriters;
        assert.match(applyAspectChoice({ level: 'window', section: 'leases', value: 'on' }, writers).error!, /set by the extension/);
        const ids = aspectCatalogueOf(sections).sections.map((s) => s.id);
        assert.ok(!ids.includes('branches') && !ids.includes('agent_role') && !ids.includes('leases'), 'no picker offers them');
        assert.ok(ids.includes('commit'));
        assert.deepEqual(aspectCatalogueOf(sections).sections.find((s) => s.id === 'commit')?.descriptions?.none, byId('commit').options.find((o) => o.name === 'none')?.description);
        assert.deepEqual(resolveAspects(sections, { item: { leases: 'on' } }).sections.find((r) => r.section === 'leases')?.options, ['on'], 'the queue\'s own item-level choice resolves');
    });

    test('SYS-4: the editor', async (t) => {
        const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'system-aspects-')));
        t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
        for (const id of ['leases', 'commit']) {
            fs.mkdirSync(path.join(dir, id));
            for (const f of fs.readdirSync(path.join(STORE, id))) { fs.copyFileSync(path.join(STORE, id, f), path.join(dir, id, f)); }
        }
        const edit = readSectionsForEdit(dir);
        const leases = edit.find((s) => s.id === 'leases')!;
        assert.equal(leases.extensionSet, true);
        assert.match(leases.options[0].description!, /leases are on/);
        assert.match(sectionYamlText({ ...leases, options: [{ name: 'on', text: 'x', description: 'D' }] }), /placement: system\nextension_set: true\nchoices:\n  - name: on\n {4}description: D\n/);
        const errors: string[] = [];
        const ui: AspectSectionEditorUi = { ask: async () => 'other', confirm: async () => true, error: (m) => { errors.push(m); }, info: () => undefined };
        const env = { dir };
        const data = await handleAspectSectionEditorMessage({ type: 'ready' }, env, ui) as { sections: Array<{ id: string; systemGroup?: string }> };
        assert.deepEqual(data.sections.map((s) => [s.id, s.systemGroup]), [['commit', 'standard'], ['leases', 'extension']]);
        assert.equal(await handleAspectSectionEditorMessage({ type: 'save', section: { ...leases, options: [...leases.options, { name: 'off', text: 'x' }] } }, env, ui), undefined);
        assert.match(errors.pop()!, /its choices \(on\) are fixed/);
        await handleAspectSectionEditorMessage({ type: 'save', section: { ...leases, extensionSet: false, options: [{ ...leases.options[0], text: 'New lease rules.', description: 'When leases are on.' }] } }, env, ui);
        const after = readSectionsForEdit(dir).find((s) => s.id === 'leases')!;
        assert.equal(after.extensionSet, true, 'the marker kept, whatever the page sends');
        assert.equal(after.options[0].description, 'When leases are on.');
        assert.equal(fs.readFileSync(path.join(dir, 'leases', 'on.md'), 'utf8').trim(), 'New lease rules.');
        assert.equal(await handleAspectSectionEditorMessage({ type: 'renameSection', id: 'leases' }, env, ui), undefined);
        assert.match(errors.pop()!, /keeps its name/);
        assert.equal(await handleAspectSectionEditorMessage({ type: 'deleteSection', id: 'leases' }, env, ui), undefined);
        assert.match(errors.pop()!, /cannot be deleted/);
        assert.ok(fs.existsSync(path.join(dir, 'leases', 'aspect.yaml')));
    });
});
