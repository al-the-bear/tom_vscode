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
import { liveReleaseContext } from './spec-release-tools';
import { HoldingsFile, LeaseRenewer, LeaseStore, leaseKeyOfRemote, type ClaimResult, type LeaseRepository, type RenewalEvents } from '../services/leaseStore';
import type { QueueLeasePorts } from '../services/queueLeases';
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
    return () => renewer.stop();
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
            const { chain } = modeChainOf({ quest, id: todoId }, liveModeTodo);
            const release = chain.find((t) => t.group_kind === 'release' || t.group_kind === 'release_phase')?.release;
            const product = release?.includes('@') ? release.slice(0, release.lastIndexOf('@')) : undefined;
            const ids = product ? readQuestProducts(liveReleaseContext().questsRoot, quest).find((p) => p.id === product)?.projects ?? [] : [];
            if (!ids.length) { return undefined; }
            const out = new Set<string>();
            for (const id of ids) {
                const r = packageResourcesIn(projects, repositories, id);
                if ('resources' in r) { for (const x of r.resources) { out.add(repositoryResourceOf(x)); } }
            }
            return [...out];
        },
        defaultResources: () => readDefaultResources(quest),
    });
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
            return { claimHold: t?.claim_hold === true, claimFree: t?.claim_free === true };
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
