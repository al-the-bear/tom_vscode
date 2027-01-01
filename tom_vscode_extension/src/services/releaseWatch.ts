/**
 * The release master's watch and the release's timer group (collab_execution 09_cex2, the release model of the idea
 * release_cycles; the rules: utils/releaseWatch.ts).
 *
 * - **The timer group** `release/<product>@<version>` ({@link releaseTimerEntrySpecs}): a system group owned by the
 *   release (`{kind: release, id}`), with the entry of kind `quiet-check` (every minute, into the release's lane) and,
 *   while a release phase todo of it runs in the process way, the entry of kind `phase-hold-recheck` (every 5 minutes).
 *   {@link ensureReleaseTimerGroup} writes it (the release start calls it); {@link reconcileReleaseTimerGroups} writes
 *   it for every release of the window still running and removes the group of a release that ended — completed,
 *   withdrawn, reset or deleted — on a todo-file change and at activation.
 * - **A `quiet-check` slot** ({@link ReleaseWatch.tick}): the release's snapshot against the last one; the events it
 *   raises go to the release master (routed); then the quiet check: a check item in the lane when the interval passed
 *   without an item for the release master, nothing in the lane is in error, no check waits, and something is new or
 *   overdue. With nothing new one line goes to the notification log. The tenth check asks for a summary; the check
 *   after it clears the release master's session and starts it again from that summary.
 * - **The reported deadlines** (the snapshot's `reported`, utils/releaseWatch.ts) are kept through
 *   {@link ReleaseWatchPorts.saveReported}: the first look after a reload starts from them, so it does not report again
 *   what the release master heard before.
 *
 * vscode-free: everything goes through {@link ReleaseWatchPorts} and {@link ReleaseTimerStore}.
 */

import type { TimedRequest, TimedRequestSpec } from '../utils/timedStore';
import { releaseTimerGroupName, parseReleaseTimerGroupName, type TimerGroup, type TimerOwner } from '../utils/timerGroups';
import {
    checkPrompt, checkSummaryOf, COMPACT_EVERY_CHECKS, nothingNew, overdueOf, quietCheckDecision, watchEvents, watchSnapshot,
    type QuietCheckDecision, type QuietLane, type ReleaseWatchSnapshot, type RiskReport, type WatchEvent, type WatchInput,
} from '../utils/releaseWatch';

/** The timer kinds of a release's group. */
export const QUIET_CHECK_KIND = 'quiet-check';
export const PHASE_HOLD_RECHECK_KIND = 'phase-hold-recheck';
export const PHASE_HOLD_RECHECK_MINUTES = 5;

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
    entries(): readonly Pick<TimedRequest, 'group' | 'kind'>[];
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
        { ...base, kind: QUIET_CHECK_KIND as TimedRequestSpec['kind'], intervalMinutes: 1, originalText: `The release master's quiet check of ${r.release}` },
        ...(r.processWay ? [{ ...base, kind: PHASE_HOLD_RECHECK_KIND as TimedRequestSpec['kind'], intervalMinutes: PHASE_HOLD_RECHECK_MINUTES, originalText: `The phase holds of ${r.release} looked at again` }] : []),
    ];
}

/** Write `r`'s group and its missing entries; answers whether anything was written. */
export function ensureReleaseTimerGroup(store: ReleaseTimerStore, r: Pick<WatchedRelease, 'release' | 'lane' | 'processWay'>): boolean {
    const specs = releaseTimerEntrySpecs(r);
    const group = specs[0].group!;
    let wrote = false;
    if (!store.groups().some((g) => g.name === group)) {
        store.setGroup(group, { system: true, enabled: true, owner: { kind: 'release', id: r.release } });
        wrote = true;
    }
    const have = new Set(store.entries().filter((e) => e.group === group).map((e) => e.kind ?? 'prompt'));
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
    /** The release master's lane, for the quiet check. */
    lane(r: WatchedRelease): QuietLane;
    /** The quiet check's interval for the release (minutes; 0 off). */
    quietMinutes(r: WatchedRelease): number;
    /** An event for the release master (routed as the release's events are). */
    sendEvent(r: WatchedRelease, event: WatchEvent): void;
    /** Queue a check item into the lane; answers its id. */
    queueCheck(r: WatchedRelease, text: string): Promise<string | undefined>;
    /** A queue item's answer, once it has one. */
    answerOf(itemId: string): string | undefined;
    /** Clear the release master's session (`default@<lane>`): its next prompt starts a new conversation. */
    clearSession(r: WatchedRelease): void;
    log(line: string): void;
    /** The deadlines at risk reported for the release before (kept across a reload); absent: nothing kept. */
    loadReported?(r: WatchedRelease): Record<string, RiskReport> | undefined;
    /** Keep what is reported now; `undefined` drops it (the release ended). */
    saveReported?(release: string, reported: Record<string, RiskReport> | undefined): void;
}

