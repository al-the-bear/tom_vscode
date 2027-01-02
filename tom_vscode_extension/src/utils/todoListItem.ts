/**
 * One row of the todo panel's list: the fields a list row, its filters and
 * its sort read (media/questTodoPanel/main.js qtRenderTodoRow and the filter
 * and sort beside it). The detail form reads the full todo separately.
 *
 * Every list the panel shows is built here, so a field the list needs is added
 * once: the list was once built by six hand-written copies, none of which
 * carried `user_action`, and no row ever showed its 👤 mark.
 *
 * vscode-free.
 */

// The snake_case names are the todo files' own field names (todo.schema.json),
// which the webview reads as they are.
/* eslint-disable @typescript-eslint/naming-convention */

import type { CrossQuestQueued, CrossQuestReference } from './crossQuestTodos';
import { describeRepeat, repeatRuleError, type TodoRepeat } from './todoRepeat';
import { describeRemind, describeReminderEntry, remindRuleError, type TodoReminderEntry } from './todoRemind';
import { isTodoOverdue, localDate } from './todoDue';

/** What a list row is built from: a todo as the todo manager reads it. */
export interface TodoListSource {
    id: string;
    title?: string;
    description?: string;
    status?: string;
    priority?: string;
    tags?: string[];
    created?: string;
    updated?: string;
    completed_date?: string;
    /** The target completion date (YYYY-MM-DD). */
    due?: string;
    user_action?: boolean;
    blocking?: string[];
    /** A group todo's members (vscimpb125). */
    comprised_of?: string[];
    repeat?: TodoRepeat;
    next_repeat?: string;
    remind?: TodoRepeat;
    next_remind?: string;
    reminders?: TodoReminderEntry[];
    /** The questions behind a `decision-needed` status; one without a `decision` is open. */
    decisions?: Array<{ summary?: string; decision?: string }>;
    /** The role the todo runs in (gsel3). */
    role?: string;
    /** The todo's own guideline choices: section → option or `remove` (gsel4). */
    guidelines?: Record<string, string | string[]>;
    /** The Anthropic profile it is done with (vscimpb174). */
    profile?: string;
    /** The release model's keys (tom_todo_model 7) the rows show. */
    product?: string;
    group_kind?: string;
    /** A wrapper a process item filed around a todo (04_cex6). */
    generated?: boolean;
    release?: string;
    release_phase?: string;
    phases?: string[][];
    ref?: string;
    processes?: Array<{ process: string; owner?: string; status?: string; position?: unknown }>;
}

