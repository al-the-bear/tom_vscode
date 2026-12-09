/**
 * The live ports of the process item's service (services/queuedProcessService.ts, collab_execution 04_cex4): the
 * process definitions under `_ai/processes/`, the todos through the todo manager (a pointer resolved to its record,
 * every write through `updateTodo`, which re-reads the file), and the walk order of a loop's todo.
 */

import { ProcessRepository } from '../utils/processRepository';
import { WsPaths } from '../utils/workspacePaths';
import { createTodo, deleteTodos, findTodoById, questTodoSourcePath, readAllTodos, resolveTodoPointer, updateTodo, type QuestTodoItem } from '../managers/questTodoManager';
import { buildIdPrefix } from '../utils/idPrefix';
import { groupWalkOrder, type WalkMember } from '../utils/todoWalkOrder';
import { walkRecordOf, type TodoIterationSource } from '../utils/queueStep3Utils';
import type { ProcessDefinition } from '../utils/processDefinition';
import type { TodoProcessEntry } from '../utils/todoReleaseModel';
import { QueuedProcessService, type ProcessTodoRecord, type QueuedProcessPorts } from './queuedProcessService';
import { buildProcessTree, type ProcessTreeView, type TreeTodo } from '../utils/processTreeView';
import type { QueuedPrompt } from '../managers/promptQueueManager';
import { findPromptTodo, isPromptTodoId, writePromptTodoEntries } from '../utils/promptTodos';
import { sessionTodoFile } from './sessionTodoFiles';
import { sessionsWithStorage } from './sessionStorage';
import { questHistoryRoot } from './trailService';

/** The session todo files of `quest` on this machine: where its prompt todos are (utils/promptTodos.ts). */
export function questSessionTodoFiles(quest: string): string[] {
    const root = questHistoryRoot(quest);
    return sessionsWithStorage(root).map((s) => sessionTodoFile(root, s));
}

/** A prompt todo as the process item's service reads it. */
function promptRecordOf(quest: string, id: string): ProcessTodoRecord | undefined {
    const found = findPromptTodo(questSessionTodoFiles(quest), id);
    if (!found) { return undefined; }
    const t = found.todo;
    return { quest, id: t.id, status: t.status, entries: [...t.processes], title: t.title };
}

/** The valid definitions under `_ai/processes/`, by id. */
export function liveProcessDefinitions(): Map<string, ProcessDefinition> {
    const processes = WsPaths.ai('processes');
    const quests = WsPaths.ai('quests');
    const out = new Map<string, ProcessDefinition>();
    if (!processes || !quests) { return out; }
    for (const e of new ProcessRepository(processes, quests).list()) {
        if (e.definition) { out.set(e.id, e.definition); }
    }
    return out;
}

/** A todo record (a pointer resolved) as the service reads it. */
function recordOf(quest: string, id: string): ProcessTodoRecord | undefined {
    if (isPromptTodoId(id)) { return promptRecordOf(quest, id); }
    const raw = findTodoById(quest, id);
    if (!raw) { return undefined; }
    let q = quest;
    let t: QuestTodoItem = raw;
    if (raw.ref) {
        const r = resolveTodoPointer(quest, id);
        if (!r) { return undefined; }
        q = r.quest;
        t = r.item;
    }
    return {
        quest: q,
        id: t.id,
        status: t.status,
        ...(t.group_kind ? { groupKind: t.group_kind } : {}),
        ...(t.issue ? { issue: true } : {}),
        entries: [...(t.processes ?? [])],
        ...(/_review$|-review$/.test(t.id) || (t.tags ?? []).includes('review') ? { review: true } : {}),
        ...(t.title ? { title: t.title } : {}),
        ...(Array.isArray(t.comprised_of) ? { comprisedOf: [...t.comprised_of] } : {}),
        ...(t.generated === true ? { generated: true } : {}),
    };
}

