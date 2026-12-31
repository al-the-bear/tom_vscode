/**
 * The live lease store of this window (collab_execution 06_cex4; services/leaseStore.ts): the repositories of the Tom
 * root's repos.yaml, git through `execFile`, the machine's state in `<globalStorage>/leases`, and the renewal of the
 * window's leases every 15 minutes from activation on. The queue (06_cex5) claims through
 * {@link liveQueueLeasePorts}, registered at activation: a todo's needs from its packages (the project listing), its
 * resources, its group, its release and the quest's defaults, and the switch at its levels. The lease tools (06_cex6)
 * claim through {@link liveLeaseStore} and record what they hold in {@link liveLeaseHoldings}.
 */

import * as path from 'path';

import { runGit, liveBranchRepositories } from './branch-tools';
import { listQuestProjects, liveRepositorySource } from './repository-tools';
import { liveReleaseContext, liveReleaseDeps, resolveRelease } from './spec-release-tools';
import { HoldingsFile, LeaseRenewer, LeaseStore, leaseKeyOfRemote, type ClaimResult, type LeaseRepository, type RenewalEvents } from '../services/leaseStore';
import { DEFAULT_MEMBER_WAIT, type QueueLeasePorts } from '../services/queueLeases';
import { processSettingsRuntime } from '../services/processSettingsRuntime';
import { projectByName, resourceOfProject, type ListedRepository } from '../services/projectLookups';
import type { WorkspaceProject } from '../services/workspaceProjects';
import { liveModeTodo, liveUnitMode } from '../services/revisioningModeLookup';
import { findTodoById, todoPartOf } from '../managers/questTodoManager';
import { readDefaultResources, readQuestLeasesEnabled } from '../managers/extensionConfigStore';
import { hostSlugOf } from '../utils/hostSlug';
import { LEASES_SWITCH, resolveLeaseSwitch, todoLeaseNeeds, type LeaseNeeds } from '../utils/leasePolicy';
import { modeChainOf } from '../utils/revisioningMode';
import { readQuestProducts } from '../utils/questProducts';
import { loadSendToChatConfig } from '../utils/sendToChatConfig';
import { logResource } from '../services/resourceLog';
import { reconcileReleaseLeases, type ReleaseLeasePorts, type ReleaseTodoState } from '../services/releaseLease';
import { readTodoProcess } from '../managers/todoProcessPositions';
import { LEASE_RENEW_MS } from '../utils/leaseTable';

let stateDir: string | undefined;
let windowId: string | undefined;
let store: LeaseStore | undefined;

/** The repositories of repos.yaml as the leases see them (the root's repository among them). */
export function liveLeaseRepositories(): LeaseRepository[] {
    return liveBranchRepositories().map((r) => ({ path: r.path, url: r.url, kind: r.kind, cloned: r.cloned }));
}

/** This window's lease store; undefined before activation configured it or without a Tom root. */
export function liveLeaseStore(): LeaseStore | undefined {
    if (!stateDir || !liveRepositorySource.root()) { return undefined; }
    store ??= new LeaseStore({
        root: () => liveRepositorySource.root() ?? '',
        repositories: liveLeaseRepositories,
        // Named resources live in the root's repository's table.
        namedRepository: () => {
            const root = liveBranchRepositories().find((r) => r.path === '.');
            return root ? leaseKeyOfRemote(root.url) : undefined;
        },
        git: runGit,
        stateDir: () => stateDir!,
        now: () => new Date(),
        machine: () => hostSlugOf(),
    });
    return store;
}

/** What this window holds, kept across a reload. */
export function liveLeaseHoldings(): HoldingsFile | undefined {
    return stateDir && windowId ? new HoldingsFile(stateDir, windowId) : undefined;
}

/**
 * Activation: the machine's lease folder (`<globalStorage>/leases`), the window's id, and the renewal of what the
 * window holds every 15 minutes. Answers the stop function.
 */
export function startLeaseRenewal(globalStorage: string, window: string, events: RenewalEvents = {}): () => void {
    stateDir = path.join(globalStorage, 'leases');
    windowId = window;
    store = undefined;
    const s = liveLeaseStore();
    const holdings = liveLeaseHoldings();
    if (!s || !holdings) { return () => undefined; }
    const renewer = new LeaseRenewer(s, holdings, events);
    renewer.start();
    // The release leases whose release ended go with each renewal and at activation (02b_rcy5).
    void reconcileLiveReleaseLeases();
    const reconcile = setInterval(() => { void reconcileLiveReleaseLeases(); }, LEASE_RENEW_MS);
    return () => { renewer.stop(); clearInterval(reconcile); };
}

// ---------------------------------------------------------------------------
// The release lease (02b_rcy5, services/releaseLease.ts)
// ---------------------------------------------------------------------------

/** The repository holding the named resources: the root's repository. */
function liveNamedRepository(): string | undefined {
    const root = liveBranchRepositories().find((r) => r.path === '.');
    return root ? leaseKeyOfRemote(root.url) : undefined;
}

