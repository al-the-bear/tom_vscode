/**
 * The field placeholders of a todo context (collab_execution part process-inputs, 04_cex2): `${todo-<field>}`,
 * `${todogroup-<field>}`, `${release-<field>}` and `${issue-<field>}`, resolved at expansion time from the records as
 * last read, and the two run placeholders `${release-version}` / `${release-folder}`.
 *
 * - **The context** a caller passes ({@link TodoContext}): the todo a prompt works on (a pointer's record is the
 *   current one, wherever it lives), the group it walks, the release todo in the chain (the nearest group with
 *   `group_kind: release` up the chain, through pointers — {@link releaseInChain}), the issue item (the todo's
 *   `issue`), and the release run's version and folder. A group or release todo of another quest is never in it.
 * - **The field**: a todo key as written, nested keys with dots (`${todo-scope.projects}`), plus `-id`, `-quest` and
 *   `-yaml` (the whole record). A scalar as text, a list or map as YAML, a missing field — or no context — as ''.
 * - **Ambient**: the queue builds a stage's prompt inside {@link runWithTodoContext}; the variable resolver reads
 *   {@link currentTodoContext} (utils/variableResolver.ts resolveDynamicKey), so every expansion pass — the prompt,
 *   its template, an input template — sees the same context.
 *
 * Pure apart from the async context.
 */

import { AsyncLocalStorage } from 'async_hooks';
import * as YAML from 'yaml';

import { pseudoVariables } from './pseudoWrappers';
import { qualifyMember, todoRef, type LocatedTodo, type TodoResolver } from './todoResolver';

/** A record of the context, with the quest it lives in. */
export interface TodoContextRecord {
    quest: string;
    record: Record<string, unknown>;
}

export interface TodoContext {
    /** The todo the prompt works on (`${todo-…}`); its `issue` is `${issue-…}`. */
    todo?: TodoContextRecord;
    /** The group being walked (`${todogroup-…}`). */
    group?: TodoContextRecord;
    /** The release todo in the chain (`${release-…}`). */
    release?: TodoContextRecord;
    /** The release run's variables (`${release-version}`, `${release-folder}`); unset outside a release run. */
    releaseRun?: { version?: string; folder?: string };
}

/** The prefixes, each with what it reads. */
export const TODO_FIELD_PREFIXES = ['todogroup', 'todo', 'release', 'issue'] as const;

/** A value as the placeholder writes it: a scalar as text, a list or map as YAML, nothing as ''. */
export function fieldText(value: unknown): string {
    if (value === undefined || value === null) { return ''; }
    if (typeof value === 'object') { return YAML.stringify(value, { lineWidth: 0 }).trimEnd(); }
    return String(value);
}

/** The value at a dotted path of `record` (`scope.projects`); undefined when any step is missing. */
export function fieldAt(record: Record<string, unknown>, dotted: string): unknown {
    let node: unknown = record;
    for (const part of dotted.split('.')) {
        if (!node || typeof node !== 'object' || Array.isArray(node)) { return undefined; }
        node = (node as Record<string, unknown>)[part];
    }
    return node;
}

/** A field of a context record: `id`, `quest`, `yaml` or a (dotted) todo key. */
function recordField(entry: TodoContextRecord | undefined, field: string): string {
    if (!entry) { return ''; }
    if (field === 'quest') { return entry.quest; }
    if (field === 'yaml') { return fieldText(entry.record); }
    return fieldText(fieldAt(entry.record, field));
}

/**
 * The value of placeholder `key` in `ctx`, or undefined when `key` is no field placeholder (the resolver goes on). A
 * field placeholder outside a context, or naming a missing field, is ''.
 */
export function resolveTodoFieldKey(key: string, ctx: TodoContext | undefined): string | undefined {
    if (key === 'release-version') { return ctx?.releaseRun?.version ?? ''; }
    if (key === 'release-folder') { return ctx?.releaseRun?.folder ?? ''; }
    // The group a process runs on (04_cex6): whether it is a generated wrapper, how many todos it holds. The walked
    // group, else the todo itself when it is a group (a process item's level runs on its group as its todo).
    if (key === 'todogroup-pseudo' || key === 'todogroup-todo-count') {
        const group = ctx?.group?.record ?? (ctx?.todo?.record.status === 'group' ? ctx.todo.record : undefined);
        if (!group) { return ''; }
        const vars = pseudoVariables({ generated: group.generated === true, comprisedOf: Array.isArray(group.comprised_of) ? group.comprised_of.map(String) : [] });
        return vars[key];
    }
    const dash = key.indexOf('-');
    if (dash <= 0) { return undefined; }
    const prefix = key.slice(0, dash);
    const field = key.slice(dash + 1);
    if (!field || !(TODO_FIELD_PREFIXES as readonly string[]).includes(prefix)) { return undefined; }
    switch (prefix) {
        case 'todo': return recordField(ctx?.todo, field);
        case 'todogroup': return recordField(ctx?.group, field);
        case 'release': return recordField(ctx?.release, field);
        case 'issue': {
            const issue = ctx?.todo ? fieldAt(ctx.todo.record, 'issue') : undefined;
            if (!issue || typeof issue !== 'object' || Array.isArray(issue)) { return ''; }
            return recordField({ quest: ctx!.todo!.quest, record: issue as Record<string, unknown> }, field);
        }
    }
    return undefined;
}

