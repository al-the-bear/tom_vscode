/* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys (snake_case) */
/**
 * A release todo's plan and its checks (collab_execution 08_cex6, adapted to the release model of the idea
 * release_cycles). A release todo (`group_kind: release`) lives in its owning quest only — there is no coordination
 * todo and no per-quest copy: its members are **release phase todos** (`group_kind: release_phase`), ordered by its
 * `phases`; their members are the owning quest's groups and todos (walked in its lane), groups filed in other quests
 * (`<quest>/<id>`) and partner members (the owning quest's, placed as pointers in a todo-based partner quest,
 * utils/releaseTodoMembers.ts). Vscode-free: everything comes through a {@link PlanLookup}.
 *
 * - {@link readReleaseTodoPlan}: the plan with its findings (errors stop a start, warnings are shown).
 * - {@link phaseHoldVerdict}: the phase hold — *release*, *wait* with what is missing, *inconsistent* with the reason.
 * - {@link buildReleaseTodoLane}: the manual way's items for the owning quest's lane.
 * - {@link releasePhaseWay} / {@link wayChangeRefusal}: one way per release phase todo.
 * - {@link laneHandChanges} / {@link itemHandChanges}: what was changed by hand against the recorded lane or item.
 */

import { partnerOfMember, waitingSummary, type PartnerPlacement, type ReleaseMember } from './releaseTodoMembers';
import { groupPhases, groupWalkOrder, type WalkRecord } from './todoWalkOrder';
import { isReleaseBranchMode } from './revisioningMode';

/** A todo record as the plan reads it (a pointer resolved to its record). */
export interface PlanRecord {
    quest: string;
    id: string;
    entry: Record<string, unknown>;
    /** The record is in a `-deleted` file (counts as cancelled). */
    deleted?: boolean;
}

/** What the plan reads, from the todo files on disk. */
export interface PlanLookup {
    /** `quest`/`id` resolved to its record (through a pointer). */
    record(quest: string, id: string): PlanRecord | undefined;
    /** The quests whose todo files exist (for the checks across every quest). */
    quests(): string[];
    /** The live records of `quest` (pointers left out). */
    liveRecords(quest: string): PlanRecord[];
    /** The owning quest's partner placements. */
    placements(quest: string): PartnerPlacement[];
    /** The phase ids of process `process` (the release's process), or undefined when unknown. */
    processPhases?(process: string): string[] | undefined;
    /** The revisioning mode the owning quest's units run in. */
    revisioningMode?(quest: string): string | undefined;
}

export type PlanSeverity = 'error' | 'warning';

export interface PlanFinding {
    severity: PlanSeverity;
    code: string;
    /** `<quest>/<id>` it is about. */
    todo: string;
    message: string;
}

export type PlanMemberWhere = 'walked' | 'partner' | 'foreign';

/** A member of a release phase todo. */
export interface PlanMember {
    ref: string;
    quest: string;
    id: string;
    where: PlanMemberWhere;
    /** A group (its own members walked by the group walk) or a single todo. */
    kind: 'group' | 'todo';
    /** The record's core status (`cancelled` for a deleted record, `missing` without one). */
    status: string;
    title?: string;
    /** The phase of its release phase todo (0 the first). */
    phase: number;
    /** A partner member: the partner quest. */
    partner?: string;
    /** An own group with no members: notified at once in the manual way. */
    empty?: boolean;
    record?: PlanRecord;
}

/** A release phase todo of the plan. */
export interface PlanPhaseTodo {
    ref: string;
    id: string;
    /** Its `release_phase`: the phase of the release's process it serves. */
    releasePhase?: string;
    /** Its place in the release todo's `phases` (0 the first). */
    order: number;
    status: string;
    /** Its own phases, member refs. */
    phases: string[][];
    members: PlanMember[];
    record?: PlanRecord;
}

export interface ReleaseTodoPlan {
    quest: string;
    releaseTodo: string;
    /** `<product>@<version>`. */
    release?: string;
    product?: string;
    /** The release's process (the release todo's first `processes` entry). */
    process?: string;
    /** The release todo's record. */
    record?: PlanRecord;
    phaseTodos: PlanPhaseTodo[];
    findings: PlanFinding[];
    /** No error among the findings. */
    ok: boolean;
}

const DONE = new Set(['completed', 'cancelled']);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const refOf = (quest: string, id: string): string => `${quest}/${id}`;

