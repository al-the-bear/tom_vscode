/**
 * The lease tools (collab_execution 06_cex6; the queue's leases: services/queueLeases.ts, the store:
 * services/leaseStore.ts). They work for the queue item the calling turn runs in:
 *
 *   - tomAi_claimLeases — claim a resource the turn discovers in addition, waiting at most 15 minutes for another
 *     run's lease; after that it fails, naming who holds what (the agent records a follow-up)
 *   - tomAi_releaseLeases — give back what the tool claimed (all, or some); the rest goes with the item's others
 *   - tomAi_listLeases — the item's leases, or a repository's lease table
 */

import type { SharedToolDefinition } from './shared-tool-registry';
import { liveLeaseRepositories, liveLeaseStore } from './leasesLive';
import { queueLeasePorts, type HeldLeases, type LeaseWork, type QueueLeasePorts } from '../services/queueLeases';
import { leaseKeyOfRemote, type ReadTable } from '../services/leaseStore';
import { currentQueueItemId } from '../services/userWaits';
import { logResource } from '../services/resourceLog';
import { CLAIM_TOOL_MAX_WAIT_MINUTES, holderText, waitingText } from '../utils/leasePolicy';
import { isStale, leaseRepositoryOf, leaseRetryDelayMs, type LeaseHolder } from '../utils/leaseTable';
import { formatTodoResource, parseTodoResource, TodoResourceError } from '../utils/todoResource';

/** The queue item a tool call works for. */
export interface LeaseToolItem {
    id: string;
    quest: string;
    run: string;
    todo?: string;
}

export interface LeaseToolDeps {
    ports(): QueueLeasePorts | undefined;
    /** The queue item the calling turn runs in; undefined outside the queue. */
    item(): LeaseToolItem | undefined;
    record(itemId: string, held: HeldLeases): void;
    release(itemId: string, resources?: readonly string[]): Promise<string[]>;
    leaseWork(itemId: string): LeaseWork | undefined;
    /** A repository's lease table (its key `git://<server>/<owner>/<repository>`). */
    readTable(key: string): Promise<ReadTable>;
    /** A repos.yaml path or remote as its key; undefined when it names no repository. */
    repositoryKey(ref: string): string | undefined;
    now(): Date;
    sleep(ms: number): Promise<void>;
}

const answer = (value: unknown): string => JSON.stringify(value, null, 2);
const refuse = (code: string, error: string, extra: Record<string, unknown> = {}): string => answer({ ok: false, code, error, ...extra });

const NO_ITEM = 'The lease tools work for the queue item the turn runs in: this turn runs in none (a chat prompt). Leases are the queue\'s; an item\'s own are claimed before its work is sent.';

// ---------------------------------------------------------------------------
// tomAi_claimLeases
// ---------------------------------------------------------------------------

export interface ClaimLeasesInput {
    resources: string[];
    reason: string;
    waitMinutes?: number;
}

export async function claimLeasesImpl(deps: LeaseToolDeps, input: ClaimLeasesInput): Promise<string> {
    const item = deps.item();
    if (!item) { return refuse('noItem', NO_ITEM); }
    const p = deps.ports();
    if (!p) { return refuse('noLeases', 'The leases are not available in this window (the extension has not activated them).'); }
    if (!Array.isArray(input?.resources) || !input.resources.length) { return refuse('noResources', '`resources` names nothing to claim.'); }
    const reason = String(input.reason ?? '').trim();
    if (!reason) { return refuse('noReason', '`reason` says why the turn needs them; it is required.'); }
    const waitMinutes = input.waitMinutes ?? CLAIM_TOOL_MAX_WAIT_MINUTES;
    if (typeof waitMinutes !== 'number' || !(waitMinutes >= 0) || waitMinutes > CLAIM_TOOL_MAX_WAIT_MINUTES) {
        return refuse('invalidWait', `\`waitMinutes\` is 0 to ${CLAIM_TOOL_MAX_WAIT_MINUTES}.`);
    }
    const resources: string[] = [];
    for (const r of input.resources) {
        try { resources.push(formatTodoResource(parseTodoResource(String(r)))); } catch (e) {
            if (e instanceof TodoResourceError) { return refuse('invalidResource', `"${String(r)}" is no resource: ${e.message}`, { resource: r }); }
            throw e;
        }
    }
    const base = p.holderBase();
    const holder: LeaseHolder = { machine: base.machine, window: base.window, quest: item.quest, run: item.run, item: item.id, todo: null, group: null, feature: null };
    const started = deps.now().getTime();
    const deadline = started + waitMinutes * 60_000;
    let waited = false;
    for (let attempt = 0; ; attempt++) {
        const r = await p.claim(resources, holder);
        if (r.ok) {
            if (r.claimed.length) {
                deps.record(item.id, { scope: 'tool', holder, resources: r.claimed.flatMap((c) => c.lease.resources.filter((x) => resources.includes(x))), repositories: r.claimed.map((c) => c.repository) });
                p.holdingsAdd?.(holder, r.claimed.map((c) => c.repository));
            }
            if (waited) { logResource({ kind: 'wait-end', resources, item: item.id, quest: item.quest, run: item.run, detail: `tomAi_claimLeases: ${reason}` }); }
            return answer({
                ok: true, claimed: r.claimed.flatMap((c) => c.lease.resources.filter((x) => resources.includes(x))), reason,
                waitedMinutes: Math.round((deps.now().getTime() - started) / 6_000) / 10,
                ...(r.notCoordinated.length ? { notCoordinated: r.notCoordinated } : {}),
            });
        }
        const text = r.conflicts.length ? waitingText(r.conflicts) : `waiting for leases: ${r.failures.map((f) => `${f.repository}: ${f.error}`).join('; ')}`;
        const left = deadline - deps.now().getTime();
        if (left <= 0) {
            if (waited) { logResource({ kind: 'wait-end', resources, item: item.id, quest: item.quest, run: item.run, detail: `tomAi_claimLeases gave up after ${waitMinutes} minutes` }); }
            return refuse('timeout', `Not claimed within ${waitMinutes} minutes: ${text.replace(/^waiting for leases: /, '')}. Do not edit these resources: record a follow-up (tomAi_createQuestTodo) for the work that needs them.`, {
                heldBy: r.conflicts.map((c) => ({ resource: c.resource, held: c.held, holder: holderText(c.lease), stale: c.stale })),
                ...(r.failures.length ? { failures: r.failures } : {}),
            });
        }
        if (!waited) { logResource({ kind: 'wait-start', resources, item: item.id, quest: item.quest, run: item.run, detail: `tomAi_claimLeases (${reason}): ${text}` }); }
        waited = true;
        await deps.sleep(Math.min(leaseRetryDelayMs(attempt), left));
    }
}

