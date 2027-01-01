/**
 * The release master's watch and the release's timer group (collab_execution 09_cex2, the release model of the idea
 * release_cycles; the rules: utils/releaseWatch.ts).
 *
 * - **The timer group** `release/<product>@<version>` ({@link releaseTimerEntrySpecs}): a system group owned by the
 *   release (`{kind: release, id}`), with the entry of kind `release-watch` (every minute, in the release's lane) and,
 *   while a release phase todo of it runs in the process way, the entry of kind `phase-hold-recheck` (every 5 minutes).
 *   {@link ensureReleaseTimerGroup} writes it (the release start calls it); {@link reconcileReleaseTimerGroups} writes
 *   it for every release of the window still running, removes an entry of a kind a release group no longer has, and removes
 *   the group of a release that ended — completed, withdrawn, reset or deleted — on a todo-file change and at
 *   activation.
 * - **A `release-watch` slot** ({@link ReleaseWatch.tick}): the release's snapshot against the last one; the events it
 *   raises go to the release master (routed). Nothing else is queued: a quiet release waits on the user, whose open
 *   decisions and asks are in the Q&A editor's Needs attention.
 * - **The reported deadlines** (the snapshot's `reported`, utils/releaseWatch.ts) are kept through
 *   {@link ReleaseWatchPorts.saveReported}: the first look after a reload starts from them, so it does not report again
 *   what the release master heard before.
 *
 * vscode-free: everything goes through {@link ReleaseWatchPorts} and {@link ReleaseTimerStore}.
 */

import type { TimedRequest, TimedRequestSpec } from '../utils/timedStore';
import { releaseTimerGroupName, parseReleaseTimerGroupName, type TimerGroup, type TimerOwner } from '../utils/timerGroups';
import { watchEvents, watchSnapshot, type ReleaseWatchSnapshot, type RiskReport, type WatchEvent, type WatchInput } from '../utils/releaseWatch';

/** The timer kinds of a release's group. */
export const RELEASE_WATCH_KIND = 'release-watch';
export const PHASE_HOLD_RECHECK_KIND = 'phase-hold-recheck';
export const PHASE_HOLD_RECHECK_MINUTES = 5;
/** The kinds a release's group holds; an entry of another handled kind in it is left from before and removed. */
const RELEASE_GROUP_KINDS: ReadonlySet<string> = new Set([RELEASE_WATCH_KIND, PHASE_HOLD_RECHECK_KIND]);

/** A release of this window the watch looks after. */
export interface WatchedRelease {
    /** `<product>@<version>`. */
    release: string;
    /** The quest holding its release todo. */
    quest: string;
    /** Its release todo's id. */
    releaseTodo: string;
    /** Its lane, `rel-<product>-<x>_<y>_<z>`. */
    lane: string;
    /** A release phase todo of it runs in the process way. */
    processWay: boolean;
}

/** A timed store the group is written into (the window's timer engine). */
export interface ReleaseTimerStore {
    groups(): readonly TimerGroup[];
    setGroup(name: string, patch: { system?: boolean; enabled?: boolean; owner?: TimerOwner }): unknown;
    addEntry(spec: TimedRequestSpec): unknown;
    entries(): readonly Pick<TimedRequest, 'id' | 'group' | 'kind'>[];
    removeEntry(id: string): unknown;
    removeGroup(name: string): unknown;
}

function product(release: string): { product: string; version: string } {
    const at = release.lastIndexOf('@');
    return { product: release.slice(0, at), version: release.slice(at + 1) };
}

/** The entries of `r`'s group. */
export function releaseTimerEntrySpecs(r: Pick<WatchedRelease, 'release' | 'lane' | 'processWay'>): TimedRequestSpec[] {
    const { product: p, version } = product(r.release);
    const group = releaseTimerGroupName(p, version);
    const owner: TimerOwner = { kind: 'release', id: r.release };
    const base = { run: r.lane, group, owner, enabled: true, template: '(None)', scheduleMode: 'interval' as const };
    return [
        { ...base, kind: RELEASE_WATCH_KIND as TimedRequestSpec['kind'], intervalMinutes: 1, originalText: `The release watch of ${r.release}` },
        ...(r.processWay ? [{ ...base, kind: PHASE_HOLD_RECHECK_KIND as TimedRequestSpec['kind'], intervalMinutes: PHASE_HOLD_RECHECK_MINUTES, originalText: `The phase holds of ${r.release} looked at again` }] : []),
    ];
}

