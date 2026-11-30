/**
 * The quests of an `_ai` and their setup: `_ai/quests.yaml` (QUEST
 * MANAGEMENT, `_ai/quests/al_the_bear/ai_format_migration.md` § 3.4, § 4).
 *
 *     # yaml-language-server: $schema=../.tom/json-schema/ai/quests.schema.json
 *     quests:
 *       - {id: al_the_bear, type: folder}
 *       - {id: tom_secrets_manager, type: repo, url: git@github.com:al-the-bear/quest_tsm.git, branch: main}
 *       - {id: webwork, type: multi, repo: quests}
 *     repos:
 *       quests: {url: git@github.com:al-the-bear/tom_quests.git}
 *
 * Every quest of the `_ai`, folder quests included, so a stray folder can be
 * told from a registered quest. The three types:
 *
 * | Type     | `_ai/quests/<id>/` is                                   | Tracked in            |
 * | -------- | ------------------------------------------------------- | --------------------- |
 * | `folder` | a folder of `_ai`                                       | `_ai`                 |
 * | `repo`   | a clone of `url`, branch `branch` (default `main`)      | that repository       |
 * | `multi`  | a worktree of the bare clone `_ai/.quest-repos/<repo>.git`, branch `quest/<id>` | that branch |
 *
 * The folders of the repo-based quests (and `.quest-repos/`, the bare clones)
 * are kept out of `_ai` by a generated block of `_ai/.gitignore`
 * ({@link ignoreBlockLines}). A workspace picks its
 * quests in `_ai/workspaces/<workspace>.yaml` (utils/aiWorkspace.ts; no list:
 * every quest). {@link checkQuests} compares the folders, the registry, the
 * picks and the ignore block (C-1); {@link applyQuestFix} applies a fix.
 *
 * vscode-free; git runs through an injectable runner.
 */

import * as fs from 'fs';
import * as path from 'path';
import { Document, isMap, parseDocument } from 'yaml';

import { aiWorkspaceFile, readAiWorkspaceQuestList, writeAiWorkspaceQuests } from './aiWorkspace';
import { defaultGitRunner, type GitRunner } from './aiMergeDriverSetup';
import { QUEST_ID_PATTERN } from './questScaffold';
import { questFormatLeftovers } from './questFormat';

/** `_ai/quests.yaml`. */
export const QUESTS_FILE = 'quests.yaml';

/** The schema line the file starts with (relative to `_ai/`). */
export const QUESTS_SCHEMA_LINE = '# yaml-language-server: $schema=../.tom/json-schema/ai/quests.schema.json';

/** The folder of the bare clones of the multi-quest repositories, below `_ai`. */
export const QUEST_REPOS_FOLDER = '.quest-repos';

/** The default branch of a single-quest repository. */
export const DEFAULT_QUEST_BRANCH = 'main';

/** The lines around the generated block of `_ai/.gitignore`. */
export const IGNORE_BLOCK_BEGIN = '# >>> QUEST MANAGEMENT: the folders of the repo-based quests (generated from quests.yaml; do not edit)';
export const IGNORE_BLOCK_END = '# <<< QUEST MANAGEMENT';

export type QuestType = 'folder' | 'repo' | 'multi';

export const QUEST_TYPES: readonly QuestType[] = ['folder', 'repo', 'multi'];

/** One quest of `quests.yaml`. */
export interface QuestEntry {
    id: string;
    type: QuestType;
    /** `repo`: the repository. */
    url?: string;
    /** `repo`: the branch (default `main`). */
    branch?: string;
    /** `multi`: the repository's name in `repos`. */
    repo?: string;
}

/** A multi-quest repository. */
export interface QuestRepoEntry {
    url: string;
}

export interface QuestRegistry {
    quests: QuestEntry[];
    repos: Record<string, QuestRepoEntry>;
}

