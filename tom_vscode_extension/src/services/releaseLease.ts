/**
 * The release lease (release_cycles 02b_rcy5; the lease engine: services/leaseStore.ts): a release holds
 * `named://release/<product>@<line>` for its whole life, so two releases of one line cannot start at once.
 *
 * - **`<product>`** is the product as the `release` key writes it (`tom_uam` in `tom_uam@1.1.0`), **`<line>`** the line
 *   `<major>.x` (`1.x`). The lease lives in the table of the repository chosen for named resources.
 * - **The holder** is the release's lane `rel-<product>-<major>_<minor>_<patch>` and its release todo, on this machine
 *   and window (no queue item: the lease outlives every item). It is renewed like every lease while a window of the
 *   quest is open; gone stale it still refuses a second start until the user frees it.
 * - **Claimed** by the release start ({@link claimAtReleaseStart}: claimed after the release todo exists and before
 *   `tom_specs` starts on it; a refusal undoes the start) or by the tool tomAi_claimReleaseLease. It never waits.
 * - **Released** when the release todo's `tom_specs` process completes, when its process is reset, when the release
 *   is withdrawn, and when the release todo is deleted: {@link reconcileReleaseLeases} looks at every release lease
 *   this window holds (on a todo file change, with each renewal, at activation) and releases those whose release
 *   ended; each release is a resource log entry.
 * - **An emergency release claims no lease** and runs beside the line's release.
 *
 * vscode-free.
 */

import type { ClaimResult, LeaseFailure, ReadTable } from './leaseStore';
import type { HoldingsFile } from './leaseStore';
import { logResource } from './resourceLog';
import { holderText } from '../utils/leasePolicy';
import { isStale, type Lease, type LeaseHolder } from '../utils/leaseTable';

/** The prefix of a release lease's name. */
export const RELEASE_LEASE_PREFIX = 'named://release/';

/** The lease of `product`'s line `line`: `named://release/<product>@<line>`. */
export function releaseLeaseResource(product: string, line: string): string {
    return `${RELEASE_LEASE_PREFIX}${product}@${line}`;
}

/** A release lease's product and line; undefined for another resource. */
export function parseReleaseLeaseResource(resource: string): { product: string; line: string } | undefined {
    if (!resource.startsWith(RELEASE_LEASE_PREFIX)) { return undefined; }
    const rest = resource.slice(RELEASE_LEASE_PREFIX.length);
    const at = rest.lastIndexOf('@');
    return at > 0 ? { product: rest.slice(0, at), line: rest.slice(at + 1) } : undefined;
}

/** The line of a version: `<major>.x`. */
export function lineOfVersion(version: string): string | undefined {
    const m = /^(\d+)\.\d+\.\d+/.exec(version.trim());
    return m ? `${m[1]}.x` : undefined;
}

/** What the release lease works with. */
export interface ReleaseLeasePorts {
    store: {
        claim(resources: readonly string[], holder: LeaseHolder): Promise<ClaimResult>;
        release(holder: LeaseHolder, repositories: readonly string[], resources?: readonly string[]): Promise<{ released: string[]; failures: LeaseFailure[] }>;
        read(key: string): Promise<ReadTable>;
    };
    /** The repository holding the named resources (its key). */
    namedRepository(): string | undefined;
    holderBase(): { machine: string; window: string };
    /** This window's holdings (the renewal). */
    holdings?: Pick<HoldingsFile, 'add' | 'remove' | 'read'>;
    now(): Date;
}

/** Who a release lease is held for. */
export interface ReleaseLeaseOwner {
    quest: string;
    releaseTodoId: string;
    /** The release's lane `rel-<product>-<major>_<minor>_<patch>`. */
    lane: string;
}

/** The holder of a release lease. */
export function releaseLeaseHolder(p: Pick<ReleaseLeasePorts, 'holderBase'>, owner: ReleaseLeaseOwner): LeaseHolder {
    const base = p.holderBase();
    return { machine: base.machine, window: base.window, quest: owner.quest, run: owner.lane, item: null, todo: owner.releaseTodoId, group: null, feature: null };
}

/** The holder of a refusal as it is answered: quest, release todo, lane, machine, claimed, renewed, stale. */
export interface ReleaseLeaseHolderInfo {
    quest: string;
    releaseTodo: string | null;
    lane: string;
    machine: string;
    claimedAt: string;
    renewedAt: string;
    stale: boolean;
    text: string;
}

function holderInfo(lease: Lease, now: Date): ReleaseLeaseHolderInfo {
    return {
        quest: lease.holder.quest, releaseTodo: lease.holder.todo ?? null, lane: lease.holder.run, machine: lease.holder.machine,
        claimedAt: lease.claimedAt, renewedAt: lease.renewedAt, stale: isStale(lease, now), text: holderText(lease),
    };
}

export type ReleaseLeaseClaim =
    | { ok: true; resource: string; repository: string; lease: Lease }
    | { ok: false; code: 'held'; resource: string; error: string; holder: ReleaseLeaseHolderInfo }
    | { ok: false; code: 'notCoordinated' | 'failed'; resource: string; error: string };

/**
 * Claim `named://release/<product>@<line>` for `owner` at once: refused while another release holds it (a stale one
 * too: only the user frees it), naming the holder. The same lane and release todo claiming again keep their lease.
 */