function qualify(member: string, quest: string): [string, string] {
    const slash = member.indexOf('/');
    return slash < 0 ? [quest, member] : [member.slice(0, slash), member.slice(slash + 1)];
}

/** A record's status as the plan counts it: a deleted record is cancelled, none is `missing`. */
export function recordStatus(r: PlanRecord | undefined): string {
    if (!r) { return 'missing'; }
    if (r.deleted) { return 'cancelled'; }
    return (str(r.entry.status) ?? 'not-started').toLowerCase();
}

const isGroup = (e: Record<string, unknown>): boolean => e.status === 'group' || list(e.comprised_of).length > 0;

/** The refs every release todo of every quest holds, directly or through its release phase todos. */
function releaseHoldings(lookup: PlanLookup): Map<string, string[]> {
    const out = new Map<string, string[]>();
    const add = (member: string, release: string): void => {
        const l = out.get(member) ?? [];
        if (!l.includes(release)) { l.push(release); }
        out.set(member, l);
    };
    for (const quest of lookup.quests()) {
        for (const rel of lookup.liveRecords(quest)) {
            if (rel.entry.group_kind !== 'release') { continue; }
            const relRef = refOf(rel.quest, rel.id);
            for (const m of list(rel.entry.comprised_of)) {
                const phase = lookup.record(...qualify(m, rel.quest));
                if (!phase) { continue; }
                add(refOf(phase.quest, phase.id), relRef);
                if (phase.entry.group_kind !== 'release_phase') { continue; }
                for (const pm of list(phase.entry.comprised_of)) {
                    const r = lookup.record(...qualify(pm, phase.quest));
                    if (r) { add(refOf(r.quest, r.id), relRef); }
                }
            }
        }
    }
    return out;
}

/** The groups (any quest) that name `ref` as a member, other than `except`. */
function otherParents(lookup: PlanLookup, ref: string, except: string): string[] {
    const out: string[] = [];
    for (const quest of lookup.quests()) {
        for (const g of lookup.liveRecords(quest)) {
            const gRef = refOf(g.quest, g.id);
            if (gRef === except) { continue; }
            for (const m of list(g.entry.comprised_of)) {
                const r = lookup.record(...qualify(m, g.quest));
                if (r && refOf(r.quest, r.id) === ref) { out.push(gRef); break; }
            }
        }
    }
    return out;
}

/** The phases of a group as written: its `phases`, else its `comprised_of` as one phase (members qualified). */
function writtenPhases(entry: Record<string, unknown>, quest: string): { phases: string[][]; members: string[] } {
    const members = list(entry.comprised_of).map((m) => qualify(m, quest).join('/'));
    const phases = Array.isArray(entry.phases) ? (entry.phases as unknown[]).map((p) => list(p).map((m) => qualify(m, quest).join('/'))) : [];
    return { phases: phases.length ? phases : members.length ? [members] : [], members };
}

/** The phase checks of one group: every member exactly once, every phase entry a member, no dependency into the same or a later phase. */
function phaseFindings(lookup: PlanLookup, ref: string, entry: Record<string, unknown>, quest: string): PlanFinding[] {
    const out: PlanFinding[] = [];
    const { phases, members } = writtenPhases(entry, quest);
    if (!Array.isArray(entry.phases)) { return out; }
    const seen = new Map<string, number>();
    phases.forEach((p, k) => {
        for (const m of p) {
            if (seen.has(m)) { out.push({ severity: 'error', code: 'phaseTwice', todo: ref, message: `${m} is in phase ${seen.get(m)! + 1} and phase ${k + 1}` }); continue; }
            seen.set(m, k);
            if (!members.includes(m)) { out.push({ severity: 'error', code: 'phaseNotMember', todo: ref, message: `phase ${k + 1} names ${m}, which is no member (comprised_of)` }); }
        }
    });
    for (const m of members) {
        if (!seen.has(m)) { out.push({ severity: 'error', code: 'memberWithoutPhase', todo: ref, message: `the member ${m} is in none of the phases` }); }
    }
    for (const [m, k] of seen) {
        const r = lookup.record(...qualify(m, quest));
        for (const dep of [...list(r?.entry.dependencies), ...list(r?.entry.blocked_by)]) {
            const depRef = qualify(dep, r?.quest ?? quest).join('/');
            const dk = seen.get(depRef);
            if (dk !== undefined && dk >= k) {
                out.push({ severity: 'error', code: 'dependencyInPhase', todo: ref, message: `${m} (phase ${k + 1}) depends on ${depRef} (phase ${dk + 1}): a dependency must point into an earlier phase` });
            }
        }
    }
    return out;
}

