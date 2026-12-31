/**
 * Todo groups (vscimpb125): a todo with status `group` lists its members in
 * `comprised_of` — ids in its own quest, `<quest>/<id>` from another, as
 * `blocked_by` names blockers. Each member's `part_of`, the groups naming it,
 * is derived when read and never stored ({@link partOfRefs}).
 *
 * A group follows its members ({@link groupDecisions}): once every member is
 * completed or cancelled (live or archived; a member that cannot be found, or
 * one moved to the deleted sibling without being done, is not done) and at
 * least one is completed, the group becomes `completed` (`completed_by`
 * {@link GROUP_COMPLETED_BY}); when a member goes back to an open status, a
 * completed group becomes `group` again. A walk that ends settles the groups of
 * its todos the same way (questTodoManager `settleGroupsOf`), so a group whose
 * members were all done already completes then too. The rule runs on the same
 * status-change path as the blocking rule (todoBlockingCascade.ts), before it,
 * so a todo blocked by a group is released when the group completes.
 *
 * vscode-free and pure.
 */

import { allMembersDone } from './groupOpenMembers';
import { addressKey, blockingRefFor, resolveTodoRef, type TodoAddress } from './todoBlocking';

export const GROUP_STATUS = 'group';

const DONE = new Set(['completed', 'cancelled']);

/** The `completed_by` a group its members completed is written with. */
export const GROUP_COMPLETED_BY = 'tom-ai (every member of the group is done)';

/** A group todo, as the rules read it. */
export interface GroupRecord {
    /** `quest:<quest>` or `file:<path>` (todoBlocking.ts). */
    scopeKey: string;
    quest?: string;
    id: string;
    status: string;
    comprisedOf: string[];
}

/**
 * The `part_of` of `target`: every group whose `comprised_of` names it — its
 * bare id in the same scope, `<quest>/<id>` from another — sorted, without
 * repeats.
 */
export function partOfRefs(target: TodoAddress, groups: readonly GroupRecord[]): string[] {
    const refs = new Set<string>();
    const key = addressKey(target);
    for (const g of groups) {
        if (!g.comprisedOf.some((ref) => {
            const named = resolveTodoRef(ref, g);
            return !!named && addressKey(named) === key;
        })) { continue; }
        const name = blockingRefFor({ scopeKey: g.scopeKey, quest: g.quest, id: g.id, blockedBy: [], blocking: [] }, target.scopeKey);
        if (name) { refs.add(name); }
    }
    return [...refs].sort();
}

/** A status a todo crossed to (from done to open, or the other way). */
export interface MemberCrossing {
    quest: string;
    id: string;
    status: string;
}

/** A group's status change. */
export interface GroupDecision {
    quest: string;
    id: string;
    from: string;
    to: string;
    note: string;
    /** With `to: 'completed'`: the `completed_by` to write. */
    completedBy?: string;
}

/** The status of todo `id` of `quest` (live first, else archived / deleted); undefined when it is nowhere. */
export type GroupStatusLookup = (quest: string, id: string) => string | undefined;

/** The quest and id a `comprised_of` entry of a group in `ownQuest` names (undefined: malformed). */
function memberOf(entry: string, ownQuest: string): { quest: string; id: string } | undefined {
    const named = resolveTodoRef(entry, { scopeKey: `quest:${ownQuest}`, quest: ownQuest });
    if (!named || !named.scopeKey.startsWith('quest:')) { return undefined; }
    return { quest: named.scopeKey.slice('quest:'.length), id: named.id };
}

/**
 * What the groups naming a crossed todo do: a `group` whose members are now
 * all done (completed or cancelled), at least one of them completed, becomes
 * `completed` — a group of cancelled members only stays `group`; a `completed` group with a member that went
 * back to an open status becomes `group`. Other statuses (a group cancelled
 * by hand, …) are left alone.
 */
export function groupDecisions(
    crossings: readonly MemberCrossing[],
    groups: readonly GroupRecord[],
    statusOf: GroupStatusLookup,
): GroupDecision[] {
    const out: GroupDecision[] = [];
    const seen = new Set<string>();
    for (const g of groups) {
        if (!g.quest || seen.has(`${g.quest}/${g.id}`)) { continue; }
        const members = g.comprisedOf.map((e) => memberOf(e, g.quest!));
        const crossed = crossings.filter((c) => members.some((m) => m && m.quest === c.quest && m.id === c.id));
        if (!crossed.length) { continue; }
        const ref = (c: MemberCrossing): string => (c.quest === g.quest ? c.id : `${c.quest}/${c.id}`);
        const reopened = crossed.find((c) => !DONE.has(c.status));
        if (g.status === 'completed' && reopened) {
            out.push({ quest: g.quest, id: g.id, from: g.status, to: GROUP_STATUS, note: `group reopened: ${ref(reopened)} is ${reopened.status}` });
            seen.add(`${g.quest}/${g.id}`);
            continue;
        }
        const statuses = members.map((m) => (m ? statusOf(m.quest, m.id) ?? '' : ''));
        // The one rule a group completes by (utils/groupOpenMembers.ts allMembersDone), and at least one completed.
        if (g.status === GROUP_STATUS && allMembersDone(statuses) && statuses.includes('completed')) {
            out.push({ quest: g.quest, id: g.id, from: g.status, to: 'completed', note: 'group completed: every member is done', completedBy: GROUP_COMPLETED_BY });
            seen.add(`${g.quest}/${g.id}`);
        }
    }
    return out;
}

/** A group todo's members, for {@link moveIntoGroupTodo}. */
export interface GroupMembers {
    id: string;
    comprisedOf: readonly string[];
}

/**
 * Move todos `ids` of quest `quest` into the group todo `targetId`: they are
 * added at the end of its members (once, in the order given) and leave every
 * other group todo of the quest that names them (bare or as `<quest>/<id>`).
 * Answers the new member list of each group that changes, in the order given.
 */
export function moveIntoGroupTodo(groups: readonly GroupMembers[], targetId: string, ids: readonly string[], quest: string): Array<{ id: string; comprisedOf: string[] }> {
    const names = (id: string): string[] => [id, `${quest}/${id}`];
    const moving = new Set(ids.flatMap(names));
    const out: Array<{ id: string; comprisedOf: string[] }> = [];
    for (const g of groups) {
        const before = [...g.comprisedOf];
        let after: string[];
        if (g.id === targetId) {
            const has = new Set(before);
            after = [...before, ...ids.filter((id) => id !== targetId && !names(id).some((n) => has.has(n)))];
        } else {
            after = before.filter((m) => !moving.has(m));
        }
        if (after.length !== before.length || after.some((m, i) => m !== before[i])) { out.push({ id: g.id, comprisedOf: after }); }
    }
    return out;
}