export async function claimReleaseLease(p: ReleaseLeasePorts, product: string, line: string, owner: ReleaseLeaseOwner): Promise<ReleaseLeaseClaim> {
    const resource = releaseLeaseResource(product, line);
    const holder = releaseLeaseHolder(p, owner);
    const r = await p.store.claim([resource], holder);
    if (r.ok && r.claimed.length) {
        const repository = r.claimed[0].repository;
        p.holdings?.add(holder, [repository]);
        return { ok: true, resource, repository, lease: r.claimed[0].lease };
    }
    if (r.conflicts.length) {
        const info = holderInfo(r.conflicts[0].lease, p.now());
        return {
            ok: false, code: 'held', resource, holder: info,
            error: `${product}'s line ${line} has a release in work: ${resource} is held by the release todo ${info.releaseTodo ?? '?'} in lane ${info.lane} of quest ${info.quest} on ${info.machine}, claimed ${info.claimedAt}, renewed ${info.renewedAt}${info.stale ? ' (stale: only you free it)' : ''}.`,
        };
    }
    if (r.failures.length) { return { ok: false, code: 'failed', resource, error: r.failures.map((f) => `${f.repository}: ${f.error}`).join('; ') }; }
    return { ok: false, code: 'notCoordinated', resource, error: r.notCoordinated.map((n) => n.reason).join('; ') || 'no repository holds the named resources' };
}

/** Release `named://release/<product>@<line>` held for `owner`; answers whether it was held. */
export async function releaseReleaseLease(p: ReleaseLeasePorts, product: string, line: string, owner: ReleaseLeaseOwner, why = 'released'): Promise<boolean> {
    const repository = p.namedRepository();
    if (!repository) { return false; }
    const resource = releaseLeaseResource(product, line);
    const holder = releaseLeaseHolder(p, owner);
    const r = await p.store.release(holder, [repository], [resource]);
    p.holdings?.remove(holder);
    if (r.released.length) {
        logResource({ kind: 'release', repository, resources: [resource], holder: `${owner.quest}/${owner.lane}/${owner.releaseTodoId}`, quest: owner.quest, run: owner.lane, detail: `release lease: ${why}` });
    }
    return r.released.length > 0;
}

/** The release lease of `product`'s line `line`, with its holder; undefined when nobody holds it. */
export async function releaseLeaseOf(p: ReleaseLeasePorts, product: string, line: string): Promise<{ lease: Lease; holder: ReleaseLeaseHolderInfo } | undefined> {
    const repository = p.namedRepository();
    if (!repository) { return undefined; }
    const read = await p.store.read(repository);
    if (!read.ok) { return undefined; }
    const resource = releaseLeaseResource(product, line);
    const lease = read.table.leases.find((l) => l.resources.includes(resource));
    return lease ? { lease, holder: holderInfo(lease, p.now()) } : undefined;
}

/** A release start's step for the lease: what it claims and how it undoes itself. */
export interface ReleaseStartLeaseStep {
    product: string;
    version: string;
    kind: 'emergency' | 'patch' | 'minor' | 'major' | string;
    owner: ReleaseLeaseOwner;
    /** Undo the start so far (the folder and the release todo), when the claim is refused. */
    undo(): Promise<void>;
}

/**
 * The release start's lease step (tomAi_startRelease, after the release todo exists and before `tom_specs` starts on
 * it): an emergency claims nothing; another kind claims the line's lease, and a refusal undoes the start and is
 * answered as it is.
 */
export async function claimAtReleaseStart(p: ReleaseLeasePorts, step: ReleaseStartLeaseStep): Promise<{ ok: true; resource?: string; emergency?: true } | Exclude<ReleaseLeaseClaim, { ok: true }> & { undone: true }> {
    if (step.kind === 'emergency') { return { ok: true, emergency: true }; }
    const line = lineOfVersion(step.version);
    if (!line) {
        await step.undo();
        return { ok: false, code: 'failed', resource: '', error: `"${step.version}" is no version (<major>.<minor>.<patch>)`, undone: true };
    }
    const r = await claimReleaseLease(p, step.product, line, step.owner);
    if (r.ok) { return { ok: true, resource: r.resource }; }
    await step.undo();
    return { ...r, undone: true };
}

/** Where a release todo stands, for its lease. */
export type ReleaseTodoState = 'active' | 'gone' | 'completed' | 'reset' | 'withdrawn';

/**
 * Release every release lease this window holds whose release ended: its release todo `gone` (deleted), its
 * `tom_specs` process `completed` or `reset`, or the release `withdrawn`. Answers what was released and why.
 */
export async function reconcileReleaseLeases(p: ReleaseLeasePorts, stateOf: (quest: string, releaseTodoId: string) => ReleaseTodoState): Promise<Array<{ resource: string; owner: ReleaseLeaseOwner; why: ReleaseTodoState }>> {
    const repository = p.namedRepository();
    if (!repository || !p.holdings) { return []; }
    const read = await p.store.read(repository);
    if (!read.ok) { return []; }
    const base = p.holderBase();
    const out: Array<{ resource: string; owner: ReleaseLeaseOwner; why: ReleaseTodoState }> = [];
    for (const lease of read.table.leases) {
        const h = lease.holder;
        if (h.machine !== base.machine || h.window !== base.window || !h.todo || h.item) { continue; }
        for (const resource of lease.resources) {
            const parsed = parseReleaseLeaseResource(resource);
            if (!parsed) { continue; }
            const owner = { quest: h.quest, releaseTodoId: h.todo, lane: h.run };
            const why = stateOf(h.quest, h.todo);
            if (why === 'active') { continue; }
            if (await releaseReleaseLease(p, parsed.product, parsed.line, owner, `its release ended (${why})`)) { out.push({ resource, owner, why }); }
        }
    }
    return out;
}
