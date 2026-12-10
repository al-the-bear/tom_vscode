/**
 * New quest and Add an existing quest (src/utils/questCheckout.ts) on fixture `_ai` folders, with local bare
 * repositories for the remotes. `git@github.com:<owner>/<name>.git` is mapped onto `<sandbox>/github/<owner>/<name>.git`
 * through `url.<base>.insteadOf` in the git runner's environment; the fake `gh` creates such a repository on
 * `repo create` and records its calls.
 *
 *   QC-1 the quest rules: the `quests/*\/` lines of `_ai`'s .gitattributes and .gitignore, relative to the quest
 *   QC-2 new folder quest: the scaffold, the entry, the pick (a workspace with a list); refused: an existing folder,
 *        a registered id, a registry with problems — nothing written
 *   QC-3 new single-quest repo on an existing (empty) repository: the clone on its orphan branch with the scaffold
 *        and the rules, committed and pushed with its upstream, core.hooksPath, the entry with url and branch, the
 *        ignore block, the pick; its state clean and even with origin
 *   QC-4 the same on a new GitHub repository: `gh repo create <owner>/<name> --private`, Actions off; the owner of
 *        `_ai`'s remote
 *   QC-5 refusals and failures leave nothing: a branch that exists, a repository that cannot be cloned
 *   QC-6 new multi-quest repo quests: the bare clone with its fetch refspec, main with the README (once), the
 *        orphan branch quest/<id> pushed, the worktree tracking origin/quest/<id>, the descriptor naming the repository,
 *        .quest-repos/ and the folders in the ignore block; a second quest in the same repository; a
 *        new GitHub repository; a branch that exists refused with nothing left
 *   QC-7 add an existing single-quest repo: cloned on its branch, the missing rules committed locally (ahead 1),
 *        registered; a branch that does not exist refused
 *   QC-8 add from a multi-quest repository: its quest/* branches listed; two added as worktrees (one branch new
 *        since the bare clone was made), tracking origin; an id already here refused for itself only
 */

/* eslint-disable @typescript-eslint/naming-convention -- environment variables and file names */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
    BARE_CLONE_FETCH_REFSPEC, addMultiQuests, addRepoQuest, aiRemoteOwner, commandRunner, githubOwnerOfUrl, listMultiRepoQuests,
    newFolderQuest, newMultiQuest, newRepoQuest, questRuleLines, questRulesFiles, type QuestRunners,
} from '../questCheckout.js';
import {
    IGNORE_BLOCK_BEGIN, questFolder, questRepoBareClone, questState, readIgnoreBlock, readQuestPicks, readQuestRegistry,
    setQuestsPicked,
} from '../questRegistry.js';

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'quest-checkout-')));
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));
const GITHUB = path.join(SANDBOX, 'github');

