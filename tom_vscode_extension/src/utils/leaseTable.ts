/**
 * The lease table of a repository (collab_execution 06_cex4, caf part leases; the store: services/leaseStore.ts):
 * who works on which resources, so two runs — also on two machines — do not work on the same ones. Pure.
 *
 * - **The table:** `{format: 1, leases: [...]}`, each lease with its id, resources (the resource notation's normal
 *   form, utils/todoResource.ts), purpose (`work`, or `merge` for a release-branch merge), holder (machine, window,
 *   quest, run, item, todo, group, feature), claimed and renewed times.
 * - **The overlap rule** is the resource notation's ({@link todoResourcesOverlap}): one path a prefix of the other by
 *   whole segments, a branch only with the same branch and a whole-repository claim, release assets and named
 *   resources by the same prefix rule, different types never.
 * - **The same holder never conflicts with itself:** a group or feature re-entering its own lease, an item claiming
 *   more ({@link sameHolder}).
 * - **Stale** after 30 minutes without renewal ({@link isStale}); a stale lease still holds — only the user frees it.
 * - **Which table a resource belongs to:** its repository's (`git://<server>/<owner>/<repository>`), a named
 *   resource the table of the repository chosen for them ({@link leaseRepositoryOf}); claims across repositories go
 *   in the fixed order of those keys.
 */

import {
    formatTodoResource, tryParseTodoResource, todoResourcesOverlap, type TodoResource,
} from './todoResource';

/** The table's format. */
export const LEASE_TABLE_FORMAT = 1;

/** The ref that holds a repository's table, and the private ref it is fetched into. */
export const LEASE_REF = 'refs/tom-leases/table';
export const LEASE_LOCAL_REF = 'refs/tom-leases-local/table';

/** A lease is stale after this long without renewal. */
export const LEASE_STALE_MS = 30 * 60 * 1000;
/** A window renews its leases this often. */
export const LEASE_RENEW_MS = 15 * 60 * 1000;

export type LeasePurpose = 'work' | 'merge';

/** Whose work a lease protects. */
export interface LeaseHolder {
    machine: string;
    window: string;
    quest: string;
    run: string;
    item?: string | null;
    todo?: string | null;
    group?: string | null;
    feature?: string | null;
}

export interface Lease {
    id: string;
    resources: string[];
    purpose: LeasePurpose;
    holder: LeaseHolder;
    claimedAt: string;
    renewedAt: string;
}

export interface LeaseTable {
    format: number;
    leases: Lease[];
}

/** An empty table. */
export function emptyLeaseTable(): LeaseTable {
    return { format: LEASE_TABLE_FORMAT, leases: [] };
}

// ---------------------------------------------------------------------------
// Reading and writing the JSON
// ---------------------------------------------------------------------------

export type ParsedLeaseTable = { ok: true; table: LeaseTable } | { ok: false; reason: string };

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const opt = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/**
 * A table read from a ref's commit message; not ok (the table is unreadable: no claim writes over it) for bad JSON,
 * an unknown format, a lease without its fields, a resource the notation refuses.
 */
export function parseLeaseTable(text: string): ParsedLeaseTable {
    let raw: unknown;
    try { raw = JSON.parse(text); } catch (e) { return { ok: false, reason: `not JSON: ${(e as Error).message}` }; }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { return { ok: false, reason: 'not a JSON object' }; }
    const r = raw as Record<string, unknown>;
    if (r.format !== LEASE_TABLE_FORMAT) { return { ok: false, reason: `unknown format ${JSON.stringify(r.format)} (this extension reads ${LEASE_TABLE_FORMAT})` }; }
    if (!Array.isArray(r.leases)) { return { ok: false, reason: 'no `leases` list' }; }
    const leases: Lease[] = [];
    for (const [i, l] of r.leases.entries()) {
        const e = l as Record<string, unknown> | null;
        const h = e?.holder as Record<string, unknown> | undefined;
        const id = str(e?.id);
        if (!e || !id || !Array.isArray(e.resources) || !h || !str(h.machine) || !str(h.window) || !str(h.quest) || !str(h.run)
            || !str(e.claimedAt) || !str(e.renewedAt) || (e.purpose !== 'work' && e.purpose !== 'merge')) {
            return { ok: false, reason: `lease ${i + 1} lacks its fields (id, resources, purpose, holder machine/window/quest/run, claimedAt, renewedAt)` };
        }
        const resources: string[] = [];
        for (const res of e.resources) {
            const parsed = typeof res === 'string' ? tryParseTodoResource(res) : undefined;
            if (!parsed) { return { ok: false, reason: `lease ${id}: the resource ${JSON.stringify(res)} is no resource` }; }
            resources.push(formatTodoResource(parsed));
        }
        leases.push({
            id, resources, purpose: e.purpose,
            holder: { machine: str(h.machine)!, window: str(h.window)!, quest: str(h.quest)!, run: str(h.run)!, item: opt(h.item), todo: opt(h.todo), group: opt(h.group), feature: opt(h.feature) },
            claimedAt: str(e.claimedAt)!, renewedAt: str(e.renewedAt)!,
        });
    }
    return { ok: true, table: { format: LEASE_TABLE_FORMAT, leases } };
}

