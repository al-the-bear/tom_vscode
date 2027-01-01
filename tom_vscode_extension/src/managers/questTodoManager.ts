/**
 * QuestTodoManager — reads and writes quest YAML todo files using the
 * `yaml` package's document API to preserve formatting, comments, and
 * anchors exactly as specified in chat_enhancements.md §1.3.
 *
 * File structure:
 *   _ai/quests/{questId}/
 *   ├── todos.{questId}.todo.yaml          # main quest todo file
 *   └── {YYYYMMDD}_{HHMM}_{winId}.todo.yaml  # session-scoped
 *
 * The existing JSON-schema (`todo.schema.json`) defines the shape of
 * each todo item.  This manager does NOT change the schema — it reads
 * and writes YAML that conforms to it.
 */

import { groupCompletionWarning, memberDone } from '../utils/groupOpenMembers';
import { layoutWorkspaceFolder } from '../utils/workspaceLayout';
import * as fs from 'fs';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { AiomFormatError, TodoRecord } from 'tom_aiom_ts';
import type { TodoForQueueItem } from '../utils/todoQueueItems';
import type { TodoProcessEntry } from '../utils/todoReleaseModel';
import { commitTodoText, filedStatus, qualifiedTodoAddress, resolveQuestTodo, normaliseTodoDecisions, releasedStatus, statusForNewOpenDecision, TodoText, TodoTextFormatError, yamlEntry, type TodoDecisionEntry as TodoDecision } from 'tom_aiom_ts_api';
import { WsPaths } from '../utils/workspacePaths';
import { normalizeAspectChoices } from '../utils/aspectChoices';
import { normalizeTodoChatVariables } from '../utils/todoRunSettings';
import { TODO_RELEASE_MODEL_KEYS } from '../utils/todoReleaseModel';
import { TodoResolver } from '../utils/todoResolver';
import { liveTodoSource } from '../services/todoResolverLive';
import { TODO_ORCHESTRATION_FIELDS, toTodoDate, todayLocalDate, withTodoDates, type TodoOrchestrationField } from '../utils/todoDates';
import { ISO_DURATION } from '../utils/todoFormSave';
import { coarseProjectType, listedProjects } from '../services/workspaceProjects';
import { archiveTodos as archiveTodosInFile, deleteTodos as deleteTodosInFile, notifyTodosRetired, settleTodoCommit, todoQuestsRoot, type TodoMoveResult as TodoFileMoveResult } from '../utils/todoFileWrites';
import { pomContextForFile } from '../utils/pomContext';
import { ALL_TODO_FILES, deletedTodoFileName, isArchivedOrDeletedTodoFile, isSuggestedTodoFile, matchesTodoFileScope, type TodoFileScope } from '../utils/todoArchiveNames';
import { parseTodoYaml } from '../utils/todoYamlDocument';
import { formatRepeatMoment, parseRepeatMoment, repeatRuleError, type TodoRepeat } from '../utils/todoRepeat';
import { applySnooze, type SnoozeTarget } from '../utils/todoSnooze';
import {
    acknowledgedStamp, advanceRemind, firstRemind, isRemindDue, isReminderEntryDue, moveOnManualRepeat, remindersError, remindRuleError,
    repeatOnDoneWithReminders, ringsAtAll, sameReminderEntry, type RepeatMove, type RepeatMovedTodo, type TodoReminderEntry,
} from '../utils/todoRemind';
import { groupInsertIndex, todoIdInputError, todoIdPrefix, validateTodoPrefix } from '../utils/todoDestinationPicker';
import { emitNotifications } from '../services/notificationLog';
import { todoCreatedDraft, todoUpdateDraft } from '../utils/notificationDrafts';
// Registers the hook by which blocked todos follow their blockers, and groups their members, on every write (vscimpb121, vscimpb125).
import { applyBlockingCascade, setGroupCompletedHook, todoPartOf as todoPartOfIn } from '../utils/todoBlockingCascade';
import { todoIdRuleError, todoIdsRuleError } from '../utils/todoIdRule';
import { isCompletion } from '../utils/todoOnDoneRun';
import { userTodoDraft } from '../services/userNotificationEmitter';
import {
    buildFiledBy, normaliseOnDone, onDoneTargetEntry, onDoneTargetRef,
    type FiledByContext, type TodoFiledBy, type TodoOnDone,
} from '../utils/todoOnDone';

export { normaliseTodoDecisions, isDecisionResolved, hasUnresolvedDecisions, type TodoDecisionEntry as TodoDecision } from 'tom_aiom_ts_api';

// Archive/delete move operations (TRA01): tom_aiom_ts_api's moves with the extension's reactions
// (utils/todoFileWrites.ts), surfaced here as manager API.
export {
    archiveTodos,
    deleteTodos,
    archiveAllCompleted,
    deleteAllCancelled,
    restoreTodos,
    type TodoMoveOptions,
    type TodoMoveResult,
    type TodoMoveSkip,
} from '../utils/todoFileWrites';
export {
    ALL_TODO_FILES,
    archivedTodoFileName,
    deletedTodoFileName,
    isArchivedOrDeletedTodoFile,
    isArchivedTodoFile,
    isDeletedTodoFile,
    isSuggestedTodoFile,
    suggestedTodoFileName,
    matchesTodoFileScope,
    type TodoFileScope,
} from '../utils/todoArchiveNames';

// ============================================================================
// Types (mirrors todo.schema.json)
// ============================================================================

/**
 * A todo in its file form: the keys of todo.schema.json as the file holds them. The private layer the record
 * functions sit on (the reader normalises an entry into it, the builder and the updater write it), and what the
 * `...FromJson` writers take: input that is itself the file form (a tool's arguments, the todo panel's form, a
 * script's todo). Callers read and write todos as records ({@link QuestTodoRecord}).
 */
export type TodoJson = {
    id: string;
    status?: string;
    title?: string;
    description?: string;
    product?: string;
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
    user_action?: boolean;
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
    comprised_of?: string[];
    /** Run time: the file it was read from (not in the file). */
    _sourceFile?: string;
    /** Never a record: a record passed where the file form is expected is refused (`todoJsonOf` / `todoFileFormOf` give it). */
    toJson?: never;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the other keys: checked by the builder and the updater
    [key: string]: any;
};

/** Changes to a todo in its file form: a key's value replaces it, `''` / `null` / `[]` removes it (the updater's rules). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- as TodoJson
export type TodoJsonUpdates = { [key: string]: any };

// ============================================================================
// Helpers
// ============================================================================

/**
 * The workspace folder (the layout's), '' without one: the workspace-level
 * todo files and walks, and the projects. Quest data is read under the `_ai`
 * root ({@link aiRootOrEmpty}).
 */
function workspaceFolder(): string {
    return layoutWorkspaceFolder() ?? '';
}

/** The `_ai` root (the layout's, as opened), '' without one. */
function aiRootOrEmpty(): string {
    return WsPaths.aiRoot ?? '';
}

/** Why `id` is no todo id by the workspace's todo schema (utils/todoIdRule), or undefined. */
export function todoIdRefusal(id: string): string | undefined {
    return todoIdRuleError(id, aiRootOrEmpty());
}

/** {@link todoIdRefusal} for several ids, each refused one named. */
export function todoIdsRefusal(ids: Iterable<string>): string | undefined {
    return todoIdsRuleError(ids, aiRootOrEmpty());
}

/**
 * The todo ids committed at HEAD in the repository holding `dir` (every
 * `*.todo.yaml` of it, so an id moved to another quest's file counts), or
 * undefined when that cannot be read (no git, no repository, no HEAD). Cached
 * per repository and HEAD commit: the group rename's input box dry-runs on
 * every keystroke.
 */
const committedIdsCache = new Map<string, Set<string>>();
export function committedTodoIds(dir: string): Set<string> | undefined {
    const run = (args: string[]): { status: number | null; stdout: string } => {
        const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
        return { status: r.error ? null : r.status, stdout: r.stdout ?? '' };
    };
    const head = run(['rev-parse', '--show-toplevel', 'HEAD']);
    if (head.status !== 0) { return undefined; }
    const key = head.stdout.trim();
    const cached = committedIdsCache.get(key);
    if (cached) { return cached; }
    const grep = run(['grep', '-h', '-I', '-E', '^[[:space:]]*-?[[:space:]]*id:[[:space:]]', 'HEAD', '--', ':(top,glob)**/*.todo.yaml']);
    if (grep.status !== 0 && grep.status !== 1) { return undefined; }
    const ids = new Set<string>();
    for (const line of grep.stdout.split('\n')) {
        const m = /id:\s*['"]?([^\s'"#]+)/.exec(line);
        if (m) { ids.add(m[1]); }
    }
    committedIdsCache.set(key, ids);
    return ids;
}

/**
 * Whether renaming todo `oldId` of quest `questId` leaves a stub under it: only
 * an id the `_ai` commit guard would miss — one committed at HEAD (`committed`,
 * from {@link committedTodoIds}; unknown counts as committed). An id that never
 * was committed vanishes unnoticed, and one the schema refuses never was.
 */
function renameNeedsStub(oldId: string, committed: ReadonlySet<string> | undefined): boolean {
    if (todoIdRefusal(oldId)) { return false; }
    return committed === undefined || committed.has(oldId);
}

function questFolder(questId: string): string {
    return WsPaths.ai('quests', questId) || path.join(aiRootOrEmpty(), 'quests', questId);
}

/**
 * Return the todo YAML files of a quest, scoped by `scope` (TRA13).
 *
 * By default this lists the LIVE todo files only — the quest and session
 * files. The `-archived` / `-deleted` terminal siblings are retired and
 * are excluded unless the caller asks for them; see `TodoFileScope`.
 */
export function listTodoFiles(questId: string, scope?: TodoFileScope): string[] {
    const folder = questFolder(questId);
    if (!fs.existsSync(folder)) { return []; }
    return fs.readdirSync(folder).filter(f =>
        f.endsWith('.todo.yaml') && matchesTodoFileScope(f, scope),
    ).sort();
}

/** Persistent todo file path. */
export function persistentTodoPath(questId: string): string {
    return path.join(questFolder(questId), `todos.${questId}.todo.yaml`);
}

/**
 * The todo file a caller names for a quest: an absolute path as it is, a bare
 * file name in the quest folder, a path with a `/` relative to the workspace
 * root; none is the quest's own `todos.<quest>.todo.yaml`. Callers outside the
 * extension (the scripting bridge) name files these three ways; read relative
 * to the process's working directory a bare name found nothing.
 */
export function questTodoFilePath(questId: string, file?: string): string {
    if (!file) { return persistentTodoPath(questId); }
    if (path.isAbsolute(file)) { return file; }
    return file.includes('/') ? path.join(workspaceFolder(), file) : path.join(questFolder(questId), file);
}

/**
 * A workspace-level todo file a caller names: an absolute path as it is, any
 * other path relative to the workspace root (the shape `listWorkspaceTodoFiles`
 * answers); none is `<workspace root>/workspace.todo.yaml`.
 */
export function workspaceTodoFilePath(file?: string): string {
    if (!file) { return path.join(workspaceFolder(), 'workspace.todo.yaml'); }
    return path.isAbsolute(file) ? file : path.join(workspaceFolder(), file);
}

/**
 * Remove one todo recoverably, the way the todo panel and the todo tools do: a
 * completed todo to the file's `-archived` sibling (completed todos are only
 * ever archived), any other to its `-deleted` sibling. A missing todo is
 * reported in `skipped`.
 */
export function moveTodoToSiblingByStatus(filePath: string, todoId: string): TodoFileMoveResult {
    const todo = findTodoByIdInFileJson(filePath, todoId);
    return todo?.status === 'completed'
        ? archiveTodosInFile(filePath, [todoId])
        : deleteTodosInFile(filePath, [todoId]);
}

// ============================================================================
// YAML document helpers
// ============================================================================

/**
 * A todo's plain map, edited key by key. The API writes it back as a text splice (`TodoText.withItem`): only the
 * changed keys' lines differ, comments and unknown keys stay.
 */
class TodoEdit {
    constructor(readonly map: Record<string, unknown>) {}
    get(key: string): unknown { return this.map[key]; }
    /** Set [key] to [value] without its `undefined` parts (undefined itself removes the key). */
    set(key: string, value: unknown): void {
        if (value === undefined) { delete this.map[key]; } else { this.map[key] = withoutUndefined(value); }
    }
    delete(key: string): void { delete this.map[key]; }
    has(key: string): boolean { return Object.prototype.hasOwnProperty.call(this.map, key); }
}

/**
 * [value] without the `undefined` entries of its maps (an array's stay, as null), as a YAML document's `createNode`
 * left them out: tom_aiom_ts_api's writer writes an `undefined` value as `null` (a reference read as
 * `{type, path, url, …}` with only `path` set must be written back as `{path}`).
 */
function withoutUndefined(value: unknown): unknown {
    if (Array.isArray(value)) { return value.map((v) => (v === undefined ? v : withoutUndefined(v))); }
    if (!isPlainMap(value)) { return value; }
    return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => [k, withoutUndefined(v)]));
}

/** A todo file's text and its parse. */
interface TodoFileText {
    readonly text: string;
    readonly parsed: TodoText;
}

/**
 * Read a todo file for an edit. Refuses a file the parser found problems in (a `TodoYamlError` naming the file and
 * every problem) and one without a `todos` list (the splice cannot edit it).
 */
function readTodoFileText(filePath: string): TodoFileText {
    const text = fs.readFileSync(filePath, 'utf8');
    const parsed = parseTodoText(filePath, text);
    if (!parsed) { throw new Error(`${filePath} holds no todos list; it cannot be edited as a todo file.`); }
    return { text, parsed };
}

/**
 * Write [after] over [filePath] (whose text was [before]; null: a new file) through tom_aiom_ts_api: an atomic write,
 * read back and checked with [holds], `blocking` kept in step across every quest; then the extension's after-write
 * reaction (the blocking cascade).
 */
function commitTodoFile(filePath: string, before: string | null, after: string, holds: (text: TodoText) => boolean = () => true): void {
    if (after === before) { return; }
    const done = commitTodoText(pomContextForFile(filePath), filePath, before, after, holds);
    if (done.files.length === 0 && done.error) {
        // A write lost to another writer of the file: the API read it back, found it gone and put the old text back.
        // The check after every call of this function (assertTodoPersisted / assertTodoFieldsPersisted, held by
        // todoWriteSitesGuard.test.ts) reports it, naming the todo and the fields; any other failure is thrown here.
        let onDisk: string | null;
        try { onDisk = fs.readFileSync(filePath, 'utf8'); } catch { onDisk = null; }
        if (onDisk !== after) {
            console.warn(`[todo write] ${done.error}`);
            return;
        }
    }
    settleTodoCommit(filePath, before, after, done);
}

/** [text] with the file-level `updated` set to today. */
function withFileUpdated(text: string): string {
    return TodoText.parse(text).withFileKey('updated', todayLocalDate());
}

/**
 * Todo [todoId] of [file] edited by [mutate] on a copy of its plain map, the todo's own `updated` stamped with today
 * when [stampTodo]: the new text (the file's `updated` stamped too), the todo before and after; undefined when the
 * file holds no such todo.
 */
function editedTodoText(
    file: TodoFileText,
    todoId: string,
    mutate: (item: TodoEdit) => void,
    stampTodo = true,
): { text: string; before: Record<string, unknown>; after: Record<string, unknown> } | undefined {
    const entry = file.parsed.entryFor(todoId);
    if (!entry) { return undefined; }
    const before = structuredClone(entry.raw) as Record<string, unknown>;
    const item = new TodoEdit(structuredClone(entry.raw) as Record<string, unknown>);
    mutate(item);
    if (stampTodo) { item.set('updated', todayLocalDate()); }
    const edited = file.parsed.withItem(entry.index, item.map);
    return { text: edited === file.text ? edited : withFileUpdated(edited), before, after: item.map };
}

/**
 * Remove todo [todoId] from [filePath] (the file's `updated` stamped), through the API's commit: its plain map as it
 * was, or undefined when the file holds no such todo.
 */
function removeTodoEntry(filePath: string, todoId: string): Record<string, unknown> | undefined {
    if (!fs.existsSync(filePath)) { return undefined; }
    const file = readTodoFileText(filePath);
    const entry = file.parsed.entryFor(todoId);
    if (!entry) { return undefined; }
    commitTodoFile(filePath, file.text, withFileUpdated(file.parsed.withoutTodo(entry.index)), (t) => t.entryFor(todoId) === null);
    return structuredClone(entry.raw) as Record<string, unknown>;
}

/**
 * Edit the todos of [filePath] in place: [mutate] gets each todo's plain map and its id and answers whether it
 * changed it. One commit for the file (no `updated` stamps); answers the changed todos' maps by id ([write] false:
 * nothing written, the count only).
 */
function editTodosInFile(
    filePath: string,
    mutate: (item: TodoEdit, id: string) => boolean,
    write = true,
): Map<string, Record<string, unknown>> {
    const file = readTodoFileText(filePath);
    let text = file.text;
    const changed = new Map<string, Record<string, unknown>>();
    file.parsed.entries.forEach((_, index) => {
        const parsed = TodoText.parse(text);
        const entry = parsed.entries[index];
        const item = new TodoEdit(structuredClone(entry.raw) as Record<string, unknown>);
        if (!mutate(item, String(entry.raw.id ?? ''))) { return; }
        changed.set(String(item.get('id') ?? ''), item.map);
        text = parsed.withItem(index, item.map);
    });
    if (write && text !== file.text) { commitTodoFile(filePath, file.text, text); }
    return changed;
}

/** Map every string of the list [value] through [next] (undefined: unchanged); answers the new list and the count. */
function mapStringList(value: unknown, next: (entry: string) => string | undefined): { list: unknown[]; changed: number } | undefined {
    if (!Array.isArray(value)) { return undefined; }
    let changed = 0;
    const list = value.map((entry: unknown) => {
        if (typeof entry !== 'string') { return entry; }
        const to = next(entry);
        if (to === undefined || to === entry) { return entry; }
        changed++;
        return to;
    });
    return { list, changed };
}

/**
 * Confirm a mutation that has just been written actually reached disk.
 *
 * The todo tools answer `ok: true` with the whole record echoed back, and every
 * caller reasonably reads that as durable. It was not. A `tomAi_createQuestTodo`
 * call returned success with the full todo in its response and the todo was in
 * no `*.todo.yaml` file afterwards — archived and deleted siblings included. It
 * survived only because a neighbouring todo's notes happened to mention the id.
 * A confirmation that is not verified is worse than no confirmation, so each
 * write now re-reads the file and checks the invariant it just established.
 *
 * WHAT THIS IS NOT. It is not protection against an in-process race, because
 * there is none to protect against: every mutator in this file is synchronous
 * from `loadDocument` through `writeFileSync`, with no `await` anywhere in the
 * module, so two calls inside one extension host cannot interleave their
 * read-modify-write. A mutex keyed on the file path — the obvious fix, and the
 * one originally proposed — would serialise operations that are already
 * serial.
 *
 * WHAT IT DOES CATCH is a write lost to anything OUTSIDE this process, which is
 * the only explanation left: another extension host writing the same file over
 * the shared `_ai` clone, a panel saving a stale whole-file buffer, or a git
 * merge driver rewriting the file underneath us. None of those is reachable
 * from a lock, and all of them are visible to a re-read.
 */
