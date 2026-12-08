/**
 * Status, Pull, Push, Set up this machine and Remove from this machine
 * (QUEST MANAGEMENT, `_ai/quests/al_the_bear/ai_format_migration.md` § 4
 * actions 4, 6 and 7; QM-8, QM-10): the git work on the repo-based quests of
 * their descriptors `_ai/quest_repos/<id>.quest.yaml` (utils/questRegistry.ts), always started by the user,
 * never on a timer.
 *
 * - **Status** fetches and answers each quest's state (ahead / behind).
 * - **Pull** fetches and merges the upstream into the checked-out branch.
 *   A conflict is reported and left as git leaves it (to resolve or
 *   `git merge --abort` in the quest folder); nothing is reset.
 * - **Push** pushes the checked-out branch to `origin`, never forced; a
 *   rejected push is reported.
 * - A multi-quest repository is fetched once for all its selected
 *   worktrees (in its bare clone); a single-quest repository in its clone.
 * - **Set up this machine** makes the checkout of every repo-based quest the
 *   workspace picks (every quest without a pick list) that is missing here:
 *   the clone, or the bare clone and the worktree; `core.hooksPath`; then the
 *   ignore block.
 * - **Remove from this machine** deletes a repo-based quest's checkout (a
 *   worktree with `git worktree remove`), refused while it holds
 *   uncommitted changes, untracked files or commits on no remote. Nothing
 *   is deleted in git; the descriptor stays.
 *
 * Every action answers one outcome per quest. vscode-free; git through the
 * runners of utils/questCheckout.ts.
 */

import * as fs from 'fs';

import { defaultGitRunner, type GitRunner } from './aiMergeDriverSetup';
import { addQuestWorktree, defaultQuestRunners, ensureBareClone, setQuestHooksPath, undoCheckout, type QuestRunners } from './questCheckout';
import {
    isGitCheckout, isRepoBased, questBranch, questFolder, questRepoBareClone, questRepoUrl, questState, readQuestPicks,
    readQuestRegistry, syncIgnoreBlock, type QuestEntry, type QuestRegistry, type QuestState,
} from './questRegistry';

export interface QuestOutcome {
    id: string;
    ok: boolean;
    message: string;
    /** The state after the action, when the quest has a checkout. */
    state?: QuestState;
}

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** `↑a ↓b` of a state, or what it lacks. */
export function aheadBehindText(state: QuestState): string {
    if (state.kind === 'missing') { return 'not checked out here'; }
    if (state.kind === 'notACheckout') { return 'not a git checkout'; }
    if (state.kind === 'unknown') { return `git could not tell${state.error ? `: ${state.error}` : ''}`; }
    if (!state.upstream) { return `${state.kind}, no upstream`; }
    return `${state.kind}, ↑${state.ahead ?? 0} ↓${state.behind ?? 0} against ${state.upstream}`;
}

/** The selected ids that are repo-based quests with a checkout here; the others as skipped outcomes. */
function checkoutsOf(aiRoot: string, ids: readonly string[]): { entries: QuestEntry[]; registry: QuestRegistry; skipped: QuestOutcome[] } {
    const read = readQuestRegistry(aiRoot);
    const entries: QuestEntry[] = [];
    const skipped: QuestOutcome[] = [];
    for (const id of ids) {
        const entry = read.registry.quests.find((q) => q.id === id);
        if (!entry) { skipped.push({ id, ok: false, message: 'no quest of this _ai' }); continue; }
        if (!isRepoBased(entry)) { skipped.push({ id, ok: false, message: 'a folder quest: it goes with _ai' }); continue; }
        if (!isGitCheckout(questFolder(aiRoot, id))) { skipped.push({ id, ok: false, message: 'not checked out here (Set up this machine makes it)' }); continue; }
        entries.push(entry);
    }
    return { entries, registry: read.registry, skipped };
}

/**
 * Fetch each selected quest's remote once: a multi-quest repository in its bare clone (once for all its
 * worktrees), a single-quest repository in its clone. Answers the fetch error per quest (none: fetched).
 */
async function fetchAll(aiRoot: string, entries: readonly QuestEntry[], runners: QuestRunners): Promise<Map<string, string>> {
    const errors = new Map<string, string>();
    const repos = new Map<string, string | undefined>();
    for (const e of entries) {
        if (e.type === 'multi' && e.repo) {
            if (!repos.has(e.repo)) {
                try { await runners.git(['fetch', '-q', '--prune', 'origin'], questRepoBareClone(aiRoot, e.repo)); repos.set(e.repo, undefined); } catch (err) { repos.set(e.repo, errorText(err)); }
            }
            const err = repos.get(e.repo);
            if (err) { errors.set(e.id, err); }
        } else {
            try { await runners.git(['fetch', '-q', '--prune', 'origin'], questFolder(aiRoot, e.id)); } catch (err) { errors.set(e.id, errorText(err)); }
        }
    }
    return errors;
}

