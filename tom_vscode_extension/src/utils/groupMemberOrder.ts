/**
 * The order of a group todo's members (rmcfollow22): the actions that rewrite a group's `comprised_of` — the order its
 * GROUP walk runs them in — from the todo panel and the phone's Todos page.
 *
 * - **Sort by priority** ({@link sortMembers}): blocking members first (a member whose `blocking` names an open
 *   todo), then by priority (high, medium, low, none), ties in the current order — but never a member before a member
 *   of the group it waits for (`dependencies`, `blocked_by` as `<quest>/<id>` or a plain id): a topological order that
 *   takes, of the members free to go next, the blocking one first, then the highest priority, then the current order.
 *   Inside each phase of a group with `phases`, never across. Members on a dependency cycle keep their current order
 *   and are reported.
 * - **Move to top** ({@link moveToTop}): right after the anchor, so the walk runs it next; with `afterBlocking`, after
 *   the unbroken run of open blocking members that follows the anchor. A member waiting for a member that would come
 *   after it goes right after the last such member instead (`placedAfter`); it stays in its phase.
 * - **Remove completed members** ({@link removeCompleted}): the completed and the archived members leave the group
 *   (their todos stay); a member whose todo is not found stays.
 *
 * **What never moves:** the anchor — the member a GROUP item runs now, else the last member in progress, else the last
 * completed one, else the start of the group — and everything before it; after it, the completed, cancelled and
 * in-progress members keep their places, and only the open members are reordered into the remaining places.
 *
 * **Reordering a group whose walk is sending is safe:** the walk reads `comprised_of` from the todo file each time it
 * picks its next member (PromptQueueManager walkEntriesOf → readQuestTodoEntries, then planMainStageDispatch), and the
 * member it runs is the anchor, so a reorder changes only which open member it takes next.
 *
 * Release todos, release phase todos and candidates groups are refused ({@link groupOrderRefusal}): their own tools
 * order them. Pure: no `fs`, no `vscode`.
 */

/** A member as the order reads it. */
export interface OrderMember {
    /** As `comprised_of` writes it: a plain id, or `<quest>/<id>` for another quest's todo. */
    ref: string;
    status?: string;
    priority?: string;
    title?: string;
    /** It blocks an open todo (its `blocking` names one that is neither completed nor cancelled). */
    blocking?: boolean;
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
    blocked_by?: string[];
    dependencies?: string[];
    /** Its todo was found nowhere: it reads as completed for the order, but Remove completed keeps it. */
    unresolved?: boolean;
    /** Its todo is archived: Remove completed takes it out whatever its status. */
    archived?: boolean;
}

/** The group's order. */
export interface OrderGroup {
    comprisedOf: readonly string[];
    phases?: readonly (readonly string[])[];
}

/** What an action answers: the new order (and phases), whether it changed, and what to tell the user. */
export interface OrderResult {
    comprisedOf: string[];
    phases?: string[][];
    changed: boolean;
    notes: string[];
    /** Members on a dependency cycle, left in their order (Sort). */
    cycle?: string[];
    /** The member a moved member was placed after because it waits for it (Move to top). */
    placedAfter?: string;
}

/** Group kinds whose members only their own tools order. */
const OWN_TOOLS_KINDS = new Set(['release', 'release_phase', 'candidates']);

/** Why the members of a group of `groupKind` are not reordered here; undefined when they may be. */
export function groupOrderRefusal(groupKind: string | undefined): string | undefined {
    return groupKind && OWN_TOOLS_KINDS.has(groupKind) ? `a ${groupKind.replace('_', ' ')} group is ordered by its own tools` : undefined;
}

const norm = (status: string | undefined): string => (status || 'not-started').trim().toLowerCase().replace(/_/g, '-');
const isClosed = (status: string | undefined): boolean => ['completed', 'cancelled'].includes(norm(status));
const PRIORITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const priorityRank = (p: string | undefined): number => PRIORITY_RANK[(p || '').trim().toLowerCase()] ?? 4;

/** The members of the group, by ref (a member missing from `members` reads as completed: nothing to order). */
function byRef(group: OrderGroup, members: readonly OrderMember[]): Map<string, OrderMember> {
    const map = new Map(members.map((m) => [m.ref, m]));
    for (const ref of group.comprisedOf) { if (!map.has(ref)) { map.set(ref, { ref, status: 'completed' }); } }
    return map;
}

