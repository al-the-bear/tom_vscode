/**
 * The layer model of the configuration (13d_wslayout-2, src/utils/configLayerModel.ts and TomAiConfiguration's
 * layers() / describeLayers() / writeLayer() / updateSection(…, layer)).
 *
 *   LM-1 the pure model: a key's value in each layer, the winner, overridden or not; the key paths are the schema's
 *        leaves (an array, a map: one value) and every other key a layer sets; take over / set / remove on a layer's
 *        content (empty objects pruned, take over of an unset key refused)
 *   LM-2 the layers of a window across all seven: defaults, user-global, root, workspace, quest, quest-host and the
 *        VS Code settings set explicitly; values and winner per layer; the quest files' other sections read-only as
 *        their own view; a file that does not parse marked unreadable
 *   LM-3 take over / set / remove in each writable layer, each write into that layer's file only (the other
 *        sections and keys of the file kept); an array taken over as a whole, then edited; a key the quest cannot
 *        set refused in the quest layers; the defaults and the settings refused
 *   LM-4 the workspace layer's file created on its first write; updateSection writes into a picked layer only what
 *        differs from the merged view, and into the root file when none is picked
 *   LM-5 one file layer: a window whose workspace folder is the root, and a standalone layout (no root above);
 *        a write into the workspace layer refused there
 *   LM-6 two writers writing into the workspace layer 1 ms apart (child processes, the harness of 02_wslayout-5):
 *        every key of both kept, the root file untouched, no lock left
 */

import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

const EXT = path.resolve(__dirname, '..', '..', '..');
const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261201_13d_wslayout-2_')));
after(() => { fs.rmSync(SANDBOX, { recursive: true, force: true }); });
const HOME = path.join(SANDBOX, 'home');
fs.mkdirSync(path.join(HOME, '.tom', 'vscode'), { recursive: true });
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;
const QUEST = 'q1';
const WORKER = path.join(__dirname, '_configWriter.worker.js');

import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({ workspaceFolders: [path.join(SANDBOX, 'none')] });

import { TomAiConfiguration } from '../tomAiConfiguration.js';
import { resetLayoutForTests } from '../workspaceLayout.js';
import { configLockPath } from '../lockedConfigWrite.js';
import { hostSlugOf } from '../hostSlug.js';
import {
    applyLayerEdit, configKeyPaths, describeConfigKey, removeAt, type ConfigLayer, type ConfigLayerKind,
} from '../configLayerModel.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const userFile = path.join(HOME, '.tom', 'vscode', 'tom_vscode_extension.user.yaml');

let tick = 0;
function write(file: string, value: unknown): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof value === 'string' ? value : /\.ya?ml$/.test(file) ? stringifyYaml(value) : JSON.stringify(value, null, 2));
    tick += 10;
    const t = new Date(Date.now() + tick * 1000);
    fs.utimesSync(file, t, t);
}
const readJson = (file: string): Json => JSON.parse(fs.readFileSync(file, 'utf8'));
const readYaml = (file: string): Json => parseYaml(fs.readFileSync(file, 'utf8'));

