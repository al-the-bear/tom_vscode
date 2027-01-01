/**
 * The release watch (collab_execution 09_cex2, adapted to the release model): what the `release_master` of a release
 * hears without an event of its own, decided over two snapshots of the release. Pure; the service is
 * services/releaseWatch.ts.
 *
 * - **The snapshot** ({@link watchSnapshot}) of a release: the release todo's process phase, each release phase todo's
 *   current phase and hold, the members' states, the failures, the dependency changes at risk, the stale leases, the
 *   quests whose window is gone while they hold open members, the Waits and holds, the prompts running in the
 *   release's lanes and the release master's open exchanges — each held state with the time it was first seen.
 * - **The events** ({@link watchEvents}), each raised once (it is in the next snapshot, so the next comparison does not
 *   raise it again): a release phase finished (the release todo's process left a phase, or a release phase todo's
 *   current phase moved on: its phase hold released), the dependency deadlines at risk, a stale lease, a window gone.
 * - **Deadlines at risk** are reported once per dependency change and release phase ({@link RiskReport}, kept in the
 *   snapshot's `reported` and carried over, also across a reload: `WatchInput.reported`): again only when the risk
 *   changes — the release moved to a later phase, the needed-by phase or date changed, the provider's expected date
 *   moved past it, or the entry went back from delivered to not delivered. A change of its tracking state alone
 *   (to-file → filed) and an entry missing from one read of the `PRM` raise nothing. The entries newly at risk in one
 *   look are one event: a table of the dependency change, its interface, when it is needed and the provider's state.
 *   The other events of a release are raised where they happen (a failed item, a hand change, an inconsistent hold, a
 *   Wait's timeout, a review limit, a flow-status or dependency change, a release tagged on another line).
 * - **Nothing new** ({@link nothingNew}): the two snapshots say the same, the times aside. **Overdue**
 *   ({@link overdueOf}): a prompt running over an hour, a hold or Wait unchanged two hours, an exchange unanswered 30
 *   minutes.
 * - **The quiet check** ({@link quietCheckDecision}): after the interval without an item for the release master in
 *   its lane, a check item — unless it is off, an item of the lane is in error, a check still waits, or nothing is new
 *   and nothing overdue. The release master's session is compacted after every tenth check ({@link checkPrompt}).
 */

import type { ReleaseTodoView } from './releaseTodoView';

/** The phase number of a tom_specs phase id: `phase3-2` → 3; the release and emergency phases after Phase 7; the short path 2; none 0. */
export function releasePhaseNumber(phaseId: string | undefined): number {
    if (!phaseId) { return 0; }
    const m = /^phase(\d+)/.exec(phaseId);
    if (m) { return Number(m[1]); }
    if (phaseId === 'phases') { return 2; }
    return 9;
}

/** A dependency change of the release (`PRM` `DEP-<n>`), as the watch reads it. */
export interface WatchDependency {
    id: string;
    title?: string;
    /** `spec.state` (e.g. `available`). */
    state?: string;
    /** The entry's todo status. */
    status?: string;
    /** The provider's expected availability. */
    due?: string;
    /** A phase of this release (`phase4`) or a date (`YYYY-MM-DD`). */
    byContract?: string;
    byImplementation?: string;
    /** The interface's document path in our specification (`spec.interface`). */
    interface?: string;
    /** The provider (`PRV-PROV-<n>`). */
    provider?: string;
}

/**
 * What a deadline at risk was reported for: the release phase it was reported in, the needed-by field and deadline,
 * and the provider's expected date when that is what makes it late. The same report is not raised again.
 */
export interface RiskReport {
    phase: number;
    field: string;
    deadline: string;
    late?: string;
}

export interface WatchInput {
    release: string;
    view: ReleaseTodoView;
    dependencies?: readonly WatchDependency[];
    /** Leases the release holds that went stale (their resources). */
    staleLeases?: readonly string[];
    /** Quests holding open members of the release whose window is gone. */
    goneWindows?: readonly string[];
    /** Prompts sending in the release's lanes, with their start. */
    running?: ReadonlyArray<{ item: string; since: string }>;
    /** Exchanges to the release master still unanswered, with their creation. */
    exchanges?: ReadonlyArray<{ id: string; since: string }>;
    /** Now (ISO). */
    now: string;
    /** The reports of an earlier watch (kept across a reload); the previous snapshot's win. */
    reported?: Record<string, RiskReport>;
}

