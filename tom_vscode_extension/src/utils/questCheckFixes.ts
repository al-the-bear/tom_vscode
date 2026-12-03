/**
 * The fixes of QUEST MANAGEMENT's Check and fix that run git or the `_ai`
 * format migration (`_ai/quests/al_the_bear/ai_format_migration.md` § 4
 * action 8, C-1; the findings are utils/questRegistry.ts `checkQuests`, the
 * git-free fixes its `applyQuestFix`):
 *
 * | Finding | Fixes |
 * | --- | --- |
 * | an untracked repo quest (a clone / worktree without a descriptor) | create its descriptor as a single-quest repo (origin, branch) or a multi-quest repo (a worktree of `_ai/.quest-repos/<repo>.git` on `quest/<id>`); delete the folder (asked first by the view, which names the folder and its file count) |
 * | a checkout missing here | check it out (Set up this machine's step) |
 * | a checkout on another branch / URL | switch it to the descriptor, or update the descriptor |
 * | a quest folder not in format version 11 | the format migration for that quest (its dry run shown first by the view) |
 *
 * A checkout is never deleted while it holds uncommitted changes, untracked
 * files or commits on no remote. vscode-free.
 */

import * as fs from 'fs';
import * as path from 'path';

import { defaultGitRunner, type GitRunner } from './aiMergeDriverSetup';
import { migrateAiFormats, type FormatMigrationResult } from './aiFormatMigration';
import {
    acquireMigrationLock, makeGitUntrack, makeMigrationMerger, releaseMigrationLock, writeLocalStamp,
} from './aiFormatMigrationRun';
import { AI_FORMAT_VERSION } from './aiFormatVersion';
import { BARE_CLONE_FETCH_REFSPEC, setQuestHooksPath, type QuestRunners } from './questCheckout';
import {
    GIT_QUEST_FIXES, identifyCheckout, isGitCheckout, questBranch, questFolder, questRepoBareClone, questRepoUrl, questState,
    readQuestRegistry, registerQuest, syncIgnoreBlock, writeQuestRegistry, type QuestEntry, type QuestFinding, type QuestFix,
} from './questRegistry';
import { setUpQuest } from './questSync';

/** What the format migration of one quest needs from the window. */
export interface QuestMigrationContext {
    hostSlug: string;
    /** This window, for the machine's migration lock. */
    windowId: string;
    isAlive(windowId: string): boolean;
    workspaceConfigPath?: string;
    userConfigPath?: string;
}

export interface QuestFixContext {
    workspace?: string;
    runners: QuestRunners;
    git?: GitRunner;
    migration?: QuestMigrationContext;
}

/** The files below a folder (`.git` left out), for the confirmation of a delete. */
export function countFiles(dir: string): number {
    let n = 0;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return 0; }
    for (const e of entries) {
        if (e.name === '.git') { continue; }
        if (e.isDirectory()) { n += countFiles(path.join(dir, e.name)); } else { n++; }
    }
    return n;
}

/**
 * Why a checkout may not be deleted: uncommitted changes or untracked files, or commits on no remote (every
 * local branch of a clone; the checked-out branch of a worktree). Undefined when it may (or it is no checkout).
 */
export async function unpushedWorkProblem(dir: string, runners: QuestRunners): Promise<string | undefined> {
    if (!isGitCheckout(dir)) { return undefined; }
    const status = (await runners.git(['status', '--porcelain', '--untracked-files=all'], dir)).trim();
    if (status) {
        const n = status.split('\n').length;
        return `it holds ${n} uncommitted change${n === 1 ? '' : 's'} or untracked file${n === 1 ? '' : 's'}`;
    }
    const worktree = fs.statSync(path.join(dir, '.git')).isFile();
    const refs = worktree ? ['HEAD'] : ['--branches'];
    const unpushed = (await runners.git(['log', '--oneline', ...refs, '--not', '--remotes'], dir)).trim();
    if (unpushed) {
        const n = unpushed.split('\n').length;
        return `it holds ${n} commit${n === 1 ? '' : 's'} on no remote`;
    }
    return undefined;
}

// ---------------------------------------------------------------------------
// The format migration of one quest
// ---------------------------------------------------------------------------

function migrationOptions(aiRoot: string, id: string, m: QuestMigrationContext, apply: boolean): Parameters<typeof migrateAiFormats>[0] {
    return {
        aiRoot, hostSlug: m.hostSlug, apply, quests: [id], merge: makeMigrationMerger(),
        ...(m.workspaceConfigPath ? { workspaceConfigPath: m.workspaceConfigPath } : {}),
        ...(m.userConfigPath ? { userConfigPath: m.userConfigPath } : {}),
        ...(apply ? makeGitUntrack(aiRoot) : { trackedIgnored: makeGitUntrack(aiRoot).trackedIgnored }),
    };
}

