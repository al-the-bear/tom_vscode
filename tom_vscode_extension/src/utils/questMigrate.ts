/**
 * Migrate folder quests into repositories (QUEST MANAGEMENT,
 * `_ai/quests/al_the_bear/ai_format_migration.md` § 4 action 5; QM-6, QM-11):
 * a folder quest of `_ai` becomes a single-quest repository (branch `main`)
 * or a branch `quest/<id>` of a multi-quest repository, with its history.
 *
 * Per quest, in this order — the live `_ai` is changed only by the last
 * steps:
 *
 * 1. **Refusals:** not a folder quest; uncommitted changes or untracked
 *    files under `quests/<id>/` (they would not reach the repository);
 *    uncommitted changes of its descriptor `quest_repos/<id>.quest.yaml` or
 *    of `.gitignore` (the commit takes them whole); a target branch that
 *    exists. Before any quest:
 *    `_ai` must be a git work tree on a branch.
 * 2. **Split:** a fresh clone of `_ai`'s branch in a scratch folder,
 *    `git filter-repo --subdirectory-filter quests/<id>` (never in the live
 *    `_ai`): the quest's commits, its folder at the top; then the quest rules
 *    (`.gitattributes`, `.gitignore`, as New quest writes them) committed.
 *    Without git filter-repo on the host, git's own `git filter-branch
 *    --prune-empty --subdirectory-filter` makes the same split (slower), and
 *    the outcome says so with how to install git filter-repo.
 * 3. **Push** to the target: `main` of the quest's repository (an existing
 *    empty one, or a new private GitHub repository), or `quest/<id>` of the
 *    multi-quest repository (whose `main` gets its README when missing).
 * 4. **The checkout** beside the folder (`quests/.<id>.migrating`): the clone,
 *    or the worktree of the bare clone tracking `origin/quest/<id>`, with
 *    `core.hooksPath`.
 * 5. **The `_ai` commit**, built in a temporary index from HEAD so it holds
 *    nothing but this: `quests/<id>/` leaves the index, the quest's
 *    descriptor `quest_repos/<id>.quest.yaml` is added (its `repositories:`
 *    from the folder's `quest.yaml`), `.gitignore` gets the generated block's
 *    line. The folder leaves `_ai` in the commit that describes it. Other
 *    changes staged in `_ai` stay staged and out of it. A refused commit (a
 *    hook) removes the descriptor, restores `.gitignore` and removes the
 *    checkout: `_ai` is as it was.
 * 6. **The swap:** the folder's machine-local files (the ones the ignore
 *    rules kept out of git) move into the checkout, the folder goes, the
 *    checkout takes its place.
 *
 * Every quest is reported on its own; a quest that fails leaves the others
 * as they ran. A pushed branch or a created GitHub repository stays after a
 * later failure, and the outcome says so. vscode-free.
 */

import * as fs from 'fs';
import * as path from 'path';

import type { GitRunner } from './aiMergeDriverSetup';
import {
    BARE_CLONE_FETCH_REFSPEC, createGithubRepository, ensureBareClone, ensureMultiRepoMain, multiQuestBranch, multiRepoUrl,
    questRulesFiles, setQuestHooksPath, type QuestRunners,
} from './questCheckout';
import {
    QUEST_DESCRIPTORS_FOLDER, QUEST_DESCRIPTOR_SUFFIX, ignoreBlockLines, questDescriptorFile, questDescriptorText, questFolder,
    readQuestRegistry, withIgnoreBlock,
    type QuestEntry, type QuestRegistry,
} from './questRegistry';
import type { QuestOutcome } from './questSync';
import { readQuestRepositories } from './aiWorkspace';

/** How to install git filter-repo, named when it is missing. */
export const FILTER_REPO_HINT = 'git filter-repo is not installed: install it with `brew install git-filter-repo` (macOS), `apt install git-filter-repo` (Debian/Ubuntu) or `pip install git-filter-repo`, see https://github.com/newren/git-filter-repo';

