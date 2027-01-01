/**
 * The quests of an `_ai` and their setup (QUEST MANAGEMENT, root guideline quests_and_processes.md § Quests).
 * There is no list of the quests:
 *
 * - **Folder quests** are the folders under `_ai/quests/` that are no git checkout: a folder IS the quest
 *   (its own record `quests/<id>/quest.yaml` holds its type and repositories, utils/aiWorkspace.ts).
 * - **Repo-based quests** have a descriptor `_ai/quest_repos/<id>.quest.yaml` (schema
 *   `.tom/json-schema/ai/quest.schema.json`), written when the quest is created or added: where it is cloned
 *   from. It is tracked in `_ai`, so the next reconcile brings it to every machine, which can then clone the
 *   quest; one small file per quest leaves nothing for two machines to conflict over.
 *
 *     # _ai/quest_repos/tom_secrets_manager.quest.yaml
 *     type: repo
 *     url: git@github.com:al-the-bear/quest_tsm.git
 *     branch: main
 *     repositories: []
 *
 *     # _ai/quest_repos/webwork.quest.yaml
 *     type: multi
 *     repo: {name: quests, url: git@github.com:al-the-bear/tom_quests.git}
 *
 * | Type     | `_ai/quests/<id>/` is                                   | Tracked in            |
 * | -------- | ------------------------------------------------------- | --------------------- |
 * | `folder` | a folder of `_ai`                                       | `_ai`                 |
 * | `repo`   | a clone of `url`, branch `branch` (default `main`)      | that repository       |
 * | `multi`  | a worktree of the bare clone `_ai/.quest-repos/<repo>.git`, branch `quest/<id>` | that branch |
 *
 * A checkout in `_ai/quests/<id>/` without a descriptor is an **untracked repo quest**: {@link checkQuests}
 * flags it and offers to create its descriptor. The folders of the repo-based quests (and `.quest-repos/`, the
 * bare clones) are kept out of `_ai` by a generated block of `_ai/.gitignore` ({@link ignoreBlockLines}). A
 * workspace picks its quests in `_ai/workspaces/<workspace>.yaml` (utils/aiWorkspace.ts; no list: every
 * quest). {@link checkQuests} compares the folders, the descriptors, the picks and the ignore block (C-1);
 * {@link applyQuestFix} applies a fix.
 *
 * vscode-free; git runs through an injectable runner.
 */

import * as fs from 'fs';
import * as path from 'path';
import { Document, isMap } from 'yaml';
import { commitRecordText, readRecordFile, readRecordText } from 'tom_aiom_ts_api';
import { QuestRecord } from 'tom_aiom_ts';

import { aiWorkspaceFile, readAiWorkspaceQuestList, writeAiWorkspaceQuests } from './aiWorkspace';
import { defaultGitRunner, type GitRunner } from './aiMergeDriverSetup';
import { QUEST_ID_PATTERN } from './questScaffold';
import { questFormatLeftovers } from './questFormat';
import { questFolderNames } from './questFolders';

/** `_ai/quest_repos/`: the descriptors of the repo-based quests. */
export const QUEST_DESCRIPTORS_FOLDER = 'quest_repos';

/** A descriptor's name: `<id>.quest.yaml`. */
export const QUEST_DESCRIPTOR_SUFFIX = '.quest.yaml';

/** The schema line a descriptor starts with (relative to `_ai/quest_repos/`). */
export const QUEST_DESCRIPTOR_SCHEMA_LINE = '# yaml-language-server: $schema=../../.tom/json-schema/ai/quest.schema.json';

/** The folder of the bare clones of the multi-quest repositories, below `_ai`. */
export const QUEST_REPOS_FOLDER = '.quest-repos';

/** The default branch of a single-quest repository. */
export const DEFAULT_QUEST_BRANCH = 'main';

/** The lines around the generated block of `_ai/.gitignore`. */
export const IGNORE_BLOCK_BEGIN = '# >>> QUEST MANAGEMENT: the folders of the repo-based quests (generated from _ai/quest_repos/; do not edit)';
export const IGNORE_BLOCK_END = '# <<< QUEST MANAGEMENT';

export type QuestType = 'folder' | 'repo' | 'multi';

export const QUEST_TYPES: readonly QuestType[] = ['folder', 'repo', 'multi'];

/** One quest: a folder quest, or a repo-based quest of its descriptor. */
export interface QuestEntry {
    id: string;
    type: QuestType;
    /** `repo`: the repository. */
    url?: string;
    /** `repo`: the branch (default `main`). */
    branch?: string;
    /** `multi`: the repository's name (its URL in {@link QuestRegistry.repos}). */
    repo?: string;
}

/** A multi-quest repository. */
export interface QuestRepoEntry {
    url: string;
}

export interface QuestRegistry {
    quests: QuestEntry[];
    /** The multi-quest repositories the descriptors name. */
    repos: Record<string, QuestRepoEntry>;
}

