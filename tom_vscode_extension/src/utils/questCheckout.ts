/**
 * New quest and Add an existing quest (QUEST MANAGEMENT,
 * `_ai/quests/al_the_bear/ai_format_migration.md` § 4 actions 1 and 2): the
 * git work behind the three quest types (utils/questRegistry.ts)
 * (utils/questRegistry.ts).
 *
 * - **folder:** the scaffold (utils/questScaffold.ts) in `_ai/quests/<id>/`.
 * - **repo** (single-quest repository): a clone of the repository in
 *   `_ai/quests/<id>/`. New: the branch (default `main`) must not exist yet;
 *   the clone switches to it as an orphan branch, gets the scaffold, commits
 *   and pushes it with its upstream. Add: the branch is cloned as it is.
 * - **multi** (multi-quest repository): the bare clone
 *   `_ai/.quest-repos/<repo>.git`, with the fetch refspec
 *   `+refs/heads/*:refs/remotes/origin/*` (a plain bare clone keeps no
 *   remote-tracking refs, and a worktree would have no upstream); each quest a
 *   worktree `_ai/quests/<id>/` of the orphan branch `quest/<id>`, tracking
 *   `origin/quest/<id>`. A repository without `main` gets one holding a README
 *   that names the convention.
 *
 * Every checkout gets the quest rules: a `.gitattributes` and a `.gitignore`
 * made of `_ai`'s `quests/*\/` lines, rewritten relative to the quest folder
 * (the merge drivers of the quest's files; its machine-local files kept out),
 * and the local `core.hooksPath` = `_ai/.githooks`. A new GitHub repository
 * is created private, with Actions off, by `gh`.
 *
 * Nothing is half-registered: the id is checked against the folders and
 * the descriptors before any git step, the descriptor, pick and ignore block are
 * written only once the checkout exists, and a step that fails removes the
 * checkout this run made.
 *
 * git and gh run through one injectable async runner ({@link QuestRunners}):
 * a clone or push must not block the extension host. They never prompt
 * (`GIT_TERMINAL_PROMPT=0`): a repository needing credentials fails with
 * git's message.
 *
 * vscode-free.
 */

import { questKeyFor, takenQuestKeys } from './questProducts';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

import { QUEST_ID_PATTERN, questIdProblem, questScaffoldFiles, questSetupTodoId } from './questScaffold';
import {
    DEFAULT_QUEST_BRANCH, QUEST_REPOS_FOLDER, questFolder, questRegistrationProblem, questRepoBareClone, readQuestRegistry,
    registerQuest,
} from './questRegistry';

/**
 * Runs a command with `args` in `cwd`; answers stdout, rejects with the command's message on a failure.
 * `env` adds variables for that call (e.g. `GIT_INDEX_FILE` for a commit built in a temporary index).
 */
export type QuestCommandRunner = (args: string[], cwd: string, env?: Record<string, string>) => Promise<string>;

export interface QuestRunners {
    git: QuestCommandRunner;
    gh: QuestCommandRunner;
}

/** A runner of `command`: no prompt, 10 minutes at most, stderr in the error. */
export function commandRunner(command: string, env: NodeJS.ProcessEnv = process.env): QuestCommandRunner {
    // eslint-disable-next-line @typescript-eslint/naming-convention -- an environment variable
    const quiet = { GIT_TERMINAL_PROMPT: '0' };
    return (args, cwd, extra) => new Promise((resolve, reject) => {
        execFile(command, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 10 * 60 * 1000, env: { ...env, ...extra, ...quiet } }, (error, stdout, stderr) => {
            if (error) {
                const detail = (stderr || error.message).trim().split('\n').filter((l) => !/^(hint|warning):/.test(l)).join(' ').trim();
                reject(new Error(`${command} ${args.join(' ')}: ${detail || error.message}`));
                return;
            }
            resolve(stdout);
        });
    });
}

export const defaultQuestRunners: QuestRunners = { git: commandRunner('git'), gh: commandRunner('gh') };

/** The quest branch of a multi-quest repository. */
export const multiQuestBranch = (id: string): string => `quest/${id}`;

/** The refspec a bare clone needs for remote-tracking refs. */
export const BARE_CLONE_FETCH_REFSPEC = '+refs/heads/*:refs/remotes/origin/*';

