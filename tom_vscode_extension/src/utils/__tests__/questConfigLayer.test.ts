/**
 * The quest layer of the configuration (13d_wslayout-1, src/utils/questConfigLayer.ts): the `config:` section of
 * the window's quest's `extension_config.<quest>.yaml` and of this host's `extension_config.<host>.<quest>.yaml`,
 * merged by TomAiConfiguration after the workspace layer; written through managers/extensionConfigStore.ts.
 *
 *   QL-1 the full read order: defaults < user-global < root < workspace < quest < quest-host, one key per layer
 *        boundary; the subsystem sections of the quest files are no configuration keys; loadSendToChatConfig sees
 *        the same
 *   QL-2 a quest value wins over the workspace's, a host value over the quest's; objects merged, arrays replaced;
 *        the compaction models stay the workspace's
 *   QL-3 the older per-quest compaction override (a top-level `compaction` section): effective before it is
 *        migrated; migrateQuestExtensionConfig moves it into `config.compaction` (what is set there wins), the other
 *        sections — an unknown one too — kept, and it stays effective
 *   QL-4 writes into the quest layer: setQuestConfigKey / updateQuestConfigOverlay change only `config:` (every
 *        other section kept), take effect at the next read, remove the section when emptied; the section writers
 *        keep `config:`; saves of TomAiConfiguration never write a quest file
 *   QL-5 the safety: a quest file that does not parse is left out of the merge and refuses a write (left as it
 *        is); a held lock makes the write wait, then fail without writing
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

const EXT = path.resolve(__dirname, '..', '..', '..');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261201_13d_wslayout-1_')));
const root = path.join(tmp, 'root');
const ws = path.join(root, 'inhouse', 'container');
const home = path.join(tmp, 'home');
const QUEST = 'q1';
fs.mkdirSync(path.join(root, '.tom'), { recursive: true });
fs.mkdirSync(path.join(ws, '.tom'), { recursive: true });
fs.mkdirSync(path.join(ws, '_ai', 'quests', QUEST, 'config'), { recursive: true });
fs.mkdirSync(path.join(home, '.tom', 'vscode'), { recursive: true });
fs.writeFileSync(path.join(root, '.tom', 'tom_root.yaml'), 'version: 1\n');
process.env.HOME = home;
process.env.USERPROFILE = home;

import { installVscodeStub } from '../../tools/__tests__/_vscode-stub.js';
const vscodeStub = installVscodeStub({ workspaceFolders: [ws] });
(vscodeStub.stub.workspace as Record<string, unknown>).workspaceFile = { fsPath: path.join(ws, `${QUEST}.code-workspace`), scheme: 'file' };

import { after } from 'node:test';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { TomAiConfiguration } from '../tomAiConfiguration.js';
import { loadSendToChatConfig } from '../sendToChatConfig.js';
import { hostSlugOf } from '../hostSlug.js';
import { acquireConfigLock } from '../lockedConfigWrite.js';
import { questOverlayOf, updateQuestFile } from '../questConfigLayer.js';
import {
    migrateQuestExtensionConfig, readQuestConfigOverlay, setQuestConfigKey, updateQuestConfigOverlay, writeMachineSection, writeQuestSection,
} from '../../managers/extensionConfigStore.js';

after(() => { vscodeStub.restore(); fs.rmSync(tmp, { recursive: true, force: true }); });

const rootFile = path.join(root, '.tom', 'tom_vscode_extension.json');
const wsFile = path.join(ws, '.tom', 'tom_vscode_extension.json');
const userFile = path.join(home, '.tom', 'vscode', 'tom_vscode_extension.user.yaml');
const questFile = path.join(ws, '_ai', 'quests', QUEST, 'config', `extension_config.${QUEST}.yaml`);
const hostFile = path.join(ws, '_ai', 'quests', QUEST, 'config', `extension_config.${hostSlugOf()}.${QUEST}.yaml`);

let tick = 0;
/** Write a file with a later mtime than the last one, so a cached read sees it. */
function write(file: string, value: unknown): void {
    const yaml = /\.ya?ml$/.test(file);
    fs.writeFileSync(file, typeof value === 'string' ? value : yaml ? stringifyYaml(value) : JSON.stringify(value, null, 2));
    tick += 10;
    const t = new Date(Date.now() + tick * 1000);
    fs.utimesSync(file, t, t);
}
const readYaml = (file: string): Record<string, unknown> => parseYaml(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
function cfg(): TomAiConfiguration {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    TomAiConfiguration.init({} as any);
    const c = TomAiConfiguration.instance;
    c.reload();
    return c;
}
/** Every layer sets `probe.<its name>` and the keys of the layers below it, so each boundary is checked. */
function layers(): void {
    write(userFile, { probe: { user: 'user', root: 'user', ws: 'user', quest: 'user', host: 'user' } });
    write(rootFile, { probe: { root: 'root', ws: 'root', quest: 'root', host: 'root' }, bridge: { requestTimeout: 1000 } });
    write(wsFile, { probe: { ws: 'ws', quest: 'ws', host: 'ws' }, todo: { defaultColumns: ['ws-a', 'ws-b'] }, extra: { mode: 'ws', x: 1 } });
    write(questFile, {
        telegram: { chatId: 7 },
        config: { probe: { quest: 'quest', host: 'quest' }, todo: { defaultColumns: ['quest'] }, extra: { mode: 'quest' }, compaction: { runEveryNRounds: 5 } },
    });
    write(hostFile, { questKeeperHeartbeatSetup: { groupWritten: 'x' }, cliServer: { autostart: true }, config: { probe: { host: 'host' }, extra: { x: 2 } } });
}

describe('the quest layer of the configuration', () => {
    test('QCL-1: the full read order', () => {
        layers();
        const c = cfg();
        assert.deepEqual(c.questLayerPaths(), [questFile, hostFile]);
        assert.deepEqual(c.getSection('probe'), { user: 'user', root: 'root', ws: 'ws', quest: 'quest', host: 'host' });
        assert.equal(c.getBridge().requestTimeout, 1000, 'the root layer');
        assert.equal((c.getSection('trail') as { compact?: { maxEntries?: number } }).compact?.maxEntries, (TomAiConfiguration.defaults.trail as { compact?: { maxEntries?: number } }).compact?.maxEntries, 'the compiled defaults under everything');
        for (const key of ['telegram', 'questKeeperHeartbeatSetup', 'cliServer']) {
            assert.equal(c.getSection(key), undefined, `${key}: a subsystem section, no configuration key`);
        }
        const shared = loadSendToChatConfig() as unknown as Record<string, Record<string, unknown>>;
        assert.equal(shared.probe.host, 'host', 'loadSendToChatConfig sees the quest layer too');
    });

    test('QCL-2: quest over workspace, host over quest, arrays replaced, models the workspace\'s', () => {
        layers();
        write(wsFile, { todo: { defaultColumns: ['ws-a', 'ws-b'] }, extra: { mode: 'ws', x: 1 }, compaction: { compactionModel: 'anthropic:ws', disabled: true } });
        const quest = readYaml(questFile);
        (quest.config as Record<string, unknown>).compaction = { compactionModel: 'localLlm:quest', memoryExtractionModel: 'localLlm:q', disabled: false };
        write(questFile, quest);
        const c = cfg();
        assert.deepEqual(c.getSection<{ defaultColumns?: string[] }>('todo')!, { defaultColumns: ['quest'] }, 'the quest\'s array replaces the workspace\'s');
        assert.deepEqual(c.getSection('extra'), { mode: 'quest', x: 2 }, 'objects merged: the quest\'s mode, the host\'s x');
        assert.deepEqual(c.getSection('compaction'), { compactionModel: 'anthropic:ws', disabled: false }, 'the quest switches compaction on; the model stays the workspace\'s');
    });

    test('QCL-3: the older compaction override, migrated', () => {
        layers();
        write(questFile, {
            compaction: { disabled: false, runEveryNRounds: 9, rawTurnsKept: 2, compactionModel: 'localLlm:x' },
            config: { compaction: { rawTurnsKept: 6 } },
            telegram: { chatId: 7 },
            futureSection: { keep: ['me'] },
        });
        write(wsFile, { compaction: { disabled: true, runEveryNRounds: 15, compactionModel: 'anthropic:ws' } });
        let c = cfg();
        const expected = { disabled: false, runEveryNRounds: 9, rawTurnsKept: 6, compactionModel: 'anthropic:ws' };
        assert.deepEqual(c.getSection('compaction'), expected, 'effective before it is migrated; config: wins over it');
        migrateQuestExtensionConfig(QUEST);
        const doc = readYaml(questFile);
        assert.equal(doc.compaction, undefined, 'the older section is gone');
        assert.deepEqual(doc.config, { compaction: { disabled: false, runEveryNRounds: 9, rawTurnsKept: 6, compactionModel: 'localLlm:x' } });
        assert.deepEqual(doc.telegram, { chatId: 7 });
        assert.deepEqual(doc.futureSection, { keep: ['me'] }, 'an unknown section is kept');
        c = cfg();
        assert.deepEqual(c.getSection('compaction'), expected, 'still effective after the migration');
        const again = fs.readFileSync(questFile, 'utf8');
        migrateQuestExtensionConfig(QUEST);
        assert.equal(fs.readFileSync(questFile, 'utf8'), again, 'a second run changes nothing');
    });

    test('QCL-4: writes into the quest layer', async () => {
        layers();
        write(questFile, { telegram: { chatId: 7 }, futureSection: { keep: 1 } });
        const c = cfg();
        assert.equal(c.getSection<Record<string, unknown>>('extra')?.mode, 'ws');
        setQuestConfigKey('quest', 'extra', { mode: 'set-by-quest' }, QUEST);
        assert.deepEqual(readYaml(questFile), { telegram: { chatId: 7 }, futureSection: { keep: 1 }, config: { extra: { mode: 'set-by-quest' } } });
        assert.equal(c.getSection<Record<string, unknown>>('extra')?.mode, 'set-by-quest', 'effective at the next read');
        updateQuestConfigOverlay('host', (config) => ({ ...config, extra: { mode: 'host' } }), QUEST);
        assert.equal(c.getSection<Record<string, unknown>>('extra')?.mode, 'host');
        assert.deepEqual(readQuestConfigOverlay('host', QUEST), { probe: { host: 'host' }, extra: { mode: 'host' } });
        // A section writer keeps the config: section.
        writeQuestSection('telegram', { chatId: 8 }, QUEST);
        writeMachineSection('cliServer', { autostart: false }, QUEST);
        assert.deepEqual(readYaml(questFile).config, { extra: { mode: 'set-by-quest' } });
        assert.deepEqual(readQuestConfigOverlay('host', QUEST).extra, { mode: 'host' });
        // Emptied: the section goes.
        setQuestConfigKey('quest', 'extra', undefined, QUEST);
        assert.equal(readYaml(questFile).config, undefined);
        // TomAiConfiguration's saves go to the root file only.
        const questBefore = fs.readFileSync(questFile, 'utf8');
        const hostBefore = fs.readFileSync(hostFile, 'utf8');
        await c.saveBridge({ ...c.getBridge(), requestTimeout: 2222 });
        assert.equal(fs.readFileSync(questFile, 'utf8'), questBefore);
        assert.equal(fs.readFileSync(hostFile, 'utf8'), hostBefore);
        assert.equal((JSON.parse(fs.readFileSync(rootFile, 'utf8')) as Record<string, Record<string, unknown>>).bridge.requestTimeout, 2222);
    });

    test('QCL-5: the safety of the quest files', () => {
        layers();
        write(questFile, 'config: [unclosed\n');
        const c = cfg();
        assert.equal(c.getSection<Record<string, unknown>>('probe')?.quest, 'ws', 'a quest file that does not parse is left out');
        assert.equal(c.getSection<Record<string, unknown>>('probe')?.host, 'host', 'the host file still counts');
        assert.throws(() => setQuestConfigKey('quest', 'extra', { mode: 'x' }, QUEST), /does not parse/);
        assert.equal(fs.readFileSync(questFile, 'utf8'), 'config: [unclosed\n', 'left as it is');
        // A held lock: the write waits, then fails without writing.
        const release = acquireConfigLock(fs.realpathSync(hostFile));
        try {
            const before = fs.readFileSync(hostFile, 'utf8');
            assert.throws(() => updateQuestFile(hostFile, (doc) => ({ ...doc, config: {} }), { maxWaitMs: 100 }), /lock/);
            assert.equal(fs.readFileSync(hostFile, 'utf8'), before);
        } finally {
            release();
        }
        assert.deepEqual(questOverlayOf('not an object'), {});
    });
});