/** The dry run of the format migration for one quest: what it would change (the quest's and the workspace's), and its problems. */
export function questFormatDryRun(aiRoot: string, id: string, m: QuestMigrationContext): FormatMigrationResult {
    return migrateAiFormats(migrationOptions(aiRoot, id, m, false));
}

/** Apply the format migration for one quest, under the machine's migration lock. Answers its result. */
export function applyQuestFormatMigration(aiRoot: string, id: string, m: QuestMigrationContext, now = new Date()): FormatMigrationResult {
    const lock = acquireMigrationLock(aiRoot, { windowId: m.windowId, host: m.hostSlug, pid: process.pid }, now, (w) => m.isAlive(w));
    if (!lock.ok) { throw new Error(`a migration runs in window ${lock.holder.windowId} (since ${lock.holder.startedAt})`); }
    try {
        const result = migrateAiFormats(migrationOptions(aiRoot, id, m, true));
        if (!result.problems.length) { writeLocalStamp(aiRoot, m.hostSlug, { version: AI_FORMAT_VERSION, date: now.toISOString().slice(0, 10) }); }
        return result;
    } finally {
        releaseMigrationLock(aiRoot, m.windowId);
    }
}

/** The dry run as lines for a confirmation: the quest's changes, the workspace's, the problems. */
export function formatDryRunLines(result: FormatMigrationResult, max = 25): string[] {
    const lines = result.changes.map((c) => `${c.quest === '(workspace)' ? 'workspace' : c.quest} · ${c.step}: ${c.detail}`);
    const shown = lines.slice(0, max);
    if (lines.length > max) { shown.push(`… and ${lines.length - max} more`); }
    for (const p of result.problems) { shown.push(`problem · ${p.quest} · ${p.step}: ${p.detail}`); }
    return shown;
}

// ---------------------------------------------------------------------------
// The fixes
// ---------------------------------------------------------------------------

