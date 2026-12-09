/**
 * The lights of this window's todo processes, live (release_cycles 02b_rcy3): utils/processLight.ts on the process
 * store's records and definitions, the prompt queue's items, the open asks of those items and the step's
 * process-move marker. What the PROCESS view, the Prompt Queue editor, the todo panel and the status bar show.
 *
 * Reads only; the queue and the store are taken when they are up (none yet: no item, no light beyond the position's).
 */

import { ProcessStateStore } from '../managers/processStateStore';
import { listTodoProcesses, type TodoProcessRecord } from '../managers/todoProcessPositions';
import { positionText } from '../utils/processActionPrompt';
import { processLight, processLightText, userPosition, type LightQueueItem, type ProcessLightResult, type TodoProcessRef } from '../utils/processLight';
import { userInteractions } from './userInteractions';

/** The queue manager's items and marker progress, once it is up. */
interface QueuePort {
    items: readonly LightQueueItem[];
    stepRunProgress(quest: string, level?: number, run?: string, todo?: { todoId: string; process: string; owner?: string }): { held: boolean } | undefined;
}

function queue(): QueuePort | undefined {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the queue manager imports the store's neighbours
        return (require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance as unknown as QueuePort;
    } catch { return undefined; }
}

/** A todo process's light and texts. */
export interface TodoProcessLight extends ProcessLightResult {
    ref: TodoProcessRef;
    /** Its position text (`Phase #1 › Step #2`, `completed`). */
    position: string;
    /** The position text and the light. */
    text: string;
    title: string;
    completed: boolean;
}

/** The light of todo process `record` of the window's quest. */
export function todoProcessLight(record: TodoProcessRecord): TodoProcessLight {
    const store = ProcessStateStore.instance;
    const q = queue();
    const items = q?.items ?? [];
    const top = record.levels[record.levels.length - 1];
    const def = store?.entry(top.process)?.definition ?? null;
    const completed = record.levels[0]?.completed === true;
    const position = completed ? 'completed' : def ? positionText(def, top) : [top.phase, top.step].filter(Boolean).join(' › ');
    const ref: TodoProcessRef = { quest: record.quest, todoId: record.todoId, process: record.process, ...(record.owner ? { owner: record.owner } : {}), run: record.run };
    const asks = items.filter((i) => userInteractions.forQueueItem(i.id).length > 0).map((i) => i.id);
    let markerHeld = false;
    try {
        markerHeld = q?.stepRunProgress(record.quest, record.levels.length - 1, record.run, { todoId: record.todoId, process: record.process, ...(record.owner ? { owner: record.owner } : {}) })?.held === true;
    } catch { /* no marker */ }
    const result = processLight({ ref, items, userStep: !completed && userPosition(def, top), askItemIds: asks, markerHeld });
    return { ...result, ref, position, text: processLightText(position, result.light), title: record.title, completed };
}

/** The lights of every todo process of `quest` (default: the window's). */
export function todoProcessLights(quest = ProcessStateStore.instance?.activeQuest ?? ''): TodoProcessLight[] {
    return quest ? listTodoProcesses(quest).map(todoProcessLight) : [];
}

/** The light of the todo process `todoId` / `process` / `owner` of `quest`, when it carries one. */
export function lightOf(quest: string, todoId: string, process?: string, owner?: string): TodoProcessLight | undefined {
    const record = listTodoProcesses(quest).find((r) => r.todoId === todoId && (!process || r.process === process) && (owner === undefined || (r.owner ?? '') === owner));
    return record ? todoProcessLight(record) : undefined;
}
