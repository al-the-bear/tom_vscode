/**
 * The git-side findings of QUEST MANAGEMENT's Check and fix (utils/questRegistry.ts `checkQuests`) and their
 * fixes (utils/questCheckFixes.ts `applyQuestGitFix`), on a fixture `_ai` with a single-quest repo quest and a
 * multi-quest repo quest made by New quest, and local bare repositories.
 *
 *   CF-1 an untracked clone: reported as a clone of its origin and branch; its descriptor created as a
 *        single-quest repo (descriptor, ignore block, core.hooksPath)
 *   CF-2 an untracked worktree of a bare clone in .quest-repos/: its descriptor created as a multi-quest repo
 *        (tracking origin); on another branch than quest/<id> only the delete is offered
 *   CF-3 an untracked clone with uncommitted changes, untracked files or commits on no remote is not deleted; a
 *        quest's folder never
 *   CF-4 a checkout missing here: checked out again (the step of Set up this machine)
 *   CF-5 a checkout on another branch or URL: switched back to the entry, or the entry updated; a multi-quest
 *        quest's branch is only switched, its repository's URL updated for all its quests
 *   CF-6 a quest folder not in format version 11: detected by its leftovers (config at the top, the old notes,
 *        the summary pair at the top), the migration's dry run, the migration for that quest under the machine's
 *        lock (refused while another live window holds it); afterwards no finding
 *   CF-7 the leftovers: a quest in the current layout has none; the old history files of a session storage
 *        alone are no leftover
 */