/** The README `main` of a multi-quest repository holds. */
export function multiQuestReadme(repo: string): string {
    return [
        `# ${repo} — a multi-quest repository`,
        '',
        'Each quest of this repository is an orphan branch `quest/<id>` that is never merged. In an `_ai`,',
        `\`_ai/.quest-repos/${repo}.git\` is a bare clone of this repository and each quest a worktree`,
        '`_ai/quests/<id>/` of its branch; each one\'s descriptor `_ai/quest_repos/<id>.quest.yaml` says where it is cloned from (QUEST MANAGEMENT, @TOM MANAGEMENT).',
        '',
        '`main` holds only this README.',
        '',
    ].join('\n');
}

// ---------------------------------------------------------------------------
// The quest rules
// ---------------------------------------------------------------------------

const QUEST_PREFIX = 'quests/*/';

/** The `quests/*\/` lines of an `_ai` rules file, rewritten relative to the quest folder (comments and other lines left out). */
export function questRuleLines(aiRulesText: string): string[] {
    return aiRulesText.replace(/\r\n?/g, '\n').split('\n')
        .map((l) => l.trim())
        .filter((l) => l.startsWith(QUEST_PREFIX))
        .map((l) => l.slice(QUEST_PREFIX.length));
}

/** The quest's `.gitattributes` and `.gitignore`, made from `_ai`'s. */
export function questRulesFiles(aiRoot: string): Array<{ name: string; content: string }> {
    const read = (f: string): string => { try { return fs.readFileSync(path.join(aiRoot, f), 'utf8'); } catch { return ''; } };
    const head = (what: string): string => `# The quest rules: the quests/*/ ${what} of _ai/${what === 'merge rules' ? '.gitattributes' : '.gitignore'}, relative to the quest folder\n# (written by QUEST MANAGEMENT; the _ai merge drivers serve both).\n`;
    return [
        { name: '.gitattributes', content: `${head('merge rules')}${questRuleLines(read('.gitattributes')).join('\n')}\n` },
        { name: '.gitignore', content: `${head('ignore rules')}${questRuleLines(read('.gitignore')).join('\n')}\n` },
    ];
}

function writeFiles(dir: string, files: ReadonlyArray<{ name: string; content: string }>): void {
    for (const f of files) {
        const file = path.join(dir, ...f.name.split('/'));
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, f.content);
    }
}

/** The quest's files: its scaffold and the quest rules. */
export function questFilesFor(aiRoot: string, id: string, name: string, date: Date, purpose?: string): Array<{ name: string; content: string }> {
    return [...questScaffoldFiles(id, name, date, purpose, questKeyFor(id, takenQuestKeys(path.join(aiRoot, 'quests')))), ...questRulesFiles(aiRoot)];
}

/** `core.hooksPath` of the checkout (a worktree shares its bare clone's config) = the absolute `_ai/.githooks`. */
export async function setQuestHooksPath(aiRoot: string, dir: string, runners: QuestRunners): Promise<void> {
    await runners.git(['config', 'core.hooksPath', path.join(aiRoot, '.githooks')], dir);
}

// ---------------------------------------------------------------------------
// GitHub
// ---------------------------------------------------------------------------

/** The owner of a GitHub URL (`git@github.com:owner/x.git`, `https://github.com/owner/x`); undefined otherwise. */
export function githubOwnerOfUrl(url: string): string | undefined {
    return /github\.com[:/]([^/]+)\//.exec(url)?.[1];
}

/**
 * The owner of `_ai`'s own remote (`origin`), the default owner of a new quest repository. The URL as
 * configured: `git remote get-url` would apply `url.<base>.insteadOf` rewriting and hide the GitHub owner.
 */
export async function aiRemoteOwner(aiRoot: string, runners: QuestRunners): Promise<string | undefined> {
    try { return githubOwnerOfUrl((await runners.git(['config', '--get', 'remote.origin.url'], aiRoot)).trim()); } catch { return undefined; }
}

/** A failure after a GitHub repository was created: the repository stays, and the message says so. */
function keptRepository(e: unknown, created: { owner: string; name: string } | undefined): Error {
    const message = e instanceof Error ? e.message : String(e);
    return new Error(created ? `${message} (the GitHub repository ${created.owner}/${created.name} was created and stays)` : message);
}