export interface ReleaseWatchSnapshot {
    at: string;
    release: string;
    /** The release todo's process phase (its position's first part). */
    phase?: string;
    processCompleted: boolean;
    phaseTodos: Record<string, { currentPhase: number; hold?: string }>;
    members: Record<string, string>;
    failures: string[];
    /** Dependency changes at risk: id → why. */
    atRisk: Record<string, string>;
    /** The deadlines at risk reported so far: id → what was reported (carried over while the entry is at risk). */
    reported: Record<string, RiskReport>;
    /** The rows this snapshot reports: entries newly at risk, or whose risk changed. */
    newRisks: Array<{ id: string; report: RiskReport; why: string; dependency: WatchDependency }>;
    staleLeases: string[];
    goneWindows: string[];
    /** Holds and Waits not passing (`<phase todo>#<phase>`): since when. */
    waits: Record<string, string>;
    running: Array<{ item: string; since: string }>;
    exchanges: Array<{ id: string; since: string }>;
}

/** The days before a date deadline it counts as at risk. */
export const DEADLINE_RISK_DAYS = 7;
export const RUNNING_OVERDUE_MINUTES = 60;
export const HOLD_OVERDUE_MINUTES = 120;
export const EXCHANGE_OVERDUE_MINUTES = 30;
/** The release master's session is compacted after every this many checks. */
export const COMPACT_EVERY_CHECKS = 10;
/** The quiet check's interval when nothing sets it. */
export const DEFAULT_QUIET_CHECK_MINUTES = 10;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DONE = new Set(['completed', 'cancelled']);

function addDays(date: string, days: number): string {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
}

/**
 * Why dependency `dep` is at risk for a release at phase number `phase` on `today`, or undefined: it is not available
 * and a deadline is near — a phase deadline (`byContract` before Phase 4, `byImplementation` before Phase 7) when the
 * release is in the phase before it or later; a date deadline within {@link DEADLINE_RISK_DAYS} days or passed, or
 * before the provider's expected availability (`due`).
 */
export function dependencyAtRisk(dep: WatchDependency, phase: number, today: string): string | undefined {
    return dependencyRisk(dep, phase, today)?.why;
}

/** Whether the provider delivered `dep`: available, or its todo done. */
export function dependencyDelivered(dep: WatchDependency): boolean {
    return dep.state === 'available' || DONE.has(dep.status ?? '');
}

/** {@link dependencyAtRisk} with what the risk rests on: the field, its deadline, the provider's late date. */
export function dependencyRisk(dep: WatchDependency, phase: number, today: string): { field: string; deadline: string; late?: string; why: string } | undefined {
    if (dependencyDelivered(dep)) { return undefined; }
    for (const [field, deadline] of [['byContract', dep.byContract], ['byImplementation', dep.byImplementation]] as const) {
        if (!deadline) { continue; }
        if (/^phase/.test(deadline)) {
            const n = releasePhaseNumber(deadline);
            if (phase >= n - 1) { return { field, deadline, why: `${field} ${deadline}: the release is at Phase ${phase}, ${dep.state ?? 'not available'}` }; }
            continue;
        }
        if (!DATE.test(deadline)) { continue; }
        if (deadline <= addDays(today, DEADLINE_RISK_DAYS)) { return { field, deadline, why: `${field} ${deadline}: ${deadline < today ? 'passed' : 'near'}, ${dep.state ?? 'not available'}` }; }
        if (dep.due && DATE.test(dep.due) && dep.due > deadline) { return { field, deadline, late: dep.due, why: `${field} ${deadline}: the provider expects it on ${dep.due}` }; }
    }
    return undefined;
}

/** Whether `now` is a new risk against what was reported: a later phase, another deadline, a provider later again. */
function riskChanged(was: RiskReport | undefined, now: RiskReport): boolean {
    if (!was) { return true; }
    if (now.phase > was.phase) { return true; }
    if (now.field !== was.field || now.deadline !== was.deadline) { return true; }
    return now.late !== undefined && now.late !== was.late;
}