/** The release lease's live ports; undefined before activation or without a Tom root. */
export function liveReleaseLeasePorts(): ReleaseLeasePorts | undefined {
    const s = liveLeaseStore();
    if (!s) { return undefined; }
    return {
        store: s,
        namedRepository: liveNamedRepository,
        holderBase: () => ({ machine: hostSlugOf(), window: windowId ?? 'w-unknown' }),
        holdings: liveLeaseHoldings(),
        now: () => new Date(),
    };
}

/**
 * Where a release todo stands for its lease: `gone` (deleted, or no longer there), `completed` (its `tom_specs`
 * process completed, or the todo archived), `reset` (no `tom_specs` position on it), `withdrawn` (its release's PRM
 * says so), else `active`.
 */
export function liveReleaseTodoState(quest: string, todoId: string): ReleaseTodoState {
    const t = findTodoById(quest, todoId) as unknown as ({ release?: string; _sourceFile?: string } | undefined);
    if (!t || /-deleted\./.test(t._sourceFile ?? '')) { return 'gone'; }
    if (/-archived\./.test(t._sourceFile ?? '')) { return 'completed'; }
    if (t.release) {
        try { if (resolveRelease(liveReleaseDeps(), t.release).facts.status === 'withdrawn') { return 'withdrawn'; } } catch { /* no release folder yet: not withdrawn */ }
    }
    const rec = readTodoProcess({ quest, todoId, process: 'tom_specs' });
    if (!rec) { return 'reset'; }
    return rec.levels[0]?.completed ? 'completed' : 'active';
}

let reconciling: Promise<unknown> | undefined;

/** Release this window's release leases whose release ended (a todo file changed, a renewal, activation). */
export async function reconcileLiveReleaseLeases(): Promise<void> {
    const ports = liveReleaseLeasePorts();
    if (!ports || reconciling) { return; }
    reconciling = reconcileReleaseLeases(ports, liveReleaseTodoState).catch(() => undefined);
    try { await reconciling; } finally { reconciling = undefined; }
}

// ---------------------------------------------------------------------------
// The queue's lease ports (06_cex5, services/queueLeases.ts)
// ---------------------------------------------------------------------------

/** A todo's lease fields as the needs read them (the todo schema's YAML keys). */
/* eslint-disable @typescript-eslint/naming-convention */
interface LeaseTodo {
    id: string;
    scope?: { projects?: string[] };
    resources?: string[];
    claim_hold?: boolean;
    claim_free?: boolean;
    leases?: string;
    ordered?: boolean;
}
/* eslint-enable @typescript-eslint/naming-convention */

/** The repositories of repos.yaml as the project lookups take them (absolute folder and remote). */
function listedRepositories(): ListedRepository[] {
    const root = liveRepositorySource.root();
    if (!root) { return []; }
    return liveBranchRepositories().filter((r) => r.cloned).map((r) => ({ absolutePath: r.path === '.' ? root : path.join(root, ...r.path.split('/')), url: r.url }));
}

/** A package name's folders in the resource notation (an ambiguous name: every candidate's), or unknown. */
function packageResourcesIn(projects: readonly WorkspaceProject[], repositories: readonly ListedRepository[], name: string): { resources: string[] } | { unknown: true } {
    const found = projectByName(projects, name);
    const candidates = found.kind === 'found' ? [found.project] : found.kind === 'ambiguous' ? found.candidates : [];
    const resources = candidates.flatMap((p) => { const r = resourceOfProject(p, repositories); return r.ok ? [r.resource] : []; });
    return resources.length ? { resources } : { unknown: true };
}

