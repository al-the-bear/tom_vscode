/**
 * The queue's leases (collab_execution 06_cex5; the policy: utils/leasePolicy.ts, the store: services/leaseStore.ts):
 * what an item claims or checks before its work is sent, what it holds while it runs, and what it gives back.
 *
 * - **Scopes** of an item's leases: `item` (a TODO item's todo), `group` (a GROUP item's or a group process's group,
 *   held from its first member to its last: only what the group names itself — its own packages and `resources` —,
 *   or, with `leases: whole-group`, what its needs give, its fallbacks included), `todo` (a walk's, a group member's
 *   or a process loop's current todo: what it adds, held from its start to the next todo's), `hold` (a walk from a
 *   `claim_hold` todo to its `claim_free` todo; a group's members too, unless the group holds the whole group).
 * - **Per member** (rmcfollow21): a group walk claims each member's resources while that member runs. A member waiting
 *   for a lease another run holds does not stall the walk unless the group is `ordered: true`: the walk tries the next
 *   member whose resources are free ({@link memberSkipAfterWait}) and comes back to it before the group ends.
 * - **Claim or check** ({@link acquireLeases}) by the action of the item's mode and switch: a conflict (or a remote
 *   that cannot be reached) makes the item wait, showing who holds what; **Proceed anyway** (the user's) claims what is
 *   free and shows the rest as not protected. Not coordinated resources are noted, never claimed.
 * - **An agent's claim handed over** (leasewait1, {@link LeaseHandOver}): when tomAi_claimLeases times out inside a
 *   queued item, the claim becomes the item's: the agent ends its turn, the item waits for the resources as before its
 *   work was sent (the holders shown, Proceed anyway offered), then sends its last stage again in its session with
 *   {@link leaseHandOverResumeNote}.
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
    wait?: { since: string; attempt: number; text: string; resources?: string[]; holders?: LeaseWaitHolder[]; todo?: string };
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
    /** The group holds every member's resources for the whole walk (`leases: whole-group`). */
    wholeGroup?: boolean;
    /** A group walk trying another member while one waits for a lease (rmcfollow21). */
    skip?: MemberSkip;
    /** An agent's timed-out claim the item took over (leasewait1): claimed after the turn, then the stage resent. */
    handOver?: LeaseHandOver;
}

/**
 * An agent's claim the queue took over (leasewait1): what tomAi_claimLeases could not claim within its wait, why,
 * the todo it was for, and when. `resume` once the turn that handed it over ended: the item then claims it (waiting,
 * with Proceed anyway, as before its work was sent) and sends its last stage again.
 */
export interface LeaseHandOver {
    resources: string[];
    reason: string;
    todo?: string;
    at: string;
    resume?: boolean;
}

/** The tool's answer to the agent when its claim is handed over: what to do now. */
export function leaseHandOverInstruction(resources: readonly string[], holders: string): string {
    return `Not claimed in time: ${holders}. The claim is handed over to the queue: do not edit ${resources.join(', ')}, do not set the todo blocked and do not record a follow-up for it. ` +
        'Finish only what needs none of these resources, then end your turn with a short note of what is still to do. The queue item waits for the leases ' +
        '(the user may choose Proceed anyway) and then sends your prompt again in this session, so you go on from your note.';
}

/**
 * The note on the stage sent again after a handed-over claim (leasewait1): the resources claimed now, or — the user
 * chose Proceed anyway — those another run still holds, worked on unprotected.
 */
export function leaseHandOverResumeNote(h: Pick<LeaseHandOver, 'resources' | 'reason'>, work: Pick<LeaseWork, 'notProtected'> | undefined): string {
    const unprotected = h.resources.filter((r) => work?.notProtected?.includes(r));
    const claimed = h.resources.filter((r) => !unprotected.includes(r));
    const state = [
        claimed.length ? `claimed now: ${claimed.join(', ')}` : '',
        unprotected.length ? `not protected (the user chose Proceed anyway while another run holds them): ${unprotected.join(', ')}` : '',
    ].filter(Boolean).join('; ');
    return `[Sent again after your lease claim was handed over to the queue (${h.reason}): ${state}. ` +
        'Look at the note your previous turn ended with, your trail and the files, and go on from there; you may now edit these resources.]';
}

/**
 * A group walk's state while its members wait for leases (rmcfollow21): the member it tries now and since when,
 * the members that had their first (long) wait, and the end of its rest after a round in which no member could run.
 */
export interface MemberSkip {
    trying: string;
    since: string;
    longWaited: string[];
    restUntil?: string;
}

/** How long a group walk's members wait for their leases (the configuration's `leases.memberWait`). */
export interface MemberWaitTimes {
    /** The first open member's wait, once per member, before the next member is tried. */
    firstMs: number;
    /** Every other wait: the following members', and the first one's once it had its first wait. */
    nextMs: number;
    /** The rest after a round in which no member could run, before the walk tries again. */
    retryMs: number;
}

