/**
 * The quest registry `_ai/quests.yaml` (src/utils/questRegistry.ts), on a fixture `_ai` with a folder quest, a
 * single-quest repo (a clone of a local bare repository) and a multi-quest repo (a worktree of the bare clone
 * `_ai/.quest-repos/<repo>.git`, branch `quest/<id>`).
 *
 *   QR-1 read: the three types, `repos`, the default branch; each wrong line is a problem and its entry left out
 *        (bad id, twice, unknown type, repo without url, multi without / with an unknown repo); a file that does
 *        not parse; no file
 *   QR-2 write: the schema line, the quests by id as flow mappings, the repositories; read back the same; a URL
 *        with `@` and `:` survives
 *   QR-3 the generated ignore block: the repo-based quests' folders; written into, replaced in, removed from a
 *        `.gitignore` without touching its other lines
 *   QR-4 picks: no list = every quest; pick / unpick create the list from every quest, keep its order
 *   QR-5 the state here: a folder quest here / missing; a clone clean, uncommitted, ahead with its branch and
 *        URL; a worktree on quest/<id>; a repo-based folder that is no checkout; the top-level entries
 *   QR-6 check and fix: no registry (register all), a stray folder (register one), a stray checkout (reported,
 *        no git-free fix), a missing folder / checkout (remove the entry), an unknown pick (drop it), the ignore
 *        block (rewrite); after the fixes the check is clean; a registry with problems is not written
 *   QR-7 a quest made by @T: Create New Quest: registered when quests.yaml exists, picked when the workspace keeps
 *        a list; nothing written without either
 */