/** The snapshot of `input`; held states keep the time `prev` first saw them. */
export function watchSnapshot(input: WatchInput, prev?: ReleaseWatchSnapshot): ReleaseWatchSnapshot {
    const { view, now } = input;
    const phase = view.process && !view.process.completed ? view.process.position.split(' › ')[0] || undefined : undefined;
    const phaseNo = releasePhaseNumber(phase);
    const today = now.slice(0, 10);
    const phaseTodos: ReleaseWatchSnapshot['phaseTodos'] = {};
    const members: Record<string, string> = {};
    const waits: Record<string, string> = {};
    for (const p of view.phaseTodos) {
        phaseTodos[p.id] = { currentPhase: p.currentPhase, ...(p.hold ? { hold: p.hold.verdict } : {}) };
        for (const m of p.members) { members[m.ref] = m.state; }
        if (p.hold && p.hold.verdict !== 'release') {
            const key = `${p.id}#${p.currentPhase}`;
            waits[key] = prev?.waits[key] ?? now;
        }
    }
    const atRisk: Record<string, string> = {};
    // Why: the reports are carried over, not recomputed from this read alone — an entry missing from one read of the
    // PRM (written meanwhile) or read with another tracking state must not be reported again.
    const reported: Record<string, RiskReport> = { ...(prev?.reported ?? input.reported ?? {}) };
    const newRisks: ReleaseWatchSnapshot['newRisks'] = [];
    for (const d of input.dependencies ?? []) {
        const risk = dependencyRisk(d, phaseNo, today);
        if (!risk) {
            // Delivered: a later risk is new again. Not at risk with the phase known: its deadline moved away.
            // With no phase read (a process in transition), a phase deadline cannot be judged: the report stays.
            if (dependencyDelivered(d) || phase) { delete reported[d.id]; }
            continue;
        }
        atRisk[d.id] = risk.why;
        const report: RiskReport = { phase: phaseNo, field: risk.field, deadline: risk.deadline, ...(risk.late ? { late: risk.late } : {}) };
        const was = reported[d.id];
        if (riskChanged(was, report)) {
            newRisks.push({ id: d.id, report, why: risk.why, dependency: d });
            reported[d.id] = report;
        } else if (was && report.phase < was.phase) {
            reported[d.id] = { ...report, phase: was.phase };
        }
    }
    return {
        at: now, release: input.release,
        ...(phase ? { phase } : {}),
        processCompleted: !!view.process?.completed,
        phaseTodos, members,
        failures: [...view.failures].sort(),
        atRisk, reported, newRisks,
        staleLeases: [...(input.staleLeases ?? [])].sort(),
        goneWindows: [...(input.goneWindows ?? [])].sort(),
        waits,
        running: [...(input.running ?? [])].sort((a, b) => a.item.localeCompare(b.item)),
        exchanges: [...(input.exchanges ?? [])].sort((a, b) => a.id.localeCompare(b.id)),
    };
}

export type WatchEventKind = 'phase-finished' | 'deadline-at-risk' | 'lease-stale' | 'window-gone';

export interface WatchEvent {
    kind: WatchEventKind;
    /** What it is about (a phase, a phase todo, the release phase of the deadlines at risk, a lease, a quest). */
    key: string;
    text: string;
    /** The dependency changes a `deadline-at-risk` event lists. */
    entries?: string[];
}

