/**
 * The configuration sub-editors (media/shared/configSubEditors.js) in their two hosts: the Status Page's sections
 * (media/statusPage/listeners.js) and the configuration editor's overlays (media/configEditor/main.js, the host
 * src/handlers/configEditor-handler.ts).
 *
 *   SE-1 each component alone: renders its value, edits it (add, remove, reorder, platforms, day types, the one
 *        default, the Active switch) and answers the edited value in the shape the setting is stored in; the
 *        structured editor for a list of records (one field per property, its type, enum and required mark,
 *        reorder) and for a map (keys added, renamed, a key twice refused)
 *   SE-2 the components are the configuration editor's: the Status Page no longer mounts or loads them
 *   SE-3 the configuration editor: an overlay's row opens the component on the target layer's value (else the
 *        effective one), Save posts saveOverlay, the host writes the value into the target layer (checked against
 *        the schema; LLM configurations normalised; Quest Refresh split into the key and the quest's switch), the
 *        overlay closes and the row shows the saved value as JSON; a refusal stays in the overlay; the structured
 *        overlay for a list of records and a map; the settings kept elsewhere saved into their stores; only
 *        registered overlays and settings are written
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
installVscodeStub({});

import { describeConfig, type ConfigLayer, type ConfigLayerEdit, type WritableConfigLayer } from '../../utils/configLayerModel.js';
import { handleConfigEditorMessage, type ConfigEditorHost, type ConfigEditorModel } from '../configEditor-handler.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;
const ROOT = join(__dirname, '..', '..', '..');
const read = (...p: string[]): string => readFileSync(join(ROOT, ...p), 'utf8');
const SHARED = read('media', 'shared', 'configSubEditors.js');
const REAL = JSON.parse(read('src', 'config', 'tom_vscode_extension.schema.json'));

function windowWith(bodyHtml = '<div id="root"></div>'): Win {
    const w = new JSDOM(`<body>${bodyHtml}</body>`, { runScripts: 'outside-only' }).window as Win;
    w.eval(SHARED);
    return w;
}
const click = (w: Win, el: Win): void => { el.dispatchEvent(new w.MouseEvent('click', { bubbles: true })); };
const change = (w: Win, el: Win): void => { el.dispatchEvent(new w.Event('change', { bubbles: true })); };
const set = (el: Win, value: string): void => { el.value = value; };

describe('the configuration sub-editors', () => {
    test('SE-1: each component alone', (t) => {
        const w = windowWith();
        t.after(() => w.close());
        const root = (): Win => { const d = w.document.createElement('div'); w.document.body.appendChild(d); return d; };
        // Values cross from the JSDOM realm: compared as plain JSON.
        const plain = (v: unknown): Win => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
        const E: Win = {};
        for (const name of Object.keys(w.TomSubEditors)) {
            E[name] = (...args: unknown[]): Win => {
                const ed = w.TomSubEditors[name](...args);
                return { getValue: (o?: unknown) => plain(ed.getValue(o)) };
            };
        }

        // The timer schedule: add a slot, switch it to a day of the month, save it (times written HH:MM, swapped).
        const saved: unknown[] = [];
        const sr = root();
        const sched = E.schedule(sr, [{ id: 'a', dayType: 'weekday', weekdays: [1, 2] }], { onSave: (v: unknown) => saved.push(plain(v)) });
        assert.match(sr.querySelector('.sp-slot-header').textContent, /Mo,Tu/);
        click(w, sr.querySelector('[data-se="addSlot"]'));
        const slot2 = sr.querySelectorAll('.sp-schedule-slot')[1];
        assert.equal(slot2.querySelector('.sp-slot-body').classList.contains('sp-slot-collapsed'), false, 'a new slot opens');
        const dt = slot2.querySelector('.sp-sched-daytype');
        set(dt, 'day-of-month'); change(w, dt);
        const slotB = sr.querySelectorAll('.sp-schedule-slot')[1];
        set(slotB.querySelector('.sp-sched-dom'), '15');
        set(slotB.querySelector('.sp-sched-from'), '18:5');
        set(slotB.querySelector('.sp-sched-to'), '9:00');
        click(w, slotB.querySelector('[data-se="saveSlot"]'));
        const after = saved.pop() as Array<Record<string, unknown>>;
        assert.equal(after.length, 2);
        assert.deepEqual([after[1].dayType, after[1].dayOfMonth, after[1].timeFrom, after[1].timeTo, (after[1].months as number[]).length], ['day-of-month', 15, '09:00', '18:05', 12]);
        click(w, sr.querySelectorAll('[data-se="removeSlot"]')[0]);
        assert.equal((saved.pop() as unknown[]).length, 1, 'a removal saves at once');
        assert.equal(sched.getValue().length, 1);

        // Executables: a new one, a platform, a path; the binary path likewise.
        const er = root();
        const ex = E.executables(er, { tom_bs: { 'darwin-arm64': '/a' } });
        set(er.querySelector('.sp-new-exec-name'), 'tool');
        click(w, er.querySelector('[data-se="addExec"]'));
        const toolCard = er.querySelector('.sp-exec-entry[data-name="tool"]');
        set(toolCard.querySelector('.sp-exec-plat-sel'), 'linux-x64');
        click(w, toolCard.querySelector('[data-se="addPlatform"]'));
        set(er.querySelector('.sp-exec-path[data-name="tool"]'), '/t');
        click(w, er.querySelector('.sp-exec-entry[data-name="tom_bs"] [data-se="removePlatform"]'));
        assert.deepEqual(ex.getValue(), { tom_bs: {}, tool: { 'linux-x64': '/t' } });
        const br = root();
        const bp = E.binaryPath(br, {}, { prompt: () => 'freebsd-x64' });
        assert.match(br.textContent, /Using fallback/);
        set(br.querySelector('.sp-binarypath-plat-sel'), '__custom__');
        click(w, br.querySelector('[data-se="addPlatform"]'));
        set(br.querySelector('.sp-bp-path'), '/bin');
        assert.deepEqual(bp.getValue(), { 'freebsd-x64': '/bin' });

        // Commandlines: add, fill, move up; post-actions split; a custom cwd shows its path field.
        const cr = root();
        const cl = E.commandlines(cr, [{ command: 'ls', description: 'List', cwdMode: 'workspace' }]);
        click(w, cr.querySelector('[data-se="add"]'));
        set(cr.querySelectorAll('.sp-cmd-command')[1], 'make');
        set(cr.querySelectorAll('.sp-cmd-postactions')[1], 'a.b, c.d');
        const mode = cr.querySelectorAll('.sp-cmd-cwdmode')[1];
        set(mode, 'custom'); change(w, mode);
        set(cr.querySelector('.sp-cmd-cwd'), '/src');
        click(w, cr.querySelectorAll('.sp-exec-entry')[1].querySelector('[data-se="move"]'));
        const lines = cl.getValue();
        assert.deepEqual(lines.map((c: { command: string }) => c.command), ['make', 'ls']);
        assert.deepEqual([lines[0].postActions, lines[0].cwdMode, lines[0].cwd, lines[0].closeTerminalAfterRun], [['a.b', 'c.d'], 'custom', '/src', false]);
        assert.match(cr.querySelector('.sp-exec-entry strong').textContent, /\[1\]/, 'the shortcut key shown');

        // Favorites: several commands become commandIds; remove.
        const fr = root();
        const fav = E.favorites(fr, [{ key: 'b', label: 'Build', commandId: 'x.build' }, { label: 'Gone' }]);
        set(fr.querySelector('.sp-fav-command'), 'a.one, a.two');
        click(w, fr.querySelectorAll('[data-se="remove"]')[1]);
        assert.deepEqual(fav.getValue(), [{ key: 'b', label: 'Build', description: '', commandIds: ['a.one', 'a.two'], commandId: 'a.one' }]);

        // LLM configurations: add one, one default, the inherit fields, delete through the host or here.
        const lr = root();
        const deleted: string[] = [];
        const llm = E.llmConfigurations(lr, [{ id: 'c1', name: 'One', isDefault: true, enabledTools: ['tomAi_readFile'] }], { availableTools: ['tomAi_readFile', 'tomAi_findFiles'], onDelete: (id: string) => deleted.push(id) });
        click(w, lr.querySelector('[data-se="addConfig"]'));
        const cards = lr.querySelectorAll('.sp-llmconfig-card');
        cards[1].querySelector('[data-field="isDefault"]').checked = true;
        change(w, cards[1].querySelector('[data-field="isDefault"]'));
        assert.equal(cards[0].querySelector('[data-field="isDefault"]').checked, false, 'one default');
        set(cards[0].querySelector('[data-field="rawTurnsKept"]'), '6');
        const cfgs = llm.getValue();
        assert.deepEqual([cfgs.length, cfgs[0].rawTurnsKept, cfgs[0].maxHistoryTokens, cfgs[0].enabledTools, cfgs[1].isDefault, cfgs[1].name], [2, 6, undefined, ['tomAi_readFile'], true, 'New Configuration']);
        click(w, cards[0].querySelector('[data-se="deleteConfig"]'));
        assert.deepEqual(deleted, ['c1'], 'the host deletes');
        const lr2 = root();
        const llm2 = E.llmConfigurations(lr2, [{ id: 'c1' }, { id: 'c2' }]);
        click(w, lr2.querySelector('[data-se="deleteConfig"]'));
        assert.deepEqual(llm2.getValue().map((c: { id: string }) => c.id), ['c2'], 'without a host: removed here');

        // Telegram, Chat questions, Quest Refresh.
        const tr = root();
        const tg = E.telegram(tr, { enabled: true, defaultChatId: 5, allowedUserIds: [1, 2], botTokenEnv: 'TOK', pollIntervalMs: 2000 });
        set(tr.querySelector('.sp-tg-allowedUserIds'), '7, x, 9');
        assert.deepEqual(tg.getValue(), { enabled: true, botTokenEnv: 'TOK', defaultChatId: 5, allowedUserIds: [7, 9], pollIntervalMs: 2000 });
        const qr = root();
        const cq = E.chatQuestions(qr, { maxWaitMinutes: 3, fallbackPrompt: 'later' });
        assert.deepEqual(cq.getValue(), { maxWaitMinutes: 3, fallbackPrompt: 'later' });
        const rr = root();
        const switches: unknown[] = [];
        const ref = E.questRefresh(rr, { anthropic: { promptInterval: 4, refreshPrompt: 'Refresh', active: false, count: 2 } }, { onActiveChange: (p: string, a: boolean) => switches.push([p, a]) });
        assert.match(rr.textContent, /count: 2/);
        const active = rr.querySelector('.sp-qr-active');
        active.checked = true; change(w, active);
        assert.deepEqual(switches, [['anthropic', true]]);
        assert.deepEqual(ref.getValue(), { anthropic: { promptInterval: 4, refreshPrompt: 'Refresh', active: true } });

        // The structured editor: a list of records (fields by the schema, required marked, enum, reorder) ...
        const items = { type: 'object', required: ['model'], properties: { model: { type: 'string', title: 'Model' }, tier: { type: 'string', enum: ['a', 'b'] }, price: { type: 'number' }, tags: { type: 'array', items: { type: 'string' } }, on: { type: 'boolean' } } };
        const xr = root();
        const list = E.structured(xr, [{ model: 'm1', price: 2 }], { schema: { type: 'array', items } });
        assert.equal(xr.querySelectorAll('.se-required').length, 1, 'the required field marked');
        assert.deepEqual([...xr.querySelectorAll('.se-field')].map((f: Win) => f.getAttribute('data-prop')), ['model', 'tier', 'price', 'tags', 'on']);
        click(w, xr.querySelector('[data-se="addEntry"]'));
        const second = xr.querySelectorAll('.se-entry')[1];
        set(second.querySelector('[data-prop="model"] .se-input'), 'm2');
        set(second.querySelector('[data-prop="tier"] .se-input'), '"b"');
        set(second.querySelector('[data-prop="tags"] .se-input'), 'x, y');
        second.querySelector('[data-prop="on"] .se-input').checked = true;
        click(w, second.querySelector('[data-se="move"]'));
        assert.deepEqual(list.getValue(), [{ model: 'm2', tier: 'b', tags: ['x', 'y'], on: true }, { model: 'm1', price: 2, on: false }]);
        // ... and a map: keys added and renamed, a key twice refused.
        const mr = root();
        const map = E.structured(mr, { id: 'ID' }, { schema: { type: 'object', additionalProperties: { type: 'string' } } });
        click(w, mr.querySelector('[data-se="addEntry"]'));
        set(mr.querySelectorAll('.se-key')[1], 'title');
        set(mr.querySelectorAll('.se-entry')[1].querySelector('.se-input'), 'Title');
        set(mr.querySelectorAll('.se-key')[0], 'key');
        assert.deepEqual(map.getValue(), { key: 'ID', title: 'Title' });
        set(mr.querySelectorAll('.se-key')[1], 'key');
        assert.throws(() => map.getValue(), /there twice/);
    });

    test('SE-2: the components are the configuration editor\'s', () => {
        // The Status Page's configuration sections are gone (the editor holds them): it neither mounts nor loads them.
        const handler = read('src', 'handlers', 'statusPage-handler.ts');
        for (const m of ['schedule', 'executables', 'binarypath', 'commandlines', 'favorites', 'llmconfigs', 'telegram', 'chatQuestions', 'questRefresh']) {
            assert.doesNotMatch(handler, new RegExp(`id="sp-${m}-(init|editor)"`), `${m}: no mount point on the Status Page`);
        }
        assert.doesNotMatch(handler, /readMediaText\('shared', 'configSubEditors\.js'\)/);
        assert.doesNotMatch(read('media', 'statusPage', 'index.html'), /configSubEditors/);
        assert.doesNotMatch(read('media', 'statusPage', 'listeners.js'), /TomSubEditors|mountSubEditor/);
        // The configuration editor loads them before its page script.
        assert.match(read('media', 'configEditor', 'index.html'), /configSubEditors\.css[\s\S]*configSubEditors\.js[\s\S]*main\.js/);
    });

    test('SE-3: the configuration editor\'s overlays', (t) => {
        let rootContent: Record<string, unknown> = {
            bridge: { executables: { tom_bs: { 'darwin-arm64': '/a' } } },
            anthropic: { modelPrices: [{ model: 'claude-x', inputPerMTok: 3, outputPerMTok: 15 }] },
        };
        const layers = (): ConfigLayer[] => [
            { kind: 'defaults', label: 'Defaults', exists: true, writable: false, content: { questRefresh: { anthropic: { promptInterval: 0, refreshPrompt: 'Default prompt' } } } },
            { kind: 'root', label: 'Root', file: '/r/.tom/x.json', exists: true, writable: true, content: rootContent },
            { kind: 'workspace', label: 'Workspace folder', file: '/r/ws/.tom/x.json', exists: true, writable: true, content: {} },
        ];
        const writes: Array<[WritableConfigLayer, ConfigLayerEdit]> = [];
        const external: Array<[string, unknown]> = [];
        const externalValues = { timerSchedule: [], telegram: { enabled: true, defaultChatId: 4, allowedUserIds: [], botTokenEnv: 'T', pollIntervalMs: 3000 }, chatQuestions: { maxWaitMinutes: 2, fallbackPrompt: 'x' }, questRefresh: { anthropic: { active: true, count: 3 } } };
        const model: ConfigEditorModel = {
            layers, describe: () => describeConfig(layers(), REAL), schema: () => REAL, standalone: () => false,
            write: (layer, edit) => { writes.push([layer, edit]); },
            external: { values: () => externalValues, save: (id, value) => { external.push([id, value]); } },
        };
        let target = 'root';
        const toPage: Win[] = [];
        const host: ConfigEditorHost = { post: (m) => toPage.push(m), getTarget: () => target, setTarget: (l) => { target = l; }, runCommand: () => {} };
        // The page, with the host's answers fed back.
        const html = read('media', 'configEditor', 'index.html');
        const w = new JSDOM(`<body>${html.slice(html.indexOf('<body>') + 6, html.indexOf('<script'))}</body>`, { runScripts: 'outside-only' }).window as Win;
        t.after(() => w.close());
        const fromPage: Win[] = [];
        w.acquireVsCodeApi = () => ({ postMessage: (m: Win) => fromPage.push(JSON.parse(JSON.stringify(m))) });
        w.__INIT__ = { availableLlmTools: ['tomAi_readFile'] };
        w.eval(SHARED);
        w.eval(read('media', 'configEditor', 'main.js'));
        const deliver = (): void => { while (toPage.length) { w.dispatchEvent(new w.MessageEvent('message', { data: toPage.shift() })); } };
        const pump = (): void => { while (fromPage.length) { handleConfigEditorMessage(fromPage.shift(), model, host); } deliver(); };
        pump();
        const doc = w.document;
        const row = (key: string): Win => doc.querySelector(`.key-row[data-key="${key}"]`);
        const ov = (): Win => doc.querySelector('.ce-overlay');

        // Executables: the row shows its JSON; the overlay starts from the root's value and saves into the root.
        assert.equal(JSON.parse(row('bridge.executables.tom_bs').querySelector('textarea.json-view').value)['darwin-arm64'], '/a', 'the value as JSON text');
        assert.equal(row('bridge.executables.tom_bs').querySelector('textarea.json-view').readOnly, true);
        click(w, row('bridge.executables.tom_bs').querySelector('[data-action="openEditor"]'));
        assert.match(ov().querySelector('.ce-overlay-where').textContent, /bridge\.executables — Save writes it into Root\./);
        set(ov().querySelector('.sp-new-exec-name'), 'tool');
        click(w, ov().querySelector('[data-se="addExec"]'));
        click(w, ov().querySelector('[data-overlay="save"]'));
        assert.deepEqual(fromPage[0], { type: 'saveOverlay', owner: 'executables', value: { tom_bs: { 'darwin-arm64': '/a' }, tool: {} } });
        pump();
        assert.deepEqual(writes.pop(), ['root', { op: 'set', path: ['bridge', 'executables'], value: { tom_bs: { 'darwin-arm64': '/a' }, tool: {} } }]);
        assert.equal(ov(), null, 'saved: the overlay closes');
        // The host's files changed: the row shows the saved JSON.
        rootContent = { ...rootContent, bridge: { executables: { tom_bs: { 'darwin-arm64': '/a' }, tool: {} } } };
        handleConfigEditorMessage({ type: 'refresh' }, model, host); deliver();
        assert.deepEqual(JSON.parse(row('bridge.executables.tool').querySelector('textarea.json-view').value), {});

        // Quest Refresh in the workspace layer: starts from the effective value (taken over) and the quest's switch.
        handleConfigEditorMessage({ type: 'setLayer', layer: 'workspace' }, model, host); deliver();
        click(w, row('questRefresh.anthropic.refreshPrompt').querySelector('[data-action="openEditor"]'));
        assert.match(ov().querySelector('.ce-overlay-where').textContent, /Workspace folder \(it starts from the value of Defaults, taken over on Save\)/);
        assert.equal(ov().querySelector('.sp-qr-prompt').value, 'Default prompt');
        assert.equal(ov().querySelector('.sp-qr-active').checked, true, 'the quest\'s switch');
        set(ov().querySelector('.sp-qr-interval'), '7');
        ov().querySelector('.sp-qr-active').checked = false;
        click(w, ov().querySelector('[data-overlay="save"]'));
        pump();
        assert.deepEqual(writes.pop(), ['workspace', { op: 'set', path: ['questRefresh', 'anthropic'], value: { promptInterval: 7, refreshPrompt: 'Default prompt' } }]);
        assert.deepEqual(external.pop(), ['questRefreshActive', { panel: 'anthropic', active: false }]);

        // The structured overlay, a list of records: a missing required field is refused in the overlay.
        click(w, row('anthropic.modelPrices').querySelector('[data-action="openEditor"]'));
        assert.ok(ov().querySelector('.se-required'), 'required fields marked');
        click(w, ov().querySelector('[data-se="addEntry"]'));
        set(ov().querySelectorAll('.se-entry')[1].querySelector('[data-prop="model"] .se-input'), 'claude-y');
        click(w, ov().querySelector('[data-overlay="save"]'));
        pump();
        assert.ok(ov(), 'refused: the overlay stays');
        assert.match(ov().querySelector('.ce-overlay-error').textContent, /Not saved: anthropic\.modelPrices\.1: must have required property 'inputPerMTok'/);
        set(ov().querySelectorAll('.se-entry')[1].querySelector('[data-prop="inputPerMTok"] .se-input'), '1');
        set(ov().querySelectorAll('.se-entry')[1].querySelector('[data-prop="outputPerMTok"] .se-input'), '5');
        click(w, ov().querySelector('[data-overlay="save"]'));
        pump();
        assert.equal(ov(), null);
        assert.deepEqual(writes.pop(), ['workspace', { op: 'set', path: ['anthropic', 'modelPrices'], value: [{ model: 'claude-x', inputPerMTok: 3, outputPerMTok: 15 }, { model: 'claude-y', inputPerMTok: 1, outputPerMTok: 5 }] }]);

        // A map: the column headings.
        click(w, row('issuePanels.common.columnLabels').querySelector('[data-action="openEditor"]'));
        click(w, ov().querySelector('[data-se="addEntry"]'));
        set(ov().querySelector('.se-key'), 'id');
        set(ov().querySelector('.se-entry .se-input'), 'Id');
        click(w, ov().querySelector('[data-overlay="save"]'));
        pump();
        assert.deepEqual(writes.pop(), ['workspace', { op: 'set', path: ['issuePanels', 'common', 'columnLabels'], value: { id: 'Id' } }]);

        // The settings kept elsewhere: edited in their overlays, saved into their stores.
        assert.match(doc.querySelector('[data-external-row="telegram"] textarea.json-view').value, /"defaultChatId": 4/);
        click(w, doc.querySelector('[data-action="openExternal"][data-external="timerSchedule"]'));
        click(w, ov().querySelector('[data-se="addSlot"]'));
        click(w, ov().querySelector('[data-overlay="save"]'));
        pump();
        const [id, slots] = external.pop()!;
        assert.deepEqual([id, (slots as Array<{ dayType: string }>)[0].dayType], ['timerSchedule', 'weekday']);
        click(w, doc.querySelector('[data-action="openExternal"][data-external="chatQuestions"]'));
        set(ov().querySelector('.sp-cq-maxWaitMinutes'), '9');
        click(w, ov().querySelector('[data-overlay="save"]'));
        pump();
        assert.deepEqual(external.pop(), ['chatQuestions', { maxWaitMinutes: 9, fallbackPrompt: 'x' }]);
        // The older Telegram key's row opens the Telegram overlay (its store).
        rootContent = { ...rootContent, aiConversation: { telegram: { enabled: true } } };
        handleConfigEditorMessage({ type: 'refresh' }, model, host); deliver();
        click(w, doc.querySelector('.key-row[data-key^="aiConversation"] [data-action="openEditor"]'));
        click(w, ov().querySelector('[data-overlay="save"]'));
        pump();
        assert.equal(external.pop()![0], 'telegram');

        // The host: LLM configurations normalised; only registered overlays and settings are written.
        handleConfigEditorMessage({ type: 'saveOverlay', owner: 'llmConfigurations', value: [{ id: 'a', name: 'A', isDefault: true, rawTurnsKept: undefined, maxRounds: Number.NaN }, { id: 'b', name: 'B', isDefault: true }] }, model, host);
        const [, edit] = writes.pop()!;
        assert.deepEqual((edit as { value: unknown }).value, [{ id: 'a', name: 'A', apiStyle: 'ollama' }, { id: 'b', name: 'B', apiStyle: 'ollama', isDefault: true }]);
        toPage.length = 0;
        handleConfigEditorMessage({ type: 'saveOverlay', owner: 'anthropicProfiles', value: [] }, model, host);
        handleConfigEditorMessage({ type: 'saveOverlay', owner: 'nope', value: [] }, model, host);
        handleConfigEditorMessage({ type: 'saveOverlay', external: 'secrets', value: {} }, model, host);
        assert.deepEqual(toPage.filter((m) => m.type === 'error').map((m) => m.message.replace(/:.*/, '')), ['not an overlay of the configuration', 'not an overlay of the configuration', 'not a setting kept elsewhere']);
        assert.equal(writes.length, 0, 'nothing else written');
    });
});

