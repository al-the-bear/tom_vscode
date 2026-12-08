/**
 * A quest's default resources (collab_execution 02_cex7): the helpers (utils/defaultResources.ts), the store
 * (managers/extensionConfigStore.ts) on a sandbox workspace, and the tools (tools/default-resources-tools.ts).
 *
 *   DR-1 the helpers: normal form, once, older forms mapped, refusals with the reason; the last step of the lookup
 *        (`[]` stays); a resource's local folder by its repository's remote; a resource in a repository
 *   DR-2 the store: `defaultResources` of `config/extension_config.<quest>.yaml`, written normalised, other sections
 *        kept; a refusal writes nothing; `[]` removes the section; a hand-written wrong entry is left out on read
 *   DR-3 tomAi_getDefaultResources: each resource with its folder on this machine, or none; the quest checked
 *   DR-4 tomAi_setDefaultResources: replace, add, remove, addProjects (a package's folder; unknown and ambiguous
 *        packages refused); not both forms; nothing written on a refusal
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { parse as parseYaml } from 'yaml';

import { installVscodeStub } from './_vscode-stub.js';
import { withTiming } from './_timing.js';

const EXT_ROOT = path.resolve(__dirname, '..', '..', '..');
const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(EXT_ROOT, '..', '..', '..', 'ztmp', 'vscode_extension_261208_02_cex7_resources-')));
const stub = installVscodeStub({ workspaceFolders: [ROOT] });

import { localFolderOfResource, normalizeDefaultResources, resourceInRepository, withQuestDefaultResources } from '../../utils/defaultResources.js';
import { readDefaultResources, writeDefaultResources } from '../../managers/extensionConfigStore.js';
import { getDefaultResourcesImpl, setDefaultResourcesImpl, type DefaultResourcesDeps } from '../default-resources-tools.js';
import type { WorkspaceProject } from '../../services/workspaceProjects.js';

after(() => { stub.restore(); fs.rmSync(ROOT, { recursive: true, force: true }); });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const QUEST = 'qa';
const CONFIG = path.join(ROOT, '_ai', 'quests', QUEST, 'config', `extension_config.${QUEST}.yaml`);
fs.mkdirSync(path.dirname(CONFIG), { recursive: true });
fs.mkdirSync(path.join(ROOT, '_ai', 'quests', 'qb'), { recursive: true });

const VSCODE = path.join(ROOT, 'tom_ai', 'vscode');
const REPOS = [
    { absolutePath: VSCODE, url: 'git@github.com:al-the-bear/tom_vscode.git' },
    { absolutePath: path.join(ROOT, 'tom_ai', 'core'), url: 'https://github.com/al-the-bear/tom_core' },
];
const project = (name: string, rel: string): WorkspaceProject =>
    ({ id: name, name, path: rel, absolutePath: path.join(ROOT, rel), language: 'typescript', type: 'vscode_extension', natures: [] } as unknown as WorkspaceProject);
const LISTING = [
    project('tom_vscode_extension', 'tom_ai/vscode/tom_vscode_extension'),
    project('tom_core_kernel', 'tom_ai/core/tom_core_kernel'),
    project('twin', 'tom_ai/core/a/twin'),
    project('twin', 'tom_ai/core/b/twin'),
    project('loose', 'elsewhere/loose'),
];

const deps: DefaultResourcesDeps = {
    currentQuest: () => QUEST,
    questExists: (q) => q === QUEST || q === 'qb',
    read: (q) => readDefaultResources(q),
    write: (q, list) => writeDefaultResources(list, q),
    repositories: () => REPOS,
    root: () => ROOT,
    listProjects: async () => LISTING,
};

describe('a quest\'s default resources', () => {
    test('DR-1: the helpers', () => {
        const n = normalizeDefaultResources([
            'git://GitHub.com/al-the-bear/tom_vscode.git#tom_vscode_extension/', 'git://github.com/al-the-bear/tom_vscode#tom_vscode_extension/',
            'named://release/tom_uam@1.1', 'tom_vscode', 42, '',
        ]);
        assert.deepEqual(n.resources, ['git://github.com/al-the-bear/tom_vscode#tom_vscode_extension/', 'named://release/tom_uam@1.1'], 'normal form, once');
        assert.deepEqual(n.refused.map((r) => r.entry), ['tom_vscode', '42', '']);
        assert.ok(n.refused.every((r) => r.reason.length > 0), 'each with its reason');
        assert.deepEqual(withQuestDefaultResources(undefined, ['a']), ['a'], 'nothing found: the quest\'s');
        assert.deepEqual(withQuestDefaultResources([], ['a']), [], 'an explicit [] stays');
        assert.deepEqual(withQuestDefaultResources(['b'], ['a']), ['b']);
        assert.equal(localFolderOfResource('git://github.com/al-the-bear/tom_vscode#tom_vscode_extension/', REPOS), `${VSCODE}/tom_vscode_extension`);
        assert.equal(localFolderOfResource('git://github.com/al-the-bear/tom_core', REPOS), path.join(ROOT, 'tom_ai', 'core'), 'the whole repository');
        assert.equal(localFolderOfResource('git://github.com/someone/else', REPOS), undefined, 'not cloned here');
        assert.equal(localFolderOfResource('named://x', REPOS), undefined, 'no git:// one');
        assert.equal(resourceInRepository('git://github.com/al-the-bear/tom_vscode#a/', 'git@github.com:al-the-bear/tom_vscode.git'), true);
        assert.equal(resourceInRepository('git://github.com/al-the-bear/tom_core', 'git@github.com:al-the-bear/tom_vscode.git'), false);
    });

    test('DR-2: the store', () => {
        fs.writeFileSync(CONFIG, '# the quest\'s settings\ntelegram:\n  defaultChatId: 7\n');
        assert.deepEqual(readDefaultResources(QUEST), [], 'unset: none');
        const w = writeDefaultResources(['git://GitHub.com/al-the-bear/tom_vscode#tom_vscode_extension/'], QUEST);
        assert.deepEqual(w, { ok: true, resources: ['git://github.com/al-the-bear/tom_vscode#tom_vscode_extension/'] });
        const doc = parseYaml(fs.readFileSync(CONFIG, 'utf8'));
        assert.deepEqual(doc.defaultResources, ['git://github.com/al-the-bear/tom_vscode#tom_vscode_extension/']);
        assert.equal(doc.telegram.defaultChatId, 7, 'the other sections stay');
        const refused = writeDefaultResources(['nope'], QUEST);
        assert.equal(refused.ok, false);
        assert.deepEqual(readDefaultResources(QUEST), ['git://github.com/al-the-bear/tom_vscode#tom_vscode_extension/'], 'nothing written');
        fs.writeFileSync(CONFIG, fs.readFileSync(CONFIG, 'utf8').replace('defaultResources:\n', 'defaultResources:\n  - not a resource\n'));
        assert.deepEqual(readDefaultResources(QUEST), ['git://github.com/al-the-bear/tom_vscode#tom_vscode_extension/'], 'a wrong hand-written entry is left out');
        assert.deepEqual(writeDefaultResources([], QUEST), { ok: true, resources: [] });
        assert.equal('defaultResources' in parseYaml(fs.readFileSync(CONFIG, 'utf8')), false, '[] removes the section');
    });

    test('DR-3: tomAi_getDefaultResources', async () => {
        writeDefaultResources(['git://github.com/al-the-bear/tom_vscode#tom_vscode_extension/', 'git://github.com/someone/else', 'named://release/x@1'], QUEST);
        const r: Json = JSON.parse(await withTiming('tomAi_getDefaultResources:typical', () => getDefaultResourcesImpl(deps, {})));
        assert.equal(r.quest, QUEST);
        assert.deepEqual(r.resources, [
            { resource: 'git://github.com/al-the-bear/tom_vscode#tom_vscode_extension/', folder: 'tom_ai/vscode/tom_vscode_extension', absoluteFolder: `${VSCODE}/tom_vscode_extension` },
            { resource: 'git://github.com/someone/else' },
            { resource: 'named://release/x@1' },
        ]);
        assert.deepEqual(JSON.parse(await getDefaultResourcesImpl(deps, { quest: 'qb' })).resources, [], 'another quest: its own (none)');
        assert.match(JSON.parse(await getDefaultResourcesImpl(deps, { quest: 'zz' })).error, /does not exist/);
    });

    test('DR-4: tomAi_setDefaultResources', async () => {
        const set = async (input: Json): Promise<Json> => JSON.parse(await setDefaultResourcesImpl(deps, input));
        const replaced = await withTiming('tomAi_setDefaultResources:replace', () => setDefaultResourcesImpl(deps, { resources: ['named://a'] }));
        assert.deepEqual(JSON.parse(replaced).resources.map((x: Json) => x.resource), ['named://a']);
        const added = await set({ add: ['named://b'], addProjects: ['tom_core_kernel'] });
        assert.deepEqual(added.resources.map((x: Json) => x.resource), ['named://a', 'named://b', 'git://github.com/al-the-bear/tom_core#tom_core_kernel/']);
        assert.equal(added.resources[2].folder, 'tom_ai/core/tom_core_kernel');
        const removed = await set({ remove: ['named://a'] });
        assert.deepEqual(removed.resources.map((x: Json) => x.resource), ['named://b', 'git://github.com/al-the-bear/tom_core#tom_core_kernel/']);
        const before = readDefaultResources(QUEST);
        const bad = await set({ addProjects: ['nope', 'twin', 'loose'] });
        assert.equal(bad.ok, false);
        assert.deepEqual(bad.refused.map((x: Json) => x.entry), ['nope', 'twin', 'loose']);
        assert.match(bad.refused[1].reason, /ambiguous: tom_ai\/core\/a\/twin, tom_ai\/core\/b\/twin/);
        assert.match(bad.refused[2].reason, /lies in no listed repository/);
        assert.equal((await set({ add: ['x y'] })).ok, false, 'no resource');
        assert.deepEqual(readDefaultResources(QUEST), before, 'nothing written on a refusal');
        assert.match((await set({ resources: [], add: ['named://c'] })).error, /not both/);
        assert.match((await set({})).error, /Nothing to set/);
        assert.deepEqual((await set({ resources: [] })).resources, [], '[] clears it');
    });
});
