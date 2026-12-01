/**
 * The layer-aware configuration editor (13d_wslayout-3, -4): the state (src/utils/configEditorState.ts) with the
 * Status Page's choices, buttons and forms (src/utils/configEditorExtras.ts), the host's message handling with the
 * layer model mocked (src/handlers/configEditor-handler.ts), the page (media/configEditor/main.js) in a JSDOM, the
 * Status Page without its configuration sections, and the wiring.
 *
 *   CE-1 the state: the keys in the Status Page's sections (the longest prefix wins, the rest in Other keys), the
 *        schema facts per key (type, enum, array item type, $ref), the target layer's value, the layers a write may
 *        go to (only those present; the root when the picked one is not there), a note for one file layer
 *        (standalone, root window), the quest files' own sections read-only, a key a quest cannot set blocked there
 *   CE-2 the messages: load (ready / refresh), layer switch (kept by the host; an unknown layer ignored), take over,
 *        set and remove into the host's target layer, a value the schema refuses (pattern, enum, minimum, a whole
 *        number) not written, a refused write answering an error and then the state, a Status Page action run only
 *        when the editor offers it, a form saved through its action (its values wrapped or spread), a section to
 *        reveal answered once
 *   CE-3 the page: the layer picker, a row per key with the value in each layer, the winner, the target and the
 *        overridden mark; typed editors (number, boolean, enum, text, JSON) and the array editor (add, remove,
 *        change entries) sending set; take over and remove; JSON that does not parse shows an error and sends
 *        nothing; the filter; a host error shown; a choice list; a section's buttons and a form posting the Status
 *        Page's actions; a section revealed (opened when folded)
 *   CE-4 the wiring: the command (with a section) contributed and registered, the Status Page's header button and
 *        Configuration links, the chat panel's button beside the Status Page's, the catalogue's Assist prompts and
 *        Telegram, the commandline wizard's Add executables, every former section id
 *   CE-5 the Status Page: none of the configuration sections, the status sections kept, one link per moved section
 *        opening the editor there; tomAi.statusPage with a moved section opens the editor
 *   CE-6 the extras: the model and template choices (listed unset too), the buttons per section with the item they
 *        act on, the forms of Telegram, Chat questions, the Quest Refresh switch and the Timer Schedule; every
 *        action the editor runs is one the Status Page handles
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import { buildConfigEditorState, CONFIG_EDITOR_SECTIONS, sectionOf, schemaInfoAt, STATUS_SECTION_TO_EDITOR, type ConfigEditorState } from '../../utils/configEditorState.js';
import { CONFIG_EDITOR_STATUS_ACTIONS, configEditorExtras, type ConfigEditorExtras } from '../../utils/configEditorExtras.js';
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
        review: { type: 'object', properties: { memberId: { type: 'string', pattern: '^[a-z0-9_]*$' } } },
        processNesting: { type: 'object', properties: { maxDepth: { type: 'integer', minimum: 0 } } },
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
const CONFIG = {
    compaction: { compactionTemplateId: 'c1', templates: [{ id: 'c1', name: 'Compact one' }], memoryExtractionTemplates: [] },
    anthropic: { configurations: [{ id: 'opus', name: 'Opus' }], userMessageTemplates: [{ id: 'u1', name: 'U one' }], transportRetry: {} },
    localLlm: { configurations: [{ id: 'gemma', name: 'Gemma' }] },
    assistPrompts: { templates: [{ id: 'a1', name: 'A one' }], selected: { grillMe: 'a1' } },
};
function extras(polling = false): ConfigEditorExtras {
    return configEditorExtras({
        config: CONFIG,
        modelChoices: [{ value: 'anthropic:opus', label: 'Opus (Anthropic)' }],
        uses: { assist: [{ use: 'grillMe', label: 'Grill me', defaultName: 'Grill me' }], todoButtons: [{ use: 'other', label: 'Other todos', defaultName: 'Execute TODO' }] },
        telegram: { enabled: true, botTokenEnv: 'TG', defaultChatId: 5, allowedUserIds: [1, 2], pollIntervalMs: 2000 },
        telegramPolling: polling,
        chatQuestions: { maxWaitMinutes: 0, fallbackPrompt: 'No answer' },
        questRefreshActive: true,
        schedule: [{ dayType: 'everyday', start: '08:00', end: '18:00' }],
    });
}
function state(target?: string, fileLayers?: Array<'root' | 'workspace'>, standalone = false, withExtras = false): ConfigEditorState {
    const ls = layers(fileLayers);
    return buildConfigEditorState({ layers: ls, views: describeConfig(ls, SCHEMA), schema: SCHEMA, target, standalone, blockedIn, ...(withExtras ? { extras: extras() } : {}) });
}
const keyOf = (s: ConfigEditorState, key: string) => s.sections.flatMap((x) => x.keys).find((k) => k.key === key)!;

describe('the configuration editor', () => {
    test('CE-1: the state', () => {
        const s = state();
        assert.deepEqual(s.sections.map((x) => [x.id, x.keys.map((k) => k.key)]), [
            ['compaction', ['compaction.disabled', 'compaction.runEveryNRounds', 'compaction.compactionModel']],
            ['transportRetry', ['anthropic.transportRetry.maxAttempts']],
            ['review', ['review.memberId']],
            ['processNesting', ['processNesting.maxDepth']],
            ['anthropic', ['anthropic.mode']],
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

    test('CE-2: the messages, the model mocked', async () => {
        let ls = layers();
        const writes: Array<[WritableConfigLayer, ConfigLayerEdit]> = [];
        let fail: string | undefined;
        const model: ConfigEditorModel = {
            layers: () => ls,
            describe: () => describeConfig(ls, SCHEMA),
            write: (layer, edit) => { if (fail) { throw new Error(fail); } writes.push([layer, edit]); },
            schema: () => SCHEMA,
            standalone: () => false,
            extras: () => extras(),
            statusAction: async (action, message) => { actions.push([action, message]); },
        };
        const actions: Array<[string, Record<string, unknown>]> = [];
        const posted: Win[] = [];
        let target: string | undefined;
        let reveal: string | undefined = 'telegram';
        const host: ConfigEditorHost = {
            post: (m) => posted.push(m), getTarget: () => target, setTarget: (l) => { target = l; },
            takeReveal: () => { const r = reveal; reveal = undefined; return r; },
        };
        await handleConfigEditorMessage({ type: 'ready' }, model, host);
        assert.deepEqual([posted.at(-1).type, posted.at(-1).reveal], ['state', 'telegram'], 'a section to reveal');
        await handleConfigEditorMessage({ type: 'refresh' }, model, host);
        assert.equal(posted.pop().reveal, undefined, 'once');
        await handleConfigEditorMessage({ type: 'setLayer', layer: 'workspace' }, model, host);
        assert.equal(target, 'workspace');
        assert.equal(posted.pop().target, 'workspace');
        await handleConfigEditorMessage({ type: 'setLayer', layer: 'defaults' }, model, host);
        assert.equal(target, 'workspace', 'a layer that is not written here is ignored');
        await handleConfigEditorMessage({ type: 'takeOver', path: ['todo', 'defaultColumns'] }, model, host);
        await handleConfigEditorMessage({ type: 'set', path: ['todo', 'defaultColumns'], value: ['id'] }, model, host);
        await handleConfigEditorMessage({ type: 'remove', path: ['todo', 'defaultColumns'] }, model, host);
        assert.deepEqual(writes, [
            ['workspace', { op: 'takeOver', path: ['todo', 'defaultColumns'] }],
            ['workspace', { op: 'set', path: ['todo', 'defaultColumns'], value: ['id'] }],
            ['workspace', { op: 'remove', path: ['todo', 'defaultColumns'] }],
        ]);
        assert.equal(posted.pop().type, 'state', 'the state after every write');
        // The target the host keeps, not one of the page's.
        ls = layers(['root']);
        await handleConfigEditorMessage({ type: 'set', path: ['extra', 'k'], value: 2 }, model, host);
        assert.deepEqual(writes.pop(), ['root', { op: 'set', path: ['extra', 'k'], value: 2 }], 'no workspace layer any more: the root');
        fail = 'Not saved: x does not parse';
        posted.length = 0;
        await handleConfigEditorMessage({ type: 'remove', path: ['extra', 'k'] }, model, host);
        assert.deepEqual(posted.map((m) => m.type), ['error', 'state']);
        assert.equal(posted[0].message, 'Not saved: x does not parse');
        posted.length = 0;
        await handleConfigEditorMessage({ type: 'set', path: 'extra.k', value: 1 }, model, host);
        assert.match(posted[0].message, /no key path/);
        // What the schema refuses is not written.
        fail = undefined;
        writes.length = 0;
        for (const [p, v] of [[['review', 'memberId'], 'Alexis B'], [['anthropic', 'mode'], 'c'], [['processNesting', 'maxDepth'], -1], [['processNesting', 'maxDepth'], 1.5]] as const) {
            posted.length = 0;
            await handleConfigEditorMessage({ type: 'set', path: [...p], value: v }, model, host);
            assert.match(posted[0].message, /^Not saved: .* must /, `${p.join('.')} = ${String(v)}`);
        }
        await handleConfigEditorMessage({ type: 'set', path: ['review', 'memberId'], value: 'alexis' }, model, host);
        assert.deepEqual(writes, [['root', { op: 'set', path: ['review', 'memberId'], value: 'alexis' }]]);
        // The Status Page's actions: only those the editor offers, with their params.
        await handleConfigEditorMessage({ type: 'statusAction', action: 'editAnthropicConfiguration', params: { configId: 'opus' } }, model, host);
        posted.length = 0;
        await handleConfigEditorMessage({ type: 'statusAction', action: 'reloadWindow', params: {} }, model, host);
        assert.match(posted[0].message, /not an action of the editor: reloadWindow/);
        // A form: its save action with the values wrapped (Telegram) or spread beside its params (the Quest Refresh switch).
        await handleConfigEditorMessage({ type: 'saveForm', section: 'telegram', values: { enabled: false, defaultChatId: 9 } }, model, host);
        await handleConfigEditorMessage({ type: 'saveForm', section: 'questRefresh', values: { active: false } }, model, host);
        await handleConfigEditorMessage({ type: 'saveForm', section: 'timerSchedule', values: { schedule: [] } }, model, host);
        assert.deepEqual(actions, [
            ['editAnthropicConfiguration', { configId: 'opus', action: 'editAnthropicConfiguration' }],
            ['updateTelegram', { settings: { enabled: false, defaultChatId: 9 }, action: 'updateTelegram' }],
            ['setQuestRefreshActive', { panel: 'anthropic', active: false, action: 'setQuestRefreshActive' }],
            ['saveSchedule', { schedule: [], action: 'saveSchedule' }],
        ]);
        posted.length = 0;
        await handleConfigEditorMessage({ type: 'saveForm', section: 'nope', values: {} }, model, host);
        assert.match(posted[0].message, /no form nope/);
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
        f.value = '';
        f.dispatchEvent(new w.Event('input', { bubbles: true }));
        // The Status Page's parts: a choice list, a section's buttons, a form; a revealed section opened.
        send({ ...state('root', undefined, false, true), reveal: 'telegram' });
        const model = row('compaction.compactionModel').querySelector('select.value');
        assert.deepEqual([...model.options].map((o: Win) => [o.value, o.textContent]), [['', '(not set: choose one)'], ['anthropic:opus', 'Opus (Anthropic)']]);
        model.value = 'anthropic:opus';
        click(button(row('compaction.compactionModel'), 'set'));
        assert.deepEqual(posted.pop(), { type: 'set', path: ['compaction', 'compactionModel'], value: 'anthropic:opus' });
        const section = (id: string): Win => doc.querySelector(`details.section[data-section="${id}"]`);
        const bar = [...section('anthropic').querySelectorAll('.section-actions button')];
        assert.deepEqual(bar.map((b: Win) => b.textContent), ['Add configuration', 'Test API key', 'Edit Opus', 'Delete Opus']);
        click(bar[2]);
        assert.deepEqual(posted.pop(), { type: 'statusAction', action: 'editAnthropicConfiguration', params: { configId: 'opus' } });
        const tg = section('telegram');
        assert.equal(tg.open, true, 'revealed');
        assert.deepEqual([...tg.querySelectorAll('.field')].map((e: Win) => e.getAttribute('data-name')), ['enabled', 'autostart', 'botTokenEnv', 'defaultChatId', 'allowedUserIds', 'pollIntervalMs']);
        tg.querySelector('[data-name="allowedUserIds"]').value = '1, 2, x, 7';
        tg.querySelector('[data-name="pollIntervalMs"]').value = '2500';
        click(tg.querySelector('[data-action="saveForm"]'));
        assert.deepEqual(posted.pop(), { type: 'saveForm', section: 'telegram', values: { enabled: true, autostart: false, botTokenEnv: 'TG', defaultChatId: 5, allowedUserIds: [1, 2, 7], pollIntervalMs: 2500 } });
        click(tg.querySelector('[data-action="formAction"]'));
        assert.deepEqual(posted.pop(), { type: 'statusAction', action: 'startTelegram', params: {} });
        const sched = section('timerSchedule');
        sched.querySelector('[data-name="schedule"]').value = '[ nope';
        click(sched.querySelector('[data-action="saveForm"]'));
        assert.equal(posted.length, 0, 'JSON that does not parse: nothing sent');
        assert.match(doc.getElementById('notes').textContent, /timerSchedule: /);
        // A folded section opened when revealed.
        section('chatQuestions').open = false;
        section('chatQuestions').dispatchEvent(new w.Event('toggle'));
        send({ ...state('root', undefined, false, true), reveal: 'chatQuestions' });
        assert.equal(section('chatQuestions').open, true);
    });

    test('CE-4: the wiring', () => {
        const pkg = JSON.parse(src('package.json'));
        assert.ok(pkg.contributes.commands.some((c: Win) => c.command === 'tomAi.configurationEditor' && /Configuration Editor/.test(c.title)));
        assert.match(src('src/extension.ts'), /registerConfigurationEditor\(context\)/);
        assert.match(src('src/utils/extensionToolsCatalog.ts'), /command: 'tomAi\.configurationEditor'/, 'in the Editors and pages overview and the Extension Tools overlay');
        assert.match(src('src/handlers/configEditor-handler.ts'), /loadWebviewHtml\(created\.webview, 'configEditor'/, 'through the webview loader');
        assert.match(src('src/handlers/configEditor-handler.ts'), /registerCommand\(CONFIGURATION_EDITOR_COMMAND, \(section\?: unknown\) => showConfigurationEditor\(context, section\)\)/, 'the command takes a section');
        const status = src('src/handlers/statusPage-handler.ts');
        assert.match(status, /<div class="sp-header-actions">\s*<button class="sp-btn primary" data-status-action="openConfigurationEditor"/, 'the header button');
        assert.match(status, /case 'openConfigurationEditor':[\s\S]{0,120}executeCommand\('tomAi\.configurationEditor', \.\.\.\(typeof message\.section === 'string' && message\.section \? \[message\.section\] : \[\]\)\)/);
        assert.match(src('media/statusPage/listeners.js'), /if \(el\.hasAttribute\('data-config-section'\)\) \{ msgData\.section = el\.getAttribute\('data-config-section'\); \}/);
        const catalog = src('src/utils/extensionToolsCatalog.ts');
        assert.match(catalog, /id: 'assistPrompts'[^\n]*command: 'tomAi\.configurationEditor', commandArgs: \['assistPrompts'\]/);
        assert.match(catalog, /id: 'telegram'[^\n]*command: 'tomAi\.configurationEditor', commandArgs: \['telegram'\]/);
        assert.match(src('src/handlers/commandline-handler.ts'), /executeCommand\('tomAi\.configurationEditor', 'executables'\)/, 'Add executables opens the editor there');
        // Every former Status Page section has a home in the editor.
        assert.deepEqual(Object.keys(STATUS_SECTION_TO_EDITOR).sort(), ['anthropicConfigs', 'assistPrompts', 'chatQuestions', 'commandlines', 'configurations', 'executables', 'favorites', 'historyCompaction', 'processNesting', 'questRefresh', 'teamReview', 'telegram', 'timerSchedule', 'todoButtons', 'transportRetry']);
        for (const id of Object.values(STATUS_SECTION_TO_EDITOR)) { assert.ok(CONFIG_EDITOR_SECTIONS.some((x) => x.id === id), id); }
        const chat = src('media/chatPanel/main.js');
        assert.match(chat, /data-action="openStatusPage"[^\n]*\n[^\n]*data-action="openConfigurationEditor"/, 'beside the Status Page button');
        assert.match(src('src/handlers/chatPanel-handler.ts'), /case 'openConfigurationEditor':\s*await vscode\.commands\.executeCommand\('tomAi\.configurationEditor'\)/);
    });

    test('CE-5: the Status Page holds only status sections and links', async (t) => {
        const page = await import('../statusPage-handler.js');
        const configuration = await import('../../utils/tomAiConfiguration.js');
        const shared = await import('../handler_shared.js');
        const trail = await import('../../services/trailService.js');
        shared.setExtensionPath(ROOT);
        configuration.TomAiConfiguration.init({} as never);
        trail.TrailService.init({} as never);
        const html = page.getEmbeddedStatusHtml(await page.gatherStatusData());
        const dom = new JSDOM(`<body>${html}</body>`, { runScripts: 'outside-only' });
        const w = dom.window as Win;
        t.after(() => w.close());
        const titles = [...w.document.querySelectorAll('.sp-section-title')].map((e: Win) => e.textContent.replace(/[▶▼]/g, '').trim());
        for (const gone of ['Timer Schedule', 'Quest Refresh', 'Telegram', 'Chat questions', 'Executables', 'Commandlines', 'Favorites', 'LLM Configurations', 'History Compaction', 'Transport Retry', 'Assist prompts', 'Todo buttons', 'Team review', 'Process nesting', 'Configurations']) {
            assert.equal(titles.some((x: string) => x.includes(gone)), false, `${gone} is not on the Status Page`);
        }
        for (const kept of ['Configuration', 'Queue & Timer', 'AI Trail', 'CLI Server', 'Bridge']) {
            assert.ok(titles.some((x: string) => x.endsWith(kept)), `${kept} stays: ${titles.join(' | ')}`);
        }
        const links = [...w.document.querySelectorAll('[data-section="configuration"] [data-status-action="openConfigurationEditor"]')].map((b: Win) => b.getAttribute('data-config-section'));
        assert.deepEqual(links, Object.values(STATUS_SECTION_TO_EDITOR), 'one link per moved section');
        assert.ok(w.document.querySelector('.sp-header-actions [data-status-action="openConfigurationEditor"]'), 'the header button');
        for (const gone of ['sp-assist-', 'sp-todobtn-', 'sp-comp-', 'sp-tg-', 'sp-cq-', 'sp-qr-', 'sp-review-memberId', 'sp-process-maxDepth', 'sp-anthropic-apiKeyEnvVar']) {
            assert.equal(w.document.querySelector(`[id^="${gone}"]`), null, `no ${gone} field`);
        }
        // A link and the command with a moved section open the editor there.
        const stub = installVscodeStub({});
        await page.handleStatusAction('openConfigurationEditor', { section: 'review' });
        await page.showStatusPageHandler('historyCompaction');
        assert.deepEqual(stub.spies.byMethod('commands.executeCommand').map((c) => c.args), [['tomAi.configurationEditor', 'review'], ['tomAi.configurationEditor', 'compaction']]);
    });

    test('CE-6: the extras', () => {
        const x = extras();
        assert.deepEqual(x.choices['compaction.compactionModel'], [{ value: 'anthropic:opus', label: 'Opus (Anthropic)' }]);
        assert.deepEqual(x.choices['compaction.compactionTemplateId'], [{ value: 'c1', label: 'Compact one' }]);
        assert.deepEqual(x.choices['assistPrompts.selected.grillMe'], [{ value: 'a1', label: 'A one' }]);
        assert.deepEqual(x.choices['anthropic.todoButtonTemplates.other'], [{ value: 'u1', label: 'U one' }]);
        assert.ok(x.choices['anthropic.memory.autoExtractMode'].some((c) => c.value === 'never'));
        const s = state('root', undefined, false, true);
        assert.ok(keyOf(s, 'assistPrompts.selected.grillMe'), 'a choice key is listed though no layer sets it');
        assert.deepEqual(keyOf(s, 'compaction.compactionTemplateId').choices, [{ value: 'c1', label: 'Compact one' }]);
        const acts = (id: string) => x.actions[id].map((a) => [a.action, a.params ?? {}]);
        assert.deepEqual(acts('localLlm'), [['deleteLlmConfiguration', { configId: 'gemma' }]]);
        assert.deepEqual(acts('compaction'), [
            ['runCompactionDryRun', { settings: {} }],
            ['editCompactionTemplate', { itemId: 'c1' }], ['addCompactionTemplate', {}], ['deleteCompactionTemplate', { itemId: 'c1' }],
            ['editMemoryExtractionTemplate', { itemId: '' }], ['addMemoryExtractionTemplate', {}],
        ], 'Delete only for a template chosen');
        assert.deepEqual(acts('transportRetry'), [['editTransportRetryTemplate', { itemId: '' }], ['addTransportRetryTemplate', {}]]);
        assert.deepEqual(acts('assistPrompts'), [['editAssistPrompt', { use: 'grillMe', itemId: 'a1' }], ['addAssistPrompt', { use: 'grillMe' }], ['deleteAssistPrompt', { use: 'grillMe', itemId: 'a1' }]]);
        assert.deepEqual(acts('todoButtons'), [['editTodoButtonTemplate', { use: 'other', itemId: '' }]]);
        assert.deepEqual(x.forms.telegram.fields.map((f) => [f.name, f.value]), [['enabled', true], ['autostart', false], ['botTokenEnv', 'TG'], ['defaultChatId', 5], ['allowedUserIds', [1, 2]], ['pollIntervalMs', 2000]]);
        assert.deepEqual(x.forms.telegram.actions?.map((a) => a.action), ['startTelegram', 'testTelegram']);
        assert.deepEqual(extras(true).forms.telegram.actions?.map((a) => a.action), ['stopTelegram', 'testTelegram'], 'polling: Stop');
        assert.deepEqual([x.forms.chatQuestions.save, x.forms.chatQuestions.fields.map((f) => f.value)], [{ action: 'updateChatQuestions', wrap: 'settings' }, [0, 'No answer']]);
        assert.deepEqual([x.forms.questRefresh.save, x.forms.questRefresh.fields[0].value], [{ action: 'setQuestRefreshActive', params: { panel: 'anthropic' } }, true]);
        assert.deepEqual(x.forms.timerSchedule.fields[0].value, [{ dayType: 'everyday', start: '08:00', end: '18:00' }]);
        // Every action the editor runs is one the Status Page handles.
        const handler = src('src/handlers/statusPage-handler.ts');
        const used = new Set([...Object.values(x.actions).flat(), ...Object.values(x.forms).flatMap((f) => [...(f.actions ?? []), f.save])].map((a) => a.action).concat(['stopTelegram']));
        for (const a of used) {
            assert.ok(CONFIG_EDITOR_STATUS_ACTIONS.includes(a), `${a} allowed`);
            assert.match(handler, new RegExp(`case '${a}':`), `${a} handled by the Status Page's host`);
        }
        assert.match(handler, /\.\.\.\(typeof settings\.autostart === 'boolean' \? \{ autostart: settings\.autostart \} : \{\}\)/, 'the Telegram form saves its autostart switch');
    });
});
