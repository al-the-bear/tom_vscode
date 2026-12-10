/**
 * The specialised editors on a chosen layer (BP-20; src/utils/layeredConfigEdit.ts): the Prompt Template Editor
 * (src/handlers/globalTemplateEditor-handler.ts), the Process Template Editor
 * (src/handlers/processTemplateEditor-handler.ts) and the Anthropic configurations editor (the shared sub-editor
 * `anthropicConfigurations`, an overlay of the configuration editor), against layers held in memory.
 *
 *   LE-1 the layered edit: the working config takes the target's own values; only changed paths are written, a
 *        removal as remove; where a list comes from and which higher layer hides it; Remove from the layer
 *   LE-2 the Prompt Template Editor: opened with a layer it starts on it (the layers this layout has offered);
 *        per category the list comes from its layer; a change takes the list over into the target layer and
 *        writes only that layer; the list of a lower layer shows as overridden; Remove from the layer brings the
 *        inherited list back; the default target is the root; the command passes the layer on
 *   LE-3 the Process Template Editor: likewise (opened on a layer, the text and its source, save into the layer,
 *        a default text kept when a layer below sets another, Remove from the layer)
 *   LE-4 the Anthropic configurations: the component (the wizard's fields per transport, one default, ids
 *        checked, unknown fields kept) and its overlay in the configuration editor (opened from its row on the
 *        target layer with the source layer, Save into the layer, Remove from the layer); the owner is the overlay
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const stubbed = installVscodeStub({});

import { setExtensionPath } from '../handler_shared.js';
import { applyToContent, changedPaths, listSource, mergedLayers, removeFromLayer, workingConfig, writeChanges, type LayerAccess } from '../../utils/layeredConfigEdit.js';
import { describeConfig, type ConfigLayer, type ConfigLayerEdit, type WritableConfigLayer } from '../../utils/configLayerModel.js';
import { CATEGORY_PATHS, openGlobalTemplateEditor, setTemplateEditorLayerAccess } from '../globalTemplateEditor-handler.js';
import { openProcessTemplateEditor, setProcessTemplateLayerAccess } from '../processTemplateEditor-handler.js';
import { ownerOf } from '../../utils/configKeyOwners.js';
import { handleConfigEditorMessage, type ConfigEditorHost, type ConfigEditorModel } from '../configEditor-handler.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;
const EXT = join(__dirname, '..', '..', '..');
setExtensionPath(EXT);
const read = (...p: string[]): string => readFileSync(join(EXT, ...p), 'utf8');
const REAL = JSON.parse(read('src', 'config', 'tom_vscode_extension.schema.json'));

/** Layers in memory: an access writing into them, and the writes it made. */
function memoryLayers(contents: Partial<Record<string, Record<string, unknown>>>): { access: LayerAccess; layers: ConfigLayer[]; writes: Array<[WritableConfigLayer, ConfigLayerEdit]> } {
    const kinds: Array<[ConfigLayer['kind'], string, boolean]> = [['defaults', 'Defaults', false], ['userGlobal', 'User-global', true], ['root', 'Root', true], ['workspace', 'Workspace folder', true], ['quest', 'Quest', true]];
    const layers: ConfigLayer[] = kinds.map(([kind, label, writable]) => ({ kind, label, exists: true, writable, content: JSON.parse(JSON.stringify(contents[kind] ?? {})), ...(writable ? { file: `/${kind}.json` } : {}) }));
    const writes: Array<[WritableConfigLayer, ConfigLayerEdit]> = [];
    const access: LayerAccess = {
        layers: () => layers,
        write: (layer, edit) => { writes.push([layer, edit]); const l = layers.find((x) => x.kind === layer)!; l.content = applyToContent(l.content as Record<string, unknown>, edit); },
        effective: () => mergedLayers(layers),
    };
    return { access, layers, writes };
}
const ctx = { extensionUri: (stubbed.stub.Uri as Win).file(EXT), subscriptions: [] } as never;
const lastPanel = (): Win => { const panels = (stubbed.stub.window as Win).__webviewPanels as Win[]; return panels[panels.length - 1]; };
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 20));