function assertTodoPersisted(
    filePath: string,
    todoId: string,
    expected: 'present' | 'absent',
    operation: string,
): void {
    let onDisk: TodoFileText;
    try {
        onDisk = readTodoFileText(filePath);
    } catch (err) {
        throw new Error(
            `${operation} wrote "${todoId}" to ${path.basename(filePath)}, but the file ` +
            `could not be re-read to confirm it: ${(err as Error).message}. The write ` +
            `is NOT confirmed — inspect the file before trusting either outcome.`,
        );
    }
    const present = onDisk.parsed.entries.some((e) => String(e.raw.id) === todoId);
    if (present === (expected === 'present')) { return; }

    throw new Error(
        expected === 'present'
            ? `${operation} reported success for "${todoId}" but the todo is not in ` +
              `${path.basename(filePath)} when the file is read back. The write was lost — ` +
              `most likely overwritten by another writer of this file. Nothing was saved; ` +
              `retry, and check whether another window or process is editing the same quest.`
            : `${operation} reported success for "${todoId}" but the todo is STILL in ` +
              `${path.basename(filePath)} when the file is read back. The removal was lost — ` +
              `most likely overwritten by another writer of this file.`,
    );
}

/**
 * Confirm the FIELDS a mutation just wrote are readable back, not only that the
 * record exists.
 *
 * WHY THE PRESENCE CHECK ABOVE IS NOT ENOUGH, measured rather than argued. A
 * lost CREATE leaves the todo missing, which `assertTodoPersisted` catches. A
 * lost UPDATE leaves the todo PRESENT with its old content, so presence proves
 * nothing and the caller is told the edit landed while the file holds the
 * previous text. Nothing is absent, no grep comes up empty, and the only
 * symptom is that the change quietly is not there.
 *
 * IT IS NOT HYPOTHETICAL. `createTodoJson` accepted `scope`, `references`,
 * `blocked_by`, `completed_date` and `completed_by`, echoed all five back in a
 * `{ok: true}` response, and wrote NONE of them — its plain-object builder
 * simply had no branch for them, while `createTodoJsonInFile` beside it did. Every
 * todo created through `tomAi_createQuestTodo` lost its scope and references
 * that way, and the presence check passed on every one of them because the id
 * was there. This function is what turns that class of loss into an error.
 *
 * WHAT IT COMPARES, and why it is not the conservative "one scalar" the plan
 * called for. The fear was FALSE FAILURES from normalisation — that a correct
 * write would not compare equal after a YAML round trip, and a verification
 * that cries wolf gets deleted, taking the working checks with it. Measured on
 * this package's own writer: a plain string round-trips byte-for-byte through
 * folded blocks, blank lines, indented continuations, tabs, leading spaces and
 * a trailing newline; so do string arrays and normalised decisions. Ten of ten
 * cases, exactly equal.
 *
 * So the conservative plan was not merely cautious, it was aimed away from the
 * defect: comparing one representative SCALAR would never have looked at
 * `scope` or `references`, which is where the loss was.
 *
 * THE FOUR REAL NORMALISATIONS, each measured, each narrow:
 *
 *   1. An empty value is a DELETE. The writers turn `''`, `[]` and an empty
 *      scope into an absent key on purpose, so "wrote empty, read nothing" is
 *      success rather than loss.
 *   2. `scope` is rebuilt from a known subset of keys and re-emitted in the
 *      reader's own order, so it is compared key by key over that subset
 *      rather than by serialised shape.
 *   3. The value compared is what the WRITER computed, not what the caller
 *      passed — `decisions` is normalised on the way in, and comparing against
 *      the raw input would fail on every correct write.
 *   4. Object keys compare as a set: a reference written `{path, lines,
 *      description}` reads back `{path, description, lines}`.
 *
 * A value this cannot compare is SKIPPED rather than guessed at. That is the
 * one place the original caution survives: a silent skip loses a check, an
 * invented comparison loses the whole mechanism.
 */
function assertTodoFieldsPersisted(
    filePath: string,
    todoId: string,
    written: Record<string, unknown>,
    operation: string,
): void {
    const onDisk = findTodoByIdInFileJson(filePath, todoId);
    if (!onDisk) {
        // `assertTodoPersisted` owns absence and says it better; do not report
        // the same fault twice in different words.
        return;
    }

    const mismatches: string[] = [];
    for (const [key, value] of Object.entries(written)) {
        if (!VERIFIED_TODO_FIELDS.has(key)) { continue; }
        const actual = (onDisk as unknown as Record<string, unknown>)[key];
        if (isEmptyTodoValue(value)) {
            // The writers delete a falsy key rather than storing it empty.
            if (!isEmptyTodoValue(actual)) {
                mismatches.push(`${key}: wrote nothing, read ${describe(actual)}`);
            }
            continue;
        }
        if (!todoValuesAgree(key, value, actual)) {
            mismatches.push(`${key}: wrote ${describe(value)}, read ${describe(actual)}`);
        }
    }

    if (mismatches.length === 0) { return; }

    throw new Error(
        `${operation} reported success for "${todoId}" but these fields are not ` +
        `readable back from ${path.basename(filePath)}:\n  ${mismatches.join('\n  ')}\n` +
        `The record is there and its content is not, which is the failure a ` +
        `presence check cannot see. Either the write was lost to another writer ` +
        `of this file, or the field is not persisted by this code path at all — ` +
        `check the file before retrying, because a retry will not fix the second.`,
    );
}

/**
 * Fields whose written value is comparable against the value read back.
 *
 * Derived from a measurement, not from the type: every one of these was written
 * and re-read through this module's own writer and reader and came back equal.
 * `created` and `updated` are absent deliberately — the writer stamps them
 * itself rather than taking them from the caller, so there is nothing the
 * caller asked for to compare.
 */
const VERIFIED_TODO_FIELDS = new Set<string>([
    'title', 'description', 'status', 'priority', 'notes',
    'completed_date', 'completed_by', 'last_answer',
    'tags', 'dependencies', 'blocked_by', 'comprised_of', 'blocked_until', 'references',
    'decisions', 'scope', 'user_action', 'repeat', 'next_repeat', 'repeat_count', 'on_done', 'filed_by',
    'remind', 'next_remind', 'remind_count', 'reminders', 'guidelines', 'chat_variables',
    'estimate', 'author', 'claim_hold', 'claim_free', 'leases', 'ordered',
    ...TODO_ORCHESTRATION_FIELDS,
    ...TODO_RELEASE_MODEL_KEYS,
]);

/** Whether [value] is what the writers store as an absent key. */
function isEmptyTodoValue(value: unknown): boolean {
    if (value === undefined || value === null || value === '') { return true; }
    if (Array.isArray(value)) { return value.length === 0; }
    if (typeof value === 'object') {
        return Object.values(value as Record<string, unknown>).every(isEmptyTodoValue);
    }
    return false;
}

/** Whether a written and a read-back value are the same value. */
function todoValuesAgree(key: string, written: unknown, actual: unknown): boolean {
    if (key === 'scope') {
        // Rebuilt from a known subset and re-emitted in the reader's order, so
        // compare the subset rather than the serialised shape.
        const a = (written ?? {}) as Record<string, unknown>;
        const b = (actual ?? {}) as Record<string, unknown>;
        return ['project', 'module', 'area', 'projects', 'files'].every((k) => {
            if (isEmptyTodoValue(a[k]) && isEmptyTodoValue(b[k])) { return true; }
            return JSON.stringify(a[k]) === JSON.stringify(b[k]);
        });
    }
    // Objects compare by their keys, not the order the reader emits them in: a
    // reference written {path, lines, description} reads back {path,
    // description, lines}.
    return canonicalJson(written) === canonicalJson(actual);
}

/** JSON with every object's keys sorted, so key order does not count. */
function canonicalJson(value: unknown): string {
    return JSON.stringify(value, (_key, v: unknown) => {
        if (!v || typeof v !== 'object' || Array.isArray(v)) { return v; }
        const o = v as Record<string, unknown>;
        return Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
    });
}

/** A short, quotable rendering of a value for a failure message. */
function describe(value: unknown): string {
    if (value === undefined) { return 'nothing'; }
    const text = JSON.stringify(value) ?? String(value);
    return text.length <= 120 ? text : `${text.slice(0, 120)}…`;
}

/**
 * Build the YAML schema comment for a todo file.
 * The relative schema path depends on where the file is located.
 */
function schemaComment(filePath: string): string {
    const aiRoot = WsPaths.aiRoot;
    if (!aiRoot) { return ''; }
    const schemaAbs = path.join(aiRoot, 'schemas', 'yaml', 'todo.schema.json');
    const rel = path.relative(path.dirname(filePath), schemaAbs);
    return `# yaml-language-server: $schema=${rel}\n`;
}

/**
 * Write the `decisions` list onto a todo node, or remove the key when there is
 * nothing left to decide. Normalised on the way in so a hand-edited or
 * tool-supplied list cannot persist unlabelled rows.
 */
function setDecisions(item: TodoEdit, decisions: TodoDecision[] | undefined): void {
    const normalised = normaliseTodoDecisions(decisions);
    if (!normalised) {
        item.delete('decisions');
        return;
    }
    item.set('decisions', normalised);
}

/** Whether [v] is a plain map (a YAML mapping as the API reads it). */
function isPlainMap(v: unknown): v is Record<string, unknown> {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** Convert a todo's plain map (an entry of the API's `TodoText`) to a TodoJson. */
function mapToTodo(node: Readonly<Record<string, unknown>>, sourceFile?: string): TodoJson {
    const get = (key: string): unknown => node[key];
    const getStr = (key: string): string | undefined => {
        const v = get(key);
        return v === undefined || v === null ? undefined : String(v);
    };
    const getArr = (key: string): string[] | undefined => {
        const seq = get(key);
        return Array.isArray(seq) ? seq.map((i: unknown) => String(i)) : undefined;
    };
    const getMap = (key: string): Record<string, unknown> | undefined => {
        const v = get(key);
        return isPlainMap(v) ? v : undefined;
    };

    const item: TodoJson = {
        id: getStr('id') ?? '',
        description: getStr('description') ?? '',
        status: (getStr('status') as string) ?? 'not-started',
    };
    const title = getStr('title');
    if (title) { item.title = title; }
    const priority = getStr('priority');
    if (priority) { item.priority = priority as string; }
    const due = getStr('due');
    if (due) { item.due = due; }
    const dueReminded = getStr('due_reminded');
    if (dueReminded) { item.due_reminded = dueReminded; }
    const tags = getArr('tags');
    if (tags) { item.tags = tags; }
    const deps = getArr('dependencies');
    if (deps) { item.dependencies = deps; }
    const blockedBy = getArr('blocked_by');
    if (blockedBy) { item.blocked_by = blockedBy; }
    const blocking = getArr('blocking');
    if (blocking) { item.blocking = blocking; }
    const comprisedOf = getArr('comprised_of');
    if (comprisedOf) { item.comprised_of = comprisedOf; }
    const blockedUntil = getArr('blocked_until');
    if (blockedUntil) { item.blocked_until = blockedUntil; }
    const notes = getStr('notes');
    if (notes) { item.notes = notes; }
    const created = getStr('created');
    if (created) { item.created = created; }
    const updated = getStr('updated');
    if (updated) { item.updated = updated; }
    const completedDate = getStr('completed_date');
    if (completedDate) { item.completed_date = completedDate; }
    const completedBy = getStr('completed_by');
    if (completedBy) { item.completed_by = completedBy; }
    const lastAnswer = getStr('last_answer');
    if (lastAnswer) { item.last_answer = lastAnswer; }
    for (const field of TODO_ORCHESTRATION_FIELDS) {
        const value = getStr(field);
        if (value) { item[field] = value; }
    }
    if (get('user_action') === true) { item.user_action = true; }
    const estimate = getStr('estimate');
    if (estimate) { item.estimate = estimate; }
    const author = getStr('author');
    if (author) { item.author = author; }
    if (get('claim_hold') === true) { item.claim_hold = true; }
    if (get('claim_free') === true) { item.claim_free = true; }
    const leases = getStr('leases');
    if (leases === 'whole-group' || leases === 'per-member') { item.leases = leases; }
    if (get('ordered') === true) { item.ordered = true; }
    const repeat = getMap('repeat');
    if (repeat) { item.repeat = structuredClone(repeat) as unknown as TodoRepeat; }
    const nextRepeat = getStr('next_repeat');
    if (nextRepeat) { item.next_repeat = nextRepeat; }
    const repeatCount = get('repeat_count');
    if (typeof repeatCount === 'number') { item.repeat_count = repeatCount; }
    const remind = getMap('remind');
    if (remind) { item.remind = structuredClone(remind) as unknown as TodoRepeat; }
    const nextRemind = getStr('next_remind');
    if (nextRemind) { item.next_remind = nextRemind; }
    const remindCount = get('remind_count');
    if (typeof remindCount === 'number') { item.remind_count = remindCount; }
    const reminders = get('reminders');
    if (Array.isArray(reminders) && reminders.length) {
        item.reminders = reminders.filter(isPlainMap)
            .map((e) => Object.fromEntries(Object.entries(e).map(([k, v]) => [k, String(v)])) as TodoReminderEntry);
    }
    const onDone = getMap('on_done');
    if (onDone) { item.on_done = structuredClone(onDone) as TodoOnDone; }
    const guidelines = getMap('guidelines');
    if (guidelines) {
        const choices = normalizeAspectChoices(structuredClone(guidelines));
        if (choices) { item.guidelines = choices; }
    }
    const chatVariables = getMap('chat_variables');
    if (chatVariables) {
        const vars = normalizeTodoChatVariables(structuredClone(chatVariables));
        if (vars) { item.chat_variables = vars; }
    }
    const filedBy = getMap('filed_by');
    if (filedBy) {
        item.filed_by = Object.fromEntries(Object.entries(filedBy).map(([k, v]) => [k, String(v)])) as TodoFiledBy;
    }

    // The release model's keys (tom_todo_model 7): plain values.
    for (const key of TODO_RELEASE_MODEL_KEYS) {
        const value = get(key);
        if (value === undefined || value === null || value === '') { continue; }
        (item as unknown as Record<string, unknown>)[key] = structuredClone(value);
    }

    // scope
    const scope = getMap('scope');
    if (scope) {
        item.scope = {
            module: scope.module as string | undefined,
            area: scope.area as string | undefined,
        };
        if (Array.isArray(scope.projects)) { item.scope.projects = scope.projects.map((i: unknown) => String(i)); }
        if (Array.isArray(scope.files)) { item.scope.files = scope.files.map((i: unknown) => String(i)); }
    }

    // references
    //
    // A PLAIN STRING IS STILL READ. The schema types references as maps, and
    // the tools reject anything else (SCE243). But a string already in a file,
    // written by hand or by an older build, must not make the todo lose its
    // references on the next read. Such a string is read as `{path}`.
    const refs = get('references');
    if (Array.isArray(refs)) {
        item.references = refs
            .map((entry: unknown): Record<string, unknown> | undefined => {
                if (isPlainMap(entry)) {
                    return {
                        type: entry.type as string | undefined,
                        path: entry.path as string | undefined,
                        url: entry.url as string | undefined,
                        description: entry.description as string | undefined,
                        lines: entry.lines as string | undefined,
                    };
                }
                return typeof entry === 'string' ? { path: entry } : undefined;
            })
            .filter((r): r is Record<string, unknown> => r !== undefined);
    }

    // decisions — normalised so every reader gets a labelled list or nothing.
    const decisions = get('decisions');
    if (Array.isArray(decisions)) {
        item.decisions = normaliseTodoDecisions(structuredClone(decisions));
    }

    // SCE5: anything this reader does not recognise, kept so a move carries it.
    // `moveTodoJson` reads a todo here and writes it back through the builder, so a
    // key nobody enumerated — a later schema addition, or a hand-written field —
    // would otherwise be dropped in transit and the move would look clean.
    const extra: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) {
        if (BUILT_TODO_KEYS.has(key)) { continue; }
        extra[key] = structuredClone(value);
    }
    if (Object.keys(extra).length) {
        (item as { _extra?: Record<string, unknown> })._extra = extra;
    }

    if (sourceFile) { item._sourceFile = sourceFile; }
    return item;
}

// ============================================================================
// Public API
// ============================================================================

/**
 * The todos of each file as last parsed, keyed by path and checked against the
 * file's stat (mtime, ctime, size, inode): a todo file of thousands of lines
 * takes hundreds of ms to parse, and the queue editor's state asks for the
 * same files many times per build (one `findTodoByIdJson` per item and stage).
 */
const todoFileCache = new Map<string, CachedTodoFile>();
const TODO_FILE_CACHE_MAX = 200;

/** One parsed version of a todo file: its items, and an index id → item (the first of an id) for single lookups. */
interface CachedTodoFile {
    stamp: string;
    items: TodoJson[];
    index: Map<string, TodoJson>;
}

/** What the lookups cost so far (tests): files parsed, items cloned for callers. */
const lookupStats = { parses: 0, clonedItems: 0 };

/** The files parsed and the items cloned since the process started (todolookup1: tests count them). */
export function todoLookupStats(): { parses: number; clonedItems: number } { return { ...lookupStats }; }

function todoFileStamp(st: fs.Stats): string {
    return `${st.mtimeMs}:${st.ctimeMs}:${st.size}:${st.ino}`;
}

/** Forget the parsed todo files (tests; a write that keeps the stat would not need it). */
export function clearTodoFileCache(): void { todoFileCache.clear(); }

/**
 * Read all todos from a single file. Parsed once per version of the file; each
 * call gets its own copies, so a caller changing them changes nothing else.
 */
function readTodoFileJson(filePath: string): TodoJson[] {
    const cached = cachedTodoFile(filePath);
    if (!cached) { return []; }
    lookupStats.clonedItems += cached.items.length;
    return structuredClone(cached.items);
}

/**
 * The todos of a file as cached, **shared and not to be changed** (todolookup1): for callers that only read — a
 * 15 MB archive cloned on every read froze the windows. A caller that changes items uses {@link readTodoFileJson}.
 */
function readTodoFileSharedJson(filePath: string): readonly TodoJson[] {
    return cachedTodoFile(filePath)?.items ?? [];
}

/**
 * A todo file's text as the API's `TodoText` (tom_aiom_ts_api): undefined for YAML without a `todos` list (read as
 * no todos). YAML the parser objects to (a duplicate key, say) is refused with a `TodoYamlError` naming the file and
 * every problem, so a file that could not be written back is never read as if it could.
 */
