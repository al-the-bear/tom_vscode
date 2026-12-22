/**
 * The branch tools (collab_execution 06_cex2; services/branches.ts):
 *
 *   - tomAi_createBranch — a release's branch `release/<version>` in each repository of the release (or one), with its
 *     worktree beside the main clone, cut from the base release's tag
 *   - tomAi_listBranches — the registry joined with the worktrees
 *   - tomAi_mergeBranch — the mechanical part of a merge into the line's branch, step by step
 *   - tomAi_removeBranch — a merged branch's worktree, symlinks, local and remote branch
 *
 * The live ports: repos.yaml of the Tom root, git through `execFile`, the machine's branch store, the run of the
 * calling queue item (else the window's), the clean-up prompt in the window quest's `quest-keeper` run.
 */

import { execFile } from 'child_process';
import * as path from 'path';

import type { SharedToolDefinition } from './shared-tool-registry';
import { listQuestProjects, liveRepositorySource, readReposFile } from './repository-tools';
import { liveReleaseDeps, resolveRelease, resolveReleaseProduct, ReleaseInputError } from './spec-release-tools';
import { productReleases } from '../utils/productFolder';
import { liveWorkTypePorts } from './work-type-tools';
import {
    BRANCH_KINDS, BranchRefusal, createBranch, ensureLineBranch, lineBranchOf, lineOfVersion, listBranches, mergeBranch, remoteKey, removeBranch,
    type BranchPorts, type BranchRepository, type CreateBranchResult, type EnsureLineBranchResult, type GitResult, type LineBranch, type LineRelease,
} from '../services/branches';
import { machineBranchStore } from '../services/branchStore';
import type { CreatedBranches } from '../services/queueBranches';
import type { BranchPlan, PlannedUnit } from '../utils/branchPlan';
import { invalidateProjectListing } from '../services/workspaceProjects';
import { readDefaultResources } from '../managers/extensionConfigStore';
import { readQuestProducts } from '../utils/questProducts';
import { currentQueueItemId } from '../services/userWaits';
import { normalizeRun } from '../utils/processRuns';

// ---------------------------------------------------------------------------
// Dependencies
// ---------------------------------------------------------------------------

/** A release as the branch tools need it. */
export interface BranchRelease {
    /** `<product>@<version>`. */
    release: string;
    version: string;
    /** The base release's tag; undefined for an initial development (cut from the followed branch). */
    baseTag?: string;
    /** The release's repositories (repos.yaml paths): those of its product's packages and the quest's default resources. */
    repositories: string[];
    /** The release's line (`<major>.x`). */
    line?: string;
    /** Its line's branch when the line is not the product's main line (services/branches.ts lineBranchOf): the default `into`. */
    lineBranch?: LineBranch;
}

export interface BranchToolDeps {
    ports(): BranchPorts;
    /** The release `ref` names; throws a {@link BranchRefusal}. */
    release(ref: string): Promise<BranchRelease>;
}

const answer = (value: unknown): string => JSON.stringify(value, null, 2);

const refusal = (e: unknown): Record<string, unknown> => e instanceof BranchRefusal
    ? { ok: false, code: e.code, error: e.message, ...e.extra }
    : { ok: false, code: 'failed', error: (e as Error)?.message ?? String(e) };

// ---------------------------------------------------------------------------
// tomAi_createBranch
// ---------------------------------------------------------------------------

export interface CreateBranchToolInput {
    release: string;
    repository?: string;
    kind?: string;
    into?: string;
}

