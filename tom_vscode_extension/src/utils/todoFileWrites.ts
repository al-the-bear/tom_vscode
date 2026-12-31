/**
 * The extension's one write of a todo file's whole text (idea agentkit_and_om, part Extension Migration, concept 1):
 * tom_aiom_ts_api's `commitTodoText` writes it (atomic write, read-back check, `blocking` kept in step across every
 * quest), then the extension's reaction to a todo write runs: the blocking cascade (todoBlockingCascade.ts) registers
 * itself as the after-write hook. The file access is the API's; what stays here is the reaction.
 *
 * Every writer that edits a todo file through its own YAML document (the format migrations, the dependency cleanup,
 * the process-state fill-in, the prompt todos) writes its text here; the todo manager writes through the API's
 * operations and runs the same hook.
 */

import * as fs from 'fs';
import * as path from 'path';

import {
    archiveAllCompleted as apiArchiveAllCompleted,
    archiveTodos as apiArchiveTodos,
    commitTodoText,
    deleteAllCancelled as apiDeleteAllCancelled,
    deleteTodos as apiDeleteTodos,
    restoreTodos as apiRestoreTodos,
    liveTodoFileName,
    TodoText,
    todoSiblingName,
    type BlockingChange,
    type CommittedWrite,
    type TodoMoveResult as ApiTodoMoveResult,
} from 'tom_aiom_ts_api';

import { pomContextForFile } from './pomContext';
import type { PomContext } from 'tom_aiom_ts_api';
import { todayLocalDate } from './todoDates';
import { assertTodoYamlText } from './todoYamlDocument';

/** Called after every write of a todo file (registered by todoBlockingCascade.ts). */
export type AfterTodoWriteHook = (filePath: string, beforeText: string | undefined, afterText: string, questsRoot: string) => void;
let afterTodoWriteHook: AfterTodoWriteHook | undefined;

/** Register the hook that runs after every todo-file write (one; a later call replaces it). */
export function setAfterTodoWriteHook(hook: AfterTodoWriteHook | undefined): void {
    afterTodoWriteHook = hook;
}

/** The quests folder of the window's `_ai` (as the window's layout names it), or undefined without one. */
export function todoQuestsRoot(): string | undefined {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- workspacePaths.ts loads VS Code; this module is imported without it
        return (require('./workspacePaths') as typeof import('./workspacePaths')).WsPaths.ai('quests');
    } catch {
        return undefined; // no VS Code host: no window quests folder
    }
}

/**
 * After the API wrote a todo file (from [before] to [after]): the extension's reaction, the after-write hook. A
 * failing hook is reported on the console, naming the file; the write stands.
 */
