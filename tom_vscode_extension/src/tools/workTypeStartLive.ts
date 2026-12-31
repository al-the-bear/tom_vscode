/**
 * The live ports of the work type applied at an item's start (services/workTypeStart.ts, collab_execution 05_cex3):
 * the settings and processes as tomAi_getWorkType reads them (tools/work-type-tools.ts), the todos through the todo
 * manager, the prompt todos in the session todo lists of the quest (utils/promptTodos.ts). The tools module is
 * required lazily: it reaches back into the prompt queue.
 */

/* eslint-disable @typescript-eslint/naming-convention -- `work_type`: the todo schema's YAML key */

/* eslint-disable @typescript-eslint/no-require-imports -- loaded lazily: see the module comment */

import { createPromptTodo, erasePromptTodo, findPromptTodo, isPromptTodoId, promptTodoId } from '../utils/promptTodos';
import { processTodoOf, type QueuedProcess } from '../utils/processItem';
import { findTodoRecordById, todoPartOf, type QuestTodoRecord } from '../managers/questTodoManager';
import { questSessionTodoFiles } from '../services/queuedProcessLive';
import { sessionTodoFile } from '../services/sessionTodoFiles';
import { questHistoryRoot } from '../services/trailService';
import type { WorkTypePinPorts, WorkTypeStartPorts } from '../services/workTypeStart';
import { processChoiceRefusal, processPickerModel, type ProcessChoiceRefusal, type ProcessPickerModel, type QueuedUnit } from '../utils/queueProcessChoice';
import { workTypeGroupChain } from '../utils/workTypeItems';
import { normalizeRun } from '../utils/processRuns';
import type { TodoProcessEntry } from '../utils/todoReleaseModel';

/** A todo as the process choice reads it (utils/queueProcessChoice.ts): its processes in their file form. */
function choiceTodoOf(t: QuestTodoRecord): { id: string; status: string; groupKind?: string; processes: TodoProcessEntry[] } {
    return {
        id: t.id, status: t.status,
        ...(t.groupKind ? { groupKind: t.groupKind } : {}),
        processes: (t.processes ?? []).map((e) => e.toJson() as unknown as TodoProcessEntry),
    };
}

/** The live ports; `quest` is the window's. */
export function liveWorkTypeStartPorts(quest: string): WorkTypeStartPorts {
    const wt = (require('./work-type-tools.js') as typeof import('./work-type-tools')).liveWorkTypePorts();
    return {
        processes: () => wt.processes(),
        questMode: (q) => wt.questMode(q),
        laneProcesses: (run) => wt.laneProcesses(run),
        runWorkType: (run) => wt.runWorkType(run),
        questWorkType: (q) => wt.questWorkType(q),
        todo: (q, id) => {
            const t = findTodoRecordById(q, id);
            if (!t) { return undefined; }
            const workType = t.workType?.trim() || undefined;
            // eslint-disable-next-line @typescript-eslint/naming-convention -- the port's file-form key (services/workTypeStart.ts)
            return { ...(workType ? { work_type: workType } : {}), partOf: todoPartOf(q, id) };
        },
        createPromptTodo: (itemId, prompt, session) => {
            const now = new Date();
            const id = promptTodoId(itemId, now);
            createPromptTodo(sessionTodoFile(questHistoryRoot(quest), session || 'default'), { id, prompt, origin: `queue item ${itemId}`, now });
            return id;
        },
        notify: (title, message) => wt.notify(title, message),
        unitMode: (q, unit, run) => (require('../services/revisioningModeLookup.js') as typeof import('../services/revisioningModeLookup')).liveUnitMode(q, unit, run),
    };
}

/**
 * The live lookups of the work type, each answered once and then remembered (queuestate1): for one pass over many
 * items — a Queue editor refresh computes every item's work-type line with them, instead of reading the processes,
 * the run settings and the todos again for each item. Take a fresh set for every pass.
 */
