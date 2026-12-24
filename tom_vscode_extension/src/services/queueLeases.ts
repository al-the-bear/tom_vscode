/**
 * The queue's leases (collab_execution 06_cex5; the policy: utils/leasePolicy.ts, the store: services/leaseStore.ts):
 * what an item claims or checks before its work is sent, what it holds while it runs, and what it gives back.
 *
 * - **Scopes** of an item's leases: `item` (a TODO item's todo), `group` (a GROUP item's or a group process's group,
 *   held from its first member to its last), `todo` (a walk's, a group member's or a process loop's current todo:
 *   what it adds), `hold` (a prefix walk from a `claim_hold` todo to its `claim_free` todo).
 * - **Claim or check** ({@link acquireLeases}) by the action of the item's mode and switch: a conflict (or a remote
 *   that cannot be reached) makes the item wait, showing who holds what; **Proceed anyway** (the user's) claims what is
 *   free and shows the rest as not protected. Not coordinated resources are noted, never claimed.
 * - **Release** ({@link releaseLeases}) by scope, or everything when the work ends; a failed item keeps its leases
 *   (renewed) until it is retried or removed.
 *
 * The queue reaches the store and the lookups through {@link QueueLeasePorts}, registered at activation
 * (tools/leasesLive.ts); a test registers its fake. vscode-free.
 */

import type { ClaimResult, LeaseFailure } from './leaseStore';
import type { LeaseConflict, LeaseHolder } from '../utils/leaseTable';
import { holderText, waitingText, type LeaseAction, type LeaseNeeds, type LeaseSwitch } from '../utils/leasePolicy';
import { logResource } from './resourceLog';

/** `tool`: what an agent claimed with tomAi_claimLeases for the item it runs in. */
export type LeaseScope = 'item' | 'group' | 'todo' | 'hold' | 'tool';

/** One scope's leases held by an item. */
export interface HeldLeases {
    scope: LeaseScope;
    holder: LeaseHolder;
    resources: string[];
    repositories: string[];
}

/** An item's leases (persisted as `lease-work`). */
export interface LeaseWork {
    held: HeldLeases[];
    /** The user chose Proceed anyway: what another run holds is not taken, the item goes on. */
    proceedAnyway?: boolean;
    /** Resources the item works on without a lease (Proceed anyway). */
    notProtected?: string[];
    notCoordinated?: string[];
    /** Package names the listing does not know (not claimed). */
    unknownPackages?: string[];
    /** While it waits: since when, the attempt, what it waits for, and who holds it (RUNS opens the holder's run). */
    wait?: { since: string; attempt: number; text: string; resources?: string[]; holders?: LeaseWaitHolder[] };
    /**
     * What the item gave back when it was held before its work ran (a blocked todo, an open decision): the leases
     * are claimed again before it is sent once the hold ends.
     */
    givenBack?: { resources: string[]; at: string; reason: string };
    /** The units whose leases were taken (`item`, `group:<id>`, `todo:<id>`, `hold`), so a resend takes none twice. */
    taken?: string[];
    /** The todo whose `todo` scope is held now (a walk, a group member, a process loop). */
    currentTodo?: string;
    /** The group scope is released after this todo (its `claim_free`). */
    freeAfter?: string;
}

/** Who holds a resource an item waits for: the lease's holder, as far as RUNS needs it. */
export interface LeaseWaitHolder {
    resource: string;
    machine: string;
    window: string;
    quest: string;
    run: string;
    item?: string;
}

export interface QueueLeasePorts {
    claim(resources: readonly string[], holder: LeaseHolder): Promise<ClaimResult>;
    check(resources: readonly string[], holder: LeaseHolder): Promise<Pick<ClaimResult, 'conflicts' | 'failures' | 'notCoordinated'>>;
    release(holder: LeaseHolder, repositories: readonly string[], resources?: readonly string[]): Promise<{ failures: LeaseFailure[] }>;
    /** A todo's needs (its packages and resources, else its group's, release's, the quest's defaults). */
    needs(quest: string, todoId: string): LeaseNeeds | Promise<LeaseNeeds>;
    /** A todo's `claim_hold` / `claim_free`. */
    flags(quest: string, todoId: string): { claimHold?: boolean; claimFree?: boolean };
    /** The lease switch of `run` in `quest` (a running process's setting first). */
    leaseSwitch(quest: string, run: string): LeaseSwitch;
    /** The effective revisioning mode of a queued todo or group. */
    mode(quest: string, unit: { kind: 'todo' | 'group'; id: string }, run: string): string;
    /** This machine and window, the holder's first fields. */
    holderBase(): { machine: string; window: string };
    /** Record and forget what the window holds (its renewal). */
    holdingsAdd?(holder: LeaseHolder, repositories: readonly string[]): void;
    holdingsRemove?(holder: LeaseHolder): void;
    now(): Date;
    /** How long a wait lasts before its next attempt (`attempt` from 1); default 30 s growing to 2 min with jitter. */
    retryDelayMs?(attempt: number): number;
}