/** Status: fetch, then each quest's state. */
export async function questStatus(aiRoot: string, ids: readonly string[], runners: QuestRunners = defaultQuestRunners, git: GitRunner = defaultGitRunner): Promise<QuestOutcome[]> {
    const { entries, skipped } = checkoutsOf(aiRoot, ids);
    const fetchErrors = await fetchAll(aiRoot, entries, runners);
    return [...entries.map((e): QuestOutcome => {
        const state = questState(aiRoot, e, git);
        const fetchError = fetchErrors.get(e.id);
        return fetchError
            ? { id: e.id, ok: false, message: `fetch failed: ${fetchError}; as last fetched: ${aheadBehindText(state)}`, state }
            : { id: e.id, ok: state.kind === 'clean' || state.kind === 'uncommitted', message: aheadBehindText(state), state };
    }), ...skipped];
}

/** Pull: fetch, then merge the upstream into the checked-out branch. A conflict is reported and left in place. */
export async function questPull(aiRoot: string, ids: readonly string[], runners: QuestRunners = defaultQuestRunners, git: GitRunner = defaultGitRunner): Promise<QuestOutcome[]> {
    const { entries, skipped } = checkoutsOf(aiRoot, ids);
    const fetchErrors = await fetchAll(aiRoot, entries, runners);
    const outcomes: QuestOutcome[] = [];
    for (const e of entries) {
        const dir = questFolder(aiRoot, e.id);
        const fetchError = fetchErrors.get(e.id);
        if (fetchError) { outcomes.push({ id: e.id, ok: false, message: `fetch failed: ${fetchError}`, state: questState(aiRoot, e, git) }); continue; }
        const before = questState(aiRoot, e, git);
        if (!before.upstream) { outcomes.push({ id: e.id, ok: false, message: 'no upstream to pull from', state: before }); continue; }
        if (!before.behind) { outcomes.push({ id: e.id, ok: true, message: `up to date (${aheadBehindText(before)})`, state: before }); continue; }
        try {
            await runners.git(['merge', '--no-edit', '-q', '@{upstream}'], dir);
            const after = questState(aiRoot, e, git);
            outcomes.push({ id: e.id, ok: true, message: `merged ${before.behind} commit${before.behind === 1 ? '' : 's'} (${aheadBehindText(after)})`, state: after });
        } catch (err) {
            let conflicted: string[] = [];
            try { conflicted = (await runners.git(['diff', '--name-only', '--diff-filter=U'], dir)).split('\n').filter(Boolean); } catch { /* none */ }
            outcomes.push({
                id: e.id, ok: false, state: questState(aiRoot, e, git),
                message: conflicted.length
                    ? `merge conflict in ${conflicted.join(', ')}: resolve it in quests/${e.id}/ and commit, or run git merge --abort there`
                    : `pull failed: ${errorText(err)}`,
            });
        }
    }
    return [...outcomes, ...skipped];
}

/** Push: the checked-out branch to origin, never forced; its upstream set when it has none. */
export async function questPush(aiRoot: string, ids: readonly string[], runners: QuestRunners = defaultQuestRunners, git: GitRunner = defaultGitRunner): Promise<QuestOutcome[]> {
    const { entries, skipped } = checkoutsOf(aiRoot, ids);
    const outcomes: QuestOutcome[] = [];
    for (const e of entries) {
        const dir = questFolder(aiRoot, e.id);
        const before = questState(aiRoot, e, git);
        if (!before.branch) { outcomes.push({ id: e.id, ok: false, message: 'no branch checked out (a detached HEAD): nothing to push', state: before }); continue; }
        if (before.upstream && !before.ahead) { outcomes.push({ id: e.id, ok: true, message: `nothing to push (${aheadBehindText(before)})`, state: before }); continue; }
        try {
            await runners.git(before.upstream ? ['push', '-q', 'origin', before.branch] : ['push', '-q', '-u', 'origin', before.branch], dir);
            const after = questState(aiRoot, e, git);
            outcomes.push({ id: e.id, ok: true, message: `pushed ${before.branch}${before.ahead ? ` (${before.ahead} commit${before.ahead === 1 ? '' : 's'})` : ''}: ${aheadBehindText(after)}`, state: after });
        } catch (err) {
            const text = errorText(err);
            outcomes.push({
                id: e.id, ok: false, state: questState(aiRoot, e, git),
                message: /rejected|non-fast-forward|fetch first/.test(text) ? `push rejected: the remote has commits this checkout lacks - Pull first (${text})` : `push failed: ${text}`,
            });
        }
    }
    return [...outcomes, ...skipped];
}

/** The repo-based quests the workspace picks (every quest without a pick list) whose checkout is missing here. */
export function questsToSetUp(aiRoot: string, workspace?: string): QuestEntry[] {
    const registry = readQuestRegistry(aiRoot).registry;
    const all = registry.quests.map((q) => q.id);
    const picked = new Set(workspace ? readQuestPicks(aiRoot, workspace, all).picked : all);
    return registry.quests.filter((q) => isRepoBased(q) && picked.has(q.id) && !fs.existsSync(questFolder(aiRoot, q.id)));
}