/** The members `ref` waits for, as refs of the group: its `dependencies` and `blocked_by`, a plain id or `<quest>/<id>`. */
export function memberWaitsFor(member: OrderMember, refs: readonly string[], quest: string): string[] {
    const ownQuest = member.ref.includes('/') ? member.ref.slice(0, member.ref.indexOf('/')) : quest;
    const qualified = (r: string, q: string): string => (r.includes('/') ? r : `${q}/${r}`);
    const keyOf = new Map(refs.map((r) => [qualified(r, quest), r]));
    const out = new Set<string>();
    for (const entry of [...(member.dependencies ?? []), ...(member.blocked_by ?? [])]) {
        const hit = keyOf.get(qualified(String(entry).trim(), ownQuest));
        if (hit && hit !== member.ref) { out.add(hit); }
    }
    return [...out];
}

/** The index of the anchor in `order` (-1: the start of the group). */
export function anchorIndex(order: readonly string[], members: Map<string, OrderMember>, running?: string): number {
    if (running && order.includes(running)) { return order.indexOf(running); }
    const last = (pred: (m: OrderMember) => boolean): number => {
        for (let i = order.length - 1; i >= 0; i--) { if (pred(members.get(order[i])!)) { return i; } }
        return -1;
    };
    const inProgress = last((m) => norm(m.status) === 'in-progress');
    return inProgress >= 0 ? inProgress : last((m) => norm(m.status) === 'completed');
}

/** A member the actions may move: open (not closed, not in progress) and not the one running. */
function movable(m: OrderMember, running?: string): boolean {
    return !isClosed(m.status) && norm(m.status) !== 'in-progress' && m.ref !== running;
}

/** The phase of each ref (-1: no phases, or in none). */
function phaseOf(group: OrderGroup): (ref: string) => number {
    const map = new Map<string, number>();
    (group.phases ?? []).forEach((p, i) => p.forEach((r) => map.set(r, i)));
    return (ref) => map.get(ref) ?? -1;
}

/** The phases rebuilt in the order of `order` (each phase keeps its members). */
function phasesIn(group: OrderGroup, order: readonly string[]): string[][] | undefined {
    if (!group.phases) { return undefined; }
    return group.phases.map((p) => order.filter((r) => p.includes(r)));
}

function result(group: OrderGroup, order: string[], notes: string[], extra: Partial<OrderResult> = {}): OrderResult {
    const changed = order.some((r, i) => r !== group.comprisedOf[i]);
    const phases = phasesIn(group, order);
    return { comprisedOf: order, ...(phases ? { phases } : {}), changed, notes, ...extra };
}

/** The refs of the members the move actions are offered on: open, after the anchor or not, not running. */
export function movableMembers(group: OrderGroup, members: readonly OrderMember[], running?: string): string[] {
    const map = byRef(group, members);
    return group.comprisedOf.filter((r) => movable(map.get(r)!, running));
}

/** Sort by priority (see the module comment). */
export function sortMembers(group: OrderGroup, members: readonly OrderMember[], opts: { quest: string; running?: string }): OrderResult {
    const map = byRef(group, members);
    const order = [...group.comprisedOf];
    const anchor = anchorIndex(order, map, opts.running);
    const phase = phaseOf(group);
    const out = [...order];
    const cycle: string[] = [];
    // The places after the anchor that open members take, phase by phase.
    const phaseKeys = [...new Set(order.slice(anchor + 1).map(phase))];
    for (const p of phaseKeys) {
        const slots = order.map((r, i) => i).filter((i) => i > anchor && phase(order[i]) === p && movable(map.get(order[i])!, opts.running));
        const set = slots.map((i) => order[i]);
        const sorted = topoSort(set, map, order, opts.quest, cycle);
        slots.forEach((slot, k) => { out[slot] = sorted[k]; });
    }
    const notes = cycle.length ? [`${cycle.join(', ')} wait for each other: left in their order`] : [];
    return result(group, out, notes, cycle.length ? { cycle } : {});
}

/** `set` in a topological order of their waits, picking blocking first, then priority, then the current order. */
function topoSort(set: readonly string[], map: Map<string, OrderMember>, order: readonly string[], quest: string, cycle: string[]): string[] {
    const preds = new Map(set.map((r) => [r, memberWaitsFor(map.get(r)!, set, quest)]));
    const placed = new Set<string>();
    const out: string[] = [];
    const key = (r: string): [number, number, number] => [map.get(r)!.blocking ? 0 : 1, priorityRank(map.get(r)!.priority), order.indexOf(r)];
    const less = (a: string, b: string): boolean => {
        const ka = key(a); const kb = key(b);
        for (let i = 0; i < 3; i++) { if (ka[i] !== kb[i]) { return ka[i] < kb[i]; } }
        return false;
    };
    while (out.length < set.length) {
        const ready = set.filter((r) => !placed.has(r) && preds.get(r)!.every((x) => placed.has(x)));
        let pick: string;
        if (ready.length) {
            pick = ready.reduce((a, b) => (less(b, a) ? b : a));
        } else {
            // A cycle: the first remaining member in the current order goes on, its cycle reported.
            pick = set.filter((r) => !placed.has(r)).reduce((a, b) => (order.indexOf(b) < order.indexOf(a) ? b : a));
            for (const r of cycleOf(pick, preds, placed)) { if (!cycle.includes(r)) { cycle.push(r); } }
        }
        placed.add(pick);
        out.push(pick);
    }
    return out;
}

