/**
 * The one walk order (collab_execution part process-inputs, 04_cex1): for a group, a release phase todo or a release
 * todo as read from the todo files (pointers resolved to their records), the members in order with their state. Every
 * walk takes it: a GROUP item's walk (utils/queueStep3Utils.ts collectWalkTodos is its thin caller), the loop of a
 * process item and the lane builder of a manual release run.
 *
 * - **Phase by phase.** A group's `phases` (lists of member refs) give the order; a group without `phases` is one
 *   phase, its `comprised_of`. A member of `comprised_of` no phase names goes into the last phase. A member of phase
 *   *k* starts only when every member of the earlier phases is completed or cancelled — walked and hold members alike,
 *   in any quest, as the todo files on disk say.
 * - **Where a member lives.** A group or todo of the owning quest is **walked** in the queuing lane. A member filed in
 *   another quest (`<quest>/<id>`, owned and run by that quest) and a member of the owning quest placed as a pointer
 *   in a todo-based partner quest (`partnerQuest`) are **hold members**: never walked here, reported with their quest
 *   and state, and counted for the phase.
 * - **A group that is a reference entry** (its record lives in quest R, `recordQuest`) walks the members its record
 *   names in R: they are **walked** members, run in the lane that queued the reference, their reads and writes going
 *   to R's files through the todo manager (a member's id in the walk is `R/<id>`). A bare member of the record is one
 *   of R. A member the record names in a third quest stays a hold member, and so does a member R has placed in a
 *   todo-based partner quest.
 * - **The state of a walked member** (the walk's rules): completed and cancelled are done; a member the item's
 *   selection unchecked is excluded, a checked one runs whatever its status; a later phase's member waits; blocked,
 *   decision-needed and `failed` members hold; the user's own todos (`user_action`) are passed; `not-started` (and a
 *   manual repeated todo the walk has not run) runs. The review todo and rework todos are ordinary members, at the end
 *   of their group's list.
 * - **The phase-end signal**: a phase whose members are all completed or cancelled has ended. It is reported, not
 *   acted on (the phase hold acts on it).
 * - **A release todo** walks its release phase todos in the order of its `phases`, each run by its own work type (its
 *   `work_type`, else the release todo's, else the queuing lane's); a release phase todo starts only when those before
 *   it are completed or cancelled.
 *
 * Pure: the records come through a {@link WalkLookup}.
 */

import { needsAttentionStatus, walkRuleSends } from './queueStep3Utils';

/** A todo as the walk order reads it (a pointer already resolved to its record). */
export interface WalkRecord {
    quest: string;
    id: string;
    status: string;
    title?: string;
    /** The user's own todo (`user_action: true`): passed. */
    userAction?: boolean;
    /** A manual repeated todo waiting to be repeated that this walk has not run: it runs. */
    walkableRepeat?: boolean;
    /** Checked in the item's selection and not sent yet: sent whatever its status. */
    forced?: boolean;
    /** Unchecked in the item's selection, or sent already: never sent. */
    excluded?: boolean;
    /** Why it may not run now (an unmet blocker); absent: not blocked. */
    blockedReason?: string;
    comprisedOf?: string[];
    phases?: string[][];
    /** `release`, `release_phase`, `candidates`, or none (an ordinary group). */
    groupKind?: string;
    /** The process id (or `none`) it is run by. */
    workType?: string;
    /** The todo-based partner quest it is placed in as a pointer: run there, a hold member here. */
    partnerQuest?: string;
    /**
     * A reference entry's record lives in this quest (not `quest`, where the reference stands): its members in this
     * quest are walked members of a walk over the reference, and a bare member is one of this quest.
     */
    recordQuest?: string;
}

/** The record of `quest`/`id`, or undefined when there is none. */
export type WalkLookup = (quest: string, id: string) => WalkRecord | undefined;

export type WalkMemberWhere = 'walked' | 'foreign' | 'partner';

/**
 * - `done`: completed or cancelled; `missing`: no record (counted as done, never walked)
 * - `run`: the walk sends it; `hold`: the walk holds at it (blocked, decision-needed, failed) — for a hold member: not
 *   done yet, in its quest
 * - `pass`: the user's own, or nothing the walk sends (in progress, waiting for its repeat)
 * - `group`: a group of the owning quest, walked as a group of its own (its own start, members and end)
 * - `excluded`: out of the item's selection; `waits`: its phase has not started
 */
