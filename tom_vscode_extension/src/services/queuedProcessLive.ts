/**
 * The live ports of the process item's service (services/queuedProcessService.ts, collab_execution 04_cex4): the
 * process definitions under `_ai/processes/`, the todos through the todo manager (a pointer resolved to its record,
 * every write through `updateTodo`, which re-reads the file), and the walk order of a loop's todo.
 */

import { livePartnerOf } from './partnerPlacementsLive';
import { ProcessRepository } from '../utils/processRepository';
import * as fs from 'fs';
import { WsPaths } from '../utils/workspacePaths';
import { createTodoFromJson, deleteTodos, findTodoById, questTodoSourcePath, readAllTodos, resolveTodoPointer, todoJsonOf, todoPartOf, todoProcessEntriesOf, updateTodo, updateTodoFromJson, type QuestTodoRecord } from '../managers/questTodoManager';
import { buildIdPrefix } from '../utils/idPrefix';
import { groupWalkOrder, type WalkMember } from '../utils/todoWalkOrder';
import { walkRecordOf, type TodoIterationSource } from '../utils/queueStep3Utils';
import type { ProcessDefinition } from '../utils/processDefinition';
import type { TodoProcessEntry } from '../utils/todoReleaseModel';
import { QueuedProcessService, type ProcessTodoRecord, type QueuedProcessPorts } from './queuedProcessService';
import { buildProcessTree, type ProcessTreeView, type TreeTodo } from '../utils/processTreeView';
import type { ProcessAskRunner, QueuedPrompt } from '../managers/promptQueueManager';
import { runOpenAskTool } from './openAskRecord';
import { findPromptTodo, isPromptTodoId, writePromptTodoEntries } from '../utils/promptTodos';
import { sessionTodoFile } from './sessionTodoFiles';
import { sessionsWithStorage } from './sessionStorage';
import { questHistoryRoot } from './trailService';
import { processTodoOf } from '../utils/processItem';
import { liveProcessTodoMode } from './revisioningModeLookup';
import { REVISIONING_MODE_SOURCE_VARIABLE, REVISIONING_MODE_VARIABLE } from '../utils/revisioningMode';
import type { TodoJson } from '../managers/questTodoManager';

/**
 * The review state of a review or rework todo for the process tree (07_cex10): a review todo `in review` until its
 * round has a verdict, then the verdict with the review file (read from its group's review state); a rework todo
 * `rework (round n)`.
 */
function reviewStateOfTodo(quest: string, id: string, raw: Record<string, unknown> | undefined): { state: string; file?: string } | undefined {
    if (!raw) { return undefined; }
    if (typeof raw.rework_round === 'number') { return { state: `rework (round ${raw.rework_round})` }; }
    if (typeof raw.review_round !== 'number') { return undefined; }
    if (raw.status !== 'completed') { return { state: 'in review' }; }
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { parseReviewState } = require('../utils/reviewRecords') as typeof import('../utils/reviewRecords');
        for (const group of todoPartOf(quest, id)) {
            const file = WsPaths.ai('quests', quest, 'reviews', group, 'state.yaml');
            if (!file || !fs.existsSync(file)) { continue; }
            const round = parseReviewState(fs.readFileSync(file, 'utf8')).rounds.find((x) => x.round === raw.review_round);
            if (round) { return { state: round.verdict, ...(round.file ? { file: round.file } : {}) }; }
        }
    } catch { /* no state */ }
    return { state: 'reviewed' };
}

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
    const resolved = resolvedRecord(quest, id);
    if (!resolved) { return undefined; }
    const { quest: q, todo: t } = resolved;
    return {
        quest: q,
        id: t.id,
        status: t.status,
        ...(t.groupKind ? { groupKind: t.groupKind } : {}),
        ...(t.issue ? { issue: true } : {}),
        entries: entriesOf(t),
        ...(/_review$|-review$/.test(t.id) || (t.tags ?? []).includes('review') ? { review: true } : {}),
        ...(typeof t.review === 'string' ? { reviewFlag: t.review } : {}),
        ...(t.title ? { title: t.title } : {}),
        ...(t.comprisedOf ? { comprisedOf: [...t.comprisedOf] } : {}),
        ...(t.generated === true ? { generated: true } : {}),
    };
}