export interface QuestRegistryRead {
    /** `_ai/quest_repos/`. */
    folder: string;
    /** The folder quests and the valid descriptors (an invalid one is left out and named in `problems`). */
    registry: QuestRegistry;
    /** What is wrong with a descriptor, one line each. */
    problems: string[];
}

/** `_ai/quest_repos/`. */
export function questDescriptorsFolder(aiRoot: string): string {
    return path.join(aiRoot, QUEST_DESCRIPTORS_FOLDER);
}

/** `_ai/quest_repos/<id>.quest.yaml`. */
export function questDescriptorFile(aiRoot: string, id: string): string {
    return path.join(questDescriptorsFolder(aiRoot), `${id}${QUEST_DESCRIPTOR_SUFFIX}`);
}

/** `_ai/quests/<id>/`. */
export function questFolder(aiRoot: string, id: string): string {
    return path.join(aiRoot, 'quests', id);
}

/** `_ai/.quest-repos/<repo>.git`. */
export function questRepoBareClone(aiRoot: string, repo: string): string {
    return path.join(aiRoot, QUEST_REPOS_FOLDER, `${repo}.git`);
}

/** The branch a quest's checkout is on: its own (default `main`) for `repo`, `quest/<id>` for `multi`; none for `folder`. */
export function questBranch(entry: QuestEntry): string | undefined {
    if (entry.type === 'repo') { return entry.branch || DEFAULT_QUEST_BRANCH; }
    if (entry.type === 'multi') { return `quest/${entry.id}`; }
    return undefined;
}

/** The repository URL of a quest: `url` for `repo`, its repository's for `multi`. */
export function questRepoUrl(entry: QuestEntry, registry: QuestRegistry): string | undefined {
    if (entry.type === 'repo') { return entry.url; }
    if (entry.type === 'multi' && entry.repo) { return registry.repos[entry.repo]?.url; }
    return undefined;
}

export function isRepoBased(entry: QuestEntry): boolean {
    return entry.type !== 'folder';
}

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);

/** The ids of the descriptors in `_ai/quest_repos/`, sorted. */
export function questDescriptorIds(aiRoot: string): string[] {
    try {
        return fs.readdirSync(questDescriptorsFolder(aiRoot))
            .filter((f) => f.endsWith(QUEST_DESCRIPTOR_SUFFIX)).map((f) => f.slice(0, -QUEST_DESCRIPTOR_SUFFIX.length)).sort();
    } catch { return []; }
}

/** One descriptor: its entry and its multi-quest repository, or the problem. */
function readDescriptor(aiRoot: string, id: string): { entry: QuestEntry; repo?: { name: string; url: string } } | { problem: string } {
    const at = `${QUEST_DESCRIPTORS_FOLDER}/${id}${QUEST_DESCRIPTOR_SUFFIX}`;
    if (!QUEST_ID_PATTERN.test(id)) { return { problem: `${at}: the quest id may hold only letters, digits and _` }; }
    // Read through the API's records module; the checks below are the registry's own (a descriptor the
    // generated class refuses for another reason is still read, as before).
    const read = readRecordFile(questDescriptorFile(aiRoot, id), QuestRecord);
    const problem = read.problems[0];
    if (read.text === null) { return { problem: `${at}: ${problem?.message ?? 'not readable'}` }; }
    if (read.json === null && problem?.code === 'parse') { return { problem: `${at} does not parse: ${problem.message}` }; }
    const data = read.json;
    if (!data || typeof data !== 'object' || Array.isArray(data)) { return { problem: `${at} is not a mapping` }; }
    const e = data as Record<string, unknown>;
    if (e.type === 'repo') {
        const url = text(e.url);
        if (!url) { return { problem: `${at}: a repo quest needs its url` }; }
        const branch = text(e.branch);
        return { entry: { id, type: 'repo', url, ...(branch ? { branch } : {}) } };
    }
    if (e.type === 'multi') {
        const r = e.repo && typeof e.repo === 'object' && !Array.isArray(e.repo) ? e.repo as Record<string, unknown> : undefined;
        const name = text(r?.name);
        const url = text(r?.url);
        if (!name || !url) { return { problem: `${at}: a multi quest needs its repo (name and url)` }; }
        if (!QUEST_ID_PATTERN.test(name)) { return { problem: `${at}: the repository name \`${name}\` may hold only letters, digits and _` }; }
        return { entry: { id, type: 'multi', repo: name }, repo: { name, url } };
    }
    return { problem: `${at}: a descriptor is for a repo-based quest (type repo or multi), not \`${String(e.type)}\`` };
}

/**
 * The quests of the `_ai`: one entry per descriptor of `_ai/quest_repos/` (the repo-based quests, here or
 * not), and a folder quest for every folder under `_ai/quests/` that is no git checkout and has no descriptor.
 * A checkout without a descriptor (an untracked repo quest) is in neither: {@link checkQuests} flags it.
 */