const ENV: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com',
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: `url.file://${GITHUB}/.insteadOf`, GIT_CONFIG_VALUE_0: 'git@github.com:',
    GIT_CONFIG_KEY_1: 'init.defaultBranch', GIT_CONFIG_VALUE_1: 'main',
};
const gitSync = (args: string[], cwd: string): string => execFileSync('git', args, { cwd, encoding: 'utf8', env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
const syncRunner = (args: string[], cwd: string): string => gitSync(args, cwd);

const ghCalls: string[][] = [];
const runners: QuestRunners = {
    git: commandRunner('git', ENV),
    gh: async (args) => {
        ghCalls.push(args);
        if (args[0] === 'repo' && args[1] === 'create') {
            const bare = path.join(GITHUB, `${args[2]}.git`);
            fs.mkdirSync(bare, { recursive: true });
            gitSync(['init', '-q', '--bare', '-b', 'main'], bare);
        }
        return '';
    },
};

const put = (file: string, text: string): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

/** A fixture `_ai` with the quest rules, a registry, a pick list, `.githooks/`, and `origin` on GitHub owner `al-the-bear`. */
function fixtureAi(name: string): string {
    const ai = path.join(SANDBOX, name, '_ai');
    put(path.join(ai, '.gitattributes'), '# merge rules\nquests/*/overview.*.md   merge=ai-md-sections\nquests/*/todos*.todo.yaml merge=ai-yaml-smart\nother/* binary\n');
    put(path.join(ai, '.gitignore'), 'queue/\nquests/*/quest_keeper.*.md\nquests/*/history/*/sessions/\n');
    put(path.join(ai, '.githooks', 'pre-commit'), '#!/bin/sh\nexit 0\n');
    put(path.join(ai, 'quests', 'existing', 'overview.existing.md'), '# existing\n');
    gitSync(['init', '-q'], ai);
    gitSync(['remote', 'add', 'origin', 'git@github.com:al-the-bear/tom_agent_state.git'], ai);
    setQuestsPicked(ai, 'ws', ['existing'], ['existing'], true);
    return ai;
}

/** An empty bare repository standing for a remote. */
function remote(name: string): string {
    const bare = path.join(SANDBOX, 'remotes', `${name}.git`);
    fs.mkdirSync(bare, { recursive: true });
    gitSync(['init', '-q', '--bare', '-b', 'main'], bare);
    return bare;
}

/** The files of `branch` in a bare repository. */
const filesOn = (bare: string, branch: string): string[] => gitSync(['ls-tree', '-r', '--name-only', branch], bare).split('\n').filter(Boolean).sort();
const config = (dir: string, key: string): string => gitSync(['config', '--get', key], dir).trim();

describe('New quest and Add an existing quest', () => {
    test('QUCH-1: the quest rules', () => {
        assert.deepEqual(questRuleLines('# c\nquests/*/a.md merge=x\n  quests/*/history/**/live-trail.md\nqueue/\n'), ['a.md merge=x', 'history/**/live-trail.md']);
        const ai = fixtureAi('rules');
        const [attrs, ignore] = questRulesFiles(ai);
        assert.equal(attrs.name, '.gitattributes');
        assert.match(attrs.content, /^# The quest rules: the quests\/\*\/ merge rules of _ai\/\.gitattributes/);
        assert.match(attrs.content, /\noverview\.\*\.md {3}merge=ai-md-sections\ntodos\*\.todo\.yaml merge=ai-yaml-smart\n$/);
        assert.equal(ignore.name, '.gitignore');
        assert.match(ignore.content, /\nquest_keeper\.\*\.md\nhistory\/\*\/sessions\/\n$/);
    });

    test('QUCH-2: new folder quest', async () => {
        const ai = fixtureAi('folder');
        const r = await newFolderQuest(ai, { id: 'fresh', name: 'Fresh', workspace: 'ws', date: new Date(2026, 10, 30) });
        assert.ok(fs.existsSync(path.join(ai, 'quests', 'fresh', 'overview.fresh.md')));
        assert.equal(r.workspaceFile, path.join(ai, 'quests', 'fresh', 'fresh.code-workspace'));
        assert.deepEqual(readQuestRegistry(ai).registry.quests.map((q) => [q.id, q.type]), [['existing', 'folder'], ['fresh', 'folder']]);
        assert.deepEqual(readQuestPicks(ai, 'ws', []).picked, ['existing', 'fresh']);
        assert.ok(r.messages.includes('Picked it for ws.'));
        assert.equal(fs.existsSync(path.join(ai, 'quests', 'fresh', '.gitattributes')), false, 'a folder quest takes _ai\'s rules');
        await assert.rejects(newFolderQuest(ai, { id: 'existing', name: 'X' }), /exists already/);
        assert.match(fs.readFileSync(path.join(ai, 'quests', 'fresh', 'quest.yaml'), 'utf8'), /\ntype: folder\nkey: FR\nrepositories: \[\]\n$/, 'its own record, with its key');
        assert.equal(fs.existsSync(path.join(ai, 'quest_repos')), false, 'a folder quest has no descriptor');
        // A repo-based quest not here (only its descriptor): its id is taken.
        put(path.join(ai, 'quest_repos', 'ghost.quest.yaml'), 'type: repo\nurl: git@github.com:x/ghost.git\n');
        await assert.rejects(newFolderQuest(ai, { id: 'ghost', name: 'X' }), /ghost is a quest already/);
        assert.equal(fs.existsSync(path.join(ai, 'quests', 'ghost')), false);
        put(path.join(ai, 'quest_repos', 'bad.quest.yaml'), 'type: thing\n');
        await assert.rejects(newFolderQuest(ai, { id: 'other', name: 'X' }), /a quest descriptor has problems/);
        assert.equal(fs.existsSync(path.join(ai, 'quests', 'other')), false);
        fs.rmSync(path.join(ai, 'quest_repos', 'bad.quest.yaml'));
    });

    test('QUCH-3: new single-quest repo on an existing repository', async () => {
        const ai = fixtureAi('repo');
        const url = remote('quest_alpha');
        const r = await newRepoQuest(ai, { id: 'alpha', name: 'Alpha', url, workspace: 'ws', date: new Date(2026, 10, 30) }, runners);
        const dir = questFolder(ai, 'alpha');
        assert.equal(r.folder, dir);
        assert.equal(r.workspaceFile, path.join(dir, 'alpha.code-workspace'));
        const files = filesOn(url, 'main');
        for (const f of ['.gitattributes', '.gitignore', 'alpha.code-workspace', 'overview.alpha.md', 'todos.alpha.todo.yaml', 'notes/quest-notes.md']) { assert.ok(files.includes(f), `${f} pushed`); }
        assert.ok(!files.includes('quest_keeper.alpha.md'), 'machine-local: kept out by the quest\'s .gitignore');
        assert.ok(fs.existsSync(path.join(dir, 'quest_keeper.alpha.md')), '…but there locally');
        assert.equal(config(dir, 'core.hooksPath'), path.join(ai, '.githooks'));
        assert.deepEqual(readQuestRegistry(ai).registry.quests.find((q) => q.id === 'alpha'), { id: 'alpha', type: 'repo', url, branch: 'main' });
        assert.deepEqual(readIgnoreBlock(fs.readFileSync(path.join(ai, '.gitignore'), 'utf8')), ['quests/alpha/']);
        assert.deepEqual(readQuestPicks(ai, 'ws', []).picked, ['existing', 'alpha']);
        const state = questState(ai, { id: 'alpha', type: 'repo', url, branch: 'main' }, syncRunner);
        assert.deepEqual([state.kind, state.branch, state.upstream, state.ahead, state.behind, state.url], ['clean', 'main', 'origin/main', 0, 0, url]);

        // Another branch of the same repository, on one that has commits: the orphan branch starts empty.
        const r2 = await newRepoQuest(ai, { id: 'beta', name: 'Beta', url, branch: 'beta' }, runners);
        assert.ok(r2.messages[0].includes('branch beta'));
        assert.ok(!filesOn(url, 'beta').some((f) => f.includes('alpha')), 'nothing of main on the new branch');
    });

    test('QUCH-4: new single-quest repo on a new GitHub repository', async () => {
        const ai = fixtureAi('github');
        assert.equal(githubOwnerOfUrl('https://github.com/someone/x.git'), 'someone');
        assert.equal(await aiRemoteOwner(ai, runners), 'al-the-bear');
        ghCalls.length = 0;
        const r = await newRepoQuest(ai, { id: 'gamma', name: 'Gamma', create: { owner: 'al-the-bear', name: 'quest_gamma' } }, runners);
        assert.deepEqual(ghCalls, [
            ['repo', 'create', 'al-the-bear/quest_gamma', '--private'],
            ['api', '-X', 'PUT', 'repos/al-the-bear/quest_gamma/actions/permissions', '-F', 'enabled=false'],
        ]);
        assert.equal(r.messages[0], 'Created the private GitHub repository al-the-bear/quest_gamma (Actions off).');
        assert.deepEqual(readQuestRegistry(ai).registry.quests.find((q) => q.id === 'gamma'), { id: 'gamma', type: 'repo', url: 'git@github.com:al-the-bear/quest_gamma.git', branch: 'main' });
        assert.ok(filesOn(path.join(GITHUB, 'al-the-bear', 'quest_gamma.git'), 'main').includes('overview.gamma.md'));
        await assert.rejects(newRepoQuest(ai, { id: 'x', name: 'X', create: { owner: 'bad owner', name: 'y' } }, runners), /Not a GitHub repository name/);
    });

    test('QUCH-5: refusals and failures leave nothing', async () => {
        const ai = fixtureAi('fail');
        const url = remote('quest_taken');
        await newRepoQuest(ai, { id: 'first', name: 'First', url }, runners);
        const descriptors = (): string[] => fs.readdirSync(path.join(ai, 'quest_repos')).sort();
        const before = descriptors();
        const ignoreBefore = fs.readFileSync(path.join(ai, '.gitignore'), 'utf8');
        await assert.rejects(newRepoQuest(ai, { id: 'second', name: 'Second', url }, runners), /has a branch main already: Add an existing quest takes it/);
        await assert.rejects(newRepoQuest(ai, { id: 'third', name: 'Third', url: path.join(SANDBOX, 'nowhere.git') }, runners), /git ls-remote/);
        ghCalls.length = 0;
        await assert.rejects(newRepoQuest(ai, { id: 'fourth', name: 'Fourth', create: { owner: 'al-the-bear', name: 'quest_taken_gh' }, branch: 'main' }, {
            ...runners, git: async (args, cwd) => { if (args[0] === 'push') { throw new Error('git push: rejected'); } return runners.git(args, cwd); },
        }), /git push: rejected \(the GitHub repository al-the-bear\/quest_taken_gh was created and stays\)/);
        for (const id of ['second', 'third', 'fourth']) { assert.equal(fs.existsSync(questFolder(ai, id)), false, `no folder ${id}`); }
        assert.deepEqual(descriptors(), before, 'no descriptor written');
        assert.equal(fs.readFileSync(path.join(ai, '.gitignore'), 'utf8'), ignoreBefore, 'the ignore block untouched');
    });

    test('QUCH-6: new multi-quest repo quests', async () => {
        const ai = fixtureAi('multi');
        const url = remote('tom_quests');
        const r = await newMultiQuest(ai, { id: 'm1', name: 'M1', repo: 'quests', url, workspace: 'ws' }, runners);
        const bare = questRepoBareClone(ai, 'quests');
        assert.equal(config(bare, 'remote.origin.fetch'), BARE_CLONE_FETCH_REFSPEC);
        assert.deepEqual(filesOn(url, 'main'), ['README.md']);
        assert.match(gitSync(['show', 'main:README.md'], url), /orphan branch `quest\/<id>` that is never merged/);
        assert.ok(filesOn(url, 'quest/m1').includes('overview.m1.md'));
        assert.ok(!filesOn(url, 'quest/m1').includes('README.md'), 'an orphan branch: nothing of main');
        const dir = questFolder(ai, 'm1');
        assert.equal(fs.statSync(path.join(dir, '.git')).isFile(), true, 'a worktree');
        assert.equal(config(dir, 'core.hooksPath'), path.join(ai, '.githooks'));
        const state = questState(ai, { id: 'm1', type: 'multi', repo: 'quests' }, syncRunner);
        assert.deepEqual([state.kind, state.branch, state.upstream, state.ahead, state.behind], ['clean', 'quest/m1', 'origin/quest/m1', 0, 0]);
        const reg = readQuestRegistry(ai).registry;
        assert.deepEqual(reg.quests.find((q) => q.id === 'm1'), { id: 'm1', type: 'multi', repo: 'quests' });
        assert.deepEqual(reg.repos, { quests: { url } });
        assert.deepEqual(readIgnoreBlock(fs.readFileSync(path.join(ai, '.gitignore'), 'utf8')), ['.quest-repos/', 'quests/m1/']);
        assert.ok(r.messages.includes('Gave quests its main with the README.'));
        assert.deepEqual(readQuestPicks(ai, 'ws', []).picked, ['existing', 'm1']);

        const r2 = await newMultiQuest(ai, { id: 'm2', name: 'M2', repo: 'quests' }, runners);
        assert.ok(!r2.messages.some((m) => m.includes('README')), 'main is made once');
        assert.ok(filesOn(url, 'quest/m2').includes('overview.m2.md'));
        await assert.rejects(newMultiQuest(ai, { id: 'm3', name: 'M3', repo: 'quests', url: '/elsewhere.git' }, runners), /is .*, not \/elsewhere\.git/);
        await assert.rejects(newMultiQuest(ai, { id: 'm4', name: 'M4', repo: 'unknown' }, runners), /No descriptor names the repository unknown: give its URL/);

        // A branch quest/<id> that exists already: refused, nothing left.
        gitSync(['push', '-q', url, 'quest/m1:quest/m5'], dir);
        await assert.rejects(newMultiQuest(ai, { id: 'm5', name: 'M5', repo: 'quests' }, runners), /has a branch quest\/m5 already/);
        assert.equal(fs.existsSync(questFolder(ai, 'm5')), false);
        assert.equal(fs.existsSync(path.join(ai, 'quest_repos', 'm5.quest.yaml')), false);

        // A new GitHub repository.
        ghCalls.length = 0;
        await newMultiQuest(ai, { id: 'g1', name: 'G1', repo: 'ghq', create: { owner: 'al-the-bear', name: 'tom_quests_gh' } }, runners);
        assert.deepEqual(ghCalls.map((c) => c.slice(0, 3)), [['repo', 'create', 'al-the-bear/tom_quests_gh'], ['api', '-X', 'PUT']]);
        assert.deepEqual(readQuestRegistry(ai).registry.repos.ghq, { url: 'git@github.com:al-the-bear/tom_quests_gh.git' });
        assert.deepEqual(filesOn(path.join(GITHUB, 'al-the-bear', 'tom_quests_gh.git'), 'main'), ['README.md']);
    });

    test('QUCH-7: add an existing single-quest repo', async () => {
        // The repository: a quest made elsewhere, without the rules files.
        const url = remote('quest_delta');
        const seed = path.join(SANDBOX, 'seed-delta');
        gitSync(['clone', '-q', url, seed], SANDBOX);
        put(path.join(seed, 'overview.delta.md'), '# delta\n');
        put(path.join(seed, 'delta.code-workspace'), '{}\n');
        gitSync(['add', '-A'], seed);
        gitSync(['commit', '-q', '-m', 'delta'], seed);
        gitSync(['push', '-q', 'origin', 'main'], seed);

        const ai = fixtureAi('addrepo');
        await assert.rejects(addRepoQuest(ai, { id: 'delta', url, branch: 'nope' }, runners), /has no branch nope/);
        assert.equal(fs.existsSync(questFolder(ai, 'delta')), false);
        const r = await addRepoQuest(ai, { id: 'delta', url, workspace: 'ws' }, runners);
        const dir = questFolder(ai, 'delta');
        assert.ok(fs.existsSync(path.join(dir, 'overview.delta.md')));
        assert.equal(r.workspaceFile, path.join(dir, 'delta.code-workspace'));
        assert.ok(r.messages.includes('Committed .gitattributes and .gitignore with the quest rules (not pushed yet).'));
        assert.equal(config(dir, 'core.hooksPath'), path.join(ai, '.githooks'));
        const state = questState(ai, { id: 'delta', type: 'repo', url }, syncRunner);
        assert.deepEqual([state.kind, state.ahead, state.behind], ['clean', 1, 0], 'the rules commit is ahead, to push');
        assert.deepEqual(readQuestRegistry(ai).registry.quests.find((q) => q.id === 'delta'), { id: 'delta', type: 'repo', url, branch: 'main' });
        assert.deepEqual(readQuestPicks(ai, 'ws', []).picked, ['existing', 'delta']);
        assert.ok(fs.readFileSync(path.join(ai, '.gitignore'), 'utf8').includes(`${IGNORE_BLOCK_BEGIN}\nquests/delta/\n`));
    });

    test('QUCH-8: add from a multi-quest repository', async () => {
        // A multi-quest repository made by another _ai.
        const other = fixtureAi('multi-origin');
        const url = remote('shared_quests');
        await newMultiQuest(other, { id: 'q1', name: 'Q1', repo: 'shared', url }, runners);
        await newMultiQuest(other, { id: 'q2', name: 'Q2', repo: 'shared' }, runners);
        assert.deepEqual(await listMultiRepoQuests(url, runners, SANDBOX), ['q1', 'q2']);

        const ai = fixtureAi('addmulti');
        // The bare clone exists before q3 is pushed: q3 has no local branch there, only origin/quest/q3 after the fetch.
        const first = await addMultiQuests(ai, { repo: 'shared', url, ids: ['q1'], workspace: 'ws' }, runners);
        assert.deepEqual(first.map((o) => [o.id, o.ok]), [['q1', true]]);
        await newMultiQuest(other, { id: 'q3', name: 'Q3', repo: 'shared' }, runners);
        put(path.join(ai, 'quests', 'q2', 'x.md'), 'in the way\n');
        const outcomes = await addMultiQuests(ai, { repo: 'shared', ids: ['q2', 'q3'], workspace: 'ws' }, runners);
        assert.deepEqual(outcomes.map((o) => [o.id, o.ok]), [['q2', false], ['q3', true]]);
        assert.match((outcomes[0] as { error: string }).error, /exists already/);
        assert.ok(fs.existsSync(path.join(ai, 'quests', 'q2', 'x.md')), 'the folder in the way is untouched');
        for (const id of ['q1', 'q3']) {
            const state = questState(ai, { id, type: 'multi', repo: 'shared' }, syncRunner);
            assert.deepEqual([state.kind, state.branch, state.upstream, state.ahead, state.behind], ['clean', `quest/${id}`, `origin/quest/${id}`, 0, 0], id);
            assert.equal(config(questFolder(ai, id), 'core.hooksPath'), path.join(ai, '.githooks'));
        }
        const reg = readQuestRegistry(ai).registry;
        assert.deepEqual(reg.repos, { shared: { url } });
        assert.deepEqual(reg.quests.map((q) => [q.id, q.type]), [['existing', 'folder'], ['q1', 'multi'], ['q2', 'folder'], ['q3', 'multi']], 'the plain folder in the way is a folder quest');
        assert.deepEqual(readQuestPicks(ai, 'ws', []).picked, ['existing', 'q1', 'q3']);
        assert.deepEqual(readIgnoreBlock(fs.readFileSync(path.join(ai, '.gitignore'), 'utf8')), ['.quest-repos/', 'quests/q1/', 'quests/q3/']);
    });
});