let ports: QueueLeasePorts | undefined;

/** Register the ports; undefined unregisters (the queue then claims and checks nothing). */
export function setQueueLeasePorts(p: QueueLeasePorts | undefined): void {
    ports = p;
}

/** The registered ports; undefined before activation registered them. */
export function queueLeasePorts(): QueueLeasePorts | undefined {
    return ports;
}

/** What an acquire did: go on, or wait (the waiting display's text). */
export type AcquireOutcome = { go: true } | { go: false; wait: string };

export interface AcquireRequest {
    scope: LeaseScope;
    /** The unit key the leases are taken for (see {@link LeaseWork.taken}). */
    key: string;
    holder: LeaseHolder;
    resources: string[];
    action: LeaseAction;
    unknownPackages?: string[];
}

const unique = (list: readonly string[]): string[] => [...new Set(list)];

/**
 * Claim (or check) `req` for an item whose leases are `work`: answers go on, or wait with the text to show. A unit
 * already taken goes on at once.
 */
export async function acquireLeases(p: QueueLeasePorts, work: LeaseWork, req: AcquireRequest): Promise<AcquireOutcome> {
    if (work.taken?.includes(req.key)) { return { go: true }; }
    if (req.unknownPackages?.length) { work.unknownPackages = unique([...(work.unknownPackages ?? []), ...req.unknownPackages]); }
    const done = (): AcquireOutcome => {
        work.taken = unique([...(work.taken ?? []), req.key]);
        if (work.wait) {
            logResource({ kind: 'wait-end', resources: req.resources, item: req.holder.item ?? undefined, quest: req.holder.quest, run: req.holder.run, detail: `waited since ${work.wait.since} (${work.wait.attempt} attempt(s))` });
        }
        delete work.wait;
        return { go: true };
    };
    if (req.action === 'none' || !req.resources.length) { return done(); }
    const waitFor = (text: string, conflicts: readonly LeaseConflict[] = []): AcquireOutcome => {
        const attempt = (work.wait?.attempt ?? 0) + 1;
        if (!work.wait) { logResource({ kind: 'wait-start', resources: req.resources, item: req.holder.item ?? undefined, quest: req.holder.quest, run: req.holder.run, detail: text }); }
        const holders = conflicts.map((c) => ({
            resource: c.held, machine: c.lease.holder.machine, window: c.lease.holder.window, quest: c.lease.holder.quest, run: c.lease.holder.run,
            ...(c.lease.holder.item ? { item: c.lease.holder.item } : {}),
        }));
        work.wait = { since: work.wait?.since ?? p.now().toISOString(), attempt, text, resources: [...req.resources], ...(holders.length ? { holders } : {}) };
        return { go: false, wait: text };
    };
    const conflictText = (conflicts: readonly LeaseConflict[]): string => waitingText(conflicts);
    const failureText = (failures: readonly LeaseFailure[]): string => `waiting for leases: ${failures.map((f) => `${f.repository}: ${f.error}`).join('; ')}`;
    const noteNotCoordinated = (list: ReadonlyArray<{ resource: string }>): void => {
        if (list.length) { work.notCoordinated = unique([...(work.notCoordinated ?? []), ...list.map((n) => n.resource)]); }
    };

    if (req.action === 'check') {
        const c = await p.check(req.resources, req.holder);
        noteNotCoordinated(c.notCoordinated);
        if (c.failures.length && !work.proceedAnyway) { return waitFor(failureText(c.failures)); }
        if (c.conflicts.length) {
            if (!work.proceedAnyway) { return waitFor(conflictText(c.conflicts), c.conflicts); }
            logProceedAnyway(req, c.conflicts);
            work.notProtected = unique([...(work.notProtected ?? []), ...c.conflicts.map((x) => x.resource)]);
        }
        return done();
    }

    const record = (r: ClaimResult): void => {
        noteNotCoordinated(r.notCoordinated);
        if (!r.claimed.length) { return; }
        const repositories = r.claimed.map((c) => c.repository);
        const resources = r.claimed.flatMap((c) => c.lease.resources);
        const own = work.held.find((h) => h.scope === req.scope && JSON.stringify(h.holder) === JSON.stringify(req.holder));
        if (own) {
            own.repositories = unique([...own.repositories, ...repositories]);
            own.resources = unique([...own.resources, ...resources.filter((x) => req.resources.includes(x))]);
        } else {
            work.held.push({ scope: req.scope, holder: req.holder, resources: unique(resources.filter((x) => req.resources.includes(x))), repositories });
        }
        p.holdingsAdd?.(req.holder, repositories);
    };
    const r = await p.claim(req.resources, req.holder);
    if (r.ok) { record(r); return done(); }
    if (!work.proceedAnyway) {
        return waitFor(r.conflicts.length ? conflictText(r.conflicts) : failureText(r.failures), r.conflicts);
    }
    // Proceed anyway: what another run holds is not taken; the rest is claimed.
    logProceedAnyway(req, r.conflicts);
    const taken = new Set(r.conflicts.map((c) => c.resource));
    const free = req.resources.filter((x) => !taken.has(x));
    work.notProtected = unique([...(work.notProtected ?? []), ...req.resources.filter((x) => taken.has(x))]);
    if (free.length) {
        const again = await p.claim(free, req.holder);
        if (again.ok) { record(again); } else { work.notProtected = unique([...work.notProtected, ...free]); }
    }
    return done();
}

