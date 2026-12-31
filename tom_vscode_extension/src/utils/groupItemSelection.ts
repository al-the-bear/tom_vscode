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
}

/** What a member's row shows beside its state (qmeminfo1), read from its record. */
export interface MemberDetails {
    priority?: string;
    due?: string;
    /** Its `dependencies` and `blocked_by`, as written. */
    waitsFor: string[];
    profile?: string;
    role?: string;
}

/** A todo record as the details read it (questTodoManager's QuestTodoItem). */
export interface MemberDetailsSource {
    id: string;
    priority?: string;
    due?: string;
    dependencies?: string[];
    blocked_by?: string[]; // eslint-disable-line @typescript-eslint/naming-convention -- the todo schema's YAML key
    profile?: string;
    role?: string;
}

/** The row details of a todo record. */
export function memberDetailsOf(t: MemberDetailsSource): MemberDetails {
    const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : []);
    const priority = str(t.priority);
    const due = str(t.due);
    const profile = str(t.profile);
    const role = str(t.role);
    return {
        ...(priority ? { priority } : {}), ...(due ? { due } : {}),
        waitsFor: [...list(t.dependencies), ...list(t.blocked_by)],
        ...(profile ? { profile } : {}), ...(role ? { role } : {}),
    };
}

/** A ref without its quest (`q1/a1` → `a1`), as the earlier members are compared. */
const bareRef = (ref: string): string => ref.slice(ref.lastIndexOf('/') + 1);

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
}): GroupMemberView[] {
    if (input.walk.kind === 'todo') { return []; }
    const checked = new Set(input.selection?.checked ?? []);
    const unchecked = new Set(input.selection?.unchecked ?? []);
    const byId = new Map(input.todos.map((t) => [t.id, t]));
    const earlier: string[] = [];
    return collectWalkTodos(input.walk, input.todos).map((e): GroupMemberView => {
        const source = byId.get(e.id);
        const extra = rowDetails(e.id, e.status, input, earlier);
        earlier.push(e.id);
        const base = { id: e.id, ...(source?.title ? { title: source.title } : {}), status: e.status, ...extra };
        if (e.id === input.sendingId) { return { ...base, marker: 'sending' }; }
        if (input.sent.has(e.id)) { return { ...base, marker: 'sent', outcome: e.status === 'completed' ? 'completed' : 'needs attention' }; }
        const byRule = walkRuleSends(source ?? e) || walkHoldsAt(source ?? e);
        const chosen = checked.has(e.id) || unchecked.has(e.id);
        return { ...base, marker: 'todo', checked: chosen ? checked.has(e.id) : byRule, byRule, ...(chosen ? { chosen: true } : {}) };
    });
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