/** Create a private GitHub repository with Actions off; answers its SSH URL. */
export async function createGithubRepository(owner: string, name: string, runners: QuestRunners, cwd: string): Promise<string> {
    if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(name)) { throw new Error(`Not a GitHub repository name: ${owner}/${name}`); }
    await runners.gh(['repo', 'create', `${owner}/${name}`, '--private'], cwd);
    await runners.gh(['api', '-X', 'PUT', `repos/${owner}/${name}/actions/permissions`, '-F', 'enabled=false'], cwd);
    return `git@github.com:${owner}/${name}.git`;
}

// ---------------------------------------------------------------------------
// The actions
// ---------------------------------------------------------------------------

export interface QuestActionResult {
    id: string;
    folder: string;
    /** `<id>.code-workspace`, to open the quest's window (when the folder has one). */
    workspaceFile?: string;
    messages: string[];
}

export interface NewQuestOptions {
    id: string;
    name: string;
    purpose?: string;
    /** The window's workspace: the quest is picked when it keeps a pick list. */
    workspace?: string;
    date?: Date;
}

/** Why `id` cannot be a new quest here: the id, its folder, the descriptors. */
export function newQuestIdProblem(aiRoot: string, id: string): string | undefined {
    return questIdProblem(id, path.join(aiRoot, 'quests')) ?? questRegistrationProblem(aiRoot, id);
}

function refuseId(aiRoot: string, id: string): void {
    const problem = newQuestIdProblem(aiRoot, id);
    if (problem) { throw new Error(problem); }
}

const workspaceFileOf = (dir: string, id: string): string | undefined => {
    const f = path.join(dir, `${id}.code-workspace`);
    return fs.existsSync(f) ? f : undefined;
};

/** Remove a checkout this run made, after a failed step (never one that existed before). */
export async function undoCheckout(dir: string, worktreeOf?: { bare: string }, runners?: QuestRunners): Promise<void> {
    if (worktreeOf && runners) {
        try { await runners.git(['worktree', 'remove', '--force', dir], worktreeOf.bare); } catch { /* not added */ }
    }
    fs.rmSync(dir, { recursive: true, force: true });
}

/** New folder quest: the scaffold, then the registrations. */
export async function newFolderQuest(aiRoot: string, o: NewQuestOptions): Promise<QuestActionResult> {
    refuseId(aiRoot, o.id);
    const dir = questFolder(aiRoot, o.id);
    writeFiles(dir, questScaffoldFiles(o.id, o.name, o.date ?? new Date(), o.purpose, questKeyFor(o.id, takenQuestKeys(path.join(aiRoot, 'quests')))));
    const messages = [`Created the folder quest ${o.id} (its todo ${questSetupTodoId(o.date ?? new Date())} defines it with you).`,
        ...registerQuest(aiRoot, { id: o.id, type: 'folder' }, o.workspace)];
    return { id: o.id, folder: dir, workspaceFile: workspaceFileOf(dir, o.id), messages };
}

/** Whether the remote has `branch`. */
async function remoteHasBranch(url: string, branch: string, runners: QuestRunners, cwd: string): Promise<boolean> {
    return (await runners.git(['ls-remote', '--heads', url, `refs/heads/${branch}`], cwd)).trim() !== '';
}

/** Commit everything in `dir` and push `branch` with its upstream. */
async function commitAndPush(dir: string, branch: string, message: string, runners: QuestRunners): Promise<void> {
    await runners.git(['add', '-A'], dir);
    await runners.git(['commit', '-q', '-m', message], dir);
    await runners.git(['push', '-q', '-u', 'origin', branch], dir);
}

export interface NewRepoQuestOptions extends NewQuestOptions {
    /** The repository: an URL, or `create` for a new private GitHub repository. */
    url?: string;
    create?: { owner: string; name: string };
    /** Default `main`. */
    branch?: string;
}

