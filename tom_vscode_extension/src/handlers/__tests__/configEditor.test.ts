/**
 * The layer-aware configuration editor (13d_wslayout-3): the state (src/utils/configEditorState.ts), the host's
 * message handling with the layer model mocked (src/handlers/configEditor-handler.ts), the page
 * (media/configEditor/main.js) in a JSDOM, and its wiring.
 *
 *   CE-1 the state: the keys in the Status Page's sections (the longest prefix wins; a key the schema does not know,
 *        or one no section takes, in Unknown keys), the
 *        schema facts per key (type, enum, array item type, $ref), the target layer's value, the layers a write may
 *        go to (only those present; the root when the picked one is not there), a note for one file layer
 *        (standalone, root window), the quest files' own sections read-only, a key a quest cannot set blocked there
 *   CE-2 the messages: load (ready / refresh), layer switch (kept by the host; an unknown layer ignored), take over,
 *        set and remove into the host's target layer, a refused write answering an error and then the state, a link
 *        only to the pages of the settings kept elsewhere
 *   CE-3 the page: the layer picker, a row per key with the value in each layer, the winner, the target and the
 *        overridden mark; typed editors (number, boolean, enum, text, JSON) and the array editor (add, remove,
 *        change entries) sending set; take over and remove; JSON that does not parse shows an error and sends
 *        nothing; the filter; a host error shown
 *   CE-4 the wiring: the command contributed and registered, the Status Page's button and action, the chat panel's
 *        button beside the Status Page's
 *   CE-5 labels and text: every schema leaf has a title, no key of the real schema lands in Unknown keys, the label
 *        and key path shown, the text-area toggle keeping the text and Set sending its line breaks, a multiline key
 *        opened as a text area
 *   CE-6 the structure guard: every owned key (utils/configKeyOwners.ts) renders read-only as a summary with Open
 *        editor, which opens its editor at the target layer (and only an owner's command runs); writes to an owned
 *        key, a set of an unknown key or a structure, and a value against the schema (wrong type, enum, pattern,
 *        minimum, unknown property, missing required field, bad item) are refused with the reason, nothing written;
 *        with the real schema no row offers JSON editing
 *   CE-7 help and the keys nothing reads (vscimpb197): every section (the Status Page's and the others, the quest's own
 *        settings with each field, Unknown keys, the settings kept elsewhere, the quest files) and every schema leaf
 *        has its explanation; the page's `?` button on a section header opens it in place without folding the
 *        section, the one on a key row opens it in a row below, a second click closes it, and it stays open across a
 *        refresh; the removed keys are gone from the schema, a layer that still sets one shows it under Unknown keys,
 *        and no code reads them (the migrations that convert older files aside)
 *   COED-9 the remote control's keys (`remoteControl`), user-global only: the section and its help; every other layer's
 *        column blocked with the reason; a set or take-over into the root, workspace or quest layer refused with the
 *        reason (nothing written), a remove allowed (it clears a hand-written key); a set into the
 *        user-global layer written, checked against the schema first (a port of 80, a range that does not parse)
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import { CONFIG_EDITOR_SECTIONS, CONFIG_SECTION_HELP, buildConfigEditorState, readableKey, sectionOf, schemaInfoAt, type ConfigEditorState } from '../../utils/configEditorState.js';
import { QUEST_SETTINGS } from '../../utils/questSettingsLayers.js';
import { rawTrailMaxFiles, RAW_TRAIL_DEFAULT_MAX_FILES } from '../../utils/rawTrailLimit.js';
import { readdirSync, statSync } from 'node:fs';
import { configKeyPaths, describeConfig, type ConfigLayer, type ConfigLayerEdit, type WritableConfigLayer } from '../../utils/configLayerModel.js';
import { CONFIG_KEY_OWNERS, checkConfigLayerWrite, checkConfigWrite, ownerOf, schemaPlaceOf } from '../../utils/configKeyOwners.js';
import { configEditorState, handleConfigEditorMessage, structureGuard, type ConfigEditorHost, type ConfigEditorModel } from '../configEditor-handler.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;
const ROOT = join(__dirname, '..', '..', '..');
const media = (file: string): string => readFileSync(join(ROOT, 'media', 'configEditor', file), 'utf8');
const src = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');

const SCHEMA = {
    type: 'object',
    properties: {
        compaction: { type: 'object', properties: { disabled: { type: 'boolean' }, runEveryNRounds: { type: 'integer', description: 'Rounds between builds' }, compactionModel: { type: 'string' } } },
        anthropic: { type: 'object', properties: { transportRetry: { type: 'object', properties: { maxAttempts: { type: 'number' } } }, mode: { type: 'string', enum: ['a', 'b'] } } },
        todo: { $ref: '#/definitions/todo' },
    },
    definitions: { todo: { type: 'object', properties: { defaultColumns: { type: 'array', items: { type: 'string' } } } } },
};
function layers(fileLayers: Array<'root' | 'workspace'> = ['root', 'workspace']): ConfigLayer[] {
    const out: ConfigLayer[] = [
        { kind: 'defaults', label: 'Defaults', exists: true, writable: false, content: { compaction: { disabled: true, runEveryNRounds: 15 } } },
        { kind: 'userGlobal', label: 'User-global', file: '/home/u.yaml', exists: false, writable: true, content: {} },
        { kind: 'root', label: 'Root', file: '/r/.tom/x.json', exists: true, writable: true, content: { compaction: { runEveryNRounds: 10 }, todo: { defaultColumns: ['id', 'title'] }, extra: { k: 1 } } },
    ];
    if (fileLayers.includes('workspace')) {
        out.push({ kind: 'workspace', label: 'Workspace folder', file: '/r/ws/.tom/x.json', exists: true, writable: true, content: { compaction: { runEveryNRounds: 12 } } });
    }
    out.push(
        { kind: 'quest', label: 'Quest', file: '/q.yaml', exists: true, writable: true, content: { compaction: { disabled: false } }, sections: { telegram: { defaultChatId: 7 } } },
        { kind: 'questHost', label: 'Quest, this host', file: '/qh.yaml', exists: true, writable: true, content: {}, sections: { cliServer: { autostart: true } } },
        { kind: 'settings', label: 'VS Code settings', exists: true, writable: false, content: {} },
    );
    return out;
}
const blockedIn = (layer: WritableConfigLayer, p: readonly string[]): string | undefined =>
    (layer === 'quest' || layer === 'questHost') && p.join('.') === 'compaction.compactionModel' ? 'the workspace\'s alone' : undefined;
function state(target?: string, fileLayers?: Array<'root' | 'workspace'>, standalone = false): ConfigEditorState {
    const ls = layers(fileLayers);
    return buildConfigEditorState({ layers: ls, views: describeConfig(ls, SCHEMA), schema: SCHEMA, target, standalone, blockedIn });
}
const keyOf = (s: ConfigEditorState, key: string) => s.sections.flatMap((x) => x.keys).find((k) => k.key === key)!;

describe('the configuration editor', () => {
    test('COED-1: the state', () => {
        const s = state();
        assert.deepEqual(s.sections.map((x) => [x.id, x.keys.map((k) => k.key)]), [
            ['compaction', ['compaction.disabled', 'compaction.runEveryNRounds', 'compaction.compactionModel']],
            ['transportRetry', ['anthropic.transportRetry.maxAttempts']],
            ['anthropic', ['anthropic.mode']],
            ['unknown', ['todo.defaultColumns', 'extra.k']],
        ], 'the Status Page\'s order; the keys of a section in the schema\'s order');
        assert.equal(sectionOf(['anthropic', 'transportRetry', 'x']), 'transportRetry', 'the longest prefix wins');
        assert.equal(sectionOf(['anthropicx']), 'unknown', 'by whole segments');
        assert.deepEqual([s.sections.at(-1)!.unknown, s.sections[0].statusPage], [true, true]);
        assert.equal(keyOf(s, 'compaction.runEveryNRounds').label, 'Run every n rounds', 'no title: the key made readable');
        assert.deepEqual(schemaInfoAt(SCHEMA, ['todo', 'defaultColumns']), { type: 'array', itemType: 'string' }, '$ref followed');
        assert.deepEqual(schemaInfoAt(SCHEMA, ['anthropic', 'mode']), { type: 'string', enum: ['a', 'b'] });
        assert.deepEqual(schemaInfoAt(SCHEMA, ['nope']), {});
        const rounds = keyOf(s, 'compaction.runEveryNRounds');
        assert.deepEqual([rounds.winner, rounds.effective, rounds.overridden, rounds.target, rounds.schema.description], ['workspace', 12, true, { set: true, value: 10 }, 'Rounds between builds']);
        assert.deepEqual([s.target, s.targets], ['root', ['userGlobal', 'root', 'workspace', 'quest', 'questHost']]);
        assert.equal(s.layoutNote, undefined);
        assert.deepEqual(s.questSections.map((q) => [q.layer, q.sections]), [['quest', { telegram: { defaultChatId: 7 } }], ['questHost', { cliServer: { autostart: true } }]]);
        assert.deepEqual(s.external.map((e) => e.id), ['timerSchedule', 'telegram', 'chatQuestions']);
        // Another target.
        const q = state('quest');
        assert.deepEqual(keyOf(q, 'compaction.disabled').target, { set: true, value: false });
        assert.match(keyOf(q, 'compaction.compactionModel').blocked ?? '', /workspace's alone/);
        assert.equal(keyOf(state('root'), 'compaction.compactionModel').blocked, undefined);
        // One file layer: no workspace target, a note; a picked layer that is not there falls back to the root.
        const single = state('workspace', ['root']);
        assert.deepEqual([single.target, single.targets], ['root', ['userGlobal', 'root', 'quest', 'questHost']]);
        assert.match(single.layoutNote ?? '', /workspace folder is the root/);
        assert.match(state(undefined, ['root'], true).layoutNote ?? '', /standalone/);
    });

    test('COED-2: the messages, the model mocked', () => {
        let ls = layers();
        const writes: Array<[WritableConfigLayer, ConfigLayerEdit]> = [];
        let fail: string | undefined;
        const model: ConfigEditorModel = {
            layers: () => ls,
            describe: () => describeConfig(ls, SCHEMA),
            write: (layer, edit) => { if (fail) { throw new Error(fail); } writes.push([layer, edit]); },
            schema: () => SCHEMA,
            standalone: () => false,
        };
        const posted: Win[] = [];
        let target: string | undefined;
        const commands: string[] = [];
        const host: ConfigEditorHost = { post: (m) => posted.push(m), getTarget: () => target, setTarget: (l) => { target = l; }, runCommand: (c) => commands.push(c) };
        handleConfigEditorMessage({ type: 'ready' }, model, host);
        assert.equal(posted.pop().type, 'state');
        handleConfigEditorMessage({ type: 'setLayer', layer: 'workspace' }, model, host);
        assert.equal(target, 'workspace');
        assert.equal(posted.pop().target, 'workspace');
        handleConfigEditorMessage({ type: 'setLayer', layer: 'defaults' }, model, host);
        assert.equal(target, 'workspace', 'a layer that is not written here is ignored');
        handleConfigEditorMessage({ type: 'takeOver', path: ['todo', 'defaultColumns'] }, model, host);
        handleConfigEditorMessage({ type: 'set', path: ['todo', 'defaultColumns'], value: ['id'] }, model, host);
        handleConfigEditorMessage({ type: 'remove', path: ['todo', 'defaultColumns'] }, model, host);
        assert.deepEqual(writes, [
            ['workspace', { op: 'takeOver', path: ['todo', 'defaultColumns'] }],
            ['workspace', { op: 'set', path: ['todo', 'defaultColumns'], value: ['id'] }],
            ['workspace', { op: 'remove', path: ['todo', 'defaultColumns'] }],
        ]);
        assert.equal(posted.pop().type, 'state', 'the state after every write');
        // The target the host keeps, not one of the page's.
        ls = layers(['root']);
        handleConfigEditorMessage({ type: 'set', path: ['compaction', 'runEveryNRounds'], value: 2 }, model, host);
        assert.deepEqual(writes.pop(), ['root', { op: 'set', path: ['compaction', 'runEveryNRounds'], value: 2 }], 'no workspace layer any more: the root');
        fail = 'Not saved: x does not parse';
        posted.length = 0;
        handleConfigEditorMessage({ type: 'remove', path: ['extra', 'k'] }, model, host);
        assert.deepEqual(posted.map((m) => m.type), ['error', 'state']);
        assert.equal(posted[0].message, 'Not saved: x does not parse');
        posted.length = 0;
        handleConfigEditorMessage({ type: 'set', path: 'extra.k', value: 1 }, model, host);
        assert.match(posted[0].message, /no key path/);
        handleConfigEditorMessage({ type: 'runCommand', command: 'tomAi.editor.timedRequests' }, model, host);
        handleConfigEditorMessage({ type: 'runCommand', command: 'workbench.action.closeWindow' }, model, host);
        assert.deepEqual(commands, ['tomAi.editor.timedRequests'], 'only the pages of the settings kept elsewhere');
        assert.equal(configEditorState(model, 'quest').target, 'quest');
    });

    test('COED-3: the page', (t) => {
        const html = media('index.html');
        const body = html.slice(html.indexOf('<body>') + 6, html.indexOf('<script'));
        const dom = new JSDOM(`<body>${body}</body>`, { runScripts: 'outside-only' });
        const w = dom.window as Win;
        t.after(() => w.close());
        const posted: Win[] = [];
        w.acquireVsCodeApi = () => ({ postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))) });
        w.__INIT__ = {};
        w.eval(readFileSync(join(ROOT, 'media', 'shared', 'configSubEditors.js'), 'utf8'));
        w.eval(media('main.js'));
        assert.deepEqual(posted.shift(), { type: 'ready' });
        const send = (m: unknown): void => { w.dispatchEvent(new w.MessageEvent('message', { data: m })); };
        send(state('root'));
        const doc = w.document;
        assert.deepEqual([...doc.querySelectorAll('#target option')].map((o: Win) => o.value), ['userGlobal', 'root', 'workspace', 'quest', 'questHost']);
        const row = (key: string): Win => doc.querySelector(`.key-row[data-key="${key}"]`);
        const rounds = row('compaction.runEveryNRounds');
        const cells = [...rounds.querySelectorAll('td.cell')].map((c: Win) => [c.textContent, c.classList.contains('winner'), c.classList.contains('target')]);
        assert.deepEqual(cells, [['15', false, false], ['·', false, false], ['10', false, true], ['12', true, false], ['·', false, false], ['·', false, false], ['·', false, false]]);
        assert.match(rounds.querySelector('.key').textContent, /overridden/);
        assert.equal(row('extra.k').querySelector('.badge'), null, 'one layer sets it: not overridden');
        const click = (el: Win): void => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
        const button = (r: Win, action: string): Win => r.querySelector(`[data-action="${action}"]`);
        // A number.
        rounds.querySelector('.value').value = '7';
        click(button(rounds, 'set'));
        assert.deepEqual(posted.pop(), { type: 'set', path: ['compaction', 'runEveryNRounds'], value: 7 });
        click(button(rounds, 'remove'));
        assert.deepEqual(posted.pop(), { type: 'remove', path: ['compaction', 'runEveryNRounds'] });
        // A boolean the target does not set: take over offered.
        const disabled = row('compaction.disabled');
        assert.equal(button(disabled, 'remove'), null);
        click(button(disabled, 'takeOver'));
        assert.deepEqual(posted.pop(), { type: 'takeOver', path: ['compaction', 'disabled'] });
        disabled.querySelector('.value').checked = true;
        click(button(disabled, 'set'));
        assert.deepEqual(posted.pop(), { type: 'set', path: ['compaction', 'disabled'], value: true });
        // The array: entries changed, one removed, one added.
        const cols = row('todo.defaultColumns');
        const entries = (): Win[] => [...cols.querySelectorAll('.entry')];
        assert.deepEqual(entries().map((e) => e.value), ['id', 'title']);
        entries()[1].value = 'name';
        click(button(cols, 'addEntry'));
        entries()[2].value = 'status';
        click(entries()[0].closest('.entry-row').querySelector('[data-action="removeEntry"]'));
        click(button(cols, 'set'));
        assert.deepEqual(posted.pop(), { type: 'set', path: ['todo', 'defaultColumns'], value: ['name', 'status'] });
        // A key the schema does not know: a summary, Remove only.
        const extra = row('extra.k');
        assert.equal(extra.querySelector('.value'), null, 'no editor');
        assert.match(extra.querySelector('.small-note').textContent, /Not in the schema/);
        assert.deepEqual([button(extra, 'set'), button(extra, 'takeOver')], [null, null]);
        click(button(extra, 'remove'));
        assert.deepEqual(posted.pop(), { type: 'remove', path: ['extra', 'k'] });
        // An enum, the layer switch, the filter, a host error.
        send(state('root'));
        const mode = row('anthropic.mode');
        assert.ok(mode, 'a schema key no layer sets is listed too');
        assert.equal(button(mode, 'takeOver'), null, 'nothing to take over');
        assert.deepEqual([...mode.querySelectorAll('select.value option')].map((o: Win) => o.textContent), ['a', 'b']);
        mode.querySelector('select.value').value = '"b"';
        click(button(mode, 'set'));
        assert.deepEqual(posted.pop(), { type: 'set', path: ['anthropic', 'mode'], value: 'b' });
        doc.getElementById('target').value = 'quest';
        doc.getElementById('target').dispatchEvent(new w.Event('change', { bubbles: true }));
        assert.deepEqual(posted.pop(), { type: 'setLayer', layer: 'quest' });
        send(state('quest'));
        assert.match(row('compaction.compactionModel').querySelector('.actions').textContent, /workspace's alone/);
        assert.equal(button(row('compaction.compactionModel'), 'set'), null, 'blocked: no buttons');
        const f = doc.getElementById('filter');
        f.value = 'defaultcol';
        f.dispatchEvent(new w.Event('input', { bubbles: true }));
        assert.deepEqual([...doc.querySelectorAll('.key-row')].map((r: Win) => r.getAttribute('data-key')), ['todo.defaultColumns']);
        send({ type: 'error', message: 'Not saved: it is locked' });
        assert.match(doc.getElementById('notes').textContent, /it is locked/);
        assert.match(doc.getElementById('body').textContent, /telegram/, 'the quest files\' sections shown');
        click(doc.querySelector('[data-action="runCommand"]'));
        assert.deepEqual(posted.pop(), { type: 'runCommand', command: 'tomAi.editor.timedRequests' });
    });

    test('COED-4: the wiring', () => {
        const pkg = JSON.parse(src('package.json'));
        assert.ok(pkg.contributes.commands.some((c: Win) => c.command === 'tomAi.configurationEditor' && /Configuration Editor/.test(c.title)));
        assert.match(src('src/extension.ts'), /registerConfigurationEditor\(context\)/);
        assert.match(src('src/utils/extensionToolsCatalog.ts'), /command: 'tomAi\.configurationEditor'/, 'in the Editors and pages overview and the Extension Tools overlay');
        assert.match(src('src/handlers/configEditor-handler.ts'), /loadWebviewHtml\(created\.webview, 'configEditor'/, 'through the webview loader');
        const status = src('src/handlers/statusPage-handler.ts');
        assert.match(status, /data-status-action="openConfigurationEditor"/);
        assert.match(status, /case 'openConfigurationEditor':\s*await vscode\.commands\.executeCommand\('tomAi\.configurationEditor', \.\.\.\(typeof message\.section === 'string' && message\.section \? \[message\.section\] : \[\]\)\)/, 'at the section a link names');
        const chat = src('media/chatPanel/main.js');
        assert.match(chat, /data-action="openStatusPage"[^\n]*\n[^\n]*data-action="openConfigurationEditor"/, 'beside the Status Page button');
        assert.match(src('src/handlers/chatPanel-handler.ts'), /case 'openConfigurationEditor':\s*await vscode\.commands\.executeCommand\('tomAi\.configurationEditor'\)/);
    });

    test('COED-5: labels and text areas', (t) => {
        // The real schema: every leaf titled, none in Unknown keys.
        const real = JSON.parse(src('src/config/tom_vscode_extension.schema.json'));
        const leaves = configKeyPaths(real, []);
        assert.ok(leaves.length > 100, `${leaves.length} leaves`);
        assert.deepEqual(leaves.filter((p) => !schemaInfoAt(real, p).title).map((p) => p.join('.')), [], 'every schema leaf has a title');
        const realState = buildConfigEditorState({ layers: [], views: describeConfig([], real), schema: real, standalone: false });
        assert.deepEqual(realState.sections.filter((x) => x.unknown).flatMap((x) => x.keys.map((k) => k.key)), [], 'no known key in Unknown keys');
        assert.ok(!realState.sections.some((x) => x.id === 'other'));
        assert.equal(schemaInfoAt(real, ['processActionTemplates', 'proceed']).multiline, true, 'prompt keys marked multiline');
        assert.equal(readableKey(['a', 'promptInterval']), 'Prompt interval');
        // The page.
        const schema = { type: 'object', properties: { compaction: { type: 'object', properties: {
            compactionModel: { type: 'string', title: 'Compaction model', description: 'The model that compacts' },
            summaryPrompt: { type: 'string', title: 'Summary prompt', format: 'multiline' },
        } } } };
        const ls: ConfigLayer[] = [{ kind: 'root', label: 'Root', file: '/r/.tom/x.json', exists: true, writable: true, content: { compaction: { compactionModel: 'm', summaryPrompt: 'Line 1\nLine 2' } } }];
        const st = buildConfigEditorState({ layers: ls, views: describeConfig(ls, schema), schema, standalone: false });
        const html = media('index.html');
        const dom = new JSDOM(`<body>${html.slice(html.indexOf('<body>') + 6, html.indexOf('<script'))}</body>`, { runScripts: 'outside-only' });
        const w = dom.window as Win;
        t.after(() => w.close());
        const posted: Win[] = [];
        w.acquireVsCodeApi = () => ({ postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))) });
        w.__INIT__ = {};
        w.eval(readFileSync(join(ROOT, 'media', 'shared', 'configSubEditors.js'), 'utf8'));
        w.eval(media('main.js'));
        w.dispatchEvent(new w.MessageEvent('message', { data: st }));
        const doc = w.document;
        const row = (key: string): Win => doc.querySelector(`.key-row[data-key="${key}"]`);
        const click = (el: Win): void => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
        const model = row('compaction.compactionModel');
        assert.equal(model.querySelector('.label').textContent, 'Compaction model');
        assert.equal(model.querySelector('code.path').textContent, 'compaction.compactionModel');
        assert.equal(model.querySelector('td.key').getAttribute('title'), 'The model that compacts');
        // One line → a text area, the typed text kept; Set sends its line breaks; back to one line.
        assert.equal(model.querySelector('.value').tagName, 'INPUT');
        model.querySelector('.value').value = 'typed';
        click(model.querySelector('[data-action="toggleText"]'));
        const area = model.querySelector('.value');
        assert.deepEqual([area.tagName, area.value], ['TEXTAREA', 'typed']);
        area.value = 'a\nb';
        click(model.querySelector('[data-action="set"]'));
        assert.deepEqual(posted.pop(), { type: 'set', path: ['compaction', 'compactionModel'], value: 'a\nb' });
        click(model.querySelector('[data-action="toggleText"]'));
        assert.equal(model.querySelector('.value').tagName, 'INPUT');
        // A multiline key opens as a text area.
        const prompt = row('compaction.summaryPrompt').querySelector('.value');
        assert.deepEqual([prompt.tagName, prompt.value], ['TEXTAREA', 'Line 1\nLine 2']);
    });

    test('COED-6: the structure guard', (t) => {
        const real = JSON.parse(src('src/config/tom_vscode_extension.schema.json'));
        // The registry: every owner's prefixes are keys of the schema (or older places), and the right editors.
        for (const o of CONFIG_KEY_OWNERS) {
            for (const p of o.prefixes) {
                assert.ok(!('refused' in schemaPlaceOf(real, p.split('.'))), `${o.id}: ${p} is in the schema`);
            }
        }
        assert.equal(ownerOf(['anthropic', 'profiles'])?.command, 'tomAi.editor.promptTemplates');
        assert.deepEqual(ownerOf(['assistPrompts', 'templates'])?.args?.('quest'), [{ category: 'assistPrompts', layer: 'quest' }]);
        assert.deepEqual(ownerOf(['processActionTemplates', 'proceed'])?.args?.('root'), ['proceed', { layer: 'root' }]);
        assert.deepEqual([ownerOf(['bridge', 'executables', 'tom_bs'])?.overlay, ownerOf(['bridge', 'executables', 'tom_bs'])?.path], ['executables', ['bridge', 'executables']], 'the Status Page\'s sub-editors are overlays');
        assert.equal(ownerOf(['assistPrompts', 'selected', 'grillMe']), undefined, 'a scalar beside a list is not owned');
        assert.equal(ownerOf(['anthropic', 'profilesx']), undefined, 'by whole segments');
        const templateCategories = src('src/handlers/globalTemplateEditor-handler.ts').match(/CATEGORY_LABELS[^=]*=\s*\{([\s\S]*?)\};/)![1].match(/^\s*(\w+):/gm)!.map((m) => m.trim().replace(':', ''));
        const owned = new Set(CONFIG_KEY_OWNERS.flatMap((o) => o.args?.('root') ?? []).map((a) => (a as { category?: string })?.category).filter(Boolean));
        assert.deepEqual(templateCategories.filter((c) => !owned.has(c)), [], 'every template category stored in the configuration has an owner');
        // Every owned key of the real schema renders read-only with Open editor; no row offers JSON editing.
        const rootContent = { anthropic: { profiles: [{ id: 'p1', name: 'Default' }, { id: 'p2', name: 'Fast' }] }, favorites: [{ label: 'Build' }] };
        const ls: ConfigLayer[] = [
            { kind: 'defaults', label: 'Defaults', exists: true, writable: false, content: {} },
            { kind: 'root', label: 'Root', file: '/r/.tom/x.json', exists: true, writable: true, content: rootContent },
            { kind: 'workspace', label: 'Workspace folder', file: '/r/ws/.tom/x.json', exists: true, writable: true, content: {} },
        ];
        const st = buildConfigEditorState({ layers: ls, views: describeConfig(ls, real), schema: real, target: 'workspace', standalone: false });
        const keys = st.sections.flatMap((x) => x.keys);
        const ownedKeys = keys.filter((k) => k.owner);
        assert.ok(ownedKeys.length >= 20, `${ownedKeys.length} owned keys`);
        const html = media('index.html');
        const dom = new JSDOM(`<body>${html.slice(html.indexOf('<body>') + 6, html.indexOf('<script'))}</body>`, { runScripts: 'outside-only' });
        const w = dom.window as Win;
        t.after(() => w.close());
        const posted: Win[] = [];
        w.acquireVsCodeApi = () => ({ postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))) });
        w.__INIT__ = {};
        w.eval(readFileSync(join(ROOT, 'media', 'shared', 'configSubEditors.js'), 'utf8'));
        w.eval(media('main.js'));
        w.dispatchEvent(new w.MessageEvent('message', { data: st }));
        const doc = w.document;
        const row = (key: string): Win => doc.querySelector(`.key-row[data-key="${key}"]`);
        const click = (el: Win): void => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
        for (const k of ownedKeys) {
            const r = row(k.key);
            assert.ok(r, k.key);
            assert.equal(r.querySelector('.value'), null, `${k.key}: no inline editor`);
            for (const a of ['set', 'takeOver', 'remove']) { assert.equal(r.querySelector(`[data-action="${a}"]`), null, `${k.key}: no ${a}`); }
            posted.length = 0;
            click(r.querySelector('[data-action="openEditor"]'));
            if (k.owner!.overlay) {
                // An overlay: opened here (no command), on the target layer.
                assert.equal(posted.length, 0, k.key);
                assert.ok(doc.querySelector('.ce-overlay'), `${k.key}: its overlay is open`);
                assert.match(doc.querySelector('.ce-overlay-where').textContent, /Workspace folder|Telegram|kept/i, k.key);
                click(doc.querySelector('.ce-overlay [data-overlay="cancel"]'));
                assert.equal(doc.querySelector('.ce-overlay'), null);
            } else {
                assert.deepEqual(posted.pop(), { type: 'openEditor', command: k.owner!.command, args: k.owner!.args }, k.key);
                assert.ok(JSON.stringify(k.owner!.args).includes('"layer":"workspace"'), `${k.key}: at the target layer`);
            }
        }
        const profiles = row('anthropic.profiles');
        assert.deepEqual([...profiles.querySelectorAll('td.cell')].map((c: Win) => c.textContent), ['·', '2 entries: Default, Fast', '·']);
        assert.match(profiles.querySelector('.small-note').textContent, /Prompt Template Editor/);
        assert.equal(doc.querySelectorAll('textarea.json, [data-type="object"]').length, 0, 'no row edits JSON');
        for (const k of keys.filter((x) => x.schema.type === 'object' || (x.schema.type === 'array' && x.schema.itemType === 'object'))) {
            assert.ok(k.owner || k.structured, `${k.key}: a structure is owned or marked`);
            assert.equal(row(k.key).querySelector('[data-action="set"]'), null, `${k.key}: no Set`);
        }
        // The host: Open editor runs only an owner's command at the host's target layer.
        const model: ConfigEditorModel = { layers: () => ls, describe: () => describeConfig(ls, real), write: () => { throw new Error('nothing may be written'); }, schema: () => real, standalone: () => false };
        const commands: Array<[string, unknown[] | undefined]> = [];
        const errors: string[] = [];
        const host: ConfigEditorHost = { post: (m) => { if (m.type === 'error') { errors.push(m.message); } }, getTarget: () => 'workspace', setTarget: () => {}, runCommand: (c, a) => commands.push([c, a]) };
        handleConfigEditorMessage({ type: 'openEditor', command: 'tomAi.editor.promptTemplates', args: [{ category: 'anthropicProfiles', layer: 'workspace' }] }, model, host);
        handleConfigEditorMessage({ type: 'openEditor', command: 'tomAi.editor.promptTemplates', args: [{ category: 'anthropicProfiles', layer: 'root' }] }, model, host);
        handleConfigEditorMessage({ type: 'openEditor', command: 'workbench.action.closeWindow', args: [] }, model, host);
        assert.deepEqual(commands, [['tomAi.editor.promptTemplates', [{ category: 'anthropicProfiles', layer: 'workspace' }]]]);
        // Refused writes: nothing written, the reason answered.
        for (const [type, p, value] of [
            ['set', ['anthropic', 'profiles'], []], ['takeOver', ['favorites'], undefined], ['remove', ['questRefresh', 'anthropic', 'promptInterval'], undefined],
            ['set', ['nope', 'x'], 1], ['set', ['issuePanels', 'common'], {}], ['set', ['compaction', 'runEveryNRounds'], 'ten'],
        ] as Array<['set' | 'takeOver' | 'remove', string[], unknown]>) {
            handleConfigEditorMessage({ type, path: p, value }, model, host);
        }
        assert.equal(errors.length, 6, errors.join('\n'));
        assert.match(errors[0], /edited in the Prompt Template Editor/);
        assert.match(errors[3], /not in the schema/);
        assert.match(errors[4], /a structure/);
        assert.match(errors[5], /must be integer/);
        assert.equal(structureGuard(real, 'remove', ['nope', 'x']), undefined, 'an unknown key can be removed');
        assert.equal(structureGuard(real, 'takeOver', ['issuePanels', 'common']), undefined, 'a structure taken over whole keeps its shape');
        // Each rule of the schema check.
        const S = {
            type: 'object', additionalProperties: false, definitions: { item: { type: 'object', required: ['id'], additionalProperties: false, properties: { id: { type: 'string' }, n: { type: 'integer', minimum: 1 } } } },
            properties: {
                mode: { type: 'string', enum: ['a', 'b'] }, member: { type: 'string', pattern: '^[a-z]*$' }, depth: { type: 'integer', minimum: 0 },
                list: { type: 'array', items: { $ref: '#/definitions/item' } }, names: { type: 'array', items: { type: 'string' } }, flag: { type: 'boolean' },
            },
        };
        const cases: Array<[string[], unknown, RegExp | undefined]> = [
            [['flag'], 'yes', /flag: must be boolean/],
            [['mode'], 'c', /mode: must be equal to one of the allowed values \("a", "b"\)/],
            [['member'], 'Al', /member: must match pattern/],
            [['depth'], -1, /depth: must be >= 0/],
            [['list'], [{ id: 'x', extra: 1 }], /list\.0: must NOT have additional properties \("extra"\)/],
            [['list'], [{ n: 2 }], /list\.0: must have required property 'id'/],
            [['list'], [{ id: 'x', n: 0 }], /list\.0\.n: must be >= 1/],
            [['names'], ['a', 2], /names\.1: must be string/],
            [['other'], 1, /the configuration has no property "other"/],
            [['mode'], 'b', undefined], [['names'], ['a'], undefined], [['list'], [{ id: 'x', n: 3 }], undefined],
        ];
        for (const [p, value, expected] of cases) {
            const reason = checkConfigWrite(S, p, value);
            if (expected) { assert.match(reason ?? '(accepted)', expected, `${p.join('.')} ${JSON.stringify(value)}`); } else { assert.equal(reason, undefined, `${p.join('.')} ${JSON.stringify(value)}`); }
        }
    });

    test('COED-7: the header, the columns, the cells', (t) => {
        // The header (title, bar, layers) is outside the scrolling body.
        const index = media('index.html');
        assert.match(index, /<header class="top">\s*<h1>[\s\S]*id="bar"[\s\S]*id="notes"[\s\S]*<\/header>\s*<div id="body">/);
        assert.match(media('style.css'), /#body \{ flex: 1 1 auto; overflow: auto; \}/);
        const ls = layers();
        (ls.find((l) => l.kind === 'root')!.content as Win).compaction.compactionModel = 'line one\nline two of a long value';
        const st = buildConfigEditorState({ layers: ls, views: describeConfig(ls, SCHEMA), schema: SCHEMA, target: 'root', standalone: false, blockedIn });
        const dom = new JSDOM(`<body>${index.slice(index.indexOf('<body>') + 6, index.indexOf('<script'))}</body>`, { runScripts: 'outside-only' });
        const w = dom.window as Win;
        t.after(() => w.close());
        w.acquireVsCodeApi = () => ({ postMessage: () => undefined });
        w.__INIT__ = {};
        w.eval(readFileSync(join(ROOT, 'media', 'shared', 'configSubEditors.js'), 'utf8'));
        w.eval(media('main.js'));
        w.dispatchEvent(new w.MessageEvent('message', { data: st }));
        const doc = w.document;
        // Short column headers (the full name and the file as tooltip), the same columns in every section.
        const heads = [...doc.querySelector('table.keys').querySelectorAll('th')].map((th: Win) => th.textContent);
        assert.deepEqual(heads, ['Key', 'Defaults', 'User', 'Root', 'Workspace', 'Quest', 'Quest/host', 'VS Code', 'Value in Root']);
        assert.match(doc.querySelector('table.keys th[title^="Workspace folder"]').getAttribute('title'), /Workspace folder: \/r\/ws\/\.tom\/x\.json/);
        const colCounts = [...doc.querySelectorAll('table.keys')].map((tb: Win) => tb.querySelectorAll('col').length);
        assert.ok(colCounts.every((n: number) => n === 9), 'one column set for every section');
        // A long value wraps over its cell, whole.
        const cell = [...doc.querySelector('.key-row[data-key="compaction.compactionModel"]').querySelectorAll('td.cell')].find((c: Win) => c.classList.contains('set'));
        assert.equal(cell.textContent, 'line one\nline two of a long value');
        // The eye button hides the layer columns no key sets (the target stays).
        doc.querySelector('[data-action="toggleEmpty"]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
        assert.deepEqual([...doc.querySelector('table.keys').querySelectorAll('th')].map((th: Win) => th.textContent), ['Key', 'Defaults', 'Root', 'Workspace', 'Quest', 'Value in Root']);
        assert.ok(doc.querySelector('[data-action="toggleEmpty"]').classList.contains('pressed'));
        // The settings kept outside the configuration come first.
        assert.equal(doc.querySelector('#body details.section').getAttribute('data-section'), 'external');
        // `timedRequests` of the configuration is an older place nothing runs: no editor owns it.
        assert.equal(ownerOf(['timedRequests']), undefined);
    });
    test('COED-8: help on every section and key; the keys nothing reads are gone', (t) => {
        const real = JSON.parse(src('src/config/tom_vscode_extension.schema.json'));
        // Every section and every schema leaf has its explanation.
        assert.deepEqual(CONFIG_EDITOR_SECTIONS.filter((x) => !(CONFIG_SECTION_HELP[x.id] ?? '').trim()).map((x) => x.id), [], 'every section has its help');
        assert.deepEqual(Object.keys(CONFIG_SECTION_HELP).filter((id) => !CONFIG_EDITOR_SECTIONS.some((x) => x.id === id)), [], 'no help of a section that is gone');
        for (const spec of QUEST_SETTINGS) {
            assert.ok(spec.help.trim(), `${spec.id}: its help`);
            for (const f of spec.fields) { assert.ok(f.description?.trim(), `${spec.id}.${f.name}: its help`); }
        }
        const leaves = configKeyPaths(real, []);
        assert.deepEqual(leaves.filter((p) => !schemaInfoAt(real, p).help?.trim()).map((p) => p.join('.')), [], 'every schema leaf has its help');
        assert.match(schemaInfoAt(real, ['compaction', 'compactionModel']).help!, /`anthropic:<id>`.*`localLlm:<id>`/, 'the x-help: how the key relates');
        assert.match(schemaInfoAt(real, ['assistPrompts', 'selected', 'grillMe']).help!, /`assistPrompts\.templates`/);
        assert.match(schemaInfoAt(real, ['commandlinePostActions']).help!, /Define Commandline/);
        const st = buildConfigEditorState({ layers: [], views: describeConfig([], real), schema: real, standalone: false, questSettings: {} });
        for (const sec of st.sections) {
            assert.ok(sec.help.trim(), `${sec.id}: help in the state`);
            for (const k of sec.keys) { assert.ok(k.schema.help?.trim(), `${k.key}: help in the state`); }
        }
        assert.ok(st.sections.some((x) => x.id === 'quest-telegram'), 'the quest\'s own settings are shown');
        assert.ok(st.externalHelp.trim() && st.questFilesHelp.trim());

        // The page: `?` on a section header and on a key row.
        const schema = { type: 'object', properties: { compaction: { type: 'object', properties: {
            compactionModel: { type: 'string', title: 'Compaction model', description: 'The model', 'x-help': 'Names `anthropic:<id>` or `localLlm:<id>`.' },
        } } } };
        const ls: ConfigLayer[] = [{ kind: 'root', label: 'Root', file: '/r/.tom/x.json', exists: true, writable: true, content: { compaction: { compactionModel: 'm' }, trail: { maxRawFiles: 5 } } }];
        const pageState = buildConfigEditorState({ layers: ls, views: describeConfig(ls, schema), schema, standalone: false });
        const html = media('index.html');
        const dom = new JSDOM(`<body>${html.slice(html.indexOf('<body>') + 6, html.indexOf('<script'))}</body>`, { runScripts: 'outside-only' });
        const w = dom.window as Win;
        t.after(() => w.close());
        w.acquireVsCodeApi = () => ({ postMessage: () => undefined });
        w.__INIT__ = {};
        w.eval(readFileSync(join(ROOT, 'media', 'shared', 'configSubEditors.js'), 'utf8'));
        w.eval(media('main.js'));
        w.dispatchEvent(new w.MessageEvent('message', { data: pageState }));
        const doc = w.document;
        const click = (el: Win): void => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));
        const section = doc.querySelector('details.section[data-section="compaction"]');
        const sectionHelp = section.querySelector('[data-help-for="section:compaction"]');
        assert.equal(sectionHelp.hidden, true, 'closed at first');
        click(section.querySelector('summary [data-help="section:compaction"]'));
        assert.equal(sectionHelp.hidden, false, 'the section\'s `?` opens its explanation');
        assert.equal(section.open, true, 'without folding the section');
        assert.match(sectionHelp.textContent, /quest history/);
        const keyHelp = doc.querySelector('tr.help-row[data-help-for="key:compaction.compactionModel"]');
        assert.equal(keyHelp.hidden, true);
        const keyButton = doc.querySelector('.key-row[data-key="compaction.compactionModel"] [data-help="key:compaction.compactionModel"]');
        click(keyButton);
        assert.equal(keyHelp.hidden, false, 'the key\'s `?` opens its explanation below the row');
        assert.equal(keyButton.getAttribute('aria-expanded'), 'true');
        assert.deepEqual([...keyHelp.querySelectorAll('code')].map((c: Win) => c.textContent), ['anthropic:<id>', 'localLlm:<id>'], 'code spans kept');
        w.dispatchEvent(new w.MessageEvent('message', { data: pageState }));
        assert.equal(doc.querySelector('tr.help-row[data-help-for="key:compaction.compactionModel"]').hidden, false, 'still open after a refresh');
        click(doc.querySelector('[data-help="key:compaction.compactionModel"]'));
        assert.equal(doc.querySelector('tr.help-row[data-help-for="key:compaction.compactionModel"]').hidden, true, 'a second click closes it');
        assert.ok(doc.querySelector('[data-help="section:unknown"]'), 'Unknown keys has its `?` too');
        assert.ok(doc.querySelector('[data-help="section:external"]'), 'so has the section of the settings kept elsewhere');

        // The removed keys: gone from the schema; a layer that still sets one shows it under Unknown keys.
        const removed = [
            'anthropic.memory.autoExtractMode', 'compaction.backgroundExtractionEnabled',
            'bridge.requestTimeout', 'bridge.restartDelay', 'bridge.maxRestarts', 'bridge.cliServerAutostart',
            'questRefresh.anthropic.promptInterval', 'questRefresh.anthropic.refreshPrompt', 'questRefresh.localLlm.promptInterval',
            'trail.maxRawFiles', 'trail.raw.maxEntries', 'trail.raw.toolResultsMaxAgeDays', 'trail.raw.toolResultsMaxPerSession',
        ];
        for (const key of removed) { assert.deepEqual(schemaInfoAt(real, key.split('.')), {}, `${key}: gone from the schema`); }
        const left: ConfigLayer[] = [{ kind: 'root', label: 'Root', exists: true, writable: true, content: { bridge: { requestTimeout: 5 }, trail: { maxRawFiles: 5, cleanupDays: 3 }, todo: { defaultColumns: ['a'] }, timedRequests: [] } }];
        const leftState = buildConfigEditorState({ layers: left, views: describeConfig(left, real), schema: real, standalone: false });
        assert.deepEqual(leftState.sections.find((x) => x.unknown)!.keys.map((k) => k.key).sort(),
            ['bridge.requestTimeout', 'timedRequests', 'todo.defaultColumns', 'trail.cleanupDays', 'trail.maxRawFiles'], 'set by a layer: Unknown keys');
        // No code reads them: the sources of src/ without the tests and the migrations that convert older files.
        const migrations = /(aiFormatMigration|aiFormatVersion|formatV11|extensionConfigStore|localLlmProfileMigration|copilotLeftovers|questKeeperMigration)/;
        const sources: string[] = [];
        const walk = (dir: string): void => {
            for (const name of readdirSync(dir)) {
                const full = join(dir, name);
                if (statSync(full).isDirectory()) { if (name !== '__tests__') { walk(full); } continue; }
                if (/\.(ts|js)$/.test(name) && !migrations.test(full)) { sources.push(readFileSync(full, 'utf8')); }
            }
        };
        walk(join(ROOT, 'src'));
        walk(join(ROOT, 'media'));
        const code = sources.join('\n');
        for (const token of ['autoExtractMode', 'backgroundExtractionEnabled', 'AUTO_EXTRACT_MODES', 'cliServerAutostart', 'questRefresh', 'QuestRefresh', 'quest-refresh-service', 'refreshSessions']) {
            assert.ok(!code.includes(token), `nothing reads ${token}`);
        }
        // The configuration's timedRequests (`tomAi.editor.timedRequests` and `tomAi.timedRequests.*` are the timed requests' own editor and settings).
        assert.doesNotMatch(code, /\)\.timedRequests\b|\bconfig\b[^\n]*\.timedRequests\b/, 'nothing reads the configuration\'s timedRequests');
        assert.doesNotMatch(src('src/handlers/globalTemplateEditor-handler.ts'), /timedRequests|Timed Requests/, 'the template editor has no Timed Requests category');
        assert.doesNotMatch(src('src/utils/tomAiConfiguration.ts'), /requestTimeout|restartDelay|maxRestarts|defaultColumns/, 'the defaults set none of them');
        assert.doesNotMatch(src('src/services/tool-result-store.ts'), /raw\.toolResultsMax/, 'the tool results\' retention: the trail keys only');
        assert.equal(rawTrailMaxFiles({ maxRawFiles: 5 }), RAW_TRAIL_DEFAULT_MAX_FILES, 'the flat trail.maxRawFiles is not read');
        assert.equal(rawTrailMaxFiles({ raw: { maxRawFiles: 5 } }), 5);
    });
    test('COED-9: the remote control keys, user-global only', () => {
        const real = JSON.parse(src('src/config/tom_vscode_extension.schema.json')) as unknown;
        const section = CONFIG_EDITOR_SECTIONS.find((x) => x.id === 'remoteControl');
        assert.deepEqual([section?.title, section?.statusPage], ['Remote control', true]);
        assert.match(CONFIG_SECTION_HELP.remoteControl ?? '', /user-global file only/);
        let ls = layers();
        const writes: Array<[WritableConfigLayer, ConfigLayerEdit]> = [];
        const model: ConfigEditorModel = {
            layers: () => ls,
            describe: () => describeConfig(ls, real),
            write: (layer, edit) => { writes.push([layer, edit]); },
            schema: () => real,
            standalone: () => false,
        };
        // The state: the remote keys in their section, blocked in every layer but the user-global one.
        for (const target of ['root', 'workspace', 'quest', 'questHost'] as const) {
            const port = configEditorState(model, target).sections.find((x) => x.id === 'remoteControl')!.keys.find((k) => k.key === 'remoteControl.port')!;
            assert.match(port.blocked ?? '', /user-global file only/, `blocked in ${target}`);
        }
        const ug = configEditorState(model, 'userGlobal').sections.find((x) => x.id === 'remoteControl')!;
        assert.deepEqual(ug.keys.map((k) => k.key), [
            'remoteControl.enabled', 'remoteControl.startOnStartup', 'remoteControl.masterQuest', 'remoteControl.port', 'remoteControl.localNetwork',
            'remoteControl.lanRanges', 'remoteControl.vpnRanges', 'remoteControl.push.enabled',
            ...['question', 'mdBrowser', 'processDecision', 'decisionTodo', 'attention', 'failed', 'checkpoint', 'queueHeld', 'answer', 'message', 'runFinished'].map((k) => `remoteControl.push.events.${k}`),
            'remoteControl.push.contact',
        ], 'every key of the section');
        assert.ok(ug.keys.every((k) => !k.blocked), 'the user-global column is writable');
        // The messages: refused elsewhere with the reason, nothing written.
        const posted: Win[] = [];
        let target: string | undefined = 'root';
        const host: ConfigEditorHost = { post: (m) => posted.push(m), getTarget: () => target, setTarget: (l) => { target = l; }, runCommand: () => undefined };
        for (const t of ['root', 'workspace', 'quest', 'questHost']) {
            target = t;
            posted.length = 0;
            handleConfigEditorMessage({ type: 'set', path: ['remoteControl', 'port'], value: 19500 }, model, host);
            assert.match(posted[0]?.message ?? '', /Not saved: remoteControl\.port may not be written to .*the remote control is set up in the user-global file only/, `refused in ${t}`);
            handleConfigEditorMessage({ type: 'takeOver', path: ['remoteControl', 'enabled'] }, model, host);
        }
        assert.deepEqual(writes, [], 'nothing written outside the user-global layer');
        // A hand-written key in the root: Remove clears it.
        ls = layers().map((l) => (l.kind === 'root' ? { ...l, content: { ...l.content, remoteControl: { port: 19500 } } } : l));
        target = 'root';
        handleConfigEditorMessage({ type: 'remove', path: ['remoteControl', 'port'] }, model, host);
        assert.deepEqual(writes.pop(), ['root', { op: 'remove', path: ['remoteControl', 'port'] }]);
        // The user-global layer: written, checked against the schema first.
        target = 'userGlobal';
        handleConfigEditorMessage({ type: 'set', path: ['remoteControl', 'port'], value: 19500 }, model, host);
        assert.deepEqual(writes.pop(), ['userGlobal', { op: 'set', path: ['remoteControl', 'port'], value: 19500 }]);
        posted.length = 0;
        handleConfigEditorMessage({ type: 'set', path: ['remoteControl', 'port'], value: 80 }, model, host);
        assert.match(posted[0]?.message ?? '', /remoteControl\.port: must be >= 1024/);
        posted.length = 0;
        handleConfigEditorMessage({ type: 'set', path: ['remoteControl', 'vpnRanges'], value: ['10.8.0.0/99x'] }, model, host);
        assert.match(posted[0]?.message ?? '', /remoteControl\.vpnRanges\.0: must match pattern/);
        handleConfigEditorMessage({ type: 'set', path: ['remoteControl', 'port'], value: 65535 }, model, host);
        assert.equal(writes.length, 0, 'refused values are not written');
        // The check every write goes through.
        assert.match(checkConfigLayerWrite(real, 'quest', ['remoteControl', 'push', 'contact'], 'a@b') ?? '', /the quest's file/);
        assert.equal(checkConfigLayerWrite(real, 'userGlobal', ['remoteControl', 'push', 'contact'], 'a@b'), undefined);
        assert.match(checkConfigLayerWrite(real, 'userGlobal', ['remoteControl', 'push', 'contact'], 'nobody') ?? '', /must match pattern/);
        assert.equal(checkConfigLayerWrite(real, 'quest', ['compaction', 'runEveryNRounds'], 3), undefined, 'other keys: every layer');
    });
});