function parseTodoText(filePath: string, text: string): TodoText | undefined {
    try {
        return TodoText.parse(text);
    } catch (e) {
        if (!(e instanceof TodoTextFormatError)) { throw e; }
        parseTodoYaml(filePath, text);
        return undefined;
    }
}

/** The file's current version: parsed once per version (its stat), with its id index; undefined when it is no file. */
function cachedTodoFile(filePath: string): CachedTodoFile | undefined {
    let st: fs.Stats;
    try { st = fs.statSync(filePath); } catch { todoFileCache.delete(filePath); return undefined; }
    if (!st.isFile()) { return undefined; }
    const stamp = todoFileStamp(st);
    const cached = todoFileCache.get(filePath);
    if (cached && cached.stamp === stamp) { return cached; }
    lookupStats.parses++;
    const parsed = parseTodoText(filePath, fs.readFileSync(filePath, 'utf8'));
    const basename = path.basename(filePath);
    const items = parsed ? parsed.entries.map((e) => mapToTodo(e.raw, basename)) : [];
    const index = new Map<string, TodoJson>();
    for (const t of items) { if (typeof t.id === 'string' && !index.has(t.id)) { index.set(t.id, t); } }
    const entry: CachedTodoFile = { stamp, items, index };
    todoFileCache.delete(filePath);
    if (todoFileCache.size >= TODO_FILE_CACHE_MAX) { todoFileCache.delete(todoFileCache.keys().next().value as string); }
    todoFileCache.set(filePath, entry);
    return entry;
}

/** Todo `todoId` of the file, the caller's own copy; nothing else of the file is cloned. */
function lookupInFile(filePath: string, todoId: string): TodoJson | undefined {
    const hit = cachedTodoFile(filePath)?.index.get(todoId);
    if (!hit) { return undefined; }
    lookupStats.clonedItems++;
    return structuredClone(hit);
}

/**
 * Ensure a todo YAML file exists with minimal structure.
 */
export function ensureTodoFile(
    filePath: string,
    header?: Record<string, unknown>,
): void {
    if (fs.existsSync(filePath)) { return; }
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
    // The header keys as given, the creation date, and an empty `todos` list, below the schema comment.
    let text = schemaComment(filePath);
    for (const [k, v] of Object.entries(header ?? {})) {
        if (typeof v === 'string' || (typeof v === 'object' && v !== null)) { text += yamlEntry(k, v, 0, '\n'); }
    }
    text += yamlEntry('created', todayLocalDate(), 0, '\n');
    text += 'todos: []\n';
    commitTodoFile(filePath, null, text);
}

/**
 * Find a single todo by ID in one specific file.
 */
function findTodoByIdInFileJson(filePath: string, todoId: string): TodoJson | undefined {
    return lookupInFile(filePath, todoId);
}

/**
 * Create a todo in an arbitrary todo YAML file.
 */
function createTodoJsonInFile(
    filePath: string,
    todo: TodoJson,
    header?: Record<string, unknown>,
): TodoJson {
    const refused = todoIdRefusal(String(todo.id ?? ''));
    if (refused) { throw new Error(refused); }
    ensureTodoFile(filePath, header);
    const file = readTodoFileText(filePath);
    const plain = buildTodoPlain(todo);
    commitTodoFile(filePath, file.text, withFileUpdated(file.parsed.withInserted(plain)), (t) => t.entryFor(todo.id) !== null);
    assertTodoPersisted(filePath, todo.id, 'present', 'createTodoInFile');
    assertTodoFieldsPersisted(filePath, todo.id, plain, 'createTodoInFile');

    return {
        ...todo,
        created: plain.created as string,
        _sourceFile: path.basename(filePath),
    };
}

/**
 * Every key the builder below writes from a named field.
 *
 * Used to decide what is LEFT OVER on a todo read off disk, so a move carries
 * it rather than dropping it.
 */
const BUILT_TODO_KEYS = new Set<string>([
    'id', 'description', 'status', 'title', 'priority', 'tags', 'notes',
    'dependencies', 'blocked_by', 'blocking', 'comprised_of', 'part_of', 'blocked_until', 'references', 'completed_date',
    'completed_by', 'last_answer', 'scope', 'decisions', 'created', '_sourceFile', '_extra',
    'user_action', 'repeat', 'next_repeat', 'repeat_count', 'on_done', 'filed_by', 'due', 'due_reminded',
    'remind', 'next_remind', 'remind_count', 'reminders', 'guidelines', 'chat_variables',
    'estimate', 'author', 'claim_hold', 'claim_free', 'leases', 'ordered',
    ...TODO_ORCHESTRATION_FIELDS,
    ...TODO_RELEASE_MODEL_KEYS,
]);

/**
 * The plain map a todo is written to YAML as — the ONE routine both create
 * paths use.
 *
 * SCE5. There were two of these, written as copies of one another, and they
 * drifted: `createTodoJsonInFile` wrote `scope`, `references`, `blocked_by` and
 * the completion stamps while `createTodoJson` — the path the MCP tool uses —
 * wrote none of them. SCD202 repaired `createTodoJson` by adding the missing
 * branches, which fixed the behaviour and left the two copies standing; this
 * removes the second copy, because a pair that has drifted once will drift
 * again and the failure is silent by construction (`createTodoJson` returns
 * `{...todo}`, so a field it does not write still comes back in the response).
 *
 * KEY ORDER IS PART OF THE OUTPUT and is fixed here, which is the other thing
 * two copies could not guarantee: the same todo written by either path is the
 * same bytes.
 *
 * UNRECOGNISED KEYS ARE CARRIED, not enumerated away. A move reads a todo off
 * disk and writes it back, so anything this routine does not know about — a
 * field a later schema adds, or one somebody wrote by hand — would be lost in
 * transit. `mapToTodo` collects them into `_extra` and they are written back
 * last.
 */
function buildTodoPlain(todo: TodoJson): Record<string, unknown> {
    // A reference entry (tom_todo_model 7) is exactly `id` and `ref`: its record holds everything else.
    if (todo.ref) { return { id: todo.id, ref: todo.ref }; }
    const plain: Record<string, unknown> = {
        id: todo.id,
        description: todo.description,
        status: todo.status,
    };
    if (todo.title) { plain.title = todo.title; }
    if (todo.priority) { plain.priority = todo.priority; }
    if (todo.due) { plain.due = toTodoDate('due', todo.due); }
    if (todo.tags && todo.tags.length) { plain.tags = todo.tags; }
    if (todo.notes) { plain.notes = todo.notes; }
    if (todo.dependencies && todo.dependencies.length) { plain.dependencies = todo.dependencies; }
    if (todo.blocked_by && todo.blocked_by.length) { plain.blocked_by = todo.blocked_by; }
    if (todo.blocking && todo.blocking.length) { plain.blocking = todo.blocking; }
    if (todo.comprised_of && todo.comprised_of.length) { plain.comprised_of = todo.comprised_of; }
    if (todo.blocked_until && todo.blocked_until.length) { plain.blocked_until = todo.blocked_until; }
    if (todo.references && todo.references.length) {
        // The tools reject bare strings (SCE243). An internal caller that
        // passes one anyway gets it stored as `{path}`, the shape
        // `mapToTodo` reads it back as, so nothing reaches disk unreadable.
        plain.references = todo.references.map((ref: unknown) =>
            typeof ref === 'string' ? { path: ref } : ref,
        );
    }
    if (todo.completed_date) { plain.completed_date = toTodoDate('completed_date', todo.completed_date); }
    if (todo.completed_by) { plain.completed_by = todo.completed_by; }
    if (todo.last_answer) { plain.last_answer = todo.last_answer; }
    for (const field of TODO_ORCHESTRATION_FIELDS) {
        if (todo[field]) { plain[field] = todo[field]; }
    }
    if (todo.user_action === true) { plain.user_action = true; }
    if (todo.estimate) { plain.estimate = todo.estimate; }
    if (todo.author) { plain.author = todo.author; }
    if (todo.claim_hold === true) { plain.claim_hold = true; }
    if (todo.claim_free === true) { plain.claim_free = true; }
    if (todo.leases) { plain.leases = todo.leases; }
    if (todo.ordered === true) { plain.ordered = true; }
    if (todo.repeat) { plain.repeat = todo.repeat; }
    if (todo.next_repeat) { plain.next_repeat = todo.next_repeat; }
    if (todo.repeat_count !== undefined) { plain.repeat_count = todo.repeat_count; }
    if (todo.remind) {
        const why = remindRuleError(todo.remind);
        if (why) { throw new Error(`remind: ${why}`); }
        plain.remind = todo.remind;
        // A new schedule starts now, unless the todo carries its moment (a move).
        const next = todo.next_remind ?? firstRemind(todo.remind, new Date(), todo.remind_count ?? 0);
        if (next) { plain.next_remind = next; }
        if (todo.remind_count !== undefined) { plain.remind_count = todo.remind_count; }
    }
    if (todo.reminders && todo.reminders.length) {
        const why = remindersError(todo.reminders);
        if (why) { throw new Error(why); }
        plain.reminders = todo.reminders;
    }
    if (todo.due && todo.due_reminded) { plain.due_reminded = todo.due_reminded; }
    const onDone = normaliseOnDone(todo.on_done);
    if (onDone) { plain.on_done = onDone; }
    const guidelines = normalizeAspectChoices(todo.guidelines);
    if (guidelines) { plain.guidelines = guidelines; }
    const chatVariables = normalizeTodoChatVariables(todo.chat_variables);
    if (chatVariables) { plain.chat_variables = chatVariables; }
    if (todo.filed_by && Object.keys(todo.filed_by).length) { plain.filed_by = todo.filed_by; }
    if (todo.scope) {
        const scopeObj: Record<string, unknown> = {};
        if (todo.scope.projects?.length) { scopeObj.projects = todo.scope.projects; }
        if (todo.scope.module) { scopeObj.module = todo.scope.module; }
        if (todo.scope.area) { scopeObj.area = todo.scope.area; }
        if (todo.scope.files?.length) { scopeObj.files = todo.scope.files; }
        if (Object.keys(scopeObj).length) { plain.scope = scopeObj; }
    }
    const decisions = normaliseTodoDecisions(todo.decisions);
    if (decisions) { plain.decisions = decisions; }
    for (const key of TODO_RELEASE_MODEL_KEYS) {
        const value = (todo as Record<string, unknown>)[key];
        if (key === 'ref' || value === undefined || value === null || value === '') { continue; }
        // `resources: []` claims nothing on purpose and is kept; every other empty list is no value.
        if (Array.isArray(value) && !value.length && key !== 'resources') { continue; }
        plain[key] = value;
    }
    plain.created = todo.created ? toTodoDate('created', todo.created) : todayLocalDate();
    const extra = (todo as { _extra?: Record<string, unknown> })._extra;
    if (extra) {
        // Carried from disk (a move): a date field written as a timestamp is
        // written back as a date; one that is no date at all is carried as it
        // was rather than failing the move — it is not this caller's value.
        let carried: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(extra)) {
            if (!BUILT_TODO_KEYS.has(key)) { carried[key] = value; }
        }
        try { carried = withTodoDates(carried); } catch { /* keep as written */ }
        Object.assign(plain, carried);
    }
    return withoutUndefined(plain) as Record<string, unknown>;
}

/**
 * Apply an update to a todo's plain map, returning what was written (for the
 * read-back). The ONE routine both update paths use (`updateTodoJson`,
 * `updateTodoJsonInFile`): they were copies and had drifted — `updateTodoJson`
 * cleared a field with `set(key, undefined)`, which the yaml package writes as
 * `key: null`, while the other used `setOrDelete`. Every value is checked
 * before anything is written, so a refused update changes nothing.
 *
 * @throws when `completed_date` is not a date (a timestamp is written as the
 *   date it names).
 */
function applyTodoUpdates(
    item: TodoEdit,
    updates: TodoJsonUpdates,
): Record<string, unknown> {
    const completedDate = toTodoDate('completed_date', updates.completed_date);
    const wasWaitingForRepeat = String(item.get('status') ?? '') === 'waiting-for-repeat';
    if (updates.repeat) {
        const why = repeatRuleError(updates.repeat);
        if (why) { throw new Error(`repeat: ${why}`); }
    }
    if (updates.remind) {
        const why = remindRuleError(updates.remind);
        if (why) { throw new Error(`remind: ${why}`); }
    }
    if (updates.next_remind && !parseRepeatMoment(updates.next_remind)) {
        throw new Error(`next_remind must read YYYY-MM-DDTHH:MM with Z or an offset, not "${updates.next_remind}"`);
    }
    if (updates.reminders) {
        const why = remindersError(updates.reminders);
        if (why) { throw new Error(why); }
    }
    if (updates.next_repeat && !parseRepeatMoment(updates.next_repeat)) {
        throw new Error(`next_repeat must read YYYY-MM-DDTHH:MM with Z or an offset, not "${updates.next_repeat}"`);
    }
    if (updates.estimate && !ISO_DURATION.test(updates.estimate)) {
        throw new Error(`estimate must be an ISO-8601 duration (e.g. PT2H30M, P1D), not "${updates.estimate}"`);
    }
    if (updates.due_reminded && !parseRepeatMoment(updates.due_reminded)) {
        throw new Error(`due_reminded must read YYYY-MM-DDTHH:MM with Z or an offset, not "${updates.due_reminded}"`);
    }
    const due = updates.due === undefined ? undefined : (toTodoDate('due', updates.due ?? '') ?? '');
    const created = updates.created === undefined ? undefined : toTodoDate('created', updates.created);
    const applied: Record<string, unknown> = {};
    if (due !== undefined) {
        const before = item.get('due');
        const beforeDate = before === undefined || before === null ? '' : String(before);
        setOrDelete(item, 'due', due || undefined);
        applied.due = due || undefined;
        // Another date gets its own reminder (vscimpb152aa): the record of the old one goes.
        if (due !== beforeDate && updates.due_reminded === undefined && item.has('due_reminded')) {
            item.delete('due_reminded');
            applied.due_reminded = undefined;
        }
        // The reminders counted back from the due date move with it: each rings again for the new date.
        if (due !== beforeDate && updates.reminders === undefined) { reopenRelativeReminders(item); }
    }
    if (updates.due_reminded !== undefined) {
        setOrDelete(item, 'due_reminded', updates.due_reminded || undefined);
        applied.due_reminded = updates.due_reminded || undefined;
    }
    // The todo panel's Created date (it was sent and never written).
    if (created) { item.set('created', created); applied.created = created; }
    if (updates.title !== undefined) { setOrDelete(item, 'title', updates.title); applied.title = updates.title; }
    if (updates.description !== undefined) { item.set('description', updates.description); applied.description = updates.description; }
    if (updates.status !== undefined) { item.set('status', updates.status); applied.status = updates.status; }
    if (updates.priority !== undefined) { setOrDelete(item, 'priority', updates.priority); applied.priority = updates.priority; }
    if (updates.notes !== undefined) { setOrDelete(item, 'notes', updates.notes); applied.notes = updates.notes; }
    if (updates.tags !== undefined) { setOrDelete(item, 'tags', updates.tags?.length ? (updates.tags) : undefined); applied.tags = updates.tags; }
    if (updates.dependencies !== undefined) { setOrDelete(item, 'dependencies', updates.dependencies?.length ? (updates.dependencies) : undefined); applied.dependencies = updates.dependencies; }
    if (updates.blocked_by !== undefined) { setOrDelete(item, 'blocked_by', updates.blocked_by?.length ? (updates.blocked_by) : undefined); applied.blocked_by = updates.blocked_by; }
    if (updates.comprised_of !== undefined) { setOrDelete(item, 'comprised_of', updates.comprised_of?.length ? (updates.comprised_of) : undefined); applied.comprised_of = updates.comprised_of; }
    if (updates.blocked_until !== undefined) { setOrDelete(item, 'blocked_until', updates.blocked_until?.length ? (updates.blocked_until) : undefined); applied.blocked_until = updates.blocked_until; }
    if (updates.decisions !== undefined) { setDecisions(item, updates.decisions); applied.decisions = normaliseTodoDecisions(updates.decisions) ?? []; }
    if (completedDate !== undefined) { setOrDelete(item, 'completed_date', completedDate); applied.completed_date = completedDate; }
    // Completed without a date (vscimpb205): today's local date, unless the update gives one or the todo has one already.
    if (updates.status === 'completed' && updates.completed_date === undefined && !item.get('completed_date')) {
        const today = todayLocalDate();
        item.set('completed_date', today);
        applied.completed_date = today;
    }
    if (updates.completed_by !== undefined) { setOrDelete(item, 'completed_by', updates.completed_by); applied.completed_by = updates.completed_by; }
    if (updates.last_answer !== undefined) {
        // A multi-line answer as a block literal, so the todo file stays readable.
        const answer = updates.last_answer || undefined;
        if (answer === undefined) { item.delete('last_answer'); } else { item.set('last_answer', answer); }
        applied.last_answer = answer;
    }
    for (const field of TODO_ORCHESTRATION_FIELDS as readonly TodoOrchestrationField[]) {
        if (updates[field] !== undefined) { setOrDelete(item, field, updates[field]); applied[field] = updates[field]; }
    }
    if (updates.user_action !== undefined) {
        const userAction = updates.user_action === true ? true : undefined;
        setOrDelete(item, 'user_action', userAction);
        applied.user_action = userAction;
    }
    // The flags are written only as `true`; false removes the key (like user_action).
    for (const flag of ['claim_hold', 'claim_free', 'ordered'] as const) {
        if (updates[flag] === undefined) { continue; }
        const on = updates[flag] === true ? true : undefined;
        setOrDelete(item, flag, on);
        applied[flag] = on;
    }
    if (updates.leases !== undefined) { setOrDelete(item, 'leases', updates.leases || undefined); applied.leases = updates.leases || undefined; }
    if (updates.estimate !== undefined) { setOrDelete(item, 'estimate', updates.estimate || undefined); applied.estimate = updates.estimate || undefined; }
    if (updates.author !== undefined) { setOrDelete(item, 'author', updates.author || undefined); applied.author = updates.author || undefined; }
    if (updates.scope !== undefined) {
        if (updates.scope && (updates.scope.projects?.length || updates.scope.module || updates.scope.area || updates.scope.files?.length)) {
            const scopeObj: Record<string, unknown> = {};
            if (updates.scope.projects?.length) { scopeObj.projects = updates.scope.projects; }
            if (updates.scope.module) { scopeObj.module = updates.scope.module; }
            if (updates.scope.area) { scopeObj.area = updates.scope.area; }
            if (updates.scope.files?.length) { scopeObj.files = updates.scope.files; }
            item.set('scope', (scopeObj));
            applied.scope = scopeObj;
        } else {
            item.delete('scope');
            applied.scope = undefined;
        }
    }
    if (updates.references !== undefined) {
        applied.references = updates.references;
        if (updates.references?.length) {
            item.set('references', (updates.references));
        } else {
            item.delete('references');
        }
    }
    if (updates.repeat !== undefined) {
        setOrDelete(item, 'repeat', updates.repeat ? (updates.repeat) : undefined);
        applied.repeat = updates.repeat || undefined;
    }
    if (updates.next_repeat !== undefined) { setOrDelete(item, 'next_repeat', updates.next_repeat); applied.next_repeat = updates.next_repeat || undefined; }
    if (updates.repeat_count !== undefined) { setOrDelete(item, 'repeat_count', updates.repeat_count); applied.repeat_count = updates.repeat_count; }
    if (updates.remind !== undefined) { applyRemindRule(item, updates.remind || undefined, applied); }
    if (updates.next_remind !== undefined) { setOrDelete(item, 'next_remind', updates.next_remind || undefined); applied.next_remind = updates.next_remind || undefined; }
    if (updates.remind_count !== undefined) { setOrDelete(item, 'remind_count', updates.remind_count); applied.remind_count = updates.remind_count; }
    if (updates.reminders !== undefined) {
        const list = updates.reminders && updates.reminders.length ? updates.reminders : undefined;
        setOrDelete(item, 'reminders', list ? (list) : undefined);
        applied.reminders = list;
    }
    if (updates.on_done !== undefined) {
        // Replaced as a whole, like every other field; null or {} removes it.
        const onDone = normaliseOnDone(updates.on_done);
        if (onDone) {
            item.set('on_done', onDone);
        } else {
            item.delete('on_done');
        }
        applied.on_done = onDone;
    }
    if (updates.guidelines !== undefined) {
        // Replaced as a whole; null or {} removes it (gsel4).
        const choices = normalizeAspectChoices(updates.guidelines);
        setOrDelete(item, 'guidelines', choices ? (choices) : undefined);
        applied.guidelines = choices;
    }
    for (const key of TODO_RELEASE_MODEL_KEYS) {
        // Replaced as a whole; null, '' or [] removes the key (tom_todo_model 7).
        const value = (updates as Record<string, unknown>)[key];
        if (value === undefined) { continue; }
        const empty = value === null || value === '' || (Array.isArray(value) && !value.length && key !== 'resources');
        if (empty) {
            item.delete(key);
            applied[key] = undefined;
        } else {
            item.set(key, value);
            applied[key] = value;
        }
    }
    if (updates.chat_variables !== undefined) {
        // Replaced as a whole; null or {} removes them (vscimpb174).
        const vars = normalizeTodoChatVariables(updates.chat_variables);
        setOrDelete(item, 'chat_variables', vars ? (vars) : undefined);
        applied.chat_variables = vars;
    }
    // A repeated todo set to `completed` is not completed: it waits for its
    // next repetition (utils/todoRepeat.ts). One place for every writer — the
    // todo panel, the tools, a queue walk completing its todo.
    if (updates.status === 'completed') { applyRepeatOnDone(item, applied); }
    // Brought back by `repeat` (the controller, Repeat now, a writer reopening
    // it): the reminder schedule starts again from now (utils/todoRemind.ts).
    const reopenedFromRepeat = updates.status !== undefined && wasWaitingForRepeat && ringsAtAll(String(item.get('status')));
    if (reopenedFromRepeat && updates.remind === undefined && updates.next_remind === undefined) {
        restartRemind(item, applied);
    }
    // A manual rule names no next moment: its due date and reminders move
    // when it is repeated by hand, to that day (a timed rule moved them when
    // it was done).
    if (reopenedFromRepeat && repeatRuleOf(item)?.rule === 'manual' && updates.due === undefined && updates.reminders === undefined) {
        applyRepeatMove(item, moveOnManualRepeat(repeatMovedTodoOf(item), new Date()), applied);
    }
    // A date already on the item that an earlier writer stored as a timestamp
    // is written as a date while the item is being rewritten anyway.
    for (const field of ['created', 'archived', 'deleted', 'due'] as const) {
        const current = item.get(field);
        if (typeof current === 'string') {
            try { const date = toTodoDate(field, current); if (date !== current) { item.set(field, date); } } catch { /* leave a non-date alone */ }
        }
    }
    return applied;
}

