/**
 * RESOURCE LEASES' model (the second view of @TOM COLLAB; the store: services/leaseStore.ts, the table:
 * utils/leaseTable.ts): the lease tables read as repository → lease, the release leases apart, the queue items waiting
 * for leases and the machine's resource log.
 *
 * - **A lease row:** holder, resources, purpose, machine, claimed, renewed; marked *stale* (30 minutes without
 *   renewal: Clean up), *own* (this window's: Release), *held by a failed item* (its item in error keeps its leases);
 *   a lease that is neither stale nor own offers Free (with the stronger warning). A queue item of this window as
 *   holder adds its todo, group and release todo, and the lease's mode with its level (the unit's revisioning mode
 *   and where it was decided) and the action the queue took (claim, check).
 * - **Releases:** the release leases `named://release/<product>@<line>` under *Releases*, each with its release run
 *   (the lane `rel-<product>-<x>_<y>_<z>` that holds it) and its release todo.
 * - **A repository** whose table could not be read: *lease table unreadable* (Reset), a git error, not coordinated.
 * - **Which tables are read** ({@link leaseRepositoriesToRead}): those with recent leases (the resource log of the
 *   last day), those this window holds leases in, and the table of the named resources (the release leases) — not
 *   every repository of repos.yaml each time.
 *
 * Pure: the tables, the items and the log come in as values.
 */

import { isStale, type Lease, type LeaseTable } from './leaseTable';
import type { LeaseAction } from './leasePolicy';

/** A table as the store read it (services/leaseStore.ts `ReadTable`). */
export type LeaseTableRead =
    | { ok: true; repository: string; table: LeaseTable }
    | { ok: false; repository: string; code: string; error: string };

/** A queue item of this window, as a lease's holder. */
export interface LeaseItemInfo {
    title?: string;
    status?: string;
    /** The release todo whose process the item runs (a process item). */
    releaseTodo?: string;
    /** The unit's revisioning mode and the level that decided it. */
    mode?: { mode: string; source: string; from?: string };
    action?: LeaseAction;
}

/** A queue item waiting for leases. */
export interface WaitingItem {
    id: string;
    title: string;
    quest: string;
    run: string;
    since: string;
    attempt: number;
    text: string;
}

/** A resource log entry (services/resourceLog.ts). */
export interface LeaseLogEntry {
    at: string;
    kind: string;
    machine?: string;
    repository?: string;
    resources?: string[];
    holder?: string;
    item?: string;
    quest?: string;
    run?: string;
    detail?: string;
}

export interface ResourceLeasesInput {
    tables: readonly LeaseTableRead[];
    /** A repository key's repos.yaml path, when known. */
    pathOf(key: string): string | undefined;
    now: Date;
    self: { machine: string; window: string };
    /** A queue item of this window by id; undefined for another window's or a gone item. */
    item(id: string): LeaseItemInfo | undefined;
    waiting: readonly WaitingItem[];
    log: readonly LeaseLogEntry[];
    /** Remotes that refuse the lease ref (remembered on this machine). */
    refusing: readonly string[];
    logFilter?: { repository?: string; quest?: string };
    /** At most this many log entries (newest). Default 100. */
    logLimit?: number;
}

export interface LeaseRow {
    id: string;
    repository: string;
    resources: string[];
    purpose: string;
    holder: string;
    machine: string;
    quest: string;
    run: string;
    item?: string;
    todo?: string;
    group?: string;
    releaseTodo?: string;
    claimedAt: string;
    renewedAt: string;
    stale: boolean;
    own: boolean;
    failedItem: boolean;
    /** `releasebranch-strict (release-todo app@1.5.0) · claim`. */
    mode?: string;
    release?: { product: string; line: string; lane: string; releaseTodo?: string };
}

export interface RepositoryRows {
    repository: string;
    path?: string;
    state: 'ok' | 'unreadable' | 'error' | 'notCoordinated';
    error?: string;
    leases: LeaseRow[];
}

export interface ResourceLeasesModel {
    repositories: RepositoryRows[];
    releases: LeaseRow[];
    waiting: WaitingItem[];
    log: LeaseLogEntry[];
    filters: { repositories: string[]; quests: string[]; selected: { repository?: string; quest?: string } };
    refusing: string[];
}

/** The release lease prefix (services/releaseLease.ts `RELEASE_LEASE_PREFIX`). */
const RELEASE_PREFIX = 'named://release/';

function releaseOf(resource: string): { product: string; line: string } | undefined {
    if (!resource.startsWith(RELEASE_PREFIX)) { return undefined; }
    const m = /^([^@/]+)@([^/]+)$/.exec(resource.slice(RELEASE_PREFIX.length));
    return m ? { product: m[1], line: m[2] } : undefined;
}

function holderText(l: Lease): string {
    const h = l.holder;
    return `${h.quest}/${h.run}${h.todo ? `/${h.todo}` : h.group ? `/${h.group}` : ''}`;
}

