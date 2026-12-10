/**
 * The `_ai` format migration step `issues-into-quests` (src/utils/issuesIntoQuestsMigration.ts, run by
 * aiFormatMigration.ts) and its runner (src/services/issuekitRunner.ts).
 *
 *   IQ-1 skipped: no buildkit_master.yaml, no `issuekit: issue_tracking:`, or `migrated:` there already; no
 *        workspace root given
 *   IQ-2 dry run: with a runner, `issuekit :migrate-issues --dry-run` and its summary as changes; without one, the
 *        line that it will run; a dry run that cannot run says it will run and adds a note
 *   IQ-3 apply: the runner gets `:migrate-issues`, its summary (from the `Issues migration` line, with the report
 *        path) is recorded as changes, and the format stamp is written
 *   IQ-4 a missing issuekit, a missing GitHub token or a failed run is a note, never a problem: the stamp is still
 *        written; without a runner it is a note too
 *   IQ-5 the runner: the issuekit the lookup finds, run in the workspace root with the window's environment; none
 *        found answers `missing`; a failing run answers its stdout and stderr
 *   IQ-6 issuekit resolves as a build tool
 */

/* eslint-disable @typescript-eslint/naming-convention -- environment variable names (GITHUB_TOKEN, PATH) */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';

import { migrateAiFormats } from '../aiFormatMigration';
import { issuesMigrationPending, migrateIssuesIntoQuests, migrationSummaryLines, type IssuekitRunResult } from '../issuesIntoQuestsMigration';
import { makeIssuekitRunner } from '../../services/issuekitRunner';
import { BUILD_TOOLS, resolveBuildTool } from '../../services/buildTools';
import { readAiFormatStamp } from '../aiFormatVersion';

const EXT = path.join(__dirname, '..', '..', '..');
const SANDBOX = fs.mkdtempSync(path.join(EXT, '..', '..', '..', 'ztmp', 'vscode_extension_261210_issmig1_issues-'));
after(() => { fs.rmSync(SANDBOX, { recursive: true, force: true }); });

let n = 0;
/** A workspace folder with `_ai/quests/` and the given buildkit_master.yaml (none when undefined). */
function workspace(master: string | undefined): { root: string; ai: string } {
    const root = path.join(SANDBOX, `ws${++n}`);
    const ai = path.join(root, '_ai');
    fs.mkdirSync(path.join(ai, 'quests'), { recursive: true });
    if (master !== undefined) { fs.writeFileSync(path.join(root, 'buildkit_master.yaml'), master); }
    return { root, ai };
}
const PENDING = 'name: ws\nissuekit:\n  issue_tracking:\n    issues_repo: o/issues\n    tests_repo: o/tests\n  github_auth:\n    env_variable: GITHUB_TOKEN\n';
const SUMMARY = 'Loading...\nIssues migration: 1 migrated, 0 left, 2 test id(s) rewritten\n  #4 → QA-20261209-1 (quest qa, new)\nReport: _ai/workspaces/ws.issues_migration.20261210.md\n';

function collect(root: string | undefined, apply: boolean, runner?: (args: string[]) => IssuekitRunResult) {
    const changes: string[] = [];
    const notes: string[] = [];
    const calls: string[][] = [];
    migrateIssuesIntoQuests({
        workspaceRoot: root, apply, ...(runner ? { runIssuekit: (args: string[]) => { calls.push(args); return runner(args); } } : {}),
        change: (d) => changes.push(d), note: (d) => notes.push(d),
    });
    return { changes, notes, calls };
}

