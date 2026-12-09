/**
 * The Prompt Queue editor's **+ Process** (collab_execution 04_cex5): queue a process item — a process, the todo it
 * runs on, the lane — staged at the end of that lane.
 *
 * - **The process**: the queued processes (todo-execution of input todo / group / release-todo, queued-prompt
 *   execution), picked by name.
 * - **The todo**: the quest's todos the process fits (utils/processItem.ts todoInputKind): a todo process takes plain
 *   todos, a group process groups, a release-todo process release phase todos; a prompt process any todo, and then
 *   asks for its input text.
 * - **The lane**: the tab's run, except `default`, which runs no process: then a lane is picked among the others.
 * - **The warning**: a process queued into a run that follows another process asks first (**Queue anyway** /
 *   **Cancel**, utils/manualQueueWarning.ts via services/manualQueueGuard.ts).
 *
 * The flow's decisions are here, its pickers and the queue behind {@link ProcessAddDeps}.
 */

import { inputKindOf, type ProcessDefinition } from '../utils/processDefinition';
import { processItemRefusal, todoInputKind, type ProcessItemTodo, type QueuedProcess } from '../utils/processItem';
import { DEFAULT_RUN, normalizeRun } from '../utils/processRuns';

export interface ProcessAddDeps {
    /** The valid process definitions. */
    processes(): ProcessDefinition[];
    /** The window quest's live todos. */
    todos(): Array<ProcessItemTodo & { title?: string }>;
    /** The quest's lanes (runs). */
    runs(): string[];
    pick<T>(items: Array<{ label: string; description?: string; value: T }>, placeholder: string): Promise<T | undefined>;
    input(prompt: string): Promise<string | undefined>;
    /** Queue anyway (true) or cancel, when queuing `process` into `run` gets a warning; true without a warning. */
    confirm(run: string, process: string): Promise<boolean>;
    enqueue(process: QueuedProcess, run: string): Promise<{ id: string }>;
}

/** The processes the queue runs. */
export function queuedProcesses(defs: readonly ProcessDefinition[]): ProcessDefinition[] {
    return defs.filter((d) => {
        const categories = d.categories ?? [];
        const kind = inputKindOf(d);
        return (categories.includes('todo-execution') && ['todo', 'group', 'release-todo'].includes(kind))
            || (categories.includes('queued-prompt-execution') && (kind === 'prompt' || kind === 'issue'));
    });
}

/** The todos `def` fits. */
export function fittingTodos<T extends ProcessItemTodo>(def: ProcessDefinition, todos: readonly T[]): T[] {
    const kind = inputKindOf(def);
    const open = todos.filter((t) => t.status !== 'completed' && t.status !== 'cancelled');
    if (kind === 'prompt' || kind === 'issue') { return open; }
    return open.filter((t) => todoInputKind(t) === kind);
}

/** + Process: answers the queued item's id, or why nothing was queued. */
export async function addProcessItemFlow(deps: ProcessAddDeps, tabRun: string): Promise<{ id: string } | { cancelled: string }> {
    const processes = queuedProcesses(deps.processes());
    if (!processes.length) { return { cancelled: 'no process the queue runs (todo-execution or queued-prompt-execution) under _ai/processes/' }; }
    const def = await deps.pick(processes.map((d) => ({ label: d.name || d.id, description: `${d.id} — works on ${inputKindOf(d)}`, value: d })), 'The process to run');
    if (!def) { return { cancelled: 'no process picked' }; }
    const todos = fittingTodos(def, deps.todos());
    if (!todos.length) { return { cancelled: `no open todo the process ${def.id} fits (it works on ${inputKindOf(def)})` }; }
    const todo = await deps.pick(todos.map((t) => ({ label: t.id, description: t.title ?? '', value: t })), `The todo ${def.id} runs on`);
    if (!todo) { return { cancelled: 'no todo picked' }; }
    let input: QueuedProcess['input'];
    if (inputKindOf(def) === 'prompt') {
        const text = await deps.input(`What ${def.name || def.id} works on (its input)`);
        if (text === undefined) { return { cancelled: 'no input given' }; }
        if (text.trim()) { input = { kind: 'prompt', text: text.trim() }; }
    }
    let run = normalizeRun(tabRun);
    if (run === DEFAULT_RUN) {
        const others = deps.runs().map(normalizeRun).filter((r) => r !== DEFAULT_RUN);
        if (!others.length) { return { cancelled: 'the lane "default" runs no process and the quest has no other lane: create one in the PROCESS view\'s Runs list' }; }
        const picked = await deps.pick(others.map((r) => ({ label: r, value: r })), 'The lane — "default" runs no process');
        if (!picked) { return { cancelled: 'no lane picked' }; }
        run = picked;
    }
    const process: QueuedProcess = { id: def.id, todo: todo.id, ...(input ? { input } : {}) };
    const refusal = processItemRefusal({ run, process, def, todo });
    if (refusal) { return { cancelled: refusal }; }
    if (!(await deps.confirm(run, def.id))) { return { cancelled: 'cancelled at the warning' }; }
    return deps.enqueue(process, run);
}
