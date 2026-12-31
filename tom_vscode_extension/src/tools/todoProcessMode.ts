/**
 * The process tools' one mode (collab_execution 04_cex4, release_cycles 02b_rcy1c): every process runs on a todo, and
 * tomAi_getProcessState, tomAi_setProcessState, tomAi_getProcessStack, tomAi_resetProcess, tomAi_suggestSubprocess,
 * tomAi_listSubprocessCandidates and tomAi_getSubprocessRuns read and move a todo's process.
 *
 * - **Which process** ({@link resolveTodoProcess}): `questId` and `todoId` (and `process` when the todo carries
 *   several); without `todoId`, inside a queue item, the item's todo — a process item's, or the todo a Proceed's
 *   prompt runs for; outside one, the quest's one todo with a process in progress, else refused `todoRequired` with
 *   the candidates. A `run` is a lane, not a process: refused `runIsLane`, naming the todos in it.
 * - **A process a process item drives** (its entry's `queuedBy`): reading answers the levels, the item and its status
 *   and hold; moving is allowed only from a prompt of that item or of its child (the judge) — `decide` takes a
 *   decision option, a change moves the running level; a reset aborts the item (the entry goes back to where the item
 *   found it).
 * - **Any other** is read and moved through the process state store on that todo (`withTodoProcess`), as the PROCESS
 *   view moves it.
 */

import { processContextBlock, type ProcessChange, type ProcessDefinition, type ProcessState } from '../utils/processDefinition';
import { entryStack } from '../utils/processItem';
import { normalizeRun } from '../utils/processRuns';
import type { ProcessMover } from '../utils/processItem';
import type { TodoProcessEntry } from '../utils/todoReleaseModel';

/** A todo's process as the tools see it. */
export interface TodoProcessView {
    quest: string;
    todo: string;
    process: string;
    owner?: string;
    /** The lane its items go to. */
    run: string;
    levels: ProcessState[];
    queuedBy?: string;
    item?: { id: string; status: string; hold?: string };
}

/** A todo process in progress, as `todoRequired` and `runIsLane` list it. */
export interface TodoProcessCandidate {
    todoId: string;
    process: string;
    owner?: string;
    run: string;
    position: string;
}

export interface TodoProcessModeDeps {
    /**
     * The queue item the calling prompt runs in: its id, the process item it is (or is a child of) with its todo ref
     * and process, and the todo process a Proceed's prompt runs for (`processRun`).
     */
    caller(): { itemId: string; processItem?: { id: string; todo: string; process: string }; processRun?: { quest: string; todoId?: string; process?: string; owner?: string } } | undefined;
    /** The window's quest. */
    windowQuest(): string;
    /** The quest's todo processes in progress (a process with prompts, not completed). */
    inProgress(quest: string): TodoProcessCandidate[];
    /** The todo `todo` (an id of `quest`, default the window's, or `<quest>/<id>`) with its `processes` entries; undefined: unknown. */
    todo(todo: string, quest?: string): { quest: string; id: string; entries: TodoProcessEntry[] } | undefined;
    /** The queue item `id`: its status and hold. */
    item(id: string): { status: string; hold?: string } | undefined;
    definition(id: string): ProcessDefinition | undefined;
    setState(itemId: string, change: ProcessChange): { ok: true; state: ProcessState } | { ok: false; reason: string };
    decide(itemId: string, choice: string): { ok: true; position: string } | { ok: false; reason: string };
    abort(itemId: string): { ok: true; entry: string } | { ok: false; reason: string };
}

export interface TodoModeInput {
    questId?: string;
    todoId?: string;
    process?: string;
    /** Refused (`runIsLane`): a run is a lane, its todos' processes are named by their todo. */
    run?: string;
}

export type TodoModeFailure = { ok: false; error: string; code: string; todos?: TodoProcessCandidate[] };
type Failure = TodoModeFailure;

/** A candidate in words: `<todo> (<process> at <position>, lane <run>)`. */
function candidateText(c: TodoProcessCandidate): string {
    return `${c.todoId} (${c.process}${c.owner ? ` of ${c.owner}` : ''}${c.position ? ` at ${c.position}` : ''}, lane ${c.run})`;
}

