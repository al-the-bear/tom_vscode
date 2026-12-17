/**
 * The RELEASE EXPLORER's sections taken over from the plan's FEATURE EXPLORER (collab_execution 10_cex6, the user's
 * decisions (a) on every item): built on top of the page model (utils/releaseExplorerModel.ts) from the release
 * todo's state (tomAi_getReleaseState's view, utils/releaseTodoView.ts) and the stores the other views read.
 *
 * - **Header extras** ({@link headerExtras}): the way of each release phase todo (manual, or process with its
 *   process), the release todo's review setting with its source, a one-line state ("Phase 2 of 3 running · 5 of 9
 *   groups done"), the next heartbeat (the release's quiet check, the quest keeper's heartbeat times).
 * - **Board cards** ({@link MemberDetail}): a member's progress, effective revisioning mode, review state and the
 *   repositories its resources name, opening to its todos with their resources and claim state.
 * - **Where each quest stands** ({@link standing}): per quest the lane position ("item 3 of 7", or the process item's
 *   position) — from this window's queue, so another quest's lane says "in its own window" — and per phase column
 *   what ends it: its Notify `done-<phase todo>` sent (manual) or its hold released (process).
 * - **Dependencies** ({@link dependencyGraph}): the board members' dependencies as a Mermaid graph, one box per
 *   phase; an arrow across quests dashed and labelled, one into the same or a later phase red.
 * - **Resources** ({@link resourceRows}): resource → the members naming it per phase, where it comes from (todo,
 *   group, release, quest defaults), its lease now, overlaps inside one phase marked.
 * - **Activity** ({@link activity}): the release's history, newest first, with its kinds, quests and groups for the
 *   page's filters.
 * - **Needs attention** ({@link attention}): what waits for the user, each with its actions.
 *
 * Pure.
 */

import type { ReleaseTodoView, ViewPhaseTodo } from './releaseTodoView';

const DONE = new Set(['completed', 'cancelled']);

// ---------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------

export interface HeaderExtras {
    ways: Array<{ phaseTodo: string; phase?: string; way: string }>;
    /** `review: on, from the release todo` (utils/reviewSetting.ts reviewLine). */
    review?: string;
    /** "Phase 2 of 3 running · 5 of 9 groups done". */
    state: string;
    /** When the next heartbeat or quiet check fires (ISO), if one is set. */
    nextHeartbeat?: string;
}

export interface HeartbeatTimers {
    /** The release's quiet check: its last run and interval. */
    quietCheck?: { lastAt?: string; everyMinutes?: number };
    /** The quest keeper's daily heartbeat times, `HH:MM` local. */
    heartbeatTimes?: readonly string[];
}

const wayText = (p: ViewPhaseTodo): string => (!p.way ? 'not queued' : p.way.way === 'process' ? `process ${p.way.process}` : 'manual');

/** When the next of `timers` fires after `now` (ISO), or undefined. */
export function nextHeartbeat(timers: HeartbeatTimers, now: Date): string | undefined {
    const candidates: number[] = [];
    const qc = timers.quietCheck;
    if (qc?.everyMinutes) {
        const last = qc.lastAt ? Date.parse(qc.lastAt) : NaN;
        candidates.push(Number.isFinite(last) ? Math.max(last + qc.everyMinutes * 60_000, now.getTime()) : now.getTime() + qc.everyMinutes * 60_000);
    }
    for (const t of timers.heartbeatTimes ?? []) {
        const m = /^(\d{1,2}):(\d{2})$/.exec(t);
        if (!m) { continue; }
        const at = new Date(now);
        at.setHours(Number(m[1]), Number(m[2]), 0, 0);
        if (at.getTime() <= now.getTime()) { at.setDate(at.getDate() + 1); }
        candidates.push(at.getTime());
    }
    return candidates.length ? new Date(Math.min(...candidates)).toISOString() : undefined;
}