describe('the step issues-into-quests', () => {
    test('IIQM-1: skipped', () => {
        const ok = (): IssuekitRunResult => ({ ok: true, output: SUMMARY });
        for (const master of [undefined, 'name: ws\n', 'issuekit:\n  github_auth:\n    env_variable: GITHUB_TOKEN\n', `${PENDING.replace('tests_repo: o/tests', 'tests_repo: o/tests\n    migrated: 2026-12-09')}`]) {
            const { root } = workspace(master);
            assert.equal(issuesMigrationPending(root), false, String(master));
            const r = collect(root, true, ok);
            assert.deepEqual([r.changes, r.notes, r.calls], [[], [], []], String(master));
        }
        assert.equal(issuesMigrationPending(undefined), false);
        assert.equal(issuesMigrationPending(workspace(PENDING).root), true);
    });

    test('IIQM-2: dry run', () => {
        const { root } = workspace(PENDING);
        const dry = collect(root, false, () => ({ ok: true, output: `[DRY RUN] ${SUMMARY.split('\n').slice(1, 3).join('\n')}` }));
        assert.deepEqual(dry.calls, [[':migrate-issues', '--dry-run']]);
        assert.deepEqual(dry.changes, [
            'issuekit :migrate-issues will run — Issues migration: 1 migrated, 0 left, 2 test id(s) rewritten',
            'issuekit :migrate-issues will run —   #4 → QA-20261209-1 (quest qa, new)',
        ]);
        assert.deepEqual(dry.notes, []);
        const plain = collect(root, false);
        assert.deepEqual(plain.changes, ['issuekit :migrate-issues will run: the old issues of issue_tracking: move into their quests']);
        const failed = collect(root, false, () => ({ ok: false, output: 'QuestIssueException: :migrate-issues reaches GitHub: it needs a GitHub token' }));
        assert.equal(failed.changes.length, 1);
        assert.match(failed.notes[0], /--dry-run did not run: .*needs a GitHub token.*github_auth/);
    });

    test('IIQM-3: apply, through the migration, with the stamp', () => {
        const { root, ai } = workspace(PENDING);
        const calls: string[][] = [];
        const result = migrateAiFormats({
            aiRoot: ai, hostSlug: 'mbp', apply: true, merge: () => undefined, formatVersion: 14, today: '2026-12-10',
            workspaceRoot: root, runIssuekit: (args) => { calls.push(args); return { ok: true, output: SUMMARY }; },
        });
        assert.deepEqual(calls, [[':migrate-issues']]);
        assert.deepEqual(result.changes.filter((c) => c.step === 'issues-into-quests').map((c) => [c.quest, c.detail]), [
            ['(workspace)', 'issuekit :migrate-issues — Issues migration: 1 migrated, 0 left, 2 test id(s) rewritten'],
            ['(workspace)', 'issuekit :migrate-issues —   #4 → QA-20261209-1 (quest qa, new)'],
            ['(workspace)', 'issuekit :migrate-issues — Report: _ai/workspaces/ws.issues_migration.20261210.md'],
        ]);
        assert.deepEqual(result.problems, []);
        assert.equal(readAiFormatStamp(ai)?.version, 14);
        assert.deepEqual(migrationSummaryLines('a\n\nb\n'), ['a', 'b'], 'no Issues migration line: the last lines');
    });

    test('IIQM-4: a missing issuekit, a missing token, a failure: notes, the stamp written', () => {
        const cases: Array<[((args: string[]) => IssuekitRunResult) | undefined, RegExp]> = [
            [() => ({ ok: false, missing: true, output: '' }), /issuekit was not found/],
            [() => ({ ok: false, output: ':migrate-issues reaches GitHub: it needs a GitHub token' }), /needs a GitHub token/],
            [() => ({ ok: false, output: 'Error: HTTP 502 from api.github.com' }), /did not run: Error: HTTP 502/],
            [undefined, /no issuekit runner/],
        ];
        for (const [runner, why] of cases) {
            const { root, ai } = workspace(PENDING);
            const result = migrateAiFormats({ aiRoot: ai, hostSlug: 'mbp', apply: true, merge: () => undefined, formatVersion: 14, today: '2026-12-10', workspaceRoot: root, ...(runner ? { runIssuekit: runner } : {}) });
            const notes = (result.notes ?? []).filter((x) => x.step === 'issues-into-quests');
            assert.equal(notes.length, 1, String(why));
            assert.match(notes[0].detail, why);
            assert.match(notes[0].detail, /runs the migration itself/);
            assert.deepEqual(result.problems, [], 'never a problem');
            assert.equal(readAiFormatStamp(ai)?.version, 14, 'the stamp is not held back');
        }
    });

    test('IIQM-5: the runner', () => {
        const { root } = workspace(PENDING);
        const seen: Array<{ file: string; args: string[]; cwd: string; token?: string }> = [];
        const env = { GITHUB_TOKEN: 't0k', PATH: '' };
        const runner = makeIssuekitRunner(root, {
            env, resolve: () => '/bin/issuekit',
            exec: (file, args, cwd, e) => { seen.push({ file, args, cwd, token: e.GITHUB_TOKEN }); return SUMMARY; },
        });
        assert.deepEqual(runner([':migrate-issues']), { ok: true, output: SUMMARY });
        assert.deepEqual(seen, [{ file: '/bin/issuekit', args: [':migrate-issues'], cwd: root, token: 't0k' }]);
        assert.deepEqual(makeIssuekitRunner(root, { env, resolve: () => undefined })([':migrate-issues']), { ok: false, missing: true, output: '' });
        const failing = makeIssuekitRunner(root, {
            env, resolve: () => '/bin/issuekit',
            exec: () => { throw Object.assign(new Error('Command failed'), { stdout: 'partial', stderr: 'needs a GitHub token' }); },
        })([':migrate-issues']);
        assert.deepEqual(failing, { ok: false, output: 'partial\nneeds a GitHub token' });
    });

    test('IIQM-6: issuekit is a build tool', () => {
        assert.ok((BUILD_TOOLS as readonly string[]).includes('issuekit'));
        const { root } = workspace(PENDING);
        const platform = 'linux-x64';
        const layer = path.join(root, 'tom_binaries', 'tom', platform, 'issuekit');
        fs.mkdirSync(path.dirname(layer), { recursive: true });
        fs.writeFileSync(layer, '');
        const r = resolveBuildTool('issuekit', root, {}, { PATH: '' }, platform);
        assert.deepEqual([r.source, r.path], ['layer', layer]);
    });
});