/** Todo `id` of `quest` as its record, a pointer entry resolved to its record (in the record's quest). */
function resolvedRecord(quest: string, id: string): { quest: string; todo: QuestTodoRecord; pointer?: QuestTodoRecord } | undefined {
    const raw = findTodoById(quest, id);
    if (!raw) { return undefined; }
    if (!raw.ref) { return { quest, todo: raw }; }
    const r = resolveTodoPointer(quest, id);
    return r ? { quest: r.quest, todo: r.todo, pointer: raw } : undefined;
}

/** A todo's process entries in their file form, as the process service reads and writes them. */
function entriesOf(t: QuestTodoRecord): TodoProcessEntry[] {
    return todoProcessEntriesOf(t);
}

/** A todo as a walk source (its members and phases). */
function sourceOf(t: QuestTodoRecord, id: string = t.id): TodoIterationSource {
    return {
        id, title: t.title || t.description, status: t.status,
        ...(t.userAction === true ? { userAction: true } : {}),
        ...(t.comprisedOf ? { comprisedOf: [...t.comprisedOf] } : {}),
        ...(t.phases ? { phases: t.phases.map((p) => [...p.value]) } : {}),
    };
}

/** How long the definitions read are used before they are read again. */
const DEFINITIONS_TTL_MS = 2000;

const OPEN = (s: string | undefined): boolean => s !== 'completed' && s !== 'cancelled';

/** The queue's phase-hold look (set by the extension, managers/promptQueueManager.ts setPhaseHoldLook). */
function queuePhaseHold(): ReturnType<import('../managers/promptQueueManager').PromptQueueManager['phaseHoldPorts']> {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return (require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance.phaseHoldPorts();
    } catch { return {}; }
}

export function liveQueuedProcessPorts(): QueuedProcessPorts {
    // Read again after a short while: an edited definition counts from the next action on.
    let defs: { at: number; map: Map<string, ProcessDefinition> } | undefined;
    const definitions = (): Map<string, ProcessDefinition> => {
        if (!defs || Date.now() - defs.at > DEFINITIONS_TTL_MS) { defs = { at: Date.now(), map: liveProcessDefinitions() }; }
        return defs.map;
    };
    const lookup = (quest: string, id: string) => {
        const resolved = resolvedRecord(quest, id);
        if (!resolved) { return undefined; }
        const entry = resolved.pointer ?? resolved.todo;
        // A member placed in a todo-based partner quest is run there: a hold member here (02b_rcy7).
        const partner = livePartnerOf(quest, id);
        // A record in a `-deleted` file counts as cancelled, as the release todo's plan counts it (08_cex12).
        const deleted = /-deleted\./.test(entry.sourceFile ?? '');
        // A reference to another quest's group: its record's members in that quest are walked (utils/todoWalkOrder.ts).
        const recordQuest = resolved.quest !== quest ? resolved.quest : undefined;
        return walkRecordOf({ ...sourceOf(resolved.todo, id), ...(deleted ? { status: 'cancelled' } : {}), ...(partner ? { partnerQuest: partner } : {}), ...(recordQuest ? { recordQuest } : {}) }, quest);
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
            // The service's entries are the file form.
            updateTodoFromJson(quest, id, { processes: entries });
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
        todosWithEntries: (quest) => readAllTodos(quest).filter((t) => t.processes?.length).map((t) => ({ id: t.id, entries: entriesOf(t) })),
        // A wrapper (04_cex6): filed in its member's own todo file, so it is archived with it.
        createTodo: (quest, record, nearId) => {
            const near = findTodoById(quest, nearId);
            // The service's record is the file form: the file-form writer takes it.
            createTodoFromJson(quest, { ...record, priority: 'medium' } as TodoJson, near?.sourceFile);
        },
        // A prompt todo's status stays: it is erased once the item has finished (promptQueueManager).
        setTodoStatus: (quest, id, status) => { if (!isPromptTodoId(id)) { updateTodo(quest, id, { status }); } },
        deleteTodo: (quest, id) => {
            updateTodo(quest, id, { comprisedOf: null });
            const file = questTodoSourcePath(quest, id);
            if (file) { deleteTodos(file, [id], { anyStatus: true }); }
        },
        idPrefix: () => buildIdPrefix(new Date()),
        ensureReviewTodo: (quest, ref, run) => {
            /* eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily */
            const reviews = require('./reviewTodos') as typeof import('./reviewTodos');
            try {
                const result = reviews.ensureReviewTodo(reviews.liveReviewPorts(), quest, ref, run);
                // The group's work starts: the base of its review ranges (07_cex10).
                if (result.setting?.review) { (require('./reviewTools') as typeof import('./reviewTools')).noteReviewStart(quest, ref, run); } // eslint-disable-line @typescript-eslint/no-require-imports
            } catch { /* the loop goes on without it */ }
        },
        builtInVariables: (item, quest): Record<string, string> => {
            if (!item.process) { return {}; }
            const [q, todo] = processTodoOf(item.process, quest);
            const mode = liveProcessTodoMode(q, todo, item.run);
            return { [REVISIONING_MODE_VARIABLE]: mode.mode, [REVISIONING_MODE_SOURCE_VARIABLE]: mode.source };
        },
        // The phase hold of a release phase todo (08_cex12): the look the extension set on the queue.
        phaseHold: (quest, phaseTodo, phase) => {
            const look = queuePhaseHold().look;
            return look ? look(quest, { phaseTodo, phase }) : { verdict: 'release' };
        },
        phaseHoldInconsistent: (quest, phaseTodo, reason) => { queuePhaseHold().inconsistent?.(quest, phaseTodo, reason); },
        now: () => new Date(),
    };
}