export interface TodoListItem {
    id: string;
    title?: string;
    status?: string;
    priority?: string;
    tags?: string[];
    created?: string;
    updated?: string;
    completed_date?: string;
    /** The target completion date (YYYY-MM-DD), when it has one. */
    due?: string;
    /** Present, and true, when `due` has passed and the todo is open (derived; the row's overdue mark). */
    overdue?: true;
    /** Present, and true, only for the user's own todos. */
    user_action?: true;
    /** The todos this one blocks (the reverse of their `blocked_by`); present only when there are any. */
    blocking?: string[];
    /** A repeated todo: its rule in words (the row's 🔁 mark and its tooltip). */
    repeat?: string;
    /** A manual repeated todo: Repeat now is offered while it waits. */
    repeat_manual?: true;
    /** When a waiting repeated todo is due again. */
    next_repeat?: string;
    /** The reminders it has, in words (the row's 🔔 mark and its tooltip): its `remind` schedule and its one-shot reminders still to ring. */
    reminders?: string[];
    /** A `decision-needed` todo: the summaries of its open decisions (the row's and its group's yellow chip). */
    open_decisions?: string[];
    /** A group todo (status `group`): its members as written (vscimpb126). */
    comprised_of?: string[];
    /** A group todo: its members with title and status, in `comprised_of` order ({@link withTodoGroups}). */
    group_members?: GroupMemberRow[];
    /** The groups this todo is a member of (derived; the row's chips). */
    part_of?: string[];
    /** Named from other quests, and where they queue it (xqref1, utils/crossQuestTodos.ts): derived, never stored. */
    cross_quest?: { from: CrossQuestReference[]; queued: CrossQuestQueued[]; text: string };
    /** The role it runs in, when it names one (the row's guideline indicator resolves its role levels). */
    role?: string;
    /** Its own guideline choices, when it has any (the row's guideline indicator, gsel5). */
    guidelines?: Record<string, string | string[]>;
    /** The profile it is done with, when it names one (the row's profile chip, vscimpb174). */
    profile?: string;
    /** The product it belongs to (tom_todo_model 7). */
    product?: string;
    /** On a group: `release` (shown as one row opening the RELEASE TODOS editor), `release_phase` (not listed), `candidates`. */
    group_kind?: string;
    /** A wrapper a process item filed around a todo (04_cex6). */
    generated?: boolean;
    /**
     * Release planning (08a_rcy5; services/todoReleaseMenu.ts): hidden by the panel's default filter (the candidates
     * file, a candidates or change-set group or one of their members), and whether the row has the release menu (its
     * quest has products). Set by the panel's list, not by `todoListItem`.
     */
    candidate_hidden?: boolean;
    release_menu?: boolean;
    /** On a release todo: `<product>@<version>`. */
    release?: string;
    /** On a group: its phases (the members' phase sub-headers). */
    phases?: string[][];
    /** On a release todo: its effective revisioning mode and where it is set (the row's second line; the panel's list). */
    release_mode?: { mode: string; source: string; from?: string };
    /** Its processes in a line each: `<process>: <phase › step>` or `<process>: <status>` (the release todo's row). */
    process_lines?: string[];
    /** A reference entry: `<quest>/<id>` of its record; the row's title, status and fields are the record's. */
    ref?: string;
    /** A reference entry: the quest its record lives in. */
    record_quest?: string;
    /** A reference entry whose record is deleted, archived, reached through a rename stub or missing. */
    ref_state?: 'deleted' | 'archived' | 'stale' | 'missing';
    sourceFile: string;
}

/** A process entry in a line: its position as `phase › step[ › sub-step]`, else its status. */
export function processLine(p: { process: string; owner?: string; status?: string; position?: unknown }): string {
    const name = p.owner ? `${p.process}@${p.owner}` : p.process;
    const pos = p.position;
    let where: string | undefined;
    if (typeof pos === 'string' && pos) { where = pos.split('/').filter(Boolean).join(' › '); }
    if (pos && typeof pos === 'object') {
        const levels = Array.isArray((pos as { levels?: unknown }).levels) ? (pos as { levels: Array<Record<string, unknown>> }).levels : [pos as Record<string, unknown>];
        const top = levels.filter((l) => l && (l.process === undefined || l.process === '' || l.process === p.process)).pop();
        if (top) { where = [top.phase, top.step, top.substep].filter((x) => typeof x === 'string' && x).join(' › ') || undefined; }
    }
    return `${name}: ${where ?? p.status ?? '(not started)'}`;
}

/**
 * A reference entry's row through its record (`resolve`: the record as a list source, its quest and how it was
 * reached): the record's title, status and fields, the entry's id, `ref` and `record_quest`; `ref_state` when the
 * record is deleted, archived, stale or missing. Other rows are left as they are.
 */
export function withResolvedPointers(
    items: readonly TodoListItem[],
    questOf: (item: TodoListItem) => string | undefined,
    resolve: (quest: string, id: string) => { record?: TodoListSource; quest?: string; state?: TodoListItem['ref_state'] },
): TodoListItem[] {
    return items.map((item) => {
        const quest = questOf(item);
        if (!item.ref || !quest) { return item; }
        const res = resolve(quest, item.id);
        if (!res.record) { return { ...item, title: `(no record: ${item.ref})`, ref_state: 'missing' }; }
        const row = todoListItem(res.record, item.sourceFile, item.id);
        return { ...row, ref: item.ref, ...(res.quest ? { record_quest: res.quest } : {}), ...(res.state ? { ref_state: res.state } : {}) };
    });
}

/** A member of a group todo, as the panel lists it under the group. */
export interface GroupMemberRow {
    /** As written in `comprised_of` (`<quest>/<id>` for another quest's). */
    ref: string;
    quest: string;
    id: string;
    title?: string;
    status?: string;
    /** The member exists (live, else archived / deleted). */
    found: boolean;
}

