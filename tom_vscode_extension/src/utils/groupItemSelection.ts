/**
 * A GROUP item's members and which of them it sends (vscimpb129); a
 * `<prefix>*` walk's todos the same way.
 *
 * The item lists its group's members in `comprised_of` order (this quest's,
 * as the walk takes them, queueStep3Utils.collectWalkTodos), each with a
 * marker: → the member being sent, ✓ a member this item sent (with its
 * outcome: completed, or needs attention), or a checkbox for a member still to
 * come — checked when the walk will send it.
 *
 * The checkboxes start from the walk's rules, the same as a `<prefix>*` walk's:
 * not started — or a manual repeated todo — (walkRuleSends), or `blocked` /
 * `decision-needed`, where the walk holds until the blocker is completed or the
 * decision taken; never the user's own. Every member is queued, blocked or not. The user's choices are stored on
 * the item as overrides (`groupSelection`: the members checked and those
 * unchecked by hand); a member without a choice follows the rules, so one
 * added to the group later starts as the rules say, and one removed from it is
 * simply no member any more. The walk sends exactly the checked members, in
 * order, each once: a checked member is sent whatever its status, an unchecked
 * one never ({@link withSelectionFlags}).
 *
 * vscode-free and pure.
 */

import { collectWalkTodos, walkRuleSends, type TodoIterationSource, type TodoWalk } from './queueStep3Utils';

/** The user's choices on a GROUP item's members: checked and unchecked by hand. */
export interface GroupSelection {
    checked: string[];
    unchecked: string[];
}

/** A member of a GROUP item as the queue editor and tomAi_listQueue show it. */
export interface GroupMemberView {
    id: string;
    title?: string;
    status: string;
    /** `sending` (→), `sent` (✓), or `todo` (a checkbox). */
    marker: 'sending' | 'sent' | 'todo';
    /** For `sent`: the todo is completed, or it needs attention. */
    outcome?: 'completed' | 'needs attention';
    /** For `todo`: the walk will send it. */
    checked?: boolean;
    /** For `todo`: what the rules say (the box's state without a choice). */
    byRule?: boolean;
    /** For `todo`: the user chose its state. */
    chosen?: boolean;
    /** Its priority (qmeminfo1): a small coloured dot on the row. */
    priority?: string;
    /** The earlier members of the list it waits for (`dependencies` / `blocked_by`): "after X". */
    after?: string[];
    /** Its target date (`due`, YYYY-MM-DD) and whether it has passed while the member is open. */
    due?: string;
    overdue?: boolean;
    /** The profile or role it names when that is not the item's own: a chip. */
    profile?: string;
    role?: string;
    /** For a `blocked` member to come (qmemicons1): its open `blocked_by` entries and its `blocked_until` conditions. */
    blockedBy?: string[];
    blockedUntil?: string[];
    /** Each `blocked_until` condition with its version and the time of the last check (verblock1), when known. */
    blockedUntilText?: string[];
    /** For a `decision-needed` member to come: the summaries of its open decisions. */
    decisions?: string[];
    /** The member its item waits at for leases another run holds: what it waits for and who holds it. */
    leaseWait?: MemberLeaseWait;
    /** The member whose claim was made without protection (Proceed anyway): the resources it works on unprotected. */
    leaseUnprotected?: string[];
    /** The open todos it blocks (qmemicons2): its `blocking` entries not done (another quest's as written). */
    blocking?: string[];
    /** The user's own todo (`user_action`): the walk passes it unless it is checked by hand. */
    userAction?: boolean;
    /** The item pauses when its walk reaches this member (qmemorder1, the item's `pause-at-todo`). */
    pause?: boolean;
}

/** A lease wait as a member row shows it (qmemicons1; services/queueLeases.ts LeaseWork.wait). */
export interface MemberLeaseWait {
    text: string;
    resources: string[];
    holders: Array<{ resource: string; quest: string; run: string; todo?: string; machine: string; since?: string; stale?: boolean }>;
}