interface WatchState {
    snapshot?: ReleaseWatchSnapshot;
    checks: number;
    /** The check that asked for a summary. */
    summaryItem?: string;
    /** The last check's time (ISO), else the watch's start. */
    lastCheckAt?: string;
}

export interface TickOutcome {
    events: WatchEvent[];
    check: QuietCheckDecision;
    item?: string;
}

export class ReleaseWatch {
    private readonly state = new Map<string, WatchState>();

    constructor(private readonly p: ReleaseWatchPorts, private readonly startedAt: Date = new Date()) {}

    /** The release of `run` (its lane), if this window watches one. */
    releaseOfRun(run: string): WatchedRelease | undefined {
        return this.p.releases().find((r) => r.lane === run);
    }

    /** One `quiet-check` slot of `r` (see the module comment). */
    async tick(r: WatchedRelease, now: Date): Promise<TickOutcome> {
        const s = this.state.get(r.release) ?? { checks: 0 };
        this.state.set(r.release, s);
        const input = await this.p.input(r, now);
        if (!input) { return { events: [], check: 'off' }; }
        const iso = now.toISOString();
        const kept = s.snapshot ? undefined : this.p.loadReported?.(r);
        const next = watchSnapshot({ ...input, now: iso, ...(kept ? { reported: kept } : {}) }, s.snapshot);
        const before = s.snapshot?.reported ?? kept ?? {};
        if (JSON.stringify(before) !== JSON.stringify(next.reported)) { this.p.saveReported?.(r.release, next.reported); }
        const events = watchEvents(s.snapshot, next);
        for (const e of events) { this.p.sendEvent(r, e); }
        const same = nothingNew(s.snapshot, next) && !events.length;
        const since = s.snapshot?.at;
        s.snapshot = next;
        const overdue = overdueOf(next, iso);
        // An event just sent is an item for the release master: the lane is not quiet.
        const lane = events.length ? { ...this.p.lane(r), lastItemAt: iso } : this.p.lane(r);
        const decision = quietCheckDecision({
            minutes: this.p.quietMinutes(r), now: iso, since: s.lastCheckAt ?? this.startedAt.toISOString(), lane, nothingNew: same, overdue,
        });
        if (decision === 'nothing new') { this.p.log(`Release ${r.release}: nothing new since ${since ?? 'the start'}; no quiet check`); }
        if (decision !== 'queue') { return { events, check: decision }; }
        let compactedFrom: string | undefined;
        if (s.summaryItem) {
            const summary = checkSummaryOf(this.p.answerOf(s.summaryItem));
            if (summary) {
                this.p.clearSession(r);
                compactedFrom = summary;
                this.p.log(`Release ${r.release}: the release master's session compacted after ${s.checks} checks`);
            }
            s.summaryItem = undefined;
        }
        s.checks += 1;
        const text = checkPrompt({ release: r.release, ...(since ? { since } : {}), overdue, number: s.checks, ...(compactedFrom ? { compactedFrom } : {}) });
        const item = await this.p.queueCheck(r, text);
        if (item && s.checks % COMPACT_EVERY_CHECKS === 0) { s.summaryItem = item; }
        s.lastCheckAt = iso;
        return { events, check: 'queue', ...(item ? { item } : {}) };
    }

    /** Forget a release that ended. */
    forget(release: string): void {
        this.state.delete(release);
        this.p.saveReported?.(release, undefined);
    }
}