/**
 * A repeated todo just set to `completed`: `waiting-for-repeat` instead, with
 * its next moment, its count and a line in its notes — unless its rule has
 * ended (`count`, `until`), when it stays completed. The completion facts a
 * caller wrote are taken back: the todo is not done for good.
 */
function applyRepeatOnDone(item: TodoEdit, applied: Record<string, unknown>): void {
    const repeat = repeatRuleOf(item);
    if (!repeat) { return; }
    const count = item.get('repeat_count');
    const outcome = repeatOnDoneWithReminders({
        repeat,
        next_repeat: item.get('next_repeat') === undefined ? undefined : String(item.get('next_repeat')),
        repeat_count: typeof count === 'number' ? count : undefined,
        created: item.get('created') === undefined ? undefined : String(item.get('created')),
        ...repeatMovedTodoOf(item),
    }, new Date());
    if (!outcome) { return; }
    if (outcome.move) { applyRepeatMove(item, outcome.move, applied); }
    item.set('status', outcome.status);
    applied.status = outcome.status;
    setOrDelete(item, 'next_repeat', outcome.next_repeat);
    applied.next_repeat = outcome.next_repeat;
    item.set('repeat_count', outcome.repeat_count);
    applied.repeat_count = outcome.repeat_count;
    item.delete('completed_date');
    item.delete('completed_by');
    if ('completed_date' in applied) { applied.completed_date = undefined; }
    if ('completed_by' in applied) { applied.completed_by = undefined; }
    const notes = item.get('notes');
    const text = (notes === undefined || notes === null ? '' : String(notes)).replace(/\s+$/, '');
    item.set('notes', text ? `${text}\n\n${outcome.note}` : outcome.note);
    if ('notes' in applied) { applied.notes = String(item.get('notes')); }
}

/** A todo's `repeat` rule, or undefined. */
function repeatRuleOf(item: TodoEdit): TodoRepeat | undefined {
    const node = item.get('repeat');
    return isPlainMap(node) ? node as unknown as TodoRepeat : undefined;
}

/** What a repetition moves of a todo: its `due`, `due_reminded` and `reminders`. */
function repeatMovedTodoOf(item: TodoEdit): RepeatMovedTodo {
    const str = (key: string): string | undefined => {
        const v = item.get(key);
        return v === undefined || v === null ? undefined : String(v);
    };
    const list = item.get('reminders');
    return {
        due: str('due'),
        // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
        due_reminded: str('due_reminded'),
        reminders: Array.isArray(list) ? (list as TodoReminderEntry[]) : undefined,
    };
}

/** Write a repetition's move (utils/todoRemind.ts `moveWithRepeat`): the new `due`, `due_reminded` gone, the reminders. */
function applyRepeatMove(item: TodoEdit, move: RepeatMove, applied: Record<string, unknown>): void {
    if (move.due !== undefined) { item.set('due', move.due); applied.due = move.due; }
    if (move.clearDueReminded && item.has('due_reminded')) { item.delete('due_reminded'); applied.due_reminded = undefined; }
    if (move.reminders) {
        setOrDelete(item, 'reminders', move.reminders.length ? (move.reminders) : undefined);
        applied.reminders = move.reminders.length ? move.reminders : undefined;
    }
}

/**
 * Set (or remove, `rule` undefined) a todo's reminder schedule: a new or
 * changed rule starts again from now — `next_remind` its first moment,
 * `remind_count` gone; an unchanged rule is left as it runs. Removing it
 * removes its moment and count.
 */
function applyRemindRule(item: TodoEdit, rule: TodoRepeat | undefined, applied: Record<string, unknown>): void {
    if (!rule) {
        for (const key of ['remind', 'next_remind', 'remind_count'] as const) {
            if (item.has(key)) { item.delete(key); }
            applied[key] = undefined;
        }
        return;
    }
    const current = item.get('remind');
    const same = isPlainMap(current) && canonicalJson(current) === canonicalJson(rule);
    item.set('remind', (rule));
    applied.remind = rule;
    if (same && item.has('next_remind')) { return; }
    if (item.has('remind_count')) { item.delete('remind_count'); }
    applied.remind_count = undefined;
    restartRemind(item, applied);
}

/** The schedule starts again at now: `next_remind` its first moment after now (none once `count` is reached). */
function restartRemind(item: TodoEdit, applied: Record<string, unknown>): void {
    const node = item.get('remind');
    if (!isPlainMap(node)) { return; }
    const count = item.get('remind_count');
    const next = firstRemind(node as unknown as TodoRepeat, new Date(), typeof count === 'number' ? count : 0);
    setOrDelete(item, 'next_remind', next);
    applied.next_remind = next;
}

/** `due` changed: the `before` reminders lose their acknowledgement and snooze, so each rings for the new date. */
function reopenRelativeReminders(item: TodoEdit): void {
    const list = item.get('reminders');
    if (!Array.isArray(list)) { return; }
    for (const entry of list) {
        if (!isPlainMap(entry) || entry.before === undefined) { continue; }
        delete entry.acknowledged;
        delete entry.snoozed_until;
    }
}

/**
 * Write an optional todo field, or remove it when there is no value.
 *
 * `map.set(key, undefined)` does not remove the key — the yaml package writes
 * `key: null`. Every optional field in the todo schema is typed as a string or
 * an array, so a null fails validation (`None is not of type 'string'`) and the
 * pre-commit hook then refuses the whole file. An absent field must be absent.
 */
function setOrDelete(item: TodoEdit, key: string, value: unknown): void {
    if (value === undefined || value === null || value === '') {
        item.delete(key);
    } else {
        item.set(key, value);
    }
}

/**
 * Update a todo in an arbitrary todo YAML file.
 */
function updateTodoJsonInFile(
    filePath: string,
    todoId: string,
    updates: TodoJsonUpdates,
): TodoJson | undefined {
    if (!fs.existsSync(filePath)) { return undefined; }
    const file = readTodoFileText(filePath);
    const entry = file.parsed.entryFor(todoId);
    if (!entry) { return undefined; }
    const fileName = path.basename(filePath);
    const before = mapToTodo(entry.raw, fileName);
    // Collected as it is applied, so the read-back below compares the set
    // the writer touched. SCD202 covers this function for the same reason
    // it covers `updateTodoJson`: a lost update leaves the todo present with
    // its old content, which no presence check can see.
    let applied: Record<string, unknown> = {};
    const edit = editedTodoText(file, todoId, (item) => { applied = applyTodoUpdates(item, withDecisionStatus(before, updates)); });
    if (!edit) { return undefined; }
    commitTodoFile(filePath, file.text, edit.text, (t) => t.entryFor(todoId) !== null);
    assertTodoPersisted(filePath, todoId, 'present', 'updateTodoInFile');
    assertTodoFieldsPersisted(filePath, todoId, applied, 'updateTodoInFile');
    const after = mapToTodo(edit.after, fileName);
    const quest = questOfTodoFile(filePath);
    if (quest) { notifyTodoUpdated(quest, before, after); }
    return after;
}

/**
 * Read todos from the quest's live todo files (see `listTodoFiles`).
 *
 * Pass `ALL_TODO_FILES` to include archived/deleted todos — needed when
 * resolving a todo by id, not when counting or iterating "the todos".
 */
function readAllTodosJson(questId: string, scope?: TodoFileScope): TodoJson[] {
    const files = listTodoFiles(questId, scope);
    const folder = questFolder(questId);
    const all: TodoJson[] = [];
    for (const f of files) {
        all.push(...readTodoFileJson(path.join(folder, f)));
    }
    return all;
}

/**
 * The quest's todos as cached, **shared and not to be changed** (todolookup1): {@link readAllTodosJson} for a caller that
 * only reads, without a clone of each file (an archive can be 15 MB).
 */
function readAllTodosSharedJson(questId: string, scope?: TodoFileScope): readonly TodoJson[] {
    const folder = questFolder(questId);
    const all: TodoJson[] = [];
    for (const f of listTodoFiles(questId, scope)) { all.push(...readTodoFileSharedJson(path.join(folder, f))); }
    return all;
}

/**
 * Todo `todoId` of the quest's files, the caller's own copy: the live files first, the archived and deleted ones only
 * when it is not there; each file looked up through its id index (parsed once per version), nothing but the item
 * returned cloned (todolookup1).
 */
function lookupInQuest(questId: string, todoId: string): TodoJson | undefined {
    const folder = questFolder(questId);
    const files = listTodoFiles(questId, ALL_TODO_FILES);
    const ordered = [...files.filter((f) => !isArchivedOrDeletedTodoFile(f)), ...files.filter((f) => isArchivedOrDeletedTodoFile(f))];
    for (const f of ordered) {
        const hit = lookupInFile(path.join(folder, f), todoId);
        if (hit) { return hit; }
    }
    return undefined;
}

/**
 * Todo `todoId` of the quest as written (a pointer entry not resolved), the caller's own copy: the live files first,
 * then the archived and deleted ones, through the files' id index (todolookup1). {@link findTodoByIdJson} resolves pointers.
 */
function findTodoByIdRawJson(questId: string, todoId: string): TodoJson | undefined {
    return lookupInQuest(questId, todoId);
}

/**
 * Read todos from ALL quest folders.
 * Each item's _sourceFile is prefixed with `questId/filename`.
 */
function readAllQuestsTodosJson(): TodoJson[] {
    const aiRoot = WsPaths.aiRoot;
    if (!aiRoot) return [];
    const questsDir = WsPaths.ai('quests') || path.join(aiRoot, 'quests');
    if (!fs.existsSync(questsDir)) return [];
    const all: TodoJson[] = [];
    const questDirs = fs.readdirSync(questsDir, { withFileTypes: true })
        .filter(d => d.isDirectory()).map(d => d.name).sort();
    for (const qid of questDirs) {
        try {
            const todos = readAllTodosJson(qid);
            for (const t of todos) {
                t._sourceFile = qid + '/' + (t._sourceFile ?? '');
            }
            all.push(...todos);
        } catch { /* skip */ }
    }
    return all;
}

/**
 * List all quest directory names.
 */
export function listQuestIds(): string[] {
    const aiRoot = WsPaths.aiRoot;
    if (!aiRoot) return [];
    const questsDir = WsPaths.ai('quests') || path.join(aiRoot, 'quests');
    if (!fs.existsSync(questsDir)) return [];
    return fs.readdirSync(questsDir, { withFileTypes: true })
        .filter(d => d.isDirectory()).map(d => d.name).sort();
}

/**
 * Find all *.todo.yaml files across the entire workspace.
 * Returns items with _sourceFile set to workspace-relative path.
 */
function readWorkspaceTodosJson(): TodoJson[] {
    const wsRoot = workspaceFolder();
    if (!wsRoot) return [];
    const all: TodoJson[] = [];
    function walk(dir: string): void {
        let entries: fs.Dirent[];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
            if (e.name.startsWith('.') || e.name === 'node_modules') continue;
            const fp = path.join(dir, e.name);
            if (e.isDirectory()) { walk(fp); }
            else if (e.name.endsWith('.todo.yaml') && !isSuggestedTodoFile(e.name)) {
                try {
                    const items = readTodoFileJson(fp);
                    const rel = path.relative(wsRoot, fp);
                    for (const t of items) { t._sourceFile = rel; }
                    all.push(...items);
                } catch { /* skip */ }
            }
        }
    }
    walk(wsRoot);
    return all;
}

/**
 * List all *.todo.yaml files across the workspace as relative paths.
 */
export function listWorkspaceTodoFiles(): string[] {
    const wsRoot = workspaceFolder();
    if (!wsRoot) return [];
    const files: string[] = [];
    function walk(dir: string): void {
        let entries: fs.Dirent[];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
            if (e.name.startsWith('.') || e.name === 'node_modules') continue;
            const fp = path.join(dir, e.name);
            if (e.isDirectory()) { walk(fp); }
            else if (e.name.endsWith('.todo.yaml') && !isSuggestedTodoFile(e.name)) {
                files.push(path.relative(wsRoot, fp));
            }
        }
    }
    walk(wsRoot);
    return files.sort();
}

/**
 * Todo `todoId` of quest `questId` as tom_aiom_ts_api addresses it — its own id, or `<quest>/<id>` of another quest
 * (`qualifiedTodoAddress`), a reference entry followed to its record across quests (`resolveQuestTodo`) — in this
 * manager's file form (`_sourceFile`) with the quest it lies in; undefined when there is none. A walk over a reference to
 * another quest's group runs the record's members through its own quest under such ids (utils/todoWalkOrder.ts).
 */
function questTodoJson(questId: string, todoId: string): { quest: string; item: TodoJson } | undefined {
    const context = pomContextForFile(questFolder(questId));
    const found = resolveQuestTodo(context, questId, todoId);
    return found ? { quest: found.quest, item: mapToTodo(found.hit.entry.json ?? {}, path.basename(found.hit.file.path)) } : undefined;
}

/**
 * Find a single todo by ID across all files in a quest.
 * Returns the item with `_sourceFile` set, or undefined.
 */
function findTodoByIdJson(questId: string, todoId: string): TodoJson | undefined {
    // A todo of another quest named `<quest>/<id>` (a member of a referenced group a walk runs here): answered as a
    // reference entry's record, as the walk reads it.
    if (qualifiedTodoAddress(questId, todoId)) {
        const record = questTodoJson(questId, todoId);
        return record ? { ...record.item, id: todoId, ref: todoId, recordQuest: record.quest } : undefined;
    }
    // Resolving an id must still reach a todo that was archived or deleted —
    // otherwise the caller cannot tell "no such todo" from "retired todo".
    const todo = lookupInQuest(questId, todoId);
    // A reference entry answers its record (marked with `ref` and the record's quest): what a walk reads.
    if (todo?.ref) {
        const record = resolveTodoPointerJson(questId, todoId);
        if (record) { return { ...record.item, id: todo.id, ref: todo.ref, recordQuest: record.quest }; }
    }
    return todo;
}

/**
 * The release a todo belongs to, derived (utils/todoResolver.ts `releasesOf`): the `release` of the release todo it
 * is a member of (directly or through a release phase todo) and that todo as `<quest>/<id>`; undefined when none.
 */
export function releaseOfTodo(questId: string, todoId: string): { release: string; releaseTodoId: string } | undefined {
    const root = path.dirname(questFolder(questId));
    const [release] = new TodoResolver(liveTodoSource(root)).releasesOf(questId, todoId);
    if (!release || typeof release.entry.release !== 'string') { return undefined; }
    return { release: release.entry.release, releaseTodoId: `${release.quest}/${String(release.entry.id)}` };
}

/**
 * The record a reference entry `questId`/`todoId` stands for (utils/todoResolver.ts: rename stubs followed, a
 * deleted record answered), read through this manager; undefined when it is no reference entry or does not resolve.
 */
