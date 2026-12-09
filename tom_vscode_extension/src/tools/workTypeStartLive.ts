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
import { findTodoById, todoPartOf } from '../managers/questTodoManager';
import { questSessionTodoFiles } from '../services/queuedProcessLive';
import { sessionTodoFile } from '../services/sessionTodoFiles';
import { questHistoryRoot } from '../services/trailService';
import type { WorkTypePinPorts, WorkTypeStartPorts } from '../services/workTypeStart';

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
            const t = findTodoById(q, id);
            if (!t) { return undefined; }
            const raw = (t as { work_type?: unknown }).work_type;
            const workType = typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
            return { ...(workType ? { work_type: workType } : {}), partOf: todoPartOf(q, id) };
        },
        createPromptTodo: (itemId, prompt, session) => {
            const now = new Date();
            const id = promptTodoId(itemId, now);
            createPromptTodo(sessionTodoFile(questHistoryRoot(quest), session || 'default'), { id, prompt, origin: `queue item ${itemId}`, now });
            return id;
        },
        notify: (title, message) => wt.notify(title, message),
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