describe('the specialised editors on a layer', () => {
    test('LAED-1: the layered edit', () => {
        const { access, layers, writes } = memoryLayers({
            defaults: { a: { list: [1] } },
            root: { a: { list: [2] }, keep: 1 },
            workspace: {},
            quest: { a: { list: [3] } },
        });
        const paths = [['a', 'list'], ['a', 'other']];
        const eff = mergedLayers(layers);
        assert.deepEqual(workingConfig(eff, layers, 'workspace', paths), { a: { list: [3] }, keep: 1 }, 'not set in the target: the effective list');
        assert.deepEqual(workingConfig(eff, layers, 'root', paths), { a: { list: [2] }, keep: 1 }, 'the target\'s own list');
        assert.deepEqual(changedPaths({ a: { list: [2] } }, { a: { list: [2, 4], other: 'x' } }, paths), [{ path: ['a', 'list'], value: [2, 4] }, { path: ['a', 'other'], value: 'x' }]);
        assert.equal(writeChanges(access, 'workspace', { a: { list: [3], other: 1 } }, { a: { list: [3, 5] } }, paths), 2);
        assert.deepEqual(writes, [['workspace', { op: 'set', path: ['a', 'list'], value: [3, 5] }], ['workspace', { op: 'remove', path: ['a', 'other'] }]]);
        assert.deepEqual(listSource(layers, 'root', ['a', 'list']), { source: 'root', overriddenBy: 'quest', targetSets: true });
        assert.deepEqual(listSource(layers, 'userGlobal', ['a', 'list']), { source: 'quest', targetSets: false });
        writes.length = 0;
        assert.equal(removeFromLayer(access, 'root', paths), true);
        assert.deepEqual(writes, [['root', { op: 'remove', path: ['a', 'list'] }]]);
        assert.equal(removeFromLayer(access, 'userGlobal', paths), false, 'nothing to remove');
    });

    test('LAED-2: the Prompt Template Editor', async () => {
        const tpl = (id: string): Record<string, unknown> => ({ id, name: id.toUpperCase(), template: `T ${id}` });
        const seeded: Record<string, unknown> = {
            anthropic: {
                profiles: [{ id: 'p1', name: 'P1' }, { id: 'p2', name: 'P2' }],
                userMessageTemplates: [tpl('u1'), tpl('u2')],
                transportRetry: { templates: [tpl('r1'), tpl('r2')] },
                interactiveQuestionsTemplates: [tpl('q1'), tpl('q2')],
            },
            compaction: { templates: [tpl('c1'), tpl('c2')], memoryExtractionTemplates: [tpl('m1'), tpl('m2')] },
            assistPrompts: { templates: [tpl('a1'), tpl('a2')], selected: { grillMe: 'a1' } },
            todoPanel: { doneNotificationTemplate: 'Done ${itemTitle}' },
        };
        const { access, layers, writes } = memoryLayers({ root: seeded });
        setTemplateEditorLayerAccess(access);
        openGlobalTemplateEditor(ctx, { category: 'anthropicUserMessage', layer: 'workspace' });
        const panel = lastPanel();
        const ask = async (msg: Win): Promise<void> => { panel.webview.__receive(msg); await settle(); };
        const allData = (): Win => panel.webview.__posted.filter((m: Win) => m.type === 'allData').pop();
        await ask({ type: 'ready' });
        let data = allData();
        assert.equal(data.target, 'workspace', 'opened with a layer: starts on it');
        assert.deepEqual(data.layers.map((l: Win) => l.kind), ['userGlobal', 'root', 'workspace', 'quest'], 'the layers this layout has');
        assert.deepEqual(data.sources.anthropicUserMessage, { source: 'root', targetSets: false, sourceLabel: 'Root', overriddenByLabel: undefined });

        // Every category stored in the configuration: a change takes its list over into the workspace layer, only there.
        const movable = ['anthropicProfiles', 'anthropicUserMessage', 'compaction', 'memoryExtraction', 'transportRetry', 'interactiveQuestions', 'assistPrompts'];
        for (const category of movable) {
            writes.length = 0;
            const path = CATEGORY_PATHS[category as keyof typeof CATEGORY_PATHS]![0];
            const first = (path.reduce((o: Win, k) => o?.[k], seeded) as Win[])[0].id;
            await ask({ type: 'move', category, itemId: first, direction: 'down' });
            assert.deepEqual(writes.map(([l, e]) => [l, e.op, e.path.join('.')]), [['workspace', 'set', path.join('.')]], `${category}: only the workspace's list`);
            assert.deepEqual(((writes[0][1] as { value: Win[] }).value).map((x) => x.id)[1], first, `${category}: the change applied`);
        }
        writes.length = 0;
        await ask({ type: 'save', category: 'todoDoneNotification', itemId: 'todoDoneNotification', values: { template: 'Finished ${itemTitle}' } });
        assert.deepEqual(writes, [['workspace', { op: 'set', path: ['todoPanel', 'doneNotificationTemplate'], value: 'Finished ${itemTitle}' }]]);
        assert.deepEqual((layers.find((l) => l.kind === 'root')!.content as Win).anthropic.userMessageTemplates.map((t: Win) => t.id), ['u1', 'u2'], 'the root untouched');

        // The workspace's own list now; on the root the root's list shows as overridden.
        await ask({ type: 'requestData', category: 'anthropicUserMessage' });
        assert.deepEqual(allData().sources.anthropicUserMessage, { source: 'workspace', targetSets: true, sourceLabel: 'Workspace folder', overriddenByLabel: undefined });
        assert.deepEqual(allData().categories.find((c: Win) => c.id === 'anthropicUserMessage').items.map((i: Win) => i.id), ['u2', 'u1']);
        await ask({ type: 'setLayer', layer: 'root', category: 'anthropicUserMessage' });
        data = allData();
        assert.deepEqual([data.target, data.sources.anthropicUserMessage.source, data.sources.anthropicUserMessage.overriddenBy], ['root', 'root', 'workspace']);
        assert.deepEqual(data.categories.find((c: Win) => c.id === 'anthropicUserMessage').items.map((i: Win) => i.id), ['u1', 'u2'], 'the root\'s own list');

        // Remove from the workspace (after the confirmation): the inherited list comes back.
        await ask({ type: 'setLayer', layer: 'workspace' });
        const win = stubbed.stub.window as Win;
        const warn = win.showWarningMessage;
        win.showWarningMessage = async () => 'Remove';
        writes.length = 0;
        try { await ask({ type: 'removeFromLayer', category: 'assistPrompts' }); } finally { win.showWarningMessage = warn; }
        assert.deepEqual(writes, [['workspace', { op: 'remove', path: ['assistPrompts', 'templates'] }]], 'the list removed (the choices were never set there)');
        assert.equal(allData().sources.assistPrompts.source, 'root');

        // A layer this layout does not have: the root, the default.
        await ask({ type: 'setLayer', layer: 'questHost' });
        assert.equal(allData().target, 'root');
        // The command passes the configuration editor's layer on.
        assert.match(read('src', 'handlers', 'globalTemplateEditor-handler.ts'), /layer: typeof args\?\.layer === 'string' \? args\.layer : undefined/);
        assert.deepEqual(ownerOf(['anthropic', 'profiles'])?.args?.('quest'), [{ category: 'anthropicProfiles', layer: 'quest' }]);
        panel.dispose();
    });

    test('LAED-3: the Process Template Editor', async () => {
        const { access, writes } = memoryLayers({ root: { processActionTemplates: { proceed: 'Root text' } } });
        setProcessTemplateLayerAccess(access);
        openProcessTemplateEditor(ctx, 'proceed', { layer: 'quest' });
        const panel = lastPanel();
        const ask = async (msg: Win): Promise<void> => { panel.webview.__receive(msg); await settle(); };
        const load = (): Win => panel.webview.__posted.filter((m: Win) => m.type === 'load').pop();
        await ask({ type: 'ready' });
        assert.equal(load().target, 'quest', 'opened with a layer: starts on it');
        assert.equal(load().kinds[0].text, 'Root text', 'the inherited text');
        assert.equal(load().sources.proceed.source, 'root');
        await ask({ type: 'save', templates: { proceed: 'Quest text' } });
        assert.deepEqual(writes.pop(), ['quest', { op: 'set', path: ['processActionTemplates', 'proceed'], value: 'Quest text' }]);
        assert.deepEqual([load().kinds[0].text, load().sources.proceed.targetSets], ['Quest text', true]);
        // The default text is written too: the root sets another one, which it would otherwise show again.
        const dflt = load().kinds[0].defaultText as string;
        await ask({ type: 'save', templates: { proceed: dflt } });
        assert.deepEqual(writes.pop(), ['quest', { op: 'set', path: ['processActionTemplates', 'proceed'], value: dflt }]);
        await ask({ type: 'removeFromLayer', kind: 'proceed' });
        assert.deepEqual(writes.pop(), ['quest', { op: 'remove', path: ['processActionTemplates', 'proceed'] }]);
        assert.equal(load().kinds[0].text, 'Root text', 'the inherited text back');
        // On the root, the default text drops the root's own (no other layer sets one).
        await ask({ type: 'setLayer', layer: 'root' });
        await ask({ type: 'save', templates: { proceed: dflt } });
        assert.deepEqual(writes.pop(), ['root', { op: 'remove', path: ['processActionTemplates', 'proceed'] }]);
        assert.match(read('src', 'handlers', 'processTemplateEditor-handler.ts'), /typeof options\?\.layer === 'string' \? \{ layer: options\.layer \} : undefined/, 'the command passes the layer on');
        assert.deepEqual(ownerOf(['processActionTemplates', 'proceed'])?.args?.('quest'), ['proceed', { layer: 'quest' }]);
        panel.dispose();
    });

    test('LAED-4: the Anthropic configurations', (t) => {
        // The component.
        const w = new JSDOM('<body><div id="root"></div></body>', { runScripts: 'outside-only' }).window as Win;
        t.after(() => w.close());
        w.eval(read('media', 'shared', 'configSubEditors.js'));
        const click = (el: Win): void => { el.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); };
        const change = (el: Win): void => { el.dispatchEvent(new w.Event('change', { bubbles: true })); };
        const plain = (v: unknown): Win => JSON.parse(JSON.stringify(v));
        const root = w.document.getElementById('root');
        const ed = w.TomSubEditors.anthropicConfigurations(root, [
            { id: 'sonnet', name: 'Sonnet', transport: 'direct', model: 'claude-sonnet-4-6', maxTokens: 8192, maxRounds: 20, isDefault: true, historyMode: 'trim_and_summary', promptCachingEnabled: true, toolTrailKeepRounds: 3, rawTurnsKept: 6 },
        ], { sourceLabel: 'Root' });
        assert.match(root.querySelector('.se-layer').textContent, /Root/, 'each card names its layer');
        click(root.querySelector('[data-se="addConfig"]'));
        const cards = root.querySelectorAll('.se-anthropic-config');
        assert.throws(() => ed.getValue(), /no name/);
        cards[1].querySelector('[data-field="name"]').value = 'Agent';
        cards[1].querySelector('[data-field="id"]').value = 'agent';
        const transport = cards[1].querySelector('[data-field="transport"]');
        transport.value = 'agentSdk'; change(transport);
        const agent = root.querySelectorAll('.se-anthropic-config')[1];
        assert.ok(agent.querySelector('[data-field="permissionMode"]'), 'the Agent SDK fields');
        assert.equal(agent.querySelector('[data-field="promptCachingEnabled"]'), null);
        agent.querySelector('[data-field="permissionMode"]').value = 'plan';
        agent.querySelector('[data-source="project"]').checked = true;
        agent.querySelector('[data-field="maxTurns"]').value = '7';
        const pick = agent.querySelector('[data-field="modelPick"]');
        pick.value = '__custom__'; change(pick);
        agent.querySelector('[data-field="model"]').value = 'claude-x';
        const dflt = agent.querySelector('[data-field="isDefault"]');
        dflt.checked = true; change(dflt);
        const v = plain(ed.getValue());
        assert.deepEqual(v[0], { id: 'sonnet', name: 'Sonnet', transport: 'direct', model: 'claude-sonnet-4-6', maxTokens: 8192, maxRounds: 20, isDefault: false, historyMode: 'trim_and_summary', promptCachingEnabled: true, toolTrailKeepRounds: 3, rawTurnsKept: 6, memoryToolsEnabled: false }, 'one default; a field the editor does not show kept');
        assert.deepEqual(v[1], { id: 'agent', name: 'Agent', transport: 'agentSdk', model: 'claude-x', maxTokens: 8192, maxRounds: 20, temperature: 0.5, memoryToolsEnabled: false, isDefault: true, historyMode: 'trim_and_summary', agentSdk: { permissionMode: 'plan', settingSources: ['project'], maxTurns: 7 } });
        root.querySelectorAll('.se-anthropic-config')[1].querySelector('[data-field="id"]').value = 'sonnet';
        assert.throws(() => ed.getValue(), /there twice/);

        // The overlay in the configuration editor, on the workspace layer.
        const { layers, writes } = memoryLayers({ root: { anthropic: { configurations: [{ id: 'sonnet', name: 'Sonnet', transport: 'direct', model: 'claude-sonnet-4-6', maxTokens: 8192, maxRounds: 20 }] } } });
        assert.equal(ownerOf(['anthropic', 'configurations'])?.overlay, 'anthropicConfigurations', 'the owner is the overlay');
        const model: ConfigEditorModel = {
            layers: () => layers, describe: () => describeConfig(layers, REAL), schema: () => REAL, standalone: () => false,
            write: (layer, edit) => { writes.push([layer, edit]); const l = layers.find((x) => x.kind === layer)!; l.content = applyToContent(l.content as Record<string, unknown>, edit); },
        };
        let target = 'workspace';
        const toPage: Win[] = [];
        const host: ConfigEditorHost = { post: (m) => toPage.push(m), getTarget: () => target, setTarget: (l) => { target = l; }, runCommand: () => {} };
        const html = read('media', 'configEditor', 'index.html');
        const p = new JSDOM(`<body>${html.slice(html.indexOf('<body>') + 6, html.indexOf('<script'))}</body>`, { runScripts: 'outside-only' }).window as Win;
        t.after(() => p.close());
        const fromPage: Win[] = [];
        p.acquireVsCodeApi = () => ({ postMessage: (m: Win) => fromPage.push(JSON.parse(JSON.stringify(m))) });
        p.__INIT__ = {};
        p.eval(read('media', 'shared', 'configSubEditors.js'));
        p.eval(read('media', 'configEditor', 'main.js'));
        const pump = (): void => {
            while (fromPage.length) { handleConfigEditorMessage(fromPage.shift(), model, host); }
            while (toPage.length) { p.dispatchEvent(new p.MessageEvent('message', { data: toPage.shift() })); }
        };
        pump();
        const pclick = (el: Win): void => { el.dispatchEvent(new p.MouseEvent('click', { bubbles: true })); };
        const ov = (): Win => p.document.querySelector('.ce-overlay');
        pclick(p.document.querySelector('.key-row[data-key="anthropic.configurations"] [data-action="openEditor"]'));
        assert.match(ov().querySelector('.ce-overlay-where').textContent, /anthropic\.configurations — Save writes it into Workspace folder \(it starts from the value of Root, taken over on Save\)\./);
        assert.equal(ov().querySelector('[data-overlay="remove"]'), null, 'nothing to remove from the workspace yet');
        ov().querySelector('[data-field="maxRounds"]').value = '30';
        pclick(ov().querySelector('[data-overlay="save"]'));
        pump();
        assert.equal(ov(), null);
        const [layer, edit] = writes.pop()!;
        assert.deepEqual([layer, edit.op, edit.path, (edit as Win).value[0].maxRounds], ['workspace', 'set', ['anthropic', 'configurations'], 30]);
        // Now the workspace's own list: Remove from the workspace brings the root's back.
        pclick(p.document.querySelector('.key-row[data-key="anthropic.configurations"] [data-action="openEditor"]'));
        assert.match(ov().querySelector('.ce-overlay-where').textContent, /Save writes it into Workspace folder\./);
        pclick(ov().querySelector('[data-overlay="remove"]'));
        pump();
        assert.deepEqual(writes.pop(), ['workspace', { op: 'remove', path: ['anthropic', 'configurations'] }]);
        assert.equal(ov(), null);
        // On the root, with the workspace's list above: the overlay says it is overridden.
        handleConfigEditorMessage({ type: 'saveOverlay', owner: 'anthropicConfigurations', value: [{ id: 'w', name: 'W', transport: 'direct', model: 'claude-sonnet-4-6', maxTokens: 1, maxRounds: 1 }] }, model, host);
        handleConfigEditorMessage({ type: 'setLayer', layer: 'root' }, model, host);
        pump();
        pclick(p.document.querySelector('.key-row[data-key="anthropic.configurations"] [data-action="openEditor"]'));
        assert.match(ov().querySelector('.ce-overlay-where').textContent, /Overridden by Workspace folder/);
    });
});
