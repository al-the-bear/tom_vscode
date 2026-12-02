/**
 * "Do next" on a member of a todo group (vscimpb159): the todo panel's button that moves an open member so a walk of
 * its group takes it next — right after the group's first `in-progress` todo, or to the front of the group's open
 * todos when none is started.
 *
 * - A **prefix group** (`<prefix>*`, walked by the number after the prefix, ties by the id: collectPrefixTodos) moves
 *   by a new id: after the in-progress `<prefix>N…` it becomes `<prefix>N<letter>…`, before the first open
 *   `<prefix>M…` it becomes `<prefix>(M-1)<letter>…` (`0<letter>` when M is 1), the first free letter; the rest of its
 *   id (date code and description) is kept. The host renames it with the todo rename (references follow, a stub per
 *   committed old id).
 * - A **group todo** (`comprised_of`) moves the member within its list; no rename.
 *
 * Offered on an open member (not completed, cancelled or in progress) that is not already next. vscode-free and pure.
 */

// The row flags are the webview's snake_case fields, as the todo list rows' own (utils/todoListItem.ts).
/* eslint-disable @typescript-eslint/naming-convention */

import { collectPrefixTodos } from './queueStep3Utils';
import { todoIdPrefix } from './todoDestinationPicker';

/** A todo as the plan reads it. */
export interface DoNextSource {
    id: string;
    status?: string;
}

const IN_PROGRESS = 'in-progress';

/** A todo still to do: not completed or cancelled. */
function isOpen(status: string | undefined): boolean {
    const s = (status || '').trim().toLowerCase().replace(/_/g, '-');
    return s !== 'completed' && s !== 'cancelled';
}

function isInProgress(status: string | undefined): boolean {
    return (status || '').trim().toLowerCase().replace(/_/g, '-') === IN_PROGRESS;
}

/**
 * Where a moved member goes in an ordered group: the anchor (the first in-progress member, or none) and the open
 * member that is next now. Undefined when `movedId` may not move (not in the group, closed, in progress, already next).
 */
function doNextPlace<T extends DoNextSource>(ordered: readonly T[], movedId: string): { anchor?: T; next: T } | undefined {
    const moved = ordered.find((t) => t.id === movedId);
    if (!moved || !isOpen(moved.status) || isInProgress(moved.status)) { return undefined; }
    const anchor = ordered.find((t) => isInProgress(t.status));
    const open = ordered.filter((t) => isOpen(t.status));
    const next = anchor ? open[open.indexOf(anchor) + 1] : open[0];
    if (!next || next.id === movedId) { return undefined; }
    return { anchor, next };
}

/** The parts of an id after `prefix`: the text before its number, the number's digits, letters right after them, the rest. */
function idParts(id: string, prefix: string): { pre: string; digits: string; letters: string; rest: string } | undefined {
    const m = /^(\D*?)(\d+)([a-z]*)([\s\S]*)$/.exec(id.slice(prefix.length));
    return m ? { pre: m[1], digits: m[2], letters: m[3], rest: m[4] } : undefined;
}

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/** What a Do next in a prefix group does: the new id, or why it cannot. */
export type PrefixDoNextPlan =
    | {
        ok: true;
        newId: string;
        /** Where it goes: after the in-progress todo, or to the front. */
        place: 'after' | 'front';
        /** The in-progress todo it follows, or the open todo it goes before. */
        relativeTo: string;
        /** Open todos the walk would still take before it (letters cannot go between, e.g. `N` in progress and `Na` open). */
        stillBefore: string[];
    }
    | { ok: false; reason: string };

/**
 * Whether Do next is offered on `movedId` in the walk over `prefix` (an open member that is not next already).
 */
export function prefixDoNextOffered(prefix: string, movedId: string, todos: readonly DoNextSource[]): boolean {
    if (!prefix || !movedId.startsWith(prefix)) { return false; }
    return !!doNextPlace(collectPrefixTodos(prefix, todos).map((e) => ({ id: e.id, status: e.status })), movedId);
}

/**
 * The new id of `movedId` so the walk over `prefix` takes it next. `isFree(id)`: no todo of the quest has that id
 * (archived and deleted ones count) and the id is valid. Undefined when Do next is not offered on it.
 */