/** The resource log's entry of the user's Proceed anyway: the leases it overrode, with their holders. */
function logProceedAnyway(req: AcquireRequest, conflicts: readonly LeaseConflict[]): void {
    logResource({
        kind: 'proceed-anyway', resources: unique(conflicts.map((c) => c.resource)), item: req.holder.item ?? undefined, quest: req.holder.quest, run: req.holder.run,
        detail: `by the user, overriding ${unique(conflicts.map((c) => `${c.held} (${holderText(c.lease)})`)).join('; ')}`,
    });
}

/** Release the item's leases of `scopes` (all when none given). Answers what was released. */
export async function releaseLeases(p: QueueLeasePorts, work: LeaseWork, scopes?: readonly LeaseScope[]): Promise<HeldLeases[]> {
    const going = work.held.filter((h) => !scopes || scopes.includes(h.scope));
    // The reverse of their taking: a todo's before its group's.
    for (const h of [...going].reverse()) {
        await p.release(h.holder, h.repositories);
        p.holdingsRemove?.(h.holder);
    }
    work.held = work.held.filter((h) => !going.includes(h));
    const keys = going.map((h) => (h.scope === 'todo' ? `todo:${h.holder.todo}` : h.scope === 'group' ? `group:${h.holder.group}` : h.scope));
    work.taken = (work.taken ?? []).filter((k) => !keys.includes(k));
    return going;
}

/** The header text of an item's leases: held, not protected, not coordinated, unknown packages. */
export function leaseSummary(work: LeaseWork | undefined): string | undefined {
    if (!work) { return undefined; }
    const parts: string[] = [];
    if (work.wait) { parts.push(`⏳ ${work.wait.text}`); }
    if (work.givenBack) { parts.push(givenBackText(work.givenBack)); }
    const held = unique(work.held.flatMap((h) => h.resources));
    if (held.length) { parts.push(`leases: ${held.join(', ')}`); }
    if (work.notProtected?.length) { parts.push(`not protected: ${work.notProtected.join(', ')}`); }
    if (work.notCoordinated?.length) { parts.push(`not coordinated: ${work.notCoordinated.join(', ')}`); }
    if (work.unknownPackages?.length) { parts.push(`package${work.unknownPackages.length > 1 ? 's' : ''} ${work.unknownPackages.map((n) => `\`${n}\``).join(', ')} not found: not claimed`); }
    return parts.length ? parts.join(' · ') : undefined;
}

/** What a held item gave back, as its header and RUNS say it. */
export function givenBackText(g: { resources: readonly string[]; reason: string }): string {
    return `gave back leases while held (${g.reason}): ${g.resources.join(', ')} — claimed again before it is sent`;
}

/** A persisted `lease-work` read back; undefined when it is none. */
export function parseLeaseWork(raw: unknown): LeaseWork | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { return undefined; }
    const r = raw as Record<string, unknown>;
    if (!Array.isArray(r.held)) { return undefined; }
    return JSON.parse(JSON.stringify(r)) as LeaseWork;
}
