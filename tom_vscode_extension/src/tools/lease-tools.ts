/**
 * The lease tools (collab_execution 06_cex6; the queue's leases: services/queueLeases.ts, the store:
 * services/leaseStore.ts). They work for the queue item the calling turn runs in:
 *
 *   - tomAi_claimLeases — claim a resource the turn discovers in addition, waiting at most 15 minutes for another
 *     run's lease; after that the claim is handed over to the item (leasewait1): the agent ends its turn, the item
 *     waits for the resource with Proceed anyway and sends the prompt again; an item that cannot take it over (none
 *     runs the turn's stage any more) answers a plain timeout
 *   - tomAi_releaseLeases — give back what the tool claimed (all, or some); the rest goes with the item's others
 *   - tomAi_listLeases — the item's leases, or a repository's lease table
 *   - tomAi_claimReleaseLease — the release lease `named://release/<product>@<line>` for the item's release todo (02b_rcy5)
 */

import type { SharedToolDefinition } from './shared-tool-registry';
import { liveLeaseRepositories, liveLeaseStore, liveReleaseLeasePorts } from './leasesLive';
import { claimReleaseLease, lineOfVersion, parseReleaseLeaseResource, releaseLeaseResource, releaseReleaseLease, type ReleaseLeasePorts } from '../services/releaseLease';
import { findTodoById } from '../managers/questTodoManager';
import { readTodoProcess } from '../managers/todoProcessPositions';
import { processTodoOf } from '../utils/processItem';
import { leaseHandOverInstruction, queueLeasePorts, type HeldLeases, type LeaseHandOver, type LeaseWork, type QueueLeasePorts } from '../services/queueLeases';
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
    /** Hand a timed-out claim over to item `itemId` (leasewait1); false: it cannot take it over. */
    handOver?(itemId: string, handOver: LeaseHandOver): boolean;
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
            const heldBy = r.conflicts.map((c) => ({ resource: c.resource, held: c.held, holder: holderText(c.lease), stale: c.stale }));
            const holders = text.replace(/^waiting for leases: /, '');
            // The claim becomes the item's (leasewait1): it waits after the turn, with Proceed anyway, and sends the prompt again.
            const handedOver = deps.handOver?.(item.id, { resources, reason, ...(item.todo ? { todo: item.todo } : {}), at: deps.now().toISOString() }) === true;
            if (waited) { logResource({ kind: 'wait-end', resources, item: item.id, quest: item.quest, run: item.run, detail: `tomAi_claimLeases gave up after ${waitMinutes} minutes${handedOver ? ': handed over to the item' : ''}` }); }
            if (handedOver) {
                return refuse('timeout', leaseHandOverInstruction(resources, holders), { handedOver: true, heldBy, ...(r.failures.length ? { failures: r.failures } : {}) });
            }
            return refuse('timeout', `Not claimed within ${waitMinutes} minutes: ${holders}. Do not edit these resources: record a follow-up (tomAi_createQuestTodo) for the work that needs them.`, {
                heldBy,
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
        '`waitMinutes` it answers `timeout` with `heldBy` (resource, holder, stale) and `handedOver: true`: the claim is the item\'s now — ' +
        'do not edit those resources, do not set the todo blocked, end your turn with a note of what is left; the item waits for them ' +
        '(Proceed anyway is the user\'s) and sends your prompt again in your session. Without `handedOver` record a follow-up todo instead. ' +
        'Claimed for the item the turn runs in, released with its other leases (in a process item with the current ' +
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
// tomAi_claimReleaseLease (02b_rcy5)
// ---------------------------------------------------------------------------

/** The release todo as the tool reads it: its `release`, its kind and its `tom_specs` entry. */
export interface ReleaseLeaseTodo {
    release?: string;
    groupKind?: string;
    /** Its `tom_specs` entry: the lane and the variables; undefined when it has none. */
    specs?: { run?: string; variables: Record<string, string> };
}

export interface ReleaseLeaseToolDeps {
    ports(): ReleaseLeasePorts | undefined;
    item(): LeaseToolItem | undefined;
    /** The release todo of a queue item: the todo its process runs on, else its current todo. */
    releaseTodoOf(itemId: string): { quest: string; todoId: string } | undefined;
    releaseTodo(quest: string, todoId: string): ReleaseLeaseTodo | undefined;
}

export interface ClaimReleaseLeaseInput {
    product: string;
    line: string;
    release?: boolean;
}

/** A line as written (`1`, `1.x`, `1.2.0`) in the lease's form `<major>.x`. */
function lineOf(text: string | undefined): string | undefined {
    const t = (text ?? '').trim();
    if (/^\d+$/.test(t)) { return `${t}.x`; }
    if (/^\d+\.x$/.test(t)) { return t; }
    return t ? lineOfVersion(t) : undefined;
}

export async function claimReleaseLeaseImpl(deps: ReleaseLeaseToolDeps, input: ClaimReleaseLeaseInput): Promise<string> {
    const item = deps.item();
    if (!item) { return refuse('noItem', 'tomAi_claimReleaseLease works for the queue item the turn runs in, on its release todo: this turn runs in none (a chat prompt).'); }
    const product = String(input?.product ?? '').trim();
    const line = lineOf(String(input?.line ?? ''));
    if (!product) { return refuse('noProduct', '`product` names the product (as the `release` key writes it, e.g. `tom_uam`).'); }
    if (!line) { return refuse('invalidLine', `"${String(input?.line ?? '')}" is no line: write <major>.x (e.g. 1.x).`); }
    const ref = deps.releaseTodoOf(item.id);
    const todo = ref ? deps.releaseTodo(ref.quest, ref.todoId) : undefined;
    if (!ref || !todo || !todo.release || !todo.specs) {
        return refuse('noReleaseTodo', `The item ${item.id} runs on no release todo with a tom_specs process${ref ? ` (${ref.quest}/${ref.todoId} is none)` : ''}: the release lease is claimed for a release todo only.`);
    }
    const at = todo.release.lastIndexOf('@');
    const todoProduct = at > 0 ? todo.release.slice(0, at) : todo.release;
    const vars = todo.specs.variables;
    const version = vars['release-version'];
    const todoLine = lineOf(vars['release-line']) ?? lineOf(version) ?? lineOf(at > 0 ? todo.release.slice(at + 1) : undefined);
    if (product !== todoProduct || line !== todoLine) {
        return refuse('releaseMismatch', `The release todo ${ref.todoId} is ${todoProduct}'s line ${todoLine ?? '?'} (its tom_specs variables release-version ${version ?? '-'}, release-line ${vars['release-line'] ?? '-'}): it claims no lease for ${product}'s line ${line}.`, { releaseTodo: ref.todoId, product: todoProduct, line: todoLine ?? null });
    }
    const p = deps.ports();
    if (!p) { return refuse('noLeases', 'The leases are not available in this window (the extension has not activated them).'); }
    const versionText = version ?? (at > 0 ? todo.release.slice(at + 1) : '');
    const lane = todo.specs.run?.startsWith('rel-') ? todo.specs.run : `rel-${product}-${versionText.replace(/\./g, '_')}`;
    const owner = { quest: ref.quest, releaseTodoId: ref.todoId, lane };
    if (input.release === true) {
        const released = await releaseReleaseLease(p, product, line, owner, `tomAi_claimReleaseLease release from ${item.id}`);
        return answer({ ok: true, released, resource: releaseLeaseResource(product, line), releaseTodo: ref.todoId, lane });
    }
    if (vars['release-kind'] === 'emergency') {
        return answer({ ok: true, emergency: true, claimed: false, note: 'An emergency release claims no release lease: it runs beside the line\'s release.' });
    }
    const r = await claimReleaseLease(p, product, line, owner);
    if (!r.ok) { return refuse(r.code, r.error, { resource: r.resource, ...(r.code === 'held' ? { holder: r.holder } : {}) }); }
    return answer({ ok: true, claimed: r.resource, repository: r.repository, releaseTodo: ref.todoId, lane });
}

export const CLAIM_RELEASE_LEASE_TOOL: SharedToolDefinition<ClaimReleaseLeaseInput> = {
    name: 'tomAi_claimReleaseLease',
    displayName: 'Claim Release Lease',
    description:
        'Claim the release lease `named://release/<product>@<line>` (one release of a product line in work at a time) for the release ' +
        'todo of the queue item the turn runs in, or give it back with `release: true`. `product` as the `release` key writes it ' +
        '(`tom_uam`), `line` `<major>.x` (`1.x`; `1` and a version are read as their line). The todo\'s `tom_specs` variables ' +
        '`release-version` / `release-line` must name the same product and line. Never waits: a held lease is refused with `holder` ' +
        '(quest, release todo, lane, machine, claimed, renewed, stale; a stale lease still refuses until the user frees it). An ' +
        'emergency release (`release-kind` emergency) claims none. The holder is the lane `rel-<product>-<major>_<minor>_<patch>` and ' +
        'the release todo; it is renewed with the window\'s leases and released when the release completes, is withdrawn, reset or ' +
        'deleted. Refused: `noItem`, `noReleaseTodo`, `releaseMismatch`, `invalidLine`, `held`, `notCoordinated`, `failed`.',
    tags: ['leases', 'release', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['product', 'line'],
        properties: {
            product: { type: 'string', description: 'The product, e.g. `tom_uam`.' },
            line: { type: 'string', description: 'The line, `<major>.x`, e.g. `1.x`.' },
            release: { type: 'boolean', description: 'Give the lease back instead. Default false.' },
        },
    },
    execute: async (input) => claimReleaseLeaseImpl(liveReleaseLeaseToolDeps, input),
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
            leases: read.table.leases.map((l) => {
                const release = l.resources.map(parseReleaseLeaseResource).find((x) => !!x);
                return {
                    id: l.id, resources: l.resources, purpose: l.purpose, holder: l.holder, holderText: holderText(l), claimedAt: l.claimedAt, renewedAt: l.renewedAt, stale: isStale(l, now),
                    ...(release ? { release: { product: release.product, line: release.line, releaseTodo: l.holder.todo ?? null, lane: l.holder.run } } : {}),
                };
            }),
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
        'stale (30 minutes without renewal; it still holds); a release lease (`named://release/<product>@<line>`, in the table of the ' +
        'root\'s repository) with `release` {product, line, releaseTodo, lane}. Read-only.',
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
export const LEASE_TOOLS: SharedToolDefinition<any>[] = [CLAIM_LEASES_TOOL, RELEASE_LEASES_TOOL, LIST_LEASES_TOOL, CLAIM_RELEASE_LEASE_TOOL];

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
    handOver: (itemId, handOver) => liveQueue()?.handOverLeaseClaim(itemId, handOver) ?? false,
    readTable: async (key) => liveLeaseStore()?.read(key) ?? { ok: false, repository: key, code: 'notCoordinated', error: 'no lease store (no Tom root)' },
    repositoryKey: (ref) => {
        const byPath = liveLeaseRepositories().find((r) => r.path === ref.trim().replace(/\/+$/, ''));
        if (byPath) { return leaseKeyOfRemote(byPath.url); }
        try { return leaseRepositoryOf(ref, undefined) ?? leaseKeyOfRemote(ref); } catch { return leaseKeyOfRemote(ref); }
    },
    now: () => new Date(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

export const liveReleaseLeaseToolDeps: ReleaseLeaseToolDeps = {
    ports: liveReleaseLeasePorts,
    item: liveLeaseToolDeps.item,
    releaseTodoOf: (itemId) => {
        const q = liveQueue();
        const item = q?.leaseToolItem(itemId);
        if (!item) { return undefined; }
        const process = q?.getById(itemId)?.process;
        if (process) { const [quest, todoId] = processTodoOf(process, item.quest); return { quest, todoId }; }
        return item.todo ? { quest: item.quest, todoId: item.todo } : undefined;
    },
    releaseTodo: (quest, todoId) => {
        // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
        const t = findTodoById(quest, todoId) as unknown as { release?: string; group_kind?: string } | undefined;
        if (!t) { return undefined; }
        const rec = readTodoProcess({ quest, todoId, process: 'tom_specs' });
        return { release: t.release, groupKind: t.group_kind, ...(rec ? { specs: { run: rec.run, variables: rec.variables } } : {}) };
    },
};