/** New single-quest repo: the repository (created when asked), the clone, the scaffold on an orphan branch, the push. */
export async function newRepoQuest(aiRoot: string, o: NewRepoQuestOptions, runners: QuestRunners = defaultQuestRunners): Promise<QuestActionResult> {
    refuseId(aiRoot, o.id);
    const branch = o.branch?.trim() || DEFAULT_QUEST_BRANCH;
    const messages: string[] = [];
    let url = o.url?.trim();
    if (o.create) {
        url = await createGithubRepository(o.create.owner, o.create.name, runners, aiRoot);
        messages.push(`Created the private GitHub repository ${o.create.owner}/${o.create.name} (Actions off).`);
    }
    if (!url) { throw new Error('No repository: give its URL or create one.'); }
    const dir = questFolder(aiRoot, o.id);
    try {
        if (await remoteHasBranch(url, branch, runners, aiRoot)) {
            throw new Error(`${url} has a branch ${branch} already: Add an existing quest takes it, New quest starts an empty one.`);
        }
        await runners.git(['clone', '-q', url, dir], aiRoot);
        await runners.git(['switch', '-q', '--orphan', branch], dir);
        writeFiles(dir, questFilesFor(aiRoot, o.id, o.name, o.date ?? new Date(), o.purpose));
        await commitAndPush(dir, branch, `Quest ${o.id}: the scaffold`, runners);
        await setQuestHooksPath(aiRoot, dir, runners);
    } catch (e) {
        await undoCheckout(dir);
        throw keptRepository(e, o.create);
    }
    messages.push(`Created the quest ${o.id} on ${url} (branch ${branch}), cloned into quests/${o.id}/.`);
    messages.push(...registerQuest(aiRoot, { id: o.id, type: 'repo', url, branch }, o.workspace));
    return { id: o.id, folder: dir, workspaceFile: workspaceFileOf(dir, o.id), messages };
}

/** The multi-quest repository of `repo`: its URL from the descriptors, or the one given for a new repository. */
export function multiRepoUrl(aiRoot: string, repo: string, url?: string): { url: string; isNew: boolean } {
    const known = readQuestRegistry(aiRoot).registry.repos[repo];
    if (known) {
        if (url && url !== known.url) { throw new Error(`The repository ${repo} of the descriptors is ${known.url}, not ${url}.`); }
        return { url: known.url, isNew: false };
    }
    if (!QUEST_ID_PATTERN.test(repo)) { throw new Error(`A repository name has letters, digits and _ only: ${repo}`); }
    if (!url) { throw new Error(`No descriptor names the repository ${repo}: give its URL.`); }
    return { url, isNew: true };
}

/**
 * The bare clone `_ai/.quest-repos/<repo>.git` with its fetch refspec, fetched. Answers whether this run made
 * it. A bare clone of another URL is refused.
 */
export async function ensureBareClone(aiRoot: string, repo: string, url: string, runners: QuestRunners): Promise<{ bare: string; created: boolean }> {
    const bare = questRepoBareClone(aiRoot, repo);
    let created = false;
    if (fs.existsSync(bare)) {
        const actual = (await runners.git(['config', '--get', 'remote.origin.url'], bare)).trim();
        if (actual !== url) { throw new Error(`${QUEST_REPOS_FOLDER}/${repo}.git is a clone of ${actual}, not ${url}.`); }
    } else {
        fs.mkdirSync(path.dirname(bare), { recursive: true });
        await runners.git(['clone', '-q', '--bare', url, bare], aiRoot);
        created = true;
    }
    try {
        await runners.git(['config', 'remote.origin.fetch', BARE_CLONE_FETCH_REFSPEC], bare);
        await runners.git(['fetch', '-q', '--prune', 'origin'], bare);
    } catch (e) {
        if (created) { fs.rmSync(bare, { recursive: true, force: true }); }
        throw e;
    }
    return { bare, created };
}

/** Give the repository a `main` holding the README when it has none. Answers whether it did. */
export async function ensureMultiRepoMain(repo: string, bare: string, runners: QuestRunners): Promise<boolean> {
    if (await remoteHasBranch('origin', 'main', runners, bare)) { return false; }
    const tmp = `${bare}.main-readme`;
    fs.rmSync(tmp, { recursive: true, force: true });
    try {
        await runners.git(['worktree', 'add', '-q', '--orphan', '-b', 'main', tmp], bare);
        writeFiles(tmp, [{ name: 'README.md', content: multiQuestReadme(repo) }]);
        await commitAndPush(tmp, 'main', `${repo}: the README of a multi-quest repository`, runners);
    } finally {
        try { await runners.git(['worktree', 'remove', '--force', tmp], bare); } catch { fs.rmSync(tmp, { recursive: true, force: true }); }
    }
    return true;
}

export interface NewMultiQuestOptions extends NewQuestOptions {
    /** The repository's name (a descriptor's `repo.name`). */
    repo: string;
    /** Its URL, for a repository no descriptor names yet. */
    url?: string;
    /** Create it on GitHub (private, Actions off) as `owner/name`. */
    create?: { owner: string; name: string };
}

