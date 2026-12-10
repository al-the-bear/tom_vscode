/**
 * The settings a quest keeps in its own files — Telegram, Chat questions, the MCP server — per layer in the
 * configuration editor (src/utils/questSettingsLayers.ts, src/handlers/configEditorExternal.ts, the stores
 * src/managers/extensionConfigStore.ts and src/handlers/chatQuestions-config.ts).
 *
 *   QL-1 the layers: per field the value in defaults, quest and quest-host, the winner and the overridden mark;
 *        a host field refused in the quest layer, every field refused outside the quest layers; values checked
 *        by type; an overlay's Save writes the changed fields (host fields into this host's file)
 *   QL-2 the configuration editor: the settings in its table (sections with their files, values per layer
 *        column, the winner), set / take over / remove into the target layer, a host field refused in the quest
 *        layer, the Telegram overlay on a quest layer
 *   QL-3 the files: writes into the right file (the quest's extension_config, this host's, the Chat questions
 *        host file); Chat questions read through the new quest layer and still from an existing host file; the
 *        MCP server's host fields over the quest's
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { parse as parseYaml } from 'yaml';

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const stubbed = installVscodeStub({});

import { describeQuestSetting, overlayFieldWrites, QUEST_SETTINGS, questFieldValueRefusal, questSettingRefusal, type QuestSettingId, type QuestSettingSource } from '../../utils/questSettingsLayers.js';
import { describeConfig, type ConfigLayer } from '../../utils/configLayerModel.js';
import { handleConfigEditorMessage, type ConfigEditorHost, type ConfigEditorModel } from '../configEditor-handler.js';
import { readQuestSettingSources, writeQuestSettingField } from '../configEditorExternal.js';
import { readChatQuestionsConfig } from '../../services/chatQuestionsConfig.js';
import { getMcpServerConfig, machineConfigPath, questConfigPath } from '../../managers/extensionConfigStore.js';
import { WsPaths } from '../../utils/workspacePaths.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Win = any;
const EXT = path.join(__dirname, '..', '..', '..');
const read = (...p: string[]): string => readFileSync(path.join(EXT, ...p), 'utf8');
const SCHEMA = JSON.parse(read('src', 'config', 'tom_vscode_extension.schema.json'));
const spec = (id: QuestSettingId) => QUEST_SETTINGS.find((s) => s.id === id)!;

describe('the quest\'s own settings per layer', () => {
    test('QUSELA-1: the layers', () => {
        const tg = describeQuestSetting(spec('telegram'), { quest: { defaultChatId: 5, pollIntervalMs: 3000 }, host: { enabled: true, pollIntervalMs: 1000 } });
        const row = (name: string) => tg.find((v) => v.field.name === name)!;
        assert.deepEqual([row('defaultChatId').winner, row('defaultChatId').effective, row('defaultChatId').overridden], ['quest', 5, true]);
        assert.deepEqual([row('pollIntervalMs').winner, row('pollIntervalMs').effective], ['questHost', 1000], 'this host wins');
        assert.deepEqual(row('pollIntervalMs').values.map((v) => [v.layer, v.set, v.value]), [['defaults', true, 2000], ['quest', true, 3000], ['questHost', true, 1000]]);
        assert.deepEqual([row('enabled').winner, row('botTokenEnv').winner], ['questHost', 'defaults']);
        assert.equal(row('enabled').key, 'quest:telegram.enabled');
        // Where a field may be written.
        const enabled = spec('telegram').fields.find((f) => f.name === 'enabled')!;
        const chatId = spec('telegram').fields.find((f) => f.name === 'defaultChatId')!;
        assert.match(questSettingRefusal(spec('telegram'), enabled, 'quest') ?? '', /a field of this host/);
        assert.equal(questSettingRefusal(spec('telegram'), enabled, 'questHost'), undefined);
        assert.equal(questSettingRefusal(spec('telegram'), chatId, 'quest'), undefined);
        assert.match(questSettingRefusal(spec('telegram'), chatId, 'root') ?? '', /kept in the quest's files/);
        const mcpAuto = spec('mcpServer').fields.find((f) => f.name === 'autostart')!;
        assert.match(questSettingRefusal(spec('mcpServer'), mcpAuto, 'quest') ?? '', /a field of this host/);
        // Values by type.
        assert.match(questFieldValueRefusal(chatId, 'five') ?? '', /whole number/);
        assert.match(questFieldValueRefusal(spec('telegram').fields.find((f) => f.name === 'allowedUserIds')!, [1, 'x']) ?? '', /list of whole numbers/);
        assert.match(questFieldValueRefusal(spec('mcpServer').fields.find((f) => f.name === 'toolsMode')!, 'some') ?? '', /one of all, readonly, custom/);
        assert.equal(questFieldValueRefusal(chatId, 7), undefined);
        // An overlay's Save on the quest layer: the changed fields there, a host field into this host's file.
        const writes = overlayFieldWrites(spec('telegram'), { quest: { defaultChatId: 5 } }, 'quest', { enabled: true, botTokenEnv: '', defaultChatId: 9, allowedUserIds: [], pollIntervalMs: 2000 });
        assert.deepEqual(writes, [{ field: 'enabled', into: 'questHost', value: true }, { field: 'defaultChatId', into: 'quest', value: 9 }]);
    });

    test('QUSELA-2: the configuration editor', (t) => {
        const sources: Partial<Record<QuestSettingId, QuestSettingSource>> = {
            telegram: { quest: { defaultChatId: 5 }, host: { enabled: true } },
            chatQuestions: { host: { maxWaitMinutes: 10 } },
            mcpServer: { quest: { enabled: true, basePort: 20000 }, host: { autostart: true } },
        };
        const layers: ConfigLayer[] = [
            { kind: 'defaults', label: 'Defaults', exists: true, writable: false, content: {} },
            { kind: 'root', label: 'Root', file: '/r.json', exists: true, writable: true, content: {} },
            { kind: 'quest', label: 'Quest', file: '/q.yaml', exists: true, writable: true, content: {}, sections: { telegram: { defaultChatId: 5 }, cliServer: { autostart: true } } },
            { kind: 'questHost', label: 'Quest, this host', file: '/qh.yaml', exists: true, writable: true, content: {} },
        ];
        const writes: Array<[string, string, string, unknown]> = [];
        const model: ConfigEditorModel = {
            layers: () => layers, describe: () => describeConfig(layers, SCHEMA), schema: () => SCHEMA, standalone: () => false,
            write: () => { throw new Error('no configuration write'); },
            // As in the extension: the overlays start from the effective values of the same files.
            external: {
                values: () => ({ telegram: Object.fromEntries(describeQuestSetting(spec('telegram'), sources.telegram ?? {}).map((v) => [v.field.name, v.effective])) }),
                save: () => { throw new Error('the Status Page save is not taken on a quest layer'); },
            },
            questSettings: {
                read: () => sources,
                write: (id, layer, field, value) => {
                    writes.push([id, layer, field, value]);
                    const src = (sources[id] ??= {});
                    const key = layer === 'quest' ? 'quest' : 'host';
                    const sec = { ...(src[key] ?? {}) };
                    if (value === undefined) { delete sec[field]; } else { sec[field] = value; }
                    src[key] = sec;
                },
            },
        };
        let target = 'quest';
        const toPage: Win[] = [];
        const errors: string[] = [];
        const host: ConfigEditorHost = { post: (m) => { toPage.push(m); if (m.type === 'error') { errors.push(m.message); } }, getTarget: () => target, setTarget: (l) => { target = l; }, runCommand: () => {} };
        // The page.
        const html = read('media', 'configEditor', 'index.html');
        const w = new JSDOM(`<body>${html.slice(html.indexOf('<body>') + 6, html.indexOf('<script'))}</body>`, { runScripts: 'outside-only' }).window as Win;
        t.after(() => w.close());
        const fromPage: Win[] = [];
        w.acquireVsCodeApi = () => ({ postMessage: (m: Win) => fromPage.push(JSON.parse(JSON.stringify(m))) });
        w.__INIT__ = {};
        w.eval(read('media', 'shared', 'configSubEditors.js'));
        w.eval(read('media', 'configEditor', 'main.js'));
        const pump = (): void => {
            while (fromPage.length) { handleConfigEditorMessage(fromPage.shift(), model, host); }
            while (toPage.length) { w.dispatchEvent(new w.MessageEvent('message', { data: toPage.shift() })); }
        };
        pump();
        const doc = w.document;
        const row = (key: string): Win => doc.querySelector(`.key-row[data-key="${key}"]`);
        const click = (el: Win): void => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
        // In the table: a section per setting with its files, the values in the layer columns, the winner.
        for (const s of QUEST_SETTINGS) {
            const section = doc.querySelector(`details[data-section="quest-${s.id}"]`);
            assert.ok(section, s.id);
            assert.match(section.querySelector('.quest-files').textContent, new RegExp(s.files.questHost.replace(/[.<>]/g, '.')));
        }
        const chat = row('quest:telegram.defaultChatId');
        const cells = [...chat.querySelectorAll('td.cell')].map((c: Win) => [c.textContent, c.classList.contains('winner')]);
        assert.deepEqual(cells, [['0', false], ['·', false], ['5', true], ['·', false]], 'defaults, root, quest (the winner), quest-host');
        assert.match(chat.querySelector('.key').textContent, /overridden/);
        assert.equal(row('quest:chatQuestions.maxWaitMinutes').querySelector('td.cell.winner').textContent, '10');
        assert.match(doc.getElementById('body').textContent, /cliServer/, 'the quest files\' other sections still shown');
        assert.ok(!/"defaultChatId": 5/.test(doc.querySelector('.quest-section') ? doc.querySelector('.quest-section').textContent : ''), 'Telegram not shown twice');
        // A host field is not written into the quest layer: its row is blocked there, the host refuses it too.
        assert.match(row('quest:telegram.enabled').querySelector('.actions').textContent, /a field of this host/);
        handleConfigEditorMessage({ type: 'set', path: ['quest:telegram', 'enabled'], value: false }, model, host);
        assert.match(errors.pop() ?? '', /Not saved: Telegram — Enabled: a field of this host/);
        // Set, take over and remove into the target layer.
        chat.querySelector('.value').value = '8';
        click(chat.querySelector('[data-action="set"]'));
        pump();
        assert.deepEqual(writes.pop(), ['telegram', 'quest', 'defaultChatId', 8]);
        handleConfigEditorMessage({ type: 'setLayer', layer: 'questHost' }, model, host);
        handleConfigEditorMessage({ type: 'takeOver', path: ['quest:mcpServer', 'basePort'] }, model, host);
        assert.deepEqual(writes.pop(), ['mcpServer', 'questHost', 'basePort', 20000]);
        handleConfigEditorMessage({ type: 'remove', path: ['quest:chatQuestions', 'maxWaitMinutes'] }, model, host);
        assert.deepEqual(writes.pop(), ['chatQuestions', 'questHost', 'maxWaitMinutes', undefined]);
        handleConfigEditorMessage({ type: 'set', path: ['quest:chatQuestions', 'maxWaitMinutes'], value: 'soon' }, model, host);
        assert.match(errors.pop() ?? '', /whole number/);
        handleConfigEditorMessage({ type: 'setLayer', layer: 'root' }, model, host);
        handleConfigEditorMessage({ type: 'set', path: ['quest:telegram', 'pollIntervalMs'], value: 1 }, model, host);
        assert.match(errors.pop() ?? '', /kept in the quest's files/);
        // The Telegram overlay on the quest layer: the changed fields there, the host's into this host's file.
        handleConfigEditorMessage({ type: 'setLayer', layer: 'quest' }, model, host);
        pump();
        click(doc.querySelector('[data-action="openExternal"][data-external="telegram"]'));
        assert.match(doc.querySelector('.ce-overlay-where').textContent, /Save writes the fields you change into Quest \(enabled, start with the window and the bot token variable into Quest, this host/);
        doc.querySelector('.ce-overlay .sp-tg-pollIntervalMs').value = '4000';
        doc.querySelector('.ce-overlay .sp-tg-botTokenEnv').value = 'TG_TOKEN';
        writes.length = 0;
        click(doc.querySelector('.ce-overlay [data-overlay="save"]'));
        pump();
        assert.deepEqual(writes, [
            ['telegram', 'questHost', 'enabled', true], // set in this host's file already: kept there
            ['telegram', 'questHost', 'botTokenEnv', 'TG_TOKEN'], // a host field: this host's file, whatever the layer
            ['telegram', 'quest', 'defaultChatId', 8], // set in the quest layer already
            ['telegram', 'quest', 'pollIntervalMs', 4000], // changed
        ]);
        assert.equal(doc.querySelector('.ce-overlay'), null);
    });

    test('QUSELA-3: the files', () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tom-questsettings-'));
        stubbed.setWorkspaceFolders([root]);
        (stubbed.stub.workspace as Win).workspaceFile = (stubbed.stub.Uri as Win).file(path.join(root, 'ql_quest.code-workspace'));
        assert.equal(WsPaths.getWorkspaceQuestId(), 'ql_quest');
        const yaml = (f: string): Win => fs.existsSync(f) ? parseYaml(fs.readFileSync(f, 'utf8')) : undefined;
        const chatHost = path.join(root, '_ai', 'quests', 'ql_quest', `chat-questions.${WsPaths.hostSlug()}.ql_quest.yaml`);
        // An existing host file keeps working.
        fs.mkdirSync(path.dirname(chatHost), { recursive: true });
        fs.writeFileSync(chatHost, 'maxWaitMinutes: 12\nfallbackPrompt: Host text\n');
        assert.deepEqual(readChatQuestionsConfig(), { maxWaitMinutes: 12, fallbackPrompt: 'Host text' });
        // The quest layer: under the host file's fields.
        writeQuestSettingField('chatQuestions', 'quest', 'maxWaitMinutes', 30);
        writeQuestSettingField('chatQuestions', 'quest', 'fallbackPrompt', 'Quest text');
        assert.deepEqual(yaml(questConfigPath()).chatQuestions, { maxWaitMinutes: 30, fallbackPrompt: 'Quest text' }, 'into the quest\'s extension_config');
        assert.deepEqual(readChatQuestionsConfig(), { maxWaitMinutes: 12, fallbackPrompt: 'Host text' }, 'the host file wins');
        writeQuestSettingField('chatQuestions', 'questHost', 'maxWaitMinutes', undefined);
        assert.deepEqual(yaml(chatHost), { fallbackPrompt: 'Host text' }, 'into the host file');
        assert.deepEqual(readChatQuestionsConfig(), { maxWaitMinutes: 30, fallbackPrompt: 'Host text' }, 'read through the quest layer');
        writeQuestSettingField('chatQuestions', 'questHost', 'fallbackPrompt', undefined);
        assert.equal(fs.existsSync(chatHost), false, 'an empty host file goes');
        assert.deepEqual(readChatQuestionsConfig(), { maxWaitMinutes: 30, fallbackPrompt: 'Quest text' });
        // Telegram and the MCP server: into the quest's file or this host's.
        writeQuestSettingField('telegram', 'quest', 'defaultChatId', 7);
        writeQuestSettingField('telegram', 'questHost', 'enabled', true);
        assert.deepEqual([yaml(questConfigPath()).telegram, yaml(machineConfigPath()).telegram], [{ defaultChatId: 7 }, { enabled: true }]);
        writeQuestSettingField('mcpServer', 'quest', 'basePort', 20000);
        writeQuestSettingField('mcpServer', 'quest', 'host', '127.0.0.1');
        writeQuestSettingField('mcpServer', 'questHost', 'basePort', 21000);
        writeQuestSettingField('mcpServer', 'questHost', 'autostart', true);
        assert.deepEqual(getMcpServerConfig(), { basePort: 21000, host: '127.0.0.1' }, 'the host\'s fields over the quest\'s, its autostart left out');
        const sources = readQuestSettingSources()!;
        assert.deepEqual([sources.telegram, sources.chatQuestions?.quest, sources.mcpServer?.host], [{ quest: { defaultChatId: 7 }, host: { enabled: true } }, { maxWaitMinutes: 30, fallbackPrompt: 'Quest text' }, { basePort: 21000, autostart: true }]);
        (stubbed.stub.workspace as Win).workspaceFile = undefined;
    });
});