/** The events `next` raises against `prev` (see the module comment); the first snapshot raises no phase event. */
export function watchEvents(prev: ReleaseWatchSnapshot | undefined, next: ReleaseWatchSnapshot): WatchEvent[] {
    const out: WatchEvent[] = [];
    const r = next.release;
    if (prev) {
        if (prev.phase && prev.phase !== next.phase) {
            out.push({
                kind: 'phase-finished', key: prev.phase,
                text: next.processCompleted
                    ? `**Release phase finished** — ${r}: its process left ${prev.phase} and completed.`
                    : `**Release phase finished** — ${r}: its process left ${prev.phase}${next.phase ? ` and is at ${next.phase}` : ''}.`,
            });
        }
        for (const [id, p] of Object.entries(next.phaseTodos)) {
            const was = prev.phaseTodos[id];
            if (!was || was.currentPhase < 0) { continue; }
            if (p.currentPhase === -1 || p.currentPhase > was.currentPhase) {
                out.push({
                    kind: 'phase-finished', key: `${id}#${was.currentPhase}`,
                    text: p.currentPhase === -1
                        ? `**Release phase finished** — ${r}: phase ${was.currentPhase + 1} of the release phase todo ${id} is done, and with it every phase of it.`
                        : `**Release phase finished** — ${r}: phase ${was.currentPhase + 1} of the release phase todo ${id} is done; its phase hold released phase ${p.currentPhase + 1}.`,
                });
            }
        }
    }
    if (next.newRisks.length) { out.push(deadlineEvent(next)); }
    for (const lease of next.staleLeases) {
        if (!prev?.staleLeases.includes(lease)) {
            out.push({ kind: 'lease-stale', key: lease, text: `**Stale lease** — ${r}: the lease ${lease} went stale (not renewed for 30 minutes). Only the user frees it: tell the user what it holds up.` });
        }
    }
    for (const quest of next.goneWindows) {
        if (!prev?.goneWindows.includes(quest)) {
            out.push({ kind: 'window-gone', key: quest, text: `**Window gone** — ${r}: the window of the quest ${quest} is gone (no heartbeat for 90 seconds) while it holds open members of the release; nothing of it runs until the user opens it again.` });
        }
    }
    return out;
}

/** A table cell: one line, no pipe. */
const cell = (text: string): string => text.replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|');

/** The one event of a snapshot's new risks: a table of the rows (see the module comment). */
function deadlineEvent(next: ReleaseWatchSnapshot): WatchEvent {
    const phase = next.phase ?? 'no phase';
    const rows = next.newRisks.map(({ id, report, dependency: d }) => {
        const provider = [d.provider, d.state ?? 'not available', report.late ? `expected ${report.late}` : (d.due ? `due ${d.due}` : '')].filter(Boolean).join(', ');
        return `| ${cell(`${id}${d.title ? ` — ${d.title}` : ''}`)} | ${cell(d.interface ?? '—')} | ${report.field} ${report.deadline} | ${cell(provider)} |`;
    });
    const n = next.newRisks.length;
    const text = [
        `**Dependency deadline at risk** — ${next.release} at ${phase}: ${n === 1 ? 'one dependency change is' : `${n} dependency changes are`} newly at risk or at a changed risk (those reported in this phase before are not repeated).`,
        '',
        '| Dependency change | Interface | Needed by | Provider |',
        '| --- | --- | --- | --- |',
        ...rows,
        '',
        'Read the dependency changes and decide with the user: wait, move the change items that need it, or ask the provider. The phase\'s gate shows the open list (the release\'s at-risk reasons).',
    ].join('\n');
    return { kind: 'deadline-at-risk', key: `at-risk@${phase}`, text, entries: next.newRisks.map((x) => x.id) };
}

/** What the snapshot says, the times aside. */
function signature(s: ReleaseWatchSnapshot): string {
    return JSON.stringify([
        s.phase ?? '', s.processCompleted, Object.entries(s.phaseTodos).sort(), Object.entries(s.members).sort(), s.failures,
        Object.keys(s.reported).sort().map((k) => [k, s.reported[k]]), s.staleLeases, s.goneWindows, Object.keys(s.waits).sort(),
        s.running.map((x) => x.item), s.exchanges.map((x) => x.id),
    ]);
}

/** Whether `next` says nothing `prev` did not; without `prev` everything is new. */
export function nothingNew(prev: ReleaseWatchSnapshot | undefined, next: ReleaseWatchSnapshot): boolean {
    return !!prev && signature(prev) === signature(next);
}

const minutesBetween = (from: string, to: string): number => (Date.parse(to) - Date.parse(from)) / 60_000;

