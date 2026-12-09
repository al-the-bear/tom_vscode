/**
 * tomAi_startProcess (release_cycles 02b_rcy1c): start a process on a todo — its `processes` entry written at the
 * process's first position, nothing queued (services/processStartService.ts). The live ports: the todo manager, the
 * process repository, the process store (the first position, the window's lane) and the calling queue item's lane.
 */

import { SharedToolDefinition } from './shared-tool-registry';
import { startProcess, type ProcessStartPorts, type StartProcessInput, type StartProcessResult } from '../services/processStartService';
import { localMomentSeconds } from '../utils/todoDue';
import { parseProcessEntry } from '../utils/processStateYaml';
import type { TodoProcessEntry } from '../utils/todoReleaseModel';

/* eslint-disable @typescript-eslint/no-require-imports */
/** The live ports (required lazily: the managers need `vscode`). */
export function liveProcessStartPorts(): ProcessStartPorts {
    const todos = require('../managers/questTodoManager.js') as typeof import('../managers/questTodoManager');
    const paths = (require('../utils/workspacePaths.js') as typeof import('../utils/workspacePaths')).WsPaths;
    const repository = require('../utils/processRepository.js') as typeof import('../utils/processRepository');
    const store = (): import('../managers/processStateStore').ProcessStateStore | undefined =>
        (require('../managers/processStateStore.js') as typeof import('../managers/processStateStore')).ProcessStateStore.instance;
    const processesDir = paths.ai('processes');
    const entries = processesDir ? new repository.ProcessRepository(processesDir).list() : [];
    return {
        windowQuest: () => store()?.activeQuest || paths.getWorkspaceQuestId() || '',
        todo: (quest, id) => {
            const raw = todos.readAllTodos(quest).find((t) => t.id === id);
            if (!raw) { return undefined; }
            const record = raw.ref ? todos.resolveTodoPointer(quest, id) : { quest, item: raw };
            if (!record) { return undefined; }
            const list = (Array.isArray(record.item.processes) ? record.item.processes : []).map(parseProcessEntry).filter((e): e is TodoProcessEntry => !!e);
            return { quest: record.quest, id: record.item.id, pointer: !!raw.ref, entries: list };
        },
        process: (id) => {
            const e = entries.find((x) => x.id === id);
            return e ? { ...(e.definition ? { definition: e.definition } : {}), ...(e.facet ? { facet: e.facet } : {}) } : undefined;
        },
        firstPosition: (def) => store()?.firstPosition(def) ?? [{ process: def.id, phase: def.phases[0]?.id ?? '', phaseIteration: 1, step: def.phases[0]?.steps[0]?.id ?? '', stepIteration: 1, substep: '', substepIteration: 1, completed: false }],
        callerLane: () => {
            try {
                const { currentQueueItemId } = require('../services/userWaits.js') as typeof import('../services/userWaits');
                const id = currentQueueItemId();
                if (!id) { return undefined; }
                const queue = (require('../managers/promptQueueManager.js') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance;
                return queue?.getById(id)?.run;
            } catch { return undefined; }
        },
        windowLane: () => store()?.currentRun ?? 'default',
        write: (quest, id, list) => {
            // Plain data: a shared object would be written as a YAML alias (todoProcessPositions.ts).
            todos.updateTodo(quest, id, { processes: JSON.parse(JSON.stringify(list)) as TodoProcessEntry[] });
            try { store()?.reload(); } catch { /* the watcher reloads it too */ }
        },
        now: () => localMomentSeconds(new Date()),
    };
}
/* eslint-enable @typescript-eslint/no-require-imports */

export async function startProcessImpl(ports: ProcessStartPorts, input: StartProcessInput, by: 'agent' | 'user' | 'tool' = 'agent'): Promise<string> {
    const result: StartProcessResult = startProcess(ports, input ?? ({} as StartProcessInput), by);
    return JSON.stringify(result, null, 2);
}

export const START_PROCESS_TOOL: SharedToolDefinition<StartProcessInput> = {
    name: 'tomAi_startProcess',
    displayName: 'Start Process',
    description:
        'Start a process on a todo: its `processes` entry is written at the process\'s first position (a state-only process — a flow ' +
        'facet alone — at its facet\'s `start`), in lane `run`, with `variables` (the process\'s declared `runParameters`; ' +
        '`process-subject` preset with the lane\'s name when declared and not given). Nothing is queued: Proceed in the PROCESS view, ' +
        'or a process item, runs it; move it with tomAi_setProcessState {todoId}. `run` defaults to the calling queue item\'s lane, ' +
        'else the window\'s; `default` runs no process and a `rel-…` lane is only the release start\'s. A pointer entry\'s record is ' +
        'written (answered as `record`). Refused with `code`: unknownTodo, unknownProcess, processAlreadyStarted, laneRefused, ' +
        'undeclaredVariable. Answers `{ok, quest, todo, record?, process, kind, run, position | status, variables}`.',
    tags: ['process', 'todo', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['todoId', 'process'],
        properties: {
            questId: { type: 'string', description: 'The quest. Default: the window\'s.' },
            todoId: { type: 'string', description: 'The todo (an id of the quest, or `<quest>/<id>`).' },
            process: { type: 'string', description: 'The process to start (tomAi_listProcesses).' },
            run: { type: 'string', description: 'The lane its queue items go to. Default: the calling queue item\'s lane, else the window\'s.' },
            variables: { type: 'object', additionalProperties: { type: 'string' }, description: 'Values of variables the process declares in `runParameters`.' },
        },
    },
    execute: async (input) => startProcessImpl(liveProcessStartPorts(), input),
};