/** A todo as a walk source (its members and phases). */
function sourceOf(t: QuestTodoItem): TodoIterationSource {
    return {
        id: t.id, title: t.title || t.description, status: t.status,
        ...(t.user_action === true ? { userAction: true } : {}),
        ...(Array.isArray(t.comprised_of) ? { comprisedOf: t.comprised_of } : {}),
        ...(Array.isArray(t.phases) ? { phases: t.phases as string[][] } : {}),
    };
}

/** How long the definitions read are used before they are read again. */
const DEFINITIONS_TTL_MS = 2000;

const OPEN = (s: string | undefined): boolean => s !== 'completed' && s !== 'cancelled';

export function liveQueuedProcessPorts(): QueuedProcessPorts {
    // Read again after a short while: an edited definition counts from the next action on.
    let defs: { at: number; map: Map<string, ProcessDefinition> } | undefined;
    const definitions = (): Map<string, ProcessDefinition> => {
        if (!defs || Date.now() - defs.at > DEFINITIONS_TTL_MS) { defs = { at: Date.now(), map: liveProcessDefinitions() }; }
        return defs.map;
    };
    const lookup = (quest: string, id: string) => {
        const t = findTodoById(quest, id);
        if (!t) { return undefined; }
        const r = t.ref ? resolveTodoPointer(quest, id) : undefined;
        return walkRecordOf(sourceOf(r ? { ...r.item, id: t.id } : t), quest);
    };
    return {
        definition: (id) => definitions().get(id),
        definitions,
        readTodo: recordOf,
        writeEntries: (quest: string, id: string, entries: TodoProcessEntry[]) => {
            if (isPromptTodoId(id)) {
                const found = findPromptTodo(questSessionTodoFiles(quest), id);
                if (!found) { throw new Error(`no prompt todo "${id}" in the session todo lists of ${quest}`); }
                writePromptTodoEntries(found.file, id, entries);
                return;
            }
            updateTodo(quest, id, { processes: entries });
        },
        walkOrder: (ref) => {
            const slash = ref.indexOf('/');
            if (slash <= 0) { return undefined; }
            const record = lookup(ref.slice(0, slash), ref.slice(slash + 1));
            return record ? groupWalkOrder(record, lookup) : undefined;
        },
        isEmptyGroup: (m: WalkMember) => {
            const members = m.record?.comprisedOf ?? [];
            return !members.some((ref) => {
                const [q, id] = ref.includes('/') ? [ref.slice(0, ref.indexOf('/')), ref.slice(ref.indexOf('/') + 1)] : [m.quest, ref];
                return OPEN(findTodoById(q, id)?.status);
            });
        },
        todosWithEntries: (quest) => readAllTodos(quest).filter((t) => t.processes?.length).map((t) => ({ id: t.id, entries: [...t.processes!] })),
        // A wrapper (04_cex6): filed in its member's own todo file, so it is archived with it.
        createTodo: (quest, record, nearId) => {
            const near = findTodoById(quest, nearId);
            createTodo(quest, { ...record, priority: 'medium' } as never, near?._sourceFile);
        },
        // A prompt todo's status stays: it is erased once the item has finished (promptQueueManager).
        setTodoStatus: (quest, id, status) => { if (!isPromptTodoId(id)) { updateTodo(quest, id, { status }); } },
        deleteTodo: (quest, id) => {
            // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
            updateTodo(quest, id, { comprised_of: [] } as never);
            const file = questTodoSourcePath(quest, id);
            if (file) { deleteTodos(file, [id], { anyStatus: true }); }
        },
        idPrefix: () => buildIdPrefix(new Date()),
        now: () => new Date(),
    };
}

/** A service over the live ports. */
export function liveQueuedProcessService(): QueuedProcessService {
    return new QueuedProcessService(liveQueuedProcessPorts());
}

/**
 * Show a held process item's open decision (a gate, a decision step, a user step to confirm): its options as buttons
 * of a notification; the one picked is taken (PromptQueueManager.decideProcessItem). Dismissed, the item stays held —
 * the decision is taken later through tomAi_setProcessState {todoId, decide} or the next time it is shown.
 */
