/**
 * The quests of an `_ai` (src/utils/questRegistry.ts): the folder quests are the folders under `_ai/quests/`,
 * the repo-based quests have a descriptor `_ai/quest_repos/<id>.quest.yaml`; on a fixture `_ai` with a folder
 * quest, a single-quest repo (a clone of a local bare repository) and a multi-quest repo (a worktree of the bare
 * clone `_ai/.quest-repos/<repo>.git`, branch `quest/<id>`).
 *
 *   QR-1 read: a folder is a folder quest; a descriptor is a repo or multi quest (here or not); a checkout without
 *        a descriptor is neither (an untracked repo quest); `repos` from the multi descriptors, the default
 *        branch; each wrong descriptor is a problem and left out (bad id, a folder type, repo without url, multi
 *        without its repo, two URLs for one repository, does not parse); nothing at all
 *   QR-2 write: one descriptor per repo-based quest (schema line, type, url / branch or repo: {name, url}, its
 *        repositories kept), none for a folder quest; a dropped quest's descriptor deleted; read back the same; a
 *        URL with `@` and `:` survives
 *   QR-3 the generated ignore block: the repo-based quests' folders; written into, replaced in, removed from a
 *        `.gitignore` without touching its other lines
 *   QR-4 picks: no list = every quest; pick / unpick create the list from every quest, keep its order
 *   QR-5 the state here: a folder quest here / missing; a clone clean, uncommitted, ahead with its branch and
 *        URL; a worktree on quest/<id>; a repo-based folder that is no checkout; the top-level entries
 *   QR-6 check and fix: an untracked repo quest (a checkout without a descriptor: reported with its descriptor
 *        to create, no git-free fix), a plain folder (a quest, no finding), a missing checkout (delete the
 *        descriptor), an unknown pick (drop it), the ignore block (rewrite); after the fixes the check is clean;
 *        a descriptor with problems is reported and nothing is written
 *   QR-7 a quest made by @T: Create New Quest: picked when the workspace keeps a list; nothing written else
 */

/* eslint-disable @typescript-eslint/naming-convention -- file names as keys */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
    DEFAULT_QUEST_BRANCH, IGNORE_BLOCK_BEGIN, IGNORE_BLOCK_END, QUEST_DESCRIPTOR_SCHEMA_LINE,
    applyQuestFix, checkQuests, ignoreBlockLines, pickAllQuests, questBranch, questDescriptorFile, questFolder, questRepoBareClone,
    questRepoUrl, questState, questTopLevelEntries, readIgnoreBlock, readQuestPicks, readQuestRegistry, registerNewFolderQuest, registerQuest,
    setQuestsPicked, syncIgnoreBlock, untrackedRepoQuestIds, withIgnoreBlock, writeQuestRegistry, type QuestRegistry,
} from '../questRegistry.js';

const SANDBOX = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'quest-registry-')));
after(() => fs.rmSync(SANDBOX, { recursive: true, force: true }));

const git = (args: string[], cwd: string): string =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'init.defaultBranch=main', '-c', 'protocol.file.allow=always', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const put = (file: string, text: string): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

/** A bare repository with one commit on `branch` holding `files`. */
function bareRepo(name: string, branch: string, files: Record<string, string>): string {
    const bare = path.join(SANDBOX, 'remotes', `${name}.git`);
    fs.mkdirSync(bare, { recursive: true });
    git(['init', '--bare', '-q'], bare);
    const work = path.join(SANDBOX, 'seed', `${name}-${branch.replace(/\//g, '_')}`);
    fs.mkdirSync(work, { recursive: true });
    git(['init', '-q'], work);
    git(['checkout', '-q', '-b', branch], work);
    for (const [f, t] of Object.entries(files)) { put(path.join(work, f), t); }
    git(['add', '-A'], work);
    git(['commit', '-q', '-m', 'seed'], work);
    git(['push', '-q', bare, `${branch}:${branch}`], work);
    return bare;
}

