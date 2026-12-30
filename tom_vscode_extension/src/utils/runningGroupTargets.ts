/**
 * "Add into a running / queued group" (rmcfollow4): the groups a new todo can join, and where in a group todo it goes.
 *
 * - **The groups offered**: first those the quest's queue walks now or will walk — a `<prefix>*` walk (an id group)
 *   and a GROUP item (a group todo), unfinished — in the order they are queued: the default run first, then the other
 *   runs by name, each in the queue editor's order (`#1` first, utils/todoQueueMarks.ts); each marked running (its
 *   item sends) or queued, with its item's number and run. Then every other group todo of the quest, by title — not
 *   a release todo, a release phase todo or a candidates group, whose members are written by their own tools.
 * - **Where the todo goes**: in an id group, the group's next free number (handlers/todoPlacement.ts
 *   `placeInIdGroup`); in a group todo, its `comprised_of` — right after the member a running walk works on when it is
 *   to be done next, else at the end ({@link insertMember}); a group with `phases` gets it in that member's phase.
 *
 * Pure: no `fs`, no `vscode`.
 */

import { parseTodoWalk } from './queueStep3Utils';
import { queueDisplayNumbers, queueItemRun, type QueueItemForMarks } from './todoQueueMarks';
import { FINALIZER_INDEX, numberIn, todoIdPrefix } from './todoDestinationPicker';
import type { TodoPickItem } from './todoQueueTarget';

/** A group todo as the targets read it. */
export interface GroupTodoForTargets {
    id: string;
    title?: string;
    status?: string;
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML keys
    comprised_of?: string[];
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML keys
    group_kind?: string;
}

/** A queue item walking the group: its number in its run's list, its run, and whether it sends now. */
export interface TargetQueueItem {
    itemId: string;
    number: number;
    run: string;
    running: boolean;
}

/** A group a new todo can join. */
export type RunningGroupTarget =
    | { kind: 'prefix'; prefix: string; queue: TargetQueueItem }
    | { kind: 'groupTodo'; id: string; title?: string; members: number; queue?: TargetQueueItem };

/** Queue item statuses that are done: they walk nothing any more. */
const FINISHED = new Set(['sent', 'chat', 'chat-sent', 'error']);

/** Group kinds whose members only their own tools write. */
const OWN_TOOLS_KINDS = new Set(['release', 'release_phase', 'candidates']);

/**
 * The groups a new todo of `quest` can join: the queued ones in queue order, then the quest's other group todos.
 * `items` are the quest's queue items (finished ones are left out here); `todos` the quest's todos.
 */
export function runningGroupTargets(quest: string, items: readonly QueueItemForMarks[], todos: readonly GroupTodoForTargets[]): RunningGroupTarget[] {
    const groups = todos.filter((t) => t.status === 'group' && !OWN_TOOLS_KINDS.has(t.group_kind ?? ''));
    const byId = new Map(groups.map((g) => [g.id, g]));
    const numbers = queueDisplayNumbers(items);
    const runOrder = (run: string): string => (run === 'default' ? '' : run);
    const queued = items
        .filter((i) => !FINISHED.has(i.status))
        .map((i) => ({ item: i, run: queueItemRun(i), number: numbers.get(i.id) ?? 0 }))
        .sort((a, b) => runOrder(a.run).localeCompare(runOrder(b.run)) || a.number - b.number);
    const out: RunningGroupTarget[] = [];
    const seen = new Set<string>();
    for (const { item, run, number } of queued) {
        const walk = parseTodoWalk(item.repeatCount);
        if (!walk || walk.kind === 'todo') { continue; }
        const queue: TargetQueueItem = { itemId: item.id, number, run, running: item.status === 'sending' };
        if (walk.kind === 'prefix') {
            const key = `prefix:${walk.prefix}`;
            if (seen.has(key)) { continue; }
            seen.add(key);
            out.push({ kind: 'prefix', prefix: walk.prefix, queue });
            continue;
        }
        const group = walk.quest === quest ? byId.get(walk.id) : undefined;
        if (!group || seen.has(`group:${group.id}`)) { continue; }
        seen.add(`group:${group.id}`);
        out.push({ kind: 'groupTodo', id: group.id, ...(group.title ? { title: group.title } : {}), members: group.comprised_of?.length ?? 0, queue });
    }
    const others = groups.filter((g) => !seen.has(`group:${g.id}`))
        .sort((a, b) => String(a.title || a.id).localeCompare(String(b.title || b.id)));
    for (const g of others) { out.push({ kind: 'groupTodo', id: g.id, ...(g.title ? { title: g.title } : {}), members: g.comprised_of?.length ?? 0 }); }
    return out;
}

/** `running · #1 run default` or `queued · #3 run r2`. */
function queueText(q: TargetQueueItem): string {
    return `${q.running ? 'running' : 'queued'} · #${q.number} run ${q.run}`;
}