const PHASE_CODES = new Set(['phaseTwice', 'phaseNotMember', 'memberWithoutPhase', 'dependencyInPhase', 'phaseTodoOutsidePhases', 'phaseTodoMissing']);

/** Whether a finding makes the phases inconsistent (the phase hold reports it instead of waiting). */
export const isPhaseFinding = (f: PlanFinding): boolean => f.severity === 'error' && PHASE_CODES.has(f.code);

/** The plan of release todo `quest`/`releaseTodo`, with its checks. */
export function readReleaseTodoPlan(quest: string, releaseTodo: string, lookup: PlanLookup): ReleaseTodoPlan {
    const findings: PlanFinding[] = [];
    const relRef = refOf(quest, releaseTodo);
    const err = (code: string, todo: string, message: string): void => { findings.push({ severity: 'error', code, todo, message }); };
    const warn = (code: string, todo: string, message: string): void => { findings.push({ severity: 'warning', code, todo, message }); };
    const rel = lookup.record(quest, releaseTodo);
    const plan: ReleaseTodoPlan = { quest, releaseTodo, phaseTodos: [], findings, ok: false };
    if (!rel || rel.quest !== quest) {
        err('releaseTodoMissing', relRef, `there is no release todo ${relRef}`);
        return plan;
    }
    const release = str(rel.entry.release);
    const product = str(rel.entry.product);
    if (rel.entry.group_kind !== 'release') { err('notReleaseTodo', relRef, `${relRef} has no group_kind: release`); }
    if (!release) { err('releaseMissing', relRef, `${relRef} names no release`); }
    if (!product) { err('productMissing', relRef, `${relRef} names no product`); }
    plan.release = release;
    plan.product = product;
    plan.record = rel;
    const processes = Array.isArray(rel.entry.processes) ? rel.entry.processes as Array<Record<string, unknown>> : [];
    plan.process = str(processes[0]?.process);
    // The only release todo of its release, in every quest.
    if (release) {
        for (const q of lookup.quests()) {
            for (const other of lookup.liveRecords(q)) {
                if (other.entry.group_kind === 'release' && str(other.entry.release) === release && refOf(other.quest, other.id) !== relRef) {
                    err('releaseTwice', relRef, `${refOf(other.quest, other.id)} is a release todo of ${release} too: a release has exactly one`);
                }
            }
        }
    }
    // The release phase todos, in the release todo's `phases` order.
    findings.push(...phaseFindings(lookup, relRef, rel.entry, quest).map((f) => (f.code === 'phaseNotMember' || f.code === 'memberWithoutPhase'
        ? { ...f, code: f.code === 'memberWithoutPhase' ? 'phaseTodoOutsidePhases' : f.code } : f)));
    const ordered = writtenPhases(rel.entry, quest).phases.flat().filter((m, i, a) => a.indexOf(m) === i);
    const processPhaseIds = plan.process ? lookup.processPhases?.(plan.process) : undefined;
    const holdings = releaseHoldings(lookup);
    const placements = lookup.placements(quest);
    const mode = lookup.revisioningMode?.(quest);
    ordered.forEach((ref, order) => {
        const [pq, pid] = qualify(ref, quest);
        const phase = lookup.record(pq, pid);
        if (!phase) { err('phaseTodoMissing', ref, `the release phase todo ${ref} does not exist`); return; }
        const pRef = refOf(phase.quest, phase.id);
        if (phase.quest !== quest) { err('phaseTodoForeign', pRef, `${pRef} is in another quest: a release todo's release phase todos are in its own quest`); }
        if (phase.entry.group_kind !== 'release_phase') { err('notReleasePhase', pRef, `${pRef}, a member of ${relRef}, has no group_kind: release_phase`); }
        const releasePhase = str(phase.entry.release_phase);
        if (!releasePhase) { err('releasePhaseMissing', pRef, `${pRef} names no release_phase`); }
        else if (processPhaseIds && !processPhaseIds.includes(releasePhase)) { err('unknownReleasePhase', pRef, `${pRef} names release_phase ${releasePhase}, which is no phase of ${plan.process}`); }
        for (const parent of otherParents(lookup, pRef, relRef)) { err('phaseTodoInOtherGroup', pRef, `${pRef} is a member of ${parent} too: a release phase todo belongs to its release todo only`); }
        findings.push(...phaseFindings(lookup, pRef, phase.entry, phase.quest));
        const { phases } = writtenPhases(phase.entry, phase.quest);
        const phaseTodo: PlanPhaseTodo = { ref: pRef, id: phase.id, order, status: recordStatus(phase), phases, members: [], record: phase, ...(releasePhase ? { releasePhase } : {}) };
        const seen = new Set<string>();
        phases.forEach((refs, k) => {
            for (const mRef of refs) {
                if (seen.has(mRef)) { continue; }
                seen.add(mRef);
                const [mq, mid] = qualify(mRef, phase.quest);
                const r = lookup.record(mq, mid);
                const partner = mq === quest ? partnerOfMember(placements, mid) : undefined;
                const where: PlanMemberWhere = mq !== quest ? 'foreign' : partner ? 'partner' : 'walked';
                const status = recordStatus(r);
                const member: PlanMember = {
                    ref: refOf(mq, mid), quest: mq, id: mid, where, kind: r && isGroup(r.entry) ? 'group' : 'todo', status, phase: k,
                    ...(str(r?.entry.title) ? { title: str(r?.entry.title) } : {}),
                    ...(partner ? { partner } : {}),
                    ...(r && isGroup(r.entry) && list(r.entry.comprised_of).length === 0 ? { empty: true } : {}),
                    ...(r ? { record: r } : {}),
                };
                phaseTodo.members.push(member);
                if (!r) { err('memberMissing', member.ref, `${member.ref}, a member of ${pRef}, does not exist`); continue; }
                if (r.deleted) { warn('memberDeleted', member.ref, `${member.ref} is deleted: it counts as cancelled`); }
                else if (DONE.has(status)) { warn('memberClosed', member.ref, `${member.ref} is ${status}: it counts as done and is not run again`); }
                const others = (holdings.get(member.ref) ?? []).filter((x) => x !== relRef);
                if (others.length) { err('groupInTwoReleases', member.ref, `${member.ref} belongs to ${others.join(', ')} too: a group belongs to one release todo`); }
                if (where !== 'walked') { continue; }
                // The owning quest's own members: resources and DONE WHEN.
                const resources = list(r.entry.resources);
                if (member.kind === 'group') {
                    if (!resources.length) {
                        if (mode && isReleaseBranchMode(mode)) { err('groupWithoutRepository', member.ref, `${member.ref} names no resources: in ${mode} every group names its repositories`); }
                        else { warn('groupWithoutResources', member.ref, `${member.ref} names no resources`); }
                    } else if (mode && isReleaseBranchMode(mode) && !resources.some((x) => x.startsWith('git://') || x.startsWith('git-release://'))) {
                        err('groupWithoutRepository', member.ref, `${member.ref} names no repository among its resources: in ${mode} every group names its repositories`);
                    }
                    for (const tRef of list(r.entry.comprised_of)) {
                        const t = lookup.record(...qualify(tRef, r.quest));
                        if (t && !isGroup(t.entry) && !DONE.has(recordStatus(t)) && !String(t.entry.description ?? '').includes('DONE WHEN')) {
                            warn('noDoneWhen', refOf(t.quest, t.id), `${refOf(t.quest, t.id)} has no DONE WHEN in its description`);
                        }
                    }
                } else if (!DONE.has(status) && !String(r.entry.description ?? '').includes('DONE WHEN')) {
                    warn('noDoneWhen', member.ref, `${member.ref} has no DONE WHEN in its description`);
                }
            }
        });
        plan.phaseTodos.push(phaseTodo);
    });
    plan.ok = !findings.some((f) => f.severity === 'error');
    return plan;
}

