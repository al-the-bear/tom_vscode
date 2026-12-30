/**
 * "Add into a running / queued group" (rmcfollow4): a new todo filed straight into a group the queue walks or will
 * walk, at the desk (the todo panel's toolbar) and on the phone (the remote Todos page, the one way to create a todo
 * there). The steps, every one through `port` when given (a page host's pickers), else VS Code's:
 *
 * 1. **The group** — the groups the quest's queue walks, in queue order, marked running or queued with their item's
 *    number and run, then the quest's other group todos (utils/runningGroupTargets.ts).
 * 2. **The title**, 3. **the description** (empty: the title), 4. **the id** — the group's next free number with a
 *    fresh date code and the title's slug prefilled, checked as every Add todo checks it (handlers/todoAddFlow.ts).
 * 5. **The place** — only for a group todo whose walk runs one of its members now: right after that member (next,
 *    preselected) or at the end. Otherwise an id group gives the next free number and a group todo the end.
 *
 * Nothing is written before every step is answered. Then the todo is created (`not-started`, priority medium) through
 * tomAi_createQuestTodo's own create and placed (handlers/todoPlacement.ts).
 */

import * as questTodo from '../managers/questTodoManager';
import type { PickerPort } from '../utils/pageHost';
import type { QueueItemForMarks } from '../utils/todoQueueMarks';
import { runningGroupPickItems, runningGroupTargets, suggestedTodoId, type RunningGroupTarget } from '../utils/runningGroupTargets';
import { askTodoId, createAs, type AddTodoResult } from './todoAddFlow';
import { askText, joinGroupTodoAt, placeInIdGroup } from './todoPlacement';
import { pickQueueTargetItem } from './queueTargetPicker';

/** What the flow reads of the queue (injected for the tests). */
export interface AddIntoGroupPorts {
    /** The quest's queue items: its window's live queue, else its queue entry files. */
    queueItems(quest: string): QueueItemForMarks[];
    /** The member a sending GROUP item over `groupId` works on now; undefined when none is known. */
    runningMember(quest: string, groupId: string): string | undefined;
    /** The date code of a fresh id (tomAi_generateIdPrefix). */
    dateCode(): string;
}

/** A group's name in the texts: `the id group <p>*` or `the group todo <id>`. */
function targetName(t: RunningGroupTarget): string {
    return t.kind === 'prefix' ? `the id group ${t.prefix}*` : `the group todo ${t.id}`;
}

/** Add a new todo into a group of `quest` the queue walks (or any of its group todos). Cancelled at any step: nothing written. */
export async function addTodoIntoRunningGroup(quest: string, ports: AddIntoGroupPorts, port?: PickerPort): Promise<AddTodoResult> {
    const todos = questTodo.readAllTodos(quest);
    const targets = runningGroupTargets(quest, ports.queueItems(quest), todos);
    if (!targets.length) { return { ok: false, error: `Quest ${quest} has no group todo, and its queue walks no group: add the todo with Add.` }; }
    const title = `Add into a running or queued group of ${quest}`;
    const target = await pickQueueTargetItem(runningGroupPickItems(targets), `${title} — the group`, 'In the queue first (running, then queued, in queue order), then the quest\'s group todos', port);
    if (!target) { return { ok: false, cancelled: true }; }
    const todoTitle = await askText({
        title: `${title} — the title`,
        prompt: `A todo of ${targetName(target)}: what it is about, in a few words.`,
        validate: (v) => (v.trim() ? undefined : 'Enter a title.'),
    }, port);
    if (!todoTitle?.trim()) { return { ok: false, cancelled: true }; }
    const description = await askText({
        title: `${title} — the description`,
        prompt: 'What to do, and when it is done (DONE WHEN …). Empty: the title.',
        validate: () => undefined,
    }, port);
    if (description === undefined) { return { ok: false, cancelled: true }; }
    const ids = questTodo.readAllTodosShared(quest, questTodo.ALL_TODO_FILES).map((t) => t.id);
    const id = await askTodoId(quest, suggestedTodoId(target, todoTitle.trim(), ports.dateCode(), ids), undefined, undefined, port, `${title} — its id`);
    if (!id) { return { ok: false, cancelled: true }; }
    // A group todo whose walk works on one of its members now: next after it, or at the end.
    let after: string | undefined;
    if (target.kind === 'groupTodo') {
        const running = ports.runningMember(quest, target.id);
        const members = todos.find((t) => t.id === target.id)?.comprised_of ?? [];
        if (running && members.includes(running)) {
            const place = await pickQueueTargetItem<'next' | 'end'>([
                { label: `$(debug-step-over) Next — right after ${running}`, description: 'the member the walk runs now: the walk reaches it next', value: 'next', active: true },
                { label: '$(list-ordered) At the end of the group', description: 'after every member listed now', value: 'end' },
            ], `${title} — its place in ${target.id}`, 'Where in the group\'s members it goes', port);
            if (!place) { return { ok: false, cancelled: true }; }
            if (place === 'next') { after = running; }
        }
    }
    const record = { id, title: todoTitle.trim(), description: description.trim() || todoTitle.trim(), status: 'not-started', priority: 'medium' };
    const created = await createAs({ quest, todo: record }, record, true);
    if (!created.ok) { return created; }
    const warning = created.warning ? { warning: created.warning } : {};
    if (target.kind === 'prefix') {
        // Created a moment ago: its first id keeps no rename stub.
        const r = placeInIdGroup(quest, [id], target.prefix, { fresh: true });
        const moved = r.moved.find((m) => m.from === id);
        if (r.error || !moved) { return { ok: false, error: `Filed as ${id}, but not numbered into ${target.prefix}*: ${r.error ?? r.failed.join('; ')}` }; }
        return { ok: true, todoId: moved.to, quest, where: `in the id group ${target.prefix}* (${target.queue.running ? 'running' : 'queued'}, #${target.queue.number} run ${target.queue.run})`, ...warning };
    }
    const error = joinGroupTodoAt(quest, target.id, id, after);
    if (error) { return { ok: false, error: `Filed as ${id}, but not added to the group todo ${target.id}: ${error}` }; }
    return { ok: true, todoId: id, quest, where: `a member of the group todo ${target.id}${after ? `, right after ${after}` : ''}`, ...warning };
}
