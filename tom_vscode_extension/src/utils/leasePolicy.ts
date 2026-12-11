/**
 * When and on what the queue takes leases (collab_execution 06_cex5; the table: utils/leaseTable.ts, the store:
 * services/leaseStore.ts, the queue: services/queueLeases.ts). Pure.
 *
 * - **The switch** `leases`: a running process's setting, else the run's (`runs.<run>.leases`: `inherit`, `on`,
 *   `off`), else the quest's `leases.enabled` (extension_config.<quest>.yaml), else the workspace default
 *   (`leases.enabled` in the root's configuration), else off ({@link resolveLeaseSwitch}).
 * - **The action** by the item's effective revisioning mode ({@link leaseAction}): `releasebranch-strict` claims
 *   always, `releasebranch-free` claims nothing for the work (only the merge claims), `main` claims with the switch on
 *   and only checks with it off. An item without a todo claims and checks nothing.
 * - **What a todo needs** ({@link todoLeaseNeeds}): a todo of a release blocks only its product's projects: the
 *   repositories holding them, plus its own packages' folders and `resources` (a product without projects: the
 *   quest's default resources instead, noted). Any other todo: the folders of the packages in its `scope.projects`
 *   plus its `resources`; a todo that names neither takes its group's, else the quest's default resources.
 *   `resources: []` without packages claims nothing on purpose.
 */

import type { Lease, LeaseConflict, LeaseHolder } from './leaseTable';

/** The system aspect set at item level on an item that claims leases, with its one choice. */
export const LEASES_ASPECT = 'leases';
export const LEASES_ASPECT_CHOICE = 'on';

/** The longest tomAi_claimLeases waits for a resource another run holds. */
export const CLAIM_TOOL_MAX_WAIT_MINUTES = 15;

/** The process setting switch and the run setting's values. */
export const LEASES_SWITCH = 'leases';
export type RunLeasesSetting = 'inherit' | 'on' | 'off';
export const RUN_LEASES_VALUES: readonly RunLeasesSetting[] = ['inherit', 'on', 'off'];

/** Where the switch's value came from. */
export type LeaseSwitchSource = 'process' | 'run' | 'quest' | 'workspace' | 'default';

export interface LeaseSwitch {
    on: boolean;
    source: LeaseSwitchSource;
}

/** The switch: a process's override (`on` / `off`), the run's (`inherit` passes), the quest's, the workspace's, off. */
export function resolveLeaseSwitch(levels: { process?: unknown; run?: unknown; quest?: unknown; workspace?: unknown }): LeaseSwitch {
    if (levels.process === 'on' || levels.process === 'off') { return { on: levels.process === 'on', source: 'process' }; }
    if (levels.run === 'on' || levels.run === 'off') { return { on: levels.run === 'on', source: 'run' }; }
    if (typeof levels.quest === 'boolean') { return { on: levels.quest, source: 'quest' }; }
    if (typeof levels.workspace === 'boolean') { return { on: levels.workspace, source: 'workspace' }; }
    return { on: false, source: 'default' };
}

/** What the queue does about leases for a todo. */
export type LeaseAction = 'claim' | 'check' | 'none';

/** The action for a todo of effective mode `mode` with the switch `on`. */
export function leaseAction(mode: string, on: boolean): LeaseAction {
    if (mode === 'releasebranch-strict') { return 'claim'; }
    if (mode === 'releasebranch-free') { return 'none'; }
    return on ? 'claim' : 'check';
}

/** The lookups behind a todo's needs. */
export interface LeaseNeedsLookup {
    /** A package name's folders in the resource notation; `unknown` when the listing does not know it (an ambiguous name answers every candidate's). */
    packageResources(name: string): { resources: string[] } | { unknown: true };
    /** The todo's group's own needs (its packages and resources), nearest first; undefined: in no group. */
    groupOf?(): { packages: string[]; resources?: string[] } | undefined;
    /**
     * A todo of a release (the release todo, its release phase todos and their members): the repositories of the
     * release's product's projects, as `git://` resources (`[]`: the product names no projects); undefined: in no
     * release.
     */
    releaseRepositories?(): string[] | undefined;
    /** The quest's default resources. */
    defaultResources(): string[];
}