export function runAfterTodoWrite(filePath: string, before: string | null | undefined, after: string): void {
    const root = todoQuestsRoot();
    if (!root || !afterTodoWriteHook) { return; }
    try {
        afterTodoWriteHook(filePath, before ?? undefined, after, root);
    } catch (e) {
        console.warn(`[todo blocking] cascade after writing ${filePath} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
}

/**
 * The result of an API commit: a write that wrote nothing is refused with its error; one whose file stands but whose
 * `blocking` sync failed is reported on the console, naming the file. Then the after-write reaction runs.
 */
export function settleTodoCommit(filePath: string, before: string | null, after: string, done: CommittedWrite): BlockingChange[] {
    if (done.files.length === 0) { throw new Error(done.error ?? `${filePath} was not written`); }
    if (done.error) { console.warn(`[todo blocking] ${done.error}`); }
    runAfterTodoWrite(filePath, before, after);
    return done.blocking;
}

/**
 * Write a todo file's whole [text] and keep `blocking` in step across the quests of [context] (default: the file's
 * own `_ai`, {@link pomContextForFile}; a writer that walks a quests folder passes that folder's context). Text the
 * YAML parser would refuse is never written (a `TodoYamlError` naming the file and every problem).
 */
export function writeTodoFileText(filePath: string, text: string, context: PomContext = pomContextForFile(filePath)): BlockingChange[] {
    assertTodoYamlText(filePath, text);
    let before: string | null;
    try { before = fs.readFileSync(filePath, 'utf8'); } catch { before = null; }
    const done = commitTodoText(context, filePath, before, text, () => true);
    return settleTodoCommit(filePath, before, text, done);
}

// ============================================================================
// The retire reaction (release_cycles 02b_rcy1d)
// ============================================================================

/** A todo leaving the live files (archived, deleted, or erased) with its `processes` entries. */
export interface RetiredTodo {
    /** The quest whose folder holds the file. */
    quest: string;
    id: string;
    /** Its `processes` entries as the file held them. */
    processes: unknown[];
    kind: 'archived' | 'deleted' | 'erased';
    /** A reference entry's record (`<quest>/<id>`): a pointer left the live files. */
    ref?: string;
}

const retiredListeners = new Set<(todos: RetiredTodo[]) => void>();

/**
 * Listen to every todo leaving the live files, with or without processes (a partner pointer deleted: services/
 * partnerMembers.ts). Answers the function that stops listening.
 */
export function addTodoRetiredListener(listener: (todos: RetiredTodo[]) => void): () => void {
    retiredListeners.add(listener);
    return () => { retiredListeners.delete(listener); };
}

let todoRetiredHook: ((todos: RetiredTodo[]) => void) | undefined;

/**
 * Install what happens when todos with `processes` entries leave the live files (services/todoProcessRetire.ts: a
 * process in progress is ended — its queue items removed, a Q&A journal entry; activation). Returns the previous one.
 */
export function setTodoRetiredHook(hook: ((todos: RetiredTodo[]) => void) | undefined): typeof todoRetiredHook {
    const before = todoRetiredHook;
    todoRetiredHook = hook;
    return before;
}

/** Tell the listeners and the hook about the retired todos (a failing one never fails the move). */
export function notifyTodosRetired(todos: RetiredTodo[]): void {
    for (const listener of retiredListeners) {
        try { listener(todos); } catch { /* the move stands; a listener reports its own trouble */ }
    }
    const withProcesses = todos.filter((t) => t.processes.length > 0);
    if (!withProcesses.length || !todoRetiredHook) { return; }
    try { todoRetiredHook(withProcesses); } catch { /* the move stands; the hook reports its own trouble */ }
}

// ============================================================================
// Archive, delete and restore: the API's moves, then the reactions
// ============================================================================

/**
 * How a move is made: whatever the status (the todo panel's Archive / Delete on the user's selection). Every move is
 * stamped with the local date (`todayLocalDate`), as the extension's todo writers date everything.
 */
export interface TodoMoveOptions {
    anyStatus?: boolean;
}

/** A todo a move did not take, with the reason. */
export interface TodoMoveSkip {
    id: string;
    reason: string;
}

/** What a move did, for the todo panel and the tools: the ids moved, replaced and skipped, the target file. */
export interface TodoMoveResult {
    /** The ids moved to the target file. */
    moved: string[];
    /** The moved ids the target held already (a copy left by an interrupted move), replaced in place. */
    replaced: string[];
    /** The ids asked for (or matched) but not moved, with reasons. */
    skipped: TodoMoveSkip[];
    /** The target sibling (or live) file; '' when the whole move was refused. */
    targetFile: string;
    /** Set when the move was refused or failed; a move whose `blocking` sync failed stands (reported on the console). */
    error?: string;
}

/** The ids of the todo file [filePath] (none when it does not exist). */
function todoIdsIn(filePath: string): Set<string> {
    if (!fs.existsSync(filePath)) { return new Set(); }
    return new Set(TodoText.parse(fs.readFileSync(filePath, 'utf8')).entries.map((e) => String(e.raw.id)));
}

/**
 * A move whose read-back check failed (code `check`: a write lost to another writer of the file) is not reported as a
 * result: it throws, naming the ids that did not reach the target and those still in the source (SCC84). Running the
 * move again reconciles it: the target is keyed by id.
 */
function assertMoveComplete(sourceFile: string, target: string, result: ApiTodoMoveResult, attempted: readonly string[]): void {
    if (result.ok || result.code !== 'check') { return; }
    const targetFile = result.targetFile || target;
    const ids = result.moved.length ? result.moved : attempted;
    let inTarget: Set<string>;
    let inSource: Set<string>;
    try {
        inTarget = todoIdsIn(targetFile);
        inSource = todoIdsIn(sourceFile);
    } catch (err) {
        throw new Error(
            `The move wrote ${ids.length} todo(s), but the files could not be re-read to confirm it: ${(err as Error).message}. ` +
            `The move is NOT confirmed — inspect both files before trusting the result.`,
        );
    }
    const missing = ids.filter((id) => !inTarget.has(id));
    const stillInSource = ids.filter((id) => inSource.has(id));
    const parts: string[] = [];
    if (missing.length) { parts.push(`did not reach ${path.basename(targetFile)}: ${missing.join(', ')}`); }
    if (stillInSource.length) { parts.push(`are still in ${path.basename(sourceFile)}: ${stillInSource.join(', ')}`); }
    throw new Error(
        `The move reported success but is only half done — ${parts.length ? parts.join('; ') : result.error}. ` +
        `Re-run it: the target write is keyed by id, so a re-run reconciles the copy it finds instead of adding a second one.`,
    );
}

/** After an API move: the after-write reaction for each file it wrote, then the retire listeners; its summary. */
function settleMove(result: ApiTodoMoveResult, sourceFile: string, target: string, attempted: readonly string[] = []): TodoMoveResult {
    for (const f of result.files) { runAfterTodoWrite(f.path, f.before, f.after); }
    assertMoveComplete(sourceFile, target, result, attempted.filter((id) => !result.skipped.some((s) => s.id === id)));
    if (result.retired.length) {
        notifyTodosRetired(result.retired.map((t) => ({ ...t, processes: [...t.processes] })));
    }
    if (!result.ok && result.code === 'blocking') { console.warn(`[todo blocking] ${result.error}`); }
    return {
        moved: [...result.moved],
        replaced: [...result.replaced],
        skipped: result.skipped.map((s) => ({ id: s.id, reason: s.reason })),
        // The API answers the file at its real path (through a linked `_ai`); the caller gets it beside its source.
        targetFile: result.targetFile ? path.join(path.dirname(sourceFile), path.basename(result.targetFile)) : '',
        ...(!result.ok && result.code !== 'blocking' && result.error ? { error: result.error } : {}),
    };
}

/**
 * Archive todos [ids] of [filePath] to its `-archived` sibling: completed ones (any with `anyStatus`), a completed
 * generated wrapper of a moved todo along; the queue run's `last_answer` dropped, an undated completed todo dated.
 */
export function archiveTodos(filePath: string, ids: readonly string[], options: TodoMoveOptions = {}): TodoMoveResult {
    return settleMove(apiArchiveTodos(pomContextForFile(filePath), filePath, ids, { anyStatus: options.anyStatus === true, dropLastAnswer: true, dateCompleted: true, date: todayLocalDate() }), filePath, todoSiblingName(filePath, 'archive'), ids);
}

/** Delete todos [ids] of [filePath] to its `-deleted` sibling: not completed ones (any with `anyStatus`). */
export function deleteTodos(filePath: string, ids: readonly string[], options: TodoMoveOptions = {}): TodoMoveResult {
    return settleMove(apiDeleteTodos(pomContextForFile(filePath), filePath, ids, { anyStatus: options.anyStatus === true, date: todayLocalDate() }), filePath, todoSiblingName(filePath, 'delete'), ids);
}

/** Archive every completed todo of [filePath]. */
export function archiveAllCompleted(filePath: string): TodoMoveResult {
    return settleMove(apiArchiveAllCompleted(pomContextForFile(filePath), filePath, { dropLastAnswer: true, dateCompleted: true, date: todayLocalDate() }), filePath, todoSiblingName(filePath, 'archive'));
}

/** Delete every cancelled todo of [filePath]. */
export function deleteAllCancelled(filePath: string): TodoMoveResult {
    return settleMove(apiDeleteAllCancelled(pomContextForFile(filePath), filePath, { date: todayLocalDate() }), filePath, todoSiblingName(filePath, 'delete'));
}

/** Restore todos [ids] of the `-archived` / `-deleted` sibling [filePath] into its live file. */
export function restoreTodos(filePath: string, ids: readonly string[]): TodoMoveResult {
    return settleMove(apiRestoreTodos(pomContextForFile(filePath), filePath, ids, { date: todayLocalDate() }), filePath, liveTodoFileName(filePath), ids);
}