export function prefixDoNextPlan(prefix: string, movedId: string, todos: readonly DoNextSource[], isFree: (id: string) => boolean): PrefixDoNextPlan | undefined {
    if (!prefix || !movedId.startsWith(prefix)) { return undefined; }
    const ordered = collectPrefixTodos(prefix, todos).map((e) => ({ id: e.id, status: e.status, index: e.index }));
    const place = doNextPlace(ordered, movedId);
    if (!place) { return undefined; }
    const moved = idParts(movedId, prefix);
    if (!moved) { return undefined; }
    // The rest of its id (date code and description), with its separator.
    const rest = moved.rest && !/^[-_]/.test(moved.rest) ? `_${moved.rest}` : moved.rest;
    const ref = place.anchor ?? place.next;
    const refParts = idParts(ref.id, prefix);
    if (!refParts) { return undefined; }
    let digits = refParts.digits;
    if (!place.anchor) {
        const n = Number(digits);
        if (n === 0) { return { ok: false, reason: `${ref.id} has the number 0: there is no number before it in ${prefix}*.` }; }
        digits = String(n - 1).padStart(digits.length, '0');
    }
    const head = prefix + refParts.pre + digits;
    // The first free letter; one with no open todo left between wins over an earlier one (`N` in progress, `Na_aa`
    // open: `Na_<rest>` still comes after it, whatever the letter).
    let first: PrefixDoNextPlan | undefined;
    for (const letter of LETTERS) {
        const newId = head + letter + rest;
        if (newId === movedId || !isFree(newId)) { continue; }
        // After an in-progress `Na`: a letter after its own (`Nb`), not `Na` with another rest.
        if (place.anchor && refParts.letters && letter <= refParts.letters) { continue; }
        const after = collectPrefixTodos(prefix, [...todos.filter((t) => t.id !== movedId), { id: newId, status: 'not-started' }]);
        const at = after.findIndex((e) => e.id === newId);
        const from = place.anchor ? after.findIndex((e) => e.id === place.anchor!.id) + 1 : 0;
        if (at < from) { continue; }
        const stillBefore = after.slice(from, at).filter((e) => isOpen(e.status) && !isInProgress(e.status)).map((e) => e.id);
        const plan: PrefixDoNextPlan = { ok: true, newId, place: place.anchor ? 'after' : 'front', relativeTo: ref.id, stillBefore };
        if (!stillBefore.length) { return plan; }
        first ??= plan;
    }
    if (first) { return first; }
    return { ok: false, reason: `No free id ${head}<letter>${rest} (a to z are taken).` };
}

/** A member of a group todo: its ref as `comprised_of` writes it and its status (undefined: not found). */
export interface GroupMemberSource {
    ref: string;
    status?: string;
}

/**
 * The group todo's new `comprised_of` with `ref` moved right after its first in-progress member, or before its first
 * open member when none is in progress. Undefined when Do next is not offered on it. Members not found count as closed.
 */
export function groupDoNextOrder(members: readonly GroupMemberSource[], ref: string): string[] | undefined {
    const ordered = members.map((m) => ({ id: m.ref, status: m.status ?? 'completed' }));
    const place = doNextPlace(ordered, ref);
    if (!place) { return undefined; }
    const out = members.map((m) => m.ref).filter((r) => r !== ref);
    const at = place.anchor ? out.indexOf(place.anchor.id) + 1 : out.indexOf(place.next.id);
    out.splice(at, 0, ref);
    return out;
}

/** The list rows' Do next flags: a row may move in its prefix group, a group row names the members that may. */
export interface DoNextRow {
    id: string;
    status?: string;
    sourceFile: string;
    group_members?: Array<{ ref: string; status?: string; found: boolean }>;
}

/**
 * The rows with their Do next flags (vscimpb159): `do_next_prefix` on a row that may move in the walk over its prefix
 * group (the panel's group key, todoIdPrefix), `do_next_members` on a group row (the refs that may move). `questOf`
 * names a row's quest (undefined: no quest todo); `todosOf(quest)` its live todos. Archived and deleted rows get none.
 */
export function withDoNext<T extends DoNextRow>(rows: readonly T[], questOf: (row: T) => string | undefined, todosOf: (quest: string) => readonly DoNextSource[]): Array<T & { do_next_prefix?: true; do_next_members?: string[] }> {
    const todos = new Map<string, readonly DoNextSource[]>();
    const todosFor = (quest: string): readonly DoNextSource[] => {
        if (!todos.has(quest)) { todos.set(quest, todosOf(quest)); }
        return todos.get(quest)!;
    };
    return rows.map((row) => {
        const quest = questOf(row);
        if (!quest || /-(archived|deleted)\./.test(row.sourceFile)) { return row; }
        const out: T & { do_next_prefix?: true; do_next_members?: string[] } = { ...row };
        const prefix = todoIdPrefix(row.id);
        if (prefix && prefixDoNextOffered(prefix, row.id, todosFor(quest))) { out.do_next_prefix = true; }
        if (row.group_members?.length && isOpen(row.status)) {
            const members = row.group_members.map((m) => ({ ref: m.ref, status: m.found ? m.status : undefined }));
            const movable = members.filter((m) => groupDoNextOrder(members, m.ref)).map((m) => m.ref);
            if (movable.length) { out.do_next_members = movable; }
        }
        return out;
    });
}