// ---------------------------------------------------------------------------
// The phase hold
// ---------------------------------------------------------------------------

export type PhaseHoldVerdict =
    | { verdict: 'release' }
    | { verdict: 'wait'; missing: string[]; text: string }
    | { verdict: 'inconsistent'; reason: string };

/** Where the hold stands: before phase `phase` (0 the first) of the release phase todo `phaseTodo` (its id or ref). */
export interface HoldPoint {
    phaseTodo: string;
    phase: number;
}

const asMember = (m: PlanMember): ReleaseMember => ({
    ref: m.ref, quest: m.quest, id: m.id, kind: m.where, status: m.status, parent: '', depth: 1, ...(m.partner ? { partner: m.partner } : {}),
});

/**
 * The phase hold before `at`: it releases once every member of the earlier phases of that release phase todo — and
 * every member of the release phase todos before it — is completed or cancelled, in every quest (partner members by
 * their record's status; a deleted record counts as cancelled). Inconsistent phases or a missing release phase todo
 * are reported, not waited on.
 */
export function phaseHoldVerdict(plan: ReleaseTodoPlan, at: HoldPoint): PhaseHoldVerdict {
    const inconsistent = plan.findings.find((f) => isPhaseFinding(f) || f.code === 'releaseTodoMissing');
    if (inconsistent) { return { verdict: 'inconsistent', reason: `${inconsistent.todo}: ${inconsistent.message}` }; }
    const target = plan.phaseTodos.find((p) => p.id === at.phaseTodo || p.ref === at.phaseTodo);
    if (!target) { return { verdict: 'inconsistent', reason: `${at.phaseTodo} is no release phase todo of ${plan.quest}/${plan.releaseTodo}` }; }
    const before = [
        ...plan.phaseTodos.filter((p) => p.order < target.order).flatMap((p) => p.members),
        ...target.members.filter((m) => m.phase < at.phase),
    ];
    const open = before.filter((m) => m.status !== 'missing' && !DONE.has(m.status));
    if (!open.length) { return { verdict: 'release' }; }
    const summary = waitingSummary(before.filter((m) => m.status !== 'missing').map(asMember), true);
    return { verdict: 'wait', missing: open.map((m) => m.ref), text: `phase ${at.phase + 1} of ${target.id}: ${summary.text}` };
}