function modeText(info: LeaseItemInfo | undefined): string | undefined {
    if (!info?.mode) { return info?.action; }
    const level = `${info.mode.source}${info.mode.from ? ` ${info.mode.from}` : ''}`;
    return `${info.mode.mode} (${level})${info.action ? ` · ${info.action}` : ''}`;
}

function rowOf(input: ResourceLeasesInput, repository: string, l: Lease): LeaseRow {
    const h = l.holder;
    const own = h.machine === input.self.machine && h.window === input.self.window;
    const info = own && h.item ? input.item(h.item) : undefined;
    const release = l.resources.map(releaseOf).find((x) => !!x);
    const mode = modeText(info);
    return {
        id: l.id, repository, resources: [...l.resources], purpose: l.purpose, holder: holderText(l), machine: h.machine, quest: h.quest, run: h.run,
        ...(h.item ? { item: h.item } : {}), ...(h.todo ? { todo: h.todo } : {}), ...(h.group ? { group: h.group } : {}),
        ...(info?.releaseTodo ? { releaseTodo: info.releaseTodo } : {}),
        claimedAt: l.claimedAt, renewedAt: l.renewedAt, stale: isStale(l, input.now), own, failedItem: info?.status === 'error',
        ...(mode ? { mode } : {}),
        ...(release ? { release: { ...release, lane: h.run, ...(h.todo ? { releaseTodo: h.todo } : {}) } } : {}),
    };
}

/** The model of RESOURCE LEASES (see the module comment). */
export function buildResourceLeasesView(input: ResourceLeasesInput): ResourceLeasesModel {
    const repositories: RepositoryRows[] = [];
    const releases: LeaseRow[] = [];
    for (const t of [...input.tables].sort((a, b) => (input.pathOf(a.repository) ?? a.repository).localeCompare(input.pathOf(b.repository) ?? b.repository))) {
        const p = input.pathOf(t.repository);
        if (!t.ok) {
            const state = t.code === 'unreadable' ? 'unreadable' : t.code === 'notCoordinated' ? 'notCoordinated' : 'error';
            repositories.push({ repository: t.repository, ...(p ? { path: p } : {}), state, error: t.error, leases: [] });
            continue;
        }
        const rows = t.table.leases.map((l) => rowOf(input, t.repository, l));
        releases.push(...rows.filter((r) => r.release));
        const leases = rows.filter((r) => !r.release);
        if (leases.length) { repositories.push({ repository: t.repository, ...(p ? { path: p } : {}), state: 'ok', leases }); }
    }
    const f = input.logFilter ?? {};
    const log = input.log.filter((e) => (!f.repository || e.repository === f.repository) && (!f.quest || e.quest === f.quest))
        .slice().sort((a, b) => b.at.localeCompare(a.at)).slice(0, input.logLimit ?? 100);
    const uniq = (xs: Array<string | undefined>): string[] => [...new Set(xs.filter((x): x is string => !!x))].sort();
    return {
        repositories,
        releases: releases.sort((a, b) => `${a.release!.product}@${a.release!.line}`.localeCompare(`${b.release!.product}@${b.release!.line}`)),
        waiting: [...input.waiting].sort((a, b) => a.since.localeCompare(b.since)),
        log,
        filters: { repositories: uniq(input.log.map((e) => e.repository)), quests: uniq(input.log.map((e) => e.quest)), selected: { ...f } },
        refusing: [...input.refusing],
    };
}

/** A day: a repository with a log entry this recent counts as having recent leases. */
export const RECENT_LEASES_MS = 24 * 60 * 60 * 1000;

/**
 * The tables to read: the repositories of resource log entries of the last day, those this window holds leases in,
 * and the named resources' table — sorted, each once.
 */
export function leaseRepositoriesToRead(log: readonly LeaseLogEntry[], held: readonly string[], named: string | undefined, now: Date): string[] {
    const since = now.getTime() - RECENT_LEASES_MS;
    const recent = log.filter((e) => e.repository && Date.parse(e.at) >= since).map((e) => e.repository!);
    return [...new Set([...recent, ...held, ...(named ? [named] : [])])].sort();
}

/**
 * Who holds a lease on `branch` of the repository `key` in the tables read: a resource on that branch
 * (`<key>@<branch>[#…]`) or the whole repository (`<key>`, a merge's claim). `<holder> (<purpose>)`, or undefined.
 */
export function branchLeaseHolder(tables: readonly LeaseTableRead[], key: string, branch: string): string | undefined {
    const onBranch = (r: string): boolean => r === key || r === `${key}@${branch}` || r.startsWith(`${key}@${branch}#`);
    for (const t of tables) {
        if (!t.ok || t.repository !== key) { continue; }
        const l = t.table.leases.find((x) => x.resources.some(onBranch));
        if (l) { return `${holderText(l)} (${l.purpose})`; }
    }
    return undefined;
}
