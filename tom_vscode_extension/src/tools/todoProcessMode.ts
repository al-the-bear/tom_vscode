/**
 * The todo mode of the process-state tools (collab_execution 04_cex4): a todo's process driven by a process item
 * (utils/processItem.ts), read and moved through tomAi_getProcessState, tomAi_getProcessStack, tomAi_setProcessState
 * and tomAi_resetProcess.
 *
 * - **Which process**: `todoId` (and `process` when the todo carries several); without it, inside a prompt of a
 *   process item or of a step's child, the item's own todo and process.
 * - **Reading** answers the levels, the `queuedBy` item and its status and hold.
 * - **Moving** a process its item drives is allowed only from a prompt of that item or of its child (the judge):
 *   `decide` takes a decision option, a change moves the running level. Without a driving item the todo's process is
 *   not moved here (refused `noProcessItem`).
 * - **Reset** on a driven process aborts its item: the entry goes back to where the item found it.
 */

import { processContextBlock, type ProcessChange, type ProcessDefinition, type ProcessState } from '../utils/processDefinition';
import { entryStack } from '../utils/processItem';
import type { TodoProcessEntry } from '../utils/todoReleaseModel';

/** A todo's process as the tools see it. */
export interface TodoProcessView {
    quest: string;
    todo: string;
    process: string;
    levels: ProcessState[];
    queuedBy?: string;
    item?: { id: string; status: string; hold?: string };
}

export interface TodoProcessModeDeps {
    /** The process item the calling prompt runs in or is a child of: its id, todo ref and process. */
    caller(): { itemId: string; processItem?: { id: string; todo: string; process: string } } | undefined;
    /** The todo `todo` (an id of the window's quest or `<quest>/<id>`) with its `processes` entries; undefined: unknown. */
    todo(todo: string): { quest: string; id: string; entries: TodoProcessEntry[] } | undefined;
    /** The queue item `id`: its status and hold. */
    item(id: string): { status: string; hold?: string } | undefined;
    definition(id: string): ProcessDefinition | undefined;
    setState(itemId: string, change: ProcessChange): { ok: true; state: ProcessState } | { ok: false; reason: string };
    decide(itemId: string, choice: string): { ok: true; position: string } | { ok: false; reason: string };
    abort(itemId: string): { ok: true; entry: string } | { ok: false; reason: string };
}

export interface TodoModeInput {
    todoId?: string;
    process?: string;
    run?: string;
}

type Failure = { ok: false; error: string; code: string };

/** The todo process the input names (or the caller's item works on); undefined: the run mode applies. */
export function resolveTodoProcess(deps: TodoProcessModeDeps | undefined, input: TodoModeInput): TodoProcessView | Failure | undefined {
    if (!deps) { return undefined; }
    let todoRef = input.todoId?.trim();
    let process = input.process?.trim();
    if (!todoRef) {
        if (input.run) { return undefined; }
        const own = deps.caller()?.processItem;
        if (!own) { return undefined; }
        todoRef = own.todo;
        process = process || own.process;
    }
    if (input.run) { return { ok: false, error: '`run` and `todoId` exclude each other: a todo\'s process is read by its todo', code: 'runAndTodo' }; }
    const todo = deps.todo(todoRef);
    if (!todo) { return { ok: false, error: `no todo "${todoRef}"`, code: 'unknownTodo' }; }
    const entries = todo.entries.filter((e) => !e.owner && (!process || e.process === process));
    if (!entries.length) { return { ok: false, error: `the todo ${todo.quest}/${todo.id} carries ${process ? `no process "${process}"` : 'no process'}`, code: 'noProcess' }; }
    if (entries.length > 1) { return { ok: false, error: `the todo ${todo.quest}/${todo.id} carries several processes (${entries.map((e) => e.process).join(', ')}): name one with \`process\``, code: 'processRequired' }; }
    const stack = entryStack(entries[0]);
    if (!stack) { return { ok: false, error: `the ${entries[0].process} entry of ${todo.quest}/${todo.id} holds no position`, code: 'noPosition' }; }
    const item = stack.queuedBy ? deps.item(stack.queuedBy) : undefined;
    return {
        quest: todo.quest, todo: todo.id, process: entries[0].process, levels: stack.levels,
        ...(stack.queuedBy ? { queuedBy: stack.queuedBy } : {}),
        ...(stack.queuedBy && item ? { item: { id: stack.queuedBy, status: item.status, ...(item.hold ? { hold: item.hold } : {}) } } : {}),
    };
}

const isFailure = (v: TodoProcessView | Failure): v is Failure => (v as Failure).ok === false;

/** tomAi_getProcessState in todo mode. */
export function getTodoProcessState(deps: TodoProcessModeDeps, view: TodoProcessView | Failure, level: number | undefined): Record<string, unknown> {
    if (isFailure(view)) { return view; }
    const count = view.levels.length;
    const index = level === undefined ? count - 1 : level < 0 ? count + level : level;
    if (index < 0 || index >= count) { return { ok: false, error: `no level ${level}: the stack has ${count}` }; }
    const state = view.levels[index];
    return {
        ok: true, quest: view.quest, todo: view.todo, process: view.process,
        level: index, levels: count, state,
        ...(view.queuedBy ? { queuedBy: view.queuedBy } : {}),
        ...(view.item ? { item: view.item } : {}),
        ...(index < count - 1 ? { waiting: 'this level waits at its step for the level above it' } : {}),
        context: processContextBlock(deps.definition(state.process) ?? null, state, ''),
    };
}