export function readQuestRegistry(aiRoot: string): QuestRegistryRead {
    const registry: QuestRegistry = { quests: [], repos: {} };
    const problems: string[] = [];
    const described = new Set<string>();
    for (const id of questDescriptorIds(aiRoot)) {
        const r = readDescriptor(aiRoot, id);
        if ('problem' in r) { problems.push(r.problem); continue; }
        if (r.repo) {
            const known = registry.repos[r.repo.name];
            if (known && known.url !== r.repo.url) {
                problems.push(`${QUEST_DESCRIPTORS_FOLDER}/${id}${QUEST_DESCRIPTOR_SUFFIX}: the repository ${r.repo.name} is ${r.repo.url} here, ${known.url} in another descriptor`);
                continue;
            }
            registry.repos[r.repo.name] = { url: r.repo.url };
        }
        registry.quests.push(r.entry);
        described.add(id);
    }
    for (const id of questFolderIds(aiRoot)) {
        if (described.has(id) || isGitCheckout(questFolder(aiRoot, id))) { continue; }
        registry.quests.push({ id, type: 'folder' });
    }
    registry.quests.sort((a, b) => a.id.localeCompare(b.id));
    return { folder: questDescriptorsFolder(aiRoot), registry, problems };
}

/** One mapping as a YAML flow mapping (`{name: a, url: b}`), quoted where YAML needs it. */
function flowMap(value: Record<string, string>): string {
    const doc = new Document(value);
    if (isMap(doc.contents)) { doc.contents.flow = true; }
    return doc.toString({ lineWidth: 0 }).trim();
}

/**
 * The repositories a repo-based quest records (paths of the root's repos.yaml): its descriptor's `repositories:`,
 * else its checkout's `quest.yaml`'s; [] without either. A descriptor rewritten keeps them; a workspace clone
 * (utils/workspaceClone.ts) offers them.
 */
export function recordedQuestRepositories(aiRoot: string, id: string): string[] {
    for (const file of [questDescriptorFile(aiRoot, id), path.join(questFolder(aiRoot, id), 'quest.yaml')]) {
        const data = readRecordFile(file, QuestRecord).json as { repositories?: unknown } | null;
        if (data && Array.isArray(data.repositories)) { return data.repositories.filter((r): r is string => typeof r === 'string'); }
    }
    return [];
}

/** A repo-based quest's descriptor text. */
export function questDescriptorText(entry: QuestEntry, registry: QuestRegistry, repositories: readonly string[] = []): string {
    const lines = [QUEST_DESCRIPTOR_SCHEMA_LINE,
        `# The repo-based quest ${entry.id}: where it is cloned from (QUEST MANAGEMENT, @TOM MANAGEMENT; quests_and_processes.md).`,
        `type: ${entry.type}`];
    if (entry.type === 'repo') {
        lines.push(new Document({ url: entry.url ?? '' }).toString({ lineWidth: 0 }).trim());
        lines.push(`branch: ${entry.branch || DEFAULT_QUEST_BRANCH}`);
    } else if (entry.type === 'multi') {
        lines.push(`repo: ${flowMap({ name: entry.repo ?? '', url: entry.repo ? registry.repos[entry.repo]?.url ?? '' : '' })}`);
    }
    lines.push(repositories.length ? `repositories:\n${repositories.map((r) => `  - ${r}`).join('\n')}` : 'repositories: []');
    return `${lines.join('\n')}\n`;
}

/**
 * Write the registry: the descriptor of every repo-based quest (a changed one rewritten, its `repositories:`
 * kept), the descriptors of repo-based quests no longer in it deleted. Folder quests are their folders: nothing
 * to write. Answers the descriptors written or deleted, `_ai`-relative.
 */
export function writeQuestRegistry(aiRoot: string, registry: QuestRegistry): string[] {
    const changed: string[] = [];
    const keep = new Set<string>();
    for (const q of registry.quests.filter(isRepoBased)) {
        keep.add(q.id);
        const file = questDescriptorFile(aiRoot, q.id);
        const text = questDescriptorText(q, registry, recordedQuestRepositories(aiRoot, q.id));
        const before = readRecordFile(file, QuestRecord);
        if (before.text === text) { continue; }
        // The generated text as a whole, checked with the record class, through the API's atomic write and read-back.
        const after = readRecordText(file, text, QuestRecord);
        if (after.problems.length) { throw new Error(`${QUEST_DESCRIPTORS_FOLDER}/${q.id}${QUEST_DESCRIPTOR_SUFFIX}: ${after.problems[0].pointer || '/'}: ${after.problems[0].message}`); }
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const written = commitRecordText(file, before.text, text, before.json, after.json);
        if (!written.ok) { throw new Error(written.error ?? `${file} was not written`); }
        changed.push(`${QUEST_DESCRIPTORS_FOLDER}/${q.id}${QUEST_DESCRIPTOR_SUFFIX}`);
    }
    for (const id of questDescriptorIds(aiRoot)) {
        if (keep.has(id)) { continue; }
        fs.rmSync(questDescriptorFile(aiRoot, id), { force: true });
        changed.push(`${QUEST_DESCRIPTORS_FOLDER}/${id}${QUEST_DESCRIPTOR_SUFFIX}`);
    }
    return changed;
}

