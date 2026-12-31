/**
 * Where a process is, kept in its todo (release_cycles 02b_rcy1b): every position is the `processes` entry of a todo,
 * keyed by `(quest, todoId, process, owner)` — `position` the whole stack (utils/processStateYaml.ts), `variables` the
 * process's declared `runParameters`, `run` the lane its queue items go to. ProcessStateStore reads and writes
 * positions here; the process item's service (services/queuedProcessService.ts) writes the same entries with the
 * same helpers (utils/processItem.ts).
 *
 * - **Reading** goes to the todo files every time (nothing is cached): a move re-reads the todo first.
 * - **Writing** goes through the todo writers (`updateTodoRecord`), which keep the todo's other entries and fields, write
 *   a pointer entry's record, and raise the todo's events.
 * - **A todo for a process** started where no todo carries it (a process set on a lane by hand, a run created with a
 *   process): `proc<n>_<date code>-<lane>`, titled by its subject, else `<process> (run <lane>)` — the form the
 *   migration of the old run state files gives (`02b_rcy2_algq-process-state-migration-format-step`).
 *
 * No `vscode`.
 */

import { createTodoRecord, findTodoRecordById, readAllTodoRecords, updateTodoRecord, type QuestTodoRecord } from './questTodoManager';
import { TodoProcessEntry as TodoProcessEntryRecord } from 'tom_aiom_ts';

import { ALL_TODO_FILES } from '../utils/todoArchiveNames';
import { nextProcessTodoId } from '../utils/processStateMigration';
import { DEFAULT_RUN, normalizeRun } from '../utils/processRuns';
import { EMPTY_PROCESS_STATE, type ProcessState } from '../utils/processDefinition';
import { entryOf, entryStack, withEntry, withoutEntry } from '../utils/processItem';
import { parseProcessEntry, positionToYaml, withEntryHistory } from '../utils/processStateYaml';
import type { TodoProcessEntry } from '../utils/todoReleaseModel';

/** A todo's process: the entry of `process` (and `owner`) on todo `todoId` of `quest`. */
export interface TodoProcessKey {
    quest: string;
    /** The todo's id in `quest` (a pointer entry's id: its record is read and written). */
    todoId: string;
    process: string;
    owner?: string;
}

/** A todo's process as read now. */
export interface TodoProcessRecord extends TodoProcessKey {
    /** The lane its items go to (`default` when the entry names none). */
    run: string;
    /** Its stack, bottom first; never empty. */
    levels: ProcessState[];
    /** The process item that drives it (04_cex4), when one does. */
    queuedBy?: string;
    variables: Record<string, string>;
    /** When it last moved (its newest history entry, else the todo's `updated`), ISO; null when unknown. */
    changed: string | null;
    title: string;
    todoStatus: string;
    /** The record's quest when the todo is a pointer entry to another quest's todo. */
    recordQuest?: string;
}

/** Whether two keys name the same todo process. */
export function sameTodoProcess(a: TodoProcessKey | undefined, b: TodoProcessKey | undefined): boolean {
    return !!a && !!b && a.quest === b.quest && a.todoId === b.todoId && a.process === b.process && (a.owner || undefined) === (b.owner || undefined);
}

/** The key as text: `<quest>/<todo>:<process>[@<owner>]`. */
export function todoProcessText(k: TodoProcessKey): string {
    return `${k.quest}/${k.todoId}:${k.process}${k.owner ? `@${k.owner}` : ''}`;
}

/**
 * `entries` as plain data: no shared objects (the YAML writer would write an anchor and its alias, which the todo
 * writers' read-back refuses) and no `undefined` values.
 */
function plain(entries: readonly TodoProcessEntry[]): TodoProcessEntry[] {
    return JSON.parse(JSON.stringify(entries)) as TodoProcessEntry[];
}

// The entries in their file form: the process helpers (utils/) read and write that form.
const entriesOf = (t: QuestTodoRecord | undefined): TodoProcessEntry[] =>
    (t?.processes ?? []).map((e) => parseProcessEntry(e.toJson())).filter((e): e is TodoProcessEntry => !!e);

/** `entries` as the record's field: each through the generated entry class. */
const processesOf = (entries: readonly TodoProcessEntry[]): TodoProcessEntryRecord[] =>
    plain(entries).map((e) => TodoProcessEntryRecord.fromJson(e as unknown as Record<string, unknown>));