function resolveTodoPointerJson(questId: string, todoId: string): { quest: string; item: TodoJson } | undefined {
    // `<quest>/<id>` of another quest: that todo, its own reference followed (tom_aiom_ts_api).
    if (qualifiedTodoAddress(questId, todoId)) { return questTodoJson(questId, todoId); }
    const root = path.dirname(questFolder(questId));
    const res = new TodoResolver(liveTodoSource(root)).resolve(questId, todoId);
    if (!res.entry || res.entry.entry.ref === undefined || !res.record) { return undefined; }
    const item = readTodoFileJson(path.join(root, res.record.quest, res.record.fileName)).find((t) => t.id === String(res.record!.entry.id));
    return item ? { quest: res.record.quest, item } : undefined;
}

/**
 * Create a new todo item in a file (appends to the `todos` sequence).
 * If the file does not exist, creates it with a minimal structure.
 */
function createTodoJson(
    questId: string,
    todo: TodoJson,
    targetFile?: string,
): TodoJson {
    const refused = todoIdRefusal(String(todo.id ?? ''));
    if (refused) { throw new Error(refused); }
    const folder = questFolder(questId);
    if (!fs.existsSync(folder)) { fs.mkdirSync(folder, { recursive: true }); }

    let fileName = targetFile ?? `todos.${questId}.todo.yaml`;
    // Ensure the file name always ends with .todo.yaml
    if (!fileName.endsWith('.todo.yaml')) {
        if (fileName.endsWith('.yaml')) {
            fileName = fileName.replace(/\.yaml$/, '.todo.yaml');
        } else {
            fileName = fileName + '.todo.yaml';
        }
    }
    const filePath = path.join(folder, fileName);

    // A new file: the schema comment, the quest, the creation date and an empty `todos` list.
    const file: TodoFileText = fs.existsSync(filePath)
        ? readTodoFileText(filePath)
        : (() => {
            const text = schemaComment(filePath) + yamlEntry('quest', questId, 0, '\n') + yamlEntry('created', todayLocalDate(), 0, '\n') + 'todos: []\n';
            return { text, parsed: TodoText.parse(text) };
        })();
    const isNewFile = !fs.existsSync(filePath);
    const plain = buildTodoPlain(withFiledStatus(todo));
    commitTodoFile(filePath, isNewFile ? null : file.text, withFileUpdated(file.parsed.withInserted(plain)), (t) => t.entryFor(todo.id) !== null);
    assertTodoPersisted(filePath, todo.id, 'present', 'createTodo');
    assertTodoFieldsPersisted(filePath, todo.id, plain, 'createTodo');

    return { ...withFiledStatus(todo), _sourceFile: fileName, created: plain.created as string };
}

/** A todo filed with an open decision is `decision-needed` (pefix1, {@link filedStatus}). */
/**
 * `todo` as {@link createTodoJson} would write it and a reader would read it back, without touching a file: the builder,
 * the YAML text, the reader (sugcheck1: a suggestion is checked as Add todo will see it). Throws what the builder
 * throws for a record it cannot write.
 */
function todoAsWrittenAndReadJson(todo: TodoJson): TodoJson {
    const written = TodoText.parse('todos: []\n').withInserted(buildTodoPlain(withFiledStatus(todo)));
    return mapToTodo(TodoText.parse(written).entries[0].raw);
}

function withFiledStatus<T extends TodoJsonUpdates>(todo: T): T {
    const given = todo.status === undefined ? undefined : String(todo.status);
    const status = filedStatus(given, todo.decisions);
    return status === given ? todo : { ...todo, status } as T;
}

/** An update that adds an open decision moves the todo into `decision-needed` (pefix1, {@link statusForNewOpenDecision}). */
function withDecisionStatus<U extends TodoJsonUpdates>(before: TodoJson, updates: U): U {
    const status = statusForNewOpenDecision(before, updates);
    return status ? { ...updates, status } as U : updates;
}

// ============================================================================
// Filing a todo: filed_by and the unblock entries
// ============================================================================

let filedByContextProvider: (() => FiledByContext) | undefined;
let todoCompletionHook: ((questId: string, todo: QuestTodoRecord) => void) | undefined;

/**
 * Register what happens when an update completes a todo that has an
 * `on_done` (services/todoOnDoneRunner.ts: carried out now, or left to the
 * queue's claim when a walk runs the todo). Set once at activation.
 */
let todoEventHook: ((questId: string, before: QuestTodoRecord, after: QuestTodoRecord) => void) | undefined;

/** Install what raises a todo's events on every update (services/todoEventRunner.ts; activation). */
export function setTodoEventHook(hook: ((questId: string, before: QuestTodoRecord, after: QuestTodoRecord) => void) | undefined): void {
    todoEventHook = hook;
}

export function setTodoCompletionHook(hook: ((questId: string, todo: QuestTodoRecord) => void) | undefined): void {
    todoCompletionHook = hook;
}

/** Who else hears of a completion (the quest keeper's what-changed prompts, 02_cex5). */
const todoCompletionListeners = new Set<(questId: string, todo: QuestTodoRecord) => void>();

/** Hear of every completed todo (a group completed by its members too); answers the unregister function. */
export function onTodoCompleted(listener: (questId: string, todo: QuestTodoRecord) => void): () => void {
    todoCompletionListeners.add(listener);
    return () => { todoCompletionListeners.delete(listener); };
}

/** The completion follow-ups: the hook, then the listeners; none ever fails the write. */
function todoCompleted(questId: string, todo: TodoJson): void {
    const record = recordOf(todo);
    try { todoCompletionHook?.(questId, record); } catch { /* the follow-up never fails the write */ }
    for (const listener of [...todoCompletionListeners]) {
        try { listener(questId, record); } catch { /* the follow-up never fails the write */ }
    }
}

/**
 * The groups todo `todoId` of `questId` is a member of (`part_of`): the live
 * group todos whose `comprised_of` names it, as their id in the same quest or
 * `<quest>/<id>`. Derived on every read, never stored (vscimpb125).
 */
export function todoPartOf(questId: string, todoId: string): string[] {
    const root = todoQuestsRoot();
    return root ? todoPartOfIn(root, questId, todoId) : [];
}

// A group the members completed (utils/todoBlockingCascade.ts) runs its `on_done`
// like a todo completed through updateTodoJson.
setGroupCompletedHook((questId, todoId) => {
    const group = findTodoByIdJson(questId, todoId);
    if (group) {
        todoCompleted(questId, group);
    }
});

/**
 * The open members of group todo `groupId` of `questId` (groupopen1, utils/groupOpenMembers.ts): its `comprised_of`
 * members that are neither completed nor cancelled, each with its status (a member not found has none), in their
 * order. Empty for a todo that is no group or whose members are all done.
 */
export function openGroupMembers(questId: string, groupId: string): Array<{ id: string; status?: string }> {
    const group = findTodoById(questId, groupId);
    const members = group?.comprisedOf ?? [];
    return members.flatMap((ref) => {
        const slash = ref.indexOf('/');
        const [quest, id] = slash > 0 ? [ref.slice(0, slash), ref.slice(slash + 1)] : [questId, ref];
        let status: string | undefined;
        try { status = findTodoById(quest, id)?.status; } catch { status = undefined; }
        return memberDone(status) ? [] : [{ id: ref, ...(status ? { status } : {}) }];
    });
}

/**
 * The warning when group todo `groupId` of `questId` is set completed by hand while members are open (groupopen1):
 * allowed, the warning names them; undefined when none is open (or it is no group).
 */
export function groupCompletionWarningOf(questId: string, groupId: string): string | undefined {
    return groupCompletionWarning(groupId, openGroupMembers(questId, groupId));
}

/**
 * Settle the groups naming todos `todoIds` of quest `questId` as they stand
 * now — the check a member's status change runs (utils/todoGroups.ts), run
 * when a walk ends (the queue's GROUP item or `<prefix>*` walk), so a group
 * whose members are all done completes even when the last of them was done
 * before. Answers nothing; the groups' `on_done` follows as on any completion.
 */
export function settleGroupsOf(questId: string, todoIds: readonly string[]): void {
    const root = todoQuestsRoot();
    if (!root || !todoIds.length) { return; }
    const crossings = todoIds.flatMap((id) => {
        const todo = findTodoByIdJson(questId, id);
        if (!todo?.status) { return []; }
        // A reference entry (or `<quest>/<id>` of another quest) is settled as its record, in the record's quest:
        // the groups naming the record are there.
        const record = todo.ref ? resolveTodoPointerJson(questId, id) : undefined;
        return record
            ? [{ quest: record.quest, id: record.item.id, status: String(record.item.status ?? todo.status) }]
            : [{ quest: questId, id, status: String(todo.status) }];
    });
    applyBlockingCascade(crossings, root);
}

/**
 * Register what a call knows about where it runs (window quest, caller
 * session, process run, the queue item's claimed todo and sender), read by
 * {@link fileTodoJson} for `filed_by`. Set once at activation; without it a todo
 * is filed with the time and run `default` only.
 */
export function setTodoFiledByContextProvider(provider: (() => FiledByContext) | undefined): void {
    filedByContextProvider = provider;
}

/** The `filed_by` block of a todo filed now, from the registered context. */
export function currentTodoFiledBy(now: Date = new Date()): TodoFiledBy {
    let ctx: FiledByContext = {};
    try { ctx = filedByContextProvider?.() ?? {}; } catch { ctx = {}; }
    return buildFiledBy(ctx, now);
}

// ============================================================================
// @TOM INFO › NOTIFICATIONS (vscimpb124)
// ============================================================================

/** The quest of a quest todo file (`<quests root>/<quest>/<file>.todo.yaml`); undefined for any other todo file. */
export function questOfTodoFile(filePath: string): string | undefined {
    const root = todoQuestsRoot();
    if (!root) { return undefined; }
    const dir = path.dirname(path.resolve(filePath));
    return path.dirname(dir) === path.resolve(root) ? path.basename(dir) : undefined;
}

/** NOTIFICATIONS: a todo was filed (or imported) in `questId`. */
export function notifyTodoCreated(questId: string, todo: QuestTodoRecord): void {
    notifyTodoCreatedJson(questId, todoJsonOf(todo) as TodoJson);
}

function notifyTodoCreatedJson(questId: string, todo: TodoJson): void {
    const forUser = userTodoDraft(questId, todo as unknown as Parameters<typeof userTodoDraft>[1]);
    emitNotifications([todoCreatedDraft(questId, todo as unknown as Record<string, unknown> & { id: string }), ...(forUser ? [forUser] : [])]);
}

/** NOTIFICATIONS: a todo of `questId` was updated; one event per call, its status change or its edit. */
function notifyTodoUpdated(questId: string, before: TodoJson, after: TodoJson): void {
    // The todo's events (on_event) and the failure event: raised here, the one point every update passes.
    try { todoEventHook?.(questId, recordOf(before), recordOf(after)); } catch { /* an event never fails the write */ }
    const draft = todoUpdateDraft(questId, before as unknown as Record<string, unknown> & { id: string }, after as unknown as Record<string, unknown> & { id: string });
    // USER NOTIFICATIONS (vscimpb170): a todo that became the user's (decision-needed, a user action).
    const forUser = userTodoDraft(questId, after as unknown as Parameters<typeof userTodoDraft>[1], before as unknown as Parameters<typeof userTodoDraft>[2]);
    const drafts = [...(draft ? [draft] : []), ...(forUser ? [forUser] : [])];
    if (drafts.length) { emitNotifications(drafts); }
}

/**
 * File a NEW todo (the todo tools, the todo panel): {@link createTodoJson} with
 * `filed_by` written from the call's context (a caller's own value is
 * replaced). Moves and renames use `createTodoJson`, which keeps the record as it
 * is.
 */
function fileTodoJson(
    questId: string,
    todo: TodoJson,
    targetFile?: string,
    /** Who files it, when it is not the caller: the agent whose answer suggested it (tomAi_answerUser, vscimpb171). */
    filedBy?: TodoFiledBy,
): TodoJson {
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
    const created = createTodoJson(questId, { ...todo, filed_by: filedBy ?? currentTodoFiledBy() }, targetFile);
    notifyTodoCreatedJson(questId, created);
    return created;
}

/**
 * Update fields of an existing todo item in place (CST preservation).
 */
function updateTodoJson(
    questId: string,
    todoId: string,
    updates: TodoJsonUpdates,
): TodoJson | undefined {
    // A todo of another quest named `<quest>/<id>` (a member of a referenced group a walk runs here): written in its
    // own quest, as a reference entry's record is.
    // The address is tom_aiom_ts_api's (the record behind it); the write is this manager's, with its reactions.
    if (qualifiedTodoAddress(questId, todoId)) {
        const record = questTodoJson(questId, todoId);
        if (!record) { return undefined; }
        const after = updateTodoJson(record.quest, record.item.id, updates);
        return after ? { ...after, id: todoId, ref: todoId, recordQuest: record.quest } : undefined;
    }
    // A reference entry holds only `id` and `ref`: the update is written into its record, in the record's quest
    // (a walk that reached the pointer; the todo tools refuse such a write before it gets here).
    const raw = lookupInQuest(questId, todoId);
    if (raw?.ref) {
        const record = resolveTodoPointerJson(questId, todoId);
        if (!record) { throw new Error(`"${todoId}" in quest "${questId}" is a reference entry to ${raw.ref}, which does not resolve: nothing written.`); }
        const after = updateTodoJson(record.quest, record.item.id, updates);
        return after ? { ...after, id: todoId, ref: raw.ref, recordQuest: record.quest } : undefined;
    }
    // Find which file contains this todo — including retired files, so an
    // archived todo can still be edited rather than silently not found.
    const folder = questFolder(questId);
    for (const fileName of listTodoFiles(questId, ALL_TODO_FILES)) {
        const filePath = path.join(folder, fileName);
        if (!cachedTodoFile(filePath)?.index.has(todoId)) { continue; }
        const file = readTodoFileText(filePath);
        const entry = file.parsed.entryFor(todoId);
        if (!entry) { continue; }
        const before = mapToTodo(entry.raw, fileName);
        // What was actually asked for, collected as it is applied, so
        // the read-back compares against the same set the writer
        // touched rather than against every field the caller's object
        // happens to carry.
        let applied: Record<string, unknown> = {};
        const edit = editedTodoText(file, todoId, (item) => { applied = applyTodoUpdates(item, withDecisionStatus(before, updates)); });
        if (!edit) { continue; }
        commitTodoFile(filePath, file.text, edit.text, (t) => t.entryFor(todoId) !== null);
        // SCD202. The presence check the other mutators use says
        // nothing here: a lost update leaves the todo present with its
        // OLD content, so the only evidence is the content itself.
        assertTodoPersisted(filePath, todoId, 'present', 'updateTodo');
        assertTodoFieldsPersisted(filePath, todoId, applied, 'updateTodo');
        const after = mapToTodo(edit.after, fileName);
        notifyTodoUpdated(questId, before, after);
        // Completed (a repeated todo on every completion): its follow-up (ww_a_collab-5).
        if (isCompletion(before, updates.status)) {
            todoCompleted(questId, after);
        }
        return after;
    }
    return undefined;
}

/**
 * Leave `decision-needed` by hand (pefix1; the Q and A editor's *Reset todo /
 * Answer done*): the todo's status becomes `group` for a group todo, else
 * `not-started` — the one way out of the status besides setting another
 * status explicitly; writing an answer into a decision never does it. A todo
 * not in `decision-needed` is left as it is (`changed: false`).
 */
export function releaseDecisions(
    questId: string,
    todoId: string,
): { ok: true; status: string; changed: boolean } | { ok: false; error: string } {
    const todo = findTodoByIdJson(questId, todoId);
    if (!todo) { return { ok: false, error: `Todo ${questId}/${todoId} was not found.` }; }
    if (todo.status !== 'decision-needed') { return { ok: true, status: String(todo.status ?? 'not-started'), changed: false }; }
    const status = releasedStatus(todo as { comprised_of?: unknown });
    const after = updateTodoJson(questId, todoId, { status } as TodoJsonUpdates);
    return after ? { ok: true, status, changed: true } : { ok: false, error: `Todo ${questId}/${todoId} could not be updated.` };
}

/**
 * Delete a todo item from its underlying YAML file.
 * If sourceFile is provided, it is used first to locate the concrete file.
 */
export function deleteTodo(
    questId: string,
    todoId: string,
    sourceFile?: string,
): boolean {
    const wsRoot = workspaceFolder();
    if (!wsRoot) return false;

    const deleteFromFile = (filePath: string): boolean => {
        const erased = removeTodoEntry(filePath, todoId);
        if (!erased) { return false; }
        assertTodoPersisted(filePath, todoId, 'absent', 'deleteTodo');
        // A process in progress on it is ended (02b_rcy1d): its queue items go, the journal says so.
        notifyTodosRetired([{ quest: questOfTodoFile(filePath) ?? path.basename(path.dirname(filePath)), id: todoId, processes: Array.isArray(erased.processes) ? erased.processes : [], kind: 'erased', ...(typeof erased.ref === 'string' ? { ref: erased.ref } : {}) }]);
        return true;
    };

    if (sourceFile && sourceFile.endsWith('.todo.yaml')) {
        const candidates = new Set<string>();
        if (path.isAbsolute(sourceFile)) {
            candidates.add(sourceFile);
        } else {
            if (sourceFile.startsWith('_ai/')) {
                candidates.add(path.join(aiRootOrEmpty() || path.join(wsRoot, '_ai'), sourceFile.slice('_ai/'.length)));
            }
            if (sourceFile.includes('/')) {
                const parts = sourceFile.split('/');
                if (parts.length > 1 && !sourceFile.startsWith('_ai/')) {
                    const qid = parts[0];
                    const fileName = parts.slice(1).join('/');
                    candidates.add(path.join(questFolder(qid), fileName));
                }
                candidates.add(path.join(wsRoot, sourceFile));
            }
            if (questId && !questId.startsWith('__') && !sourceFile.includes('/')) {
                candidates.add(path.join(questFolder(questId), sourceFile));
            }
        }
        for (const fp of candidates) {
            if (deleteFromFile(fp)) return true;
        }
    }

    if (questId && !questId.startsWith('__')) {
        const folder = questFolder(questId);
        // Retired files included: purging a todo from the archive is valid.
        for (const fileName of listTodoFiles(questId, ALL_TODO_FILES)) {
            if (deleteFromFile(path.join(folder, fileName))) return true;
        }
    }

    for (const rel of listWorkspaceTodoFiles()) {
        if (deleteFromFile(path.join(wsRoot, rel))) return true;
    }

    return false;
}

/**
 * Move a todo from one file to another.
 */