/** The header extras of the release todo's state. */
export function headerExtras(state: ReleaseTodoView | undefined, review: string | undefined, timers: HeartbeatTimers, now: Date): HeaderExtras {
    const phases = state?.phaseTodos ?? [];
    const members = phases.flatMap((p) => p.members);
    const running = phases.findIndex((p) => !DONE.has(p.status));
    const phaseText = !phases.length ? 'no release phase todos'
        : running < 0 ? `all ${phases.length} phases done`
            : `Phase ${running + 1} of ${phases.length} ${phases[running].status === 'in-progress' ? 'running' : phases[running].status === 'group' ? 'not queued' : phases[running].status}`;
    const next = nextHeartbeat(timers, now);
    return {
        ways: phases.map((p) => ({ phaseTodo: p.id, ...(p.releasePhase ? { phase: p.releasePhase } : {}), way: wayText(p) })),
        ...(review ? { review } : {}),
        state: `${phaseText} · ${members.filter((m) => m.state === 'done').length} of ${members.length} groups done`,
        ...(next ? { nextHeartbeat: next } : {}),
    };
}

// ---------------------------------------------------------------------------
// Board cards
// ---------------------------------------------------------------------------

/** A board member's card: what the plan's FEATURE EXPLORER card showed. */
export interface MemberDetail {
    progress?: { done: number; total: number };
    /** `releasebranch-strict (release-todo rel1)`. */
    mode?: string;
    /** `passed (round 2)`, `review off (…)`, … */
    review?: string;
    repositories: string[];
    todos: Array<{ ref: string; title: string; status: string; resources: string[]; claim?: string }>;
}