function recordOf(quest: string, t: QuestTodoRecord, e: TodoProcessEntry): TodoProcessRecord {
    const stack = entryStack(e);
    const history = e.history ?? [];
    const last = history.length ? history[history.length - 1].at : undefined;
    const updated = t.updated;
    const recordQuest = t.recordQuest;
    return {
        quest,
        todoId: t.id,
        process: e.process,
        ...(e.owner ? { owner: e.owner } : {}),
        run: normalizeRun(e.run),
        levels: stack?.levels ?? [{ ...EMPTY_PROCESS_STATE }],
        ...(stack?.queuedBy ? { queuedBy: stack.queuedBy } : {}),
        variables: { ...(e.variables ?? {}) },
        changed: last ?? updated ?? null,
        title: t.title || t.description || t.id,
        todoStatus: t.status,
        ...(recordQuest && recordQuest !== quest ? { recordQuest } : {}),
    };
}

/** Todo `todoId` of `quest` read now (a pointer resolved to its record, keeping the pointer's id). */
function readTodo(quest: string, todoId: string): QuestTodoRecord | undefined {
    return findTodoRecordById(quest, todoId);
}

/**
 * Every process with prompts on the quest's live todos (entries with a `position`; a pointer entry's record read),
 * the last moved first.
 */
export function listTodoProcesses(quest: string): TodoProcessRecord[] {
    if (!quest) { return []; }
    const out: TodoProcessRecord[] = [];
    // Read only (recordOf copies what it keeps): the shared list, no clone of the files (todolookup1).
    for (const raw of readAllTodoRecords(quest)) {
        const t = raw.ref ? readTodo(quest, raw.id) : raw;
        if (!t) { continue; }
        for (const e of entriesOf(t)) {
            if (e.position === undefined) { continue; }
            out.push(recordOf(quest, t, e));
        }
    }
    return out.sort((a, b) => (b.changed ?? '').localeCompare(a.changed ?? '') || a.todoId.localeCompare(b.todoId));
}

/** Every `processes` entry of the quest's live todos (both kinds: a position or a status), with its todo's id. */
export function listTodoProcessEntries(quest: string): Array<{ todoId: string; entry: TodoProcessEntry }> {
    if (!quest) { return []; }
    const out: Array<{ todoId: string; entry: TodoProcessEntry }> = [];
    // Read only (recordOf copies what it keeps): the shared list, no clone of the files (todolookup1).
    for (const raw of readAllTodoRecords(quest)) {
        const t = raw.ref ? readTodo(quest, raw.id) : raw;
        if (!t) { continue; }
        for (const entry of entriesOf(t)) { out.push({ todoId: t.id, entry }); }
    }
    return out;
}

/** The todo process `key` read now; undefined when the todo or its entry is gone. */
export function readTodoProcess(key: TodoProcessKey): TodoProcessRecord | undefined {
    const t = readTodo(key.quest, key.todoId);
    if (!t) { return undefined; }
    const e = entryOf(entriesOf(t), key.process, key.owner);
    return e ? recordOf(key.quest, t, e) : undefined;
}

/** How a write is recorded in the entry's history. */
export interface PositionWrite {
    /** The lane the entry names (kept when unset). */
    run?: string;
    at: string;
    by?: string;
}

/**
 * Write `levels` as todo process `key`'s position, re-reading the todo first: its other entries and fields stay, the
 * move goes into the entry's history. The entry's process follows the bottom level's (a follow-up process switches
 * it); an empty bottom level removes the entry (the process cleared). Answers the key the entry has now (undefined
 * when removed). Throws when the todo is gone.
 */