export interface QuestRegistryRead {
    file: string;
    exists: boolean;
    /** The valid entries (an invalid one is left out and named in `problems`). */
    registry: QuestRegistry;
    /** What is wrong with the file, one line each; a file that does not parse has one. */
    problems: string[];
}

/** `_ai/quests.yaml`. */
export function questsFile(aiRoot: string): string {
    return path.join(aiRoot, QUESTS_FILE);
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

const emptyRegistry = (): QuestRegistry => ({ quests: [], repos: {} });

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);

/** Read and check `_ai/quests.yaml`. */
export function readQuestRegistry(aiRoot: string): QuestRegistryRead {
    const file = questsFile(aiRoot);
    let raw: string;
    try { raw = fs.readFileSync(file, 'utf8'); } catch { return { file, exists: false, registry: emptyRegistry(), problems: [] }; }
    const doc = parseDocument(raw);
    if (doc.errors.length) { return { file, exists: true, registry: emptyRegistry(), problems: [`quests.yaml does not parse: ${doc.errors[0].message}`] }; }
    const data = doc.toJS() as unknown;
    if (data === null || data === undefined) { return { file, exists: true, registry: emptyRegistry(), problems: [] }; }
    if (typeof data !== 'object' || Array.isArray(data)) { return { file, exists: true, registry: emptyRegistry(), problems: ['quests.yaml is not a mapping'] }; }
    const obj = data as Record<string, unknown>;
    const problems: string[] = [];
    const registry = emptyRegistry();

    const repos = obj.repos;
    if (repos !== undefined && repos !== null) {
        if (typeof repos !== 'object' || Array.isArray(repos)) {
            problems.push('`repos` is not a mapping');
        } else {
            for (const [name, value] of Object.entries(repos as Record<string, unknown>)) {
                const url = value && typeof value === 'object' && !Array.isArray(value) ? text((value as Record<string, unknown>).url) : undefined;
                if (!QUEST_ID_PATTERN.test(name)) { problems.push(`repository \`${name}\`: the name may hold only letters, digits and _`); continue; }
                if (!url) { problems.push(`repository \`${name}\`: no url`); continue; }
                registry.repos[name] = { url };
            }
        }
    }

    const quests = obj.quests;
    if (quests !== undefined && quests !== null && !Array.isArray(quests)) {
        problems.push('`quests` is not a list');
    } else {
        const seen = new Set<string>();
        for (const [i, value] of (Array.isArray(quests) ? quests : []).entries()) {
            const at = `quest ${i + 1}`;
            if (!value || typeof value !== 'object' || Array.isArray(value)) { problems.push(`${at}: not a mapping`); continue; }
            const e = value as Record<string, unknown>;
            const id = text(e.id);
            if (!id) { problems.push(`${at}: no id`); continue; }
            if (!QUEST_ID_PATTERN.test(id)) { problems.push(`quest \`${id}\`: the id may hold only letters, digits and _`); continue; }
            if (seen.has(id)) { problems.push(`quest \`${id}\`: listed twice`); continue; }
            const type = e.type;
            if (type !== 'folder' && type !== 'repo' && type !== 'multi') { problems.push(`quest \`${id}\`: unknown type \`${String(type)}\` (folder, repo or multi)`); continue; }
            if (type === 'repo') {
                const url = text(e.url);
                if (!url) { problems.push(`quest \`${id}\`: a repo quest needs its url`); continue; }
                const branch = text(e.branch);
                registry.quests.push({ id, type, url, ...(branch ? { branch } : {}) });
            } else if (type === 'multi') {
                const repo = text(e.repo);
                if (!repo) { problems.push(`quest \`${id}\`: a multi quest needs its repo`); continue; }
                if (!registry.repos[repo]) { problems.push(`quest \`${id}\`: repository \`${repo}\` is not in repos`); continue; }
                registry.quests.push({ id, type, repo });
            } else {
                registry.quests.push({ id, type });
            }
            seen.add(id);
        }
    }
    return { file, exists: true, registry, problems };
}