// ---------------------------------------------------------------------------
// The generated block of _ai/.gitignore
// ---------------------------------------------------------------------------

/**
 * The lines the generated block holds: the folder of the bare clones (`.quest-repos/`) when there is a
 * multi-quest repository, then the folder of every repo-based quest, by id.
 */
export function ignoreBlockLines(registry: QuestRegistry): string[] {
    const quests = registry.quests.filter(isRepoBased).map((q) => `quests/${q.id}/`).sort();
    return Object.keys(registry.repos).length ? [`${QUEST_REPOS_FOLDER}/`, ...quests] : quests;
}

/** Where the generated block begins; -1 without one. */
function blockBegin(lines: readonly string[]): number {
    return lines.indexOf(IGNORE_BLOCK_BEGIN);
}

/** The lines of the generated block in a `.gitignore` text; undefined without one. */
export function readIgnoreBlock(gitignore: string): string[] | undefined {
    const lines = gitignore.replace(/\r\n?/g, '\n').split('\n');
    const begin = blockBegin(lines);
    if (begin < 0) { return undefined; }
    const end = lines.indexOf(IGNORE_BLOCK_END, begin + 1);
    return lines.slice(begin + 1, end < 0 ? lines.length : end).filter((l) => l.trim() !== '');
}

/** The `.gitignore` text with the generated block holding `blockLines` (removed when there are none). */
export function withIgnoreBlock(gitignore: string, blockLines: readonly string[]): string {
    const lines = gitignore.replace(/\r\n?/g, '\n').split('\n');
    const begin = blockBegin(lines);
    let rest = lines;
    let at = -1;
    if (begin >= 0) {
        const endIdx = lines.indexOf(IGNORE_BLOCK_END, begin + 1);
        const end = endIdx < 0 ? lines.length - 1 : endIdx;
        rest = [...lines.slice(0, begin), ...lines.slice(end + 1)];
        at = begin;
    }
    const block = blockLines.length ? [IGNORE_BLOCK_BEGIN, ...blockLines, IGNORE_BLOCK_END] : [];
    if (at < 0) {
        while (rest.length && rest[rest.length - 1] === '') { rest.pop(); }
        if (!block.length) { return rest.length ? `${rest.join('\n')}\n` : ''; }
        return `${[...rest, ...(rest.length ? [''] : []), ...block].join('\n')}\n`;
    }
    const out = [...rest.slice(0, at), ...block, ...rest.slice(at)];
    while (out.length && out[out.length - 1] === '') { out.pop(); }
    return out.length ? `${out.join('\n')}\n` : '';
}

/** Rewrite the generated block of `_ai/.gitignore` from the registry; answers whether the file changed. */
export function syncIgnoreBlock(aiRoot: string, registry: QuestRegistry): boolean {
    const file = path.join(aiRoot, '.gitignore');
    let before = '';
    try { before = fs.readFileSync(file, 'utf8'); } catch { /* none yet */ }
    const after = withIgnoreBlock(before, ignoreBlockLines(registry));
    if (after === before) { return false; }
    fs.writeFileSync(file, after, 'utf8');
    return true;
}

// ---------------------------------------------------------------------------
// The picks of a workspace
// ---------------------------------------------------------------------------

export interface QuestPicks {
    file: string;
    /** The workspace keeps a list; without one it has every quest. */
    listed: boolean;
    /** The listed ids (every quest's without a list). */
    picked: string[];
    error?: string;
}

/** The workspace's picks: its list, else every quest of `allIds`. */
export function readQuestPicks(aiRoot: string, workspace: string, allIds: readonly string[]): QuestPicks {
    const file = aiWorkspaceFile(aiRoot, workspace);
    const read = readAiWorkspaceQuestList(file);
    if (read.quests) { return { file, listed: true, picked: read.quests, ...(read.error ? { error: read.error } : {}) }; }
    return { file, listed: false, picked: [...allIds], ...(read.error ? { error: read.error } : {}) };
}

/**
 * Pick or unpick `ids` for the workspace. Without a list the workspace has every quest of `allIds`: the list
 * is created from them first. Answers the new list.
 */
export function setQuestsPicked(aiRoot: string, workspace: string, allIds: readonly string[], ids: readonly string[], picked: boolean): string[] {
    const current = readQuestPicks(aiRoot, workspace, allIds);
    let list = [...current.picked];
    if (picked) {
        for (const id of ids) { if (!list.includes(id)) { list.push(id); } }
    } else {
        const drop = new Set(ids);
        list = list.filter((id) => !drop.has(id));
    }
    writeAiWorkspaceQuests(aiRoot, workspace, list);
    return list;
}

