/**
 * `_ai` format version 13 (utils/questKeeperMigration.ts; collab_execution 02_cex6): the quest keeper's heartbeat
 * replaced the quest refresh.
 *
 *   QKM-1 the attention notes renamed; an identical target removes the old file; a different one is a problem
 *   QKM-2 `questRefresh` leaves every extension configuration of the quest (top level and the quest layer), the
 *         other sections and comments stay
 *   QKM-3 the workspace config: the refresh prompt as the heartbeat template (placeholders renamed), unless one is
 *         set; `questRefresh` removed
 *   QKM-4 through migrateAiFormats: the current stamp, a second run lists nothing, a dry run writes nothing
 */

import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { parse } from 'yaml';

import { migrateQuestKeeperFiles, migrateRefreshSettings, QUEST_KEEPER_FORMAT_VERSION } from '../questKeeperMigration.js';
import { migrateAiFormats } from '../aiFormatMigration.js';
import { AI_FORMAT_VERSION, readAiFormatStamp } from '../aiFormatVersion.js';

function sandbox(): { ai: string; root: string; write(rel: string, text: string): void; read(rel: string): string; exists(rel: string): boolean } {
    const root = fs.mkdtempSync(path.join(path.resolve(__dirname, '..', '..', '..', '..', '..', '..'), 'ztmp', 'vscode_extension_261208_02_cex6_qkm-'));
    const ai = path.join(root, '_ai');
    fs.mkdirSync(path.join(ai, 'quests'), { recursive: true });
    return {
        ai, root,
        write: (rel, text) => { const f = path.join(ai, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); },
        read: (rel) => fs.readFileSync(path.join(ai, rel), 'utf8'),
        exists: (rel) => fs.existsSync(path.join(ai, rel)),
    };
}

function run(s: ReturnType<typeof sandbox>, quests: string[], apply = true): { changes: string[]; problems: string[] } {
    const out = { changes: [] as string[], problems: [] as string[] };
    migrateQuestKeeperFiles({
        aiRoot: s.ai, apply, quests,
        change: (q, d) => out.changes.push(`${q}: ${d}`),
        problem: (q, d) => out.problems.push(`${q}: ${d}`),
    });
    return out;
}