/** One mapping as a YAML flow mapping (`{id: a, type: folder}`), quoted where YAML needs it. */
function flowMap(value: Record<string, string>): string {
    const doc = new Document(value);
    if (isMap(doc.contents)) { doc.contents.flow = true; }
    return doc.toString({ lineWidth: 0 }).trim();
}

/** The file's text: the schema line, then the quests by id, one flow mapping each, then the repositories by name. */
export function questRegistryText(registry: QuestRegistry): string {
    const lines = [QUESTS_SCHEMA_LINE, '# Every quest of this _ai with its type and setup (QUEST MANAGEMENT, @TOM INFO).'];
    const quests = [...registry.quests].sort((a, b) => a.id.localeCompare(b.id));
    if (quests.length === 0) {
        lines.push('quests: []');
    } else {
        lines.push('quests:');
        for (const q of quests) {
            const m: Record<string, string> = { id: q.id, type: q.type };
            if (q.type === 'repo') { m.url = q.url ?? ''; m.branch = q.branch || DEFAULT_QUEST_BRANCH; }
            if (q.type === 'multi') { m.repo = q.repo ?? ''; }
            lines.push(`  - ${flowMap(m)}`);
        }
    }
    const repoNames = Object.keys(registry.repos).sort();
    if (repoNames.length) {
        lines.push('repos:                       # multi-quest repositories; a quest\'s branch is quest/<id>');
        for (const name of repoNames) { lines.push(`  ${name}: ${flowMap({ url: registry.repos[name].url })}`); }
    }
    return `${lines.join('\n')}\n`;
}

/** Write `_ai/quests.yaml`. */
export function writeQuestRegistry(aiRoot: string, registry: QuestRegistry): string {
    const file = questsFile(aiRoot);
    fs.writeFileSync(file, questRegistryText(registry), 'utf8');
    return file;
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

/** The lines of the generated block in a `.gitignore` text; undefined without one. */
export function readIgnoreBlock(gitignore: string): string[] | undefined {
    const lines = gitignore.replace(/\r\n?/g, '\n').split('\n');
    const begin = lines.indexOf(IGNORE_BLOCK_BEGIN);
    if (begin < 0) { return undefined; }
    const end = lines.indexOf(IGNORE_BLOCK_END, begin + 1);
    return lines.slice(begin + 1, end < 0 ? lines.length : end).filter((l) => l.trim() !== '');
}

/** The `.gitignore` text with the generated block holding `blockLines` (removed when there are none). */
export function withIgnoreBlock(gitignore: string, blockLines: readonly string[]): string {
    const lines = gitignore.replace(/\r\n?/g, '\n').split('\n');
    const begin = lines.indexOf(IGNORE_BLOCK_BEGIN);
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
    try {
        return fs.readdirSync(path.join(aiRoot, 'quests'), { withFileTypes: true })
            .filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => d.name).sort();
    } catch { return []; }
}

// ---------------------------------------------------------------------------
// Check and fix (C-1)
// ---------------------------------------------------------------------------

export type QuestFindingKind =
    /** `quests.yaml` is missing. */
    | 'noRegistry'
    /** A line of `quests.yaml` is wrong. */
    | 'registryProblem'
    /** A folder in `_ai/quests/` with no entry. */
    | 'unregistered'
    /** The same, but the folder is a clone or worktree. */
    | 'unregisteredCheckout'
    /** A folder quest whose folder is missing here. */
    | 'missingFolder'
    /** A repo-based quest whose checkout is missing here. */
    | 'missingCheckout'
    /** A picked id that is no quest. */
    | 'unknownPick'
    /** The generated ignore block is missing or stale. */
    | 'ignoreBlock'
    /** A repo-based quest's checkout on another branch or URL than its entry (or no checkout at all). */
    | 'wrongCheckout'
    /** A quest folder with files at the places format version 11 moves them from (utils/questFormat.ts). */
    | 'oldFormat';