/** 5 minutes, 15 seconds, 1 minute. */
export const DEFAULT_MEMBER_WAIT: MemberWaitTimes = { firstMs: 300_000, nextMs: 15_000, retryMs: 60_000 };

/** What a group walk does next while a member waits for a lease. */
export type MemberSkipStep =
    | { kind: 'wait'; ms: number }
    | { kind: 'try'; todo: string }
    | { kind: 'rest'; ms: number };

/**
 * The member a group walk tries now, among `order` (the members it may send now, in their order; the first is the
 * one its order reaches): the one it tried before when it is still open, else the first. A rest that is over starts a
 * new round at the first member. Pure.
 */
export function memberSkipStart(skip: MemberSkip | undefined, order: readonly string[], now: Date): MemberSkip {
    const at = now.toISOString();
    if (!skip) { return { trying: order[0], since: at, longWaited: [] }; }
    if (skip.restUntil && now.getTime() >= Date.parse(skip.restUntil)) {
        return { trying: order[0], since: skip.restUntil, longWaited: skip.longWaited };
    }
    if (!order.includes(skip.trying)) { return { trying: order[0], since: at, longWaited: skip.longWaited, ...(skip.restUntil ? { restUntil: skip.restUntil } : {}) }; }
    return skip;
}

/**
 * After member `skip.trying` found its lease taken (rmcfollow21): wait on for it while its wait lasts — the first
 * member's first wait `firstMs` (once per member), every other `nextMs` —, else try the next member of `order`, else
 * (the round is over) rest `retryMs` and start again at the first member, which then waits `nextMs`. Answers the
 * step and the new state. Pure.
 */
export function memberSkipAfterWait(skip: MemberSkip, order: readonly string[], now: Date, times: MemberWaitTimes): { step: MemberSkipStep; skip: MemberSkip } {
    const head = skip.trying === order[0];
    const long = head && !skip.longWaited.includes(skip.trying);
    const budget = long ? times.firstMs : times.nextMs;
    const elapsed = now.getTime() - Date.parse(skip.since);
    if (elapsed < budget) { return { step: { kind: 'wait', ms: budget - elapsed }, skip }; }
    const longWaited = long ? [...skip.longWaited, skip.trying] : skip.longWaited;
    const next = order[order.indexOf(skip.trying) + 1];
    if (next) { return { step: { kind: 'try', todo: next }, skip: { trying: next, since: now.toISOString(), longWaited } }; }
    const restUntil = new Date(now.getTime() + times.retryMs).toISOString();
    return { step: { kind: 'rest', ms: times.retryMs }, skip: { trying: order[0], since: restUntil, longWaited, restUntil } };
}

/** Who holds a resource an item waits for: the lease's holder, as far as RUNS needs it. */
export interface LeaseWaitHolder {
    resource: string;
    machine: string;
    window: string;
    quest: string;
    run: string;
    item?: string;
    /** The todo it holds the lease for, when its claim names one. */
    todo?: string;
    /** When the lease was claimed. */
    since?: string;
    /** No renewal for 30 minutes (it still holds). */
    stale?: boolean;
}

export interface QueueLeasePorts {
    claim(resources: readonly string[], holder: LeaseHolder): Promise<ClaimResult>;
    check(resources: readonly string[], holder: LeaseHolder): Promise<Pick<ClaimResult, 'conflicts' | 'failures' | 'notCoordinated'>>;
    release(holder: LeaseHolder, repositories: readonly string[], resources?: readonly string[]): Promise<{ failures: LeaseFailure[] }>;
    /** A todo's needs (its packages and resources, else its group's, release's, the quest's defaults). */
    needs(quest: string, todoId: string): LeaseNeeds | Promise<LeaseNeeds>;
    /** A todo's `claim_hold` / `claim_free`; a group todo's `leases: whole-group` and `ordered: true`. */
    flags(quest: string, todoId: string): { claimHold?: boolean; claimFree?: boolean; wholeGroup?: boolean; ordered?: boolean };
    /** How long a group walk's members wait for their leases; default {@link DEFAULT_MEMBER_WAIT}. */
    memberWaitMs?(): MemberWaitTimes;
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
            ...(c.lease.holder.todo ? { todo: c.lease.holder.todo } : {}),
            ...(c.lease.claimedAt ? { since: c.lease.claimedAt } : {}),
            ...(c.stale ? { stale: true } : {}),
        }));
        // The todo the waiting claim is for (the member a walk is at): the member list marks it (qmemicons1).
        work.wait = {
            since: work.wait?.since ?? p.now().toISOString(), attempt, text, resources: [...req.resources], ...(holders.length ? { holders } : {}),
            ...(req.holder.todo ? { todo: req.holder.todo } : {}),
        };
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