/** What a member's row shows beside its state (qmeminfo1), read from its record. */
export interface MemberDetails {
    priority?: string;
    due?: string;
    /** Its `dependencies` and `blocked_by`, as written. */
    waitsFor: string[];
    profile?: string;
    role?: string;
    /** Its `blocked_by` and `blocked_until`, as written (qmemicons1). */
    blockedBy?: string[];
    blockedUntil?: string[];
    /** Its `blocked_until` conditions with their versions (verblock1), when the caller knows them. */
    blockedUntilText?: string[];
    /** The summaries of its decisions without an answer. */
    decisions?: string[];
    /** Its `blocking` list (derived from the others' `blocked_by`), as written (qmemicons2). */
    blocking?: string[];
}

/** A todo record as the details read it (questTodoManager's QuestTodoItem). */
export interface MemberDetailsSource {
    id: string;
    priority?: string;
    due?: string;
    dependencies?: string[];
    blocked_by?: string[]; // eslint-disable-line @typescript-eslint/naming-convention -- the todo schema's YAML key
    blocked_until?: string[]; // eslint-disable-line @typescript-eslint/naming-convention -- the todo schema's YAML key
    decisions?: ReadonlyArray<{ summary?: string; decision?: string }>;
    blocking?: string[];
    profile?: string;
    role?: string;
}

/** The row details of a todo record; `untilText`: a `blocked_until` condition with its version (verblock1). */
export function memberDetailsOf(t: MemberDetailsSource, untilText?: (condition: string) => string): MemberDetails {
    const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : []);
    const priority = str(t.priority);
    const due = str(t.due);
    const profile = str(t.profile);
    const role = str(t.role);
    const blockedBy = list(t.blocked_by);
    const blockedUntil = list(t.blocked_until);
    const blocking = list(t.blocking);
    const decisions = (Array.isArray(t.decisions) ? t.decisions : [])
        .filter((d) => d && typeof d === 'object' && !str(d.decision))
        .map((d) => str(d.summary) ?? 'a decision');
    return {
        ...(priority ? { priority } : {}), ...(due ? { due } : {}),
        waitsFor: [...list(t.dependencies), ...blockedBy],
        ...(profile ? { profile } : {}), ...(role ? { role } : {}),
        ...(blockedBy.length ? { blockedBy } : {}), ...(blockedUntil.length ? { blockedUntil } : {}), ...(decisions.length ? { decisions } : {}),
        ...(blockedUntil.length && untilText ? { blockedUntilText: blockedUntil.map(untilText) } : {}),
        ...(blocking.length ? { blocking } : {}),
    };
}

/** A ref without its quest (`q1/a1` → `a1`), as the earlier members are compared. */
const bareRef = (ref: string): string => ref.slice(ref.lastIndexOf('/') + 1);

/**
 * Whether a walk (or a group process's loop) about to start `next` has reached the member it was told to pause at
 * (qmemorder1): `next` is that member or comes after it in `order` (the walk's members in their order). A user-action
 * member is passed, never sent, so the walk pauses before the first member after it. A pause member no longer in the
 * order pauses nothing. Refs are compared without their quest.
 */
export function walkPausesAt(order: readonly string[], pauseAt: string | undefined, next: string | undefined): boolean {
    if (!pauseAt || !next) { return false; }
    const ids = order.map(bareRef);
    const at = ids.indexOf(bareRef(pauseAt));
    const n = ids.indexOf(bareRef(next));
    return at >= 0 && n >= at;
}

/** A stored selection, when it is one (YAML `group-selection: {checked, unchecked}`). */
export function parseGroupSelection(value: unknown): GroupSelection | undefined {
    if (!value || typeof value !== 'object') { return undefined; }
    const v = value as { checked?: unknown; unchecked?: unknown };
    const ids = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string' && s !== '') : []);
    const sel = { checked: ids(v.checked), unchecked: ids(v.unchecked) };
    return sel.checked.length || sel.unchecked.length ? sel : undefined;
}

/** The todo sources with a GROUP item's selection applied: checked and not yet sent → forced, unchecked or sent → excluded. */
export function withSelectionFlags(todos: readonly TodoIterationSource[], selection: GroupSelection | undefined, sent: ReadonlySet<string>): TodoIterationSource[] {
    if (!selection) { return [...todos]; }
    const checked = new Set(selection.checked);
    const unchecked = new Set(selection.unchecked);
    return todos.map((t) => {
        if (checked.has(t.id)) { return sent.has(t.id) ? { ...t, excluded: true } : { ...t, forced: true }; }
        if (unchecked.has(t.id)) { return { ...t, excluded: true }; }
        return t;
    });
}

