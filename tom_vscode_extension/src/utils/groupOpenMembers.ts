/**
 * A group never finishes while members are open (groupopen1): the rules, no IO.
 *
 * - **The open members of a walk at its end** ({@link openWalkMembers}): a walk whose plan has nothing left to send
 *   (a GROUP walk; a `<prefix>*` walk, for its todos that are members of a group) finishes only when each of its
 *   members is completed or cancelled. Every other member is open, with the reason the walk passed it: the user's
 *   own todo, unchecked by hand, skipped by hand, sent and left needing attention, blocked (by what), decision-needed,
 *   a reference whose record is gone, run elsewhere (another quest's member, a partner's), or not reached. While any is open the walk holds instead of sending its group
 *   end; the held item goes on once they are done, or when the user accepts the open members.
 * - **The user's todo the walk may not pass** ({@link userActionGate}): a member the walk passes because it is the
 *   user's own (`user_action`) holds the walk when a later member of the walk depends on it (`dependencies` or
 *   `blocked_by`): the members after it would run on work not done yet.
 * - **A group completed by hand** ({@link groupCompletionWarning}): allowed, with a warning naming its open members.
 *   The automatic settle (utils/todoGroups.ts groupDecisions) completes a group only when every member is done
 *   ({@link allMembersDone}, the one rule both use).
 *
 * vscode-free and pure.
 */

/** A status that ends a member: completed or cancelled. */
export function memberDone(status: string | undefined): boolean {
    const s = String(status ?? '').trim().toLowerCase();
    return s === 'completed' || s === 'cancelled';
}

/** Whether a group's members (their statuses) are all done: the rule a group completes by. Empty: not done. */
export function allMembersDone(statuses: ReadonlyArray<string | undefined>): boolean {
    return statuses.length > 0 && statuses.every(memberDone);
}

/** Why a walk passed an open member. */
export type OpenMemberReason =
    | 'user action' | 'unchecked by hand' | 'skipped by hand' | 'needs attention' | 'blocked' | 'decision-needed'
    | 'reference missing' | 'run elsewhere' | 'not reached';

/** An open member and why it was passed. */
export interface OpenMember {
    id: string;
    reason: OpenMemberReason;
    /** For `blocked`: what blocks it. */
    detail?: string;
}

/** A member of the walk as the end check reads it. */
export interface WalkMemberState {
    id: string;
    status?: string;
    userAction?: boolean;
    blockedReason?: string;
    /** Its record could not be read (a reference whose record is gone). */
    missing?: boolean;
    /** A member this walk never runs: of another quest, or placed with a partner quest. */
    elsewhere?: boolean;
}

/**
 * The open members of a walk at its end, in walk order: `members` the members it walks (its group's, or its prefix
 * todos that are members of a group); `unchecked` those unchecked by hand, `skipped` those skipped by hand, `sent`
 * those this item sent.
 */
export function openWalkMembers(members: readonly WalkMemberState[], item: { unchecked?: readonly string[]; skipped?: readonly string[]; sent?: ReadonlySet<string> }): OpenMember[] {
    const out: OpenMember[] = [];
    for (const m of members) {
        if (m.missing) { out.push({ id: m.id, reason: 'reference missing' }); continue; }
        if (memberDone(m.status)) { continue; }
        out.push(openReason(m, item));
    }
    return out;
}

function openReason(m: WalkMemberState, item: { unchecked?: readonly string[]; skipped?: readonly string[]; sent?: ReadonlySet<string> }): OpenMember {
    const status = String(m.status ?? '').trim().toLowerCase();
    if (m.elsewhere) { return { id: m.id, reason: 'run elsewhere' }; }
    if (item.sent?.has(m.id)) { return { id: m.id, reason: 'needs attention' }; }
    if (item.unchecked?.includes(m.id)) { return { id: m.id, reason: 'unchecked by hand' }; }
    if (item.skipped?.includes(m.id)) { return { id: m.id, reason: 'skipped by hand' }; }
    if (m.userAction) { return { id: m.id, reason: 'user action' }; }
    if (status === 'decision-needed' || status === 'failed') { return { id: m.id, reason: 'decision-needed' }; }
    if (status === 'blocked' || m.blockedReason) { return { id: m.id, reason: 'blocked', ...(m.blockedReason ? { detail: m.blockedReason } : {}) }; }
    return { id: m.id, reason: 'not reached' };
}

/** One open member as text: `a1 (user action)`, `b1 (blocked: waits for x)`. */
export function openMemberText(m: OpenMember): string {
    return `${m.id} (${m.reason}${m.detail ? `: ${m.detail}` : ''})`;
}

/** The hold's line (the item's `blocked-on`): `group g1 has open members: a1 (user action), b1 (…)`. */
export function groupOpenHoldText(group: string, open: readonly OpenMember[]): string {
    return `${group} has open members: ${open.map(openMemberText).join(', ')}`;
}

/** The line written into the group's notes when the user accepts the open members. */
export function groupOpenAcceptedNote(date: string, itemId: string, open: readonly OpenMember[]): string {
    return `${date}: the walk ${itemId} was accepted with open members (the group stays open): ${open.map(openMemberText).join(', ')}.`;
}

/** A member as the gate reads it: its walk position is its index in the list. */
export interface GateMember {
    id: string;
    status?: string;
    userAction?: boolean;
    /** Its `dependencies` and `blocked_by`, as written (`<quest>/<id>` or bare). */
    waitsFor?: readonly string[];
}

const bare = (ref: string): string => ref.slice(ref.lastIndexOf('/') + 1);

/**
 * The user's todo a walk may not pass (the note on groupopen1): among the open members before `target` (the member
 * the walk would send next, by id; undefined: the walk is at its end), the first that is the user's own and that a
 * later open member waits for. Answers it with those members, or undefined.
 */
export function userActionGate(members: readonly GateMember[], target: string | undefined): { id: string; dependents: string[] } | undefined {
    const end = target === undefined ? members.length : members.findIndex((m) => m.id === target);
    const limit = end < 0 ? members.length : end;
    for (let i = 0; i < limit; i++) {
        const u = members[i];
        if (!u.userAction || memberDone(u.status)) { continue; }
        const dependents = members.slice(i + 1)
            .filter((m) => !memberDone(m.status) && (m.waitsFor ?? []).some((w) => bare(w) === bare(u.id)))
            .map((m) => m.id);
        if (dependents.length) { return { id: u.id, dependents }; }
    }
    return undefined;
}

/** A group todo set to completed by hand with members open: the warning naming them (undefined: none open). */
export function groupCompletionWarning(groupId: string, open: ReadonlyArray<{ id: string; status?: string }>): string | undefined {
    if (!open.length) { return undefined; }
    return `${groupId} was set completed while ${open.length === 1 ? 'a member is' : `${open.length} members are`} not done: ${open.map((m) => `${m.id} (${m.status || 'not found'})`).join(', ')}. A group completes by itself once every member is completed or cancelled; completing it by hand releases what waits for it.`;
}