/* eslint-disable @typescript-eslint/naming-convention -- file names as keys */
import test, { after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
    DEFAULT_QUEST_BRANCH, IGNORE_BLOCK_BEGIN, IGNORE_BLOCK_END, QUESTS_SCHEMA_LINE,
    applyQuestFix, checkQuests, ignoreBlockLines, pickAllQuests, questBranch, questFolder, questRegistryText, questRepoBareClone,
    questRepoUrl, questState, questTopLevelEntries, readIgnoreBlock, readQuestPicks, readQuestRegistry, registerFolderQuests, registerNewFolderQuest,
    setQuestsPicked, syncIgnoreBlock, withIgnoreBlock, writeQuestRegistry, type QuestRegistry,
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
    test('QR-1: read', () => {
        const ai = path.join(SANDBOX, 'read', '_ai');
        assert.deepEqual(readQuestRegistry(ai), { file: path.join(ai, 'quests.yaml'), exists: false, registry: { quests: [], repos: {} }, problems: [] });
        put(path.join(ai, 'quests.yaml'), [
            'quests:',
            '  - {id: a, type: folder}',
            '  - {id: b, type: repo, url: "git@github.com:x/b.git"}',
            '  - {id: c, type: multi, repo: quests}',
            '  - {id: bad-id, type: folder}',
            '  - {id: a, type: folder}',
            '  - {id: d, type: thing}',
            '  - {id: e, type: repo}',
            '  - {id: f, type: multi}',
            '  - {id: g, type: multi, repo: nope}',
            '  - just text',
            'repos:',
            '  quests: {url: "git@github.com:x/quests.git"}',
            '  broken: {}',
            '',
        ].join('\n'));
        const r = readQuestRegistry(ai);
        assert.deepEqual(r.registry.quests, [{ id: 'a', type: 'folder' }, { id: 'b', type: 'repo', url: 'git@github.com:x/b.git' }, { id: 'c', type: 'multi', repo: 'quests' }]);
        assert.deepEqual(r.registry.repos, { quests: { url: 'git@github.com:x/quests.git' } });
        assert.deepEqual(r.problems, [
            'repository `broken`: no url',
            'quest `bad-id`: the id may hold only letters, digits and _',
            'quest `a`: listed twice',
            'quest `d`: unknown type `thing` (folder, repo or multi)',
            'quest `e`: a repo quest needs its url',
            'quest `f`: a multi quest needs its repo',
            'quest `g`: repository `nope` is not in repos',
            'quest 10: not a mapping',
        ]);
        assert.equal(questBranch(r.registry.quests[1]), DEFAULT_QUEST_BRANCH, 'the default branch');
        assert.equal(questBranch(r.registry.quests[2]), 'quest/c');
        assert.equal(questBranch(r.registry.quests[0]), undefined);
        assert.equal(questRepoUrl(r.registry.quests[2], r.registry), 'git@github.com:x/quests.git');
        put(path.join(ai, 'quests.yaml'), 'quests: [\n');
        assert.match(readQuestRegistry(ai).problems[0], /^quests\.yaml does not parse: /);
    });

    test('QR-2: write and read back', () => {
        const ai = path.join(SANDBOX, 'write', '_ai');
        fs.mkdirSync(ai, { recursive: true });
        const reg = registry('git@github.com:al-the-bear/quest_rq.git', 'git@github.com:al-the-bear/tom_quests.git');
        writeQuestRegistry(ai, reg);
        const textOut = fs.readFileSync(path.join(ai, 'quests.yaml'), 'utf8');
        assert.equal(textOut.split('\n')[0], QUESTS_SCHEMA_LINE);
        assert.match(textOut, /\nquests:\n {2}- \{ id: fq, type: folder \}\n {2}- \{ id: mq, type: multi, repo: quests \}\n {2}- \{ id: rq, type: repo, url: git@github\.com:al-the-bear\/quest_rq\.git, branch: main \}\nrepos:/);
        const back = readQuestRegistry(ai);
        assert.deepEqual(back.problems, []);
        assert.deepEqual(back.registry.quests.map((q) => q.id), ['fq', 'mq', 'rq'], 'by id');
        assert.deepEqual(back.registry.quests.find((q) => q.id === 'rq'), reg.quests[0]);
        assert.deepEqual(back.registry.repos, reg.repos);
        assert.match(questRegistryText({ quests: [], repos: {} }), /\nquests: \[\]\n$/);
    });

    test('QR-3: the generated ignore block', () => {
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

    test('QR-4: picks', () => {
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

    test('QR-5: the state here', () => {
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

    test('QR-6: check and fix', () => {
        const { ai, rqUrl, mqUrl } = fixture('check');
        put(path.join(ai, 'quests', 'stray', 'x.md'), 'x\n');
        // No registry yet: one finding, register every plain folder.
        const first = checkQuests(ai, 'ws');
        assert.deepEqual(first.map((f) => [f.kind, f.quest ?? '', f.fixes]), [
            ['noRegistry', '', ['registerAllFolders']],
            ['unregisteredCheckout', 'mq', ['registerMulti', 'deleteFolder']],
            ['unregisteredCheckout', 'rq', ['registerRepo', 'deleteFolder']],
        ]);
        assert.match(first[0].message, /2 quest folders not registered/);
        assert.equal(applyQuestFix(ai, first[0], 'registerAllFolders'), 'Registered 2 folder quests: fq, stray.');

        // The registry as the repository actions will write it, with a missing folder quest and a missing checkout
        // (written whole: stray, registered above, is a stray again).
        writeQuestRegistry(ai, {
            quests: [...registry(rqUrl, mqUrl).quests, { id: 'gonefolder', type: 'folder' }, { id: 'gonerepo', type: 'repo', url: rqUrl }],
            repos: { quests: { url: mqUrl } },
        });
        put(path.join(ai, 'quests', 'late', 'x.md'), 'x\n');
        setQuestsPicked(ai, 'ws', ['fq'], ['fq', 'nosuch'], true);
        const findings = checkQuests(ai, 'ws');
        assert.deepEqual(findings.map((f) => [f.kind, f.quest ?? '', f.fixes]), [
            ['unregistered', 'late', ['registerFolder', 'registerAllFolders', 'deleteFolder']],
            ['unregistered', 'stray', ['registerFolder', 'registerAllFolders', 'deleteFolder']],
            ['missingFolder', 'gonefolder', ['removeEntry']],
            ['missingCheckout', 'gonerepo', ['setUpCheckout', 'removeEntry']],
            ['unknownPick', 'nosuch', ['dropPick']],
            ['ignoreBlock', '', ['rewriteIgnore']],
        ]);
        const byKind = (k: string, q?: string) => findings.find((f) => f.kind === k && (q === undefined || f.quest === q))!;
        assert.match(byKind('ignoreBlock').message, /missing \.quest-repos\/, quests\/gonerepo\/, quests\/mq\/, quests\/rq\//);
        assert.equal(applyQuestFix(ai, byKind('ignoreBlock'), 'rewriteIgnore'), 'Rewrote the generated block of _ai/.gitignore.');
        assert.equal(applyQuestFix(ai, byKind('unregistered', 'late'), 'registerFolder'), 'Registered late as a folder quest.');
        assert.equal(applyQuestFix(ai, byKind('unregistered', 'stray'), 'registerAllFolders'), 'Registered 1 folder quest: stray.');
        assert.equal(applyQuestFix(ai, byKind('missingFolder'), 'removeEntry'), 'Removed gonefolder from quests.yaml.');
        assert.equal(applyQuestFix(ai, byKind('missingCheckout'), 'removeEntry'), 'Removed gonerepo from quests.yaml.');
        assert.equal(applyQuestFix(ai, byKind('ignoreBlock'), 'rewriteIgnore'), 'The generated block of _ai/.gitignore was up to date.', 'removing an entry rewrote it');
        assert.equal(applyQuestFix(ai, byKind('unknownPick'), 'dropPick', 'ws'), 'Dropped nosuch from the picks of ws.');
        assert.deepEqual(checkQuests(ai, 'ws'), [], 'clean after the fixes');
        assert.deepEqual(readIgnoreBlock(fs.readFileSync(path.join(ai, '.gitignore'), 'utf8')), ['.quest-repos/', 'quests/mq/', 'quests/rq/']);
        assert.match(fs.readFileSync(path.join(ai, '.gitignore'), 'utf8'), /^queue\/\nlocal\/\n/, 'the other lines kept');

        // A registry with problems is reported and never rewritten.
        const bad = 'quests:\n  - {id: x, type: thing}\n';
        put(path.join(ai, 'quests.yaml'), bad);
        const broken = checkQuests(ai);
        assert.deepEqual(broken.filter((f) => f.kind === 'registryProblem').map((f) => f.fixes), [[]]);
        assert.ok(broken.filter((f) => f.kind === 'unregistered').every((f) => f.fixes.join() === 'deleteFolder'), 'no fix that writes the registry');
        assert.throws(() => registerFolderQuests(ai, ['fq']), /quests\.yaml has problems; fix them first/);
        assert.equal(fs.readFileSync(path.join(ai, 'quests.yaml'), 'utf8'), bad);
    });

    test('QR-7: a new folder quest', () => {
        const ai = path.join(SANDBOX, 'newquest', '_ai');
        put(path.join(ai, 'quests', 'q1', 'overview.q1.md'), '# q1\n');
        assert.equal(registerNewFolderQuest(ai, 'q1', 'ws'), undefined, 'no quests.yaml, no pick list: nothing written');
        assert.equal(fs.existsSync(path.join(ai, 'quests.yaml')), false);
        writeQuestRegistry(ai, { quests: [], repos: {} });
        setQuestsPicked(ai, 'ws', [], ['other'], true);
        assert.equal(registerNewFolderQuest(ai, 'q1', 'ws'), 'Registered it in _ai/quests.yaml. Picked it for ws.');
        assert.deepEqual(readQuestRegistry(ai).registry.quests, [{ id: 'q1', type: 'folder' }]);
        assert.deepEqual(readQuestPicks(ai, 'ws', []).picked, ['other', 'q1']);
        assert.equal(registerNewFolderQuest(ai, 'q1', 'ws'), undefined, 'a second time: nothing to do');
    });
});