/**
 * Write `r`'s group and its missing entries, and remove its entries of a kind a release group no longer has (the
 * release master's former `quiet-check`); answers whether anything was written.
 */
export function ensureReleaseTimerGroup(store: ReleaseTimerStore, r: Pick<WatchedRelease, 'release' | 'lane' | 'processWay'>): boolean {
    const specs = releaseTimerEntrySpecs(r);
    const group = specs[0].group!;
    let wrote = false;
    if (!store.groups().some((g) => g.name === group)) {
        store.setGroup(group, { system: true, enabled: true, owner: { kind: 'release', id: r.release } });
        wrote = true;
    }
    const own = store.entries().filter((e) => e.group === group);
    // Why: a prompt entry someone put into the group is not the watch's to remove.
    for (const e of own) {
        const kind = e.kind ?? 'prompt';
        if (kind !== 'prompt' && !RELEASE_GROUP_KINDS.has(kind)) { store.removeEntry(e.id); wrote = true; }
    }
    const have = new Set(own.map((e) => e.kind ?? 'prompt'));
    for (const spec of specs) {
        if (!have.has(spec.kind ?? 'prompt')) { store.addEntry(spec); wrote = true; }
    }
    return wrote;
}

/** The groups of the releases running written, those of the releases that ended removed; answers both. */
export function reconcileReleaseTimerGroups(store: ReleaseTimerStore, running: readonly WatchedRelease[]): { written: string[]; removed: string[] } {
    const written: string[] = [];
    const removed: string[] = [];
    for (const r of running) { if (ensureReleaseTimerGroup(store, r)) { written.push(r.release); } }
    const live = new Set(running.map((r) => r.release));
    for (const g of store.groups()) {
        const named = parseReleaseTimerGroupName(g.name);
        if (!named || g.owner?.kind !== 'release') { continue; }
        const release = `${named.product}@${named.version}`;
        if (!live.has(release)) { store.removeGroup(g.name); removed.push(release); }
    }
    return { written, removed };
}

/** What the watch reads and does. */
export interface ReleaseWatchPorts {
    /** The releases of this window still running. */
    releases(): WatchedRelease[];
    /** What the snapshot is built from (undefined: the release cannot be read now). */
    input(r: WatchedRelease, now: Date): Promise<Omit<WatchInput, 'now'> | undefined>;
    /** An event for the release master (routed as the release's events are). */
    sendEvent(r: WatchedRelease, event: WatchEvent): void;
    /** The deadlines at risk reported for the release before (kept across a reload); absent: nothing kept. */
    loadReported?(r: WatchedRelease): Record<string, RiskReport> | undefined;
    /** Keep what is reported now; `undefined` drops it (the release ended). */
    saveReported?(release: string, reported: Record<string, RiskReport> | undefined): void;
}

export interface TickOutcome {
    events: WatchEvent[];
}

export class ReleaseWatch {
    /** The last snapshot of each release. */
    private readonly snapshots = new Map<string, ReleaseWatchSnapshot>();

    constructor(private readonly p: ReleaseWatchPorts) {}

    /** The release of `run` (its lane), if this window watches one. */
    releaseOfRun(run: string): WatchedRelease | undefined {
        return this.p.releases().find((r) => r.lane === run);
    }

    /** One `release-watch` slot of `r` (see the module comment). */
    async tick(r: WatchedRelease, now: Date): Promise<TickOutcome> {
        const prev = this.snapshots.get(r.release);
        const input = await this.p.input(r, now);
        if (!input) { return { events: [] }; }
        const kept = prev ? undefined : this.p.loadReported?.(r);
        const next = watchSnapshot({ ...input, now: now.toISOString(), ...(kept ? { reported: kept } : {}) }, prev);
        const before = prev?.reported ?? kept ?? {};
        if (JSON.stringify(before) !== JSON.stringify(next.reported)) { this.p.saveReported?.(r.release, next.reported); }
        const events = watchEvents(prev, next);
        for (const e of events) { this.p.sendEvent(r, e); }
        this.snapshots.set(r.release, next);
        return { events };
    }

    /** Forget a release that ended. */
    forget(release: string): void {
        this.snapshots.delete(release);
        this.p.saveReported?.(release, undefined);
    }
}