/** The repository resource (`git://<server>/<owner>/<repository>`) of a folder resource. */
const repositoryResourceOf = (resource: string): string => resource.replace(/#.*$/, '').replace(/@[^@/]*$/, '');

/** What a todo needs (06_cex5, utils/leasePolicy.ts `todoLeaseNeeds`): its packages and resources, else its group's, release's, the quest's defaults. */
export async function liveTodoLeaseNeeds(quest: string, todoId: string): Promise<LeaseNeeds> {
    const todo = findTodoById(quest, todoId) as unknown as LeaseTodo | undefined;
    if (!todo) { return { resources: [], source: 'none', unknownPackages: [] }; }
    const listed = await listQuestProjects(quest).catch(() => undefined);
    const projects = listed?.projects ?? [];
    const repositories = listedRepositories();
    const own = (t: LeaseTodo): { packages: string[]; resources?: string[] } => ({ packages: t.scope?.projects ?? [], ...(Array.isArray(t.resources) ? { resources: t.resources } : {}) });
    return todoLeaseNeeds(own(todo), {
        packageResources: (name) => packageResourcesIn(projects, repositories, name),
        groupOf: () => {
            const group = todoPartOf(quest, todoId).map((ref) => findTodoById(quest, ref) as unknown as LeaseTodo | undefined).find((g) => !!g);
            return group ? own(group) : undefined;
        },
        releaseRepositories: () => {
            const release = releaseOfLeaseTodo(quest, todoId);
            if (!release) { return undefined; }
            const ids = readQuestProducts(liveReleaseContext().questsRoot, quest).find((p) => p.id === release.product)?.projects ?? [];
            const out = new Set<string>();
            for (const id of ids) {
                const r = packageResourcesIn(projects, repositories, id);
                if ('resources' in r) { for (const x of r.resources) { out.add(repositoryResourceOf(x)); } }
            }
            if (!out.size) { sayProductWithoutProjects(quest, release.release, release.product); }
            return [...out];
        },
        defaultResources: () => readDefaultResources(quest),
    });
}

/**
 * The release a todo belongs to (02b_rcy5): the release todo itself, or the release todo up its chain (its release phase
 * todos and their members by derived membership); undefined for a todo of no release.
 */
export function releaseOfLeaseTodo(quest: string, todoId: string): { release: string; product: string } | undefined {
    const { todo, chain } = modeChainOf({ quest, id: todoId }, liveModeTodo);
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
    const isRelease = (t: { group_kind?: string } | undefined): boolean => t?.group_kind === 'release' || t?.group_kind === 'release_phase';
    const release = (isRelease(todo) ? todo?.release : undefined) ?? chain.find(isRelease)?.release;
    if (!release?.includes('@')) { return undefined; }
    return { release, product: release.slice(0, release.lastIndexOf('@')) };
}

const saidWithoutProjects = new Set<string>();

/** Once per release: its product names no projects, so its work claims the quest's default resources. */
function sayProductWithoutProjects(quest: string, release: string, product: string): void {
    if (saidWithoutProjects.has(`${quest}/${release}`)) { return; }
    saidWithoutProjects.add(`${quest}/${release}`);
    const text = `The product ${product} of quest ${quest} names no projects: the work of release ${release} claims the quest's default resources instead of its product's repositories. Give the product its projects (tomAi_updateProduct) to block only them.`;
    logResource({ kind: 'claim', quest, detail: text });
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the module runs in tests without vscode
        void (require('vscode') as typeof import('vscode')).window.showInformationMessage(text);
    } catch { /* no window: the resource log has it */ }
}

/** The live ports of the queue's leases: this window's store and holdings, the lookups, the switch at its levels. */
export function liveQueueLeasePorts(): QueueLeasePorts {
    const noStore = (resources: readonly string[]): ClaimResult => ({ ok: true, claimed: [], conflicts: [], failures: [], notCoordinated: resources.map((resource) => ({ resource, reason: 'no lease store (no Tom root)' })) });
    return {
        claim: async (resources, holder) => liveLeaseStore()?.claim(resources, holder) ?? noStore(resources),
        check: async (resources, holder) => liveLeaseStore()?.check(resources, holder) ?? noStore(resources),
        release: async (holder, repositories, resources) => liveLeaseStore()?.release(holder, repositories, resources) ?? { released: [], failures: [] },
        needs: liveTodoLeaseNeeds,
        flags: (quest, id) => {
            const t = findTodoById(quest, id) as unknown as LeaseTodo | undefined;
            return { claimHold: t?.claim_hold === true, claimFree: t?.claim_free === true, wholeGroup: t?.leases === 'whole-group', ordered: t?.ordered === true };
        },
        memberWaitMs: () => {
            let wait: { firstSeconds?: number; nextSeconds?: number; retrySeconds?: number } | undefined;
            try { wait = loadSendToChatConfig()?.leases?.memberWait; } catch { wait = undefined; }
            const ms = (v: number | undefined, fallback: number): number => (typeof v === 'number' && v >= 0 ? v * 1000 : fallback);
            return { firstMs: ms(wait?.firstSeconds, DEFAULT_MEMBER_WAIT.firstMs), nextMs: ms(wait?.nextSeconds, DEFAULT_MEMBER_WAIT.nextMs), retryMs: ms(wait?.retrySeconds, DEFAULT_MEMBER_WAIT.retryMs) };
        },
        leaseSwitch: (quest, run) => {
            let runValue: unknown;
            try {
                // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the queue imports the tools' neighbours
                runValue = (require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance.runQueueSettings(run).leases;
            } catch { runValue = undefined; }
            let workspace: unknown;
            try { workspace = loadSendToChatConfig()?.leases?.enabled; } catch { workspace = undefined; }
            return resolveLeaseSwitch({ process: processSettingsRuntime.value(run, LEASES_SWITCH), run: runValue, quest: readQuestLeasesEnabled(quest), workspace });
        },
        mode: (quest, unit, run) => liveUnitMode(quest, unit, run).mode,
        holderBase: () => ({ machine: hostSlugOf(), window: windowId ?? 'w-unknown' }),
        holdingsAdd: (holder, repositories) => { liveLeaseHoldings()?.add(holder, repositories); },
        holdingsRemove: (holder) => { liveLeaseHoldings()?.remove(holder); },
        now: () => new Date(),
    };
}
