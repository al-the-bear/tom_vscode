/**
 * The layer-aware configuration editor (13d_wslayout-3): the state (src/utils/configEditorState.ts), the host's
 * message handling with the layer model mocked (src/handlers/configEditor-handler.ts), the page
 * (media/configEditor/main.js) in a JSDOM, and its wiring.
 *
 *   CE-1 the state: the keys in the Status Page's sections (the longest prefix wins, the rest in Other keys), the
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
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import { buildConfigEditorState, sectionOf, schemaInfoAt, type ConfigEditorState } from '../../utils/configEditorState.js';
import { describeConfig, type ConfigLayer, type ConfigLayerEdit, type WritableConfigLayer } from '../../utils/configLayerModel.js';
import { configEditorState, handleConfigEditorMessage, type ConfigEditorHost, type ConfigEditorModel } from '../configEditor-handler.js';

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
        { kind: 'questHost', label: 'Quest, this host', file: '/qh.yaml', exists: true, writable: true, content: {}, sections: { questRefresh: { panels: {} } } },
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
    test('CE-1: the state', () => {
        const s = state();
        assert.deepEqual(s.sections.map((x) => [x.id, x.keys.map((k) => k.key)]), [
            ['anthropic', ['anthropic.mode']],
            ['transportRetry', ['anthropic.transportRetry.maxAttempts']],
            ['compaction', ['compaction.disabled', 'compaction.runEveryNRounds', 'compaction.compactionModel']],
            ['other', ['todo.defaultColumns', 'extra.k']],
        ], 'the Status Page\'s order; the keys of a section in the schema\'s order');
        assert.equal(sectionOf(['anthropic', 'transportRetry', 'x']), 'transportRetry', 'the longest prefix wins');
        assert.equal(sectionOf(['anthropicx']), 'other', 'by whole segments');
        assert.deepEqual(schemaInfoAt(SCHEMA, ['todo', 'defaultColumns']), { type: 'array', itemType: 'string' }, '$ref followed');
        assert.deepEqual(schemaInfoAt(SCHEMA, ['anthropic', 'mode']), { type: 'string', enum: ['a', 'b'] });
        assert.deepEqual(schemaInfoAt(SCHEMA, ['nope']), {});
        const rounds = keyOf(s, 'compaction.runEveryNRounds');
        assert.deepEqual([rounds.winner, rounds.effective, rounds.overridden, rounds.target, rounds.schema.description], ['workspace', 12, true, { set: true, value: 10 }, 'Rounds between builds']);
        assert.deepEqual([s.target, s.targets], ['root', ['userGlobal', 'root', 'workspace', 'quest', 'questHost']]);
        assert.equal(s.layoutNote, undefined);
        assert.deepEqual(s.questSections.map((q) => [q.layer, q.sections]), [['quest', { telegram: { defaultChatId: 7 } }], ['questHost', { questRefresh: { panels: {} } }]]);
        assert.deepEqual(s.external.map((e) => e.id), ['timerSchedule', 'chatQuestions']);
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

    test('CE-2: the messages, the model mocked', () => {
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
        handleConfigEditorMessage({ type: 'set', path: ['extra', 'k'], value: 2 }, model, host);
        assert.deepEqual(writes.pop(), ['root', { op: 'set', path: ['extra', 'k'], value: 2 }], 'no workspace layer any more: the root');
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

    test('CE-3: the page', (t) => {
        const html = media('index.html');
        const body = html.slice(html.indexOf('<body>') + 6, html.indexOf('<script'));
        const dom = new JSDOM(`<body>${body}</body>`, { runScripts: 'outside-only' });
        const w = dom.window as Win;
        t.after(() => w.close());
        const posted: Win[] = [];
        w.acquireVsCodeApi = () => ({ postMessage: (m: Win) => posted.push(JSON.parse(JSON.stringify(m))) });
        w.__INIT__ = {};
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
        // JSON that does not parse: an error, nothing sent.
        const extra = row('extra.k');
        assert.equal(extra.querySelector('.value').getAttribute('data-type'), 'number', 'the value\'s own type without a schema');
        send({ ...state('root'), sections: [{ id: 'other', title: 'Other keys', keys: [{ ...keyOf(state('root'), 'extra.k'), key: 'obj', path: ['obj'], schema: { type: 'object' }, target: { set: true, value: { a: 1 } } }] }] });
        const obj = row('obj');
        obj.querySelector('.value').value = '{ nope';
        click(button(obj, 'set'));
        assert.equal(posted.length, 0, 'nothing sent');
        assert.match(doc.getElementById('notes').textContent, /obj: /);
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

    test('CE-4: the wiring', () => {
        const pkg = JSON.parse(src('package.json'));
        assert.ok(pkg.contributes.commands.some((c: Win) => c.command === 'tomAi.configurationEditor' && /Configuration Editor/.test(c.title)));
        assert.match(src('src/extension.ts'), /registerConfigurationEditor\(context\)/);
        assert.match(src('src/utils/extensionToolsCatalog.ts'), /command: 'tomAi\.configurationEditor'/, 'in the Editors and pages overview and the Extension Tools overlay');
        assert.match(src('src/handlers/configEditor-handler.ts'), /loadWebviewHtml\(created\.webview, 'configEditor'/, 'through the webview loader');
        const status = src('src/handlers/statusPage-handler.ts');
        assert.match(status, /data-status-action="openConfigurationEditor"/);
        assert.match(status, /case 'openConfigurationEditor':\s*await vscode\.commands\.executeCommand\('tomAi\.configurationEditor'\)/);
        const chat = src('media/chatPanel/main.js');
        assert.match(chat, /data-action="openStatusPage"[^\n]*\n[^\n]*data-action="openConfigurationEditor"/, 'beside the Status Page button');
        assert.match(src('src/handlers/chatPanel-handler.ts'), /case 'openConfigurationEditor':\s*await vscode\.commands\.executeCommand\('tomAi\.configurationEditor'\)/);
    });
});