function moveTodoJson(
    questId: string,
    todoId: string,
    targetFileName: string,
): TodoJson | undefined {
    // Ensure the target file name always ends with .todo.yaml
    let normalizedTarget = targetFileName;
    if (!normalizedTarget.endsWith('.todo.yaml')) {
        if (normalizedTarget.endsWith('.yaml')) {
            normalizedTarget = normalizedTarget.replace(/\.yaml$/, '.todo.yaml');
        } else {
            normalizedTarget = normalizedTarget + '.todo.yaml';
        }
    }
    const folder = questFolder(questId);

    // 1. Find and remove from source — retired files included, so moving a
    //    todo OUT of the archive (un-archiving) works.
    for (const fileName of listTodoFiles(questId, ALL_TODO_FILES)) {
        const filePath = path.join(folder, fileName);
        if (!cachedTodoFile(filePath)?.index.has(todoId)) { continue; }
        const removed = removeTodoEntry(filePath, todoId);
        if (!removed) { continue; }
        const todoPlain = mapToTodo(removed);
        // SCD202. The target half verifies itself — `createTodoJson` below checks
        // both presence and fields. The SOURCE half had nothing, and a lost
        // removal here leaves the todo in BOTH files: a duplicate id, which
        // reads as a move that worked.
        assertTodoPersisted(filePath, todoId, 'absent', 'moveTodo');

        // 2. Add to target
        return createTodoJson(questId, todoPlain, normalizedTarget);
    }
    return undefined;
}

/**
 * The file in a quest's folder that holds `todoId`: `sourceFile` (a file name
 * in the quest folder) when given and it holds the id, else whichever of the
 * quest's todo files does, session and retired files included.
 */
export function questTodoSourcePath(questId: string, todoId: string, sourceFile?: string): string | undefined {
    const folder = questFolder(questId);
    if (sourceFile) {
        const candidate = path.join(folder, path.basename(sourceFile));
        if (findTodoByIdInFileJson(candidate, todoId)) { return candidate; }
    }
    const found = findTodoByIdJson(questId, todoId);
    return found?._sourceFile ? path.join(folder, found._sourceFile) : undefined;
}

/** True when `_ai/quests/<questId>/` exists. */
export function questExists(questId: string): boolean {
    return !!questId && !questId.startsWith('__') && fs.existsSync(questFolder(questId));
}

/** Where {@link moveTodoToDestination} moves a todo: a quest's own todo file, or `workspace.todo.yaml`. */
export type TodoMoveDestination = { kind: 'quest'; questId: string } | { kind: 'workspace' };

export type TodoTransferResult =
    | { ok: true; todo: QuestTodoRecord; targetPath: string }
    | { ok: false; reason: string };

/** The file a destination writes to: `todos.<quest>.todo.yaml`, or `<wsRoot>/workspace.todo.yaml`. */
export function todoDestinationPath(dest: TodoMoveDestination): string | undefined {
    if (dest.kind === 'quest') { return persistentTodoPath(dest.questId); }
    const wsRoot = workspaceFolder();
    return wsRoot ? path.join(wsRoot, 'workspace.todo.yaml') : undefined;
}

/**
 * Move one todo out of any todo file (a quest file, a session file,
 * `workspace.todo.yaml`, an archived sibling) into a quest's todo file or the
 * workspace todo file. Every field travels, unknown ones included
 * (`buildTodoPlain`). When `origin` is given and the todo leaves it, the
 * origin is noted in `notes` (`[moved from quest: <id>]`), so a todo that
 * crossed quests says where it came from.
 *
 * The target is written first and the source second, each verified: a failure
 * between them leaves a duplicate that the verifier reports, never a todo that
 * is in neither file. Refused, with nothing written: a source that does not
 * hold the id, a target that is the source, and a target that already holds a
 * todo with that id.
 */
export function moveTodoToDestination(
    sourcePath: string,
    todoId: string,
    dest: TodoMoveDestination,
    origin?: string,
    /**
     * New ids for the todos moved together (a prefix chosen for the target
     * quest): this todo takes its new id, and its `blocked_by` / `dependencies` / `comprised_of`
     * entries naming another moved todo follow that one's new id.
     */
    renames?: ReadonlyMap<string, string>,
): TodoTransferResult {
    const targetPath = todoDestinationPath(dest);
    if (!targetPath) { return { ok: false, reason: 'No workspace root.' }; }
    if (path.resolve(targetPath) === path.resolve(sourcePath)) {
        return { ok: false, reason: `${todoId} is already in ${path.basename(targetPath)}.` };
    }
    if (!fs.existsSync(sourcePath)) { return { ok: false, reason: `No todo file at ${sourcePath}.` }; }
    const sourceEntry = readTodoFileText(sourcePath).parsed.entryFor(todoId);
    if (!sourceEntry) {
        return { ok: false, reason: `${todoId} is not in ${path.basename(sourcePath)}.` };
    }
    const newId = renames?.get(todoId) ?? todoId;
    const refused = newId !== todoId ? todoIdRefusal(newId) : undefined;
    if (refused) { return { ok: false, reason: refused }; }
    if (findTodoByIdInFileJson(targetPath, newId)) {
        return { ok: false, reason: `${path.basename(targetPath)} already holds a todo ${newId}.` };
    }

    const todo = mapToTodo(sourceEntry.raw);
    const destLabel = dest.kind === 'quest' ? `quest: ${dest.questId}` : 'workspace';
    if (origin && origin !== destLabel) {
        todo.notes = `${todo.notes ?? ''}\n[moved from ${origin}${newId !== todoId ? ` as ${todoId}` : ''}]`.trim();
    } else if (newId !== todoId) {
        todo.notes = `${todo.notes ?? ''}\n[renamed from ${todoId}]`.trim();
    }
    if (renames?.size) {
        todo.id = newId;
        const follow = (ids?: string[]): string[] | undefined => ids?.map((d) => renames.get(d) ?? d);
        if (todo.blocked_by) { todo.blocked_by = follow(todo.blocked_by); }
        if (todo.dependencies) { todo.dependencies = follow(todo.dependencies); }
        if (todo.comprised_of) { todo.comprised_of = follow(todo.comprised_of); }
        if (todo.phases) { todo.phases = todo.phases.map((phase: string[]) => follow(phase) ?? phase); }
    }

    // 1. The target, verified by the create itself.
    const moved = dest.kind === 'quest'
        ? createTodoJson(dest.questId, todo)
        : createTodoJsonInFile(targetPath, todo, { scope: { area: 'workspace' } });
    // Numbered into a group: at the end of the group, before its finalizers.
    if (renames?.size && newId !== todoId && todoIdPrefix(newId)) {
        placeTodoInGroup(targetPath, newId, todoIdPrefix(newId));
    }

    // 2. The source.
    removeTodoEntry(sourcePath, todoId);
    assertTodoPersisted(sourcePath, todoId, 'absent', 'moveTodoToDestination');

    // 3. The reference entries to it in every quest follow it to its new quest (the same id).
    const sourceQuest = questOfTodoFile(sourcePath);
    if (dest.kind === 'quest' && sourceQuest && sourceQuest !== dest.questId && newId === todoId) {
        retargetPointers(sourceQuest, dest.questId, todoId);
    }

    return { ok: true, todo: recordOf({ ...moved, _sourceFile: path.basename(targetPath) }), targetPath };
}

/** The ids of a todo file's todos, in file order. */
function idsOf(parsed: TodoText): string[] {
    return parsed.entries.map((e) => String(e.raw.id ?? ''));
}

/**
 * Move todo `todoId` of `filePath` to the end of group `prefix` in that file:
 * after the group's last todo numbered below its finalizers (`<prefix>999` and
 * higher), else before its first finalizer, else to the end
 * (todoDestinationPicker.groupInsertIndex).
 */
export function placeTodoInGroup(filePath: string, todoId: string, prefix: string): void {
    const file = readTodoFileText(filePath);
    const ids = idsOf(file.parsed);
    const from = ids.indexOf(todoId);
    if (from === -1) { return; }
    ids.splice(from, 1);
    const at = groupInsertIndex(ids, prefix);
    if (at === from) { return; }
    commitTodoFile(filePath, file.text, file.parsed.withMoved(from, at), (t) => t.entryFor(todoId) !== null);
    assertTodoPersisted(filePath, todoId, 'present', 'placeTodoInGroup');
}

/** What renameQuestTodo answers. */
export type TodoRenameResult =
    | {
        ok: true;
        /** Nothing was written: what the rename would do. */
        dryRun: boolean;
        /** The live todo file the todo is (or would be) in. */
        file: string;
        /** `blocked_by` / `dependencies` / `comprised_of` entries rewritten (on a dry run: that would be). */
        references: number;
        /** The `-deleted` file holding (or that would hold) the stub under the old id; absent when the id stays or was never committed. */
        stubFile?: string;
    }
    | { ok: false; reason: string };

/** The todo fields that name other todos by id. */
const TODO_REFERENCE_FIELDS = ['blocked_by', 'dependencies', 'comprised_of'] as const;

/**
 * Rename todo `oldId` of quest `questId` to `newId`. The todo keeps every
 * field, its notes gain `[renamed from <old>]`, and every `blocked_by` /
 * `dependencies` entry naming it in the quest's live todo files follows
 * (`<old>` and `<quest>/<old>`; `blocking` follows by the write's own sync),
 * as does every `<quest>/<old>` in the other quests' live todo files. The old
 * id stays in the corpus as a cancelled stub naming the new id, in the
 * `-deleted` sibling of the file the todo was in: the `_ai` commit guard
 * (todo_schema_guard.py, invariant 5) refuses an id that vanishes. An id
 * that was never committed (not at HEAD; {@link committedTodoIds}) needs no
 * stub and gets none. The new id must match the todo schema's id pattern
 * ({@link todoIdRefusal}).
 * With `group`, it moves to the end of that id group, before the group's
 * finalizers: into `targetFile` when given (a live todo file of the quest), else
 * within its own file. Refused, nothing written: an unknown todo, an id that is
 * empty, holds a space or a path character (the todo panel's ID edit,
 * todoIdInputError), an id some todo of the quest already has (archived or
 * deleted ones included), a `group` that is no prefix. `dryRun` checks the same
 * and counts the references it would rewrite, writing nothing.
 */
export function renameQuestTodo(
    questId: string,
    oldId: string,
    newId: string,
    opts: { group?: string; targetFile?: string; dryRun?: boolean; committed?: ReadonlySet<string> } = {},
): TodoRenameResult {
    const id = newId.trim();
    const shape = todoIdInputError(id, oldId, new Set()) ?? (id !== oldId ? todoIdRefusal(id) : undefined);
    if (shape) { return { ok: false, reason: shape }; }
    if (opts.group !== undefined) {
        const group = validateTodoPrefix(opts.group);
        if (group) { return { ok: false, reason: `group: ${group}` }; }
    }
    const files = listTodoFiles(questId).map((f) => path.join(questFolder(questId), f));
    const source = files.find((f) => !!findTodoByIdInFileJson(f, oldId));
    if (!source) { return { ok: false, reason: `${oldId} is in no live todo file of quest ${questId}.` }; }
    if (id !== oldId && lookupInQuest(questId, id)) {
        return { ok: false, reason: `Quest ${questId} already has a todo ${id} (archived and deleted todos count).` };
    }
    const target = opts.targetFile && path.resolve(opts.targetFile) !== path.resolve(source) ? opts.targetFile : source;
    if (!files.some((f) => path.resolve(f) === path.resolve(target))) {
        return { ok: false, reason: `${path.basename(target)} is not a live todo file of quest ${questId}.` };
    }
    const committed = 'committed' in opts ? opts.committed : committedTodoIds(questFolder(questId));
    const stubFile = id !== oldId && renameNeedsStub(oldId, committed) ? deletedTodoFileName(path.basename(source)) : undefined;
    const others = (): string[] => listQuestIds().filter((q) => q !== questId)
        .flatMap((q) => listTodoFiles(q).map((f) => path.join(questFolder(q), f)));
    const renamed = { quest: questId, from: oldId, to: id };
    const renames = (): Array<[string[], Map<string, string>]> => [
        [files, new Map([[oldId, id], [`${questId}/${oldId}`, `${questId}/${id}`]])],
        [others(), new Map([[`${questId}/${oldId}`, `${questId}/${id}`]])],
    ];
    if (opts.dryRun) {
        const holders: string[] = [];
        const references = id === oldId ? 0 : renames().reduce((n, [f, named]) => n + rewriteTodoReferences(f, named, false, renamed, holders), 0)
            + renamePointerIds(holders, oldId, id, false);
        return { ok: true, dryRun: true, file: path.basename(target), references, ...(stubFile ? { stubFile } : {}) };
    }

    // 1. The todo itself: renamed, and moved into the target file when that is another.
    const sourceFile = readTodoFileText(source);
    const at = idsOf(sourceFile.parsed).indexOf(oldId);
    const entry = sourceFile.parsed.entries[at];
    const node = new TodoEdit(structuredClone(entry.raw) as Record<string, unknown>);
    if (id !== oldId) {
        node.set('id', id);
        const notes = node.get('notes');
        node.set('notes', `${typeof notes === 'string' && notes.trim() ? `${notes.trimEnd()}\n` : ''}[renamed from ${oldId}]`);
        node.set('updated', todayLocalDate());
    }
    const renamedText = sourceFile.parsed.withItem(at, node.map);
    if (target === source) {
        commitTodoFile(source, sourceFile.text, renamedText, (t) => t.entryFor(id) !== null);
        assertTodoPersisted(source, id, 'present', 'renameQuestTodo');
    } else {
        // The todo's own text moves (comments inside it kept), renamed.
        const renamedSource = TodoText.parse(renamedText);
        const block = renamedSource.blockOf(at);
        const targetFile = readTodoFileText(target);
        commitTodoFile(target, targetFile.text, targetFile.parsed.withInsertedBlock(block), (t) => t.entryFor(id) !== null);
        assertTodoPersisted(target, id, 'present', 'renameQuestTodo');
        commitTodoFile(source, sourceFile.text, renamedSource.withoutTodo(at), (t) => t.entryFor(oldId) === null);
        assertTodoPersisted(source, oldId, 'absent', 'renameQuestTodo');
    }
    if (opts.group) { placeTodoInGroup(target, id, opts.group); }

    // 2. The references to it, and the stub that keeps the old id in the corpus.
    let references = 0;
    if (id !== oldId) {
        const holders: string[] = [];
        for (const [f, named] of renames()) { references += rewriteTodoReferences(f, named, true, renamed, holders); }
        if (stubFile) { writeRenameStub(questId, source, oldId, id); }
        references += renamePointerIds(holders, oldId, id, true);
    }
    return { ok: true, dryRun: false, file: path.basename(target), references, ...(stubFile ? { stubFile } : {}) };
}

/**
 * Rewrite every `blocked_by` / `dependencies` / `comprised_of` entry of `files` that `named`
 * maps to a new value, and with `renamed` every `on_done.todos` entry
 * (`<quest>/<id>`, a bare id in the quest of the file) and `filed_by.todo`
 * naming the renamed todo; answers how many entries changed. With
 * `write: false` nothing is written: only the count (a dry run).
 */
function rewriteTodoReferences(
    files: readonly string[],
    named: ReadonlyMap<string, string>,
    write = true,
    renamed?: { quest: string; from: string; to: string },
    /** Filled with the files whose reference entries (pointers) to the renamed todo were rewritten, id included. */
    pointerHolders?: string[],
): number {
    let references = 0;
    for (const file of files) {
        let changed = 0;
        const written = new Map<string, Record<string, unknown>>();
        editTodosInFile(file, (item, id) => {
            const before = changed;
            for (const field of TODO_REFERENCE_FIELDS) {
                const mapped = mapStringList(item.get(field), (v) => named.get(v));
                if (mapped?.changed) { item.set(field, mapped.list); changed += mapped.changed; }
            }
            // A group's phases name its members as comprised_of does (tom_todo_model 7).
            const phases = item.get('phases');
            if (Array.isArray(phases)) {
                item.set('phases', phases.map((phase: unknown) => {
                    const mapped = mapStringList(phase, (v) => named.get(v));
                    if (!mapped) { return phase; }
                    changed += mapped.changed;
                    return mapped.list;
                }));
            }
            // A reference entry to the renamed todo follows it: its ref and its id (a pointer's id is its record's).
            if (renamed && item.get('ref') === `${renamed.quest}/${renamed.from}`) {
                item.set('ref', `${renamed.quest}/${renamed.to}`);
                item.set('id', renamed.to);
                changed++;
                if (pointerHolders && !pointerHolders.includes(file)) { pointerHolders.push(file); }
                written.set(renamed.to, { ref: `${renamed.quest}/${renamed.to}` });
                return true;
            }
            if (renamed) { changed += rewriteFollowUpIds(item, path.basename(path.dirname(file)), renamed); }
            if (changed === before) { return false; }
            const fields: Record<string, unknown> = {};
            for (const field of TODO_REFERENCE_FIELDS) {
                if (Array.isArray(item.get(field))) { fields[field] = item.get(field); }
            }
            if (Array.isArray(item.get('phases'))) { fields.phases = item.get('phases'); }
            const read = mapToTodo(item.map);
            if (read.on_done) { fields.on_done = read.on_done; }
            if (read.filed_by) { fields.filed_by = read.filed_by; }
            written.set(id, fields);
            return true;
        }, write);
        if (changed && !write) { references += changed; continue; }
        if (changed) {
            for (const [todoId, fields] of written) { assertTodoFieldsPersisted(file, todoId, fields, 'rewriteTodoReferences'); }
            references += changed;
        }
    }
    return references;
}

/**
 * A reference entry renamed with its record (its id is the record's): in each holder quest, the entries naming the
 * pointer by its bare id follow it, and a committed old id keeps a stub for the commit guard. Answers the
 * references rewritten (with `write: false`, that would be).
 */
function renamePointerIds(holderFiles: readonly string[], oldId: string, newId: string, write: boolean): number {
    let references = 0;
    const quests = [...new Set(holderFiles.map((f) => path.basename(path.dirname(f))))];
    for (const quest of quests) {
        const files = listTodoFiles(quest).map((f) => path.join(questFolder(quest), f));
        references += rewriteTodoReferences(files, new Map([[oldId, newId]]), write);
        if (!write) { continue; }
        const holder = holderFiles.find((f) => path.basename(path.dirname(f)) === quest)!;
        if (renameNeedsStub(oldId, committedTodoIds(questFolder(quest)))) { writeRenameStub(quest, holder, oldId, newId); }
    }
    return references;
}

/**
 * Point every reference entry to `fromQuest`/`todoId` at `toQuest`/`todoId` (the record moved to another quest,
 * tomAi_transferTodos); answers how many were rewritten.
 */
