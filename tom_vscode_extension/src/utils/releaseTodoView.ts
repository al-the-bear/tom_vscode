/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * The state of a release's release todo (collab_execution 08_cex6, the release model of the idea release_cycles):
 * {@link buildReleaseTodoView}. Its release phase todos, each with its members, their states and quests, the way and
 * the chosen process, the lane or the process item and its hold, failures and reviews, hand changes, overdue members;
 * the release todo's own process position (its release process entry, e.g. `tom_specs`); narrowed to one `quest`, and
 * with `since`, whether anything is new (`nothingNew`). It is the release-todo part of the release view
 * (`buildReleaseView`, the release_cycles views phase), and what `tomAi_getReleaseState` answers until that exists.
 *
 * Pure: the plan (utils/releaseTodoPlan.ts), the run records and the queue items come in as values.
 */

import {
    itemHandChanges, laneHandChanges, phaseHoldVerdict, type HandChange, type LaneItem, type PhaseHoldVerdict, type PlanMember,
    type ReleaseTodoPlan, type ReleaseWay,
} from './releaseTodoPlan';

/** How a release phase todo was started, as recorded at its start. */
export interface PhaseTodoRunRecord {
    way: ReleaseWay;
    /** The lane its items went to. */
    run: string;
    /** The manual way: the lane's items as built. */
    lane?: LaneItem[];
    /** The process way: the process item. */
    itemId?: string;
}

/** A queue item of the release, as the view reads it. */
export interface ViewQueueItem {
    id: string;
    run: string;
    status: string;
    /** The lane item it stands for (laneItemKey), for the manual way. */
    laneKey?: string;
    /** The release phase todo a process item runs. */
    phaseTodo?: string;
    /** The member it is about (a GROUP or TODO item), when it failed. */
    ref?: string;
    /** When the item last changed (ISO). */
    changedAt?: string;
}

export interface ReleaseTodoViewInput {
    plan: ReleaseTodoPlan;
    /** The run records, by release phase todo id. */
    runs?: Readonly<Record<string, PhaseTodoRunRecord>>;
    /** The queue items of the release's lanes. */
    items?: readonly ViewQueueItem[];
    /** A member's review state (utils/reviewRecords.ts), by ref. */
    reviewOf?: (ref: string) => { state: string; file?: string } | undefined;
    /** Today, `YYYY-MM-DD`. */
    today: string;
    /** Only this quest's members (and the release phase todos holding some). */
    quest?: string;
    /** Report whether anything changed at or after this time (ISO date or date-time). */
    since?: string;
}

export type ViewMemberState = 'done' | 'running' | 'failed' | 'waiting' | 'held' | 'missing';

export interface ViewMember {
    ref: string;
    quest: string;
    id: string;
    title?: string;
    where: PlanMember['where'];
    kind: PlanMember['kind'];
    status: string;
    state: ViewMemberState;
    phase: number;
    partner?: string;
    review?: { state: string; file?: string };
    overdue?: boolean;
}

export interface ViewPhaseTodo {
    ref: string;
    id: string;
    releasePhase?: string;
    status: string;
    /** The way it runs (recorded), or none yet. */
    way?: ReleaseWay;
    run?: string;
    /** The process item of the process way. */
    item?: string;
    /** The phase it is in: the first not done; -1 when all are. */
    currentPhase: number;
    /** The phase hold before the current phase (none for the release's first phase). */
    hold?: PhaseHoldVerdict;
    members: ViewMember[];
    handChanges: HandChange[];
}

export interface ReleaseTodoView {
    quest: string;
    releaseTodo: string;
    release?: string;
    product?: string;
    /** The release todo's own process: its position as text, and whether it is completed. */
    process?: { process: string; position: string; completed: boolean };
    phaseTodos: ViewPhaseTodo[];
    /** Members that failed (status `failed`, or their queue item in error). */
    failures: string[];
    overdue: string[];
    findings: ReleaseTodoPlan['findings'];
    /** With `since`: nothing changed at or after it. */
    nothingNew?: boolean;
}

const DONE = new Set(['completed', 'cancelled']);

/** A process entry's position as text: `phase › step` of its top level, `completed` when done. */
function positionText(entry: Record<string, unknown> | undefined): { position: string; completed: boolean } {
    const levels = (entry?.position as { levels?: Array<Record<string, unknown>> } | undefined)?.levels ?? [];
    if (levels[0]?.completed === true) { return { position: 'completed', completed: true }; }
    const top = levels[levels.length - 1];
    return { position: top ? [top.phase, top.step, top.substep].filter((x) => typeof x === 'string' && x).join(' › ') : '', completed: false };
}

/** The `updated` (or `created`) date of a record, `YYYY-MM-DD`. */
const updatedOf = (entry: Record<string, unknown> | undefined): string => String(entry?.updated ?? entry?.created ?? '');