export async function createBranchImpl(deps: BranchToolDeps, input: CreateBranchToolInput): Promise<string> {
    try {
        const kind = (input?.kind ?? 'release') as (typeof BRANCH_KINDS)[number];
        const release = await deps.release(String(input?.release ?? ''));
        const ports = deps.ports();
        const repositories = input?.repository ? [input.repository] : release.repositories;
        if (!repositories.length) {
            return answer({ ok: false, code: 'noRepositories', error: `${release.release} names no repositories: its product has no packages in a repository of repos.yaml, and the quest has no default resources. Name one with \`repository\`.` });
        }
        // The line's branch: `into` as given, else the release line's branch when the line is not the main line.
        const into = input?.into ?? release.lineBranch?.branch;
        const lineBranch = release.lineBranch && into === release.lineBranch.branch ? release.lineBranch : undefined;
        const branches: CreateBranchResult[] = [];
        const lineBranches: EnsureLineBranchResult[] = [];
        const refused: Array<Record<string, unknown>> = [];
        for (const repository of repositories) {
            try {
                if (lineBranch) { lineBranches.push(await ensureLineBranch(ports, { repository, line: lineBranch.line, fromTag: lineBranch.fromTag, release: release.release })); }
                branches.push(await createBranch(ports, {
                    repository, kind, id: release.version, release: release.release,
                    ...(release.baseTag ? { baseTag: release.baseTag } : {}), ...(into ? { into } : {}),
                }));
            } catch (e) {
                if (input?.repository) { return answer(refusal(e)); }
                refused.push({ repository, ...refusal(e) });
            }
        }
        return answer({
            ok: refused.length === 0, release: release.release, ...(release.line ? { line: release.line } : {}),
            ...(release.baseTag ? { baseTag: release.baseTag } : { base: 'the followed branch (initial development)' }),
            ...(lineBranches.length ? { lineBranches } : {}), branches, ...(refused.length ? { refused } : {}),
        });
    } catch (e) {
        return answer(refusal(e));
    }
}