describe('format version 13: the quest keeper', () => {
    test('QKM-1: the attention notes', () => {
        const s = sandbox();
        s.write('quests/qa/quest_refresh.qa.md', '# notes A\n');
        s.write('quests/qb/quest_refresh.qb.md', 'same\n');
        s.write('quests/qb/quest_keeper.qb.md', 'same\n');
        s.write('quests/qc/quest_refresh.qc.md', 'old\n');
        s.write('quests/qc/quest_keeper.qc.md', 'new\n');
        const dry = run(s, ['qa', 'qb', 'qc'], false);
        assert.deepEqual(dry.changes, ['qa: quest_refresh.qa.md as quest_keeper.qa.md', 'qb: remove quest_refresh.qb.md (quest_keeper.qb.md holds the same)']);
        assert.ok(s.exists('quests/qa/quest_refresh.qa.md'), 'a dry run writes nothing');
        const r = run(s, ['qa', 'qb', 'qc']);
        assert.deepEqual(r.problems, ['qc: quest_refresh.qc.md and quest_keeper.qc.md both exist and differ: merge them into quest_keeper.qc.md by hand']);
        assert.deepEqual([s.read('quests/qa/quest_keeper.qa.md'), s.exists('quests/qa/quest_refresh.qa.md'), s.exists('quests/qb/quest_refresh.qb.md')], ['# notes A\n', false, false]);
        assert.ok(s.exists('quests/qc/quest_refresh.qc.md'), 'a problem leaves both');
        fs.rmSync(s.root, { recursive: true, force: true });
    });

    test('QKM-2: the settings sections', () => {
        const s = sandbox();
        s.write('quests/qa/config/extension_config.mbp.qa.yaml', '# machine file\nquestRefresh:\n  panels:\n    anthropic:\n      count: 3\ntelegram:\n  enabled: true\n');
        s.write('quests/qa/config/extension_config.qa.yaml', 'config:\n  questRefresh:\n    anthropic:\n      promptInterval: 4\n  trail:\n    compact:\n      maxEntries: 9\n');
        s.write('quests/qa/config/process-state.qa.yaml', 'questRefresh: not a config file\n');
        const r = run(s, ['qa']);
        assert.deepEqual(r.changes, [
            'qa: config/extension_config.mbp.qa.yaml: questRefresh removed',
            'qa: config/extension_config.qa.yaml: config.questRefresh removed',
        ]);
        assert.equal(s.read('quests/qa/config/extension_config.mbp.qa.yaml'), '# machine file\n\ntelegram:\n  enabled: true\n', 'the rest kept, with its comment');
        assert.deepEqual(parse(s.read('quests/qa/config/extension_config.qa.yaml')), { config: { trail: { compact: { maxEntries: 9 } } } });
        assert.match(s.read('quests/qa/config/process-state.qa.yaml'), /questRefresh/, 'not an extension configuration');
        assert.deepEqual(run(s, ['qa']).changes, [], 'a second run: nothing');
        fs.rmSync(s.root, { recursive: true, force: true });
    });

    test('QKM-3: the workspace config', () => {
        const migrated = migrateRefreshSettings({
            questRefresh: { anthropic: { promptInterval: 20, refreshPrompt: 'Read:\n${refreshSessions}\nKeep quest_refresh.<quest>.md.' } },
            trail: { compact: { maxEntries: 5 } },
        });
        assert.deepEqual(migrated.config, {
            trail: { compact: { maxEntries: 5 } },
            questKeeperHeartbeat: { prompt: 'Read:\n${heartbeatSessions}\nKeep quest_keeper.<quest>.md.' },
        });
        assert.deepEqual(migrated.done, ['the refresh prompt as questKeeperHeartbeat.prompt', 'questRefresh removed']);
        const kept = migrateRefreshSettings({ questRefresh: { anthropic: { refreshPrompt: 'old' } }, questKeeperHeartbeat: { prompt: 'mine' } });
        assert.deepEqual(kept.config, { questKeeperHeartbeat: { prompt: 'mine' } }, 'a heartbeat template already set wins');
        assert.deepEqual(migrateRefreshSettings({ trail: {} }), { config: { trail: {} }, done: [] });
        assert.deepEqual(migrateRefreshSettings({ questRefresh: { anthropic: { refreshPrompt: '' } } }).done, ['questRefresh removed'], 'an empty prompt is not carried');
    });

    test('QKM-4: through migrateAiFormats', () => {
        assert.ok(AI_FORMAT_VERSION >= QUEST_KEEPER_FORMAT_VERSION, 'the keeper\'s step is part of the current migration');
        const s = sandbox();
        s.write('quests/qa/quest_refresh.qa.md', 'notes\n');
        s.write('quests/qa/config/extension_config.mbp.qa.yaml', 'questRefresh:\n  panels: {}\n');
        const cfg = path.join(s.root, 'tom_vscode_extension.json');
        fs.writeFileSync(cfg, JSON.stringify({ questRefresh: { anthropic: { promptInterval: 3, refreshPrompt: 'P ${refreshSessions}' } } }, null, 4) + '\n');
        const go = (apply: boolean) => migrateAiFormats({ aiRoot: s.ai, hostSlug: 'mbp', apply, merge: () => undefined, workspaceConfigPath: cfg, today: '2026-12-08' });
        const dry = go(false);
        assert.deepEqual(dry.changes.filter((c) => c.step === 'quest-keeper').map((c) => `${c.quest}: ${c.detail}`), [
            'qa: quest_refresh.qa.md as quest_keeper.qa.md',
            'qa: config/extension_config.mbp.qa.yaml: questRefresh removed',
            `(workspace): ${cfg}: the refresh prompt as questKeeperHeartbeat.prompt`,
            `(workspace): ${cfg}: questRefresh removed`,
        ]);
        assert.ok(s.exists('quests/qa/quest_refresh.qa.md'));
        const applied = go(true);
        assert.deepEqual(applied.problems, []);
        assert.deepEqual(JSON.parse(fs.readFileSync(cfg, 'utf8')), { questKeeperHeartbeat: { prompt: 'P ${heartbeatSessions}' } });
        assert.equal(readAiFormatStamp(s.ai)?.version, AI_FORMAT_VERSION);
        assert.deepEqual(go(false).changes.filter((c) => c.step === 'quest-keeper'), [], 'a second run lists nothing');
        fs.rmSync(s.root, { recursive: true, force: true });
    });
});