/** What is overdue in `s` at `now` (see the module comment), each a line. */
export function overdueOf(s: ReleaseWatchSnapshot, now: string): string[] {
    const out: string[] = [];
    for (const r of s.running) {
        if (minutesBetween(r.since, now) > RUNNING_OVERDUE_MINUTES) { out.push(`the prompt of item ${r.item} runs since ${r.since}`); }
    }
    for (const [key, since] of Object.entries(s.waits).sort()) {
        if (minutesBetween(since, now) > HOLD_OVERDUE_MINUTES) { out.push(`the hold or Wait ${key} is unchanged since ${since}`); }
    }
    for (const x of s.exchanges) {
        if (minutesBetween(x.since, now) > EXCHANGE_OVERDUE_MINUTES) { out.push(`the exchange ${x.id} is unanswered since ${x.since}`); }
    }
    return out;
}

/** What the release master's lane says, for the quiet check. */
export interface QuietLane {
    /** The last item for the release master (a message, event or check item) was created then (ISO). */
    lastItemAt?: string;
    /** A check item of the release still waits in the lane. */
    checkWaiting: boolean;
    /** An item of the lane is in error. */
    error: boolean;
}

export type QuietCheckDecision = 'queue' | 'off' | 'error' | 'in flight' | 'not quiet' | 'nothing new';

/** Whether a check item is queued now (see the module comment). `since`: the check before it (else the watch's start). */
export function quietCheckDecision(input: { minutes: number; now: string; since?: string; lane: QuietLane; nothingNew: boolean; overdue: readonly string[] }): QuietCheckDecision {
    if (!(input.minutes > 0)) { return 'off'; }
    if (input.lane.error) { return 'error'; }
    if (input.lane.checkWaiting) { return 'in flight'; }
    const last = [input.lane.lastItemAt, input.since].filter((x): x is string => !!x).sort().at(-1);
    if (last && minutesBetween(last, input.now) < input.minutes) { return 'not quiet'; }
    if (input.nothingNew && !input.overdue.length) { return 'nothing new'; }
    return 'queue';
}

/** The interval of the quiet check: the run's process setting, else the configuration (quest over workspace), else the default; never negative. */
export function quietCheckMinutesOf(processSetting: unknown, configured: unknown): number {
    for (const v of [processSetting, configured]) {
        if (typeof v === 'number' && Number.isFinite(v)) { return Math.max(0, v); }
    }
    return DEFAULT_QUIET_CHECK_MINUTES;
}

/** The heading the tenth check asks the release master to end with. */
export const CHECK_SUMMARY_HEADING = '## Summary';

/** The summary a check's answer ends with (the text under {@link CHECK_SUMMARY_HEADING}), or undefined. */
export function checkSummaryOf(answer: string | undefined): string | undefined {
    if (!answer) { return undefined; }
    const at = answer.lastIndexOf(CHECK_SUMMARY_HEADING);
    const text = at >= 0 ? answer.slice(at + CHECK_SUMMARY_HEADING.length).trim() : '';
    return text || undefined;
}

/**
 * The check item's text: the release, what is overdue, the one call to make. The check numbered a multiple of
 * {@link COMPACT_EVERY_CHECKS} asks for a summary; the check after it starts the compacted session from that summary.
 */
export function checkPrompt(input: { release: string; since?: string; overdue: readonly string[]; number: number; compactedFrom?: string }): string {
    const lines: string[] = [];
    if (input.compactedFrom) {
        lines.push(`Your conversation as the release master of ${input.release} was compacted. What you knew, as you summarised it:`, '', input.compactedFrom, '');
    }
    lines.push(
        `**Quiet check** of the release ${input.release} (check ${input.number}): nothing reached you for a while.`,
        '',
        `Call \`tomAi_getReleaseState {release: "${input.release}"${input.since ? `, since: "${input.since}"` : ''}}\` once, then act — answer, re-plan with tomAi_updateReleaseTodo, tell a collaborator, ask the user — or end the turn when nothing needs you.`,
    );
    if (input.overdue.length) { lines.push('', 'Overdue:', ...input.overdue.map((o) => `- ${o}`)); }
    if (input.number % COMPACT_EVERY_CHECKS === 0) {
        lines.push('', `End your answer with a section \`${CHECK_SUMMARY_HEADING}\`: the release's coordination state in at most 20 lines — what is running, what waits and on whom, the open decisions, what you told whom. Your conversation starts again from it.`);
    }
    return lines.join('\n');
}