export function memoizedWorkTypeStartPorts(quest: string): WorkTypeStartPorts {
    const live = liveWorkTypeStartPorts(quest);
    const once = <T>(fn: () => T): (() => T) => { let done = false; let v: T; return () => { if (!done) { v = fn(); done = true; } return v; }; };
    const byKey = <T>(fn: (key: string) => T): ((key: string) => T) => {
        const seen = new Map<string, T>();
        return (key) => { if (!seen.has(key)) { seen.set(key, fn(key)); } return seen.get(key)!; };
    };
    const todo = byKey((key) => { const at = key.indexOf('\u0000'); return live.todo(key.slice(0, at), key.slice(at + 1)); });
    const unitMode = live.unitMode ? byKey((key) => { const [q, kind, id, run] = key.split('\u0000'); return live.unitMode!(q, { kind: kind as 'todo' | 'group', id }, run); }) : undefined;
    return {
        ...live,
        processes: once(() => live.processes()),
        questMode: byKey((q) => live.questMode(q)),
        laneProcesses: byKey((run) => live.laneProcesses(run)),
        runWorkType: byKey((run) => live.runWorkType(run)),
        questWorkType: byKey((q) => live.questWorkType(q)),
        todo: (q, id) => todo(`${q}\u0000${id}`),
        ...(unitMode ? { unitMode: (q: string, unit: { kind: 'todo' | 'group'; id: string }, run: string) => unitMode(`${q}\u0000${unit.kind}\u0000${unit.id}\u0000${run}`) } : {}),
    };
}

/** The live ports of a pin check: the start's lookups and the user's picker (tomAi_askUserPicker). */
export function liveWorkTypePinPorts(quest: string): WorkTypePinPorts {
    const wt = (require('./work-type-tools.js') as typeof import('./work-type-tools')).liveWorkTypePorts();
    const { createPromptTodo: _create, notify: _notify, ...lookups } = liveWorkTypeStartPorts(quest);
    return { ...lookups, pick: (o) => wt.pick(o) };
}

/** Erase the prompt todo a process item ran on, once it has finished or was removed; false when it has none. */
export function erasePromptTodoOf(process: QueuedProcess | undefined, itemQuest: string): boolean {
    if (!process) { return false; }
    const [quest, id] = processTodoOf(process, itemQuest);
    if (!isPromptTodoId(id)) { return false; }
    const found = findPromptTodo(questSessionTodoFiles(quest), id);
    return found ? erasePromptTodo(found.file, id) : false;
}

/** The picker of `unit` queued into lane `run` of `quest`, built from the live settings, processes and todos. */
export function liveProcessPickerModel(quest: string, unit: QueuedUnit, run: string): ProcessPickerModel {
    const ports = liveWorkTypeStartPorts(quest);
    const lane = normalizeRun(run);
    const mode = ports.questMode(quest);
    const runSettings = ports.runWorkType(lane);
    const raw = unit.kind === 'walk' ? undefined : findTodoRecordById(unit.quest, unit.id);
    const todo = raw ? choiceTodoOf(raw) : undefined;
    return processPickerModel({
        unit,
        ...(todo ? { todo } : {}),
        levels: { run: lane, ...(runSettings ? { runSettings } : {}), quest: ports.questWorkType(quest) ?? {} },
        ctx: {
            processes: ports.processes(), ...(mode ? { questMode: mode } : {}), laneProcesses: ports.laneProcesses(lane),
            ...(unit.kind !== 'walk' ? { groupChain: workTypeGroupChain(unit, (q, id) => ports.todo(q, id)) } : {}),
        },
    });
}

/** Why `process` may not run `unit` in lane `run` of `quest`, read from the live todos and settings (utils/queueProcessChoice.ts). */
export function processChoiceRefusalFor(quest: string, unit: QueuedUnit, run: string, process: string, ownQuest = true): ProcessChoiceRefusal | undefined {
    // The lane's work type is this window's to read: another quest's release lane refuses every process but none.
    const model = ownQuest ? liveProcessPickerModel(quest, unit, run) : undefined;
    const raw = unit.kind === 'walk' ? undefined : findTodoRecordById(unit.quest, unit.id);
    return processChoiceRefusal({
        unit, process, run,
        ...(raw ? { todo: choiceTodoOf(raw) } : {}),
        ...(model ? { effective: model.workType.value } : {}),
        processes: liveWorkTypeStartPorts(quest).processes(),
    });
}