export function retargetPointers(fromQuest: string, toQuest: string, todoId: string): number {
    let count = 0;
    for (const quest of listQuestIds()) {
        for (const f of listTodoFiles(quest)) {
            const file = path.join(questFolder(quest), f);
            if (!readTodoFileSharedJson(file).some((t) => t.ref === `${fromQuest}/${todoId}`)) { continue; }
            let changed = 0;
            editTodosInFile(file, (item) => {
                if (item.get('ref') !== `${fromQuest}/${todoId}`) { return false; }
                item.set('ref', `${toQuest}/${todoId}`);
                changed++;
                return true;
            });
            if (changed) {
                assertTodoFieldsPersisted(file, todoId, { ref: `${toQuest}/${todoId}` }, 'retargetPointers');
                count += changed;
            }
        }
    }
    return count;
}

/**
 * The members of the group todos among `ids` that move with them when they leave quest `questId`: every live todo
 * of the quest a group names in `comprised_of` (plain, or `<questId>/<id>`), its members' members too, in that order;
 * the ids already in `ids` left out. A member in another quest (`<quest>/<id>`), or one no longer live (archived,
 * deleted), stays where it is: the group then names it by its quest ({@link fixCrossQuestReferences}).
 */
export function groupMembersToMove(questId: string, ids: readonly string[]): string[] {
    const live = new Map(readAllTodosJson(questId).map((t) => [t.id, t] as const));
    const seen = new Set(ids);
    const out: string[] = [];
    const visit = (id: string): void => {
        for (const entry of live.get(id)?.comprised_of ?? []) {
            const member = entry.includes('/') ? (entry.startsWith(`${questId}/`) ? entry.slice(questId.length + 1) : undefined) : entry;
            if (!member || seen.has(member) || !live.has(member)) { continue; }
            seen.add(member);
            out.push(member);
            visit(member);
        }
    };
    for (const id of ids) { visit(id); }
    return out;
}

/** The todo keys whose entries name other todos (`<id>` in the todo's quest, `<quest>/<id>` in another). */
const TODO_LINK_KEYS = ['blocked_by', 'dependencies', 'comprised_of'] as const;

/** Rewrite the link entries of every todo of `file` that `pick` selects with `map` (undefined: unchanged); answers the count. */
function rewriteLinkEntries(file: string, pick: (id: string) => boolean, map: (entry: string) => string | undefined): number {
    let changed = 0;
    // What each changed todo's link lists are now, to read them back after the write.
    const written = new Map<string, Record<string, string[]>>();
    editTodosInFile(file, (item, id) => {
        if (!pick(id)) { return false; }
        let here = 0;
        for (const key of TODO_LINK_KEYS) {
            const mapped = mapStringList(item.get(key), map);
            if (!mapped?.changed) { continue; }
            item.set(key, mapped.list);
            here += mapped.changed;
            const fields = written.get(id) ?? {};
            fields[key] = mapped.list.map((e) => String(e));
            written.set(id, fields);
        }
        changed += here;
        return here > 0;
    });
    if (!changed) { return 0; }
    for (const [id, fields] of written) { assertTodoFieldsPersisted(file, id, fields, 'fixCrossQuestReferences'); }
    return changed;
}

/**
 * After todos moved from quest `fromQuest` to quest `toQuest` (`moves`: old id → new id, the same id when kept), the
 * links between todos still name the right ones:
 *   - a moved todo's entry naming a todo that stayed in `fromQuest` gets its quest (`<fromQuest>/<id>`), one naming
 *     a todo of `toQuest` by its quest loses it, one naming a moved todo takes its new id;
 *   - a todo of `fromQuest` (live, archived or deleted) naming a moved todo names it in `toQuest`;
 *   - a todo of any other quest naming `<fromQuest>/<moved>` names `<toQuest>/<new id>` (or the bare id in `toQuest`).
 * Answers how many entries were rewritten.
 */
export function fixCrossQuestReferences(fromQuest: string, toQuest: string, moves: ReadonlyMap<string, string>): number {
    if (fromQuest === toQuest || !moves.size) { return 0; }
    const movedNew = new Set(moves.values());
    let count = 0;
    for (const f of listTodoFiles(toQuest)) {
        count += rewriteLinkEntries(path.join(questFolder(toQuest), f), (id) => movedNew.has(id), (entry) => {
            if (entry.startsWith(`${toQuest}/`)) { return entry.slice(toQuest.length + 1); }
            if (entry.includes('/')) { return undefined; }
            return moves.get(entry) ?? (movedNew.has(entry) ? undefined : `${fromQuest}/${entry}`);
        });
    }
    for (const f of listTodoFiles(fromQuest, ALL_TODO_FILES)) {
        count += rewriteLinkEntries(path.join(questFolder(fromQuest), f), () => true, (entry) => {
            const id = entry.startsWith(`${fromQuest}/`) ? entry.slice(fromQuest.length + 1) : entry.includes('/') ? undefined : entry;
            return id !== undefined && moves.has(id) ? `${toQuest}/${moves.get(id)}` : undefined;
        });
    }
    for (const quest of listQuestIds()) {
        if (quest === fromQuest || quest === toQuest) { continue; }
        for (const f of listTodoFiles(quest, ALL_TODO_FILES)) {
            count += rewriteLinkEntries(path.join(questFolder(quest), f), () => true, (entry) => {
                if (!entry.startsWith(`${fromQuest}/`)) { return undefined; }
                const id = entry.slice(fromQuest.length + 1);
                return moves.has(id) ? `${toQuest}/${moves.get(id)}` : undefined;
            });
        }
    }
    return count;
}

/**
 * Rewrite the `on_done.todos` entries and the `filed_by.todo` of `item` (a
 * todo of `fileQuest`) that name the renamed todo; answers how many changed.
 */
function rewriteFollowUpIds(item: TodoEdit, fileQuest: string, renamed: { quest: string; from: string; to: string }): number {
    let changed = 0;
    const onDone = item.get('on_done');
    if (isPlainMap(onDone)) {
        // Each target names its quest: a bare id is in the todo's own quest, `<quest>/<id>` in another.
        const mapped = mapStringList(onDone.todos, (value) => {
            const ref = onDoneTargetRef(value, fileQuest);
            if (ref.quest !== renamed.quest || ref.id !== renamed.from) { return undefined; }
            return onDoneTargetEntry({ quest: ref.quest, id: renamed.to }, fileQuest);
        });
        if (mapped?.changed) { item.set('on_done', { ...onDone, todos: mapped.list }); changed += mapped.changed; }
    }
    const filedBy = item.get('filed_by');
    if (isPlainMap(filedBy)) {
        const quest = String(filedBy.quest ?? '').trim() || fileQuest;
        if (quest === renamed.quest && String(filedBy.todo ?? '') === renamed.from) {
            item.set('filed_by', { ...filedBy, todo: renamed.to });
            changed++;
        }
    }
    return changed;
}

/** The cancelled stub a renamed todo leaves under its old id, in the `-deleted` sibling of the file it was in. */
function writeRenameStub(questId: string, sourceFile: string, oldId: string, newId: string): void {
    const stubFile = path.join(questFolder(questId), deletedTodoFileName(path.basename(sourceFile)));
    if (findTodoByIdInFileJson(stubFile, oldId)) { return; }
    const today = todayLocalDate();
    createTodoJsonInFile(stubFile, {
        id: oldId,
        title: `${oldId}: renamed to ${newId}`,
        description: `Renamed ${today} to ${newId}. The todo lives on under the new id; this entry keeps the old id in the todo corpus.`,
        status: 'cancelled',
        _extra: { updated: today, deleted: today },
    } as never, { quest: questId });
}

/** What renameTodoPrefix answers. */
export type TodoPrefixRenameResult =
    | {
        ok: true;
        dryRun: boolean;
        /** The live todos of the group, old and new id, in file order. */
        renames: Array<{ from: string; to: string }>;
        /** References rewritten (on a dry run: that would be). */
        references: number;
        /** Stubs written under the old ids (on a dry run: that would be); a never committed id gets none. */
        stubs: number;
        /** Archived or deleted todos of the group, left as they are. */
        keptArchived: number;
        /** The quest's documents (Markdown and YAML, not its todo files or history) still naming `<from><number>`. */
        documents: Array<{ file: string; count: number }>;
    }
    | { ok: false; reason: string; collisions?: string[] };

/** The quest's documents (relative paths) naming `<prefix><digit>` and how often; todo files and history are skipped. */
function documentsNamingPrefix(questId: string, prefix: string): Array<{ file: string; count: number }> {
    const root = questFolder(questId);
    const pattern = new RegExp(`(?<![A-Za-z0-9_-])${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[0-9]`, 'g');
    const found: Array<{ file: string; count: number }> = [];
    const walk = (dir: string, rel: string): void => {
        let entries: fs.Dirent[];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
            if (e.name.startsWith('.')) { continue; }
            const relPath = rel ? `${rel}/${e.name}` : e.name;
            if (e.isDirectory()) {
                if (e.name !== 'history' && e.name !== 'trail') { walk(path.join(dir, e.name), relPath); }
                continue;
            }
            if (!/\.(md|ya?ml)$/i.test(e.name) || e.name.endsWith('.todo.yaml')) { continue; }
            let text: string;
            try { text = fs.readFileSync(path.join(dir, e.name), 'utf8'); } catch { continue; }
            const count = (text.match(pattern) ?? []).length;
            if (count) { found.push({ file: relPath, count }); }
        }
    };
    walk(root, '');
    return found;
}

/**
 * Rename the id group `from` of quest `questId` to `to`: every live todo whose
 * id prefix ({@link todoIdPrefix}: everything before its number, a leading
 * number included, as in `001_cleanup`) is `from` becomes
 * `<to><rest of its id>`, through {@link renameQuestTodo} — so every reference
 * in the quest and in other quests follows and each committed old id keeps a
 * stub in the `-deleted` sibling. A dry run goes through the same steps, so it
 * answers the references and stubs the real run writes. Every new id must match
 * the todo schema's id pattern. Archived and deleted todos of the group stay as they
 * are. Answers the renames and the quest's documents that still name
 * `<from><number>` (they are not rewritten). Refused, nothing written: a
 * target that is no prefix (empty, a digit after its leading number, a space
 * or path character), the
 * same prefix, a group without live todos, new ids some todo of the quest
 * already has (archived and deleted ones included).
 */
export function renameTodoPrefix(questId: string, from: string, to: string, opts: { dryRun?: boolean } = {}): TodoPrefixRenameResult {
    const target = to.trim();
    const bad = validateTodoPrefix(target);
    if (bad) { return { ok: false, reason: bad }; }
    if (target === from) { return { ok: false, reason: `The group is already ${from}: the same prefix.` }; }
    const live = readAllTodosJson(questId).filter((t) => todoIdPrefix(t.id) === from && !!from);
    if (live.length === 0) { return { ok: false, reason: `Quest ${questId} has no live todo in group ${from || '(none)'}.` }; }
    const renames = live.map((t) => ({ from: t.id, to: `${target}${t.id.slice(from.length)}` }));
    const invalid = todoIdsRefusal(renames.map((r) => r.to));
    if (invalid) { return { ok: false, reason: invalid }; }
    // Only the ids are read: the shared list, no clone of the archives (todolookup1).
    const all = readAllTodosSharedJson(questId, ALL_TODO_FILES);
    const existing = new Set(all.map((t) => t.id));
    const collisions = renames.map((r) => r.to).filter((id) => existing.has(id));
    if (collisions.length) {
        return { ok: false, reason: `Quest ${questId} already has ${collisions.join(', ')} (archived and deleted todos count).`, collisions };
    }
    const keptArchived = all.filter((t) => todoIdPrefix(t.id) === from).length - live.length;
    const documents = documentsNamingPrefix(questId, from);
    // The dry run is the real run's own steps, each dry: the same references and stubs.
    const committed = committedTodoIds(questFolder(questId));
    let references = 0;
    let stubs = 0;
    for (const r of renames) {
        const done = renameQuestTodo(questId, r.from, r.to, { dryRun: opts.dryRun, committed });
        if (!done.ok) { return { ok: false, reason: `${r.from}: ${done.reason}${opts.dryRun ? '' : ' (the todos before it are renamed)'}` }; }
        references += done.references;
        if (done.stubFile) { stubs++; }
    }
    return { ok: true, dryRun: !!opts.dryRun, renames, references, stubs, keptArchived, documents };
}

/**
 * Collect all unique tags from all todo files across all quests.
 */
export function collectAllTags(questId?: string): string[] {
    const aiRoot = WsPaths.aiRoot;
    if (!aiRoot) return [];
    const questsDir = WsPaths.ai('quests') || path.join(aiRoot, 'quests');
    if (!fs.existsSync(questsDir)) return [];
    const tagSet = new Set<string>();
    const questDirs = questId
        ? [questId]
        : fs.readdirSync(questsDir, { withFileTypes: true })
            .filter(d => d.isDirectory())
            .map(d => d.name);
    for (const qid of questDirs) {
        try {
            const todos = readAllTodosJson(qid);
            for (const t of todos) {
                if (t.tags) { t.tags.forEach((tag: string) => tagSet.add(tag)); }
            }
        } catch { /* skip */ }
    }
    return [...tagSet].sort();
}

// ============================================================================
// Project / module / area scanning for scope editor
// ============================================================================

export interface ScannedProject {
    name: string;
    relativePath: string;
    type: 'dart' | 'node' | 'other';
}

/**
 * The workspace's projects with their relative paths and a coarse kind, from
 * the extension's one project discovery: buildkit's listing
 * (services/workspaceProjects.ts; the JavaScript port where no buildkit is
 * found).
 */