export type WalkMemberState = 'done' | 'missing' | 'run' | 'hold' | 'pass' | 'excluded' | 'waits' | 'group';

export interface WalkMember {
    /** `<quest>/<id>`. */
    ref: string;
    quest: string;
    id: string;
    /** The phase it belongs to (0 the first). */
    phase: number;
    where: WalkMemberWhere;
    /** A partner member: the quest that runs it. */
    partnerQuest?: string;
    status: string;
    state: WalkMemberState;
    title?: string;
    record?: WalkRecord;
}

export interface WalkPhase {
    index: number;
    refs: string[];
    /** Every member completed or cancelled (in any quest): the phase-end signal. */
    ended: boolean;
}

export interface GroupWalkOrder {
    group: string;
    members: WalkMember[];
    phases: WalkPhase[];
    /** The phase the walk is in: the first that has not ended; -1 when all have. */
    currentPhase: number;
    /** The phases that have ended, in order (the phase-end signals). */
    phaseEnds: number[];
    /** The hold members (other quests, partners), with their quest and state. */
    holds: WalkMember[];
}

const DONE = new Set(['completed', 'cancelled']);

/** Lower-case, dashes; `not-started` when empty. */
function statusOf(s: string | undefined): string {
    const n = (s || '').trim().toLowerCase().replace(/_/g, '-');
    return n || 'not-started';
}

/** `member` as `[quest, id]`: a bare id lives in `quest`. */
function qualify(member: string, quest: string): [string, string] {
    const slash = member.indexOf('/');
    return slash < 0 ? [quest, member] : [member.slice(0, slash), member.slice(slash + 1)];
}

/**
 * A group's phases as member refs: its `phases`, else its `comprised_of` as one phase; a listed member no phase names
 * goes into the last. A bare member lives in the group's record's quest (`recordQuest`, else `quest`).
 */
export function groupPhases(group: Pick<WalkRecord, 'quest' | 'comprisedOf' | 'phases' | 'recordQuest'>): string[][] {
    const ref = (m: string): string => qualify(m, group.recordQuest ?? group.quest).join('/');
    const listed = (group.phases ?? []).filter((p) => Array.isArray(p) && p.length > 0).map((p) => p.map(ref));
    const members = (group.comprisedOf ?? []).map(ref);
    if (!listed.length) { return members.length ? [members] : []; }
    const named = new Set(listed.flat());
    const rest = members.filter((m) => !named.has(m));
    if (rest.length) { listed[listed.length - 1] = [...listed[listed.length - 1], ...rest]; }
    return listed;
}

/** The state of a walked member, apart from its phase. */
export function walkedState(r: WalkRecord): WalkMemberState {
    const status = statusOf(r.status);
    if (DONE.has(status)) { return 'done'; }
    if (r.excluded) { return 'excluded'; }
    if (status === 'group' || (r.comprisedOf?.length ?? 0) > 0) { return 'group'; }
    if (r.forced) { return 'run'; }
    if (needsAttentionStatus(status) || r.blockedReason || status === 'blocked') { return r.userAction ? 'pass' : 'hold'; }
    if (r.userAction) { return 'pass'; }
    return walkRuleSends({ status, walkableRepeat: r.walkableRepeat }) ? 'run' : 'pass';
}

/** The walk order of the group `group` (owned by `group.quest`). */
export function groupWalkOrder(group: WalkRecord, lookup: WalkLookup): GroupWalkOrder {
    const phaseRefs = groupPhases(group);
    const seen = new Set<string>();
    const members: WalkMember[] = [];
    phaseRefs.forEach((refs, phase) => {
        for (const ref of refs) {
            if (seen.has(ref)) { continue; }
            seen.add(ref);
            const [quest, id] = qualify(ref, group.quest);
            const record = lookup(quest, id);
            const status = statusOf(record?.status);
            // The owning quest's members, and a referenced group's members in its record's quest, are walked here.
            const home = quest === group.quest || (group.recordQuest !== undefined && quest === group.recordQuest);
            const where: WalkMemberWhere = !home ? 'foreign' : record?.partnerQuest ? 'partner' : 'walked';
            const state: WalkMemberState = !record ? 'missing'
                : DONE.has(status) ? 'done'
                    : where === 'walked' ? walkedState(record) : 'hold';
            members.push({
                ref, quest, id, phase, where, status, state,
                ...(record?.partnerQuest && where === 'partner' ? { partnerQuest: record.partnerQuest } : {}),
                ...(record?.title ? { title: record.title } : {}),
                ...(record ? { record } : {}),
            });
        }
    });
    const phases: WalkPhase[] = phaseRefs.map((_, index) => {
        const own = members.filter((m) => m.phase === index);
        return { index, refs: own.map((m) => m.ref), ended: own.every((m) => m.state === 'done' || m.state === 'missing') };
    });
    const currentPhase = phases.findIndex((p) => !p.ended);
    // A member of a phase after the current one waits for it (unless done already).
    for (const m of members) {
        if (currentPhase >= 0 && m.phase > currentPhase && m.state !== 'done' && m.state !== 'missing' && m.where === 'walked' && m.state !== 'excluded') {
            m.state = 'waits';
        }
    }
    return {
        group: `${group.quest}/${group.id}`,
        members,
        phases,
        currentPhase,
        phaseEnds: phases.filter((p) => p.ended).map((p) => p.index),
        holds: members.filter((m) => m.where !== 'walked'),
    };
}