/** Where the group data of a list comes from (todoBlockingCascade.groupListInfo). */
export interface TodoGroupInfo {
    partOf(quest: string, id: string): string[];
    members(quest: string, comprisedOf: readonly string[]): GroupMemberRow[];
}

/**
 * The list with its todo groups (vscimpb126): each row's `part_of`, and each
 * group row's members. `questOf` names a row's quest (undefined: not a quest
 * todo, left as it is).
 */
export function withTodoGroups(items: readonly TodoListItem[], questOf: (item: TodoListItem) => string | undefined, info: TodoGroupInfo): TodoListItem[] {
    return items.map((item) => {
        const quest = questOf(item);
        if (!quest) { return item; }
        const partOf = info.partOf(quest, item.id);
        const members = item.comprised_of?.length ? info.members(quest, item.comprised_of) : undefined;
        return {
            ...item,
            ...(partOf.length ? { part_of: partOf } : {}),
            ...(members ? { group_members: members } : {}),
        };
    });
}

/** Title shown when a todo has none: the start of its description. */
const TITLE_FALLBACK_LENGTH = 60;

/**
 * The list row of `todo`, read from `sourceFile`. `id` replaces the todo's own
 * id where the list shows a composed one (session todos).
 */
export function todoListItem(todo: TodoListSource, sourceFile: string, id: string = todo.id, today: string = localDate(new Date())): TodoListItem {
    const row: TodoListItem = {
        id,
        title: todo.title ?? todo.description?.substring(0, TITLE_FALLBACK_LENGTH),
        status: todo.status,
        priority: todo.priority,
        tags: todo.tags,
        created: todo.created,
        updated: todo.updated,
        sourceFile,
    };
    if (todo.completed_date) { row.completed_date = todo.completed_date; }
    if (todo.due) { row.due = todo.due; }
    if (isTodoOverdue(todo, today)) { row.overdue = true; }
    if (todo.comprised_of?.length) { row.comprised_of = [...todo.comprised_of]; }
    if (todo.user_action === true) { row.user_action = true; }
    if (typeof todo.role === 'string' && todo.role.trim()) { row.role = todo.role.trim(); }
    if (typeof todo.profile === 'string' && todo.profile.trim()) { row.profile = todo.profile.trim(); }
    if (todo.guidelines && typeof todo.guidelines === 'object' && Object.keys(todo.guidelines).length) { row.guidelines = { ...todo.guidelines }; }
    if (todo.product) { row.product = todo.product; }
    if (todo.group_kind) { row.group_kind = todo.group_kind; }
    // A wrapper a process item filed around a todo (04_cex6): the *auto* badge, hidden by the panel's default filter.
    if (todo.generated === true) { row.generated = true; }
    if (todo.release) { row.release = todo.release; }
    if (Array.isArray(todo.phases) && todo.phases.length) { row.phases = todo.phases.map((p) => [...p]); }
    if (todo.ref) { row.ref = todo.ref; }
    if (Array.isArray(todo.processes) && todo.processes.length) { row.process_lines = todo.processes.map(processLine); }
    if (todo.blocking && todo.blocking.length) { row.blocking = todo.blocking; }
    if (todo.repeat && !repeatRuleError(todo.repeat)) {
        row.repeat = describeRepeat(todo.repeat);
        if (todo.repeat.rule === 'manual') { row.repeat_manual = true; }
    }
    if (todo.next_repeat) { row.next_repeat = todo.next_repeat; }
    const reminders: string[] = [];
    if (todo.remind && !remindRuleError(todo.remind)) {
        reminders.push(`${describeRemind(todo.remind)}${todo.next_remind ? ` — next ${todo.next_remind.replace('T', ' ')}` : ' — ended'}`);
    }
    for (const entry of todo.reminders ?? []) {
        if (!(entry.acknowledged ?? '').trim()) { reminders.push(describeReminderEntry(entry)); }
    }
    if (reminders.length) { row.reminders = reminders; }
    if (todo.status === 'decision-needed') {
        row.open_decisions = (todo.decisions ?? [])
            .filter((d) => !(typeof d?.decision === 'string' && d.decision.trim()))
            .map((d) => (typeof d?.summary === 'string' && d.summary.trim() ? d.summary.trim() : '(a decision)'));
    }
    return row;
}