export interface LeaseNeeds {
    resources: string[];
    /** Where they came from. */
    source: 'todo' | 'group' | 'release' | 'quest' | 'none';
    /** Package names the listing does not know (not claimed; shown on the item). */
    unknownPackages: string[];
    /** A todo of a release whose product names no projects: the quest's default resources were taken instead. */
    productWithoutProjects?: true;
}

function ownNeeds(packages: readonly string[], resources: readonly string[] | undefined, lookup: LeaseNeedsLookup): { resources: string[]; unknown: string[]; named: boolean } {
    const out: string[] = [];
    const unknown: string[] = [];
    for (const name of packages) {
        const r = lookup.packageResources(name);
        if ('unknown' in r) { unknown.push(name); } else { out.push(...r.resources); }
    }
    out.push(...(resources ?? []));
    return { resources: [...new Set(out)], unknown, named: packages.length > 0 || resources !== undefined };
}

/** What a todo (its `scope.projects` and `resources`) needs; see the module comment. */
export function todoLeaseNeeds(todo: { packages: string[]; resources?: string[] }, lookup: LeaseNeedsLookup): LeaseNeeds {
    const own = ownNeeds(todo.packages, todo.resources, lookup);
    // A todo of a release blocks only its product's projects; its own packages and resources add to them.
    const release = lookup.releaseRepositories?.();
    if (release !== undefined) {
        if (release.length) { return { resources: [...new Set([...release, ...own.resources])], source: 'release', unknownPackages: own.unknown }; }
        const defaults = lookup.defaultResources();
        return { resources: [...new Set([...defaults, ...own.resources])], source: defaults.length ? 'quest' : own.resources.length ? 'todo' : 'none', unknownPackages: own.unknown, productWithoutProjects: true };
    }
    if (own.named) { return { resources: own.resources, source: own.resources.length ? 'todo' : 'none', unknownPackages: own.unknown }; }
    const group = lookup.groupOf?.();
    if (group) {
        const g = ownNeeds(group.packages, group.resources, lookup);
        if (g.named) { return { resources: g.resources, source: g.resources.length ? 'group' : 'none', unknownPackages: g.unknown }; }
    }
    const defaults = lookup.defaultResources();
    return { resources: [...new Set(defaults)], source: defaults.length ? 'quest' : 'none', unknownPackages: [] };
}

/** The resources of `wanted` that `held` does not already cover (a member claims what it adds to its group's). */
export function addedResources(wanted: readonly string[], held: readonly string[], overlaps: (a: string, b: string) => boolean): string[] {
    return wanted.filter((w) => !held.some((h) => h === w || covers(h, w, overlaps)));
}

/** `outer` covers `inner` when they overlap and `outer` is the shorter (the folder above the file). */
function covers(outer: string, inner: string, overlaps: (a: string, b: string) => boolean): boolean {
    return overlaps(outer, inner) && outer.length <= inner.length;
}

/** Who holds a lease, as the waiting display says it: `<quest>/<run>[/<todo>] on <machine> since <claimed>`. */
export function holderText(lease: Pick<Lease, 'holder' | 'claimedAt'>): string {
    const h: LeaseHolder = lease.holder;
    return `${h.quest}/${h.run}${h.todo ? `/${h.todo}` : h.group ? `/${h.group}` : ''} on ${h.machine} since ${lease.claimedAt}`;
}

/** The waiting display: `waiting for leases: <resource> held by <holder>; …` (a stale lease marked). */
export function waitingText(conflicts: readonly LeaseConflict[]): string {
    const seen = new Set<string>();
    const parts: string[] = [];
    for (const c of conflicts) {
        const key = `${c.resource}\u0000${c.lease.id}`;
        if (seen.has(key)) { continue; }
        seen.add(key);
        parts.push(`${c.resource} held by ${holderText(c.lease)}${c.stale ? ' (stale)' : ''}`);
    }
    return `waiting for leases: ${parts.join('; ')}`;
}