/** Apply one git-side fix of a finding (one of {@link GIT_QUEST_FIXES}); answers what was done, throws when refused. */
export async function applyQuestGitFix(aiRoot: string, finding: Pick<QuestFinding, 'kind' | 'quest'>, fix: QuestFix, ctx: QuestFixContext): Promise<string> {
    if (!GIT_QUEST_FIXES.has(fix)) { throw new Error(`${fix} needs no git: applyQuestFix applies it`); }
    const id = finding.quest;
    if (!id) { throw new Error('no quest named'); }
    const git = ctx.git ?? defaultGitRunner;
    const dir = questFolder(aiRoot, id);
    const read = readQuestRegistry(aiRoot);
    const entry: QuestEntry | undefined = read.registry.quests.find((q) => q.id === id);
    switch (fix) {
        case 'registerRepo': {
            const ident = identifyCheckout(aiRoot, id, git);
            if (ident.kind !== 'repo' || !ident.url || !ident.branch) { throw new Error(`quests/${id}/ is no clone with an origin and a branch`); }
            await setQuestHooksPath(aiRoot, dir, ctx.runners);
            return registerQuest(aiRoot, { id, type: 'repo', url: ident.url, branch: ident.branch }, ctx.workspace).join(' ');
        }
        case 'registerMulti': {
            const ident = identifyCheckout(aiRoot, id, git);
            if (ident.kind !== 'multi' || !ident.url) { throw new Error(`quests/${id}/ is no worktree of a bare clone in .quest-repos/ with an origin`); }
            if (ident.branch !== `quest/${id}`) { throw new Error(`quests/${id}/ is on ${ident.branch ?? 'no branch'}, not quest/${id}`); }
            const known = read.registry.repos[ident.repo];
            if (known && known.url !== ident.url) { throw new Error(`the bare clone's origin ${ident.url} is not ${known.url}, the URL the descriptors have for ${ident.repo}`); }
            const bare = questRepoBareClone(aiRoot, ident.repo);
            await ctx.runners.git(['config', 'remote.origin.fetch', BARE_CLONE_FETCH_REFSPEC], bare);
            try { await ctx.runners.git(['rev-parse', '--verify', '-q', `refs/remotes/origin/quest/${id}`], bare); await ctx.runners.git(['branch', '-q', `--set-upstream-to=origin/quest/${id}`, `quest/${id}`], dir); } catch { /* no remote-tracking ref yet: Status fetches it */ }
            await setQuestHooksPath(aiRoot, dir, ctx.runners);
            return registerQuest(aiRoot, { id, type: 'multi', repo: ident.repo }, ctx.workspace, known ? undefined : { name: ident.repo, url: ident.url }).join(' ');
        }
        case 'deleteFolder': {
            if (entry) { throw new Error(`${id} is a quest: delete its descriptor or its checkout instead`); }
            if (!fs.existsSync(dir)) { return `quests/${id}/ is gone already.`; }
            const problem = await unpushedWorkProblem(dir, ctx.runners);
            if (problem) { throw new Error(`quests/${id}/ is not deleted: ${problem}`); }
            const files = countFiles(dir);
            const ident = isGitCheckout(dir) ? identifyCheckout(aiRoot, id, git) : undefined;
            fs.rmSync(dir, { recursive: true, force: true });
            if (ident?.kind === 'multi') { try { await ctx.runners.git(['worktree', 'prune'], questRepoBareClone(aiRoot, ident.repo)); } catch { /* the bare clone is gone */ } }
            return `Deleted quests/${id}/ (${files} file${files === 1 ? '' : 's'}).`;
        }
        case 'setUpCheckout': {
            if (!entry) { throw new Error(`${id} has no descriptor`); }
            const outcome = await setUpQuest(aiRoot, entry, read.registry, ctx.runners, git);
            if (!outcome.ok) { throw new Error(outcome.message); }
            syncIgnoreBlock(aiRoot, read.registry);
            return `Checked out ${id}: ${outcome.message}.`;
        }
        case 'switchCheckout': {
            if (!entry || entry.type === 'folder') { throw new Error(`${id} is no repo-based quest with a descriptor`); }
            const state = questState(aiRoot, entry, git);
            const wantUrl = questRepoUrl(entry, read.registry);
            const wantBranch = questBranch(entry)!;
            const done: string[] = [];
            if (wantUrl && state.url !== wantUrl) {
                await ctx.runners.git(['remote', 'set-url', 'origin', wantUrl], entry.type === 'multi' ? questRepoBareClone(aiRoot, entry.repo!) : dir);
                done.push(`origin set to ${wantUrl}`);
            }
            if (state.branch !== wantBranch) {
                await ctx.runners.git(['fetch', '-q', 'origin'], entry.type === 'multi' ? questRepoBareClone(aiRoot, entry.repo!) : dir);
                await ctx.runners.git(['switch', '-q', wantBranch], dir);
                done.push(`switched to ${wantBranch}`);
            }
            return done.length ? `${id}: ${done.join(', ')}.` : `${id} is on its descriptor's branch and URL already.`;
        }
        case 'updateEntry': {
            if (!entry || entry.type === 'folder') { throw new Error(`${id} is no repo-based quest with a descriptor`); }
            if (read.problems.length) { throw new Error(`a quest descriptor has problems; fix them first: ${read.problems[0]}`); }
            const state = questState(aiRoot, entry, git);
            if (!state.url) { throw new Error(`quests/${id}/ has no origin`); }
            if (entry.type === 'repo') {
                if (!state.branch) { throw new Error(`quests/${id}/ has no branch checked out`); }
                writeQuestRegistry(aiRoot, { ...read.registry, quests: read.registry.quests.map((q) => (q.id === id ? { id, type: 'repo', url: state.url, branch: state.branch } : q)) });
                return `The descriptor of ${id}: ${state.url}, branch ${state.branch}.`;
            }
            if (state.branch !== `quest/${id}`) { throw new Error(`a multi-quest quest's branch is quest/${id}: switch the checkout instead`); }
            const others = read.registry.quests.filter((q) => q.type === 'multi' && q.repo === entry.repo && q.id !== id).map((q) => q.id);
            writeQuestRegistry(aiRoot, { ...read.registry, repos: { ...read.registry.repos, [entry.repo!]: { url: state.url } } });
            return `The repository ${entry.repo} in the descriptors: ${state.url}${others.length ? ` (also for ${others.join(', ')})` : ''}.`;
        }
        case 'migrateFormat': {
            if (!ctx.migration) { throw new Error('the format migration needs this window (host, lock)'); }
            const result = applyQuestFormatMigration(aiRoot, id, ctx.migration);
            if (result.problems.length) {
                throw new Error(`the migration of ${id} left ${result.problems.length} problem${result.problems.length === 1 ? '' : 's'}: ${result.problems.map((p) => `${p.quest} ${p.step}: ${p.detail}`).join('; ')}`);
            }
            return `Migrated ${id} to format version 11 (${result.changes.length} change${result.changes.length === 1 ? '' : 's'}).`;
        }
        default:
            throw new Error(`Unknown fix: ${String(fix)}`);
    }
}