/** New multi-quest repo quest: the bare clone, the orphan branch quest/<id> with the scaffold, pushed, as a worktree. */
export async function newMultiQuest(aiRoot: string, o: NewMultiQuestOptions, runners: QuestRunners = defaultQuestRunners): Promise<QuestActionResult> {
    refuseId(aiRoot, o.id);
    const messages: string[] = [];
    let given = o.url?.trim();
    if (o.create) {
        if (readQuestRegistry(aiRoot).registry.repos[o.repo]) { throw new Error(`A descriptor names the repository ${o.repo} already.`); }
        given = await createGithubRepository(o.create.owner, o.create.name, runners, aiRoot);
        messages.push(`Created the private GitHub repository ${o.create.owner}/${o.create.name} (Actions off).`);
    }
    const { url, isNew } = multiRepoUrl(aiRoot, o.repo, given);
    const branch = multiQuestBranch(o.id);
    let clone: { bare: string; created: boolean };
    try {
        if (await remoteHasBranch(url, branch, runners, aiRoot)) {
            throw new Error(`${url} has a branch ${branch} already: Add an existing quest takes it.`);
        }
        clone = await ensureBareClone(aiRoot, o.repo, url, runners);
    } catch (e) {
        throw keptRepository(e, o.create);
    }
    const { bare, created } = clone;
    const dir = questFolder(aiRoot, o.id);
    try {
        if (await ensureMultiRepoMain(o.repo, bare, runners)) { messages.push(`Gave ${o.repo} its main with the README.`); }
        await runners.git(['worktree', 'add', '-q', '--orphan', '-b', branch, dir], bare);
        writeFiles(dir, questFilesFor(aiRoot, o.id, o.name, o.date ?? new Date(), o.purpose));
        await commitAndPush(dir, branch, `Quest ${o.id}: the scaffold`, runners);
        await runners.git(['branch', '-q', `--set-upstream-to=origin/${branch}`, branch], dir);
        await setQuestHooksPath(aiRoot, dir, runners);
    } catch (e) {
        await undoCheckout(dir, { bare }, runners);
        try { await runners.git(['branch', '-q', '-D', branch], bare); } catch { /* not made */ }
        if (created) { fs.rmSync(bare, { recursive: true, force: true }); }
        throw keptRepository(e, o.create);
    }
    messages.push(`Created the quest ${o.id} on ${o.repo} (branch ${branch}), a worktree in quests/${o.id}/.`);
    messages.push(...registerQuest(aiRoot, { id: o.id, type: 'multi', repo: o.repo }, o.workspace, isNew ? { name: o.repo, url } : undefined));
    return { id: o.id, folder: dir, workspaceFile: workspaceFileOf(dir, o.id), messages };
}

/**
 * Give an added checkout the quest rules it lacks: a missing `.gitattributes` / `.gitignore` is written and
 * committed locally (not pushed: the quest's state shows it ahead). Answers what was done.
 */
async function addMissingRules(aiRoot: string, id: string, dir: string, runners: QuestRunners): Promise<string[]> {
    const missing = questRulesFiles(aiRoot).filter((f) => !fs.existsSync(path.join(dir, f.name)));
    if (!missing.length) { return []; }
    writeFiles(dir, missing);
    await runners.git(['add', '--', ...missing.map((f) => f.name)], dir);
    await runners.git(['commit', '-q', '-m', `Quest ${id}: the quest rules (${missing.map((f) => f.name).join(', ')})`, '--', ...missing.map((f) => f.name)], dir);
    return [`Committed ${missing.map((f) => f.name).join(' and ')} with the quest rules (not pushed yet).`];
}

export interface AddRepoQuestOptions {
    id: string;
    url: string;
    /** Default `main`. */
    branch?: string;
    workspace?: string;
}

