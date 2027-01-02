/**
 * The `_ai` format migration (src/utils/aiFormatMigration.ts, run by
 * scripts/migrate-ai-formats.cjs): brings every quest to the current formats in
 * one idempotent run, with a dry run that lists every change.
 *
 *   FM-1 a dry run lists the changes and writes nothing
 *   FM-2 applied: the per-quest rolling tail, trail pair and the quest's live trail move into this host's
 *        `default@default` session storage (`history/<host>/sessions/`), the raw trail into its `trail/`; the
 *        compacted history and its snapshots at `history/` (`history.json`, `compacted_history.md`, …) stay
 *        there as the quest's own history; flat quest memory into the quest's `memory/`; the pair becomes
 *        turns of the host trail (format version 11); the migration marker is written; a second run lists nothing
 *   FM-3 a file the session already has is merged with the reconcile's merge driver (the live trail:
 *        ai-trail) and the legacy copy removed; a failed merge keeps both and is a problem; machine-local scratch
 *        (rawTurns.json, compaction_rounds.json) keeps the newer copy
 *   FM-4 the raw trail: `current_prompt.*` (now written per session) is deleted, `last_request*` stays (it is
 *        written there), a tool result whose number the session already uses gets the next free number
 *   FM-5 a session record stored as `fork-from-base` is rewritten as `per-prompt`
 *   FM-6 a legacy `quest-refresh.yaml` / `quest-refresh.<host>.<quest>.yaml` is removed, and the `questRefresh`
 *        section leaves the host's `config/extension_config.<host>.<quest>.yaml` (format version 13)
 *   FM-7 the legacy `mcpServer` block of the workspace config is folded (without `autoStart`) into every
 *        quest's `config/extension_config.<quest>.yaml` that exists and has no `mcpServer` section, and removed;
 *        `keylessNetworks` (a key of the layered configuration) stays in the workspace config and reaches no
 *        quest; a block of only `keylessNetworks` is left as it is
 *        (FM-6, FM-7: the config files start where a format version 10 `_ai` has them, the quest folder's top)
 *   FM-8 `blocking` is filled on every live todo that live todos name in `blocked_by`
 *   FM-9 a todo tagged `user-action` without the field gets `user_action: true`
 *   FM-11 the trail pair at the quest folder's top (its oldest place) moves into the session too and becomes turns
 *         of the host trail; a second run lists nothing
 *   FM-10 the trail pair merged into the session keeps the compact trail limit (seen in the host trail it becomes): `compactTrailMaxEntries`, else the
 *         workspace config's `trail.compact.maxEntries`, else 2000 — the newest turns kept
 */

/* eslint-disable @typescript-eslint/naming-convention -- `blocked_by`, `user_action` are the todo schema's keys */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parse } from 'yaml';

import { migrateAiFormats, type MergeDriver } from '../aiFormatMigration';
import { parseHostTrail } from '../../services/hostTrailTurns';

function sandbox() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-format-'));
    const ai = path.join(root, '_ai');
    const q = path.join(ai, 'quests', 'qa');
    fs.mkdirSync(path.join(q, 'history'), { recursive: true });
    const write = (rel: string, text: string) => {
        const p = path.join(ai, rel);
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, text);
        return p;
    };
    const exists = (rel: string) => fs.existsSync(path.join(ai, rel));
    const read = (rel: string) => fs.readFileSync(path.join(ai, rel), 'utf8');
    return { root, ai, write, exists, read };
}

const merges: Array<[MergeDriver, string, string]> = [];
function merge(driver: MergeDriver, target: string, legacy: string): string | undefined {
    merges.push([driver, path.basename(target), path.basename(legacy)]);
    if (fs.readFileSync(legacy, 'utf8').includes('UNMERGEABLE')) { return undefined; }
    return fs.readFileSync(target, 'utf8') + fs.readFileSync(legacy, 'utf8');
}

function run(s: ReturnType<typeof sandbox>, apply: boolean, extra: { workspaceConfigPath?: string } = {}) {
    return migrateAiFormats({ aiRoot: s.ai, hostSlug: 'mbp', apply, merge, ...extra });
}