/** Why a waiting member waits: the open members of the phase before it. */
export function phaseWaitReason(order: GroupWalkOrder, member: WalkMember): string | undefined {
    if (member.state !== 'waits' || order.currentPhase < 0) { return undefined; }
    const open = order.members.filter((m) => m.phase === order.currentPhase && m.state !== 'done' && m.state !== 'missing');
    const groupQuest = order.group.slice(0, order.group.indexOf('/'));
    // A walked member of a referenced group lives in its record's quest: named with it.
    const names = open.map((m) => (m.where === 'walked' ? (m.quest === groupQuest ? m.id : m.ref) : m.where === 'partner' ? `${m.ref} (run by ${m.partnerQuest})` : m.ref));
    return `waits for phase ${order.currentPhase + 1} of ${order.group}: ${names.join(', ')} not completed`;
}

export interface ReleasePhaseWalk {
    ref: string;
    quest: string;
    id: string;
    /** Its place in the release todo's `phases` (0 the first). */
    phase: number;
    status: string;
    /** The work type it runs by: its own, else the release todo's, else the queuing lane's; undefined: none known. */
    workType?: string;
    /** Every release phase todo before it is completed or cancelled. */
    started: boolean;
    done: boolean;
    /** Its own members' order; undefined when its record is missing. */
    order?: GroupWalkOrder;
}

export interface ReleaseWalkOrder {
    release: string;
    phases: ReleasePhaseWalk[];
    /** The release phase todo the release is at: the first not done; undefined when all are. */
    current?: ReleasePhaseWalk;
}

/** The walk order of the release todo `release`: its release phase todos in its `phases` order, each with its own order. */
export function releaseWalkOrder(release: WalkRecord, lookup: WalkLookup, laneWorkType?: string): ReleaseWalkOrder {
    const out: ReleasePhaseWalk[] = [];
    let allBefore = true;
    groupPhases(release).forEach((refs, phase) => {
        for (const ref of refs) {
            if (out.some((p) => p.ref === ref)) { continue; }
            const [quest, id] = qualify(ref, release.quest);
            const record = lookup(quest, id);
            const status = statusOf(record?.status);
            const done = !record || DONE.has(status);
            const workType = record?.workType || release.workType || laneWorkType;
            out.push({
                ref, quest, id, phase, status, started: allBefore, done,
                ...(workType ? { workType } : {}),
                ...(record ? { order: groupWalkOrder(record, lookup) } : {}),
            });
        }
        // The next phase's release phase todos start when every one of this phase is done.
        allBefore = allBefore && out.filter((p) => p.phase === phase).every((p) => p.done);
    });
    return { release: `${release.quest}/${release.id}`, phases: out, ...(out.find((p) => !p.done) ? { current: out.find((p) => !p.done) } : {}) };
}

/**
 * The walk order with the phases up to `phase` passed by hand (Proceed anyway past a phase hold, 08_cex12): their
 * waiting own members take their walk state again, so the walk goes on while earlier members of other quests are open.
 */
export function passPhasesUpTo(order: GroupWalkOrder, phase: number): GroupWalkOrder {
    return {
        ...order,
        members: order.members.map((m) => (m.state === 'waits' && m.phase <= phase && m.record ? { ...m, state: walkedState(m.record) } : m)),
    };
}