export function writeTodoProcess(key: TodoProcessKey, levels: readonly ProcessState[], write: PositionWrite): TodoProcessKey | undefined {
    const t = readTodo(key.quest, key.todoId);
    if (!t) { throw new Error(`the todo ${key.quest}/${key.todoId} is gone: the position of ${key.process} could not be written`); }
    const entries = entriesOf(t);
    const old = entryOf(entries, key.process, key.owner);
    const rest = withoutEntry(entries, key.process, key.owner);
    const process = levels[0]?.process ?? '';
    if (!process) {
        updateTodoRecord(key.quest, key.todoId, { processes: processesOf(rest) });
        return undefined;
    }
    const queuedBy = old ? entryStack(old)?.queuedBy : undefined;
    const position = positionToYaml(levels, queuedBy ? { queuedBy } : {});
    const run = write.run !== undefined ? normalizeRun(write.run) : normalizeRun(old?.run);
    const next: TodoProcessEntry = {
        ...(old ?? {}),
        process,
        ...(key.owner ? { owner: key.owner } : {}),
        ...(run !== DEFAULT_RUN ? { run } : {}),
        position,
        history: withEntryHistory(old?.history, { position, at: write.at, ...(write.by ? { by: write.by } : {}) }),
    };
    if (run === DEFAULT_RUN) { delete next.run; }
    // The entry stays where it was; a process switched (a follow-up) takes the old one's place, and an entry of the
    // new process (and owner) that was there already gives way to it.
    const clash = (e: TodoProcessEntry): boolean => e !== old && e.process === process && (e.owner || undefined) === (key.owner || undefined);
    const list = old ? entries.filter((e) => !clash(e)).map((e) => (e === old ? next : e)) : [...rest.filter((e) => !clash(e)), next];
    updateTodoRecord(key.quest, key.todoId, { processes: processesOf(list) });
    return { quest: key.quest, todoId: key.todoId, process, ...(key.owner ? { owner: key.owner } : {}) };
}

/** Write the declared variables of todo process `key` (`undefined` / `''` removes one), re-reading the todo first. */
export function writeTodoProcessVariables(key: TodoProcessKey, values: Record<string, string | undefined>): void {
    const t = readTodo(key.quest, key.todoId);
    if (!t) { return; }
    const entries = entriesOf(t);
    const old = entryOf(entries, key.process, key.owner);
    if (!old) { return; }
    const variables: Record<string, string> = { ...(old.variables ?? {}) };
    for (const [k, v] of Object.entries(values)) {
        if (v === undefined || v === '') { delete variables[k]; } else { variables[k] = v; }
    }
    const next: TodoProcessEntry = { ...old };
    if (Object.keys(variables).length) { next.variables = variables; } else { delete next.variables; }
    updateTodoRecord(key.quest, key.todoId, { processes: processesOf(withEntry(entries, next)) });
}

/** The lanes the quest's todo processes in progress name (`default` for an entry without one), each once. */
export function lanesOfTodoProcesses(quest: string): string[] {
    return [...new Set(listTodoProcesses(quest).filter((r) => r.levels[0]?.completed !== true).map((r) => r.run))];
}

/** The id of a todo created for a process: `proc<n>_<date code>-<lane>`, `<n>` the next free number of `proc`. */
export function processTodoId(quest: string, lane: string, now: Date): string {
    return nextProcessTodoId(readAllTodoRecords(quest, ALL_TODO_FILES).map((t) => t.id), normalizeRun(lane), now);
}

/**
 * A new todo carrying process `process` on lane `lane` at `levels` (the process started where no todo carried it):
 * `in-progress`, titled by `subject`, else `<process> (run <lane>)`. Answers its key.
 */
export function createProcessTodo(quest: string, o: { process: string; lane: string; levels: readonly ProcessState[]; subject?: string; variables?: Record<string, string>; now: Date; at: string; by?: string }): TodoProcessKey {
    const id = processTodoId(quest, o.lane, o.now);
    const lane = normalizeRun(o.lane);
    const position = positionToYaml(o.levels);
    const entry: TodoProcessEntry = {
        process: o.process,
        ...(lane !== DEFAULT_RUN ? { run: lane } : {}),
        position,
        ...(o.variables && Object.keys(o.variables).length ? { variables: { ...o.variables } } : {}),
        history: [{ position, at: o.at, ...(o.by ? { by: o.by } : {}) }],
    };
    createTodoRecord(quest, {
        id,
        title: o.subject?.trim() || `${o.process} (run ${lane})`,
        description: `The process ${o.process} in the lane ${lane}: its position lives in this todo's \`processes\` entry.`,
        status: 'in-progress',
        priority: 'medium',
        processes: processesOf([entry]),
    });
    return { quest, todoId: id, process: o.process };
}