describe('ai format migration', () => {
    test('FM-1: a dry run writes nothing', () => {
        const s = sandbox();
        s.write('quests/qa/history/history.json', '{}');
        s.write('quests/qa/live-trail.md', 'x');
        const r = run(s, false);
        assert.ok(r.changes.some((c) => c.quest === 'qa' && /live-trail\.md/.test(c.detail)));
        assert.equal(r.changes.some((c) => /history\.json/.test(c.detail)), false, 'the quest\'s history stays');
        assert.ok(s.exists('quests/qa/live-trail.md'));
        assert.equal(s.exists('quests/qa/history/mbp'), false);
    });

    test('FM-2: moved into the default session; idempotent', () => {
        const s = sandbox();
        s.write('quests/qa/history/history.json', '{}');
        s.write('quests/qa/history/compacted_history.md', 'c');
        s.write('quests/qa/history/qa.anthropic.prompts.md', 'p');
        s.write('quests/qa/live-trail.md', 'l');
        s.write('trail/anthropic/qa/20261001_1_request.json', '{}');
        s.write('memory/qa/facts.md', 'f');
        run(s, true);
        for (const rel of ['live-trail.md', 'trail/20261001_1_request.json']) {
            assert.ok(s.exists(`quests/qa/history/mbp/sessions/default@default/${rel}`), rel);
        }
        for (const rel of ['history.json', 'compacted_history.md']) {
            assert.equal(s.read(`quests/qa/history/${rel}`), rel === 'history.json' ? '{}' : 'c', `${rel}: the quest's history, in place`);
        }
        assert.equal(s.exists('quests/qa/history/sessions'), false);
        assert.equal(s.exists(`quests/qa/history/mbp/sessions/default@default/qa.anthropic.prompts.md`), false, 'the pair is converted into the host trail');
        assert.equal(s.read('quests/qa/memory/facts.md'), 'f', 'flat quest memory: the quest\'s curated memory (format version 11)');
        assert.equal(s.exists('memory'), false);
        assert.equal(s.exists('quests/qa/live-trail.md'), false);
        assert.ok(s.exists('quests/qa/history/mbp/sessions/.storage-version'));
        assert.deepEqual(run(s, false).changes, [], 'nothing left to migrate');
    });

    test('FM-11: the trail pair at the quest folder\'s top', () => {
        const s = sandbox();
        s.write('quests/qa/qa.anthropic.prompts.md', '=== PROMPT top1 2026-08-04T00:59:04.078Z 1 ===\n\nfrom the top\n\n');
        s.write('quests/qa/qa.anthropic.answers.md', '=== ANSWER top1 2026-08-04T01:00:00.000Z 1 ===\n\nthe answer\n\n');
        const dry = run(s, false);
        assert.ok(dry.changes.some((c) => c.quest === 'qa' && c.step === 'storage' && /quests\/qa\/qa\.anthropic\.prompts\.md/.test(c.detail)), 'listed by the dry run');
        run(s, true);
        assert.equal(s.exists('quests/qa/qa.anthropic.prompts.md'), false);
        assert.equal(s.exists('quests/qa/qa.anthropic.answers.md'), false);
        const turns = parseHostTrail(s.read('quests/qa/history/trail.mbp.md'));
        assert.deepEqual(turns.map((t) => [t.id, t.prompt.trim()]), [['top1', 'from the top']], 'a turn of the host trail');
        assert.deepEqual(run(s, false).changes, [], 'nothing left to migrate');
    });

    test('FM-10: the merged trail pair keeps the compact trail limit', () => {
        const entries = (from: number, n: number): string => Array.from({ length: n }, (_, i) => {
            const seq = from + n - 1 - i;
            return `=== PROMPT r${seq} 2026-11-20T10:00:00.000Z ${seq} ===\n\nbody ${seq}\n\n`;
        }).join('');
        const setup = () => {
            const s = sandbox();
            s.write('quests/qa/history/mbp/sessions/default@default/qa.anthropic.prompts.md', entries(101, 6));
            s.write('quests/qa/history/qa.anthropic.prompts.md', entries(1, 6));
            return s;
        };
        const turns = (s: ReturnType<typeof sandbox>) => parseHostTrail(s.read('quests/qa/history/trail.mbp.md'));
        let s = setup();
        migrateAiFormats({ aiRoot: s.ai, hostSlug: 'mbp', apply: true, merge, compactTrailMaxEntries: 4 });
        assert.equal(turns(s).length, 4, 'the option');
        assert.ok(turns(s).some((t) => t.id === 'r106'), 'the newest kept');
        assert.equal(s.exists('quests/qa/history/qa.anthropic.prompts.md'), false);

        s = setup();
        const config = s.write('../.tom/tom_vscode_extension.json', JSON.stringify({ trail: { compact: { maxEntries: 9 } } }));
        run(s, true, { workspaceConfigPath: config });
        assert.equal(turns(s).length, 9, 'the workspace config');

        s = setup();
        run(s, true);
        assert.equal(turns(s).length, 12, 'within the default 2000: the whole union');
    });

    test('FM-3: merged with the reconcile drivers; failure kept as a problem', () => {
        merges.length = 0;
        const s = sandbox();
        s.write('quests/qa/history/mbp/sessions/default@default/live-trail.md', 'NEW ');
        s.write('quests/qa/live-trail.md', 'OLD');
        s.write('quests/qa/history/mbp/sessions/default@default/rawTurns.json', '[1]');
        const old = s.write('quests/qa/history/rawTurns.json', '[0]');
        const past = new Date(Date.now() - 60_000);
        fs.utimesSync(old, past, past);
        const r = run(s, true);
        assert.equal(s.read('quests/qa/history/mbp/sessions/default@default/live-trail.md'), 'NEW OLD');
        assert.equal(s.exists('quests/qa/live-trail.md'), false);
        assert.deepEqual(merges.map((m) => m[0]), ['ai-trail']);
        assert.deepEqual(r.problems, []);
        assert.equal(s.read('quests/qa/history/mbp/sessions/default@default/rawTurns.json'), '[1]');
        assert.equal(s.exists('quests/qa/history/rawTurns.json'), false);

        const f = sandbox();
        f.write('quests/qa/history/mbp/sessions/default@default/live-trail.md', 'NEW ');
        f.write('quests/qa/live-trail.md', 'UNMERGEABLE');
        const failed = run(f, true);
        assert.ok(f.exists('quests/qa/live-trail.md'), 'a failed merge keeps the legacy file');
        assert.equal(f.read('quests/qa/history/mbp/sessions/default@default/live-trail.md'), 'NEW ');
        assert.ok(failed.problems.some((p) => /live-trail\.md/.test(p.detail)));
    });

    test('FM-4: the raw trail', () => {
        const s = sandbox();
        s.write('trail/anthropic/qa/current_prompt.queue.user.md', 'p');
        s.write('trail/anthropic/qa/last_request.json', '{}');
        s.write('trail/anthropic/qa/tool_results/t1.json', '"legacy"');
        s.write('quests/qa/history/mbp/sessions/default@default/trail/tool_results/t1.json', '"session"');
        s.write('quests/qa/history/mbp/sessions/default@default/trail/tool_results/t2.json', '"session2"');
        run(s, true);
        assert.equal(s.exists('trail/anthropic/qa/current_prompt.queue.user.md'), false);
        assert.ok(s.exists('trail/anthropic/qa/last_request.json'));
        assert.equal(s.read('quests/qa/history/mbp/sessions/default@default/trail/tool_results/t3.json'), '"legacy"');
        assert.equal(s.read('quests/qa/history/mbp/sessions/default@default/trail/tool_results/t1.json'), '"session"');
    });

    test('FM-5: fork-from-base becomes per-prompt', () => {
        const s = sandbox();
        s.write('quests/qa/history/f.session.json', JSON.stringify({ basedOn: 'b', mode: 'fork-from-base' }, null, 2));
        run(s, true);
        assert.equal(JSON.parse(s.read('quests/qa/history/mbp/f.session.json')).mode, 'per-prompt', 'and moved to this host (format version 11)');
    });

    test('FM-6: legacy quest-refresh files removed', () => {
        const s = sandbox();
        s.write('quests/qa/quest-refresh.yaml', 'panels:\n  anthropic:\n    count: 2\n');
        s.write('quests/qa/quest-refresh.big.qa.yaml', 'panels:\n  anthropic:\n    count: 5\n');
        s.write('quests/qa/extension_config.big.qa.yaml', 'questRefresh:\n  panels:\n    anthropic:\n      count: 9\ntelegram:\n  enabled: true\n');
        run(s, true);
        const big = parse(s.read('quests/qa/config/extension_config.big.qa.yaml'));
        assert.equal(big.questRefresh, undefined, 'the section goes (format version 13)');
        assert.equal(big.telegram.enabled, true, 'the other sections stay');
        assert.equal(s.exists('quests/qa/quest-refresh.yaml'), false);
        assert.equal(s.exists('quests/qa/quest-refresh.big.qa.yaml'), false);
    });

    test('FM-7: the legacy mcpServer block', () => {
        const s = sandbox();
        s.write('quests/qa/extension_config.qa.yaml', 'telegram:\n  enabled: false\n');
        fs.mkdirSync(path.join(s.ai, 'quests', 'qb'), { recursive: true });
        s.write('quests/qc/extension_config.qc.yaml', 'mcpServer:\n  enabled: false\n');
        const cfg = path.join(s.root, 'tom_vscode_extension.json');
        fs.writeFileSync(cfg, JSON.stringify({ a: 1, mcpServer: { enabled: true, basePort: 19920, autoStart: true } }, null, 4) + '\n');
        run(s, true, { workspaceConfigPath: cfg });
        assert.deepEqual(parse(s.read('quests/qa/config/extension_config.qa.yaml')).mcpServer, { enabled: true, basePort: 19920 });
        assert.equal(s.exists('quests/qb/config/extension_config.qb.yaml'), false, 'no config file is created');
        assert.deepEqual(parse(s.read('quests/qc/config/extension_config.qc.yaml')).mcpServer, { enabled: false });
        const after = JSON.parse(fs.readFileSync(cfg, 'utf8'));
        assert.deepEqual(after, { a: 1 });
        assert.match(fs.readFileSync(cfg, 'utf8'), /^\{\n {4}"a"/, 'indentation kept');

        // keylessNetworks stays in the workspace config, the legacy fields go to the quests.
        const t = sandbox();
        t.write('quests/qa/extension_config.qa.yaml', 'telegram:\n  enabled: false\n');
        const cfg2 = path.join(t.root, 'tom_vscode_extension.json');
        fs.writeFileSync(cfg2, JSON.stringify({ a: 1, mcpServer: { enabled: true, keylessNetworks: ['10.77.0.0/16'] } }, null, 4) + '\n');
        run(t, true, { workspaceConfigPath: cfg2 });
        assert.deepEqual(parse(t.read('quests/qa/config/extension_config.qa.yaml')).mcpServer, { enabled: true }, 'no keylessNetworks in the quest');
        assert.deepEqual(JSON.parse(fs.readFileSync(cfg2, 'utf8')), { a: 1, mcpServer: { keylessNetworks: ['10.77.0.0/16'] } });
        // A block of only keylessNetworks: nothing to fold, the file untouched.
        const u = sandbox();
        u.write('quests/qa/extension_config.qa.yaml', 'telegram:\n  enabled: false\n');
        const cfg3 = path.join(u.root, 'tom_vscode_extension.json');
        const body = JSON.stringify({ a: 1, mcpServer: { keylessNetworks: ['10.77.0.0/16'] } }, null, 2);
        fs.writeFileSync(cfg3, body);
        run(u, true, { workspaceConfigPath: cfg3 });
        assert.equal(fs.readFileSync(cfg3, 'utf8'), body);
        assert.equal('mcpServer' in (parse(u.read('quests/qa/config/extension_config.qa.yaml')) ?? {}), false);
    });

    test('FM-8 and FM-9: blocking filled, user_action from the tag', () => {
        const s = sandbox();
        s.write('quests/qa/todos.qa.todo.yaml', [
            'todos:',
            '  - id: b', '    description: b', '    status: not-started',
            '  - id: w', '    description: w', '    status: blocked', '    blocked_by:', '      - b',
            '  - id: u', '    description: u', '    status: not-started', '    tags:', '      - user-action',
            '',
        ].join('\n'));
        const dry = run(s, false);
        assert.ok(dry.changes.some((c) => c.step === 'blocking'));
        run(s, true);
        const todos = parse(s.read('quests/qa/todos.qa.todo.yaml')).todos as Array<Record<string, unknown>>;
        assert.deepEqual(todos.find((t) => t.id === 'b')!.blocking, ['w']);
        assert.equal(todos.find((t) => t.id === 'u')!.user_action, true);
        assert.deepEqual(run(s, false).changes, []);
    });
});
