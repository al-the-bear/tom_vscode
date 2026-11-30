/**
 * Status, Pull, Push, Set up this machine and Remove from this machine (src/utils/questSync.ts), on two fixture
 * `_ai` folders standing for two machines with one `quests.yaml`: machine A makes a single-quest repo quest and
 * two multi-quest repo quests (local bare repositories), machine B is set up from the registry; then they pull
 * and push against each other.
 *
 *   QS-1 Set up this machine: the picked repo-based quests missing here (a folder quest, an unpicked quest and one
 *        here already left alone): the clone on its branch, the bare clone and the worktrees tracking origin,
 *        core.hooksPath, the ignore block; a second run has nothing to do; every quest without a pick list
 *   QS-2 Status: fetched (a multi-quest repository once for its worktrees), behind after the other machine
 *        pushed; a folder quest and a missing checkout skipped with the reason
 *   QS-3 Pull: merged, up to date afterwards; nothing to pull; a conflict reported with its files and left as
 *        git leaves it (nothing reset)
 *   QS-4 Push: pushed with the count; nothing to push; rejected when the remote moved (Pull first), never forced
 *   QS-5 Remove from this machine: refused with uncommitted changes, untracked files, commits on no remote; a
 *        clone deleted, a worktree removed with git worktree remove; the entry stays and Set up makes it again;
 *        a folder quest refused
 */