/** The repository names a list of resources names (`git://<server>/<owner>/<repository>…`), sorted, each once. */
export function repositoriesOf(resources: readonly string[]): string[] {
    const out = new Set<string>();
    for (const r of resources) {
        const m = /^git(?:-release)?:\/\/[^/]+\/[^/]+\/([^/@#]+)/.exec(r);
        if (m) { out.add(m[1]); }
    }
    return [...out].sort();
}

// ---------------------------------------------------------------------------
// Where each quest stands, and the phase column's end
// ---------------------------------------------------------------------------

/** A queue item of this window in the release's lanes. */
export interface LaneItem {
    id: string;
    run: string;
    status: string;
    /** The release phase todo a process item runs. */
    phaseTodo?: string;
    /** A process item's position (its runner's position key). */
    position?: string;
    /** The member it walks (a GROUP or TODO item). */
    member?: string;
    title?: string;
    /** It waits for leases: what for. */
    leaseWait?: string;
    error?: string;
}

export interface Standing {
    /** Per quest: where its share stands. */
    byQuest: Record<string, string>;
    /** Per release phase todo: what ends its phase, and whether it has. */
    columnEnd: Record<string, { text: string; done: boolean }>;
}

/** Where each quest stands and what ends each phase column (see the module comment). */
export function standing(state: ReleaseTodoView | undefined, items: readonly LaneItem[], quests: readonly string[], windowQuest: string, notified: readonly string[]): Standing {
    const byQuest: Record<string, string> = {};
    const columnEnd: Standing['columnEnd'] = {};
    const phases = state?.phaseTodos ?? [];
    const current = phases.find((p) => !DONE.has(p.status));
    for (const q of quests) {
        if (q !== windowQuest) { byQuest[q] = 'in its own window'; continue; }
        if (!current) { byQuest[q] = phases.length ? 'done' : 'not started'; continue; }
        if (current.way?.way === 'process') {
            const item = items.find((i) => i.id === current.item || i.phaseTodo === current.id);
            byQuest[q] = item ? `process item ${item.status}${item.position ? ` at ${item.position}` : ''}` : 'process item not in this window\'s queue';
            continue;
        }
        const lane = items.filter((i) => i.run === (current.run ?? ''));
        if (!lane.length) { byQuest[q] = current.way ? 'nothing queued in its lane' : 'not queued'; continue; }
        const at = lane.findIndex((i) => i.status !== 'sent');
        byQuest[q] = at < 0 ? `all ${lane.length} items sent` : `item ${at + 1} of ${lane.length}`;
    }
    for (const p of phases) {
        if (p.way?.way === 'process') {
            const hold = p.hold;
            columnEnd[p.id] = hold && hold.verdict === 'wait' ? { text: `hold: waits for ${hold.missing.join(', ')}`, done: false }
                : hold && hold.verdict === 'inconsistent' ? { text: `hold inconsistent: ${hold.reason}`, done: false }
                    : DONE.has(p.status) ? { text: 'hold released', done: true } : { text: 'hold not reached', done: false };
        } else {
            const name = `done-${p.id}`;
            const sent = notified.includes(name);
            columnEnd[p.id] = { text: `Notify ${name} ${sent ? 'sent' : 'not sent yet'}`, done: sent };
        }
    }
    return { byQuest, columnEnd };
}

// ---------------------------------------------------------------------------
// Dependencies
// ---------------------------------------------------------------------------

export interface GraphMember { ref: string; title: string; quest: string; phase: number; phaseLabel: string }
export interface GraphEdge { from: string; to: string; cross: boolean; against: boolean }

const nodeId = (ref: string): string => `n_${ref.replace(/[^A-Za-z0-9_]/g, '_')}`;
const mermaidText = (s: string): string => s.replace(/["[\]{}()<>|]/g, ' ').trim();

/**
 * The dependency graph of the board's members: `deps` maps a member to the members it depends on (its own and its
 * todos' dependencies, already lifted to board members). An edge across quests is dashed and labelled with the quest
 * depended on; one into the same or a later phase is against the phase order (red).
 */
export function dependencyGraph(members: readonly GraphMember[], deps: ReadonlyArray<{ from: string; to: string }>): { edges: GraphEdge[]; mermaid: string } {
    const byRef = new Map(members.map((m) => [m.ref, m]));
    const seen = new Set<string>();
    const edges: GraphEdge[] = [];
    for (const d of deps) {
        const a = byRef.get(d.from);
        const b = byRef.get(d.to);
        if (!a || !b || a.ref === b.ref || seen.has(`${a.ref}>${b.ref}`)) { continue; }
        seen.add(`${a.ref}>${b.ref}`);
        edges.push({ from: a.ref, to: b.ref, cross: a.quest !== b.quest, against: b.phase >= a.phase });
    }
    const lines = ['flowchart LR'];
    const phases = [...new Set(members.map((m) => m.phase))].sort((x, y) => x - y);
    for (const ph of phases) {
        const inPhase = members.filter((m) => m.phase === ph);
        lines.push(`  subgraph p${ph}["${mermaidText(inPhase[0].phaseLabel)}"]`);
        for (const m of inPhase) { lines.push(`    ${nodeId(m.ref)}["${mermaidText(m.title)} · ${m.quest}"]`); }
        lines.push('  end');
    }
    edges.forEach((e) => {
        // The arrow points from what is needed to what needs it; a dashed one crosses quests.
        lines.push(e.cross ? `  ${nodeId(e.to)} -. ${mermaidText(byRef.get(e.to)!.quest)} .-> ${nodeId(e.from)}` : `  ${nodeId(e.to)} --> ${nodeId(e.from)}`);
    });
    edges.forEach((e, i) => { if (e.against) { lines.push(`  linkStyle ${i} stroke:#d33,stroke-width:2px`); } });
    return { edges, mermaid: lines.join('\n') };
}

// ---------------------------------------------------------------------------
// Resources
// ---------------------------------------------------------------------------

export interface ResourceUse { resource: string; ref: string; title: string; phase: number; phaseLabel: string; source: string }

export interface ResourceRow {
    resource: string;
    uses: Array<{ ref: string; title: string; phaseLabel: string; source: string }>;
    /** Who holds a lease on it now (the tables RESOURCE LEASES read last). */
    lease?: string;
    /** Two members of one phase name it (or overlapping resources). */
    overlap: boolean;
}

/** Resource → its uses per phase, its lease, the overlaps inside one phase (`overlaps` decides two resources meet). */
export function resourceRows(uses: readonly ResourceUse[], leaseOf: (resource: string) => string | undefined, overlaps: (a: string, b: string) => boolean): ResourceRow[] {
    const byResource = new Map<string, ResourceUse[]>();
    for (const u of uses) { byResource.set(u.resource, [...(byResource.get(u.resource) ?? []), u]); }
    const overlapping = new Set<string>();
    for (const a of uses) {
        for (const b of uses) {
            if (a.ref !== b.ref && a.phase === b.phase && overlaps(a.resource, b.resource)) { overlapping.add(a.resource); overlapping.add(b.resource); }
        }
    }
    return [...byResource.entries()].sort((x, y) => x[0].localeCompare(y[0])).map(([resource, list]) => {
        const lease = leaseOf(resource);
        return {
            resource,
            uses: list.sort((x, y) => x.phase - y.phase || x.ref.localeCompare(y.ref)).map((u) => ({ ref: u.ref, title: u.title, phaseLabel: u.phaseLabel, source: u.source })),
            ...(lease ? { lease } : {}),
            overlap: overlapping.has(resource),
        };
    });
}

// ---------------------------------------------------------------------------
// Activity
// ---------------------------------------------------------------------------

export interface ActivityEntry { at: string; kind: string; quest?: string; group?: string; text: string }

/** The release's history, newest first (at most `limit`), with the filters' values. */
export function activity(entries: readonly ActivityEntry[], limit = 200): { entries: ActivityEntry[]; kinds: string[]; quests: string[]; groups: string[] } {
    const sorted = [...entries].filter((e) => e.at).sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
    const uniq = (xs: Array<string | undefined>): string[] => [...new Set(xs.filter((x): x is string => !!x))].sort();
    return { entries: sorted, kinds: uniq(entries.map((e) => e.kind)), quests: uniq(entries.map((e) => e.quest)), groups: uniq(entries.map((e) => e.group)) };
}

// ---------------------------------------------------------------------------
// Needs attention
// ---------------------------------------------------------------------------

export interface AttentionAction { type: string; label: string; data?: Record<string, string> }
export interface AttentionEntry { kind: string; text: string; ref?: string; actions: AttentionAction[] }

export interface AttentionInput {
    state?: ReleaseTodoView;
    items: readonly LaneItem[];
    /** Members whose review reached the round limit. */
    reviewLimits: readonly string[];
    /** Release branches whose last merge stopped at conflicts. */
    conflicts: ReadonlyArray<{ repository: string; branch: string; detail?: string }>;
    staleLeases: ReadonlyArray<{ resource: string; holder: string; renewedAt: string }>;
    /** Open asks of the release's runs and agent groups. */
    asks: ReadonlyArray<{ id: string; title: string; run: string }>;
}

/** What waits for the user, each with its actions (see the module comment). */
export function attention(input: AttentionInput): AttentionEntry[] {
    const out: AttentionEntry[] = [];
    const itemMembers = new Set<string>();
    for (const i of input.items) {
        if (i.status === 'error') {
            if (i.member) { itemMembers.add(i.member); }
            out.push({
                kind: 'failed item', text: `${i.title ?? i.id} failed${i.error ? `: ${i.error}` : ''}`, ...(i.member ? { ref: i.member } : {}),
                actions: [{ type: 'retryItem', label: 'Retry', data: { id: i.id } }, { type: 'cancelGroup', label: 'Cancel group', data: { id: i.id } }, { type: 'abort', label: 'Abort release todo' }],
            });
        }
        if (i.leaseWait) {
            out.push({ kind: 'waiting for leases', text: `${i.title ?? i.id}: ${i.leaseWait}`, actions: [{ type: 'proceedLeases', label: 'Proceed anyway', data: { id: i.id } }] });
        }
    }
    for (const ref of input.state?.failures ?? []) {
        if (!itemMembers.has(ref)) { out.push({ kind: 'failed', text: `${ref} failed`, ref, actions: [{ type: 'abort', label: 'Abort release todo' }] }); }
    }
    for (const ref of input.reviewLimits) { out.push({ kind: 'review failed three times', text: `${ref}: the review failed three rounds; decide in the Q&A editor (Another round, Stop the group, Accept as it is)`, ref, actions: [] }); }
    for (const c of input.conflicts) { out.push({ kind: 'merge conflict', text: `${c.branch} of ${c.repository} stopped at conflicts${c.detail ? `: ${c.detail}` : ''}`, actions: [] }); }
    for (const l of input.staleLeases) { out.push({ kind: 'stale lease', text: `${l.resource} held by ${l.holder}, renewed ${l.renewedAt}`, actions: [{ type: 'openLeases', label: 'RESOURCE LEASES' }] }); }
    for (const p of input.state?.phaseTodos ?? []) {
        if (p.hold?.verdict === 'inconsistent') { out.push({ kind: 'phase hold inconsistent', text: `${p.id}: ${p.hold.reason}`, actions: [] }); }
        for (const h of p.handChanges) { out.push({ kind: 'hand change', text: `${p.id}: ${h.kind} ${h.key} by hand`, actions: [{ type: 'openTodos', label: 'Open release todos' }] }); }
    }
    for (const a of input.asks) { out.push({ kind: 'open ask', text: `${a.run}: ${a.title}`, actions: [{ type: 'openAsk', label: 'Answer', data: { id: a.id } }] }); }
    return out;
}