export type QuestFix =
    | 'registerFolder' | 'registerAllFolders' | 'removeEntry' | 'dropPick' | 'rewriteIgnore'
    // The fixes that run git or the format migration (utils/questCheckFixes.ts):
    | 'registerRepo' | 'registerMulti' | 'deleteFolder' | 'setUpCheckout' | 'switchCheckout' | 'updateEntry' | 'migrateFormat';

export const QUEST_FIX_LABELS: Readonly<Record<QuestFix, string>> = {
    registerFolder: 'Register as folder quest',
    registerAllFolders: 'Register all unregistered folders',
    removeEntry: 'Remove the entry',
    dropPick: 'Drop the pick',
    rewriteIgnore: 'Rewrite the ignore block',
    registerRepo: 'Register as single-quest repo',
    registerMulti: 'Register as multi-quest repo',
    deleteFolder: 'Delete the folder…',
    setUpCheckout: 'Check it out here',
    switchCheckout: 'Switch the checkout to the entry',
    updateEntry: 'Update the entry to the checkout',
    migrateFormat: 'Migrate to format version 11…',
};

/** The fixes {@link applyQuestFix} does not apply: they run git or the format migration (utils/questCheckFixes.ts). */
export const GIT_QUEST_FIXES: ReadonlySet<QuestFix> = new Set<QuestFix>(['registerRepo', 'registerMulti', 'deleteFolder', 'setUpCheckout', 'switchCheckout', 'updateEntry', 'migrateFormat']);

/** What a folder that is a git checkout is, as far as `quests.yaml` could register it. */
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

/**
 * Compare the quest folders with `quests.yaml`, the workspace's picks (when `workspace` is given), the
 * generated ignore block, the git state of the checkouts (`git`: local commands only, no fetch) and the
 * format of the quest folders. Every finding with its fixes; those of {@link GIT_QUEST_FIXES} are applied by
 * utils/questCheckFixes.ts.
 */