/* eslint-disable @typescript-eslint/naming-convention -- environment variables */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { commandRunner, newMultiQuest, newRepoQuest, type QuestRunners } from '../questCheckout.js';
import {
    questFolder, questRepoBareClone, readIgnoreBlock, readQuestRegistry, setQuestsPicked, writeQuestRegistry,
} from '../questRegistry.js';
import { questPull, questPush, questStatus, questsToSetUp, removeFromMachine, setUpThisMachine } from '../questSync.js';

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'quest-sync-')));
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));
const ENV: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com',
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'init.defaultBranch', GIT_CONFIG_VALUE_0: 'main',
};
const git = (args: string[], cwd: string): string => execFileSync('git', args, { cwd, encoding: 'utf8', env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
const runners: QuestRunners = { git: commandRunner('git', ENV), gh: async () => { throw new Error('no gh here'); } };
const put = (file: string, text: string): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

function machine(name: string): string {
    const ai = path.join(SANDBOX, name, '_ai');
    put(path.join(ai, '.gitattributes'), 'quests/*/overview.*.md merge=ai-md-sections\n');
    put(path.join(ai, '.gitignore'), 'queue/\nquests/*/quest_refresh.*.md\n');
    put(path.join(ai, '.githooks', 'pre-commit'), '#!/bin/sh\nexit 0\n');
    put(path.join(ai, 'quests', 'fq', 'overview.fq.md'), '# fq\n');
    writeQuestRegistry(ai, { quests: [{ id: 'fq', type: 'folder' }], repos: {} });
    return ai;
}
function remote(name: string): string {
    const bare = path.join(SANDBOX, 'remotes', `${name}.git`);
    fs.mkdirSync(bare, { recursive: true });
    git(['init', '-q', '--bare', '-b', 'main'], bare);
    return bare;
}
/** Commit a change to `file` in a quest folder. */
function change(ai: string, id: string, file: string, text: string): void {
    put(path.join(questFolder(ai, id), file), text);
    git(['add', '-A'], questFolder(ai, id));
    git(['commit', '-q', '-m', `${file}`], questFolder(ai, id));
}

// Machine A makes the quests; machine B shares quests.yaml (as _ai's git would carry it).
const A = machine('machineA');
const B = machine('machineB');
const RQ_URL = remote('quest_rq');
const MQ_URL = remote('team_quests');
const ready = (async () => {
    await newRepoQuest(A, { id: 'rq', name: 'RQ', url: RQ_URL }, runners);
    await newMultiQuest(A, { id: 'm1', name: 'M1', repo: 'team', url: MQ_URL }, runners);
    await newMultiQuest(A, { id: 'm2', name: 'M2', repo: 'team' }, runners);
    await newMultiQuest(A, { id: 'm3', name: 'M3', repo: 'team' }, runners);
    fs.copyFileSync(path.join(A, 'quests.yaml'), path.join(B, 'quests.yaml'));
})();

describe('Status, Pull, Push, Set up, Remove', () => {
    test('QS-1: Set up this machine', async () => {
        await ready;
        setQuestsPicked(B, 'ws', readQuestRegistry(B).registry.quests.map((q) => q.id), ['m3'], false);
        assert.deepEqual(questsToSetUp(B, 'ws').map((q) => q.id), ['m1', 'm2', 'rq'], 'picked, repo-based, missing (quests.yaml\'s order, by id); m3 not picked');
        const outcomes = await setUpThisMachine(B, 'ws', runners);
        assert.deepEqual(outcomes.map((o) => [o.id, o.ok, o.message]), [
            ['m1', true, 'added the worktree of quest/m1 from team'],
            ['m2', true, 'added the worktree of quest/m2 from team'],
            ['rq', true, `cloned ${RQ_URL} (branch main)`],
        ]);
        for (const [id, branch] of [['rq', 'main'], ['m1', 'quest/m1'], ['m2', 'quest/m2']]) {
            const o = outcomes.find((x) => x.id === id)!;
            assert.deepEqual([o.state?.kind, o.state?.branch, o.state?.upstream, o.state?.ahead, o.state?.behind], ['clean', branch, `origin/${branch}`, 0, 0], id);
            assert.equal(git(['config', '--get', 'core.hooksPath'], questFolder(B, id)).trim(), path.join(B, '.githooks'));
            assert.ok(fs.existsSync(path.join(questFolder(B, id), `overview.${id}.md`)));
        }
        assert.equal(git(['config', '--get', 'remote.origin.fetch'], questRepoBareClone(B, 'team')).trim(), '+refs/heads/*:refs/remotes/origin/*');
        assert.equal(fs.existsSync(questFolder(B, 'm3')), false, 'not picked: not set up');
        assert.deepEqual(readIgnoreBlock(fs.readFileSync(path.join(B, '.gitignore'), 'utf8')), ['.quest-repos/', 'quests/m1/', 'quests/m2/', 'quests/m3/', 'quests/rq/']);
        assert.deepEqual(await setUpThisMachine(B, 'ws', runners), [], 'nothing left to do');
        // Without a pick list: every quest, so m3 too.
        assert.deepEqual(questsToSetUp(B, undefined).map((q) => q.id), ['m3']);
        assert.deepEqual((await setUpThisMachine(B, undefined, runners)).map((o) => [o.id, o.ok]), [['m3', true]]);
    });

    test('QS-2: Status', async () => {
        await ready;
        change(A, 'rq', 'a.md', 'from A\n');
        git(['push', '-q'], questFolder(A, 'rq'));
        change(A, 'm1', 'a.md', 'from A\n');
        git(['push', '-q'], questFolder(A, 'm1'));
        const fetches: string[] = [];
        const counting: QuestRunners = { ...runners, git: (args, cwd) => { if (args[0] === 'fetch') { fetches.push(cwd); } return runners.git(args, cwd); } };
        const outcomes = await questStatus(B, ['rq', 'm1', 'm2', 'fq', 'nosuch'], counting);
        assert.deepEqual(outcomes.map((o) => [o.id, o.ok, o.message]), [
            ['rq', true, 'clean, ↑0 ↓1 against origin/main'],
            ['m1', true, 'clean, ↑0 ↓1 against origin/quest/m1'],
            ['m2', true, 'clean, ↑0 ↓0 against origin/quest/m2'],
            ['fq', false, 'a folder quest: it goes with _ai'],
            ['nosuch', false, 'not in quests.yaml'],
        ]);
        assert.deepEqual(fetches, [questFolder(B, 'rq'), questRepoBareClone(B, 'team')], 'the multi-quest repository fetched once for m1 and m2');
    });

    test('QS-3: Pull', async () => {
        await ready;
        const outcomes = await questPull(B, ['rq', 'm1', 'm2'], runners);
        assert.deepEqual(outcomes.map((o) => [o.id, o.ok, o.message]), [
            ['rq', true, 'merged 1 commit (clean, ↑0 ↓0 against origin/main)'],
            ['m1', true, 'merged 1 commit (clean, ↑0 ↓0 against origin/quest/m1)'],
            ['m2', true, 'up to date (clean, ↑0 ↓0 against origin/quest/m2)'],
        ]);
        assert.equal(fs.readFileSync(path.join(questFolder(B, 'rq'), 'a.md'), 'utf8'), 'from A\n');
        // A conflict: both machines change a.md of m1.
        change(A, 'm1', 'a.md', 'A again\n');
        git(['push', '-q'], questFolder(A, 'm1'));
        change(B, 'm1', 'a.md', 'B\n');
        const [conflict] = await questPull(B, ['m1'], runners);
        assert.equal(conflict.ok, false);
        assert.equal(conflict.message, 'merge conflict in a.md: resolve it in quests/m1/ and commit, or run git merge --abort there');
        assert.ok(fs.existsSync(path.join(questFolder(B, 'm1'), '.git')), 'still a worktree');
        assert.match(fs.readFileSync(path.join(questFolder(B, 'm1'), 'a.md'), 'utf8'), /^<<<<<<< /, 'left as git leaves it: nothing reset');
        git(['merge', '--abort'], questFolder(B, 'm1'));
    });

    test('QS-4: Push', async () => {
        await ready;
        change(B, 'm2', 'b.md', 'from B\n');
        change(B, 'm2', 'c.md', 'from B\n');
        const pushed = await questPush(B, ['m2', 'rq'], runners);
        assert.deepEqual(pushed.map((o) => [o.id, o.ok, o.message]), [
            ['m2', true, 'pushed quest/m2 (2 commits): clean, ↑0 ↓0 against origin/quest/m2'],
            ['rq', true, 'nothing to push (clean, ↑0 ↓0 against origin/main)'],
        ]);
        assert.equal(git(['show', 'quest/m2:b.md'], MQ_URL), 'from B\n');
        // m1 on B is ahead (its own a.md) and behind (A's): the push is rejected, never forced.
        const before = git(['rev-parse', 'quest/m1'], MQ_URL).trim();
        const [rejected] = await questPush(B, ['m1'], runners);
        assert.equal(rejected.ok, false);
        assert.match(rejected.message, /^push rejected: the remote has commits this checkout lacks - Pull first/);
        assert.equal(git(['rev-parse', 'quest/m1'], MQ_URL).trim(), before, 'the remote is untouched');
    });

    test('QS-5: Remove from this machine', async () => {
        await ready;
        // m1 on B holds a commit on no remote (QS-3/4).
        let [r] = await removeFromMachine(B, ['m1'], runners);
        assert.deepEqual([r.ok, r.message], [false, 'not removed: it holds 1 commit on no remote: push it first']);
        put(path.join(questFolder(B, 'rq'), 'scratch.md'), 'untracked\n');
        [r] = await removeFromMachine(B, ['rq'], runners);
        assert.deepEqual([r.ok, r.message], [false, 'not removed: it holds 1 uncommitted change or untracked file']);
        fs.rmSync(path.join(questFolder(B, 'rq'), 'scratch.md'));
        fs.appendFileSync(path.join(questFolder(B, 'rq'), 'a.md'), 'edited\n');
        [r] = await removeFromMachine(B, ['rq'], runners);
        assert.equal(r.message, 'not removed: it holds 1 uncommitted change or untracked file');
        git(['checkout', '--', 'a.md'], questFolder(B, 'rq'));
        // A local branch with a commit on no remote also stops a single-quest clone.
        git(['switch', '-q', '-c', 'side'], questFolder(B, 'rq'));
        change(B, 'rq', 'side.md', 'side\n');
        git(['switch', '-q', 'main'], questFolder(B, 'rq'));
        [r] = await removeFromMachine(B, ['rq'], runners);
        assert.equal(r.message, 'not removed: it holds 1 commit on no remote: push it first');
        git(['branch', '-q', '-D', 'side'], questFolder(B, 'rq'));

        // Clean: removed. The machine-local quest_refresh file goes with it.
        assert.ok(fs.existsSync(path.join(questFolder(B, 'm2'), 'overview.m2.md')));
        const outcomes = await removeFromMachine(B, ['rq', 'm2', 'fq'], runners);
        assert.deepEqual(outcomes.map((o) => [o.id, o.ok, o.message]), [
            ['rq', true, 'removed quests/rq/ from this machine (its entry stays; Set up this machine makes it again)'],
            ['m2', true, 'removed quests/m2/ from this machine (its entry stays; Set up this machine makes it again)'],
            ['fq', false, 'not removed: a folder quest goes with _ai: remove it from the workspace instead'],
        ]);
        assert.equal(fs.existsSync(questFolder(B, 'rq')), false);
        assert.equal(fs.existsSync(questFolder(B, 'm2')), false);
        assert.ok(!git(['worktree', 'list'], questRepoBareClone(B, 'team')).includes(questFolder(B, 'm2')), 'the worktree is gone from the bare clone');
        assert.deepEqual(readQuestRegistry(B).registry.quests.map((q) => q.id).sort(), ['fq', 'm1', 'm2', 'm3', 'rq'], 'the entries stay');
        assert.equal(git(['rev-parse', '--verify', '-q', 'quest/m2'], MQ_URL).trim().length, 40, 'nothing deleted in git');

        // Set up this machine makes them again.
        assert.deepEqual((await setUpThisMachine(B, undefined, runners)).map((o) => [o.id, o.ok]), [['m2', true], ['rq', true]]);
        assert.equal(fs.readFileSync(path.join(questFolder(B, 'm2'), 'b.md'), 'utf8'), 'from B\n');
    });
});