/** A fixture `_ai`: folder quest `fq`, single-quest repo `rq` (cloned), multi-quest repo `mq` (worktree). */
function fixture(name: string): { ai: string; rqUrl: string; mqUrl: string } {
    const ai = path.join(SANDBOX, name, '_ai');
    put(path.join(ai, 'quests', 'fq', 'overview.fq.md'), '# fq\n');
    put(path.join(ai, '.gitignore'), 'queue/\nlocal/\n');
    const rqUrl = bareRepo(`${name}-rq`, 'main', { 'overview.rq.md': '# rq\n' });
    git(['clone', '-q', rqUrl, questFolder(ai, 'rq')], SANDBOX);
    const mqUrl = bareRepo(`${name}-quests`, 'quest/mq', { 'overview.mq.md': '# mq\n' });
    const bareClone = questRepoBareClone(ai, 'quests');
    fs.mkdirSync(path.dirname(bareClone), { recursive: true });
    git(['clone', '-q', '--bare', mqUrl, bareClone], SANDBOX);
    git(['config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*'], bareClone);
    git(['fetch', '-q', 'origin'], bareClone);
    git(['worktree', 'add', '-q', questFolder(ai, 'mq'), 'quest/mq'], bareClone);
    git(['branch', '-q', '--set-upstream-to=origin/quest/mq', 'quest/mq'], questFolder(ai, 'mq'));
    return { ai, rqUrl, mqUrl };
}

function registry(rqUrl: string, mqUrl: string): QuestRegistry {
    return {
        quests: [{ id: 'rq', type: 'repo', url: rqUrl, branch: 'main' }, { id: 'fq', type: 'folder' }, { id: 'mq', type: 'multi', repo: 'quests' }],
        repos: { quests: { url: mqUrl } },
    };
}