/** tomAi_getProcessStack in todo mode. */
export function getTodoProcessStack(view: TodoProcessView | Failure): Record<string, unknown> {
    if (isFailure(view)) { return view; }
    return {
        ok: true, quest: view.quest, todo: view.todo, process: view.process,
        ...(view.queuedBy ? { queuedBy: view.queuedBy } : {}),
        ...(view.item ? { item: view.item } : {}),
        levels: view.levels.map((l, i) => ({ level: i, process: l.process, phase: l.phase, step: l.step, substep: l.substep, completed: l.completed, ...(l.nested ? { nested: l.nested } : {}), ...(l.inputs ? { inputs: l.inputs } : {}) })),
    };
}

/** Why the caller may not move `view`'s process; undefined when it may. */
function moveRefusal(deps: TodoProcessModeDeps, view: TodoProcessView): Failure | undefined {
    if (!view.queuedBy || !view.item) {
        return { ok: false, error: `no process item drives ${view.process} on ${view.quest}/${view.todo}: it is moved by the item that runs it (tomAi_addQueueItem {process})`, code: 'noProcessItem' };
    }
    const caller = deps.caller();
    if (caller?.itemId !== view.queuedBy && caller?.processItem?.id !== view.queuedBy) {
        return { ok: false, error: `the process on ${view.quest}/${view.todo} is driven by the queue item ${view.queuedBy}: only a prompt of that item (or of its step's items) moves it`, code: 'queuedByAnother' };
    }
    return undefined;
}

/** tomAi_setProcessState in todo mode: `decide`, or a change of the running level. */
export function setTodoProcessState(deps: TodoProcessModeDeps, view: TodoProcessView | Failure, input: ProcessChange & { decide?: string; leaveOut?: string }): Record<string, unknown> {
    if (isFailure(view)) { return view; }
    const refused = moveRefusal(deps, view);
    if (refused) { return refused; }
    const { decide, leaveOut, ...change } = input;
    if (leaveOut !== undefined) { return { ok: false, error: '`leaveOut` is for a run\'s process; a process item\'s step is moved with a change or `decide`', code: 'notForProcessItem' }; }
    if (decide !== undefined) {
        const r = deps.decide(view.queuedBy!, decide);
        return r.ok ? { ok: true, todo: `${view.quest}/${view.todo}`, process: view.process, decided: decide, position: r.position } : { ok: false, error: r.reason, code: 'decisionRefused' };
    }
    const r = deps.setState(view.queuedBy!, change);
    return r.ok ? { ok: true, todo: `${view.quest}/${view.todo}`, process: view.process, state: r.state } : { ok: false, error: r.reason, code: 'changeRefused' };
}

/** tomAi_resetProcess in todo mode: a driven process's item is aborted. */
export function resetTodoProcess(deps: TodoProcessModeDeps, view: TodoProcessView | Failure): Record<string, unknown> {
    if (isFailure(view)) { return view; }
    if (!view.queuedBy || !view.item) {
        return { ok: false, error: `no process item drives ${view.process} on ${view.quest}/${view.todo}: nothing to abort`, code: 'noProcessItem' };
    }
    const r = deps.abort(view.queuedBy);
    return r.ok ? { ok: true, aborted: view.queuedBy, todo: `${view.quest}/${view.todo}`, process: view.process, entry: r.entry } : { ok: false, error: r.reason, code: 'abortRefused' };
}

/** The live deps: the queue manager, the todo manager, the calling queue item. */
export function liveTodoProcessModeDeps(): TodoProcessModeDeps | undefined {
    try {
        /* eslint-disable @typescript-eslint/no-require-imports */
        const queueModule = require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager');
        const { findTodoById, resolveTodoPointer } = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
        const { currentQueueItemId } = require('../services/userWaits') as typeof import('../services/userWaits');
        const wsPaths = (require('../utils/workspacePaths') as typeof import('../utils/workspacePaths')).WsPaths;
        const { liveProcessDefinitions } = require('../services/queuedProcessLive') as typeof import('../services/queuedProcessLive');
        /* eslint-enable @typescript-eslint/no-require-imports */
        const queue = queueModule.PromptQueueManager.instance;
        if (!queue) { return undefined; }
        const windowQuest = (): string => wsPaths.getWorkspaceQuestId() || '';
        return {
            caller: () => {
                const id = currentQueueItemId();
                if (!id) { return undefined; }
                const item = queue.getById(id);
                const owner = item?.process ? item : item?.processChild ? queue.getById(item.processChild.item) : undefined;
                return { itemId: id, ...(owner?.process ? { processItem: { id: owner.id, todo: owner.process.todo, process: owner.process.id } } : {}) };
            },
            todo: (ref) => {
                const slash = ref.indexOf('/');
                const [quest, id] = slash > 0 ? [ref.slice(0, slash), ref.slice(slash + 1)] : [windowQuest(), ref];
                const raw = findTodoById(quest, id);
                if (!raw) { return undefined; }
                const record = raw.ref ? resolveTodoPointer(quest, id) : { quest, item: raw };
                return record ? { quest: record.quest, id: record.item.id, entries: [...(record.item.processes ?? [])] } : undefined;
            },
            item: (id) => {
                const i = queue.getById(id);
                return i ? { status: i.status, ...(i.processHold ? { hold: `${i.processHold.kind}: ${i.processHold.text}` } : {}) } : undefined;
            },
            definition: (id) => liveProcessDefinitions().get(id),
            setState: (itemId, change) => queue.setProcessItemState(itemId, change),
            decide: (itemId, choice) => queue.decideProcessItem(itemId, choice),
            abort: (itemId) => queue.abortProcessItem(itemId),
        };
    } catch {
        return undefined;
    }
}