/** Remove the workspace's list: it has every quest again. */
export function pickAllQuests(aiRoot: string, workspace: string): void {
    writeAiWorkspaceQuests(aiRoot, workspace, undefined);
}

// ---------------------------------------------------------------------------
// The state of a quest on this machine
// ---------------------------------------------------------------------------

export type QuestStateKind =
    /** A folder quest whose folder is here. */
    | 'here'
    /** The folder (or checkout) is not on this machine. */
    | 'missing'
    /** A repo-based quest whose folder is no git checkout. */
    | 'notACheckout'
    | 'clean'
    | 'uncommitted'
    /** git could not tell. */
    | 'unknown';

export interface QuestState {
    kind: QuestStateKind;
    /** The branch checked out (repo-based). */
    branch?: string;
    /** Its upstream, when it has one. */
    upstream?: string;
    ahead?: number;
    behind?: number;
    /** `origin`'s URL (repo-based). */
    url?: string;
    error?: string;
}

/** Whether `dir` is a git checkout (a `.git` folder, or a worktree's `.git` file). */
export function isGitCheckout(dir: string): boolean {
    return fs.existsSync(path.join(dir, '.git'));
}

/** The quest's state here. Repo-based: from `git status --porcelain=v2 --branch` and `origin`'s configured URL (no fetch). */
export function questState(aiRoot: string, entry: QuestEntry, git: GitRunner = defaultGitRunner): QuestState {
    const dir = questFolder(aiRoot, entry.id);
    if (!fs.existsSync(dir)) { return { kind: 'missing' }; }
    if (!isRepoBased(entry)) { return { kind: 'here' }; }
    if (!isGitCheckout(dir)) { return { kind: 'notACheckout' }; }
    let status: string;
    try { status = git(['status', '--porcelain=v2', '--branch'], dir); } catch (e) {
        return { kind: 'unknown', error: e instanceof Error ? e.message.split('\n')[0] : String(e) };
    }
    const state: QuestState = { kind: 'clean' };
    for (const line of status.split('\n')) {
        if (line.startsWith('# branch.head ')) { const b = line.slice('# branch.head '.length).trim(); if (b !== '(detached)') { state.branch = b; } continue; }
        if (line.startsWith('# branch.upstream ')) { state.upstream = line.slice('# branch.upstream '.length).trim(); continue; }
        const ab = /^# branch\.ab \+(\d+) -(\d+)/.exec(line);
        if (ab) { state.ahead = Number(ab[1]); state.behind = Number(ab[2]); continue; }
        if (line.trim() && !line.startsWith('#')) { state.kind = 'uncommitted'; }
    }
    // As configured: `git remote get-url` would apply `url.<base>.insteadOf` and differ from the entry.
    try { state.url = git(['config', '--get', 'remote.origin.url'], dir).trim() || undefined; } catch { /* no origin */ }
    return state;
}

/** The entries at the top of a quest's folder, sorted, a folder with a trailing `/`; `.git` left out. */
export function questTopLevelEntries(aiRoot: string, id: string): string[] {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(questFolder(aiRoot, id), { withFileTypes: true }); } catch { return []; }
    return entries.filter((e) => e.name !== '.git').map((e) => (e.isDirectory() ? `${e.name}/` : e.name)).sort((a, b) => a.localeCompare(b));
}

/** The quest folders under `_ai/quests/` (hidden folders left out), sorted. */
export function questFolderIds(aiRoot: string): string[] {
    return questFolderNames(path.join(aiRoot, 'quests'));
}

// ---------------------------------------------------------------------------
// Check and fix (C-1)
// ---------------------------------------------------------------------------

export type QuestFindingKind =
    /** A descriptor of `_ai/quest_repos/` is wrong. */
    | 'registryProblem'
    /** An untracked repo quest: a checkout in `_ai/quests/<id>/` without a descriptor. */
    | 'unregisteredCheckout'
    /** A repo-based quest whose checkout is missing here. */
    | 'missingCheckout'
    /** A picked id that is no quest. */
    | 'unknownPick'
    /** The generated ignore block is missing or stale. */
    | 'ignoreBlock'
    /** A repo-based quest's checkout on another branch or URL than its descriptor (or no checkout at all). */
    | 'wrongCheckout'
    /** A quest folder with files at the places format version 11 moves them from (utils/questFormat.ts). */
    | 'oldFormat';

export type QuestFix =
    | 'removeEntry' | 'dropPick' | 'rewriteIgnore'
    // The fixes that run git or the format migration (utils/questCheckFixes.ts):
    | 'registerRepo' | 'registerMulti' | 'deleteFolder' | 'setUpCheckout' | 'switchCheckout' | 'updateEntry' | 'migrateFormat';

