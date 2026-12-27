/**
 * The run state files' migration on every machine (release_cycles 02b_rcy2). The `_ai` format migration runs on one
 * machine and moves the run state files into todos (utils/processStateMigration.ts); the run variables and the queue
 * files are machine-local, so the other machines miss what they held. At every start, behind the format migration's
 * start gate (before the process state and the queue start), this:
 *
 *   - gives each todo with `migrated_from` the declared process variables its entry lacks, from this machine's run
 *     variable file of the run it was migrated from;
 *   - links this machine's staged and pending queue items of that run's process to the todo;
 *   - migrates a run state file still in a quest's `config/` (a todo write that failed, a file a reconcile brought
 *     back: one a todo names already moves to `config/migrated/` without a todo).
 *
 * It writes nothing when nothing is missing. vscode-free.
 */

import * as fs from 'fs';
import * as path from 'path';
import { parse as parseYaml, parseDocument } from 'yaml';

import { acquireConfigLock } from '../utils/lockedConfigWrite';
import { DEFAULT_RUN } from '../utils/processRuns';
import { positionFromYaml } from '../utils/processStateYaml';
import { runOfStateFile } from '../utils/legacyProcessStateFiles';
import { isArchivedOrDeletedTodoFile } from '../utils/todoArchiveNames';
import { writeTodoFileText } from '../utils/todoBlockingSync';
import { todoYamlText } from '../utils/todoYamlDocument';
import {
    MIGRATED_FROM_FIELD,
    linkProcessQueueItems,
    migrateProcessStateFiles,
    processVariablesOf,
    runVariables,
    type MigratedStateFile,
} from '../utils/processStateMigration';

/** What the fill-in did for one migrated todo. */
export interface FilledInTodo {
    quest: string;
    todoId: string;
    /** The variables given to its entry. */
    variables: string[];
    /** The queue items linked to it. */
    queueItems: string[];
}

export interface FillInResult {
    filled: FilledInTodo[];
    /** The state files migrated (or moved) now. */
    migrated: MigratedStateFile[];
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function list(folder: string): string[] {
    try { return fs.readdirSync(folder).sort(); } catch { return []; }
}

/** The variables of `entry` given to the todo `todoId` of `file`, under its lock. False when it was not there. */
function writeVariables(file: string, todoId: string, process: string, variables: Record<string, string>): boolean {
    const release = acquireConfigLock(file);
    try {
        const doc = parseDocument(fs.readFileSync(file, 'utf8'));
        const todos = doc.toJS()?.todos as Array<Record<string, unknown>> | undefined;
        const index = todos?.findIndex((t) => t?.id === todoId) ?? -1;
        if (index < 0) { return false; }
        const entries = Array.isArray(todos![index].processes) ? todos![index].processes as unknown[] : [];
        const at = entries.findIndex((e) => isObject(e) && e.process === process);
        if (at < 0) { return false; }
        const own = isObject((entries[at] as Record<string, unknown>).variables) ? (entries[at] as { variables: Record<string, string> }).variables : {};
        doc.setIn(['todos', index, 'processes', at, 'variables'], { ...variables, ...own });
        writeTodoFileText(file, todoYamlText(doc));
        return true;
    } finally {
        release();
    }
}

/** Fill in one quest. */
function fillInQuest(aiRoot: string, quest: string, hostSlug: string, now: Date, out: FillInResult): void {
    const questFolder = path.join(aiRoot, 'quests', quest);
    // A state file still in config/: migrate it now (the migration checks again under the todo file's lock).
    const leftover = list(path.join(questFolder, 'config')).some((n) => runOfStateFile(quest, n) !== null);
    if (leftover) {
        out.migrated.push(...migrateProcessStateFiles({ aiRoot, quest, hostSlug, apply: true, now })
            .filter((r) => r.outcome !== 'unparsable' && r.outcome !== 'writeFailed'));
    }
    for (const name of list(questFolder).filter((n) => n.endsWith('.todo.yaml') && !isArchivedOrDeletedTodoFile(n))) {
        const file = path.join(questFolder, name);
        let todos: unknown[];
        try { todos = (parseYaml(fs.readFileSync(file, 'utf8')) as { todos?: unknown[] } | null)?.todos ?? []; } catch { continue; }
        for (const t of todos) {
            if (!isObject(t) || typeof t[MIGRATED_FROM_FIELD] !== 'string' || typeof t.id !== 'string') { continue; }
            const run = runOfStateFile(quest, path.basename(t[MIGRATED_FROM_FIELD] as string));
            const entry = Array.isArray(t.processes) ? t.processes.find((e) => isObject(e) && typeof e.process === 'string' && e.process) as Record<string, unknown> | undefined : undefined;
            if (run === null || !entry) { continue; }
            const process = entry.process as string;
            const lane = typeof entry.run === 'string' && entry.run ? entry.run : DEFAULT_RUN;
            const have = isObject(entry.variables) ? entry.variables : {};
            const found = processVariablesOf(aiRoot, process, runVariables(aiRoot, quest, hostSlug, run));
            const missing = Object.fromEntries(Object.entries(found).filter(([k]) => have[k] === undefined));
            const variables = Object.keys(missing).length && writeVariables(file, t.id, process, missing) ? Object.keys(missing) : [];
            const levels = positionFromYaml(entry.position).levels;
            const queueItems = linkProcessQueueItems({ aiRoot, quest, run, lane, process, todoId: t.id, top: levels[levels.length - 1], apply: true });
            if (variables.length || queueItems.length) { out.filled.push({ quest, todoId: t.id, variables, queueItems }); }
        }
    }
}

/** Fill in every quest of `aiRoot` on this machine (`hostSlug`). Answers what it wrote; nothing missing, nothing. */
export function fillInMigratedProcesses(o: { aiRoot: string; hostSlug: string; now?: Date }): FillInResult {
    const out: FillInResult = { filled: [], migrated: [] };
    const now = o.now ?? new Date();
    for (const quest of list(path.join(o.aiRoot, 'quests'))) {
        if (!fs.statSync(path.join(o.aiRoot, 'quests', quest)).isDirectory()) { continue; }
        try {
            fillInQuest(o.aiRoot, quest, o.hostSlug, now, out);
        } catch (e) {
            // One quest's trouble stops no other quest, and never the start.
            console.warn(`[process state fill-in] ${quest}: ${(e as Error).message}`);
        }
    }
    return out;
}

/** The lines a notification lists for `result` (empty: nothing to tell). */
export function fillInLines(result: FillInResult): string[] {
    return [
        ...result.migrated.map((r) => `${r.quest}: ${r.outcome === 'todo' ? `run ${r.run} (${r.process}) -> todo ${r.todoId}` : `${r.file} -> config/migrated/`}`),
        ...result.filled.map((f) => `${f.quest}/${f.todoId}: ${[f.variables.length ? `variables ${f.variables.join(', ')}` : '', f.queueItems.length ? `queue items linked: ${f.queueItems.join(', ')}` : ''].filter(Boolean).join('; ')}`),
    ];
}