export const CLAIM_LEASES_TOOL: SharedToolDefinition<ClaimLeasesInput> = {
    name: 'tomAi_claimLeases',
    displayName: 'Claim Leases',
    description:
        'Claim leases on resources the turn needs beyond what its queue item claimed before it was sent (the extension claims the todo\'s ' +
        'own). `resources` in the resource notation (`git://<server>/<owner>/<repository>[@<branch>][#<path>]`, `named://<name>`), ' +
        '`reason`, `waitMinutes` (0 to 15, default 15). While another run holds one, it waits and tries again (30 s growing to 2 min); after ' +
        '`waitMinutes` it fails with `timeout` and `heldBy` (resource, holder, stale): then do not edit those resources and record a ' +
        'follow-up todo instead. Claimed for the item the turn runs in, released with its other leases (in a process item with the current ' +
        'todo\'s) or by tomAi_releaseLeases. Refused: `noItem` (a turn outside the queue), `invalidResource`, `noResources`, `noReason`, ' +
        '`invalidWait`. Answers `{ok, claimed, waitedMinutes, notCoordinated?}`.',
    tags: ['leases', 'queue', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['resources', 'reason'],
        properties: {
            resources: { type: 'array', items: { type: 'string' }, description: 'The resources, in the resource notation.' },
            reason: { type: 'string', description: 'Why the turn needs them (shown to the holders and in the resource log).' },
            waitMinutes: { type: 'number', description: 'How long to wait for another run\'s lease, 0 to 15. Default 15.' },
        },
    },
    execute: async (input) => claimLeasesImpl(liveLeaseToolDeps, input),
};

// ---------------------------------------------------------------------------
// tomAi_releaseLeases
// ---------------------------------------------------------------------------

export interface ReleaseLeasesInput {
    resources?: string[];
}

export async function releaseLeasesImpl(deps: LeaseToolDeps, input: ReleaseLeasesInput): Promise<string> {
    const item = deps.item();
    if (!item) { return refuse('noItem', NO_ITEM); }
    let only: string[] | undefined;
    if (input?.resources !== undefined) {
        only = [];
        for (const r of input.resources) {
            try { only.push(formatTodoResource(parseTodoResource(String(r)))); } catch (e) {
                if (e instanceof TodoResourceError) { return refuse('invalidResource', `"${String(r)}" is no resource: ${e.message}`, { resource: r }); }
                throw e;
            }
        }
    }
    const released = await deps.release(item.id, only);
    return answer({ ok: true, released, ...(only && released.length < only.length ? { notHeld: only.filter((r) => !released.includes(r)) } : {}) });
}

export const RELEASE_LEASES_TOOL: SharedToolDefinition<ReleaseLeasesInput> = {
    name: 'tomAi_releaseLeases',
    displayName: 'Release Leases',
    description:
        'Give back leases tomAi_claimLeases claimed for the queue item the turn runs in: `resources` (the resource notation) or, without it, ' +
        'all of them. The item\'s own leases (its todo\'s, its group\'s) stay until its work ends. Answers `{ok, released, notHeld?}` ' +
        '(resources named that the tool did not claim). Refused: `noItem` (a turn outside the queue), `invalidResource`.',
    tags: ['leases', 'queue', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        properties: {
            resources: { type: 'array', items: { type: 'string' }, description: 'Only these; default all the tool claimed.' },
        },
    },
    execute: async (input) => releaseLeasesImpl(liveLeaseToolDeps, input),
};