export const QUEST_FIX_LABELS: Readonly<Record<QuestFix, string>> = {
    removeEntry: 'Delete the descriptor',
    dropPick: 'Drop the pick',
    rewriteIgnore: 'Rewrite the ignore block',
    registerRepo: 'Create the descriptor (single-quest repo)',
    registerMulti: 'Create the descriptor (multi-quest repo)',
    deleteFolder: 'Delete the folder…',
    setUpCheckout: 'Check it out here',
    switchCheckout: 'Switch the checkout to the descriptor',
    updateEntry: 'Update the descriptor to the checkout',
    migrateFormat: 'Migrate to format version 11…',
};

/** The fixes {@link applyQuestFix} does not apply: they run git or the format migration (utils/questCheckFixes.ts). */
export const GIT_QUEST_FIXES: ReadonlySet<QuestFix> = new Set<QuestFix>(['registerRepo', 'registerMulti', 'deleteFolder', 'setUpCheckout', 'switchCheckout', 'updateEntry', 'migrateFormat']);

/** What a folder that is a git checkout is, as far as a descriptor could describe it. */
export type CheckoutIdentity =
    | { kind: 'repo'; url?: string; branch?: string }
    | { kind: 'multi'; repo: string; url?: string; branch?: string }
    | { kind: 'other'; why: string };

/**
 * Identify a checkout in `quests/<id>/`: a worktree of a bare clone `_ai/.quest-repos/<repo>.git` (multi),
 * another worktree (other), or a clone (repo) — with its origin URL as configured and its branch.
 */
export function identifyCheckout(aiRoot: string, id: string, git: GitRunner = defaultGitRunner): CheckoutIdentity {
    const dir = questFolder(aiRoot, id);
    const dotGit = path.join(dir, '.git');
    const run = (args: string[], cwd: string): string | undefined => { try { return git(args, cwd).trim() || undefined; } catch { return undefined; } };
    const branch = run(['symbolic-ref', '--short', '-q', 'HEAD'], dir);
    let stat: fs.Stats;
    try { stat = fs.statSync(dotGit); } catch { return { kind: 'other', why: 'no .git' }; }
    if (stat.isFile()) {
        const gitdir = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotGit, 'utf8'))?.[1]?.trim() ?? '';
        const reposRoot = path.join(aiRoot, QUEST_REPOS_FOLDER) + path.sep;
        const abs = path.resolve(dir, gitdir);
        const m = abs.startsWith(reposRoot) ? /^([A-Za-z0-9_]+)\.git[\\/]worktrees[\\/]/.exec(abs.slice(reposRoot.length)) : null;
        if (!m) { return { kind: 'other', why: `a worktree of ${gitdir || 'an unknown repository'}, not of a bare clone in ${QUEST_REPOS_FOLDER}/` }; }
        return { kind: 'multi', repo: m[1], ...(branch ? { branch } : {}), ...(run(['config', '--get', 'remote.origin.url'], questRepoBareClone(aiRoot, m[1])) ? { url: run(['config', '--get', 'remote.origin.url'], questRepoBareClone(aiRoot, m[1])) } : {}) };
    }
    const url = run(['config', '--get', 'remote.origin.url'], dir);
    return { kind: 'repo', ...(url ? { url } : {}), ...(branch ? { branch } : {}) };
}

export interface QuestFinding {
    kind: QuestFindingKind;
    quest?: string;
    message: string;
    fixes: QuestFix[];
}

/** The untracked repo quests: the checkouts in `_ai/quests/` without a descriptor, sorted. */
export function untrackedRepoQuestIds(aiRoot: string, read: QuestRegistryRead = readQuestRegistry(aiRoot)): string[] {
    const ids = new Set(read.registry.quests.map((q) => q.id));
    return questFolderIds(aiRoot).filter((f) => !ids.has(f) && isGitCheckout(questFolder(aiRoot, f)));
}

/**
 * Compare the quest folders with the descriptors of `_ai/quest_repos/`, the workspace's picks (when
 * `workspace` is given), the generated ignore block, the git state of the checkouts (`git`: local commands
 * only, no fetch) and the format of the quest folders. Every finding with its fixes; those of
 * {@link GIT_QUEST_FIXES} are applied by utils/questCheckFixes.ts.
 */