/** Add an existing single-quest repository: clone its branch into quests/<id>/. */
export async function addRepoQuest(aiRoot: string, o: AddRepoQuestOptions, runners: QuestRunners = defaultQuestRunners): Promise<QuestActionResult> {
    refuseId(aiRoot, o.id);
    const branch = o.branch?.trim() || DEFAULT_QUEST_BRANCH;
    const url = o.url.trim();
    if (!(await remoteHasBranch(url, branch, runners, aiRoot))) { throw new Error(`${url} has no branch ${branch}.`); }
    const dir = questFolder(aiRoot, o.id);
    const messages: string[] = [];
    try {
        await runners.git(['clone', '-q', '--branch', branch, url, dir], aiRoot);
        await setQuestHooksPath(aiRoot, dir, runners);
        messages.push(...await addMissingRules(aiRoot, o.id, dir, runners));
    } catch (e) {
        await undoCheckout(dir);
        throw e;
    }
    messages.unshift(`Cloned ${url} (branch ${branch}) into quests/${o.id}/.`);
    messages.push(...registerQuest(aiRoot, { id: o.id, type: 'repo', url, branch }, o.workspace));
    return { id: o.id, folder: dir, workspaceFile: workspaceFileOf(dir, o.id), messages };
}

/** The quests of a multi-quest repository: the ids of its `quest/*` branches, sorted. */
export async function listMultiRepoQuests(url: string, runners: QuestRunners, cwd: string): Promise<string[]> {
    const out = await runners.git(['ls-remote', '--heads', url, 'refs/heads/quest/*'], cwd);
    return out.split('\n')
        .map((l) => /\trefs\/heads\/quest\/(.+)$/.exec(l.trim())?.[1])
        .filter((id): id is string => !!id && QUEST_ID_PATTERN.test(id))
        .sort();
}

export interface AddMultiQuestsOptions {
    repo: string;
    /** Its URL, for a repository no descriptor names yet. */
    url?: string;
    ids: string[];
    workspace?: string;
}

/** One quest of Add from a multi-quest repository. */
export type AddMultiOutcome = ({ ok: true } & QuestActionResult) | { ok: false; id: string; error: string };

/**
 * The worktree `_ai/quests/<id>/` of `quest/<id>` in the bare clone: the local branch when the clone has it,
 * else a new one from `origin/quest/<id>`; tracking `origin/quest/<id>`, with `core.hooksPath`.
 */
export async function addQuestWorktree(aiRoot: string, bare: string, id: string, runners: QuestRunners): Promise<string> {
    const branch = multiQuestBranch(id);
    const dir = questFolder(aiRoot, id);
    let local = true;
    try { await runners.git(['rev-parse', '--verify', '-q', `refs/heads/${branch}`], bare); } catch { local = false; }
    await runners.git(local ? ['worktree', 'add', '-q', dir, branch] : ['worktree', 'add', '-q', '-b', branch, dir, `origin/${branch}`], bare);
    await runners.git(['branch', '-q', `--set-upstream-to=origin/${branch}`, branch], dir);
    await setQuestHooksPath(aiRoot, dir, runners);
    return dir;
}

/** Add quests of an existing multi-quest repository: each `quest/<id>` as a worktree. Each quest's outcome. */
export async function addMultiQuests(aiRoot: string, o: AddMultiQuestsOptions, runners: QuestRunners = defaultQuestRunners): Promise<AddMultiOutcome[]> {
    const { url, isNew } = multiRepoUrl(aiRoot, o.repo, o.url?.trim());
    const { bare } = await ensureBareClone(aiRoot, o.repo, url, runners);
    const outcomes: AddMultiOutcome[] = [];
    let repoToRegister = isNew ? { name: o.repo, url } : undefined;
    for (const id of o.ids) {
        const problem = newQuestIdProblem(aiRoot, id);
        if (problem) { outcomes.push({ ok: false, id, error: problem }); continue; }
        const branch = multiQuestBranch(id);
        const dir = questFolder(aiRoot, id);
        const messages: string[] = [];
        try {
            await addQuestWorktree(aiRoot, bare, id, runners);
            messages.push(...await addMissingRules(aiRoot, id, dir, runners));
        } catch (e) {
            await undoCheckout(dir, { bare }, runners);
            outcomes.push({ ok: false, id, error: e instanceof Error ? e.message : String(e) });
            continue;
        }
        messages.unshift(`Added ${id} from ${o.repo} (branch ${branch}) as a worktree in quests/${id}/.`);
        messages.push(...registerQuest(aiRoot, { id, type: 'multi', repo: o.repo }, o.workspace, repoToRegister));
        repoToRegister = undefined;
        outcomes.push({ ok: true, id, folder: dir, workspaceFile: workspaceFileOf(dir, id), messages });
    }
    return outcomes;
}
