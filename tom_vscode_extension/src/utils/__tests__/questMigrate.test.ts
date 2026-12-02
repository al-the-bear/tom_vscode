/**
 * Migrate folder quests into repositories (src/utils/questMigrate.ts) on a fixture `_ai` git repository with
 * history in its folder quests, local bare repositories as targets, `git@github.com:` mapped onto local bare
 * repositories and a fake `gh`.
 *
 *   MG-1 the preflight: `_ai` not a git work tree refuses every quest; without git filter-repo git's own filter-branch
 *        makes the same split (the same history in the repository) and the outcome names it with how to install git
 *        filter-repo
 *   MG-2 a single-quest repository: the history of the quest (its commits touching the folder, the folder at the
 *        top) plus the quest rules on `main`; the `_ai` commit holds only the folder leaving, quests.yaml and
 *        .gitignore, while another session's staged change stays staged and out of it; the folder is now the
 *        clone (core.hooksPath, the machine-local file moved over), ignored by `_ai`, clean and even with origin
 *   MG-3 a multi-quest repository: a new GitHub repository (gh), main with the README, quest/<id> with the
 *        history, the worktree tracking origin; a second quest into the same repository from quests.yaml
 *   MG-4 the refusals, each changing nothing: uncommitted changes and untracked files under the folder, an
 *        uncommitted quests.yaml, a quest that is no folder quest, a target branch that exists
 *   MG-5 a refused `_ai` commit (a pre-commit hook): `_ai` is as it was — HEAD, quests.yaml, .gitignore, the
 *        folder, the index — and no checkout is left; the pushed branch stays and the outcome says so
 */