export function checkQuests(aiRoot: string, workspace?: string, git: GitRunner = defaultGitRunner): QuestFinding[] {
    const findings: QuestFinding[] = [];
    const read = readQuestRegistry(aiRoot);
    const folders = questFolderIds(aiRoot);
    const ids = new Set(read.registry.quests.map((q) => q.id));
    for (const p of read.problems) { findings.push({ kind: 'registryProblem', message: p, fixes: [] }); }
    const writable = read.problems.length === 0;

    for (const f of untrackedRepoQuestIds(aiRoot, read)) {
        const ident = identifyCheckout(aiRoot, f, git);
        let what: string;
        const fixes: QuestFix[] = [];
        if (ident.kind === 'repo') {
            what = `a clone of ${ident.url ?? 'a repository without origin'}${ident.branch ? `, branch ${ident.branch}` : ', no branch checked out'}`;
            if (writable && ident.url && ident.branch) { fixes.push('registerRepo'); }
        } else if (ident.kind === 'multi') {
            const known = read.registry.repos[ident.repo];
            what = `a worktree of ${QUEST_REPOS_FOLDER}/${ident.repo}.git${ident.branch ? `, branch ${ident.branch}` : ''}`;
            if (writable && ident.branch === `quest/${f}` && ident.url && (!known || known.url === ident.url)) { fixes.push('registerMulti'); }
            if (ident.branch !== `quest/${f}`) { what += ` (not quest/${f}: write its descriptor by hand)`; }
            if (known && ident.url && known.url !== ident.url) { what += ` (its origin is not ${known.url}, the URL the descriptors have for ${ident.repo})`; }
        } else {
            what = ident.why;
        }
        fixes.push('deleteFolder');
        findings.push({ kind: 'unregisteredCheckout', quest: f, message: `untracked repo quest: quests/${f}/ is ${what}, and has no descriptor ${QUEST_DESCRIPTORS_FOLDER}/${f}${QUEST_DESCRIPTOR_SUFFIX}`, fixes });
    }
    for (const q of read.registry.quests.filter(isRepoBased)) {
        if (fs.existsSync(questFolder(aiRoot, q.id))) { continue; }
        findings.push({ kind: 'missingCheckout', quest: q.id, message: `the ${q.type === 'repo' ? 'single-quest' : 'multi-quest'} repo quest ${q.id} is not checked out on this machine`, fixes: writable ? ['setUpCheckout', 'removeEntry'] : ['setUpCheckout'] });
    }
    for (const q of read.registry.quests.filter(isRepoBased)) {
        if (!fs.existsSync(questFolder(aiRoot, q.id))) { continue; }
        const state = questState(aiRoot, q, git);
        const wantBranch = questBranch(q);
        const wantUrl = questRepoUrl(q, read.registry);
        if (state.kind === 'notACheckout') {
            findings.push({ kind: 'wrongCheckout', quest: q.id, message: `quests/${q.id}/ is no git checkout, but its descriptor has it as a ${q.type === 'repo' ? 'single-quest' : 'multi-quest'} repo quest`, fixes: [] });
            continue;
        }
        if (state.kind === 'unknown') { continue; }
        const wrong: string[] = [];
        if (state.branch !== wantBranch) { wrong.push(`branch ${state.branch ?? '(none: a detached HEAD)'}, not ${wantBranch}`); }
        if (wantUrl && state.url !== wantUrl) { wrong.push(`origin ${state.url ?? '(none)'}, not ${wantUrl}`); }
        if (!wrong.length) { continue; }
        // A multi-quest quest's branch is fixed (quest/<id>); its URL is the repository's, shared by its quests.
        const branchWrong = state.branch !== wantBranch;
        const fixes: QuestFix[] = ['switchCheckout'];
        if (writable && (q.type === 'repo' ? !!state.branch && !!state.url : !branchWrong && !!state.url)) { fixes.push('updateEntry'); }
        findings.push({ kind: 'wrongCheckout', quest: q.id, message: `quests/${q.id}/ is on ${wrong.join(' and ')}`, fixes });
    }
    for (const id of folders) {
        const leftovers = questFormatLeftovers(aiRoot, id);
        if (leftovers.length) {
            findings.push({ kind: 'oldFormat', quest: id, message: `quests/${id}/ is not in format version 11: ${leftovers.join('; ')}`, fixes: ['migrateFormat'] });
        }
    }
    if (workspace) {
        const list = readAiWorkspaceQuestList(aiWorkspaceFile(aiRoot, workspace)).quests;
        const known = new Set([...ids, ...folders]);
        for (const id of list ?? []) {
            if (!known.has(id)) { findings.push({ kind: 'unknownPick', quest: id, message: `the workspace ${workspace} picks ${id}, which is no quest`, fixes: ['dropPick'] }); }
        }
    }
    if (writable) {
        let gitignore = '';
        try { gitignore = fs.readFileSync(path.join(aiRoot, '.gitignore'), 'utf8'); } catch { /* none */ }
        const expected = ignoreBlockLines(read.registry);
        const actual = readIgnoreBlock(gitignore) ?? [];
        if (expected.join('\n') !== actual.join('\n')) {
            const missing = expected.filter((l) => !actual.includes(l));
            const stale = actual.filter((l) => !expected.includes(l));
            const parts = [missing.length ? `missing ${missing.join(', ')}` : '', stale.length ? `stale ${stale.join(', ')}` : ''].filter(Boolean);
            findings.push({ kind: 'ignoreBlock', message: `the generated block of _ai/.gitignore is out of date (${parts.join('; ') || 'order'})`, fixes: ['rewriteIgnore'] });
        }
    }
    return findings;
}