/**
 * The todo process a call works on: `todoId` (and `process`), else the calling item's todo process, else the quest's
 * only one in progress. Refused: `runIsLane`, `todoRequired`, `unknownTodo`, `noProcess`, `processRequired`,
 * `noPosition`.
 */
export function resolveTodoProcess(deps: TodoProcessModeDeps | undefined, input: TodoModeInput): TodoProcessView | Failure {
    if (!deps) { return { ok: false, error: 'todo processes are not available here', code: 'unavailable' }; }
    const quest = input.questId?.trim() || deps.windowQuest();
    if (input.run !== undefined && String(input.run).trim() !== '') {
        const lane = normalizeRun(String(input.run));
        const todos = deps.inProgress(quest).filter((c) => c.run === lane);
        return {
            ok: false, code: 'runIsLane', todos,
            error: `\`run\` names a lane, not a process: a process runs on a todo — name it with \`todoId\`. ${todos.length ? `The todos whose processes run in lane ${lane}: ${todos.map(candidateText).join('; ')}` : `No todo's process runs in lane ${lane}`}.`,
        };
    }
    let todoRef = input.todoId?.trim();
    let process = input.process?.trim();
    let owner: string | undefined;
    if (!todoRef) {
        const caller = deps.caller();
        const own = caller?.processItem;
        const run = caller?.processRun;
        if (own) {
            todoRef = own.todo;
            process = process || own.process;
        } else if (run?.todoId && run.quest === quest) {
            todoRef = run.todoId;
            process = process || run.process;
            owner = run.owner;
        } else {
            const open = deps.inProgress(quest);
            if (open.length !== 1) {
                return {
                    ok: false, code: 'todoRequired', todos: open,
                    error: open.length
                        ? `name the todo with \`todoId\`: the quest ${quest} has ${open.length} todos with a process in progress — ${open.map(candidateText).join('; ')}`
                        : `the quest ${quest} has no todo with a process in progress: start one with tomAi_startProcess {todoId, process}`,
                };
            }
            todoRef = open[0].todoId;
            process = process || open[0].process;
            owner = open[0].owner;
        }
    }
    const todo = deps.todo(todoRef, quest);
    if (!todo) { return { ok: false, error: `no todo "${todoRef}"`, code: 'unknownTodo' }; }
    const entries = todo.entries.filter((e) => e.position !== undefined && (e.owner || undefined) === (owner || undefined) && (!process || e.process === process));
    if (!entries.length) { return { ok: false, error: `the todo ${todo.quest}/${todo.id} carries ${process ? `no process "${process}"` : 'no process'}`, code: 'noProcess' }; }
    if (entries.length > 1) { return { ok: false, error: `the todo ${todo.quest}/${todo.id} carries several processes (${entries.map((e) => e.process).join(', ')}): name one with \`process\``, code: 'processRequired' }; }
    const stack = entryStack(entries[0]);
    if (!stack) { return { ok: false, error: `the ${entries[0].process} entry of ${todo.quest}/${todo.id} holds no position`, code: 'noPosition' }; }
    const item = stack.queuedBy ? deps.item(stack.queuedBy) : undefined;
    return {
        quest: todo.quest, todo: todo.id, process: entries[0].process, ...(entries[0].owner ? { owner: entries[0].owner } : {}),
        run: normalizeRun(entries[0].run), levels: stack.levels,
        ...(stack.queuedBy ? { queuedBy: stack.queuedBy } : {}),
        ...(stack.queuedBy && item ? { item: { id: stack.queuedBy, status: item.status, ...(item.hold ? { hold: item.hold } : {}) } } : {}),
    };
}

export const isFailure = (v: TodoProcessView | Failure): v is Failure => (v as Failure).ok === false;