/* eslint-disable @typescript-eslint/naming-convention -- environment variables and file names */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { commandRunner, type QuestRunners } from '../questCheckout.js';
import { FILTER_BRANCH_NOTE, migrateFolderQuests } from '../questMigrate.js';
import { questFolder, questRepoBareClone, questState, readIgnoreBlock, readQuestRegistry } from '../questRegistry.js';

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'quest-migrate-')));
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));
const GITHUB = path.join(SANDBOX, 'github');
const ENV: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com',
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: `url.file://${GITHUB}/.insteadOf`, GIT_CONFIG_VALUE_0: 'git@github.com:',
    GIT_CONFIG_KEY_1: 'init.defaultBranch', GIT_CONFIG_VALUE_1: 'main',
};
const git = (args: string[], cwd: string): string => execFileSync('git', args, { cwd, encoding: 'utf8', env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
const ghCalls: string[][] = [];
const runners: QuestRunners = {
    git: commandRunner('git', ENV),
    gh: async (args) => {
        ghCalls.push(args);
        if (args[0] === 'repo' && args[1] === 'create') {
            const bare = path.join(GITHUB, `${args[2]}.git`);
            fs.mkdirSync(bare, { recursive: true });
            git(['init', '-q', '--bare', '-b', 'main'], bare);
        }
        return '';
    },
};
const put = (file: string, text: string): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

let n = 0;
/** A fixture `_ai` repository: quests qa, qb, qc, other with history; quests.yaml; the quest rules; a machine-local file of qa. */
function fixtureAi(): string {
    const ai = path.join(SANDBOX, `ai${++n}`, '_ai');
    put(path.join(ai, '.gitattributes'), 'quests/*/overview.*.md merge=ai-md-sections\n');
    put(path.join(ai, '.gitignore'), 'queue/\nquests/*/quest_refresh.*.md\n');
    put(path.join(ai, 'quests.yaml'), 'quests:\n  - { id: other, type: folder }\n  - { id: qa, type: folder }\n  - { id: qb, type: folder }\n  - { id: qc, type: folder }\n');
    git(['init', '-q', '-b', 'main'], ai);
    const commit = (files: Record<string, string>, message: string): void => {
        for (const [f, t] of Object.entries(files)) { put(path.join(ai, f), t); }
        git(['add', '-A'], ai);
        git(['commit', '-q', '-m', message], ai);
    };
    commit({ 'quests/other/overview.other.md': '# other\n', 'quests/qc/overview.qc.md': '# qc\n' }, 'start');
    commit({ 'quests/qa/overview.qa.md': '# qa\n', 'quests/qb/overview.qb.md': '# qb\n' }, 'qa and qb');
    commit({ 'quests/qa/todos.qa.todo.yaml': 'quest: qa\ntodos: []\n' }, 'qa todos');
    commit({ 'quests/other/x.md': 'x\n' }, 'other only');
    commit({ 'quests/qa/notes/quest-notes.md': '# notes\n' }, 'qa notes');
    commit({ 'quests/qb/b.md': 'b\n' }, 'qb b');
    put(path.join(ai, 'quests', 'qa', 'quest_refresh.qa.md'), 'machine-local\n');
    return ai;
}
function remote(name: string): string {
    const bare = path.join(SANDBOX, 'remotes', `${name}.git`);
    fs.mkdirSync(bare, { recursive: true });
    git(['init', '-q', '--bare', '-b', 'main'], bare);
    return bare;
}
const ctx = (ai: string) => ({ workspace: 'ws', runners, scratchDir: path.join(path.dirname(ai), 'ztmp') });
const head = (ai: string): string => git(['rev-parse', 'HEAD'], ai).trim();

describe('migrate folder quests', () => {
    test('MG-1: the preflight', async () => {
        const plain = path.join(SANDBOX, 'plain', '_ai');
        put(path.join(plain, 'quests.yaml'), 'quests:\n  - { id: qa, type: folder }\n');
        const [notGit] = await migrateFolderQuests(plain, ['qa'], { kind: 'repo', quests: { qa: { url: remote('nope') } } }, ctx(plain));
        assert.match(notGit.message, /^not migrated: _ai \(.*\) is not a git work tree$/);

        // Without git filter-repo: git's own filter-branch makes the same split, and the outcome says how to install it.
        const ai = fixtureAi();
        const url = remote('quest_qa_nofr');
        const splits: string[] = [];
        const noFilterRepo: QuestRunners = {
            ...runners,
            git: (args, cwd, env) => {
                if (args[0] === 'filter-repo' || args[0] === 'filter-branch') { splits.push(args[0]); }
                return args[0] === 'filter-repo' ? Promise.reject(new Error('git: \'filter-repo\' is not a git command')) : runners.git(args, cwd, env);
            },
        };
        const [o] = await migrateFolderQuests(ai, ['qa'], { kind: 'repo', quests: { qa: { url } } }, { ...ctx(ai), runners: noFilterRepo });
        assert.equal(o.ok, true, o.message);
        assert.ok(o.message.endsWith(`; ${FILTER_BRANCH_NOTE}`), o.message);
        assert.match(FILTER_BRANCH_NOTE, /brew install git-filter-repo/);
        assert.deepEqual(splits, ['filter-repo', 'filter-branch'], 'asked for filter-repo once, split with filter-branch');
        assert.deepEqual(git(['log', '--format=%s', 'main'], url).trim().split('\n'), ['Quest qa: the quest rules (.gitattributes, .gitignore)', 'qa notes', 'qa todos', 'qa and qb'], 'the same history as with filter-repo');
        assert.deepEqual(git(['ls-tree', '-r', '--name-only', 'main'], url).trim().split('\n').sort(), ['.gitattributes', '.gitignore', 'notes/quest-notes.md', 'overview.qa.md', 'todos.qa.todo.yaml']);
    });

    test('MG-2: into a single-quest repository', async () => {
        const ai = fixtureAi();
        put(path.join(ai, 'quests', 'other', 'staged.md'), 'another session\'s work\n');
        git(['add', '--', 'quests/other/staged.md'], ai);
        const url = remote('quest_qa');
        const [o] = await migrateFolderQuests(ai, ['qa'], { kind: 'repo', quests: { qa: { url } } }, ctx(ai));
        assert.equal(o.ok, true, o.message);
        // On a host without git filter-repo the outcome names the filter-branch split (MG-1) as well.
        assert.match(o.message, /^migrated: _ai commit [0-9a-f]+; pushed 3 commits of its history to main of .*; moved 1 machine-local file into the checkout(; split with git filter-branch .*)?$/);

        // The repository: the quest's 3 commits (the folder at the top) and the rules commit.
        assert.deepEqual(git(['log', '--format=%s', 'main'], url).trim().split('\n'), ['Quest qa: the quest rules (.gitattributes, .gitignore)', 'qa notes', 'qa todos', 'qa and qb']);
        assert.deepEqual(git(['ls-tree', '-r', '--name-only', 'main'], url).trim().split('\n').sort(), ['.gitattributes', '.gitignore', 'notes/quest-notes.md', 'overview.qa.md', 'todos.qa.todo.yaml']);
        assert.equal(git(['show', 'main:.gitignore'], url).split('\n').filter((l) => l && !l.startsWith('#')).join(), 'quest_refresh.*.md');

        // The _ai commit: the folder leaves, quests.yaml and .gitignore change — nothing else.
        const changed = git(['diff-tree', '--no-commit-id', '--name-status', '-r', 'HEAD'], ai).trim().split('\n').sort();
        assert.deepEqual(changed, ['D\tquests/qa/notes/quest-notes.md', 'D\tquests/qa/overview.qa.md', 'D\tquests/qa/todos.qa.todo.yaml', 'M\t.gitignore', 'M\tquests.yaml']);
        assert.deepEqual(git(['diff', '--cached', '--name-only'], ai).trim().split('\n'), ['quests/other/staged.md'], 'the other session\'s change: still staged, not committed');
        assert.deepEqual(readQuestRegistry(ai).registry.quests.find((q) => q.id === 'qa'), { id: 'qa', type: 'repo', url, branch: 'main' });
        assert.deepEqual(readIgnoreBlock(fs.readFileSync(path.join(ai, '.gitignore'), 'utf8')), ['quests/qa/']);

        // The folder is the clone now.
        const dir = questFolder(ai, 'qa');
        assert.equal(fs.statSync(path.join(dir, '.git')).isDirectory(), true);
        assert.equal(fs.readFileSync(path.join(dir, 'quest_refresh.qa.md'), 'utf8'), 'machine-local\n', 'the machine-local file moved over');
        assert.equal(git(['config', '--get', 'core.hooksPath'], dir).trim(), path.join(ai, '.githooks'));
        assert.equal(git(['status', '--porcelain', '--', 'quests/qa'], ai).trim(), '', 'ignored by _ai');
        const state = questState(ai, { id: 'qa', type: 'repo', url, branch: 'main' }, (a, c) => git(a, c));
        assert.deepEqual([state.kind, state.upstream, state.ahead, state.behind], ['clean', 'origin/main', 0, 0]);
        assert.equal(fs.existsSync(path.join(ai, 'quests', '.qa.migrating')), false);
        assert.deepEqual(fs.readdirSync(path.join(path.dirname(ai), 'ztmp')), [], 'the scratch clone removed');
    });

    test('MG-3: into a multi-quest repository', async () => {
        const ai = fixtureAi();
        ghCalls.length = 0;
        const [o] = await migrateFolderQuests(ai, ['qb'], { kind: 'multi', repo: 'team', create: { owner: 'al-the-bear', name: 'team_quests' } }, ctx(ai));
        assert.equal(o.ok, true, o.message);
        assert.deepEqual(ghCalls.map((c) => c.slice(0, 3)), [['repo', 'create', 'al-the-bear/team_quests'], ['api', '-X', 'PUT']]);
        const url = 'git@github.com:al-the-bear/team_quests.git';
        const bareRemote = path.join(GITHUB, 'al-the-bear', 'team_quests.git');
        assert.deepEqual(git(['ls-tree', '-r', '--name-only', 'main'], bareRemote).trim().split('\n'), ['README.md']);
        assert.deepEqual(git(['log', '--format=%s', 'quest/qb'], bareRemote).trim().split('\n'), ['Quest qb: the quest rules (.gitattributes, .gitignore)', 'qb b', 'qa and qb']);
        const reg = readQuestRegistry(ai).registry;
        assert.deepEqual(reg.quests.find((q) => q.id === 'qb'), { id: 'qb', type: 'multi', repo: 'team' });
        assert.deepEqual(reg.repos, { team: { url } });
        const dir = questFolder(ai, 'qb');
        assert.equal(fs.statSync(path.join(dir, '.git')).isFile(), true, 'a worktree');
        const state = questState(ai, { id: 'qb', type: 'multi', repo: 'team' }, (a, c) => git(a, c));
        assert.deepEqual([state.kind, state.branch, state.upstream, state.ahead, state.behind], ['clean', 'quest/qb', 'origin/quest/qb', 0, 0]);
        assert.ok(git(['worktree', 'list'], questRepoBareClone(ai, 'team')).includes(dir), 'the worktree moved into place');

        // A second quest into the same repository, named from quests.yaml.
        const [o2] = await migrateFolderQuests(ai, ['qc'], { kind: 'multi', repo: 'team' }, ctx(ai));
        assert.equal(o2.ok, true, o2.message);
        assert.ok(!/README/.test(o2.message), 'main exists already');
        assert.deepEqual(git(['log', '--format=%s', 'quest/qc'], bareRemote).trim().split('\n'), ['Quest qc: the quest rules (.gitattributes, .gitignore)', 'start']);
        assert.deepEqual(readIgnoreBlock(fs.readFileSync(path.join(ai, '.gitignore'), 'utf8')), ['.quest-repos/', 'quests/qb/', 'quests/qc/']);
        assert.equal(git(['status', '--porcelain'], ai).trim(), '', '_ai clean');
    });

    test('MG-4: the refusals', async () => {
        const ai = fixtureAi();
        const before = head(ai);
        const url = remote('quest_refused');
        const target = { kind: 'repo' as const, quests: { qa: { url }, qb: { url }, other: { url } } };
        fs.appendFileSync(path.join(ai, 'quests', 'qa', 'overview.qa.md'), 'edited\n');
        put(path.join(ai, 'quests', 'qb', 'new.md'), 'untracked\n');
        let outcomes = await migrateFolderQuests(ai, ['qa', 'qb'], target, ctx(ai));
        assert.deepEqual(outcomes.map((o) => o.message), [
            'not migrated: _ai has 1 uncommitted change or untracked file under quests/qa/: commit or remove them first (only committed files reach the repository)',
            'not migrated: _ai has 1 uncommitted change or untracked file under quests/qb/: commit or remove them first (only committed files reach the repository)',
        ]);
        git(['checkout', '--', 'quests/qa/overview.qa.md'], ai);
        fs.rmSync(path.join(ai, 'quests', 'qb', 'new.md'));
        fs.appendFileSync(path.join(ai, 'quests.yaml'), '# a note\n');
        [outcomes[0]] = await migrateFolderQuests(ai, ['qa'], target, ctx(ai));
        assert.equal(outcomes[0].message, 'not migrated: _ai has uncommitted changes of quests.yaml or .gitignore: commit them first (the migration commits both)');
        git(['checkout', '--', 'quests.yaml'], ai);
        // A target whose main exists already.
        const seed = path.join(SANDBOX, `seed-taken-${n}`);
        git(['clone', '-q', url, seed], SANDBOX);
        put(path.join(seed, 'x.md'), 'x\n');
        git(['add', '-A'], seed);
        git(['commit', '-q', '-m', 'x'], seed);
        git(['push', '-q', 'origin', 'main'], seed);
        [outcomes[0]] = await migrateFolderQuests(ai, ['qa'], target, ctx(ai));
        assert.equal(outcomes[0].message, `not migrated: ${url} has a branch main already`);
        [outcomes[0]] = await migrateFolderQuests(ai, ['nosuch'], target, ctx(ai));
        assert.equal(outcomes[0].message, 'not migrated: not in quests.yaml');
        assert.equal(head(ai), before, 'nothing committed');
        assert.equal(git(['status', '--porcelain'], ai).trim(), '', '_ai unchanged');
        assert.ok(fs.existsSync(path.join(ai, 'quests', 'qa', 'overview.qa.md')));
    });

    test('MG-5: a refused _ai commit leaves _ai as it was', async () => {
        const ai = fixtureAi();
        put(path.join(ai, '..', 'hooks', 'pre-commit'), '#!/bin/sh\necho "todo-ids: this commit erases todos that HEAD carries" >&2\nexit 1\n');
        fs.chmodSync(path.join(ai, '..', 'hooks', 'pre-commit'), 0o755);
        git(['config', 'core.hooksPath', path.join(ai, '..', 'hooks')], ai);
        const before = { head: head(ai), registry: fs.readFileSync(path.join(ai, 'quests.yaml'), 'utf8'), ignore: fs.readFileSync(path.join(ai, '.gitignore'), 'utf8'), index: git(['ls-files', '-s'], ai) };
        const url = remote('quest_hooked');
        const [o] = await migrateFolderQuests(ai, ['qa'], { kind: 'repo', quests: { qa: { url } } }, ctx(ai));
        assert.equal(o.ok, false);
        assert.match(o.message, /^not migrated: the _ai commit was refused: .*todo-ids: this commit erases todos that HEAD carries.*; _ai is as it was; pushed 3 commits of its history to main of .* \(it stays there\)$/);
        assert.equal(head(ai), before.head);
        assert.equal(fs.readFileSync(path.join(ai, 'quests.yaml'), 'utf8'), before.registry);
        assert.equal(fs.readFileSync(path.join(ai, '.gitignore'), 'utf8'), before.ignore);
        assert.equal(git(['ls-files', '-s'], ai), before.index, 'the index untouched');
        assert.equal(git(['status', '--porcelain'], ai).trim(), '');
        assert.ok(fs.existsSync(path.join(ai, 'quests', 'qa', 'overview.qa.md')), 'the folder stays');
        assert.equal(fs.existsSync(path.join(ai, 'quests', '.qa.migrating')), false, 'no checkout left');
    });
});