/** What splits a quest's history out of `_ai`: git filter-repo, else git's own filter-branch (the same result, slower). */
export type HistorySplitter = 'filter-repo' | 'filter-branch';

/** The outcome's note when the split was made without git filter-repo. */
export const FILTER_BRANCH_NOTE = `split with git filter-branch (slower) — ${FILTER_REPO_HINT}`;

/** Where each quest goes. */
export type MigrationTarget =
    /** A single-quest repository per quest: an existing empty one (`url`) or a new GitHub repository (`create`). */
    | { kind: 'repo'; quests: Record<string, { url?: string; create?: { owner: string; name: string } }> }
    /** One multi-quest repository: one the descriptors name (`repo`), or a new one by `url` or `create`. */
    | { kind: 'multi'; repo: string; url?: string; create?: { owner: string; name: string } };

export interface MigrationContext {
    workspace?: string;
    runners: QuestRunners;
    git?: GitRunner;
    /** A folder for the scratch clones (the workspace's `ztmp/`); each run makes and removes its own folder in it. */
    scratchDir: string;
    now?: () => Date;
}

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The checks before any quest: `_ai` a git work tree on a branch. Answers the branch and what splits the history. */
export async function migrationPreflight(aiRoot: string, runners: QuestRunners): Promise<{ branch: string; splitter: HistorySplitter } | { error: string }> {
    try {
        const top = (await runners.git(['rev-parse', '--show-toplevel'], aiRoot)).trim();
        if (fs.realpathSync(top) !== fs.realpathSync(aiRoot)) { return { error: `_ai (${aiRoot}) is not the top of its git work tree` }; }
    } catch {
        return { error: `_ai (${aiRoot}) is not a git work tree` };
    }
    let branch: string;
    try { branch = (await runners.git(['symbolic-ref', '--short', '-q', 'HEAD'], aiRoot)).trim(); } catch { return { error: '_ai has no branch checked out (a detached HEAD)' }; }
    let splitter: HistorySplitter = 'filter-repo';
    try { await runners.git(['filter-repo', '--version'], aiRoot); } catch { splitter = 'filter-branch'; }
    return { branch, splitter };
}

/** A quest's descriptor, `_ai`-relative with `/` (as git takes it). */
function descriptorPath(id: string): string {
    return `${QUEST_DESCRIPTORS_FOLDER}/${id}${QUEST_DESCRIPTOR_SUFFIX}`;
}

/** The `repositories:` of a folder quest's own `quest.yaml` (its descriptor takes them on); [] without. */
function folderRepositories(aiRoot: string, id: string): string[] {
    return readQuestRepositories(path.join(aiRoot, 'quests'), id) ?? [];
}

/** Why a quest cannot be migrated now; undefined when it can. */
export async function migrationProblem(aiRoot: string, id: string, runners: QuestRunners): Promise<string | undefined> {
    const read = readQuestRegistry(aiRoot);
    if (read.problems.length) { return `a quest descriptor has problems; fix them first: ${read.problems[0]}`; }
    const entry = read.registry.quests.find((q) => q.id === id);
    if (!entry) { return 'no quest of this _ai'; }
    if (entry.type !== 'folder') { return 'not a folder quest'; }
    if (!fs.existsSync(questFolder(aiRoot, id))) { return 'its folder is not here'; }
    const dirty = (await runners.git(['status', '--porcelain', '--untracked-files=all', '--', `quests/${id}`], aiRoot)).trim();
    if (dirty) {
        const n = dirty.split('\n').length;
        return `_ai has ${n} uncommitted change${n === 1 ? '' : 's'} or untracked file${n === 1 ? '' : 's'} under quests/${id}/: commit or remove them first (only committed files reach the repository)`;
    }
    const tracked = (await runners.git(['ls-files', '--', `quests/${id}`], aiRoot)).trim();
    if (!tracked) { return `quests/${id}/ has no file in _ai's git: nothing to migrate`; }
    const shared = (await runners.git(['status', '--porcelain', '--', descriptorPath(id), '.gitignore'], aiRoot)).trim();
    if (shared) { return `_ai has uncommitted changes of ${descriptorPath(id)} or .gitignore: commit them first (the migration commits both)`; }
    return undefined;
}