export async function askProcessItemDecision(itemId: string): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const vscode = require('vscode') as typeof import('vscode');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const queue = (require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance;
    const item = queue.getById(itemId);
    if (!item?.process) { return; }
    const options = queue.processService.decisionOptions(item, WsPaths.getWorkspaceQuestId() || '');
    if (!options) { return; }
    const picked = await vscode.window.showInformationMessage(`${item.process.todo} (${item.process.id}): ${options.message}`, ...options.options.map((o) => o.label));
    if (!picked) { return; }
    const option = options.options.find((o) => o.label === picked);
    const result = queue.decideProcessItem(itemId, option?.kind === 'confirm' ? 'confirm' : picked);
    if (!result.ok) { void vscode.window.showWarningMessage(`The decision was not taken: ${result.reason}`); }
}

/** The todo whose members (`comprised_of`, `phases`) name `<quest>/<id>`, in any quest that is read; `<quest>/<id>`. */
function liveParentOf(ref: string): string | undefined {
    const slash = ref.indexOf('/');
    if (slash <= 0) { return undefined; }
    const quest = ref.slice(0, slash);
    const id = ref.slice(slash + 1);
    const names = (members: unknown[], q: string): boolean => members.some((m) => String(m) === id && q === quest || String(m) === ref);
    for (const t of readAllTodos(quest)) {
        const members = [...(Array.isArray(t.comprised_of) ? t.comprised_of : []), ...(Array.isArray(t.phases) ? (t.phases as unknown[][]).flat() : [])];
        if (t.id !== id && names(members, quest)) { return `${quest}/${t.id}`; }
    }
    return undefined;
}

/**
 * The nested display of process item `item` (04_cex5, utils/processTreeView.ts), from its todo's entry, the
 * definitions, the todos and the queue's items; undefined for an item that is no process item.
 */
export function liveProcessTree(item: QueuedPrompt, items: readonly QueuedPrompt[]): ProcessTreeView | undefined {
    if (!item.process) { return undefined; }
    const ports = liveQueuedProcessPorts();
    const service = new QueuedProcessService(ports);
    const quest = WsPaths.getWorkspaceQuestId() || '';
    const todoOf = (ref: string): TreeTodo | undefined => {
        const slash = ref.indexOf('/');
        if (slash <= 0) { return undefined; }
        const r = recordOf(ref.slice(0, slash), ref.slice(slash + 1));
        if (!r) { return undefined; }
        const raw = findTodoById(r.quest, r.id);
        return { quest: r.quest, id: r.id, status: r.status, ...(raw?.title ? { title: raw.title } : {}), ...(r.groupKind ? { groupKind: r.groupKind } : {}) };
    };
    const started = item.processProgress?.started?.at ?? '';
    return buildProcessTree({
        item: { id: item.id, status: item.status, process: item.process, processProgress: item.processProgress, processHold: item.processHold, ...(item.processSettings ? { processSettings: item.processSettings } : {}) },
        quest,
        levels: service.levels(item, quest)?.levels,
        defs: ports.definitions(),
        todo: todoOf,
        parentOf: liveParentOf,
        walkOrder: ports.walkOrder,
        items: items.map((i) => ({ id: i.id, status: i.status, originalText: i.originalText, answerText: i.answerText })),
        filed: (ref) => {
            const slash = ref.indexOf('/');
            return readAllTodos(ref.slice(0, slash)).filter((t) => {
                const by = t.filed_by;
                return (by?.todo === ref || by?.todo === ref.slice(slash + 1)) && (t.status === 'group' || t.group_kind === 'candidates') && (!started || !by.at || !(Date.parse(by.at) < Date.parse(started) - 60000));
            }).map((t) => ({ quest: ref.slice(0, slash), id: t.id, status: t.status, ...(t.title ? { title: t.title } : {}), ...(t.group_kind ? { groupKind: t.group_kind } : {}) }));
        },
    });
}