let count = 0;
interface Tree { root: string; ws: string; rootFile: string; wsFile: string; questFile: string; hostFile: string }
/** A root with a workspace folder below it (`ws: 'root'`: the root itself; `standalone`: no root marker). */
function tree(shape: 'nested' | 'root' | 'standalone' = 'nested'): Tree {
    const root = path.join(SANDBOX, `t${++count}`);
    const ws = shape === 'root' || shape === 'standalone' ? root : path.join(root, 'group', 'container');
    fs.mkdirSync(path.join(root, '.tom'), { recursive: true });
    if (shape !== 'standalone') { fs.writeFileSync(path.join(root, '.tom', 'tom_root.yaml'), 'version: 1\n'); }
    fs.mkdirSync(path.join(ws, '.tom'), { recursive: true });
    const qdir = path.join(ws, '_ai', 'quests', QUEST, 'config');
    fs.mkdirSync(qdir, { recursive: true });
    return {
        root, ws,
        rootFile: path.join(root, '.tom', 'tom_vscode_extension.json'),
        wsFile: path.join(ws, '.tom', 'tom_vscode_extension.json'),
        questFile: path.join(qdir, `extension_config.${QUEST}.yaml`),
        hostFile: path.join(qdir, `extension_config.${hostSlugOf()}.${QUEST}.yaml`),
    };
}
/** TomAiConfiguration of this process on the tree's workspace folder; `settings`: VS Code settings set explicitly. */
/** The window's layout, standalone when the tree is (the sandbox lies below a real root, which the layout would find). */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const layoutModule = require('../workspaceLayout.js') as Json;
const realGetLayout = layoutModule.getLayout;
after(() => { layoutModule.getLayout = realGetLayout; });
function config(t: Tree, settings: Record<string, unknown> = {}, standalone = false): TomAiConfiguration {
    layoutModule.getLayout = standalone
        ? () => { const l = realGetLayout(); return l ? { ...l, root: t.root, standalone: true, configLayers: [path.join(t.root, '.tom')] } : l; }
        : realGetLayout;
    const stub = installVscodeStub({ workspaceFolders: [t.ws] });
    (stub.stub.workspace as Json).workspaceFile = { fsPath: path.join(t.ws, `${QUEST}.code-workspace`), scheme: 'file' };
    const original = (stub.stub.workspace as Json).getConfiguration;
    (stub.stub.workspace as Json).getConfiguration = (section: string) => {
        const base = original(section);
        return section !== 'tomAi' ? base : { ...base, inspect: (key: string) => (key in settings ? { key, globalValue: settings[key] } : undefined) };
    };
    resetLayoutForTests();
    (TomAiConfiguration as Json)._instance = undefined;
    TomAiConfiguration.init({} as Json);
    const tc = TomAiConfiguration.instance;
    assert.ok(tc.configPath.startsWith(t.root + path.sep), `the target ${tc.configPath} is not in ${t.root}`);
    return tc;
}
/** Every file layer sets `probe.<its name>` and the keys of the layers below it. */
function fill(t: Tree): void {
    write(userFile, { probe: { user: 'user', root: 'user', ws: 'user', quest: 'user', host: 'user', settings: 'user' } });
    write(t.rootFile, { probe: { root: 'root', ws: 'root', quest: 'root', host: 'root', settings: 'root' }, todo: { defaultColumns: ['r1', 'r2'] }, rootOnly: 1 });
    if (t.wsFile !== t.rootFile) { write(t.wsFile, { probe: { ws: 'ws', quest: 'ws', host: 'ws', settings: 'ws' }, wsOnly: true }); }
    write(t.questFile, { telegram: { defaultChatId: 7 }, config: { probe: { quest: 'quest', host: 'quest', settings: 'quest' } } });
    write(t.hostFile, { questRefresh: { panels: { a: 1 } }, config: { probe: { host: 'host', settings: 'host' } } });
}
/** The VS Code setting `tomAi.probe.settings`, set explicitly. */
const SETTINGS = Object.fromEntries([['probe.settings', 'settings']]);
const kinds = (layers: ConfigLayer[]): ConfigLayerKind[] => layers.map((l) => l.kind);