/**
 * Why `id` cannot become a new quest (a descriptor has problems, or the id is a quest already); undefined
 * when it can. Checked before any git step, so a refused action changes nothing.
 */
export function questRegistrationProblem(aiRoot: string, id: string): string | undefined {
    const read = readQuestRegistry(aiRoot);
    if (read.problems.length) { return `a quest descriptor has problems; fix them first: ${read.problems[0]}`; }
    if (read.registry.quests.some((q) => q.id === id)) { return `${id} is a quest already.`; }
    return undefined;
}

/**
 * Register a quest whose folder (or checkout) exists: a repo-based quest's descriptor (and, for a new
 * multi-quest repository, its URL), the generated ignore block, and the pick of `workspace` when it keeps a
 * list. A folder quest is its folder: only the pick. Answers what was done.
 */
export function registerQuest(aiRoot: string, entry: QuestEntry, workspace?: string, repo?: { name: string; url: string }): string[] {
    const read = readQuestRegistry(aiRoot);
    if (read.problems.length) { throw new Error(`a quest descriptor has problems; fix them first: ${read.problems[0]}`); }
    const registry: QuestRegistry = {
        quests: [...read.registry.quests.filter((q) => q.id !== entry.id), entry],
        repos: { ...read.registry.repos, ...(repo ? { [repo.name]: { url: repo.url } } : {}) },
    };
    const done: string[] = [];
    if (isRepoBased(entry)) {
        writeQuestRegistry(aiRoot, registry);
        done.push(`Wrote its descriptor _ai/${QUEST_DESCRIPTORS_FOLDER}/${entry.id}${QUEST_DESCRIPTOR_SUFFIX} (${entry.type}).`);
    }
    if (syncIgnoreBlock(aiRoot, registry)) { done.push('Rewrote the generated block of _ai/.gitignore.'); }
    if (workspace) {
        const picks = readAiWorkspaceQuestList(aiWorkspaceFile(aiRoot, workspace));
        if (picks.quests && !picks.quests.includes(entry.id)) {
            writeAiWorkspaceQuests(aiRoot, workspace, [...picks.quests, entry.id]);
            done.push(`Picked it for ${workspace}.`);
        }
    }
    return done;
}

/**
 * A folder quest just created (@T: Create New Quest): picked by `workspace` when it keeps a pick list (the
 * folder itself is the quest). Answers what was done (undefined: nothing to do).
 */
export function registerNewFolderQuest(aiRoot: string, id: string, workspace?: string): string | undefined {
    if (!workspace) { return undefined; }
    const picks = readAiWorkspaceQuestList(aiWorkspaceFile(aiRoot, workspace));
    if (picks.quests && !picks.quests.includes(id)) {
        writeAiWorkspaceQuests(aiRoot, workspace, [...picks.quests, id]);
        return `Picked it for ${workspace}.`;
    }
    return undefined;
}

/** Apply one fix of a finding; answers what was done. */
export function applyQuestFix(aiRoot: string, finding: Pick<QuestFinding, 'kind' | 'quest'>, fix: QuestFix, workspace?: string): string {
    if (GIT_QUEST_FIXES.has(fix)) { throw new Error(`${QUEST_FIX_LABELS[fix]} runs git: applyQuestGitFix (utils/questCheckFixes.ts) applies it`); }
    switch (fix) {
        case 'removeEntry': {
            if (!finding.quest) { throw new Error('no quest named'); }
            const read = readQuestRegistry(aiRoot);
            if (read.problems.length) { throw new Error(`a quest descriptor has problems; fix them first: ${read.problems[0]}`); }
            const registry = { ...read.registry, quests: read.registry.quests.filter((q) => q.id !== finding.quest) };
            writeQuestRegistry(aiRoot, registry);
            syncIgnoreBlock(aiRoot, registry);
            return `Deleted the descriptor of ${finding.quest} (_ai/${QUEST_DESCRIPTORS_FOLDER}/${finding.quest}${QUEST_DESCRIPTOR_SUFFIX}).`;
        }
        case 'dropPick': {
            if (!finding.quest || !workspace) { throw new Error('no quest or workspace named'); }
            const list = readAiWorkspaceQuestList(aiWorkspaceFile(aiRoot, workspace)).quests ?? [];
            writeAiWorkspaceQuests(aiRoot, workspace, list.filter((q) => q !== finding.quest));
            return `Dropped ${finding.quest} from the picks of ${workspace}.`;
        }
        case 'rewriteIgnore': {
            const read = readQuestRegistry(aiRoot);
            if (read.problems.length) { throw new Error(`a quest descriptor has problems; fix them first: ${read.problems[0]}`); }
            return syncIgnoreBlock(aiRoot, read.registry) ? 'Rewrote the generated block of _ai/.gitignore.' : 'The generated block of _ai/.gitignore was up to date.';
        }
        default:
            throw new Error(`Unknown fix: ${String(fix)}`);
    }
}