const membersOf = (t: LocatedTodo): string[] => [
    ...(Array.isArray(t.entry.comprised_of) ? (t.entry.comprised_of as unknown[]).map(String) : []),
    ...(Array.isArray(t.entry.phases) ? (t.entry.phases as unknown[]).flatMap((p) => (Array.isArray(p) ? p.map(String) : [])) : []),
];

/**
 * The release todo in the chain of `quest`/`id`: the nearest group with `group_kind: release` up the chain — the
 * groups (in any quest) whose members, resolved through pointers, contain the record, then theirs, nearest first.
 * The record itself counts when it is a release todo. Undefined when there is none.
 */
export function releaseInChain(resolver: TodoResolver, quests: readonly string[], quest: string, id: string): LocatedTodo | undefined {
    const start = resolver.resolve(quest, id).record;
    if (!start) { return undefined; }
    if (start.entry.group_kind === 'release') { return start; }
    // Parents by record: every live group of every quest, its members resolved.
    const parents = new Map<string, LocatedTodo[]>();
    for (const q of quests) {
        for (const g of resolver.liveEntries(q)) {
            if (typeof g.entry.ref === 'string') { continue; }
            for (const m of membersOf(g)) {
                const r = resolver.resolve(...qualifyMember(m, g.quest)).record;
                if (!r) { continue; }
                const list = parents.get(todoRef(r)) ?? [];
                if (!list.includes(g)) { list.push(g); }
                parents.set(todoRef(r), list);
            }
        }
    }
    const seen = new Set<string>([todoRef(start)]);
    let level = [start];
    while (level.length) {
        const next: LocatedTodo[] = [];
        for (const node of level) {
            for (const parent of parents.get(todoRef(node)) ?? []) {
                if (seen.has(todoRef(parent))) { continue; }
                if (parent.entry.group_kind === 'release') { return parent; }
                seen.add(todoRef(parent));
                next.push(parent);
            }
        }
        level = next;
    }
    return undefined;
}

/** What a stage of a queue item works on, as the context builder reads it. */
export interface TodoContextSource {
    /** The quest the item works in (the window's). */
    quest: string;
    /** The todo the stage runs (a pointer's id in `quest`), if any. */
    todoId?: string;
    /** The group a GROUP walk walks, if any. */
    groupId?: string;
    /** The release run's variables, when the item runs in a release run. */
    releaseRun?: { version?: string; folder?: string };
}

/**
 * The todo context of a stage: the todo (its record, through a pointer), the group, the release todo in the chain of
 * the group (else of the todo) — a group or release todo of another quest left out —, the release run's variables.
 */
export function buildTodoContext(resolver: TodoResolver, quests: readonly string[], src: TodoContextSource): TodoContext {
    const ctx: TodoContext = {};
    if (src.todoId) {
        const record = resolver.resolve(src.quest, src.todoId).record;
        if (record) { ctx.todo = { quest: record.quest, record: record.entry }; }
    }
    if (src.groupId) {
        const group = resolver.resolve(src.quest, src.groupId).record;
        if (group && group.quest === src.quest) { ctx.group = { quest: group.quest, record: group.entry }; }
    }
    const from = src.groupId ?? src.todoId;
    if (from) {
        const release = releaseInChain(resolver, quests, src.quest, from);
        if (release && release.quest === src.quest) { ctx.release = { quest: release.quest, record: release.entry }; }
    }
    if (src.releaseRun) { ctx.releaseRun = { ...src.releaseRun }; }
    return ctx;
}

const ambient = new AsyncLocalStorage<() => TodoContext | undefined>();

/** Run `fn` with the todo context `ctx` (or a function computing it on first use, once) for every expansion inside. */
export function runWithTodoContext<T>(ctx: TodoContext | (() => TodoContext | undefined) | undefined, fn: () => T): T {
    let cached: { value: TodoContext | undefined } | undefined;
    const get = typeof ctx === 'function'
        ? () => (cached ??= { value: (ctx as () => TodoContext | undefined)() }).value
        : () => ctx;
    return ambient.run(get, fn);
}

/** The todo context of the expansion running now, if any. */
export function currentTodoContext(): TodoContext | undefined {
    return ambient.getStore()?.();
}