describe('the quest registry', () => {
    test('QURE-1: read', () => {
        const ai = path.join(SANDBOX, 'read', '_ai');
        assert.deepEqual(readQuestRegistry(ai), { folder: path.join(ai, 'quest_repos'), registry: { quests: [], repos: {} }, problems: [] }, 'nothing at all');
        put(path.join(ai, 'quests', 'a', 'overview.a.md'), '# a\n');
        put(path.join(ai, 'quests', '.hidden', 'x.md'), 'x\n');
        put(path.join(ai, 'quests', 'clone', '.git', 'HEAD'), 'ref: refs/heads/main\n');
        const d = (id: string, text: string): void => put(questDescriptorFile(ai, id), text);
        d('b', 'type: repo\nurl: "git@github.com:x/b.git"\n');
        d('c', 'type: multi\nrepo: {name: quests, url: "git@github.com:x/quests.git"}\n');
        d('c2', 'type: multi\nrepo: {name: quests, url: "git@github.com:x/other.git"}\n');
        d('bad-id', 'type: repo\nurl: u\n');
        d('d', 'type: folder\n');
        d('e', 'type: repo\n');
        d('f', 'type: multi\n');
        d('g', 'type: [repo\n');
        put(path.join(ai, 'quest_repos', 'notes.md'), 'not a descriptor\n');
        const r = readQuestRegistry(ai);
        assert.deepEqual(r.registry.quests, [{ id: 'a', type: 'folder' }, { id: 'b', type: 'repo', url: 'git@github.com:x/b.git' }, { id: 'c', type: 'multi', repo: 'quests' }],
            'the folder, the two good descriptors; the hidden folder and the checkout without a descriptor are no entry');
        assert.deepEqual(r.registry.repos, { quests: { url: 'git@github.com:x/quests.git' } });
        assert.deepEqual(r.problems.map((p) => p.replace(/ does not parse: [\s\S]*/, ' does not parse')), [
            'quest_repos/bad-id.quest.yaml: the quest id may hold only letters, digits and _',
            'quest_repos/c2.quest.yaml: the repository quests is git@github.com:x/other.git here, git@github.com:x/quests.git in another descriptor',
            'quest_repos/d.quest.yaml: a descriptor is for a repo-based quest (type repo or multi), not `folder`',
            'quest_repos/e.quest.yaml: a repo quest needs its url',
            'quest_repos/f.quest.yaml: a multi quest needs its repo (name and url)',
            'quest_repos/g.quest.yaml does not parse',
        ]);
        assert.deepEqual(untrackedRepoQuestIds(ai), ['clone']);
        assert.equal(questBranch(r.registry.quests[1]), DEFAULT_QUEST_BRANCH, 'the default branch');
        assert.equal(questBranch(r.registry.quests[2]), 'quest/c');
        assert.equal(questBranch(r.registry.quests[0]), undefined);
        assert.equal(questRepoUrl(r.registry.quests[2], r.registry), 'git@github.com:x/quests.git');
    });

    test('QURE-2: write and read back', () => {
        const ai = path.join(SANDBOX, 'write', '_ai');
        put(path.join(ai, 'quests', 'fq', 'overview.fq.md'), '# fq\n');
        const reg = registry('git@github.com:al-the-bear/quest_rq.git', 'git@github.com:al-the-bear/tom_quests.git');
        // The checkout's own quest.yaml names its repositories: the descriptor takes them on.
        put(path.join(ai, 'quests', 'rq', 'quest.yaml'), 'type: repo\nrepositories:\n  - tom_ai/vscode\n');
        assert.deepEqual(writeQuestRegistry(ai, reg), ['quest_repos/rq.quest.yaml', 'quest_repos/mq.quest.yaml']);
        const rqText = fs.readFileSync(questDescriptorFile(ai, 'rq'), 'utf8');
        assert.equal(rqText.split('\n')[0], QUEST_DESCRIPTOR_SCHEMA_LINE);
        assert.match(rqText, /\ntype: repo\nurl: git@github\.com:al-the-bear\/quest_rq\.git\nbranch: main\nrepositories:\n {2}- tom_ai\/vscode\n$/);
        assert.match(fs.readFileSync(questDescriptorFile(ai, 'mq'), 'utf8'), /\ntype: multi\nrepo: \{ name: quests, url: git@github\.com:al-the-bear\/tom_quests\.git \}\nrepositories: \[\]\n$/);
        assert.equal(fs.existsSync(questDescriptorFile(ai, 'fq')), false, 'a folder quest has no descriptor');
        // The rq checkout is a plain folder in this fixture (no .git): its descriptor still makes it a repo quest.
        const back = readQuestRegistry(ai);
        assert.deepEqual(back.problems, []);
        assert.deepEqual(back.registry.quests.map((q) => q.id), ['fq', 'mq', 'rq'], 'by id');
        assert.deepEqual(back.registry.quests.find((q) => q.id === 'rq'), reg.quests[0]);
        assert.deepEqual(back.registry.repos, reg.repos);
        assert.deepEqual(writeQuestRegistry(ai, back.registry), [], 'unchanged: nothing written');
        // Edited repositories are kept when the descriptor is rewritten for another reason.
        fs.writeFileSync(questDescriptorFile(ai, 'rq'), rqText.replace('  - tom_ai/vscode\n', '  - tom_ai/vscode\n  - .\n'));
        writeQuestRegistry(ai, { ...back.registry, quests: back.registry.quests.map((q) => (q.id === 'rq' ? { ...q, branch: 'dev' } : q)) });
        assert.match(fs.readFileSync(questDescriptorFile(ai, 'rq'), 'utf8'), /branch: dev\nrepositories:\n {2}- tom_ai\/vscode\n {2}- \.\n$/);
        const now = readQuestRegistry(ai).registry;
        assert.deepEqual(writeQuestRegistry(ai, { quests: now.quests.filter((q) => q.id !== 'mq'), repos: {} }), ['quest_repos/mq.quest.yaml'], 'a dropped quest\'s descriptor deleted');
        assert.equal(fs.existsSync(questDescriptorFile(ai, 'mq')), false);
    });

    test('QURE-3: the generated ignore block', () => {
        const reg = registry('u1', 'u2');
        assert.deepEqual(ignoreBlockLines(reg), ['.quest-repos/', 'quests/mq/', 'quests/rq/'], 'the bare clones\' folder with a multi-quest repository');
        assert.deepEqual(ignoreBlockLines({ quests: [reg.quests[0]], repos: {} }), ['quests/rq/'], 'without one, the quest folders only');
        const base = 'queue/\n# keep me\nlocal/\n';
        const withBlock = withIgnoreBlock(base, ignoreBlockLines(reg));
        assert.equal(withBlock, `queue/\n# keep me\nlocal/\n\n${IGNORE_BLOCK_BEGIN}\n.quest-repos/\nquests/mq/\nquests/rq/\n${IGNORE_BLOCK_END}\n`);
        assert.deepEqual(readIgnoreBlock(withBlock), ['.quest-repos/', 'quests/mq/', 'quests/rq/']);
        const replaced = withIgnoreBlock(`${withBlock}after/\n`, ['quests/x/']);
        assert.equal(replaced, `queue/\n# keep me\nlocal/\n\n${IGNORE_BLOCK_BEGIN}\nquests/x/\n${IGNORE_BLOCK_END}\nafter/\n`, 'replaced in place');
        assert.equal(withIgnoreBlock(withBlock, []), base, 'removed with its separator line, the other lines kept');
        assert.equal(readIgnoreBlock(base), undefined);
        assert.equal(withIgnoreBlock(base, []), base, 'nothing to write');
        const ai = path.join(SANDBOX, 'ignore', '_ai');
        put(path.join(ai, '.gitignore'), base);
        assert.equal(syncIgnoreBlock(ai, reg), true);
        assert.equal(syncIgnoreBlock(ai, reg), false, 'up to date');
    });

    test('QURE-4: picks', () => {
        const ai = path.join(SANDBOX, 'picks', '_ai');
        fs.mkdirSync(ai, { recursive: true });
        const all = ['a', 'b', 'c'];
        assert.deepEqual(readQuestPicks(ai, 'ws', all), { file: path.join(ai, 'workspaces', 'ws.yaml'), listed: false, picked: all });
        assert.deepEqual(setQuestsPicked(ai, 'ws', all, ['b'], false), ['a', 'c'], 'unpick: the list made from every quest');
        assert.deepEqual(readQuestPicks(ai, 'ws', all).listed, true);
        assert.deepEqual(setQuestsPicked(ai, 'ws', all, ['b', 'a'], true), ['a', 'c', 'b'], 'pick: appended, the order kept');
        pickAllQuests(ai, 'ws');
        assert.equal(readQuestPicks(ai, 'ws', all).listed, false, 'All quests: the list removed');
    });

    test('QURE-5: the state here', () => {
        const { ai, rqUrl, mqUrl } = fixture('state');
        const reg = registry(rqUrl, 'unused');
        const [rq, fq, mq] = reg.quests;
        assert.deepEqual(questState(ai, fq), { kind: 'here' });
        assert.deepEqual(questState(ai, { id: 'gone', type: 'folder' }), { kind: 'missing' });
        assert.deepEqual(questState(ai, rq), { kind: 'clean', branch: 'main', upstream: 'origin/main', ahead: 0, behind: 0, url: rqUrl });
        put(path.join(questFolder(ai, 'rq'), 'new.md'), 'x\n');
        assert.equal(questState(ai, rq).kind, 'uncommitted');
        git(['add', '-A'], questFolder(ai, 'rq'));
        git(['commit', '-q', '-m', 'local'], questFolder(ai, 'rq'));
        const ahead = questState(ai, rq);
        assert.deepEqual([ahead.kind, ahead.ahead, ahead.behind], ['clean', 1, 0]);
        const mqState = questState(ai, mq);
        assert.deepEqual([mqState.kind, mqState.branch, mqState.upstream, mqState.ahead, mqState.behind, mqState.url], ['clean', 'quest/mq', 'origin/quest/mq', 0, 0, mqUrl], 'the worktree on quest/<id>, tracking origin');
        assert.deepEqual(questState(ai, { id: 'fq', type: 'repo', url: 'x' }), { kind: 'notACheckout' });
        assert.deepEqual(questState(ai, { id: 'nowhere', type: 'repo', url: 'x' }), { kind: 'missing' });
        assert.deepEqual(questTopLevelEntries(ai, 'rq'), ['new.md', 'overview.rq.md'], 'without .git');
        put(path.join(questFolder(ai, 'fq'), 'notes', 'quest-notes.md'), 'n\n');
        assert.deepEqual(questTopLevelEntries(ai, 'fq'), ['notes/', 'overview.fq.md']);
    });

    test('QURE-6: check and fix', () => {
        const { ai, rqUrl, mqUrl } = fixture('check');
        put(path.join(ai, 'quests', 'plain', 'x.md'), 'x\n');
        // Two checkouts without a descriptor: untracked repo quests; the plain folders are quests, no finding.
        const first = checkQuests(ai, 'ws');
        assert.deepEqual(first.map((f) => [f.kind, f.quest ?? '', f.fixes]), [
            ['unregisteredCheckout', 'mq', ['registerMulti', 'deleteFolder']],
            ['unregisteredCheckout', 'rq', ['registerRepo', 'deleteFolder']],
        ]);
        assert.match(first[1].message, /^untracked repo quest: quests\/rq\/ is a clone of .*, branch main, and has no descriptor quest_repos\/rq\.quest\.yaml$/);

        // The descriptors as the repository actions write them, one of a quest that is not checked out here.
        registerQuest(ai, { id: 'rq', type: 'repo', url: rqUrl, branch: 'main' });
        registerQuest(ai, { id: 'mq', type: 'multi', repo: 'quests' }, undefined, { name: 'quests', url: mqUrl });
        writeQuestRegistry(ai, { ...readQuestRegistry(ai).registry, quests: [...readQuestRegistry(ai).registry.quests, { id: 'gonerepo', type: 'repo', url: rqUrl }] });
        setQuestsPicked(ai, 'ws', ['fq'], ['fq', 'plain', 'nosuch'], true);
        const findings = checkQuests(ai, 'ws');
        assert.deepEqual(findings.map((f) => [f.kind, f.quest ?? '', f.fixes]), [
            ['missingCheckout', 'gonerepo', ['setUpCheckout', 'removeEntry']],
            ['unknownPick', 'nosuch', ['dropPick']],
            ['ignoreBlock', '', ['rewriteIgnore']],
        ]);
        const byKind = (k: string, q?: string) => findings.find((f) => f.kind === k && (q === undefined || f.quest === q))!;
        assert.match(byKind('ignoreBlock').message, /missing quests\/gonerepo\//);
        assert.equal(applyQuestFix(ai, byKind('missingCheckout'), 'removeEntry'), 'Deleted the descriptor of gonerepo (_ai/quest_repos/gonerepo.quest.yaml).');
        assert.equal(fs.existsSync(questDescriptorFile(ai, 'gonerepo')), false);
        assert.equal(applyQuestFix(ai, byKind('ignoreBlock'), 'rewriteIgnore'), 'The generated block of _ai/.gitignore was up to date.', 'deleting the descriptor rewrote it');
        assert.equal(applyQuestFix(ai, byKind('unknownPick'), 'dropPick', 'ws'), 'Dropped nosuch from the picks of ws.');
        assert.deepEqual(checkQuests(ai, 'ws'), [], 'clean after the fixes');
        assert.deepEqual(readIgnoreBlock(fs.readFileSync(path.join(ai, '.gitignore'), 'utf8')), ['.quest-repos/', 'quests/mq/', 'quests/rq/']);
        assert.match(fs.readFileSync(path.join(ai, '.gitignore'), 'utf8'), /^queue\/\nlocal\/\n/, 'the other lines kept');

        // A descriptor with problems is reported, and nothing that writes the descriptors is offered or done.
        put(questDescriptorFile(ai, 'x'), 'type: thing\n');
        const broken = checkQuests(ai);
        assert.deepEqual(broken.filter((f) => f.kind === 'registryProblem').map((f) => f.fixes), [[]]);
        assert.throws(() => registerQuest(ai, { id: 'y', type: 'repo', url: 'u' }), /a quest descriptor has problems; fix them first/);
        assert.equal(fs.existsSync(questDescriptorFile(ai, 'y')), false);
    });

    test('QURE-7: a new folder quest', () => {
        const ai = path.join(SANDBOX, 'newquest', '_ai');
        put(path.join(ai, 'quests', 'q1', 'overview.q1.md'), '# q1\n');
        assert.equal(registerNewFolderQuest(ai, 'q1', 'ws'), undefined, 'no pick list: nothing written');
        assert.deepEqual(readQuestRegistry(ai).registry.quests, [{ id: 'q1', type: 'folder' }], 'the folder is the quest');
        setQuestsPicked(ai, 'ws', [], ['other'], true);
        assert.equal(registerNewFolderQuest(ai, 'q1', 'ws'), 'Picked it for ws.');
        assert.deepEqual(readQuestPicks(ai, 'ws', []).picked, ['other', 'q1']);
        assert.equal(registerNewFolderQuest(ai, 'q1', 'ws'), undefined, 'a second time: nothing to do');
        assert.equal(fs.existsSync(path.join(ai, 'quests.yaml')), false, 'no list of the quests');
        assert.equal(fs.existsSync(path.join(ai, 'quest_repos')), false, 'a folder quest has no descriptor');
    });
});