/** Move every file of `from` that `to` does not have into `to` (the machine-local files the ignore rules kept). Answers the files moved. */
function moveLocalFiles(from: string, to: string, rel = ''): string[] {
    const moved: string[] = [];
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(path.join(from, rel), { withFileTypes: true }); } catch { return moved; }
    for (const e of entries) {
        if (!rel && e.name === '.git') { continue; }
        const r = rel ? path.join(rel, e.name) : e.name;
        if (e.isDirectory()) {
            moved.push(...moveLocalFiles(from, to, r));
        } else if (!fs.existsSync(path.join(to, r))) {
            fs.mkdirSync(path.dirname(path.join(to, r)), { recursive: true });
            fs.renameSync(path.join(from, r), path.join(to, r));
            moved.push(r);
        }
    }
    return moved;
}

/** One quest's migration (after the preflight). */
async function migrateOne(aiRoot: string, id: string, branchOfAi: string, splitter: HistorySplitter, target: MigrationTarget, ctx: MigrationContext, scratch: string): Promise<QuestOutcome> {
    const { runners } = ctx;
    const problem = await migrationProblem(aiRoot, id, runners);
    if (problem) { return { id, ok: false, message: `not migrated: ${problem}` }; }
    const notes: string[] = [];
    // The target.
    let url: string;
    let branch: string;
    let newRepo: { name: string; url: string } | undefined;
    if (target.kind === 'repo') {
        const t = target.quests[id];
        if (!t || (!t.url && !t.create)) { return { id, ok: false, message: 'not migrated: no repository given for it' }; }
        if (t.create) {
            url = await createGithubRepository(t.create.owner, t.create.name, runners, aiRoot);
            notes.push(`created the private GitHub repository ${t.create.owner}/${t.create.name} (Actions off; it stays)`);
        } else {
            url = t.url!.trim();
        }
        branch = 'main';
    } else {
        const m = multiRepoUrl(aiRoot, target.repo, target.url);
        url = m.url;
        if (m.isNew) { newRepo = { name: target.repo, url }; }
        branch = multiQuestBranch(id);
    }
    if ((await runners.git(['ls-remote', '--heads', url, `refs/heads/${branch}`], aiRoot)).trim()) {
        return { id, ok: false, message: `not migrated: ${url} has a branch ${branch} already${notes.length ? ` (${notes.join('; ')})` : ''}` };
    }

    // 2. The split, in a fresh clone.
    const split = path.join(scratch, `split-${id}`);
    await runners.git(['clone', '-q', '--no-local', '--single-branch', '--branch', branchOfAi, aiRoot, split], scratch);
    if (splitter === 'filter-repo') {
        await runners.git(['filter-repo', '--quiet', '--force', '--subdirectory-filter', `quests/${id}`], split);
    } else {
        // eslint-disable-next-line @typescript-eslint/naming-convention -- an environment variable
        await runners.git(['filter-branch', '-f', '--prune-empty', '--subdirectory-filter', `quests/${id}`, 'HEAD'], split, { FILTER_BRANCH_SQUELCH_WARNING: '1' });
    }
    const commits = Number((await runners.git(['rev-list', '--count', 'HEAD'], split)).trim());
    const rules = questRulesFiles(aiRoot);
    for (const f of rules) { fs.writeFileSync(path.join(split, f.name), f.content); }
    await runners.git(['add', '--', ...rules.map((f) => f.name)], split);
    if ((await runners.git(['status', '--porcelain'], split)).trim()) {
        await runners.git(['commit', '-q', '-m', `Quest ${id}: the quest rules (.gitattributes, .gitignore)`], split);
    }

    // 3. The push; for a multi-quest repository its bare clone first (main with the README when missing).
    let bare: string | undefined;
    if (target.kind === 'multi') {
        bare = (await ensureBareClone(aiRoot, target.repo, url, runners)).bare;
        if (await ensureMultiRepoMain(target.repo, bare, runners)) { notes.push(`gave ${target.repo} its main with the README`); }
    }
    await runners.git(['push', '-q', url, `HEAD:refs/heads/${branch}`], split);
    notes.push(`pushed ${commits} commit${commits === 1 ? '' : 's'} of its history to ${branch} of ${url} (it stays there)`);

    // 4. The checkout beside the folder.
    const staging = path.join(aiRoot, 'quests', `.${id}.migrating`);
    fs.rmSync(staging, { recursive: true, force: true });
    const removeStaging = async (): Promise<void> => {
        if (bare) { try { await runners.git(['worktree', 'remove', '--force', staging], bare); } catch { /* not added */ } }
        fs.rmSync(staging, { recursive: true, force: true });
        if (bare) { try { await runners.git(['worktree', 'prune'], bare); } catch { /* gone */ } }
    };
    try {
        if (bare) {
            await runners.git(['fetch', '-q', 'origin'], bare);
            await runners.git(['config', 'remote.origin.fetch', BARE_CLONE_FETCH_REFSPEC], bare);
            let local = true;
            try { await runners.git(['rev-parse', '--verify', '-q', `refs/heads/${branch}`], bare); } catch { local = false; }
            await runners.git(local ? ['worktree', 'add', '-q', staging, branch] : ['worktree', 'add', '-q', '-b', branch, staging, `origin/${branch}`], bare);
            await runners.git(['branch', '-q', `--set-upstream-to=origin/${branch}`, branch], staging);
        } else {
            await runners.git(['clone', '-q', '--branch', branch, url, staging], aiRoot);
        }
        await setQuestHooksPath(aiRoot, staging, runners);
    } catch (e) {
        await removeStaging();
        return { id, ok: false, message: `not migrated: the checkout failed: ${errorText(e)}; ${notes.join('; ')}` };
    }

    // 5. The _ai commit, in a temporary index from HEAD: only this quest's folder, its descriptor and .gitignore.
    const descriptorFile = questDescriptorFile(aiRoot, id);
    const ignoreFile = path.join(aiRoot, '.gitignore');
    let ignoreBefore = '';
    try { ignoreBefore = fs.readFileSync(ignoreFile, 'utf8'); } catch { /* none */ }
    const read = readQuestRegistry(aiRoot);
    const entry: QuestEntry = target.kind === 'repo' ? { id, type: 'repo', url, branch: 'main' } : { id, type: 'multi', repo: target.repo };
    const registry: QuestRegistry = {
        quests: read.registry.quests.map((q) => (q.id === id ? entry : q)),
        repos: { ...read.registry.repos, ...(newRepo ? { [newRepo.name]: { url: newRepo.url } } : {}) },
    };
    // eslint-disable-next-line @typescript-eslint/naming-convention -- an environment variable
    const index = { GIT_INDEX_FILE: path.join(scratch, `index-${id}`) };
    try {
        fs.mkdirSync(path.dirname(descriptorFile), { recursive: true });
        fs.writeFileSync(descriptorFile, questDescriptorText(entry, registry, folderRepositories(aiRoot, id)));
        fs.writeFileSync(ignoreFile, withIgnoreBlock(ignoreBefore, ignoreBlockLines(registry)));
        await runners.git(['read-tree', 'HEAD'], aiRoot, index);
        await runners.git(['rm', '-r', '-q', '--cached', '--', `quests/${id}`], aiRoot, index);
        await runners.git(['add', '--', descriptorPath(id), '.gitignore'], aiRoot, index);
        const messageFile = path.join(scratch, `message-${id}`);
        fs.writeFileSync(messageFile, `quests/${id}: migrated into ${target.kind === 'repo' ? url : `${target.repo} (${url}), branch ${branch}`} (QUEST MANAGEMENT)\n\nThe folder leaves _ai in the commit that adds the quest's descriptor ${descriptorPath(id)}; its history is in the repository.\n`);
        await runners.git(['commit', '-q', '-F', messageFile], aiRoot, index);
    } catch (e) {
        fs.rmSync(descriptorFile, { force: true });
        if (ignoreBefore) { fs.writeFileSync(ignoreFile, ignoreBefore); } else { fs.rmSync(ignoreFile, { force: true }); }
        await removeStaging();
        return { id, ok: false, message: `not migrated: the _ai commit was refused: ${errorText(e)}; _ai is as it was; ${notes.join('; ')}` };
    }
    // The real index follows HEAD for these paths only (other staged changes stay).
    await runners.git(['reset', '-q', '--', `quests/${id}`, descriptorPath(id), '.gitignore'], aiRoot);
    const commit = (await runners.git(['rev-parse', '--short', 'HEAD'], aiRoot)).trim();

    // 6. The swap.
    const dir = questFolder(aiRoot, id);
    try {
        const moved = moveLocalFiles(dir, staging);
        if (moved.length) { notes.push(`moved ${moved.length} machine-local file${moved.length === 1 ? '' : 's'} into the checkout`); }
        fs.rmSync(dir, { recursive: true, force: true });
        if (bare) { await runners.git(['worktree', 'move', staging, dir], bare); } else { fs.renameSync(staging, dir); }
    } catch (e) {
        return { id, ok: false, message: `migrated in _ai commit ${commit}, but the checkout is still at quests/.${id}.migrating: ${errorText(e)}; move it to quests/${id}/ by hand` };
    }
    if (splitter === 'filter-branch') { notes.push(FILTER_BRANCH_NOTE); }
    return { id, ok: true, message: `migrated: _ai commit ${commit}; ${notes.join('; ')}` };
}