export const CREATE_BRANCH_TOOL: SharedToolDefinition<CreateBranchToolInput> = {
    name: 'tomAi_createBranch',
    displayName: 'Create Branch',
    description:
        'Create a release\'s branch `release/<version>` with its worktree beside the main clone (`<main clone>@release-<version>`): in every ' +
        'repository of the release (its product\'s packages and the quest\'s default resources), or in `repository` (a repos.yaml path or ' +
        'its remote). Cut from the base release\'s tag (the PRM\'s base); an initial development from the followed branch. Nested ' +
        'repositories are linked into the worktree as symlinks to their main clones; the worktree is kept out of the parent repository\'s ' +
        'status and of VS Code\'s analysis, search and watching. Pushed with upstream, recorded in the registry and BRANCH LOG. An ' +
        'existing branch of the same release is reused (its worktree made again when gone). `into` defaults to the followed branch for the ' +
        'product\'s newest line, else `line/<line>`, made from the line\'s last release tag when missing (`lineBranches`). Refused: an upstream repository, one not cloned, ' +
        'a branch of another release, a worktree folder that is no worktree of it, a missing base tag, a released or withdrawn release. ' +
        'Answers `{ok, release, branches: [{repository, branch, worktree, base, baseSha, into, created | reused, pushed, nested}], refused?}`.',
    tags: ['git', 'release', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: true,
    inputSchema: {
        type: 'object',
        required: ['release'],
        properties: {
            release: { type: 'string', description: 'The release, `<product>@<version>` (a version alone for the quest\'s only product).' },
            repository: { type: 'string', description: 'Only this repository: a repos.yaml path (e.g. `tom_ai/vscode`) or its remote.' },
            kind: { type: 'string', enum: [...BRANCH_KINDS], description: 'The branch kind. Default `release`.' },
            into: { type: 'string', description: 'The line\'s branch it is merged into. Default: the branch the repository follows for the product\'s main line (its newest), `line/<line>` for another line.' },
        },
    },
    execute: async (input) => createBranchImpl(liveBranchToolDeps, input),
};

// ---------------------------------------------------------------------------
// tomAi_listBranches
// ---------------------------------------------------------------------------

export interface ListBranchesToolInput {
    release?: string;
    repository?: string;
    includeRemoved?: boolean;
}

export async function listBranchesImpl(deps: Pick<BranchToolDeps, 'ports'>, input: ListBranchesToolInput): Promise<string> {
    try {
        const branches = await listBranches(deps.ports(), input ?? {});
        return answer({ ok: true, count: branches.length, branches });
    } catch (e) {
        return answer(refusal(e));
    }
}

export const LIST_BRANCHES_TOOL: SharedToolDefinition<ListBranchesToolInput> = {
    name: 'tomAi_listBranches',
    displayName: 'List Branches',
    description:
        'The branches of the registry (this machine), joined with each repository\'s worktrees: per branch the repository, branch, worktree, ' +
        'kind, release (`<product>@<version>`), run, state (active, merged, worktree-missing, removed), base and its commit, the branch it ' +
        'is merged into, ahead and behind it, dirty, the last commit, and the review state. A worktree deleted by hand is pruned and shown ' +
        '`worktree-missing` (tomAi_createBranch makes it again). Filters: `release`, `repository`; `includeRemoved` adds removed branches. ' +
        'Read-only.',
    tags: ['git', 'release', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: {
        type: 'object',
        properties: {
            release: { type: 'string', description: 'Only this release\'s branches, `<product>@<version>`.' },
            repository: { type: 'string', description: 'Only this repository (repos.yaml path or remote).' },
            includeRemoved: { type: 'boolean', description: 'Also the removed branches. Default false.' },
        },
    },
    execute: async (input) => listBranchesImpl(liveBranchToolDeps, input),
};

// ---------------------------------------------------------------------------
// tomAi_mergeBranch
// ---------------------------------------------------------------------------

export interface MergeBranchToolInput {
    repository: string;
    branch: string;
    into?: string;
    publish?: boolean;
    published?: boolean;
}

export async function mergeBranchImpl(deps: Pick<BranchToolDeps, 'ports'>, input: MergeBranchToolInput): Promise<string> {
    try {
        return answer({ ok: true, ...await mergeBranch(deps.ports(), input) });
    } catch (e) {
        return answer(refusal(e));
    }
}

export const MERGE_BRANCH_TOOL: SharedToolDefinition<MergeBranchToolInput> = {
    name: 'tomAi_mergeBranch',
    displayName: 'Merge Branch',
    description:
        'Merge a branch into its line\'s branch (`into`, default the recorded one: the followed branch for the product\'s main line, `line/<line>` for another), step by step; it stops ' +
        'and answers at the first step that needs you (`step`, `needs`): `conflicts` (resolve in the worktree, commit, call again), ' +
        '`commit-merge`, `tests` (the line branch was merged in: run the analysis and tests on the merged state, call again), `publish` ' +
        '(with `publish: true`: `publishOrder`, the packages in dependency order; publish them, call again with `published: true`), `merged` ' +
        '(pushed as a fast-forward, `pushedSha`; the main clone `fastForwarded`, `upToDate`, or `behind` with `mainCloneReason` and a ' +
        'clean-up prompt queued in `quest-keeper`). Refused: the release\'s last review not passed, uncommitted changes, an unknown branch, ' +
        'a missing worktree. Never forces. Approval.',
    tags: ['git', 'release', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: true,
    inputSchema: {
        type: 'object',
        required: ['repository', 'branch'],
        properties: {
            repository: { type: 'string', description: 'A repos.yaml path or the repository\'s remote.' },
            branch: { type: 'string', description: 'The branch, e.g. `release/1.2.0`.' },
            into: { type: 'string', description: 'The line\'s branch to merge into. Default: the recorded one.' },
            publish: { type: 'boolean', description: 'The release\'s packages are published before the push. Default false.' },
            published: { type: 'boolean', description: 'With `publish`: they are published; go on.' },
        },
    },
    execute: async (input) => mergeBranchImpl(liveBranchToolDeps, input),
};

// ---------------------------------------------------------------------------
// tomAi_removeBranch
// ---------------------------------------------------------------------------

export interface RemoveBranchToolInput {
    repository: string;
    branch: string;
    deleteRemote?: boolean;
}

export async function removeBranchImpl(deps: Pick<BranchToolDeps, 'ports'>, input: RemoveBranchToolInput): Promise<string> {
    try {
        const r = await removeBranch(deps.ports(), input);
        return answer({ ok: r.removed, ...r });
    } catch (e) {
        return answer(refusal(e));
    }
}

export const REMOVE_BRANCH_TOOL: SharedToolDefinition<RemoveBranchToolInput> = {
    name: 'tomAi_removeBranch',
    displayName: 'Remove Branch',
    description:
        'Remove a branch whose work is merged: its symlinks, its worktree (`git worktree remove`, never forced), the local branch and, ' +
        'unless `deleteRemote: false`, the remote branch; the parent repository\'s exclude entry and the VS Code exclusion go with it. ' +
        'Kept and answered (`removed: false`, `kept`, `reason`) while the worktree has uncommitted changes or the branch has commits that ' +
        'are not in its line\'s branch (`unmergedCommits`): ask the user then. Answers `{ok, repository, branch, removed, remoteDeleted}`. ' +
        'Approval.',
    tags: ['git', 'release', 'tom-ai-chat'],
    readOnly: false,
    requiresApproval: true,
    inputSchema: {
        type: 'object',
        required: ['repository', 'branch'],
        properties: {
            repository: { type: 'string', description: 'A repos.yaml path or the repository\'s remote.' },
            branch: { type: 'string', description: 'The branch, e.g. `release/1.2.0`.' },
            deleteRemote: { type: 'boolean', description: 'Delete the remote branch too. Default true.' },
        },
    },
    execute: async (input) => removeBranchImpl(liveBranchToolDeps, input),
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const BRANCH_TOOLS: SharedToolDefinition<any>[] = [CREATE_BRANCH_TOOL, LIST_BRANCHES_TOOL, MERGE_BRANCH_TOOL, REMOVE_BRANCH_TOOL];

// ---------------------------------------------------------------------------
// Live
// ---------------------------------------------------------------------------

/** `git <args>` in `cwd`, never through a shell. */
export function runGit(cwd: string, args: string[]): Promise<GitResult> {
    return new Promise((resolve) => {
        execFile('git', args, { cwd, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
            const code = error ? (typeof (error as { code?: unknown }).code === 'number' ? (error as { code: number }).code : 1) : 0;
            resolve({ code, stdout: String(stdout), stderr: String(stderr) || (error && code !== 0 ? error.message : '') });
        });
    });
}

/** The repositories of the root's repos.yaml, the root repository among them; [] without one. */
export function liveBranchRepositories(): BranchRepository[] {
    const read = readReposFile(liveRepositorySource);
    if (!read.ok) { return []; }
    const repos: BranchRepository[] = read.entries.map((e) => ({ path: e.path, url: e.url, kind: e.kind, ...(e.branch ? { branch: e.branch } : {}), cloned: e.cloned, workspaceFolder: e.workspaceFolder ?? '.' }));
    if (read.rootRepository.url) {
        repos.push({ path: '.', url: read.rootRepository.url, kind: 'code', ...(read.rootRepository.branch ? { branch: read.rootRepository.branch } : {}), cloned: true, workspaceFolder: '.' });
    }
    return repos;
}

/** The run a call works in: its queue item's, else the window's. */
function liveRun(): string {
    const id = currentQueueItemId();
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the queue imports the tools' neighbours
        const item = id ? (require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance.getById(id) : undefined;
        if (item) { return normalizeRun(item.run); }
    } catch { /* no queue: the window's run */ }
    return liveWorkTypePorts().windowRun();
}

/** The live ports of the branch service. */
export function liveBranchPorts(): BranchPorts {
    const store = machineBranchStore();
    const root = liveRepositorySource.root();
    if (!store) { throw new BranchRefusal('noStore', 'The branch registry is not open (the extension has not activated it).'); }
    if (!root) { throw new BranchRefusal('noRoot', 'No Tom root: the branch tools work on the repositories of its repos.yaml.'); }
    return {
        root: () => root,
        repositories: liveBranchRepositories,
        git: runGit,
        store,
        run: liveRun,
        who: () => (currentQueueItemId() ? 'queue' : 'agent'),
        now: () => new Date(),
        invalidateListing: (r) => { invalidateProjectListing(r, 'branch created, merged or removed'); },
        queueCleanUp: async (prompt) => {
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the queue imports the tools' neighbours
            const queue = (require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance;
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const keeper = require('../services/questKeeper') as typeof import('../services/questKeeper');
            const item = await queue.enqueue({
                originalText: prompt, run: keeper.KEEPER_RUN, runIsExplicit: true, session: keeper.KEEPER_SESSION, role: keeper.KEEPER_ROLE,
                initialStatus: 'pending', automatic: true,
            } as never);
            return item?.id;
        },
    };
}

/** The live release lookup: the window quest's products, the release's `PRM`, its base release's tag. */
export async function liveBranchRelease(ref: string): Promise<BranchRelease> {
    const deps = liveReleaseDeps();
    let r: ReturnType<typeof resolveRelease>;
    try { r = resolveRelease(deps, ref); } catch (e) {
        if (e instanceof ReleaseInputError) { throw new BranchRefusal(e.code, e.message, e.extra); }
        throw e;
    }
    if (r.facts.status === 'released' || r.facts.status === 'withdrawn') {
        throw new BranchRefusal('releaseClosed', `${r.product}@${r.version} is ${r.facts.status}: no branch is made for it.`);
    }
    let baseTag: string | undefined;
    if (r.facts.base) {
        try { baseTag = resolveRelease(deps, `${r.product}@${r.facts.base}`).facts.tag ?? r.facts.base; } catch { baseTag = r.facts.base; }
    }
    const line = r.facts.line || lineOfVersion(r.version);
    const lineBranch = lineBranchOf(productLineReleases(deps, r.product), line);
    return {
        release: `${r.product}@${r.version}`, version: r.version, ...(baseTag ? { baseTag } : {}), line, ...(lineBranch ? { lineBranch } : {}),
        repositories: await releaseRepositories(r.quest, r.product, deps.release.questsRoot, deps.release.root),
    };
}

/** Every release of `product` with the status, line and tag its `PRM` records (one that does not read is left out). */
function productLineReleases(deps: ReturnType<typeof liveReleaseDeps>, product: string): LineRelease[] {
    const out: LineRelease[] = [];
    let versions: string[] = [];
    try { versions = productReleases(resolveReleaseProduct(deps.release, product).specRoot); } catch { versions = []; }
    for (const version of versions) {
        try {
            const facts = resolveRelease(deps, `${product}@${version}`).facts;
            out.push({ version, status: facts.status, line: facts.line, tag: facts.tag });
        } catch { /* a release folder without a readable PRM names no line */ }
    }
    return out;
}

/** The repositories of a release: those holding its product's packages, then those of the quest's default resources. */
async function releaseRepositories(quest: string, product: string, questsRoot: string, root: string): Promise<string[]> {
    const repos = liveBranchRepositories();
    const out: string[] = [];
    const add = (p: string | undefined): void => { if (p && !out.includes(p)) { out.push(p); } };
    const ids = readQuestProducts(questsRoot, quest).find((p) => p.id === product)?.projects ?? [];
    if (ids.length) {
        const listed = await listQuestProjects(quest);
        for (const p of listed?.projects ?? []) {
            if (!ids.includes(p.id) && !ids.includes(p.name)) { continue; }
            const rel = path.relative(root, p.absolutePath).split(path.sep).join('/');
            add(deepestRepository(repos, rel));
        }
    }
    for (const resource of readDefaultResources(quest)) {
        const key = remoteKey(resource);
        add(repos.find((r) => key && remoteKey(r.url) === key)?.path);
    }
    return out;
}

function deepestRepository(repos: readonly BranchRepository[], rel: string): string | undefined {
    let best: string | undefined;
    for (const r of repos) {
        const holds = r.path === '.' || rel === r.path || rel.startsWith(`${r.path}/`);
        if (holds && (best === undefined || best === '.' || (r.path !== '.' && r.path.length > best.length))) { best = r.path; }
    }
    return best;
}

/**
 * The queue's branch creator (services/queueBranches.ts): the branches of a unit's plan (utils/branchPlan.ts) made or
 * reused in each repository — the release's repositories with its base tag for a release branch, the plan's own for a
 * unit branch —, answered as repository → worktree with the repositories refused.
 */
export async function liveQueueBranchCreator(plan: BranchPlan, _unit: PlannedUnit, _run: string): Promise<CreatedBranches> {
    const ports = liveBranchPorts();
    let repositories = plan.repositories ?? [];
    let baseTag: string | undefined;
    let into = plan.into;
    let lineBranch: LineBranch | undefined;
    if (plan.release) {
        const release = await liveBranchRelease(plan.release);
        baseTag = release.baseTag;
        if (!plan.repositories) { repositories = release.repositories; }
        into ??= release.lineBranch?.branch;
        lineBranch = release.lineBranch && into === release.lineBranch.branch ? release.lineBranch : undefined;
    }
    const out: CreatedBranches = { worktrees: {}, refused: [] };
    for (const repository of repositories) {
        try {
            if (lineBranch) { await ensureLineBranch(ports, { repository, line: lineBranch.line, fromTag: lineBranch.fromTag, ...(plan.release ? { release: plan.release } : {}) }); }
            const r = await createBranch(ports, {
                repository, kind: plan.kind, id: plan.id, ...(plan.release ? { release: plan.release } : {}),
                ...(baseTag ? { baseTag } : {}), ...(into ? { into } : {}),
            });
            out.worktrees[r.repository] = r.absoluteWorktree;
        } catch (e) {
            const r = refusal(e);
            out.refused.push({ repository, code: String(r.code), error: String(r.error) });
        }
    }
    return out;
}

export const liveBranchToolDeps: BranchToolDeps = {
    ports: liveBranchPorts,
    release: liveBranchRelease,
};