/** The table as its commit message. */
export function formatLeaseTable(table: LeaseTable): string {
    return `${JSON.stringify({ format: LEASE_TABLE_FORMAT, leases: table.leases }, null, 2)}\n`;
}

// ---------------------------------------------------------------------------
// Holders, staleness, overlap
// ---------------------------------------------------------------------------

/**
 * Whether two holders are the same work: the same group (a group re-entering its own lease), the same feature, else
 * the same item of the same window on the same machine.
 */
export function sameHolder(a: LeaseHolder, b: LeaseHolder): boolean {
    if (a.group && b.group) { return a.quest === b.quest && a.group === b.group; }
    if (a.feature && b.feature) { return a.feature === b.feature; }
    return a.machine === b.machine && a.window === b.window && a.quest === b.quest && a.run === b.run && (a.item ?? null) === (b.item ?? null);
}

/** Whether two holders are exactly the same (one lease entry holds them). */
export function identicalHolder(a: LeaseHolder, b: LeaseHolder): boolean {
    const key = (h: LeaseHolder): string => JSON.stringify([h.machine, h.window, h.quest, h.run, h.item ?? null, h.todo ?? null, h.group ?? null, h.feature ?? null]);
    return key(a) === key(b);
}

/** Whether a lease has gone 30 minutes without renewal at `now`. */
export function isStale(lease: Pick<Lease, 'renewedAt'>, now: Date): boolean {
    const renewed = Date.parse(lease.renewedAt);
    return Number.isNaN(renewed) || now.getTime() - renewed > LEASE_STALE_MS;
}

/** A resource in its parts; throws for one the notation refuses. */
function parsed(resource: string): TodoResource {
    const r = tryParseTodoResource(resource);
    if (!r) { throw new Error(`"${resource}" is no resource in the resource notation`); }
    return r;
}

/** Whether two resources (strings in the notation) overlap. */
export function resourcesOverlap(a: string, b: string): boolean {
    return todoResourcesOverlap(parsed(a), parsed(b));
}

/** One resource held by another holder. */
export interface LeaseConflict {
    /** The resource asked for. */
    resource: string;
    /** The resource of the lease it overlaps. */
    held: string;
    lease: Lease;
    stale: boolean;
}

/** The leases of other holders that `resources` overlap (a stale lease still holds). */
export function leaseConflicts(table: LeaseTable, holder: LeaseHolder, resources: readonly string[], now: Date): LeaseConflict[] {
    const out: LeaseConflict[] = [];
    for (const lease of table.leases) {
        if (sameHolder(lease.holder, holder)) { continue; }
        for (const resource of resources) {
            const held = lease.resources.find((h) => resourcesOverlap(resource, h));
            if (held) { out.push({ resource, held, lease, stale: isStale(lease, now) }); }
        }
    }
    return out;
}

// ---------------------------------------------------------------------------
// Claim, renew, release, free
// ---------------------------------------------------------------------------

export type LeaseClaimOutcome = { ok: true; table: LeaseTable; lease: Lease } | { ok: false; conflicts: LeaseConflict[] };

/** A lease id: `l-<time>-<machine>-<4 random letters>`. */
export function newLeaseId(now: Date, machine: string, random: () => number = Math.random): string {
    const tail = Array.from({ length: 4 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(random() * 36)]).join('');
    return `l-${now.toISOString().replace(/\.\d{3}Z$/, 'Z')}-${machine}-${tail}`;
}

/**
 * Claim `resources` for `holder` in `table`: refused with its conflicts while another holder holds one; else the
 * holder's identical entry (same purpose) takes the union of its resources, or a new lease is added.
 */