describe('the layer model of the configuration', () => {
    test('LM-1: the pure model', () => {
        const layers: ConfigLayer[] = [
            { kind: 'defaults', label: 'd', exists: true, writable: false, content: { a: { x: 1, y: 1 }, list: [1] } },
            { kind: 'root', label: 'r', exists: true, writable: true, content: { a: { x: 2 }, map: { k1: { v: 1 } }, extra: { deep: { z: true } } } },
            { kind: 'quest', label: 'q', exists: true, writable: true, content: { a: { x: 3 }, list: [9, 8] } },
        ];
        const x = describeConfigKey(layers, ['a', 'x']);
        assert.deepEqual(x.values.map((v) => [v.layer, v.set, v.value]), [['defaults', true, 1], ['root', true, 2], ['quest', true, 3]]);
        assert.deepEqual([x.winner, x.effective, x.overridden, x.key], ['quest', 3, true, 'a.x']);
        const y = describeConfigKey(layers, ['a', 'y']);
        assert.deepEqual([y.winner, y.effective, y.overridden], ['defaults', 1, false]);
        assert.deepEqual(describeConfigKey(layers, ['list']).effective, [9, 8], 'an array replaces');
        const none = describeConfigKey(layers, ['nope']);
        assert.deepEqual([none.winner, none.effective, none.overridden], [undefined, undefined, false]);
        const schema = { type: 'object', properties: { a: { type: 'object', properties: { x: { type: 'number' }, w: { type: 'string' } } }, map: { type: 'object', additionalProperties: true }, ref: { $ref: '#/definitions/r' } }, definitions: { r: { type: 'object', properties: { inner: { type: 'boolean' } } } } };
        assert.deepEqual(configKeyPaths(schema, layers).map((p) => p.join('.')), ['a.x', 'a.w', 'map', 'ref.inner', 'a.y', 'list', 'extra.deep.z'],
            'the schema\'s leaves first ($ref followed, a map one value), then the layers\' other keys');
        // Edits of a layer's content.
        assert.deepEqual(applyLayerEdit({ b: 1 }, { op: 'takeOver', path: ['list'] }, { set: true, value: [9, 8] }), { b: 1, list: [9, 8] });
        assert.deepEqual(applyLayerEdit({}, { op: 'set', path: ['a', 'x'], value: 5 }, { set: false }), { a: { x: 5 } });
        assert.deepEqual(applyLayerEdit({ a: { x: 5 }, b: 1 }, { op: 'remove', path: ['a', 'x'] }, { set: false }), { b: 1 }, 'an emptied object pruned');
        assert.throws(() => applyLayerEdit({}, { op: 'takeOver', path: ['nope'] }, { set: false }), /nothing to take over/);
        assert.deepEqual(removeAt({ a: 1 }, ['x', 'y']), { a: 1 }, 'removing what is not there changes nothing');
    });

    test('LM-2: the layers of a window, values and winner per layer', () => {
        const t = tree();
        fill(t);
        write(t.hostFile, 'config: [unclosed\n');
        let tc = config(t, SETTINGS);
        let layers = tc.layers();
        assert.deepEqual(kinds(layers), ['defaults', 'userGlobal', 'root', 'workspace', 'quest', 'questHost', 'settings']);
        assert.equal(layers.find((l) => l.kind === 'questHost')?.unreadable, true, 'a file that does not parse is marked');
        fill(t);
        tc = config(t, SETTINGS);
        layers = tc.layers();
        assert.deepEqual(layers.map((l) => l.file), [undefined, userFile, t.rootFile, t.wsFile, t.questFile, t.hostFile, undefined]);
        const views = tc.describeLayers();
        const view = (key: string) => views.find((v) => v.key === key)!;
        for (const [key, winner] of [['probe.user', 'userGlobal'], ['probe.root', 'root'], ['probe.ws', 'workspace'], ['probe.quest', 'quest'], ['probe.host', 'questHost'], ['probe.settings', 'settings']] as const) {
            assert.equal(view(key).winner, winner, key);
            assert.equal(view(key).overridden, key !== 'probe.user', `${key} overridden`);
        }
        assert.deepEqual(view('probe.host').values.filter((v) => v.set).map((v) => [v.layer, v.value]),
            [['userGlobal', 'user'], ['root', 'root'], ['workspace', 'ws'], ['quest', 'quest'], ['questHost', 'host']]);
        assert.equal(view('trail.summary.promptsFilePattern').winner, 'defaults', 'a schema key only the defaults set');
        assert.deepEqual(view('todo.defaultColumns').effective, ['r1', 'r2']);
        assert.deepEqual(layers.find((l) => l.kind === 'quest')?.sections, { telegram: { defaultChatId: 7 } }, 'the subsystem sections, read-only');
        assert.deepEqual(layers.find((l) => l.kind === 'questHost')?.sections, { questRefresh: { panels: { a: 1 } } });
        const fromQuestFiles = views.filter((v) => v.values.some((x) => (x.layer === 'quest' || x.layer === 'questHost') && x.set)).map((v) => v.key);
        assert.deepEqual(fromQuestFiles.sort(), ['probe.host', 'probe.quest', 'probe.settings'], 'the subsystem sections are no configuration keys');
        assert.equal(layers.find((l) => l.kind === 'settings')?.writable, false);
    });

    test('LM-3: take over, set and remove in each writable layer', () => {
        const t = tree();
        fill(t);
        const tc = config(t);
        const files: Record<string, string> = { userGlobal: userFile, root: t.rootFile, workspace: t.wsFile, quest: t.questFile, questHost: t.hostFile };
        const readLayer = (layer: string): Json => {
            const f = files[layer];
            const doc = /\.ya?ml$/.test(f) ? readYaml(f) : readJson(f);
            return layer === 'quest' || layer === 'questHost' ? (doc.config ?? {}) : doc;
        };
        let effective = ['r1', 'r2'];
        for (const layer of ['userGlobal', 'root', 'workspace', 'quest', 'questHost'] as const) {
            const others = Object.fromEntries(Object.entries(files).filter(([k]) => k !== layer).map(([k, f]) => [k, fs.readFileSync(f, 'utf8')]));
            tc.writeLayer(layer, { op: 'takeOver', path: ['todo', 'defaultColumns'] });
            assert.deepEqual(readLayer(layer).todo.defaultColumns, effective, `${layer}: the effective array taken over whole`);
            tc.writeLayer(layer, { op: 'set', path: ['todo', 'defaultColumns'], value: [...effective, layer] });
            assert.deepEqual(readLayer(layer).todo.defaultColumns, [...effective, layer], `${layer}: then edited there`);
            // The user-global file lies under the root's, which sets the array too.
            if (layer !== 'userGlobal') { effective = [...effective, layer]; }
            assert.deepEqual(tc.getSection<{ defaultColumns?: string[] }>('todo')!.defaultColumns, effective, `${layer}: effective`);
            for (const [k, before] of Object.entries(others)) { assert.equal(fs.readFileSync(files[k], 'utf8'), before, `${layer}: ${k} untouched`); }
        }
        assert.deepEqual(readYaml(t.questFile).telegram, { defaultChatId: 7 }, 'the quest file\'s other sections kept');
        assert.equal(readJson(t.rootFile).rootOnly, 1, 'the root file\'s other keys kept');
        // Remove: back to the inherited value, layer by layer from the top.
        tc.writeLayer('questHost', { op: 'remove', path: ['todo', 'defaultColumns'] });
        assert.deepEqual(tc.getSection<{ defaultColumns?: string[] }>('todo')!.defaultColumns, ['r1', 'r2', 'root', 'workspace', 'quest']);
        assert.equal(readYaml(t.hostFile).config.todo, undefined, 'the emptied object pruned');
        for (const layer of ['quest', 'workspace', 'root'] as const) { tc.writeLayer(layer, { op: 'remove', path: ['todo', 'defaultColumns'] }); }
        assert.deepEqual(tc.getSection<{ defaultColumns?: string[] }>('todo')!.defaultColumns, ['r1', 'r2', 'userGlobal'], 'the user-global value shows again');
        // Refused.
        assert.throws(() => tc.writeLayer('quest', { op: 'set', path: ['compaction', 'compactionModel'], value: 'localLlm:x' }), /workspace's alone/);
        assert.throws(() => tc.writeLayer('defaults' as never, { op: 'set', path: ['x'], value: 1 }), /not written here/);
        assert.throws(() => tc.writeLayer('settings' as never, { op: 'set', path: ['x'], value: 1 }), /not written here/);
    });

    test('LM-4: the workspace file created on first write; updateSection into a picked layer', async () => {
        const t = tree();
        write(t.rootFile, { bridge: { requestTimeout: 1000 }, extra: { a: 1, b: 2 } });
        const tc = config(t);
        assert.equal(fs.existsSync(t.wsFile), false);
        assert.equal(tc.layers().find((l) => l.kind === 'workspace')?.exists, false, 'the workspace layer is there, its file not yet');
        tc.writeLayer('workspace', { op: 'set', path: ['extra', 'b'], value: 3 });
        assert.deepEqual(readJson(t.wsFile), { extra: { b: 3 } }, 'created with only the key written');
        assert.deepEqual(tc.getSection('extra'), { a: 1, b: 3 });
        const rootBefore = fs.readFileSync(t.rootFile, 'utf8');
        await tc.updateSection('extra', { a: 1, b: 3, c: 4 }, 'quest');
        assert.deepEqual(readYaml(t.questFile), { config: { extra: { c: 4 } } }, 'only what differs from the merged view');
        assert.equal(fs.readFileSync(t.rootFile, 'utf8'), rootBefore, 'the root file untouched');
        await tc.updateSection('bridge', { ...tc.getBridge(), requestTimeout: 2000 });
        assert.equal(readJson(t.rootFile).bridge.requestTimeout, 2000, 'no layer picked: the root file');
        assert.deepEqual(readJson(t.wsFile), { extra: { b: 3 } }, 'the workspace file untouched');
    });

    test('LM-5: one file layer — the root as workspace folder, and a standalone layout', () => {
        for (const shape of ['root', 'standalone'] as const) {
            const t = tree(shape);
            write(t.rootFile, { extra: { a: 1 } });
            const tc = config(t, {}, shape === 'standalone');
            const layers = tc.layers();
            assert.deepEqual(kinds(layers), ['defaults', 'userGlobal', 'root', 'quest', 'questHost', 'settings'], shape);
            assert.equal(layers.find((l) => l.kind === 'root')?.label, shape === 'standalone' ? 'Workspace file (standalone)' : 'Root file');
            assert.throws(() => tc.writeLayer('workspace', { op: 'set', path: ['extra', 'a'], value: 2 }), /no workspace layer of its own/);
            tc.writeLayer('root', { op: 'set', path: ['extra', 'a'], value: 2 });
            assert.deepEqual(readJson(t.rootFile), { extra: { a: 2 } });
        }
    });

    test('LM-6: two writers into the workspace layer 1 ms apart', { timeout: 120_000 }, async () => {
        const t = tree();
        write(t.rootFile, { marker: { here: true } });
        const rootBefore = fs.readFileSync(t.rootFile, 'utf8');
        const start = Date.now() + 800;
        const run = (section: string, offset: number): Promise<{ code: number | null; out: string; err: string }> => new Promise((resolve) => {
            const job = { ws: t.ws, root: t.root, home: HOME, start, period: 20, count: 60, offset, section, writer: section, layer: 'workspace' };
            const child = spawn(process.execPath, [WORKER, JSON.stringify(job)], { stdio: ['ignore', 'pipe', 'pipe'] });
            let out = ''; let err = '';
            child.stdout.on('data', (d) => { out += String(d); });
            child.stderr.on('data', (d) => { err += String(d); });
            child.on('exit', (code) => resolve({ code, out, err }));
        });
        const results = await Promise.all([run('a*', 0), run('b*', 1)]);
        for (const r of results) { assert.equal(r.code, 0, r.err); assert.match(r.out, /done 0/, r.err); }
        const final = readJson(t.wsFile);
        const missing: string[] = [];
        for (let i = 0; i < 60; i++) {
            if (final[`a${i}`] !== i) { missing.push(`a${i}`); }
            if (final[`b${i}`] !== i) { missing.push(`b${i}`); }
        }
        assert.deepEqual(missing, [], 'every key of both writers kept');
        assert.equal(fs.readFileSync(t.rootFile, 'utf8'), rootBefore, 'the root file untouched');
        assert.equal(fs.existsSync(configLockPath(t.wsFile)), false, 'no lock left');
    });
});
