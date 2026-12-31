/**
 * The flow tools (release_cycles 02b_rcy1a): tomAi_getTodoProcesses reads a todo's processes, tomAi_setFlowStatus
 * moves a state-only process one transition (services/todoFlowService.ts). A call through these tools is an agent's
 * (actor `agent`); the panels call the service as `user`, the extension's own writers as `tool`.
 *
 * The live ports read the processes through utils/processRepository.ts and the todos through the todo manager: the
 * todo read again right before each write, a pointer entry resolved to its record and written there, every write
 * through `updateTodo` (which raises the todo's `on_event` items).
 */

import { SharedToolDefinition } from './shared-tool-registry';
import { findTodoByIdRaw, resolveTodoPointer, todoJsonOf, todoProcessEntriesOf, updateTodoFromJson } from '../managers/questTodoManager';
import { ProcessRepository } from '../utils/processRepository';
import { WsPaths } from '../utils/workspacePaths';
import { localMomentSeconds } from '../utils/todoDue';
import { getTodoProcesses, setFlowStatus, type GetTodoProcessesInput, type SetFlowStatusInput, type TodoFlowPorts } from '../services/todoFlowService';
import type { FlowFacet } from '../utils/processFlowFacet';
import { parseProcessEntry } from '../utils/processStateYaml';
import type { TodoProcessEntry } from '../utils/todoReleaseModel';

/** `YYYY-MM-DDTHH:MM:SS±HH:MM` of `now`, local time. */
export const flowMoment = localMomentSeconds;

/** The quest a call names, else the window's. */
function questOf(quest: string | undefined): string {
    return quest || WsPaths.getWorkspaceQuestId() || '';
}

/** The live ports: the processes of `_ai/processes/` (read again per call) and the todo manager. */
export function liveTodoFlowPorts(): TodoFlowPorts {
    const processesDir = WsPaths.ai('processes');
    const entries = processesDir ? new ProcessRepository(processesDir, WsPaths.ai('quests') ?? '').list() : [];
    const facets = new Map<string, FlowFacet>(entries.filter((e) => e.facet).map((e) => [e.id, e.facet!]));
    return {
        facetOf: (id) => facets.get(id),
        kindOf: (id) => entries.find((e) => e.id === id)?.kind,
        definitionOf: (id) => entries.find((e) => e.id === id)?.definition,
        readTodo: (quest, id) => {
            const raw = findTodoByIdRaw(quest, id);
            if (!raw) { return undefined; }
            let q = quest;
            let item = raw;
            if (raw.ref) {
                const record = resolveTodoPointer(quest, id);
                if (!record) { return undefined; }
                q = record.quest;
                item = record.todo;
            }
            const processes = todoProcessEntriesOf(item).map(parseProcessEntry).filter((e): e is TodoProcessEntry => !!e);
            // The flow service reads the todo's file form (services/todoFlowService.ts).
            const json = todoJsonOf(item);
            /* eslint-disable @typescript-eslint/naming-convention -- the todo schema's YAML keys */
            return {
                todo: {
                    quest: q,
                    id: item.id,
                    ...(item.title ? { title: item.title } : {}),
                    status: item.status,
                    processes,
                    ...(item.comprisedOf ? { comprised_of: [...item.comprisedOf] } : {}),
                    ...(json.on_event ? { on_event: json.on_event } : {}),
                    ...(json.on_done ? { on_done: json.on_done } : {}),
                    ...(json.filed_by ? { filed_by: json.filed_by } : {}),
                    ...(json.source ? { source: json.source } : {}),
                    ...(item.notes ? { notes: item.notes } : {}),
                    ...(Array.isArray(json.item_types) ? { item_types: [...json.item_types as string[]] } : {}),
                } as never,
                ...(raw.ref ? { via: { quest, id } } : {}),
            };
            /* eslint-enable @typescript-eslint/naming-convention */
        },
        // The record's own quest and id: a pointer is resolved by readTodo, so the write lands on the record.
        // The service's updates are the file form.
        writeTodo: (quest, id, updates) => { updateTodoFromJson(quest, id, updates); },
        now: () => flowMoment(new Date()),
    };
}

export interface GetTodoProcessesToolInput extends Partial<GetTodoProcessesInput> { todo: string }
export interface SetFlowStatusToolInput extends Partial<SetFlowStatusInput> { todo: string; flow: string; status: string }

export async function getTodoProcessesImpl(ports: TodoFlowPorts, input: GetTodoProcessesToolInput): Promise<string> {
    if (!input?.todo) { return JSON.stringify({ ok: false, error: '`todo` is required' }); }
    return JSON.stringify(getTodoProcesses(ports, { quest: questOf(input.quest), todo: input.todo }, 'agent'), null, 2);
}