// ---------------------------------------------------------------------------
// The manual way: the owning quest's lane
// ---------------------------------------------------------------------------

export type LaneItem =
    | { kind: 'phase-hold'; phaseTodo: string; phase: number }
    | { kind: 'group'; ref: string; phaseTodo: string; phase: number }
    | { kind: 'todo'; ref: string; phaseTodo: string; phase: number }
    | { kind: 'notify'; name: string };

/** A lane item's key, for comparing lanes: `hold:<phase todo>#<k>`, `group:<ref>`, `todo:<ref>`, `notify:<name>`. */
export function laneItemKey(i: LaneItem): string {
    switch (i.kind) {
        case 'phase-hold': return `hold:${i.phaseTodo}#${i.phase}`;
        case 'notify': return `notify:${i.name}`;
        default: return `${i.kind}:${i.ref}`;
    }
}

/** The plan's members as the walk order reads them (utils/todoWalkOrder.ts). */
function walkLookupOf(plan: ReleaseTodoPlan, lookup: PlanLookup): (quest: string, id: string) => WalkRecord | undefined {
    const placements = lookup.placements(plan.quest);
    return (quest, id) => {
        const r = lookup.record(quest, id);
        if (!r) { return undefined; }
        const partner = quest === plan.quest ? partnerOfMember(placements, id) : undefined;
        return {
            quest, id, status: recordStatus(r),
            ...(str(r.entry.title) ? { title: str(r.entry.title) } : {}),
            ...(Array.isArray(r.entry.comprised_of) ? { comprisedOf: list(r.entry.comprised_of) } : {}),
            ...(Array.isArray(r.entry.phases) ? { phases: (r.entry.phases as unknown[]).map(list) } : {}),
            ...(str(r.entry.group_kind) ? { groupKind: str(r.entry.group_kind) } : {}),
            ...(partner ? { partnerQuest: partner } : {}),
        };
    };
}

/**
 * The manual way's items for the owning quest's lane: per release phase todo in the release todo's `phases` order,
 * per phase `k` inside it — a phase-hold item before every phase but the first of the release (released by
 * {@link phaseHoldVerdict}), then each own group's GROUP item (a single own todo's TODO item) followed by
 * `Notify <member-id>-<release phase todo id>`; a member that is empty or done gets its Notify at once. After the last
 * phase of a release phase todo, `Notify done-<release phase todo id>`. Hold members (other quests, partners) get no
 * item: the phase hold waits for them. Built from the walk order.
 */