export async function scanWorkspaceProjects(): Promise<ScannedProject[]> {
    const projects = await listedProjects(workspaceFolder());
    return projects
        .map((project) => ({
            name: project.name,
            relativePath: project.path,
            type: coarseProjectType(project),
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Collect unique project/module/area values from all existing todos.
 */
export function collectScopeValues(): { projects: string[], modules: string[], areas: string[] } {
    const aiRoot = WsPaths.aiRoot;
    if (!aiRoot) return { projects: [], modules: [], areas: [] };
    const questsDir = WsPaths.ai('quests') || path.join(aiRoot, 'quests');
    if (!fs.existsSync(questsDir)) return { projects: [], modules: [], areas: [] };
    const projects = new Set<string>();
    const modules = new Set<string>();
    const areas = new Set<string>();
    const questDirs = fs.readdirSync(questsDir, { withFileTypes: true })
        .filter(d => d.isDirectory()).map(d => d.name);
    for (const qid of questDirs) {
        try {
            const todos = readAllTodosJson(qid);
            for (const t of todos) {
                if (t.scope?.projects?.length) {
                    for (const p of t.scope.projects) {
                        if (p) projects.add(p);
                    }
                }
                if (t.scope?.module) modules.add(t.scope.module);
                if (t.scope?.area) areas.add(t.scope.area);
            }
        } catch { /* skip */ }
    }
    return {
        projects: [...projects].sort(),
        modules: [...modules].sort(),
        areas: [...areas].sort(),
    };
}

/** A due-reminder lock older than this belongs to a window that died holding it. */
const DUE_REMINDER_LOCK_STALE_MS = 60_000;

/**
 * Record that the one reminder for todo `todoId`'s `due` was sent at `stamp`
 * — only when the todo still has that `due` and no record yet. Answers true
 * when this call wrote it (the caller then sends the reminder), false when
 * another window or host already did, the date changed, or the todo is gone.
 *
 * The check and the write happen under a lock directory beside the todo file
 * (`<file>.due-reminder.lock`, created atomically by `mkdir`), re-reading the
 * file inside it, so two controllers on the same file send one reminder
 * (vscimpb152aa). A lock held by another writer answers false; it is retried
 * at the next tick. A stale lock is taken over.
 */
export function markDueReminded(questId: string, todoId: string, due: string, stamp: string): boolean {
    if (!parseRepeatMoment(stamp)) { throw new Error(`due_reminded must read YYYY-MM-DDTHH:MM with Z or an offset, not "${stamp}"`); }
    return checkAndSetTodo(questId, todoId, 'markDueReminded', (item) => {
        const current = item.get('due');
        const currentDue = current === undefined || current === null ? '' : String(current).slice(0, 10);
        const reminded = item.get('due_reminded');
        if (currentDue !== due || (reminded !== undefined && reminded !== null && String(reminded).trim())) { return undefined; }
        item.set('due_reminded', stamp);
        // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML keys
        return { due_reminded: stamp };
    });
}

/**
 * Record a reminder of the todo's `remind` schedule at `now`, as a
 * check-and-set under the same lock (utils/todoRemind.ts): true when the
 * schedule still had `expected` as its `next_remind` and rang at `now` — then
 * `next_remind` moves on (or goes, once the rule has ended) and
 * `remind_count` counts it, and this caller sends the reminder. Of two
 * controllers, the second finds `next_remind` moved and sends nothing.
 */
export function markRemindSent(questId: string, todoId: string, expected: string, now: Date): boolean {
    return checkAndSetTodo(questId, todoId, 'markRemindSent', (item) => {
        const remind = item.get('remind');
        const next = item.get('next_remind');
        const count = item.get('remind_count');
        const todo = {
            status: String(item.get('status') ?? 'not-started'),
            remind: isPlainMap(remind) ? remind as unknown as TodoRepeat : undefined,
            // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML keys
            next_remind: next === undefined || next === null ? undefined : String(next),
            // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
            remind_count: typeof count === 'number' ? count : undefined,
        };
        if (todo.next_remind !== expected || !isRemindDue(todo, now)) { return undefined; }
        const advance = advanceRemind(todo, now);
        setOrDelete(item, 'next_remind', advance.next_remind);
        item.set('remind_count', advance.remind_count);
        // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML keys
        return { next_remind: advance.next_remind, remind_count: advance.remind_count };
    });
}

/**
 * Record that `reminders[index]` rang at `now`: its `acknowledged` set, as a
 * check-and-set under the same lock — true when the entry there is still the
 * one read (`entry`) and still due, so this caller sends it.
 */
export function markReminderEntrySent(questId: string, todoId: string, index: number, entry: TodoReminderEntry, now: Date): boolean {
    return checkAndSetTodo(questId, todoId, 'markReminderEntrySent', (item) => {
        const list = item.get('reminders');
        if (!Array.isArray(list)) { return undefined; }
        const node: unknown = list[index];
        if (!isPlainMap(node)) { return undefined; }
        const current = Object.fromEntries(Object.entries(node).map(([k, v]) => [k, String(v)])) as TodoReminderEntry;
        const due = item.get('due');
        if (!sameReminderEntry(current, entry) || !isReminderEntryDue(current, String(item.get('status') ?? 'not-started'), due === undefined || due === null ? undefined : String(due), now)) { return undefined; }
        node.acknowledged = acknowledgedStamp(now);
        item.set('reminders', list);
        return { reminders: list };
    });
}

/**
 * Snooze what one reminder notification rang (utils/todoSnooze.ts) to
 * `until`, as a check-and-set under the same lock: true when the todo's
 * reminder fields were still as the ring left them (`target.fingerprint`) and
 * the snooze was written — `snoozed_until` on the entries that rang (their
 * `acknowledged` removed), `next_remind` for the schedule, a one-shot `{at}`
 * entry for the due date. Of two snoozes of one notification, one writes.
 */
export function snoozeTodoReminders(questId: string, todoId: string, target: SnoozeTarget, until: Date): boolean {
    return checkAndSetTodo(questId, todoId, 'snoozeTodoReminders', (item) => {
        const text = (key: string): string | undefined => {
            const v = item.get(key);
            return v === undefined || v === null ? undefined : String(v);
        };
        const found = item.get('reminders');
        const list: unknown[] | undefined = Array.isArray(found) ? found : undefined;
        const written = applySnooze({
            // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML keys
            due_reminded: text('due_reminded'), next_remind: text('next_remind'),
            reminders: list ? structuredClone(list) as TodoReminderEntry[] : undefined,
        }, target, until);
        if (!written) { return undefined; }
        if (target.kinds.includes('remind')) { setOrDelete(item, 'next_remind', written.next_remind); }
        // Edited in place, so the list keeps the form the file writes it in.
        const moment = formatRepeatMoment(until);
        for (const index of target.entries) {
            const node: unknown = list?.[index];
            if (isPlainMap(node)) { delete node.acknowledged; node.snoozed_until = moment; }
        }
        if (target.kinds.includes('due')) {
            item.set('reminders', [...(list ?? []), { at: moment }]);
        } else if (list) {
            item.set('reminders', list);
        }
        return {
            ...(target.kinds.includes('remind') ? { next_remind: written.next_remind } : {}), // eslint-disable-line @typescript-eslint/naming-convention -- the todo schema's YAML key
            reminders: written.reminders,
        };
    });
}

/**
 * The check-and-set the reminder writers share: find the todo's file, take its
 * reminder lock (a directory; a stale one is taken over), read the file again
 * inside it and let `apply` decide on the fresh record — it changes the item
 * and answers what it wrote, or answers undefined to refuse (nothing written).
 * True when it wrote.
 */
function checkAndSetTodo(questId: string, todoId: string, operation: string, apply: (item: TodoEdit) => Record<string, unknown> | undefined): boolean {
    const folder = questFolder(questId);
    for (const fileName of listTodoFiles(questId)) {
        const filePath = path.join(folder, fileName);
        if (!cachedTodoFile(filePath)?.index.has(todoId)) { continue; }
        const lock = `${filePath}.due-reminder.lock`;
        try {
            fs.mkdirSync(lock);
        } catch {
            try {
                if (Date.now() - fs.statSync(lock).mtimeMs <= DUE_REMINDER_LOCK_STALE_MS) { return false; }
                fs.rmdirSync(lock);
                fs.mkdirSync(lock);
            } catch {
                return false;
            }
        }
        try {
            // Read again inside the lock: what another writer stored before is what counts.
            const fresh = readTodoFileText(filePath);
            const entry = fresh.parsed.entryFor(todoId);
            if (!entry) { return false; }
            const before = mapToTodo(entry.raw, fileName);
            const item = new TodoEdit(structuredClone(entry.raw) as Record<string, unknown>);
            const written = apply(item);
            if (!written) { return false; }
            commitTodoFile(filePath, fresh.text, fresh.parsed.withItem(entry.index, item.map), (t) => t.entryFor(todoId) !== null);
            assertTodoFieldsPersisted(filePath, todoId, written, operation);
            notifyTodoUpdated(questId, before, mapToTodo(item.map, fileName));
            return true;
        } finally {
            try { fs.rmdirSync(lock); } catch { /* already gone */ }
        }
    }
    return false;
}

// ============================================================================
// The todo as the generated record
// ============================================================================
//
// Callers read and write a todo as tom_aiom_ts's generated TodoRecord (camelCase fields, fromJson / toJson), so the
// compiler checks every field. The functions below are the manager's API; they sit on the file-form layer above
// (TodoJson: the reader's normalised entry, the builder, the updater), which keeps the file on tom_aiom_ts_api.

/** `blockedBy` → `blocked_by`: a record field's file key, at the type level. */
type FileKeyOf<S extends string> = S extends `${infer H}${infer R}` ? `${H extends Lowercase<H> ? H : `_${Lowercase<H>}`}${FileKeyOf<R>}` : S;

/** What a record's file keys hold at the type level: nothing any file-form type accepts. */
interface NotOnARecord { readonly noFileKeysOnARecord: unique symbol }

/**
 * The file keys that differ from their record field (`blocked_by`, `on_done`, ...), typed so that nothing reads them
 * off a record and a record is refused where a file-form type is expected (an interface with `on_done?`, `comprised_of?`
 * ...): `todoJsonOf` gives the file form. Compile time only; a record never holds them.
 */
type FileKeysRefused = { readonly [K in keyof TodoRecordFields as FileKeyOf<K & string> extends K ? never : FileKeyOf<K & string>]?: NotOnARecord };

/** A todo as the generated record, with the file it was read from and the keys the definition does not know. */
export type QuestTodoRecord = TodoRecord & FileKeysRefused & {
    /** The file it was read from (a name; `quest/name` from {@link readAllQuestsTodos}, a workspace-relative path from {@link readWorkspaceTodos}); not in the file. */
    readonly sourceFile?: string;
    /** A reference entry read through its record: the quest the record lives in; not in the file. */
    readonly recordQuest?: string;
    /** The keys the definition does not know (and a value it refuses), as read; written back by a move. */
    readonly extra: Readonly<Record<string, unknown>>;
};

/** The fields of a new todo record (the generated constructor's). */
export type TodoRecordFields = ConstructorParameters<typeof TodoRecord>[0];

/** Changes to a todo, by record field: a value replaces the field as a whole, `null` removes it. */
export type TodoRecordChanges = { [K in Exclude<keyof TodoRecordFields, 'id'>]?: TodoRecordFields[K] | null };

/** The file-form keys that exist only at run time (never in the file). */
const RUNTIME_JSON_KEYS = new Set(['_sourceFile', '_extra', 'recordQuest', 'part_of']);

/** The record of a todo's file form [json]: keys the definition does not know, or a value it refuses, go to `extra`. */
function recordOfJson(json: Readonly<Record<string, unknown>>): { record: TodoRecord; extra: Record<string, unknown> } {
    const map: Record<string, unknown> = {};
    const extra: Record<string, unknown> = {};
    const known = new Set(TodoRecord.jsonKeys);
    for (const [k, v] of Object.entries(json)) {
        if (v === undefined) { continue; }
        if (known.has(k)) { map[k] = v; } else { extra[k] = v; }
    }
    // The required fields the reader defaults, so a record always exists.
    if (typeof map.id !== 'string') { map.id = map.id === undefined || map.id === null ? '' : String(map.id); }
    if (typeof map.description !== 'string') { map.description = map.description === undefined || map.description === null ? '' : String(map.description); }
    if (typeof map.status !== 'string') { map.status = map.status === undefined || map.status === null ? 'not-started' : String(map.status); }
    for (;;) {
        try {
            return { record: TodoRecord.fromJson(map), extra };
        } catch (e) {
            if (!(e instanceof AiomFormatError)) { throw e; }
            // A value the definition refuses: kept as read, beside the record (a move writes it back).
            const key = e.path.split('/')[1]?.replace(/~1/g, '/').replace(/~0/g, '~');
            if (!key || !(key in map) || key === 'id' || key === 'description' || key === 'status') { throw e; }
            extra[key] = map[key];
            delete map[key];
        }
    }
}

/** A todo's file form without the run-time keys, the keys read beside the fields (`_extra`) merged in. */
function persistedJson(todo: Readonly<TodoJson>): Record<string, unknown> {
    const json: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(todo)) {
        if (!RUNTIME_JSON_KEYS.has(k) && v !== undefined) { json[k] = v; }
    }
    const carried = (todo as { _extra?: Record<string, unknown> })._extra;
    if (carried) { for (const [k, v] of Object.entries(carried)) { if (!(k in json) && v !== undefined) { json[k] = v; } } }
    return json;
}

/** The records of the cached (shared) file-form entries, made once per entry version. */
const recordOfJsonCache = new WeakMap<object, QuestTodoRecord>();

/** A todo's file form (as the reader normalises it) as the generated record, with its source file and record quest. */
function recordOf(todo: Readonly<TodoJson>): QuestTodoRecord {
    const cached = recordOfJsonCache.get(todo);
    if (cached) { return cached; }
    const { record, extra } = recordOfJson(persistedJson(todo));
    const runtime: { sourceFile?: string; recordQuest?: string; extra: Readonly<Record<string, unknown>> } = { extra: Object.freeze(extra) };
    if (todo._sourceFile !== undefined) { runtime.sourceFile = todo._sourceFile; }
    if (todo.recordQuest !== undefined) { runtime.recordQuest = todo.recordQuest; }
    // Read-only all the way down: every reader of a file version shares the record, so a caller that changed one would
    // change it for every other; frozen, such a change is refused where it is made.
    const out = deepFreeze(Object.assign(record, runtime) as QuestTodoRecord);
    recordOfJsonCache.set(todo, out);
    return out;
}

/** [value] and everything it holds, frozen. */
function deepFreeze<T>(value: T): T {
    if (value === null || typeof value !== 'object' || Object.isFrozen(value)) { return value; }
    for (const v of Object.values(value as object)) { deepFreeze(v); }
    return Object.freeze(value);
}

/** {@link recordOf}, or undefined. */
const recordOrUndefined = (todo: Readonly<TodoJson> | undefined): QuestTodoRecord | undefined => (todo ? recordOf(todo) : undefined);

/** A record field's file key: the generated keys are the file keys in camelCase. */
const snakeToCamel = (key: string): string => key.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase());
const FILE_KEY_OF: ReadonlyMap<string, string> = new Map(TodoRecord.jsonKeys.map((k) => [snakeToCamel(k), k]));

/** The file key of record field [field] (`blockedBy` → `blocked_by`). */
export function todoFileKeyOf(field: string): string {
    const key = FILE_KEY_OF.get(field);
    if (key === undefined) { throw new Error(`"${field}" is no field of the todo record`); }
    return key;
}

/**
 * Record field changes as the file-form updates the writer takes: each value written through the record's `toJson` (a
 * nested record as its file form), `null` passed on as the removal it is.
 */
export function todoUpdatesOf(changes: TodoRecordChanges): TodoJsonUpdates {
    const set: Record<string, unknown> = {};
    const updates: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(changes)) {
        if (value === undefined) { continue; }
        const key = todoFileKeyOf(field);
        if (value === null) { updates[key] = null; } else { set[field] = value; }
    }
    if (Object.keys(set).length) {
        const json = new TodoRecord({ id: '', description: '', status: '', ...set } as TodoRecordFields).toJson();
        for (const field of Object.keys(set)) {
            const key = todoFileKeyOf(field);
            if (key in json) { updates[key] = json[key]; }
        }
    }
    return updates;
}

/** A new todo's record fields in their file form, as the builder takes them. */
function jsonOfFields(fields: TodoRecordFields): TodoJson {
    return mapToTodo(new TodoRecord(fields).toJson());
}

/** A todo record's file form (the keys as the file writes them), the keys the definition does not know included. */
export function todoJsonOf(todo: QuestTodoRecord): Record<string, unknown> {
    return { ...todo.extra, ...todo.toJson() };
}

/**
 * A todo's process entries in their file form (utils/todoReleaseModel.ts `TodoProcessEntry`), as the process helpers
 * read and write them: each through the generated entry's `toJson`, whose fields are the file form's one for one.
 */
export function todoProcessEntriesOf(todo: QuestTodoRecord): TodoProcessEntry[] {
    return (todo.processes ?? []).map((e) => e.toJson() as unknown as TodoProcessEntry);
}

/**
 * A todo record as the todo page and the scripting bridge carry it: its file form with the run-time keys the page
 * reads beside it (`_sourceFile`, `recordQuest`). For a payload, never for a write.
 */
export function todoFileFormOf(todo: QuestTodoRecord): TodoJson;
export function todoFileFormOf(todo: QuestTodoRecord | undefined): TodoJson | undefined;
export function todoFileFormOf(todo: QuestTodoRecord | undefined): TodoJson | undefined {
    if (!todo) { return undefined; }
    return {
        ...todoJsonOf(todo),
        id: todo.id,
        ...(todo.sourceFile !== undefined ? { _sourceFile: todo.sourceFile } : {}),
        ...(todo.recordQuest !== undefined ? { recordQuest: todo.recordQuest } : {}),
    };
}

/** A todo as a TODO / GROUP item's spec reads it (utils/todoQueueItems.ts: its id, status, members in file keys, and a reference entry's record quest). */
export function todoForQueueItemOf(todo: QuestTodoRecord | undefined): TodoForQueueItem | undefined {
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
    return todo ? { id: todo.id, status: todo.status, ...(todo.comprisedOf ? { comprised_of: [...todo.comprisedOf] } : {}), ...(todo.recordQuest !== undefined ? { recordQuest: todo.recordQuest } : {}) } : undefined;
}

// ---- Reading ----

/**
 * The todos of a single file. Parsed once per version of the file; the records are read-only, so every caller shares
 * them.
 */
export function readTodoFile(filePath: string): QuestTodoRecord[] {
    return readTodoFileSharedJson(filePath).map(recordOf);
}

/** Todo `todoId` of one specific file. */
export function findTodoByIdInFile(filePath: string, todoId: string): QuestTodoRecord | undefined {
    return recordOrUndefined(findTodoByIdInFileJson(filePath, todoId));
}

/**
 * The todos of the quest's live todo files (see `listTodoFiles`). Pass `ALL_TODO_FILES` to include archived and
 * deleted todos — needed when resolving a todo by id, not when counting or iterating "the todos".
 */
export function readAllTodos(questId: string, scope?: TodoFileScope): QuestTodoRecord[] {
    return readAllTodosSharedJson(questId, scope).map(recordOf);
}

/** Todo `todoId` of the quest as written (a reference entry not resolved): the live files first, then the retired ones. */
export function findTodoByIdRaw(questId: string, todoId: string): QuestTodoRecord | undefined {
    return recordOrUndefined(findTodoByIdRawJson(questId, todoId));
}

/** The todos of every quest folder, each `sourceFile` `quest/name`. */
export function readAllQuestsTodos(): QuestTodoRecord[] {
    return readAllQuestsTodosJson().map(recordOf);
}

/** Every `*.todo.yaml` of the workspace (not the suggestion files), each `sourceFile` workspace-relative. */
export function readWorkspaceTodos(): QuestTodoRecord[] {
    return readWorkspaceTodosJson().map(recordOf);
}

/**
 * Todo `todoId` of the quest, retired files included (a caller can tell "no such todo" from "retired todo"); a
 * reference entry answers its record, marked with `ref` and `recordQuest`.
 */
export function findTodoById(questId: string, todoId: string): QuestTodoRecord | undefined {
    return recordOrUndefined(findTodoByIdJson(questId, todoId));
}

/**
 * The record a reference entry `questId`/`todoId` stands for (utils/todoResolver.ts: rename stubs followed, a
 * deleted record answered); undefined when it is no reference entry or does not resolve.
 */
export function resolveTodoPointer(questId: string, todoId: string): { quest: string; todo: QuestTodoRecord } | undefined {
    const r = resolveTodoPointerJson(questId, todoId);
    return r ? { quest: r.quest, todo: recordOf(r.item) } : undefined;
}

/** `todo` as {@link createTodoJson} would write it and a reader would read it back, without touching a file. */
export function todoAsWrittenAndRead(todo: TodoJson): QuestTodoRecord {
    return recordOf(todoAsWrittenAndReadJson(todo));
}

// ---- Writing (record fields) ----

/** Create a todo from record fields (appended to the quest's file, or `targetFile`); answers the todo as written. */
export function createTodo(questId: string, fields: TodoRecordFields, targetFile?: string): QuestTodoRecord {
    return recordOf(createTodoJson(questId, jsonOfFields(fields), targetFile));
}

/** Create a todo from record fields in an arbitrary todo file. */
export function createTodoInFile(filePath: string, fields: TodoRecordFields, header?: Record<string, unknown>): QuestTodoRecord {
    return recordOf(createTodoJsonInFile(filePath, jsonOfFields(fields), header));
}

/** File a new todo from record fields: `filed_by` written from the call's context (or `filedBy`). */
export function fileTodo(questId: string, fields: TodoRecordFields, targetFile?: string, filedBy?: TodoFiledBy): QuestTodoRecord {
    return recordOf(fileTodoJson(questId, jsonOfFields(fields), targetFile, filedBy));
}

/** Update a todo by record field changes; answers the todo after the write, or undefined when there is none. */
export function updateTodo(questId: string, todoId: string, changes: TodoRecordChanges): QuestTodoRecord | undefined {
    return recordOrUndefined(updateTodoJson(questId, todoId, todoUpdatesOf(changes)));
}

/** Update a todo of an arbitrary todo file by record field changes. */
export function updateTodoInFile(filePath: string, todoId: string, changes: TodoRecordChanges): QuestTodoRecord | undefined {
    return recordOrUndefined(updateTodoJsonInFile(filePath, todoId, todoUpdatesOf(changes)));
}

/** Move a todo from one file of the quest to another (`targetFileName`); answers it as written there. */
export function moveTodo(questId: string, todoId: string, targetFileName: string): QuestTodoRecord | undefined {
    return recordOrUndefined(moveTodoJson(questId, todoId, targetFileName));
}

// ---- Writing (the file form: input that is itself a todo as its file holds it) ----

/** Create a todo from its file form (appended to the quest's file, or `targetFile`); answers the todo as written. */
export function createTodoFromJson(questId: string, todo: TodoJson, targetFile?: string): QuestTodoRecord {
    return recordOf(createTodoJson(questId, todo, targetFile));
}

/** Create a todo from its file form in an arbitrary todo file. */
export function createTodoFromJsonInFile(filePath: string, todo: TodoJson, header?: Record<string, unknown>): QuestTodoRecord {
    return recordOf(createTodoJsonInFile(filePath, todo, header));
}

/** File a new todo from its file form (a tool's arguments): `filed_by` written from the call's context (or `filedBy`). */
export function fileTodoFromJson(questId: string, todo: TodoJson, targetFile?: string, filedBy?: TodoFiledBy): QuestTodoRecord {
    return recordOf(fileTodoJson(questId, todo, targetFile, filedBy));
}

/** Update a todo by file-form changes (a tool's or a form's); answers the todo after the write. */
export function updateTodoFromJson(questId: string, todoId: string, updates: TodoJsonUpdates): QuestTodoRecord | undefined {
    return recordOrUndefined(updateTodoJson(questId, todoId, updates));
}

/** Update a todo of an arbitrary todo file by file-form changes. */
export function updateTodoFromJsonInFile(filePath: string, todoId: string, updates: TodoJsonUpdates): QuestTodoRecord | undefined {
    return recordOrUndefined(updateTodoJsonInFile(filePath, todoId, updates));
}