/** Set one member's choice: checked or unchecked by hand. */
export function withMemberChoice(selection: GroupSelection | undefined, id: string, checked: boolean): GroupSelection {
    const sel = { checked: (selection?.checked ?? []).filter((x) => x !== id), unchecked: (selection?.unchecked ?? []).filter((x) => x !== id) };
    (checked ? sel.checked : sel.unchecked).push(id);
    return sel;
}

/** The selection that checks exactly `checkedIds` among `memberIds` (Select all; tomAi_updateQueueItem `groupSelection`). */
export function selectionOf(memberIds: readonly string[], checkedIds: readonly string[]): GroupSelection {
    const want = new Set(checkedIds);
    return { checked: memberIds.filter((id) => want.has(id)), unchecked: memberIds.filter((id) => !want.has(id)) };
}

/**
 * A GROUP item's members — or a `<prefix>*` walk's todos, lowest number
 * first — with their markers, in walk order. `todos` are the quest's todos as
 * the todo files hold them now (title, status: a todo added, renumbered,
 * cancelled or archived shows so at the next read), `sent` the todos this item
 * sent, `sendingId` the todo being sent now. A TODO item (one todo) has none.
 * `details` (qmeminfo1): each record's row details by id — its priority, its target date (overdue against `today`,
 * YYYY-MM-DD), the earlier members it waits for, and its profile or role when they are not the item's
 * (`itemProfile`, `itemRole`).
 */
export function groupItemMembers(input: {
    walk: TodoWalk;
    todos: readonly TodoIterationSource[];
    selection?: GroupSelection;
    sent: ReadonlySet<string>;
    sendingId?: string;
    details?: ReadonlyMap<string, MemberDetails>;
    today?: string;
    itemProfile?: string;
    itemRole?: string;
    /**
     * The item's leases (qmemicons1): the member it waits at for leases another run holds (`member`, `wait`), and the
     * member whose claim was made without protection (`unprotectedMember`, `unprotected`).
     */
    lease?: { member?: string; wait?: MemberLeaseWait; unprotectedMember?: string; unprotected?: string[] };
    /** The member the item pauses at (qmemorder1). */
    pauseAt?: string;
}): GroupMemberView[] {
    if (input.walk.kind === 'todo') { return []; }
    const checked = new Set(input.selection?.checked ?? []);
    const unchecked = new Set(input.selection?.unchecked ?? []);
    const byId = new Map(input.todos.map((t) => [t.id, t]));
    const statusById = new Map(input.todos.filter((t) => t.quest === undefined).map((t) => [t.id, t.status]));
    const earlier: string[] = [];
    return collectWalkTodos(input.walk, input.todos).map((e): GroupMemberView => {
        const source = byId.get(e.id);
        const extra = rowDetails(e.id, e.status, input, earlier);
        earlier.push(e.id);
        // Every row: the open todos it blocks and whether it is the user's own (qmemicons2), as the todo panel marks them.
        const blocking = openRefs(input.details?.get(e.id)?.blocking, statusById);
        const base = {
            id: e.id, ...(source?.title ? { title: source.title } : {}), status: e.status, ...extra,
            ...(blocking.length ? { blocking } : {}), ...(source?.userAction === true ? { userAction: true } : {}),
            ...(input.pauseAt !== undefined && bareRef(input.pauseAt) === bareRef(e.id) ? { pause: true } : {}),
        };
        const lease = leaseMarks(e.id, input.lease);
        if (e.id === input.sendingId) { return { ...base, ...lease, marker: 'sending' }; }
        if (input.sent.has(e.id)) { return { ...base, marker: 'sent', outcome: e.status === 'completed' ? 'completed' : 'needs attention' }; }
        const byRule = walkRuleSends(source ?? e) || walkHoldsAt(source ?? e);
        const chosen = checked.has(e.id) || unchecked.has(e.id);
        return { ...base, ...holdMarks(e.id, e.status, input.details, statusById), ...lease, marker: 'todo', checked: chosen ? checked.has(e.id) : byRule, byRule, ...(chosen ? { chosen: true } : {}) };
    });
}

