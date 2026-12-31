/**
 * The loop of a process item (collab_execution part process-inputs, 04_cex3): which member a loop step runs next.
 *
 * - **Fresh after every prompt.** The caller re-reads the todos and builds the walk order (utils/todoWalkOrder.ts)
 *   before each call; the next member is **the first open member in walk order that this item has not finished**, not
 *   a cursor kept since the start. So the agent's changes are picked up: a todo added after the current one or at the
 *   group's end, a group added in the same, a later or an earlier finished phase (a phase reopened, with a note), a
 *   todo completed or cancelled ahead (skipped), a finished todo set back (run again at its place), a rename (the new id).
 * - **Members that are not plain.** A hold member (a group of another quest, a partner member) is passed with a note,
 *   never walked. A group with no open member is passed and counts as finished. A plain todo among a release phase
 *   todo's members (a loop over groups) runs as a one-member group (`pseudoGroup`, the chat variable `todogroup-pseudo`).
 * - **Held back for a lease** (rmcfollow23): the members `deferred` names (they wait for a lease another run holds) are
 *   passed over, so the next member whose resources are free starts; when nothing else may start — the members left
 *   are held back, hold the walk, wait for the next phase or are all done — the first one held back starts after all.
 * - **The cap.** `maxIterations` (default three times the members at the loop's start) caps the members a loop
 *   starts, repeats included; reaching it stops the item as *needs attention*.
 * - **A todo iteration** ends when its process has ended and the todo is completed; a todo still open gets the walk's
 *   continuations (default 2), then needs attention ({@link todoIterationOutcome}).
 *
 * Pure.
 */

import type { ProcessLoop } from './processDefinition';
import type { GroupWalkOrder, WalkMember } from './todoWalkOrder';

/** What one loop step has done in this item, kept in the item's progress. */
export interface LoopProgress {
    /** Members this item finished (their process ended), with their status when it did. */
    finished: Record<string, string>;
    /** Members started, repeats included. */
    iterations: number;
    /** The open members when the loop started: the default cap is three times this. */
    startMembers?: number;
    /** The phase of the member last started (a member of an earlier phase afterwards reopens one). */
    lastPhase?: number;
}

export type LoopNext =
    /** Run `member`'s process next; `pseudoGroup`: a plain todo run as a one-member group. */
    | { kind: 'member'; member: WalkMember; pseudoGroup: boolean; notes: string[]; finishedNow: string[] }
    /** Every member is done or passed. */
    | { kind: 'done'; notes: string[]; finishedNow: string[] }
    /** The walk holds at `member` (blocked, decision-needed, failed), or waits for an earlier phase's hold members. */
    | { kind: 'hold'; reason: 'todo-blocked' | 'decision-needed' | 'phase'; member?: WalkMember; text: string; notes: string[]; finishedNow: string[] }
    /** The cap is reached. */
    | { kind: 'needs-attention'; text: string; notes: string[]; finishedNow: string[] };

const DONE = new Set(['completed', 'cancelled']);

/** The cap of a loop: its `maxIterations`, else three times the members at its start (at least 1). */
export function loopCap(loop: Pick<ProcessLoop, 'maxIterations'>, progress: LoopProgress): number {
    return loop.maxIterations ?? Math.max(1, 3 * (progress.startMembers ?? 1));
}

/** The open members of a walk order (what the default cap counts at the loop's start). */
export function openMembers(order: GroupWalkOrder): number {
    return order.members.filter((m) => m.state !== 'done' && m.state !== 'missing' && m.where === 'walked').length;
}

/** Whether `member` was finished by this item and has not been set back since. */
function finishedHere(progress: LoopProgress, member: WalkMember): boolean {
    const at = progress.finished[member.ref];
    if (at === undefined) { return false; }
    // Finished as done and open again: set back (a repeat) — it runs again at its place.
    return !(DONE.has(at) && !DONE.has(member.status));
}

/**
 * The next member of `loop` over the walk order `order` (re-read now), with what this item did so far. `over:
 * todos` runs the group's todos; `over: groups` runs the release phase todo's groups (a plain todo as a one-member
 * group). `isEmptyGroup(member)` says whether a group member has no open member of its own. `deferred`: refs of
 * members held back (they wait for a lease): passed over while another member may start.
 */