export function claimInTable(table: LeaseTable, holder: LeaseHolder, resources: readonly string[], purpose: LeasePurpose, now: Date, id: string): LeaseClaimOutcome {
    const normal = [...new Set(resources.map((r) => formatTodoResource(parsed(r))))];
    const conflicts = leaseConflicts(table, holder, normal, now);
    if (conflicts.length) { return { ok: false, conflicts }; }
    const at = now.toISOString();
    const own = table.leases.find((l) => l.purpose === purpose && identicalHolder(l.holder, holder));
    if (own) {
        const lease: Lease = { ...own, resources: [...new Set([...own.resources, ...normal])], renewedAt: at };
        return { ok: true, lease, table: { ...table, leases: table.leases.map((l) => (l === own ? lease : l)) } };
    }
    const lease: Lease = { id, resources: normal, purpose, holder: { ...holder }, claimedAt: at, renewedAt: at };
    return { ok: true, lease, table: { ...table, leases: [...table.leases, lease] } };
}

/**
 * Release what `holder` holds (its identical entries; `resources` given: only those resources, an entry left empty
 * removed). Answers the table and what was released.
 */
export function releaseInTable(table: LeaseTable, holder: LeaseHolder, resources?: readonly string[]): { table: LeaseTable; released: string[] } {
    const only = resources ? new Set(resources.map((r) => formatTodoResource(parsed(r)))) : undefined;
    const released: string[] = [];
    const leases: Lease[] = [];
    for (const l of table.leases) {
        if (!identicalHolder(l.holder, holder)) { leases.push(l); continue; }
        const gone = only ? l.resources.filter((r) => only.has(r)) : l.resources;
        released.push(...gone);
        const kept = l.resources.filter((r) => !gone.includes(r));
        if (kept.length) { leases.push({ ...l, resources: kept }); }
    }
    return { table: { ...table, leases }, released };
}

/** Set `renewedAt` of every lease of `holders`; answers the holders without a lease left in the table (lost). */
export function renewInTable(table: LeaseTable, holders: readonly LeaseHolder[], now: Date): { table: LeaseTable; renewed: number; lost: LeaseHolder[] } {
    const at = now.toISOString();
    let renewed = 0;
    const leases = table.leases.map((l) => {
        if (!holders.some((h) => identicalHolder(l.holder, h))) { return l; }
        renewed++;
        return { ...l, renewedAt: at };
    });
    const lost = holders.filter((h) => !table.leases.some((l) => identicalHolder(l.holder, h)));
    return { table: { ...table, leases }, renewed, lost };
}

/** Free one lease by its id (the user's act; any holder's, stale or not). */
export function freeInTable(table: LeaseTable, id: string): { table: LeaseTable; freed?: Lease } {
    const freed = table.leases.find((l) => l.id === id);
    return { table: { ...table, leases: table.leases.filter((l) => l.id !== id) }, ...(freed ? { freed } : {}) };
}

// ---------------------------------------------------------------------------
// Repositories and the order of claims
// ---------------------------------------------------------------------------

/** The table a resource belongs to: `git://<server>[:<port>]/<owner>/<repository>`; a named resource `namedRepository`. */
export function leaseRepositoryOf(resource: string, namedRepository: string | undefined): string | undefined {
    const r = parsed(resource);
    if (r.type === 'named') { return namedRepository; }
    return `git://${r.server}${r.port === undefined ? '' : `:${r.port}`}/${r.owner}/${r.repository}`;
}

/**
 * The resources grouped by their table, the tables in the fixed claim order (sorted by key); resources without a
 * table (a named resource with no repository chosen) in `unplaced`.
 */
export function groupByLeaseRepository(resources: readonly string[], namedRepository: string | undefined): { groups: Array<{ repository: string; resources: string[] }>; unplaced: string[] } {
    const map = new Map<string, string[]>();
    const unplaced: string[] = [];
    for (const res of resources) {
        const normal = formatTodoResource(parsed(res));
        const repo = leaseRepositoryOf(normal, namedRepository);
        if (!repo) { unplaced.push(normal); continue; }
        const list = map.get(repo) ?? [];
        if (!list.includes(normal)) { list.push(normal); }
        map.set(repo, list);
    }
    const groups = [...map.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([repository, list]) => ({ repository, resources: list }));
    return { groups, unplaced };
}

/** How long a claim waits before its next attempt: 30 s, 60 s, then 2 min, plus up to 5 s of jitter. */
export function leaseRetryDelayMs(attempt: number, random: () => number = Math.random): number {
    const base = Math.min(30_000 * 2 ** Math.max(0, attempt), 120_000);
    return base + Math.floor(random() * 5_000);
}