// ---------------------------------------------------------------------------
// tomAi_listLeases
// ---------------------------------------------------------------------------

export interface ListLeasesInput {
    repository?: string;
}

export async function listLeasesImpl(deps: LeaseToolDeps, input: ListLeasesInput): Promise<string> {
    if (input?.repository) {
        const key = deps.repositoryKey(input.repository);
        if (!key) { return refuse('unknownRepository', `"${input.repository}" names no repository: a repos.yaml path, its remote or a resource of it.`); }
        const read = await deps.readTable(key);
        if (!read.ok) { return refuse(read.code, read.error, { repository: key }); }
        const now = deps.now();
        return answer({
            ok: true, repository: key, count: read.table.leases.length,
            leases: read.table.leases.map((l) => ({ id: l.id, resources: l.resources, purpose: l.purpose, holder: l.holder, holderText: holderText(l), claimedAt: l.claimedAt, renewedAt: l.renewedAt, stale: isStale(l, now) })),
        });
    }
    const item = deps.item();
    if (!item) { return refuse('noItem', `${NO_ITEM} Name a \`repository\` to read its lease table.`); }
    const work = deps.leaseWork(item.id);
    return answer({
        ok: true, item: item.id, quest: item.quest, run: item.run,
        held: (work?.held ?? []).map((h) => ({ scope: h.scope, resources: h.resources, repositories: h.repositories, ...(h.holder.todo ? { todo: h.holder.todo } : {}), ...(h.holder.group ? { group: h.holder.group } : {}) })),
        ...(work?.wait ? { waiting: work.wait } : {}),
        ...(work?.notProtected?.length ? { notProtected: work.notProtected } : {}),
        ...(work?.notCoordinated?.length ? { notCoordinated: work.notCoordinated } : {}),
        ...(work?.unknownPackages?.length ? { unknownPackages: work.unknownPackages } : {}),
    });
}

export const LIST_LEASES_TOOL: SharedToolDefinition<ListLeasesInput> = {
    name: 'tomAi_listLeases',
    displayName: 'List Leases',
    description:
        'The leases of the queue item the turn runs in — what it holds per scope (item: its todo; group; todo: the current todo of a walk ' +
        'or process loop; hold; tool: claimed with tomAi_claimLeases), what it waits for, what it works on unprotected (Proceed anyway), ' +
        'not coordinated, unknown packages — or, with `repository` (a repos.yaml path, its remote, or a resource of it), that repository\'s ' +
        'lease table: each lease with its resources, purpose, holder (machine, window, quest, run, item, todo, group), claimed, renewed and ' +
        'stale (30 minutes without renewal; it still holds). Read-only.',
    tags: ['leases', 'queue', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: {
        type: 'object',
        properties: {
            repository: { type: 'string', description: 'A repository: its repos.yaml path, remote, or a resource in it. Default: the item\'s leases.' },
        },
    },
    execute: async (input) => listLeasesImpl(liveLeaseToolDeps, input),
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const LEASE_TOOLS: SharedToolDefinition<any>[] = [CLAIM_LEASES_TOOL, RELEASE_LEASES_TOOL, LIST_LEASES_TOOL];

// ---------------------------------------------------------------------------
// Live
// ---------------------------------------------------------------------------

function liveQueue(): typeof import('../managers/promptQueueManager').PromptQueueManager.prototype | undefined {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the queue imports the tools' neighbours
        return (require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance;
    } catch { return undefined; }
}

export const liveLeaseToolDeps: LeaseToolDeps = {
    ports: queueLeasePorts,
    item: () => {
        const id = currentQueueItemId();
        return id ? liveQueue()?.leaseToolItem(id) : undefined;
    },
    record: (itemId, held) => { liveQueue()?.recordToolLeases(itemId, held); },
    release: async (itemId, resources) => liveQueue()?.releaseToolLeases(itemId, resources) ?? [],
    leaseWork: (itemId) => liveQueue()?.leaseWorkOf(itemId),
    readTable: async (key) => liveLeaseStore()?.read(key) ?? { ok: false, repository: key, code: 'notCoordinated', error: 'no lease store (no Tom root)' },
    repositoryKey: (ref) => {
        const byPath = liveLeaseRepositories().find((r) => r.path === ref.trim().replace(/\/+$/, ''));
        if (byPath) { return leaseKeyOfRemote(byPath.url); }
        try { return leaseRepositoryOf(ref, undefined) ?? leaseKeyOfRemote(ref); } catch { return leaseKeyOfRemote(ref); }
    },
    now: () => new Date(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};