export function checkQuests(aiRoot: string, workspace?: string, git: GitRunner = defaultGitRunner): QuestFinding[] {
    const findings: QuestFinding[] = [];
    const read = readQuestRegistry(aiRoot);
    const folders = questFolderIds(aiRoot);
    const ids = new Set(read.registry.quests.map((q) => q.id));
    const plainStrays = folders.filter((f) => !ids.has(f) && !isGitCheckout(questFolder(aiRoot, f)));

    if (!read.exists) {
        findings.push({
            kind: 'noRegistry',
            message: `_ai/quests.yaml does not exist: ${plainStrays.length} quest folder${plainStrays.length === 1 ? '' : 's'} not registered`,
            fixes: plainStrays.length ? ['registerAllFolders'] : [],
        });
    }
    for (const p of read.problems) { findings.push({ kind: 'registryProblem', message: p, fixes: [] }); }
    const writable = read.problems.length === 0;

    for (const f of folders) {
        if (ids.has(f)) { continue; }
        if (isGitCheckout(questFolder(aiRoot, f))) {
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
                if (ident.branch !== `quest/${f}`) { what += ` (not quest/${f}: register it by hand)`; }
                if (known && ident.url && known.url !== ident.url) { what += ` (its origin is not ${known.url}, the URL quests.yaml has for ${ident.repo})`; }
            } else {
                what = ident.why;
            }
            fixes.push('deleteFolder');
            findings.push({ kind: 'unregisteredCheckout', quest: f, message: `quests/${f}/ has no entry in quests.yaml: ${what}`, fixes });
        } else if (read.exists) {
            findings.push({
                kind: 'unregistered', quest: f, message: `quests/${f}/ has no entry in quests.yaml`,
                fixes: [...(writable ? (plainStrays.length > 1 ? ['registerFolder', 'registerAllFolders'] as QuestFix[] : ['registerFolder'] as QuestFix[]) : []), 'deleteFolder'],
            });
        }
    }
    for (const q of read.registry.quests) {
        if (fs.existsSync(questFolder(aiRoot, q.id))) { continue; }
        findings.push(q.type === 'folder'
            ? { kind: 'missingFolder', quest: q.id, message: `the folder quest ${q.id} has no folder quests/${q.id}/`, fixes: writable ? ['removeEntry'] : [] }
            : { kind: 'missingCheckout', quest: q.id, message: `the ${q.type === 'repo' ? 'single-quest' : 'multi-quest'} repo quest ${q.id} is not checked out on this machine`, fixes: writable ? ['setUpCheckout', 'removeEntry'] : ['setUpCheckout'] });
    }
    for (const q of read.registry.quests.filter(isRepoBased)) {
        if (!fs.existsSync(questFolder(aiRoot, q.id))) { continue; }
        const state = questState(aiRoot, q, git);
        const wantBranch = questBranch(q);
        const wantUrl = questRepoUrl(q, read.registry);
        if (state.kind === 'notACheckout') {
            findings.push({ kind: 'wrongCheckout', quest: q.id, message: `quests/${q.id}/ is no git checkout, but quests.yaml has it as a ${q.type === 'repo' ? 'single-quest' : 'multi-quest'} repo quest`, fixes: [] });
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
        const known = read.exists ? ids : new Set(folders);
        for (const id of list ?? []) {
            if (!known.has(id)) { findings.push({ kind: 'unknownPick', quest: id, message: `the workspace ${workspace} picks ${id}, which is no quest`, fixes: ['dropPick'] }); }
        }
    }
    if (read.exists && writable) {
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

/** Register the given folders as folder quests (those not registered yet); answers the ids added. */
export function registerFolderQuests(aiRoot: string, ids: readonly string[]): string[] {
    const read = readQuestRegistry(aiRoot);
    if (read.problems.length) { throw new Error(`quests.yaml has problems; fix them first: ${read.problems[0]}`); }
    const known = new Set(read.registry.quests.map((q) => q.id));
    const added = ids.filter((id) => !known.has(id) && QUEST_ID_PATTERN.test(id));
    if (!added.length && read.exists) { return []; }
    writeQuestRegistry(aiRoot, { ...read.registry, quests: [...read.registry.quests, ...added.map((id) => ({ id, type: 'folder' as const }))] });
    return added;
}

/**
 * Why `id` cannot become a new entry of `quests.yaml` (the file has problems, or it lists the id already);
 * undefined when it can. Checked before any git step, so a refused action changes nothing.
 */
export function questRegistrationProblem(aiRoot: string, id: string): string | undefined {
    const read = readQuestRegistry(aiRoot);
    if (read.problems.length) { return `quests.yaml has problems; fix them first: ${read.problems[0]}`; }
    if (read.registry.quests.some((q) => q.id === id)) { return `${id} is in quests.yaml already.`; }
    return undefined;
}

/**
 * Register a quest whose folder (or checkout) exists: its entry (and, for a new multi-quest repository, the
 * repository) in `quests.yaml`, the generated ignore block, and the pick of `workspace` when it keeps a list.
 * Answers what was done.
 */
export function registerQuest(aiRoot: string, entry: QuestEntry, workspace?: string, repo?: { name: string; url: string }): string[] {
    const read = readQuestRegistry(aiRoot);
    if (read.problems.length) { throw new Error(`quests.yaml has problems; fix them first: ${read.problems[0]}`); }
    const registry: QuestRegistry = {
        quests: [...read.registry.quests.filter((q) => q.id !== entry.id), entry],
        repos: { ...read.registry.repos, ...(repo ? { [repo.name]: { url: repo.url } } : {}) },
    };
    writeQuestRegistry(aiRoot, registry);
    const done = [`Registered ${entry.id} in _ai/quests.yaml (${entry.type}).`];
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
 * A folder quest just created (@T: Create New Quest): registered in `quests.yaml` when the file exists, and
 * picked by `workspace` when it keeps a pick list. Answers what was done (undefined: nothing to do).
 */
export function registerNewFolderQuest(aiRoot: string, id: string, workspace?: string): string | undefined {
    const done: string[] = [];
    if (readQuestRegistry(aiRoot).exists) {
        try {
            if (registerFolderQuests(aiRoot, [id]).length) { done.push('Registered it in _ai/quests.yaml.'); }
        } catch (e) {
            done.push(`Not registered in _ai/quests.yaml: ${e instanceof Error ? e.message : String(e)}`);
        }
    }
    if (workspace) {
        const picks = readAiWorkspaceQuestList(aiWorkspaceFile(aiRoot, workspace));
        if (picks.quests && !picks.quests.includes(id)) {
            writeAiWorkspaceQuests(aiRoot, workspace, [...picks.quests, id]);
            done.push(`Picked it for ${workspace}.`);
        }
    }
    return done.length ? done.join(' ') : undefined;
}

/** Apply one fix of a finding; answers what was done. */
export function applyQuestFix(aiRoot: string, finding: Pick<QuestFinding, 'kind' | 'quest'>, fix: QuestFix, workspace?: string): string {
    if (GIT_QUEST_FIXES.has(fix)) { throw new Error(`${QUEST_FIX_LABELS[fix]} runs git: applyQuestGitFix (utils/questCheckFixes.ts) applies it`); }
    switch (fix) {
        case 'registerFolder': {
            if (!finding.quest) { throw new Error('no quest named'); }
            const added = registerFolderQuests(aiRoot, [finding.quest]);
            return added.length ? `Registered ${finding.quest} as a folder quest.` : `${finding.quest} was registered already.`;
        }
        case 'registerAllFolders': {
            const read = readQuestRegistry(aiRoot);
            const known = new Set(read.registry.quests.map((q) => q.id));
            const strays = questFolderIds(aiRoot).filter((f) => !known.has(f) && !isGitCheckout(questFolder(aiRoot, f)));
            const added = registerFolderQuests(aiRoot, strays);
            return `Registered ${added.length} folder quest${added.length === 1 ? '' : 's'}${added.length ? `: ${added.join(', ')}` : ''}.`;
        }
        case 'removeEntry': {
            if (!finding.quest) { throw new Error('no quest named'); }
            const read = readQuestRegistry(aiRoot);
            if (read.problems.length) { throw new Error(`quests.yaml has problems; fix them first: ${read.problems[0]}`); }
            const registry = { ...read.registry, quests: read.registry.quests.filter((q) => q.id !== finding.quest) };
            writeQuestRegistry(aiRoot, registry);
            syncIgnoreBlock(aiRoot, registry);
            return `Removed ${finding.quest} from quests.yaml.`;
        }
        case 'dropPick': {
            if (!finding.quest || !workspace) { throw new Error('no quest or workspace named'); }
            const list = readAiWorkspaceQuestList(aiWorkspaceFile(aiRoot, workspace)).quests ?? [];
            writeAiWorkspaceQuests(aiRoot, workspace, list.filter((q) => q !== finding.quest));
            return `Dropped ${finding.quest} from the picks of ${workspace}.`;
        }
        case 'rewriteIgnore': {
            const read = readQuestRegistry(aiRoot);
            if (read.problems.length) { throw new Error(`quests.yaml has problems; fix them first: ${read.problems[0]}`); }
            return syncIgnoreBlock(aiRoot, read.registry) ? 'Rewrote the generated block of _ai/.gitignore.' : 'The generated block of _ai/.gitignore was up to date.';
        }
        default:
            throw new Error(`Unknown fix: ${String(fix)}`);
    }
}