/**
 * The pick of the targets: "In the queue" (▶ running, ⏵ queued; in queue order) and "Group todos" under separators,
 * the first queued one preselected (else the first group todo).
 */
export function runningGroupPickItems(targets: readonly RunningGroupTarget[]): Array<TodoPickItem<RunningGroupTarget | undefined>> {
    const queued = targets.filter((t) => t.queue);
    const rest = targets.filter((t) => !t.queue);
    const item = (t: RunningGroupTarget): TodoPickItem<RunningGroupTarget | undefined> => {
        const icon = t.queue ? (t.queue.running ? '$(play-circle)' : '$(debug-continue)') : '$(folder-library)';
        if (t.kind === 'prefix') {
            return { label: `${icon} ${t.prefix}*`, description: `id group · ${queueText(t.queue)}`, value: t };
        }
        const members = `${t.members} member${t.members === 1 ? '' : 's'}`;
        return { label: `${icon} ${t.title || t.id}`, description: [t.id, members, ...(t.queue ? [queueText(t.queue)] : [])].join(' · '), value: t };
    };
    const items: Array<TodoPickItem<RunningGroupTarget | undefined>> = [];
    if (queued.length) {
        items.push({ label: 'In the queue', separator: true, value: undefined });
        items.push(...queued.map(item));
    }
    if (rest.length) {
        items.push({ label: 'Group todos', separator: true, value: undefined });
        items.push(...rest.map(item));
    }
    const first = items.findIndex((i) => !i.separator);
    return first < 0 ? items : items.map((i, k) => (k === first ? { ...i, active: true } : i));
}

/** The stem a new todo of a group todo is numbered in: the group's own id group, else `todo`. */
function stemOf(groupId: string): string {
    return todoIdPrefix(groupId) || 'todo';
}

/** A lower-case word slug of `title` for an id's tail (at most 40 characters, letters, digits and dashes). */
export function titleSlug(title: string): string {
    return title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9äñößü]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'todo';
}

/**
 * The id suggested for a new todo joining `target`: `<stem><next number>_<date code>-<slug of the title>` — the id
 * group's (or the group todo's own id group's) next free number below the finalizers among `ids` (the quest's ids).
 */
export function suggestedTodoId(target: RunningGroupTarget, title: string, dateCode: string, ids: readonly string[]): string {
    const stem = target.kind === 'prefix' ? target.prefix : stemOf(target.id);
    const next = Math.max(0, ...ids.map((id) => numberIn(id, stem) ?? 0).filter((n) => n < FINALIZER_INDEX)) + 1;
    return `${stem}${next}_${dateCode}-${titleSlug(title)}`;
}

/**
 * `comprised_of` (and `phases`) of a group todo with `id` inserted: right after `after` when it is a member, else at
 * the end; in the phase holding `after` when the group has phases (else none: a member no phase names is in the last).
 * A member already there is left where it is.
 */
export function insertMember(group: { comprisedOf: readonly string[]; phases?: readonly string[][] }, id: string, after?: string): { comprisedOf: string[]; phases?: string[][] } {
    const has = group.comprisedOf.includes(id);
    const insert = (list: readonly string[]): string[] => {
        if (list.includes(id)) { return [...list]; }
        const at = after !== undefined ? list.indexOf(after) : -1;
        return at < 0 ? [...list, id] : [...list.slice(0, at + 1), id, ...list.slice(at + 1)];
    };
    const comprisedOf = has ? [...group.comprisedOf] : insert(group.comprisedOf);
    if (!group.phases) { return { comprisedOf }; }
    const phases = group.phases.map((p) => (after !== undefined && p.includes(after) && !has ? insert(p) : [...p]));
    return { comprisedOf, phases };
}

/**
 * The queued walk that reaches todo `id` of `quest` by itself (rmcfollow8, Add and queue): a `<prefix>*` walk of its
 * id group, or a GROUP item over a group todo listing it in `comprised_of` — running or queued, in queue order. The
 * todo is then not queued a second time. Undefined: no walk takes it.
 */
export function walkTakingTodo(quest: string, id: string, items: readonly QueueItemForMarks[], todos: readonly GroupTodoForTargets[]): RunningGroupTarget | undefined {
    return runningGroupTargets(quest, items, todos).find((t) => {
        if (!t.queue) { return false; }
        if (t.kind === 'prefix') { return numberIn(id, t.prefix) !== undefined; }
        return (todos.find((g) => g.id === t.id)?.comprised_of ?? []).includes(id);
    });
}

/** `the walk of the id group wk*` / `the walk of the group todo g1 (Build work)`, for the result of Add and queue. */
export function walkName(t: RunningGroupTarget): string {
    const where = t.queue ? ` (${queueText(t.queue)})` : '';
    return t.kind === 'prefix' ? `the walk of the id group ${t.prefix}*${where}` : `the walk of the group todo ${t.id}${t.title ? ` "${t.title}"` : ''}${where}`;
}