export function buildReleaseTodoLane(plan: ReleaseTodoPlan, lookup: PlanLookup): LaneItem[] {
    const items: LaneItem[] = [];
    const walk = walkLookupOf(plan, lookup);
    plan.phaseTodos.forEach((pt, ptIndex) => {
        const record = walk(...qualify(pt.ref, plan.quest));
        if (!record) { return; }
        const order = groupWalkOrder({ ...record, comprisedOf: pt.phases.flat(), phases: pt.phases }, walk);
        const phaseCount = groupPhases({ quest: record.quest, comprisedOf: pt.phases.flat(), phases: pt.phases }).length;
        for (let k = 0; k < phaseCount; k++) {
            if (ptIndex > 0 || k > 0) { items.push({ kind: 'phase-hold', phaseTodo: pt.id, phase: k }); }
            for (const m of order.members.filter((x) => x.phase === k && x.where === 'walked')) {
                const planned = pt.members.find((x) => x.ref === m.ref);
                const done = m.state === 'done' || m.state === 'missing';
                if (!done && !planned?.empty) {
                    items.push(planned?.kind === 'todo'
                        ? { kind: 'todo', ref: m.ref, phaseTodo: pt.id, phase: k }
                        : { kind: 'group', ref: m.ref, phaseTodo: pt.id, phase: k });
                }
                items.push({ kind: 'notify', name: `${m.id}-${pt.id}` });
            }
        }
        items.push({ kind: 'notify', name: `done-${pt.id}` });
    });
    return items;
}

// ---------------------------------------------------------------------------
// The way rule
// ---------------------------------------------------------------------------

export type ReleaseWay = { way: 'process'; process: string } | { way: 'manual' };

/**
 * The way a release phase todo runs: its `work_type`, else the release todo's, else the queuing run's work type — a
 * process id is the process way, `none` (or nothing) the manual way. One way per release phase todo.
 */
export function releasePhaseWay(phaseTodo: Record<string, unknown>, releaseTodo: Record<string, unknown>, laneWorkType?: string): ReleaseWay {
    const chosen = str(phaseTodo.work_type) ?? str(releaseTodo.work_type) ?? (laneWorkType?.trim() || undefined);
    return chosen && chosen !== 'none' ? { way: 'process', process: chosen } : { way: 'manual' };
}

/** Why a release phase todo may not switch to `next` once it runs `recorded`; undefined when it may. */
export function wayChangeRefusal(phaseTodo: string, recorded: ReleaseWay | undefined, next: ReleaseWay, started: boolean): string | undefined {
    if (!recorded || !started) { return undefined; }
    if (recorded.way !== next.way) { return `${phaseTodo} runs the ${recorded.way} way: a release phase todo keeps the way it started with`; }
    if (recorded.way === 'process' && next.way === 'process' && recorded.process !== next.process) {
        return `${phaseTodo} runs the process ${recorded.process}: a release phase todo keeps its process while it runs`;
    }
    return undefined;
}

// ---------------------------------------------------------------------------
// Hand changes
// ---------------------------------------------------------------------------

export interface HandChange {
    kind: 'removed' | 'added' | 'moved';
    key: string;
}

/** What differs between the recorded lane and the lane's items now (keys from {@link laneItemKey}). */
export function laneHandChanges(recorded: readonly LaneItem[], current: readonly string[]): HandChange[] {
    const want = recorded.map(laneItemKey);
    const out: HandChange[] = [];
    for (const k of want) { if (!current.includes(k)) { out.push({ kind: 'removed', key: k }); } }
    for (const k of current) { if (!want.includes(k)) { out.push({ kind: 'added', key: k }); } }
    // The items both have, in a different order.
    const common = want.filter((k) => current.includes(k));
    const now = current.filter((k) => want.includes(k));
    common.forEach((k, i) => { if (now[i] !== k) { out.push({ kind: 'moved', key: k }); } });
    return out;
}

/** What differs for the process way: the recorded process item is gone, or another item runs the release phase todo. */
export function itemHandChanges(recordedItem: string | undefined, current: readonly string[]): HandChange[] {
    const out: HandChange[] = [];
    if (recordedItem && !current.includes(recordedItem)) { out.push({ kind: 'removed', key: `item:${recordedItem}` }); }
    for (const id of current) { if (id !== recordedItem) { out.push({ kind: 'added', key: `item:${id}` }); } }
    return out;
}