/** The view's todo process as the store's key. */
export function viewKey(v: TodoProcessView): { quest: string; todoId: string; process: string; owner?: string } {
    return { quest: v.quest, todoId: v.todo, process: v.process, ...(v.owner ? { owner: v.owner } : {}) };
}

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
    if (leaveOut !== undefined) { return { ok: false, error: '`leaveOut` is for a process Proceed runs; a process item\'s step is moved with a change or `decide`', code: 'notForProcessItem' }; }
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
        const { findTodoById, resolveTodoPointer, todoProcessEntriesOf } = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
        const { listTodoProcesses } = require('../managers/todoProcessPositions') as typeof import('../managers/todoProcessPositions');
        const { currentProcessRun } = require('../services/processRunContext') as typeof import('../services/processRunContext');
        const { positionText } = require('../utils/processActionPrompt') as typeof import('../utils/processActionPrompt');
        const { currentQueueItemId } = require('../services/userWaits') as typeof import('../services/userWaits');
        const wsPaths = (require('../utils/workspacePaths') as typeof import('../utils/workspacePaths')).WsPaths;
        const { liveProcessDefinitions } = require('../services/queuedProcessLive') as typeof import('../services/queuedProcessLive');
        /* eslint-enable @typescript-eslint/no-require-imports */
        let queue: import('../managers/promptQueueManager').PromptQueueManager | undefined;
        try { queue = queueModule.PromptQueueManager.instance; } catch { queue = undefined; }
        const windowQuest = (): string => wsPaths.getWorkspaceQuestId() || '';
        const definitions = (): Map<string, ProcessDefinition> => liveProcessDefinitions();
        // Who moves a queued process from a tool call (05_cex4): the judge item of its gate or decision, else an agent's turn.
        const moverOf = (itemId: string): ProcessMover => {
            const caller = currentQueueItemId();
            const judge = queue?.getById(itemId)?.processProgress?.judge;
            // The decision's deputy (07_cex4): the judge, the coordinator or the quest keeper, as recorded.
            return caller && judge?.item === caller ? (judge.deputy ?? 'judge') : 'agent';
        };
        return {
            caller: () => {
                const id = currentQueueItemId();
                const sending = currentProcessRun();
                const processRun = sending ? { quest: sending.quest, ...(sending.todoId ? { todoId: sending.todoId } : {}), ...(sending.process ? { process: sending.process } : {}), ...(sending.owner ? { owner: sending.owner } : {}) } : undefined;
                if (!id) { return processRun ? { itemId: '', processRun } : undefined; }
                const item = queue?.getById(id);
                const owner = item?.process ? item : item?.processChild ? queue?.getById(item.processChild.item) : undefined;
                const run = processRun ?? (item?.processRun ? { quest: item.processRun.quest, todoId: item.processRun.todoId, process: item.processRun.process, owner: item.processRun.owner } : undefined);
                return { itemId: id, ...(owner?.process ? { processItem: { id: owner.id, todo: owner.process.todo, process: owner.process.id } } : {}), ...(run ? { processRun: run } : {}) };
            },
            windowQuest,
            inProgress: (quest) => {
                const defs = definitions();
                return listTodoProcesses(quest).filter((r) => r.levels[0]?.completed !== true).map((r) => {
                    const top = r.levels[r.levels.length - 1];
                    const def = defs.get(top.process);
                    return { todoId: r.todoId, process: r.process, ...(r.owner ? { owner: r.owner } : {}), run: r.run, position: def ? positionText(def, top) : [top.phase, top.step].filter(Boolean).join(' › ') };
                });
            },
            todo: (ref, inQuest) => {
                const slash = ref.indexOf('/');
                const [quest, id] = slash > 0 ? [ref.slice(0, slash), ref.slice(slash + 1)] : [inQuest || windowQuest(), ref];
                const raw = findTodoById(quest, id);
                if (!raw) { return undefined; }
                const record = raw.ref ? resolveTodoPointer(quest, id) : { quest, todo: raw };
                return record ? { quest: record.quest, id: record.todo.id, entries: todoProcessEntriesOf(record.todo) } : undefined;
            },
            item: (id) => {
                const i = queue?.getById(id);
                return i ? { status: i.status, ...(i.processHold ? { hold: `${i.processHold.kind}: ${i.processHold.text}` } : {}) } : undefined;
            },
            definition: (id) => liveProcessDefinitions().get(id),
            setState: (itemId, change) => queue ? queue.setProcessItemState(itemId, change, moverOf(itemId)) : { ok: false, reason: 'the queue is not running' },
            decide: (itemId, choice) => queue ? queue.decideProcessItem(itemId, choice, moverOf(itemId)) : { ok: false, reason: 'the queue is not running' },
            abort: (itemId) => queue ? queue.abortProcessItem(itemId) : { ok: false, reason: 'the queue is not running' },
        };
    } catch {
        return undefined;
    }
}