/**
 * What holds a member still to come (qmemicons1): a `blocked` one names its open blockers (its `blocked_by` entries
 * whose todo, in this quest, is not done — another quest's are named as written) and its `blocked_until`; a
 * `decision-needed` one the summaries of its open decisions. Only from the records already read.
 */
function holdMarks(id: string, status: string | undefined, details: ReadonlyMap<string, MemberDetails> | undefined, statusOf: ReadonlyMap<string, string | undefined>): Partial<GroupMemberView> {
    const d = details?.get(id);
    const s = String(status ?? '').trim().toLowerCase();
    if (!d) { return {}; }
    if (s === 'blocked') {
        const open = openRefs(d.blockedBy, statusOf);
        return {
            ...(open.length ? { blockedBy: open } : {}), ...(d.blockedUntil?.length ? { blockedUntil: d.blockedUntil } : {}),
            ...(d.blockedUntilText?.length ? { blockedUntilText: d.blockedUntilText } : {}),
        };
    }
    if (s === 'decision-needed' && d.decisions?.length) { return { decisions: d.decisions }; }
    return {};
}

/** The refs whose todo is not done: a bare ref of this quest by its status; another quest's kept as written. */
function openRefs(refs: readonly string[] | undefined, statusOf: ReadonlyMap<string, string | undefined>): string[] {
    return (refs ?? []).filter((ref) => {
        const st = ref.includes('/') ? undefined : String(statusOf.get(ref) ?? '').toLowerCase();
        return st !== 'completed' && st !== 'cancelled';
    });
}

/** The lease marks of member `id` (qmemicons1): the lease wait it is held at, the resources it works on unprotected. */
function leaseMarks(id: string, lease: { member?: string; wait?: MemberLeaseWait; unprotectedMember?: string; unprotected?: string[] } | undefined): Partial<GroupMemberView> {
    if (!lease) { return {}; }
    return {
        ...(lease.wait && lease.member === id ? { leaseWait: lease.wait } : {}),
        ...(lease.unprotected?.length && lease.unprotectedMember === id ? { leaseUnprotected: lease.unprotected } : {}),
    };
}

/** A member's row details (groupItemMembers): only what it has, and a profile or role only when not the item's. */
function rowDetails(id: string, status: string | undefined, input: { details?: ReadonlyMap<string, MemberDetails>; today?: string; itemProfile?: string; itemRole?: string }, earlier: readonly string[]): Partial<GroupMemberView> {
    const d = input.details?.get(id);
    if (!d) { return {}; }
    const waits = new Set(d.waitsFor.map(bareRef));
    const after = earlier.filter((ref) => waits.has(bareRef(ref)));
    const open = !['completed', 'cancelled'].includes(String(status ?? '').trim().toLowerCase());
    return {
        ...(d.priority ? { priority: d.priority } : {}),
        ...(after.length ? { after } : {}),
        ...(d.due ? { due: d.due, ...(open && input.today && d.due < input.today ? { overdue: true } : {}) } : {}),
        ...(d.profile && d.profile !== input.itemProfile ? { profile: d.profile } : {}),
        ...(d.role && d.role !== input.itemRole ? { role: d.role } : {}),
    };
}

/** A member the walk holds at until it can be sent: `blocked`, `decision-needed` or `failed`, not the user's own. */
export function walkHoldsAt(e: { status?: string; userAction?: boolean }): boolean {
    const status = (e.status || '').trim().toLowerCase().replace(/_/g, '-');
    return (status === 'blocked' || status === 'decision-needed' || status === 'failed') && e.userAction !== true;
}

/** A member's marker as text (tomAi_listQueue): `→`, `✓ completed`, `☑`, `☐`. */
export function memberMarkerText(m: GroupMemberView): string {
    if (m.marker === 'sending') { return '→'; }
    if (m.marker === 'sent') { return `✓ ${m.outcome ?? ''}`.trim(); }
    return m.checked ? '☑' : '☐';
}