/** Check out one repo-based quest here: the clone on its branch, or the bare clone and the worktree; `core.hooksPath`. */
export async function setUpQuest(aiRoot: string, e: QuestEntry, registry: QuestRegistry, runners: QuestRunners = defaultQuestRunners, git: GitRunner = defaultGitRunner): Promise<QuestOutcome> {
    const dir = questFolder(aiRoot, e.id);
    if (fs.existsSync(dir)) { return { id: e.id, ok: false, message: `quests/${e.id}/ exists already` }; }
    const url = questRepoUrl(e, registry);
    if (!url) { return { id: e.id, ok: false, message: 'its repository has no URL in its descriptor' }; }
    try {
        if (e.type === 'repo') {
            const branch = questBranch(e)!;
            try {
                await runners.git(['clone', '-q', '--branch', branch, url, dir], aiRoot);
                await setQuestHooksPath(aiRoot, dir, runners);
            } catch (err) {
                await undoCheckout(dir);
                throw err;
            }
            return { id: e.id, ok: true, message: `cloned ${url} (branch ${branch})`, state: questState(aiRoot, e, git) };
        }
        const { bare } = await ensureBareClone(aiRoot, e.repo!, url, runners);
        try {
            await addQuestWorktree(aiRoot, bare, e.id, runners);
        } catch (err) {
            await undoCheckout(dir, { bare }, runners);
            throw err;
        }
        return { id: e.id, ok: true, message: `added the worktree of quest/${e.id} from ${e.repo}`, state: questState(aiRoot, e, git) };
    } catch (err) {
        return { id: e.id, ok: false, message: `set up failed: ${errorText(err)}` };
    }
}

/** Set up this machine: every missing checkout of a picked repo-based quest, then the ignore block. */
export async function setUpThisMachine(aiRoot: string, workspace: string | undefined, runners: QuestRunners = defaultQuestRunners, git: GitRunner = defaultGitRunner): Promise<QuestOutcome[]> {
    const read = readQuestRegistry(aiRoot);
    if (read.problems.length) { return [{ id: '', ok: false, message: `a quest descriptor has problems; fix them first: ${read.problems[0]}` }]; }
    const outcomes: QuestOutcome[] = [];
    for (const e of questsToSetUp(aiRoot, workspace)) { outcomes.push(await setUpQuest(aiRoot, e, read.registry, runners, git)); }
    syncIgnoreBlock(aiRoot, read.registry);
    return outcomes;
}

/**
 * Why a repo-based quest's checkout cannot be removed from this machine: uncommitted changes or untracked
 * files, or commits on no remote (for a single-quest clone any local branch, for a worktree its branch).
 * Undefined when it can.
 */
export async function removeFromMachineProblem(aiRoot: string, entry: QuestEntry, runners: QuestRunners = defaultQuestRunners): Promise<string | undefined> {
    const dir = questFolder(aiRoot, entry.id);
    if (!isRepoBased(entry)) { return 'a folder quest goes with _ai: remove it from the workspace instead'; }
    if (!fs.existsSync(dir)) { return 'not checked out here'; }
    if (!isGitCheckout(dir)) { return 'its folder is not a git checkout'; }
    const status = (await runners.git(['status', '--porcelain', '--untracked-files=all'], dir)).trim();
    if (status) {
        const n = status.split('\n').length;
        return `it holds ${n} uncommitted change${n === 1 ? '' : 's'} or untracked file${n === 1 ? '' : 's'}`;
    }
    const refs = entry.type === 'multi' ? [questBranch(entry)!] : ['--branches'];
    const unpushed = (await runners.git(['log', '--oneline', ...refs, '--not', '--remotes'], dir)).trim();
    if (unpushed) {
        const n = unpushed.split('\n').length;
        return `it holds ${n} commit${n === 1 ? '' : 's'} on no remote: push ${n === 1 ? 'it' : 'them'} first`;
    }
    return undefined;
}

/** Remove from this machine: the checkouts of the selected repo-based quests, each refused as {@link removeFromMachineProblem} says. */
export async function removeFromMachine(aiRoot: string, ids: readonly string[], runners: QuestRunners = defaultQuestRunners): Promise<QuestOutcome[]> {
    const registry = readQuestRegistry(aiRoot).registry;
    const outcomes: QuestOutcome[] = [];
    for (const id of ids) {
        const entry = registry.quests.find((q) => q.id === id);
        if (!entry) { outcomes.push({ id, ok: false, message: 'no quest of this _ai' }); continue; }
        try {
            const problem = await removeFromMachineProblem(aiRoot, entry, runners);
            if (problem) { outcomes.push({ id, ok: false, message: `not removed: ${problem}` }); continue; }
            const dir = questFolder(aiRoot, id);
            if (entry.type === 'multi') {
                // --force: the worktree's ignored, machine-local files (session storage, the quest keeper's attention notes) go with it.
                await runners.git(['worktree', 'remove', '--force', dir], questRepoBareClone(aiRoot, entry.repo!));
            } else {
                fs.rmSync(dir, { recursive: true, force: true });
            }
            outcomes.push({ id, ok: true, message: `removed quests/${id}/ from this machine (its entry stays; Set up this machine makes it again)` });
        } catch (err) {
            outcomes.push({ id, ok: false, message: `not removed: ${errorText(err)}` });
        }
    }
    return outcomes;
}