export function nextLoopMember(
    loop: Pick<ProcessLoop, 'over' | 'maxIterations'>,
    order: GroupWalkOrder,
    progress: LoopProgress,
    isEmptyGroup: (member: WalkMember) => boolean = () => false,
    deferred: readonly string[] = [],
): LoopNext {
    const notes: string[] = [];
    const finishedNow: string[] = [];
    let heldBack: WalkMember | undefined;
    // The first member held back, when nothing else may start (it is the one the loop reached).
    const orHeldBack = (other: LoopNext): LoopNext => {
        if (!heldBack) { return other; }
        if (progress.iterations >= loopCap(loop, progress)) {
            return { kind: 'needs-attention', text: `the loop reached its cap of ${loopCap(loop, progress)} iterations at ${heldBack.ref}`, notes, finishedNow };
        }
        return { kind: 'member', member: heldBack, pseudoGroup: false, notes, finishedNow };
    };
    for (const m of order.members) {
        if (m.state === 'done' || m.state === 'missing' || m.state === 'excluded') { continue; }
        if (m.where !== 'walked') {
            notes.push(`${m.ref} is ${m.where === 'partner' ? `run by ${m.partnerQuest}` : `a member of quest ${m.quest}`}: passed, not walked here`);
            continue;
        }
        if (finishedHere(progress, m)) { continue; }
        if (m.state === 'pass') { notes.push(`${m.id} is passed (${m.record?.userAction ? 'the user\'s own' : m.status})`); continue; }
        if (m.state === 'hold') {
            const reason = m.status === 'decision-needed' || m.status === 'failed' ? 'decision-needed' : 'todo-blocked';
            return orHeldBack({ kind: 'hold', reason, member: m, text: `${m.ref} (${m.status}${m.record?.blockedReason ? `: ${m.record.blockedReason}` : ''})`, notes, finishedNow });
        }
        if (m.state === 'waits') {
            return orHeldBack({ kind: 'hold', reason: 'phase', member: m, text: `phase ${order.currentPhase + 1} of ${order.group} is not finished`, notes, finishedNow });
        }
        const isGroup = m.state === 'group';
        if (!isGroup && loop.over === 'todos' && deferred.includes(m.ref)) {
            heldBack ??= m;
            continue;
        }
        if (loop.over === 'groups' && isGroup && isEmptyGroup(m)) {
            notes.push(`${m.id} has no open member: passed, counted as finished`);
            finishedNow.push(m.ref);
            continue;
        }
        if (loop.over === 'todos' && isGroup) {
            notes.push(`${m.id} is a group: a loop over todos does not walk it`);
            continue;
        }
        if (progress.iterations >= loopCap(loop, progress)) {
            return { kind: 'needs-attention', text: `the loop reached its cap of ${loopCap(loop, progress)} iterations at ${m.ref}`, notes, finishedNow };
        }
        if (progress.lastPhase !== undefined && m.phase < progress.lastPhase) { notes.push(`phase ${m.phase + 1} of ${order.group} reopened: ${m.id} was added to it`); }
        return { kind: 'member', member: m, pseudoGroup: loop.over === 'groups' && !isGroup, notes, finishedNow };
    }
    return orHeldBack({ kind: 'done', notes, finishedNow });
}

/** The progress after `member` started. */
export function loopStarted(progress: LoopProgress, member: WalkMember): LoopProgress {
    return { ...progress, iterations: progress.iterations + 1, lastPhase: member.phase };
}

/** The progress after `refs` finished (their process ended), each with its status now. */
export function loopFinished(progress: LoopProgress, refs: ReadonlyArray<{ ref: string; status: string }>): LoopProgress {
    const finished = { ...progress.finished };
    for (const r of refs) { finished[r.ref] = r.status; }
    return { ...progress, finished };
}

/** When a todo iteration ends: done (process ended and the todo completed), continue (a continuation), or needs attention. */
export function todoIterationOutcome(processEnded: boolean, todoStatus: string, continuationsUsed: number, continuations = 2): 'running' | 'done' | 'continue' | 'needs-attention' {
    if (!processEnded) { return 'running'; }
    if (DONE.has(todoStatus)) { return 'done'; }
    return continuationsUsed < continuations ? 'continue' : 'needs-attention';
}