/** Migrate the given folder quests, one after the other; each quest's outcome. */
export async function migrateFolderQuests(aiRoot: string, ids: readonly string[], target: MigrationTarget, ctx: MigrationContext): Promise<QuestOutcome[]> {
    const pre = await migrationPreflight(aiRoot, ctx.runners);
    if ('error' in pre) { return ids.map((id) => ({ id, ok: false, message: `not migrated: ${pre.error}` })); }
    // A new multi-quest repository is created once for all the quests.
    if (target.kind === 'multi' && target.create) {
        const repo = target.repo;
        if (readQuestRegistry(aiRoot).registry.repos[repo]) { return ids.map((id) => ({ id, ok: false, message: `not migrated: a descriptor names the repository ${repo} already` })); }
        try {
            const url = await createGithubRepository(target.create.owner, target.create.name, ctx.runners, aiRoot);
            target = { kind: 'multi', repo: target.repo, url };
        } catch (e) {
            return ids.map((id) => ({ id, ok: false, message: `not migrated: ${errorText(e)}` }));
        }
    }
    fs.mkdirSync(ctx.scratchDir, { recursive: true });
    const scratch = fs.mkdtempSync(path.join(ctx.scratchDir, 'quest-migrate-'));
    const outcomes: QuestOutcome[] = [];
    try {
        for (const id of ids) {
            try {
                outcomes.push(await migrateOne(aiRoot, id, pre.branch, pre.splitter, target, ctx, scratch));
            } catch (e) {
                outcomes.push({ id, ok: false, message: `not migrated: ${errorText(e)}` });
            }
        }
    } finally {
        fs.rmSync(scratch, { recursive: true, force: true });
    }
    return outcomes;
}