/** A service over the live ports. */
export function liveQueuedProcessService(): QueuedProcessService {
    return new QueuedProcessService(liveQueuedProcessPorts());
}

/**
 * How a held process item's automatic ask runs (05_cex4, services/processAsk.ts): the live tomAi_askUser call with
 * the ask's input, run for the item (the queue manager sets the item and its run around it). Answers its answer text;
 * an error text when the ask tools are not installed (the queue tries again later).
 */
export const liveProcessAskRunner: ProcessAskRunner = (_item, input) =>
    runOpenAskTool('tomAi_askUser', input as unknown as Record<string, unknown>) ?? Promise.resolve('askUser error: the ask tools are not installed');

/** The todo whose members (`comprised_of`, `phases`) name `<quest>/<id>`, in any quest that is read; `<quest>/<id>`. */
function liveParentOf(ref: string): string | undefined {
    const slash = ref.indexOf('/');
    if (slash <= 0) { return undefined; }
    const quest = ref.slice(0, slash);
    const id = ref.slice(slash + 1);
    const names = (members: unknown[], q: string): boolean => members.some((m) => String(m) === id && q === quest || String(m) === ref);
    for (const t of readAllTodos(quest)) {
        const members = [...(t.comprisedOf ?? []), ...(t.phases ?? []).flatMap((p) => p.value)];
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
        const review = reviewStateOfTodo(r.quest, r.id, raw ? todoJsonOf(raw) : undefined);
        return { quest: r.quest, id: r.id, status: r.status, ...(raw?.title ? { title: raw.title } : {}), ...(r.groupKind ? { groupKind: r.groupKind } : {}), ...(review ? { review } : {}) };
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
                const by = t.filedBy;
                return (by?.todo === ref || by?.todo === ref.slice(slash + 1)) && (t.status === 'group' || t.groupKind === 'candidates') && (!started || !by.at || !(Date.parse(by.at) < Date.parse(started) - 60000));
            }).map((t) => ({ quest: ref.slice(0, slash), id: t.id, status: t.status, ...(t.title ? { title: t.title } : {}), ...(t.groupKind ? { groupKind: t.groupKind } : {}) }));
        },
    });
}