/** The state of release todo `plan.releaseTodo` (see the module comment). */
export function buildReleaseTodoView(input: ReleaseTodoViewInput): ReleaseTodoView {
    const { plan, items = [], runs = {}, today, quest } = input;
    const failedItemRefs = new Set(items.filter((i) => i.status === 'error' && i.ref).map((i) => i.ref!));
    const runningRefs = new Set(items.filter((i) => i.status === 'sending' && i.ref).map((i) => i.ref!));
    const failures: string[] = [];
    const overdue: string[] = [];
    const phaseTodos: ViewPhaseTodo[] = [];
    let changed = false;
    const sinceDate = input.since?.slice(0, 10);
    const touched = (entry: Record<string, unknown> | undefined): void => {
        if (sinceDate && updatedOf(entry) >= sinceDate) { changed = true; }
    };
    for (const pt of plan.phaseTodos) {
        touched(pt.record?.entry);
        const members: ViewMember[] = [];
        for (const m of pt.members) {
            touched(m.record?.entry);
            const failed = m.status === 'failed' || failedItemRefs.has(m.ref);
            const state: ViewMemberState = m.status === 'missing' ? 'missing'
                : DONE.has(m.status) ? 'done'
                    : failed ? 'failed'
                        : runningRefs.has(m.ref) || m.status === 'in-progress' ? 'running'
                            : m.status === 'blocked' || m.status === 'decision-needed' ? 'held' : 'waiting';
            const due = typeof m.record?.entry.due === 'string' ? m.record.entry.due : undefined;
            const isOverdue = !!due && due < today && !DONE.has(m.status);
            if (failed) { failures.push(m.ref); }
            if (isOverdue) { overdue.push(m.ref); }
            const review = input.reviewOf?.(m.ref);
            members.push({
                ref: m.ref, quest: m.quest, id: m.id, where: m.where, kind: m.kind, status: m.status, state, phase: m.phase,
                ...(m.title ? { title: m.title } : {}), ...(m.partner ? { partner: m.partner } : {}),
                ...(review ? { review } : {}), ...(isOverdue ? { overdue: true } : {}),
            });
        }
        const phaseCount = pt.phases.length;
        let currentPhase = -1;
        for (let k = 0; k < phaseCount; k++) {
            if (members.some((m) => m.phase === k && m.state !== 'done' && m.state !== 'missing')) { currentPhase = k; break; }
        }
        const record = runs[pt.id];
        const own = items.filter((i) => i.run === record?.run);
        const handChanges = !record ? [] : record.way.way === 'manual'
            // Every item of the lane counts, sent ones too: only an item gone from the queue was removed by hand.
            ? laneHandChanges(record.lane ?? [], own.filter((i) => i.laneKey).map((i) => i.laneKey!))
            : itemHandChanges(record.itemId, own.filter((i) => i.phaseTodo === pt.id && i.status !== 'sent').map((i) => i.id));
        const first = pt.order === 0 && currentPhase <= 0;
        const hold = currentPhase >= 0 && !first ? phaseHoldVerdict(plan, { phaseTodo: pt.id, phase: currentPhase }) : undefined;
        const view: ViewPhaseTodo = {
            ref: pt.ref, id: pt.id, status: pt.status, currentPhase, members, handChanges,
            ...(pt.releasePhase ? { releasePhase: pt.releasePhase } : {}),
            ...(record ? { way: record.way, run: record.run } : {}),
            ...(record?.itemId ? { item: record.itemId } : {}),
            ...(hold ? { hold } : {}),
        };
        // Since: a record updated on or after the day, a lane item changed after the time, or a hand change.
        if (sinceDate && (handChanges.length || items.some((i) => i.run === record?.run && (i.changedAt ?? '') >= (input.since ?? '')))) { changed = true; }
        phaseTodos.push(view);
    }
    touched(plan.record?.entry);
    const process = releaseProcessOf(plan.record?.entry);
    const narrowed = quest
        ? phaseTodos.map((p) => ({ ...p, members: p.members.filter((m) => m.quest === quest) })).filter((p) => p.members.length || quest === plan.quest)
        : phaseTodos;
    const view: ReleaseTodoView = {
        quest: plan.quest, releaseTodo: plan.releaseTodo,
        ...(plan.release ? { release: plan.release } : {}), ...(plan.product ? { product: plan.product } : {}),
        ...(process ? { process } : {}),
        phaseTodos: narrowed,
        failures: quest ? failures.filter((r) => r.startsWith(`${quest}/`)) : failures,
        overdue: quest ? overdue.filter((r) => r.startsWith(`${quest}/`)) : overdue,
        findings: plan.findings,
        ...(input.since !== undefined ? { nothingNew: !changed } : {}),
    };
    return view;
}

/** The release todo's own process (its first `processes` entry) as the view shows it. */
export function releaseProcessOf(releaseTodoEntry: Record<string, unknown> | undefined): ReleaseTodoView['process'] {
    const entries = Array.isArray(releaseTodoEntry?.processes) ? releaseTodoEntry!.processes as Array<Record<string, unknown>> : [];
    const e = entries[0];
    if (!e || typeof e.process !== 'string') { return undefined; }
    return { process: e.process, ...positionText(e) };
}