export async function setFlowStatusImpl(ports: TodoFlowPorts, input: SetFlowStatusToolInput): Promise<string> {
    for (const k of ['todo', 'flow', 'status'] as const) {
        if (typeof input?.[k] !== 'string' || !input[k]) { return JSON.stringify({ ok: false, error: `\`${k}\` is required` }); }
    }
    const quest = questOf(input.quest);
    const result = setFlowStatus(ports, {
        quest, todo: input.todo, flow: input.flow, status: input.status,
        ...(input.owner ? { owner: input.owner } : {}), ...(input.note ? { note: input.note } : {}),
    }, 'agent');
    // An end mapping that completed a group with members open (groupopen1): done, with a warning naming them.
    if (result.ok === true && result.coreStatus === 'completed' && quest) {
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the todo store imports the tools' neighbours
            const warning = (require('../managers/questTodoManager') as typeof import('../managers/questTodoManager')).groupCompletionWarningOf(quest, input.todo);
            if (warning) { result.warning = warning; }
        } catch { /* no todo store: no warning */ }
    }
    return JSON.stringify(result, null, 2);
}

export const GET_TODO_PROCESSES_TOOL: SharedToolDefinition<GetTodoProcessesToolInput> = {
    name: 'tomAi_getTodoProcesses',
    displayName: 'Get Todo Processes',
    description:
        'The processes a todo carries (its `processes` entries), a pointer resolved to its record: each with `kind` (`process` with prompts, ' +
        '`flow` a state-only process), its `position` (the levels, a process with prompts) or `status` with `label` and `end` (a state-only ' +
        'process), `owner`, `run`, `history` (newest last) and its flow facet — `statuses`, `transitions` (`from`, `to`, `by`, `reopen`), ' +
        '`endMapping`, `historyLimit` and `next`, the moves an agent may make from where it is. Also the todo\'s core `status`. ' +
        'An entry the definitions no longer fit carries `problem`: `flowStatusUnknown`, `positionUnknown`, `flowDefinitionMissing` (read-only). ' +
        'Move a state-only process with tomAi_setFlowStatus. Read-only.',
    tags: ['process', 'todo', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: {
        type: 'object',
        required: ['todo'],
        properties: {
            quest: { type: 'string', description: 'The quest. Default: this window\'s.' },
            todo: { type: 'string', description: 'The todo id.' },
        },
    },
    execute: async (input) => getTodoProcessesImpl(liveTodoFlowPorts(), input),
};

export const SET_FLOW_STATUS_TOOL: SharedToolDefinition<SetFlowStatusToolInput> = {
    name: 'tomAi_setFlowStatus',
    displayName: 'Set Flow Status',
    description:
        'Move a state-only process (a flow facet `_ai/processes/<flow>/<flow>.flow.yaml`) on a todo to `status`: one transition, checked ' +
        'against the facet and made as an agent (a transition only the user or a tool may make is refused, with the moves allowed). A flow the ' +
        'todo does not carry yet is started at the facet\'s `start` first. The entry\'s `history` is written (capped at `historyLimit`), `note` ' +
        'goes to the todo\'s notes; the core status follows: `in-progress` while a process is not at an end, the end mapping of the last one ' +
        'to end, `in-progress` again after a reopen. The todo is re-read before the write, a pointer\'s record written; the write raises the ' +
        'todo\'s `on_event` items with `when: flow` (`flow`, `from`, `to`), named in `events`. A status the facet no longer has moves to any ' +
        'status it has (`fromUnknown`); a gone facet is refused (`flowDefinitionMissing`); an issue item (or the flow `issue`) is refused (`issueItem`: issuekit moves it, mirroring its report). Answers `{ok, from, to, started?, reopen?, ' +
        'fromUnknown?, end, coreStatus, entry, events}`.',
    tags: ['process', 'todo', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['todo', 'flow', 'status'],
        properties: {
            quest: { type: 'string', description: 'The quest. Default: this window\'s.' },
            todo: { type: 'string', description: 'The todo id.' },
            flow: { type: 'string', description: 'The state-only process: its flow facet\'s id.' },
            status: { type: 'string', description: 'The status to move to; one of the facet\'s statuses.' },
            owner: { type: 'string', description: 'The entry\'s owner (entries are unique by process and owner). Default: the entry without one.' },
            note: { type: 'string', description: 'Why; written to the todo\'s notes with the move.' },
        },
    },
    execute: async (input) => setFlowStatusImpl(liveTodoFlowPorts(), input),
};