/* eslint-disable @typescript-eslint/naming-convention -- environment variables and file names */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { commandRunner, newMultiQuest, newRepoQuest, type QuestRunners } from '../questCheckout.js';
import { applyQuestGitFix, countFiles, questFormatDryRun, type QuestMigrationContext } from '../questCheckFixes.js';
import { questFormatLeftovers } from '../questFormat.js';
import {
    checkQuests, questFolder, questRepoBareClone, questState, readIgnoreBlock, readQuestRegistry,
} from '../questRegistry.js';
import type { GitRunner } from '../aiMergeDriverSetup.js';
import { acquireMigrationLock, releaseMigrationLock } from '../aiFormatMigrationRun.js';

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'quest-check-fixes-')));
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));
const ENV: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com',
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'init.defaultBranch', GIT_CONFIG_VALUE_0: 'main',
};
const git = (args: string[], cwd: string): string => execFileSync('git', args, { cwd, encoding: 'utf8', env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
const syncGit: GitRunner = (args, cwd) => git(args, cwd);
const runners: QuestRunners = { git: commandRunner('git', ENV), gh: async () => '' };
const put = (file: string, text: string): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const ctx = { workspace: 'ws', runners, git: syncGit };

const AI = path.join(SANDBOX, '_ai');
put(path.join(AI, '.gitattributes'), 'quests/*/overview.*.md merge=ai-md-sections\n');
put(path.join(AI, '.gitignore'), 'quests/*/quest_keeper.*.md\n');
put(path.join(AI, '.githooks', 'pre-commit'), '#!/bin/sh\nexit 0\n');
function remote(name: string): string {
    const bare = path.join(SANDBOX, 'remotes', `${name}.git`);
    fs.mkdirSync(bare, { recursive: true });
    git(['init', '-q', '--bare', '-b', 'main'], bare);
    return bare;
}
const RQ_URL = remote('quest_rq');
const MQ_URL = remote('team');
const OTHER_URL = remote('elsewhere');
const ready = (async () => {
    await newRepoQuest(AI, { id: 'rq', name: 'RQ', url: RQ_URL }, runners);
    await newMultiQuest(AI, { id: 'mq', name: 'MQ', repo: 'team', url: MQ_URL }, runners);
    await newMultiQuest(AI, { id: 'mq2', name: 'MQ2', repo: 'team' }, runners);
})();
const findings = (kind: string, id?: string) => checkQuests(AI, 'ws', syncGit).filter((f) => f.kind === kind && (id === undefined || f.quest === id));

describe('the git-side findings and their fixes', () => {
    test('QCF-1: a stray clone', async () => {
        await ready;
        const url = remote('quest_stray');
        const seed = path.join(SANDBOX, 'seed-stray');
        git(['clone', '-q', url, seed], SANDBOX);
        put(path.join(seed, 'overview.sc.md'), '# sc\n');
        git(['add', '-A'], seed);
        git(['commit', '-q', '-m', 'sc'], seed);
        git(['push', '-q', 'origin', 'main'], seed);
        git(['clone', '-q', url, questFolder(AI, 'sc')], SANDBOX);
        const [f] = findings('unregisteredCheckout', 'sc');
        assert.equal(f.message, `untracked repo quest: quests/sc/ is a clone of ${url}, branch main, and has no descriptor quest_repos/sc.quest.yaml`);
        assert.deepEqual(f.fixes, ['registerRepo', 'deleteFolder']);
        assert.equal(await applyQuestGitFix(AI, f, 'registerRepo', ctx), 'Wrote its descriptor _ai/quest_repos/sc.quest.yaml (repo). Rewrote the generated block of _ai/.gitignore.');
        assert.match(fs.readFileSync(path.join(AI, 'quest_repos', 'sc.quest.yaml'), 'utf8'), /\ntype: repo\nurl: .*quest_stray\.git\nbranch: main\n/);
        assert.deepEqual(readQuestRegistry(AI).registry.quests.find((q) => q.id === 'sc'), { id: 'sc', type: 'repo', url, branch: 'main' });
        assert.equal(git(['config', '--get', 'core.hooksPath'], questFolder(AI, 'sc')).trim(), path.join(AI, '.githooks'));
        assert.ok(readIgnoreBlock(fs.readFileSync(path.join(AI, '.gitignore'), 'utf8'))!.includes('quests/sc/'));
        assert.deepEqual(findings('unregisteredCheckout', 'sc'), []);
    });

    test('QCF-2: a stray worktree of a bare clone', async () => {
        await ready;
        // Another machine pushed quest/sw; this one's bare clone fetched it, then someone added the worktree by hand.
        const seed = path.join(SANDBOX, 'seed-sw');
        git(['clone', '-q', MQ_URL, seed], SANDBOX);
        git(['switch', '-q', '--orphan', 'quest/sw'], seed);
        put(path.join(seed, 'overview.sw.md'), '# sw\n');
        git(['add', '-A'], seed);
        git(['commit', '-q', '-m', 'sw'], seed);
        git(['push', '-q', 'origin', 'quest/sw'], seed);
        const bare = questRepoBareClone(AI, 'team');
        git(['fetch', '-q', 'origin'], bare);
        git(['worktree', 'add', '-q', '-b', 'quest/sw', questFolder(AI, 'sw'), 'origin/quest/sw'], bare);
        const [f] = findings('unregisteredCheckout', 'sw');
        assert.equal(f.message, 'untracked repo quest: quests/sw/ is a worktree of .quest-repos/team.git, branch quest/sw, and has no descriptor quest_repos/sw.quest.yaml');
        assert.deepEqual(f.fixes, ['registerMulti', 'deleteFolder']);
        await applyQuestGitFix(AI, f, 'registerMulti', ctx);
        assert.deepEqual(readQuestRegistry(AI).registry.quests.find((q) => q.id === 'sw'), { id: 'sw', type: 'multi', repo: 'team' });
        const state = questState(AI, { id: 'sw', type: 'multi', repo: 'team' }, syncGit);
        assert.deepEqual([state.kind, state.branch, state.upstream], ['clean', 'quest/sw', 'origin/quest/sw']);

        // A worktree on another branch than quest/<id>: only the delete.
        git(['worktree', 'add', '-q', '-b', 'scratch', questFolder(AI, 'odd'), 'origin/quest/sw'], bare);
        const [odd] = findings('unregisteredCheckout', 'odd');
        assert.match(odd.message, /branch scratch \(not quest\/odd: write its descriptor by hand\), and has no descriptor/);
        assert.deepEqual(odd.fixes, ['deleteFolder']);
        assert.equal(await applyQuestGitFix(AI, odd, 'deleteFolder', ctx), `Deleted quests/odd/ (${1} file).`);
        assert.ok(!git(['worktree', 'list'], bare).includes('/odd'), 'the worktree pruned from the bare clone');
    });

    test('QCF-3: deleting an untracked clone', async () => {
        await ready;
        put(path.join(AI, 'quests', 'junk', 'a.md'), 'a\n');
        put(path.join(AI, 'quests', 'junk', 'sub', 'b.md'), 'b\n');
        assert.equal(countFiles(questFolder(AI, 'junk')), 2);
        assert.deepEqual(findings('unregisteredCheckout', 'junk'), [], 'a plain folder is a folder quest: nothing to fix');
        fs.rmSync(questFolder(AI, 'junk'), { recursive: true, force: true });

        const url = remote('quest_busy');
        git(['clone', '-q', url, questFolder(AI, 'busy')], SANDBOX);
        put(path.join(questFolder(AI, 'busy'), 'new.md'), 'x\n');
        const finding = { kind: 'unregisteredCheckout' as const, quest: 'busy' };
        await assert.rejects(applyQuestGitFix(AI, finding, 'deleteFolder', ctx), /not deleted: it holds 1 uncommitted change or untracked file/);
        git(['add', '-A'], questFolder(AI, 'busy'));
        git(['commit', '-q', '-m', 'local'], questFolder(AI, 'busy'));
        await assert.rejects(applyQuestGitFix(AI, finding, 'deleteFolder', ctx), /not deleted: it holds 1 commit on no remote/);
        assert.ok(fs.existsSync(path.join(questFolder(AI, 'busy'), 'new.md')));
        fs.rmSync(questFolder(AI, 'busy'), { recursive: true, force: true });
        await assert.rejects(applyQuestGitFix(AI, { kind: 'unregisteredCheckout', quest: 'rq' }, 'deleteFolder', ctx), /rq is a quest: delete its descriptor or its checkout instead/);
    });

    test('QCF-4: a checkout missing here', async () => {
        await ready;
        fs.rmSync(questFolder(AI, 'rq'), { recursive: true, force: true });
        const [f] = findings('missingCheckout', 'rq');
        assert.deepEqual(f.fixes, ['setUpCheckout', 'removeEntry']);
        assert.equal(await applyQuestGitFix(AI, f, 'setUpCheckout', ctx), `Checked out rq: cloned ${RQ_URL} (branch main).`);
        assert.ok(fs.existsSync(path.join(questFolder(AI, 'rq'), 'overview.rq.md')));
        assert.deepEqual(findings('missingCheckout'), []);
    });

    test('QCF-5: a checkout on another branch or URL', async () => {
        await ready;
        const rq = questFolder(AI, 'rq');
        git(['switch', '-q', '-c', 'other'], rq);
        git(['push', '-q', '-u', 'origin', 'other'], rq);
        let [f] = findings('wrongCheckout', 'rq');
        assert.equal(f.message, 'quests/rq/ is on branch other, not main');
        assert.deepEqual(f.fixes, ['switchCheckout', 'updateEntry']);
        assert.equal(await applyQuestGitFix(AI, f, 'switchCheckout', ctx), 'rq: switched to main.');
        assert.deepEqual(findings('wrongCheckout', 'rq'), []);
        git(['switch', '-q', 'other'], rq);
        [f] = findings('wrongCheckout', 'rq');
        assert.equal(await applyQuestGitFix(AI, f, 'updateEntry', ctx), `The descriptor of rq: ${RQ_URL}, branch other.`);
        assert.deepEqual(findings('wrongCheckout', 'rq'), []);

        git(['remote', 'set-url', 'origin', OTHER_URL], rq);
        [f] = findings('wrongCheckout', 'rq');
        assert.equal(f.message, `quests/rq/ is on origin ${OTHER_URL}, not ${RQ_URL}`);
        assert.equal(await applyQuestGitFix(AI, f, 'switchCheckout', ctx), `rq: origin set to ${RQ_URL}.`);
        assert.deepEqual(findings('wrongCheckout', 'rq'), []);

        // A multi-quest quest: its branch is only switched back.
        const mq = questFolder(AI, 'mq');
        git(['switch', '-q', '-c', 'mq-scratch'], mq);
        [f] = findings('wrongCheckout', 'mq');
        assert.equal(f.message, 'quests/mq/ is on branch mq-scratch, not quest/mq');
        assert.deepEqual(f.fixes, ['switchCheckout']);
        assert.equal(await applyQuestGitFix(AI, f, 'switchCheckout', ctx), 'mq: switched to quest/mq.');
        // Its repository's URL: updated in the descriptor of every quest of the repository.
        const bare = questRepoBareClone(AI, 'team');
        git(['remote', 'set-url', 'origin', OTHER_URL], bare);
        const wrong = findings('wrongCheckout');
        assert.deepEqual(wrong.map((x) => [x.quest, x.fixes]), [['mq', ['switchCheckout', 'updateEntry']], ['mq2', ['switchCheckout', 'updateEntry']], ['sw', ['switchCheckout', 'updateEntry']]]);
        assert.equal(await applyQuestGitFix(AI, wrong[0], 'updateEntry', ctx), `The repository team in the descriptors: ${OTHER_URL} (also for mq2, sw).`);
        assert.deepEqual(findings('wrongCheckout'), []);
        assert.deepEqual(readQuestRegistry(AI).registry.repos.team, { url: OTHER_URL });
        git(['remote', 'set-url', 'origin', MQ_URL], bare);
        await applyQuestGitFix(AI, findings('wrongCheckout', 'mq')[0], 'updateEntry', ctx);
        assert.deepEqual(findings('wrongCheckout'), []);
    });

    test('QCF-6: a quest folder not in format version 11', async () => {
        await ready;
        const fq = path.join(AI, 'quests', 'old');
        put(path.join(fq, 'overview.old.md'), '# old\n');
        put(path.join(fq, 'quest-notes.old.md'), '# notes\n\nmine\n');
        put(path.join(fq, 'process-state.old.yaml'), 'process: ""\n');
        put(path.join(fq, 'old.anthropic.prompts.md'), '=== PROMPT t1 2026-08-04T00:59:04.078Z 1 ===\n\nhello\n\n');
        const [f] = findings('oldFormat', 'old');
        assert.equal(f.message, 'quests/old/ is not in format version 11: configuration at the quest\'s top (process-state.old.yaml), not in config/; quest-notes.old.md, not in notes/; a summary trail pair at the quest\'s top, not in the host trail');
        assert.deepEqual(f.fixes, ['migrateFormat']);
        const migration: QuestMigrationContext = { hostSlug: 'mbp', windowId: 'w-this', isAlive: (id) => id === 'w-this' || id === 'w-other' };
        const dry = questFormatDryRun(AI, 'old', migration);
        assert.ok(dry.changes.some((c) => c.quest === 'old' && c.step === 'notes'), 'the notes in the dry run');
        assert.ok(dry.changes.some((c) => c.quest === 'old' && c.step === 'storage'), 'the pair in the dry run');
        assert.ok(fs.existsSync(path.join(fq, 'quest-notes.old.md')), 'a dry run writes nothing');

        // Another live window holds the machine's migration lock: refused.
        assert.equal(acquireMigrationLock(AI, { windowId: 'w-other', host: 'mbp', pid: 1 }, new Date(), () => true).ok, true);
        await assert.rejects(applyQuestGitFix(AI, f, 'migrateFormat', { ...ctx, migration }), /a migration runs in window w-other/);
        releaseMigrationLock(AI, 'w-other');
        await assert.rejects(applyQuestGitFix(AI, f, 'migrateFormat', ctx), /needs this window/);

        const message = await applyQuestGitFix(AI, f, 'migrateFormat', { ...ctx, migration });
        assert.match(message, /^Migrated old to format version 11 \(\d+ changes?\)\.$/);
        assert.match(fs.readFileSync(path.join(fq, 'notes', 'quest-notes.md'), 'utf8'), /mine/);
        // Into config/, then (format version 14, no process in it) kept in config/migrated/.
        assert.ok(fs.existsSync(path.join(fq, 'config', 'migrated', 'process-state.old.yaml')));
        assert.match(fs.readFileSync(path.join(fq, 'history', 'trail.mbp.md'), 'utf8'), /hello/);
        assert.deepEqual(questFormatLeftovers(AI, 'old'), []);
        assert.deepEqual(findings('oldFormat'), []);
    });

    test('QCF-7: the leftovers', async () => {
        await ready;
        assert.deepEqual(questFormatLeftovers(AI, 'rq'), [], 'a quest made by New quest');
        put(path.join(AI, 'quests', 'rq', 'history', 'sessions', 's1', 'compacted_history.md'), 'c');
        assert.deepEqual(questFormatLeftovers(AI, 'rq'), [], 'the old session history alone stays for the first history build');
        put(path.join(AI, 'quests', 'rq', 'history', 'sessions', 's1', 'rawTurns.json'), '[]');
        put(path.join(AI, 'quests', 'rq', 'history', 'default.session.json'), '{}');
        put(path.join(AI, 'memory', 'rq', 'facts.md'), 'f');
        assert.deepEqual(questFormatLeftovers(AI, 'rq'), [
            '_ai/memory/rq/, not in the quest\'s memory/',
            'session definitions directly in history/ (default.session.json), not in history/<host>/',
            'session storage in history/sessions/ (s1), not in history/<host>/sessions/',
        ]);
        fs.rmSync(path.join(AI, 'quests', 'rq', 'history', 'sessions'), { recursive: true, force: true });
        fs.rmSync(path.join(AI, 'quests', 'rq', 'history', 'default.session.json'));
        fs.rmSync(path.join(AI, 'memory'), { recursive: true, force: true });
    });
});