/** The members on a wait cycle through `start` among those not yet placed. */
function cycleOf(start: string, preds: Map<string, string[]>, placed: Set<string>): string[] {
    const reach = (from: string): Set<string> => {
        const seen = new Set<string>();
        const stack = [from];
        while (stack.length) {
            const r = stack.pop()!;
            for (const p of preds.get(r) ?? []) { if (!placed.has(p) && !seen.has(p)) { seen.add(p); stack.push(p); } }
        }
        return seen;
    };
    const fromStart = reach(start);
    return [start, ...[...fromStart].filter((r) => r !== start && reach(r).has(start))].sort();
}

/** Move to top (see the module comment). Answers `{refused}` for a member that may not move. */
export function moveToTop(group: OrderGroup, members: readonly OrderMember[], ref: string, opts: { quest: string; running?: string; afterBlocking?: boolean }): OrderResult | { refused: string } {
    const map = byRef(group, members);
    if (!group.comprisedOf.includes(ref)) { return { refused: `${ref} is no member of the group` }; }
    if (!movable(map.get(ref)!, opts.running)) { return { refused: `${ref} is ${ref === opts.running ? 'running now' : norm(map.get(ref)!.status)}: it keeps its place` }; }
    const rest = group.comprisedOf.filter((r) => r !== ref);
    const anchor = anchorIndex(rest, map, opts.running);
    let at = anchor + 1;
    if (opts.afterBlocking) {
        // Past the open blocking members right after the anchor; closed and in-progress ones in between do not end the run.
        let i = at;
        while (i < rest.length) {
            const m = map.get(rest[i])!;
            if (!movable(m, opts.running)) { i++; continue; }
            if (!m.blocking) { break; }
            i++;
            at = i;
        }
    }
    // Inside its phase.
    const phase = phaseOf(group);
    const own = phase(ref);
    if (own >= 0) {
        const same = rest.map((r, i) => i).filter((i) => phase(rest[i]) === own);
        if (same.length) { at = Math.min(Math.max(at, same[0]), same[same.length - 1] + 1); }
    }
    // Never before a member it waits for.
    const waits = memberWaitsFor(map.get(ref)!, rest, opts.quest).filter((r) => !isClosed(map.get(r)!.status));
    const lastBlocker = waits.map((r) => rest.indexOf(r)).filter((i) => i >= at).sort((a, b) => b - a)[0];
    const notes: string[] = [];
    let placedAfter: string | undefined;
    if (lastBlocker !== undefined) {
        at = lastBlocker + 1;
        placedAfter = rest[lastBlocker];
        notes.push(`placed after ${placedAfter}, which it depends on`);
    }
    const order = [...rest.slice(0, at), ref, ...rest.slice(at)];
    return result(group, order, notes, placedAfter ? { placedAfter } : {});
}

/** Remove one member from the group (qmemorder1): its todo stays in its file. Answers `{refused}` for no member. */
export function removeMember(group: OrderGroup, ref: string): OrderResult | { refused: string } {
    if (!group.comprisedOf.includes(ref)) { return { refused: `${ref} is no member of the group` }; }
    return result(group, group.comprisedOf.filter((r) => r !== ref), []);
}

/**
 * Remove completed members (their todos stay in their files): a member whose todo is completed, or archived. A member
 * whose todo is not found — or not given — stays: an unread member is never taken for a completed one.
 */
export function removeCompleted(group: OrderGroup, members: readonly OrderMember[]): OrderResult & { removed: string[] } {
    const given = new Map(members.map((m) => [m.ref, m]));
    const removed = group.comprisedOf.filter((r) => {
        const m = given.get(r);
        return !!m && !m.unresolved && (m.archived || norm(m.status) === 'completed');
    });
    const order = group.comprisedOf.filter((r) => !removed.includes(r));
    return { ...result(group, order, []), changed: removed.length > 0, removed };
}
