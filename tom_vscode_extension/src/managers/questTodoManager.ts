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
import { Document, parseDocument, YAMLMap, YAMLSeq, Scalar, isMap, isSeq } from 'yaml';
import { WsPaths } from '../utils/workspacePaths';
import { normalizeAspectChoices } from '../utils/aspectChoices';
import { normalizeTodoChatVariables, type TodoChatVariables } from '../utils/todoRunSettings';
import { TODO_RELEASE_MODEL_KEYS, type TodoReleaseModelFields } from '../utils/todoReleaseModel';
import { TodoResolver } from '../utils/todoResolver';
import { liveTodoSource } from '../services/todoResolverLive';
import { TODO_ORCHESTRATION_FIELDS, toTodoDate, todayLocalDate, withTodoDates, type TodoOrchestrationField } from '../utils/todoDates';
import { ISO_DURATION } from '../utils/todoFormSave';
import { coarseProjectType, listedProjects } from '../services/workspaceProjects';
import { forceBlockStyle, notifyTodosRetired, questOfTodoFile as questFolderNameOf, archiveTodos as archiveTodosInFile, deleteTodos as deleteTodosInFile, type TodoMoveResult as TodoFileMoveResult } from '../utils/todoArchive';
import { ALL_TODO_FILES, deletedTodoFileName, isArchivedOrDeletedTodoFile, matchesTodoFileScope, type TodoFileScope } from '../utils/todoArchiveNames';
import { filedStatus, normaliseTodoDecisions, releasedStatus, statusForNewOpenDecision, type TodoDecision } from '../utils/todoDecisions';
import { loadTodoYaml, todoYamlText } from '../utils/todoYamlDocument';
import { formatRepeatMoment, parseRepeatMoment, repeatRuleError, type TodoRepeat } from '../utils/todoRepeat';
import { applySnooze, type SnoozeTarget } from '../utils/todoSnooze';
import {
    acknowledgedStamp, advanceRemind, firstRemind, isRemindDue, isReminderEntryDue, moveOnManualRepeat, remindersError, remindRuleError,
    repeatOnDoneWithReminders, ringsAtAll, sameReminderEntry, type RepeatMove, type RepeatMovedTodo, type TodoReminderEntry,
} from '../utils/todoRemind';
import { groupInsertIndex, todoIdInputError, todoIdPrefix, validateTodoPrefix } from '../utils/todoDestinationPicker';
import { setTodoQuestsRoot, todoQuestsRoot, writeTodoFileText } from '../utils/todoBlockingSync';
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

export { normaliseTodoDecisions, isDecisionResolved, hasUnresolvedDecisions, type TodoDecision } from '../utils/todoDecisions';

// Archive/delete move operations (TRA01) — implemented as pure fs+yaml
// utilities so they are unit-testable; surfaced here as manager API.
export {
    archiveTodos,
    deleteTodos,
    archiveAllCompleted,
    deleteAllCancelled,
    type TodoMoveResult,
    type TodoMoveSkip,
    type TodoMoveOptions,
} from '../utils/todoArchive';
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

export interface QuestTodoScope {
    projects?: string[];
    module?: string;
    area?: string;
    files?: string[];
}

export interface QuestTodoReference {
    type?: string;
    path?: string;
    url?: string;
    description?: string;
    lines?: string;
}

export type QuestTodoStatus =
    | 'not-started'
    | 'in-progress'
    | 'blocked'
    | 'decision-needed'
    | 'failed'
    | 'waiting-for-repeat'
    | 'group'
    | 'completed'
    | 'cancelled';

/**
 * A todo as the tools and the panel see it. The release model's keys (tom_todo_model 7: `processes`, `product`,
 * `release`, `release_phase`, `group_kind`, `phases`, `on_event`, `spec`, `ref`, the issue item, `body`, ...) are
 * {@link TodoReleaseModelFields}, read and written as plain values (utils/todoReleaseModel.ts).
 */
export interface QuestTodoItem extends TodoReleaseModelFields {
    id: string;
    title?: string;
    description: string;
    status: QuestTodoStatus;
    priority?: 'low' | 'medium' | 'high' | 'critical';
    tags?: string[];
    scope?: QuestTodoScope;
    references?: QuestTodoReference[];
    dependencies?: string[];
    blocked_by?: string[];
    /**
     * The live todos whose `blocked_by` names this one (bare ids in the same
     * quest, `<quest>/<id>` from another): the reverse of `blocked_by`. Derived
     * — every write keeps it in step (utils/todoBlockingSync.ts) — so no update
     * path takes it.
     */
    blocking?: string[];
    /**
     * On a group todo (status `group`, vscimpb125): its members, as ids in the
     * same quest or `<quest>/<id>` from another (as `blocked_by` names
     * blockers). The group completes once every member is done
     * (utils/todoBlockingCascade.ts).
     */
    comprised_of?: string[];
    /**
     * The groups this todo is a member of: the live group todos whose
     * `comprised_of` names it. Derived when it is read (`todoPartOf`), never
     * stored; the tools refuse it as input, as they do `blocking`.
     */
    part_of?: string[];
    /**
     * Publish conditions that block the todo, each `<package> >= <x.y.z>` (or
     * `>`): met when pub.dev's latest release satisfies it
     * (_bin/check_todo_blocks.py, the queue's unblock).
     */
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
    blocked_until?: string[];
    /** Decisions the user has to make before this todo can be started. */
    decisions?: TodoDecision[];
    notes?: string;
    created?: string;
    updated?: string;
    completed_date?: string;
    completed_by?: string;
    /** Worktracker orchestration: the role that carries the todo out. */
    execution_role?: string;
    /** Worktracker orchestration: the role that checks the result. */
    qa_role?: string;
    /** Worktracker orchestration: the role that orchestrates the bundle. */
    orchestration_role?: string;
    /** Worktracker orchestration: the execution bundle the todo is grouped into. */
    bundle_id?: string;
    /**
     * The role the todo runs in (a folder of `_ai/roles/`): a queued prompt for
     * it runs as this role, before its item's, the step's and the chat
     * variable's (utils/promptRole.ts).
     */
    role?: string;
    /**
     * The todo's guideline choices (gsel4): aspect section → option short
     * name or `remove`; the todo level, the lowest of all
     * (utils/aspectGuidelines.ts). Absent or {}: none.
     */
    guidelines?: Record<string, string | string[]>;
    /**
     * The Anthropic profile the todo is done with (vscimpb174, utils/todoRunSettings.ts): a queue walk, a TODO or
     * GROUP item and the todo panel's Send / Queue run it with this profile, before the item's and the run's default.
     */
    profile?: string;
    /** Chat variables set in the todo's run while it runs, put back after it unless `restore: false` (vscimpb174). */
    chat_variables?: TodoChatVariables;
    /** Worktracker orchestration: the todo this one was derived from. */
    derived_from?: string;
    /** Worktracker orchestration: the feedback that raised this todo. */
    feedback_source?: string;
    /**
     * The todo is the user's to do (reviewing, answering, a look at a screen):
     * a `<prefix>*` queue walk passes it and the todo panel marks it. Written
     * only as `true`; `false` removes the key.
     */
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
    user_action?: boolean;
    /** A repeated todo's rule (utils/todoRepeat.ts): done, it waits for its next repetition instead of completing. */
    repeat?: TodoRepeat;
    /** When a `waiting-for-repeat` todo is due again (local time with offset); absent for a manual rule. */
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
    next_repeat?: string;
    /** How many times the repeated todo has been done. */
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
    repeat_count?: number;
    /** A reminder schedule (utils/todoRemind.ts): while the todo is open it rings at each moment the rule names. */
    remind?: TodoRepeat;
    /** When the `remind` schedule rings next (local time with offset); absent once it has ended. */
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
    next_remind?: string;
    /** How many reminders the `remind` schedule has sent. */
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
    remind_count?: number;
    /** One-shot reminders (utils/todoRemind.ts): `{at}` or `{before}` the due date, each ringing once. */
    reminders?: TodoReminderEntry[];
    /**
     * The target completion date, `YYYY-MM-DD`. Past it, a todo not completed
     * or cancelled is overdue (utils/todoDue.ts); on it, the user gets one
     * reminder (services/todoDueReminders.ts).
     */
    due?: string;
    /**
     * When the one reminder for `due` was sent (local time with offset), so it
     * is sent once across windows and hosts; a change of `due` removes it.
     */
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
    due_reminded?: string;
    /**
     * The final answer (Markdown) of the queue run that executed and completed
     * the todo; only the last run's is kept. Written by the prompt queue
     * (todoLastAnswer.ts), stripped on archive, not edited by hand.
     */
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
    last_answer?: string;
    /** The effort estimate, an ISO-8601 duration (`PT2H30M`, `P1D`). */
    estimate?: string;
    /** Who created the todo (written when it is filed; read-only in the panel). */
    author?: string;
    /** The queue holds this todo's claims for its group across the following stages of the walk item (queueLeases.ts). */
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
    claim_hold?: boolean;
    /** Completed, the queue releases everything its group holds. */
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
    claim_free?: boolean;
    /**
     * A group todo's leases (rmcfollow21, services/queueLeases.ts): `whole-group` holds every member's resources for the
     * whole walk; absent (`per-member`), each member claims its own while it runs.
     */
    leases?: 'whole-group' | 'per-member';
    /** A group todo whose order matters: its walk never runs a later member while an earlier one waits for a lease. */
    ordered?: boolean;
    /**
     * What happens when the todo is completed (utils/todoOnDone.ts): the
     * targets, the actions, instructions, notify prompt, report_to. Its
     * `unblock` targets carry this todo in their `blocked_by` while it is not
     * done (completed or cancelled); every write through {@link updateTodo} / {@link fileTodo}
     * keeps that in step.
     */
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
    on_done?: TodoOnDone;
    /** Who filed the todo (quest, run, session, todo, at): written by {@link fileTodo}, never by a caller. */
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
    filed_by?: TodoFiledBy;
    /** Runtime: which file this item was loaded from (not persisted). */
    _sourceFile?: string;
    /** Runtime: a reference entry read through its record — the quest the record lives in (not persisted). */
    recordQuest?: string;
}

export interface QuestTodoFile {
    quest?: string;
    scope?: QuestTodoScope;
    references?: QuestTodoReference[];
    created?: string;
    updated?: string;
    author?: string;
    todos: QuestTodoItem[];
}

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
    const todo = findTodoByIdInFile(filePath, todoId);
    return todo?.status === 'completed'
        ? archiveTodosInFile(filePath, [todoId])
        : deleteTodosInFile(filePath, [todoId]);
}

// ============================================================================
// YAML document helpers
// ============================================================================

/**
 * Parse a YAML file into a Document (preserving CST).
 *
 * Refuses a file the parser found problems in — chiefly a duplicate key, which
 * the yaml package reports without throwing. Tolerating it here would leave the
 * document unwritable (`doc.toString()` refuses) and the failure would surface
 * far from its cause; `TodoYamlError` names the file, the line and the
 * objection instead. See `utils/todoYamlDocument.ts`.
 */
function loadDocument(filePath: string): Document {
    return loadTodoYaml(filePath);
}

/** Write a Document back, preserving formatting. */
function saveDocument(filePath: string, doc: Document): void {
    configureBlockingSync();
    writeTodoFileText(filePath, todoYamlText(doc));
}

/**
 * Tell the `blocking` sync where this workspace's quests are. Every write of
 * a todo file goes through `writeTodoFileText` (utils/todoBlockingSync.ts),
 * which writes the text and then keeps `blocking` in step with `blocked_by`
 * for the todos the write can have changed.
 */
function configureBlockingSync(): void {
    setTodoQuestsRoot(WsPaths.ai('quests') || path.join(aiRootOrEmpty(), 'quests'));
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
    let onDisk: Document;
    try {
        onDisk = loadDocument(filePath);
    } catch (err) {
        throw new Error(
            `${operation} wrote "${todoId}" to ${path.basename(filePath)}, but the file ` +
            `could not be re-read to confirm it: ${(err as Error).message}. The write ` +
            `is NOT confirmed — inspect the file before trusting either outcome.`,
        );
    }
    const seq = onDisk.get('todos', true);
    const present = isSeq(seq) && seq.items.some(
        (item: unknown) => isMap(item) && String((item as YAMLMap).get('id')) === todoId,
    );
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
 * IT IS NOT HYPOTHETICAL. `createTodo` accepted `scope`, `references`,
 * `blocked_by`, `completed_date` and `completed_by`, echoed all five back in a
 * `{ok: true}` response, and wrote NONE of them — its plain-object builder
 * simply had no branch for them, while `createTodoInFile` beside it did. Every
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
    const onDisk = findTodoByIdInFile(filePath, todoId);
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
 * Write a Document with the schema comment prepended.
 * If the document already has the schema comment, it won't be duplicated.
 */
function saveDocumentWithSchema(filePath: string, doc: Document): void {
    let content = todoYamlText(doc);
    if (!content.startsWith('# yaml-language-server:')) {
        content = schemaComment(filePath) + content;
    }
    configureBlockingSync();
    writeTodoFileText(filePath, content);
}

/**
 * Write the `decisions` list onto a todo node, or remove the key when there is
 * nothing left to decide. Normalised on the way in so a hand-edited or
 * tool-supplied list cannot persist unlabelled rows.
 */
function setDecisions(doc: Document, item: YAMLMap, decisions: TodoDecision[] | undefined): void {
    const normalised = normaliseTodoDecisions(decisions);
    if (!normalised) {
        item.delete('decisions');
        return;
    }
    const node = doc.createNode(normalised);
    forceBlockStyle(node);
    item.set('decisions', node);
}

/** Convert a YAML map node to a plain QuestTodoItem. */
function nodeToTodo(node: YAMLMap, sourceFile?: string): QuestTodoItem {
    const get = (key: string): unknown => node.get(key);
    const getStr = (key: string): string | undefined => {
        const v = get(key);
        return v === undefined || v === null ? undefined : String(v);
    };
    const getArr = (key: string): string[] | undefined => {
        const seq = node.get(key, true);
        if (!isSeq(seq)) { return undefined; }
        return seq.items.map((i: unknown) =>
            i instanceof Scalar ? String(i.value) : String(i),
        );
    };

    const item: QuestTodoItem = {
        id: getStr('id') ?? '',
        description: getStr('description') ?? '',
        status: (getStr('status') as QuestTodoItem['status']) ?? 'not-started',
    };
    const title = getStr('title');
    if (title) { item.title = title; }
    const priority = getStr('priority');
    if (priority) { item.priority = priority as QuestTodoItem['priority']; }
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
    const repeatNode = node.get('repeat', true);
    if (isMap(repeatNode)) { item.repeat = (repeatNode as YAMLMap).toJSON() as TodoRepeat; }
    const nextRepeat = getStr('next_repeat');
    if (nextRepeat) { item.next_repeat = nextRepeat; }
    const repeatCount = get('repeat_count');
    if (typeof repeatCount === 'number') { item.repeat_count = repeatCount; }
    const remindNode = node.get('remind', true);
    if (isMap(remindNode)) { item.remind = (remindNode as YAMLMap).toJSON() as TodoRepeat; }
    const nextRemind = getStr('next_remind');
    if (nextRemind) { item.next_remind = nextRemind; }
    const remindCount = get('remind_count');
    if (typeof remindCount === 'number') { item.remind_count = remindCount; }
    const remindersNode = node.get('reminders', true);
    if (isSeq(remindersNode) && remindersNode.items.length) {
        item.reminders = (remindersNode.toJSON() as unknown[]).filter((e): e is TodoReminderEntry => !!e && typeof e === 'object' && !Array.isArray(e))
            .map((e) => Object.fromEntries(Object.entries(e).map(([k, v]) => [k, String(v)])) as TodoReminderEntry);
    }
    const onDoneNode = node.get('on_done', true);
    if (isMap(onDoneNode)) { item.on_done = (onDoneNode as YAMLMap).toJSON() as TodoOnDone; }
    const guidelinesNode = node.get('guidelines', true);
    if (isMap(guidelinesNode)) {
        const choices = normalizeAspectChoices((guidelinesNode as YAMLMap).toJSON());
        if (choices) { item.guidelines = choices; }
    }
    const chatVariablesNode = node.get('chat_variables', true);
    if (isMap(chatVariablesNode)) {
        const vars = normalizeTodoChatVariables((chatVariablesNode as YAMLMap).toJSON());
        if (vars) { item.chat_variables = vars; }
    }
    const filedByNode = node.get('filed_by', true);
    if (isMap(filedByNode)) {
        item.filed_by = Object.fromEntries(Object.entries((filedByNode as YAMLMap).toJSON() as Record<string, unknown>)
            .map(([k, v]) => [k, String(v)])) as TodoFiledBy;
    }

    // The release model's keys (tom_todo_model 7): plain values.
    for (const key of TODO_RELEASE_MODEL_KEYS) {
        const value = node.get(key, true);
        if (value === undefined || value === null) { continue; }
        const plain = isMap(value) || isSeq(value) ? (value as YAMLMap | YAMLSeq).toJSON() : (value instanceof Scalar ? value.value : value);
        if (plain === undefined || plain === null || plain === '') { continue; }
        (item as unknown as Record<string, unknown>)[key] = plain;
    }

    // scope
    const scopeNode = node.get('scope', true);
    if (isMap(scopeNode)) {
        item.scope = {
            module: scopeNode.get('module') as string | undefined,
            area: scopeNode.get('area') as string | undefined,
        };
        const projects = scopeNode.get('projects', true);
        if (isSeq(projects)) {
            item.scope.projects = projects.items.map((i: unknown) =>
                i instanceof Scalar ? String(i.value) : String(i));
        }
        const files = scopeNode.get('files', true);
        if (isSeq(files)) {
            item.scope.files = files.items.map((i: unknown) =>
                i instanceof Scalar ? String(i.value) : String(i));
        }
    }

    // references
    //
    // A PLAIN STRING IS STILL READ. The schema types references as maps, and
    // the tools reject anything else (SCE243). But a string already in a file,
    // written by hand or by an older build, must not make the todo lose its
    // references on the next read: this reader used to `.filter(isMap)`, which
    // did exactly that. Such a string is read as `{path}`.
    const refsNode = node.get('references', true);
    if (isSeq(refsNode)) {
        item.references = refsNode.items
            .map((entry: unknown): QuestTodoReference | undefined => {
                if (isMap(entry)) {
                    const m = entry as YAMLMap;
                    return {
                        type: m.get('type') as string | undefined,
                        path: m.get('path') as string | undefined,
                        url: m.get('url') as string | undefined,
                        description: m.get('description') as string | undefined,
                        lines: m.get('lines') as string | undefined,
                    };
                }
                const raw = entry instanceof Scalar ? entry.value : entry;
                return typeof raw === 'string' ? { path: raw } : undefined;
            })
            .filter((r): r is QuestTodoReference => r !== undefined);
    }

    // decisions — normalised so every reader gets a labelled list or nothing.
    const decisionsNode = node.get('decisions', true);
    if (isSeq(decisionsNode)) {
        item.decisions = normaliseTodoDecisions(decisionsNode.toJSON());
    }

    // SCE5: anything this reader does not recognise, kept so a move carries it.
    // `moveTodo` reads a todo here and writes it back through the builder, so a
    // key nobody enumerated — a later schema addition, or a hand-written field —
    // would otherwise be dropped in transit and the move would look clean.
    const extra: Record<string, unknown> = {};
    for (const pair of node.items) {
        const key = String((pair.key as Scalar)?.value ?? pair.key);
        if (BUILT_TODO_KEYS.has(key)) { continue; }
        extra[key] = (pair.value as Scalar)?.value ?? pair.value;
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
 * same files many times per build (one `findTodoById` per item and stage).
 */
const todoFileCache = new Map<string, CachedTodoFile>();
const TODO_FILE_CACHE_MAX = 200;

/** One parsed version of a todo file: its items, and an index id → item (the first of an id) for single lookups. */
interface CachedTodoFile {
    stamp: string;
    items: QuestTodoItem[];
    index: Map<string, QuestTodoItem>;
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
export function readTodoFile(filePath: string): QuestTodoItem[] {
    const cached = cachedTodoFile(filePath);
    if (!cached) { return []; }
    lookupStats.clonedItems += cached.items.length;
    return structuredClone(cached.items);
}

/**
 * The todos of a file as cached, **shared and not to be changed** (todolookup1): for callers that only read — a
 * 15 MB archive cloned on every read froze the windows. A caller that changes items uses {@link readTodoFile}.
 */
export function readTodoFileShared(filePath: string): readonly QuestTodoItem[] {
    return cachedTodoFile(filePath)?.items ?? [];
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
    const doc = loadDocument(filePath);
    const todosNode = doc.get('todos', true);
    const basename = path.basename(filePath);
    const items = isSeq(todosNode) ? todosNode.items.filter(isMap).map((n: YAMLMap) => nodeToTodo(n, basename)) : [];
    const index = new Map<string, QuestTodoItem>();
    for (const t of items) { if (typeof t.id === 'string' && !index.has(t.id)) { index.set(t.id, t); } }
    const entry: CachedTodoFile = { stamp, items, index };
    todoFileCache.delete(filePath);
    if (todoFileCache.size >= TODO_FILE_CACHE_MAX) { todoFileCache.delete(todoFileCache.keys().next().value as string); }
    todoFileCache.set(filePath, entry);
    return entry;
}

/** Todo `todoId` of the file, the caller's own copy; nothing else of the file is cloned. */
function lookupInFile(filePath: string, todoId: string): QuestTodoItem | undefined {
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
    // Build YAML content as a string so todos: [] renders as block-style "todos: []"
    const parts: string[] = [];
    if (header) {
        for (const [k, v] of Object.entries(header)) {
            if (typeof v === 'string') { parts.push(`${k}: ${v}`); }
            else if (typeof v === 'object' && v !== null) {
                const subDoc = new Document(v);
                parts.push(`${k}:\n` + subDoc.toString().split('\n').map(l => '  ' + l).join('\n').trimEnd());
            }
        }
    }
    parts.push(`created: "${todayLocalDate()}"`);
    parts.push('todos: []');
    const doc = parseDocument(parts.join('\n') + '\n');
    saveDocumentWithSchema(filePath, doc);
}

/**
 * Find a single todo by ID in one specific file.
 */
export function findTodoByIdInFile(filePath: string, todoId: string): QuestTodoItem | undefined {
    return lookupInFile(filePath, todoId);
}

/**
 * Create a todo in an arbitrary todo YAML file.
 */
export function createTodoInFile(
    filePath: string,
    todo: Omit<QuestTodoItem, '_sourceFile'>,
    header?: Record<string, unknown>,
): QuestTodoItem {
    const refused = todoIdRefusal(String(todo.id ?? ''));
    if (refused) { throw new Error(refused); }
    ensureTodoFile(filePath, header);
    const doc = loadDocument(filePath);

    let todosNode = doc.get('todos', true);
    if (!isSeq(todosNode)) {
        doc.set('todos', doc.createNode([]));
        todosNode = doc.get('todos', true) as YAMLSeq;
    }

    const plain = buildTodoPlain(todo);

    const newNode = doc.createNode(plain);
    forceBlockStyle(newNode);
    (todosNode as YAMLSeq).add(newNode);
    // Ensure the todos sequence itself is block-style
    forceBlockStyle(todosNode);
    doc.set('updated', todayLocalDate());
    saveDocument(filePath, doc);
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
 * drifted: `createTodoInFile` wrote `scope`, `references`, `blocked_by` and
 * the completion stamps while `createTodo` — the path the MCP tool uses —
 * wrote none of them. SCD202 repaired `createTodo` by adding the missing
 * branches, which fixed the behaviour and left the two copies standing; this
 * removes the second copy, because a pair that has drifted once will drift
 * again and the failure is silent by construction (`createTodo` returns
 * `{...todo}`, so a field it does not write still comes back in the response).
 *
 * KEY ORDER IS PART OF THE OUTPUT and is fixed here, which is the other thing
 * two copies could not guarantee: the same todo written by either path is the
 * same bytes.
 *
 * UNRECOGNISED KEYS ARE CARRIED, not enumerated away. A move reads a todo off
 * disk and writes it back, so anything this routine does not know about — a
 * field a later schema adds, or one somebody wrote by hand — would be lost in
 * transit. `nodeToTodo` collects them into `_extra` and they are written back
 * last.
 */
function buildTodoPlain(todo: Omit<QuestTodoItem, '_sourceFile'>): Record<string, unknown> {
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
        // `nodeToTodo` reads it back as, so nothing reaches disk unreadable.
        plain.references = todo.references.map((ref) =>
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
    return plain;
}

/**
 * Apply an update to a todo's YAML map, returning what was written (for the
 * read-back). The ONE routine both update paths use (`updateTodo`,
 * `updateTodoInFile`): they were copies and had drifted — `updateTodo`
 * cleared a field with `set(key, undefined)`, which the yaml package writes as
 * `key: null`, while the other used `setOrDelete`. Every value is checked
 * before anything is written, so a refused update changes nothing.
 *
 * @throws when `completed_date` is not a date (a timestamp is written as the
 *   date it names).
 */
function applyTodoUpdates(
    doc: Document,
    item: YAMLMap,
    updates: Partial<Omit<QuestTodoItem, 'id' | '_sourceFile'>>,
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
    if (updates.tags !== undefined) { setOrDelete(item, 'tags', updates.tags?.length ? doc.createNode(updates.tags) : undefined); applied.tags = updates.tags; }
    if (updates.dependencies !== undefined) { setOrDelete(item, 'dependencies', updates.dependencies?.length ? doc.createNode(updates.dependencies) : undefined); applied.dependencies = updates.dependencies; }
    if (updates.blocked_by !== undefined) { setOrDelete(item, 'blocked_by', updates.blocked_by?.length ? doc.createNode(updates.blocked_by) : undefined); applied.blocked_by = updates.blocked_by; }
    if (updates.comprised_of !== undefined) { setOrDelete(item, 'comprised_of', updates.comprised_of?.length ? doc.createNode(updates.comprised_of) : undefined); applied.comprised_of = updates.comprised_of; }
    if (updates.blocked_until !== undefined) { setOrDelete(item, 'blocked_until', updates.blocked_until?.length ? doc.createNode(updates.blocked_until) : undefined); applied.blocked_until = updates.blocked_until; }
    if (updates.decisions !== undefined) { setDecisions(doc, item, updates.decisions); applied.decisions = normaliseTodoDecisions(updates.decisions) ?? []; }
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
        if (answer === undefined) { item.delete('last_answer'); } else {
            const node = doc.createNode(answer) as Scalar;
            if (answer.includes('\n')) { node.type = Scalar.BLOCK_LITERAL; }
            item.set('last_answer', node);
        }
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
            item.set('scope', doc.createNode(scopeObj));
            applied.scope = scopeObj;
        } else {
            item.delete('scope');
            applied.scope = undefined;
        }
    }
    if (updates.references !== undefined) {
        applied.references = updates.references;
        if (updates.references?.length) {
            item.set('references', doc.createNode(updates.references));
        } else {
            item.delete('references');
        }
    }
    if (updates.repeat !== undefined) {
        setOrDelete(item, 'repeat', updates.repeat ? doc.createNode(updates.repeat) : undefined);
        applied.repeat = updates.repeat || undefined;
    }
    if (updates.next_repeat !== undefined) { setOrDelete(item, 'next_repeat', updates.next_repeat); applied.next_repeat = updates.next_repeat || undefined; }
    if (updates.repeat_count !== undefined) { setOrDelete(item, 'repeat_count', updates.repeat_count); applied.repeat_count = updates.repeat_count; }
    if (updates.remind !== undefined) { applyRemindRule(doc, item, updates.remind || undefined, applied); }
    if (updates.next_remind !== undefined) { setOrDelete(item, 'next_remind', updates.next_remind || undefined); applied.next_remind = updates.next_remind || undefined; }
    if (updates.remind_count !== undefined) { setOrDelete(item, 'remind_count', updates.remind_count); applied.remind_count = updates.remind_count; }
    if (updates.reminders !== undefined) {
        const list = updates.reminders && updates.reminders.length ? updates.reminders : undefined;
        setOrDelete(item, 'reminders', list ? doc.createNode(list) : undefined);
        applied.reminders = list;
    }
    if (updates.on_done !== undefined) {
        // Replaced as a whole, like every other field; null or {} removes it.
        const onDone = normaliseOnDone(updates.on_done);
        if (onDone) {
            const node = doc.createNode(onDone);
            forceBlockStyle(node);
            item.set('on_done', node);
        } else {
            item.delete('on_done');
        }
        applied.on_done = onDone;
    }
    if (updates.guidelines !== undefined) {
        // Replaced as a whole; null or {} removes it (gsel4).
        const choices = normalizeAspectChoices(updates.guidelines);
        setOrDelete(item, 'guidelines', choices ? doc.createNode(choices) : undefined);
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
            const node = doc.createNode(value);
            if (typeof value === 'string' && value.includes('\n')) { (node as unknown as Scalar).type = Scalar.BLOCK_LITERAL; }
            item.set(key, node);
            applied[key] = value;
        }
    }
    if (updates.chat_variables !== undefined) {
        // Replaced as a whole; null or {} removes them (vscimpb174).
        const vars = normalizeTodoChatVariables(updates.chat_variables);
        setOrDelete(item, 'chat_variables', vars ? doc.createNode(vars) : undefined);
        applied.chat_variables = vars;
    }
    // A repeated todo set to `completed` is not completed: it waits for its
    // next repetition (utils/todoRepeat.ts). One place for every writer — the
    // todo panel, the tools, a queue walk completing its todo.
    if (updates.status === 'completed') { applyRepeatOnDone(doc, item, applied); }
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
        applyRepeatMove(doc, item, moveOnManualRepeat(repeatMovedTodoOf(item), new Date()), applied);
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
function applyRepeatOnDone(doc: Document, item: YAMLMap, applied: Record<string, unknown>): void {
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
    if (outcome.move) { applyRepeatMove(doc, item, outcome.move, applied); }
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
function repeatRuleOf(item: YAMLMap): TodoRepeat | undefined {
    const node = item.get('repeat', true);
    return isMap(node) ? (node as YAMLMap).toJSON() as TodoRepeat : undefined;
}

/** What a repetition moves of a todo: its `due`, `due_reminded` and `reminders`. */
function repeatMovedTodoOf(item: YAMLMap): RepeatMovedTodo {
    const str = (key: string): string | undefined => {
        const v = item.get(key);
        return v === undefined || v === null ? undefined : String(v);
    };
    const list = item.get('reminders', true);
    return {
        due: str('due'),
        // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
        due_reminded: str('due_reminded'),
        reminders: isSeq(list) ? (list.toJSON() as TodoReminderEntry[]) : undefined,
    };
}

/** Write a repetition's move (utils/todoRemind.ts `moveWithRepeat`): the new `due`, `due_reminded` gone, the reminders. */
function applyRepeatMove(doc: Document, item: YAMLMap, move: RepeatMove, applied: Record<string, unknown>): void {
    if (move.due !== undefined) { item.set('due', move.due); applied.due = move.due; }
    if (move.clearDueReminded && item.has('due_reminded')) { item.delete('due_reminded'); applied.due_reminded = undefined; }
    if (move.reminders) {
        setOrDelete(item, 'reminders', move.reminders.length ? doc.createNode(move.reminders) : undefined);
        applied.reminders = move.reminders.length ? move.reminders : undefined;
    }
}

/**
 * Set (or remove, `rule` undefined) a todo's reminder schedule: a new or
 * changed rule starts again from now — `next_remind` its first moment,
 * `remind_count` gone; an unchanged rule is left as it runs. Removing it
 * removes its moment and count.
 */
function applyRemindRule(doc: Document, item: YAMLMap, rule: TodoRepeat | undefined, applied: Record<string, unknown>): void {
    if (!rule) {
        for (const key of ['remind', 'next_remind', 'remind_count'] as const) {
            if (item.has(key)) { item.delete(key); }
            applied[key] = undefined;
        }
        return;
    }
    const current = item.get('remind', true);
    const same = isMap(current) && canonicalJson((current as YAMLMap).toJSON()) === canonicalJson(rule);
    item.set('remind', doc.createNode(rule));
    applied.remind = rule;
    if (same && item.has('next_remind')) { return; }
    if (item.has('remind_count')) { item.delete('remind_count'); }
    applied.remind_count = undefined;
    restartRemind(item, applied);
}

/** The schedule starts again at now: `next_remind` its first moment after now (none once `count` is reached). */
function restartRemind(item: YAMLMap, applied: Record<string, unknown>): void {
    const node = item.get('remind', true);
    if (!isMap(node)) { return; }
    const count = item.get('remind_count');
    const next = firstRemind((node as YAMLMap).toJSON() as TodoRepeat, new Date(), typeof count === 'number' ? count : 0);
    setOrDelete(item, 'next_remind', next);
    applied.next_remind = next;
}

/** `due` changed: the `before` reminders lose their acknowledgement and snooze, so each rings for the new date. */
function reopenRelativeReminders(item: YAMLMap): void {
    const list = item.get('reminders', true);
    if (!isSeq(list)) { return; }
    for (const entry of list.items) {
        if (!isMap(entry) || entry.get('before') === undefined) { continue; }
        entry.delete('acknowledged');
        entry.delete('snoozed_until');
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
function setOrDelete(item: YAMLMap, key: string, value: unknown): void {
    if (value === undefined || value === null || value === '') {
        item.delete(key);
    } else {
        item.set(key, value);
    }
}

/**
 * Update a todo in an arbitrary todo YAML file.
 */
export function updateTodoInFile(
    filePath: string,
    todoId: string,
    updates: Partial<Omit<QuestTodoItem, 'id' | '_sourceFile'>>,
): QuestTodoItem | undefined {
    if (!fs.existsSync(filePath)) { return undefined; }
    const doc = loadDocument(filePath);
    const todosNode = doc.get('todos', true);
    if (!isSeq(todosNode)) { return undefined; }

    for (const item of todosNode.items) {
        if (!isMap(item)) { continue; }
        if (String(item.get('id')) !== todoId) { continue; }

        const before = nodeToTodo(item as YAMLMap, path.basename(filePath));
        // Collected as it is applied, so the read-back below compares the set
        // the writer touched. SCD202 covers this function for the same reason
        // it covers `updateTodo`: a lost update leaves the todo present with
        // its old content, which no presence check can see.
        const applied = applyTodoUpdates(doc, item as YAMLMap, withDecisionStatus(before, updates));

        item.set('updated', todayLocalDate());
        doc.set('updated', todayLocalDate());
        saveDocument(filePath, doc);
        assertTodoPersisted(filePath, todoId, 'present', 'updateTodoInFile');
        assertTodoFieldsPersisted(filePath, todoId, applied, 'updateTodoInFile');
        const after = nodeToTodo(item as YAMLMap, path.basename(filePath));
        const quest = questOfTodoFile(filePath);
        if (quest) { notifyTodoUpdated(quest, before, after); }
        return after;
    }

    return undefined;
}

/**
 * Read todos from the quest's live todo files (see `listTodoFiles`).
 *
 * Pass `ALL_TODO_FILES` to include archived/deleted todos — needed when
 * resolving a todo by id, not when counting or iterating "the todos".
 */
export function readAllTodos(questId: string, scope?: TodoFileScope): QuestTodoItem[] {
    const files = listTodoFiles(questId, scope);
    const folder = questFolder(questId);
    const all: QuestTodoItem[] = [];
    for (const f of files) {
        all.push(...readTodoFile(path.join(folder, f)));
    }
    return all;
}

/**
 * The quest's todos as cached, **shared and not to be changed** (todolookup1): {@link readAllTodos} for a caller that
 * only reads, without a clone of each file (an archive can be 15 MB).
 */
export function readAllTodosShared(questId: string, scope?: TodoFileScope): readonly QuestTodoItem[] {
    const folder = questFolder(questId);
    const all: QuestTodoItem[] = [];
    for (const f of listTodoFiles(questId, scope)) { all.push(...readTodoFileShared(path.join(folder, f))); }
    return all;
}

/**
 * Todo `todoId` of the quest's files, the caller's own copy: the live files first, the archived and deleted ones only
 * when it is not there; each file looked up through its id index (parsed once per version), nothing but the item
 * returned cloned (todolookup1).
 */
function lookupInQuest(questId: string, todoId: string): QuestTodoItem | undefined {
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
 * then the archived and deleted ones, through the files' id index (todolookup1). {@link findTodoById} resolves pointers.
 */
export function findTodoByIdRaw(questId: string, todoId: string): QuestTodoItem | undefined {
    return lookupInQuest(questId, todoId);
}

/**
 * Read todos from ALL quest folders.
 * Each item's _sourceFile is prefixed with `questId/filename`.
 */
export function readAllQuestsTodos(): QuestTodoItem[] {
    const aiRoot = WsPaths.aiRoot;
    if (!aiRoot) return [];
    const questsDir = WsPaths.ai('quests') || path.join(aiRoot, 'quests');
    if (!fs.existsSync(questsDir)) return [];
    const all: QuestTodoItem[] = [];
    for (const qid of listQuestIds()) {
        try {
            const todos = readAllTodos(qid);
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
    // A quest folder may be a symlink: statSync follows it, a Dirent does not.
    return fs.readdirSync(questsDir)
        .filter((name) => !name.startsWith('.') && isDirectoryFollowingLinks(path.join(questsDir, name)))
        .sort();
}

function isDirectoryFollowingLinks(p: string): boolean {
    try { return fs.statSync(p).isDirectory(); } catch { return false; }
}

/** The workspace's todo file: the root's `workspace.todo.yaml` (tomAi_transferTodos' `toWorkspace`). */
const WORKSPACE_TODO_FILE = 'workspace.todo.yaml';

/**
 * A todo file's path relative to the workspace root, the shape {@link workspaceTodoFilePath} and
 * {@link questTodoFilePath} read back: a quest file through the workspace folder's `_ai` when that is the same
 * folder as the window's `_ai` root (a symlink onto the root's clone), so it reads `_ai/quests/<quest>/<file>`.
 */
function workspaceRelative(wsRoot: string, abs: string): string {
    const aiRoot = WsPaths.aiRoot;
    if (aiRoot && abs.startsWith(aiRoot + path.sep)) {
        try {
            if (fs.realpathSync(path.join(wsRoot, '_ai')) === fs.realpathSync(aiRoot)) {
                return path.join('_ai', path.relative(aiRoot, abs)).split(path.sep).join('/');
            }
        } catch { /* no _ai in the workspace folder: the plain relative path */ }
    }
    return path.relative(wsRoot, abs).split(path.sep).join('/');
}

/**
 * The workspace's todo files (qr15): the live `*.todo.yaml` of every quest under the window's `_ai/quests/` (the
 * `_ai` symlink followed; archived, deleted and suggested siblings left out, as a quest's own listing does), then the
 * root's `workspace.todo.yaml` when there is one. Nothing else of the tree is read: no `ztmp/` sandbox, test fixture,
 * worktree or `node_modules`, which the walk over the whole tree this replaces picked up (and it missed the quests
 * behind the `_ai` symlink).
 */
function workspaceTodoFileEntries(): Array<{ questId?: string; abs: string; rel: string }> {
    const wsRoot = workspaceFolder();
    if (!wsRoot) return [];
    const out: Array<{ questId?: string; abs: string; rel: string }> = [];
    for (const questId of listQuestIds()) {
        const folder = questFolder(questId);
        for (const f of listTodoFiles(questId)) {
            const abs = path.join(folder, f);
            out.push({ questId, abs, rel: workspaceRelative(wsRoot, abs) });
        }
    }
    const workspaceFile = path.join(wsRoot, WORKSPACE_TODO_FILE);
    if (fs.existsSync(workspaceFile)) { out.push({ abs: workspaceFile, rel: WORKSPACE_TODO_FILE }); }
    return out;
}

/**
 * Every todo of the workspace ({@link listWorkspaceTodoFiles}: every quest's live files and `workspace.todo.yaml`),
 * each with `_sourceFile` its file relative to the workspace root.
 */
export function readWorkspaceTodos(): QuestTodoItem[] {
    const all: QuestTodoItem[] = [];
    for (const e of workspaceTodoFileEntries()) {
        try {
            const items = readTodoFile(e.abs);
            for (const t of items) { t._sourceFile = e.rel; }
            all.push(...items);
        } catch { /* an unreadable file is skipped, as a quest's listing does */ }
    }
    return all;
}

/**
 * The todos of every quest under `_ai/quests/` (not `workspace.todo.yaml`), each with its quest (the folder's name) and
 * its file relative to the quest folder: what tomAi_listWorkspaceQuestTodos lists.
 */
export function readWorkspaceQuestTodos(): Array<{ questId: string; sourceFile: string; todo: QuestTodoItem }> {
    const all: Array<{ questId: string; sourceFile: string; todo: QuestTodoItem }> = [];
    for (const e of workspaceTodoFileEntries()) {
        if (!e.questId) { continue; }
        try {
            for (const todo of readTodoFile(e.abs)) { all.push({ questId: e.questId, sourceFile: path.basename(e.abs), todo }); }
        } catch { /* skipped */ }
    }
    return all;
}

/**
 * The workspace's todo files relative to the workspace root, sorted: every quest's live files
 * (`_ai/quests/<quest>/<file>`) and `workspace.todo.yaml`.
 */
export function listWorkspaceTodoFiles(): string[] {
    return workspaceTodoFileEntries().map((e) => e.rel).sort();
}

/**
 * A todo of another quest named in quest `questId` as `<quest>/<id>`: its quest and id; undefined for a plain id, an
 * id naming `questId` itself, or a malformed one. A walk over a reference to another quest's group runs the record's
 * members through its own quest under such ids (utils/todoWalkOrder.ts): reads answer the member as a reference
 * entry's record (`ref`, `recordQuest`), writes reach the member's own file.
 */
export function qualifiedTodoOfOtherQuest(questId: string, todoId: string): { quest: string; id: string } | undefined {
    const slash = todoId.indexOf('/');
    if (slash <= 0) { return undefined; }
    const quest = todoId.slice(0, slash);
    const id = todoId.slice(slash + 1);
    return quest !== questId && id !== '' && !id.includes('/') ? { quest, id } : undefined;
}

/**
 * Find a single todo by ID across all files in a quest.
 * Returns the item with `_sourceFile` set, or undefined.
 */
export function findTodoById(questId: string, todoId: string): QuestTodoItem | undefined {
    // A todo of another quest named `<quest>/<id>` (a member of a referenced group a walk runs here): answered as a
    // reference entry's record, as the walk reads it.
    const other = qualifiedTodoOfOtherQuest(questId, todoId);
    if (other) {
        const record = findTodoById(other.quest, other.id);
        return record ? { ...record, id: todoId, ref: todoId, recordQuest: record.recordQuest ?? other.quest } : undefined;
    }
    // Resolving an id must still reach a todo that was archived or deleted —
    // otherwise the caller cannot tell "no such todo" from "retired todo".
    const todo = lookupInQuest(questId, todoId);
    // A reference entry answers its record (marked with `ref` and the record's quest): what a walk reads.
    if (todo?.ref) {
        const record = resolveTodoPointer(questId, todoId);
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
export function resolveTodoPointer(questId: string, todoId: string): { quest: string; item: QuestTodoItem } | undefined {
    // `<quest>/<id>` of another quest: that todo (its own reference followed).
    const other = qualifiedTodoOfOtherQuest(questId, todoId);
    if (other) {
        const raw = lookupInQuest(other.quest, other.id);
        if (raw?.ref) { return resolveTodoPointer(other.quest, other.id); }
        return raw ? { quest: other.quest, item: raw } : undefined;
    }
    const root = path.dirname(questFolder(questId));
    const res = new TodoResolver(liveTodoSource(root)).resolve(questId, todoId);
    if (!res.entry || res.entry.entry.ref === undefined || !res.record) { return undefined; }
    const item = readTodoFile(path.join(root, res.record.quest, res.record.fileName)).find((t) => t.id === String(res.record!.entry.id));
    return item ? { quest: res.record.quest, item } : undefined;
}

/**
 * Create a new todo item in a file (appends to the `todos` sequence).
 * If the file does not exist, creates it with a minimal structure.
 */
export function createTodo(
    questId: string,
    todo: Omit<QuestTodoItem, '_sourceFile'>,
    targetFile?: string,
): QuestTodoItem {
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

    let doc: Document;
    let isNewFile = false;
    if (fs.existsSync(filePath)) {
        doc = loadDocument(filePath);
    } else {
        // Create minimal file
        isNewFile = true;
        doc = parseDocument(`quest: "${questId}"\ncreated: "${todayLocalDate()}"\ntodos: []\n`);
    }

    let todosNode = doc.get('todos', true);
    if (!isSeq(todosNode)) {
        doc.set('todos', doc.createNode([]));
        todosNode = doc.get('todos', true) as YAMLSeq;
    }

    const plain = buildTodoPlain(withFiledStatus(todo));

    const newNode = doc.createNode(plain);
    forceBlockStyle(newNode);
    (todosNode as YAMLSeq).add(newNode);
    forceBlockStyle(todosNode);
    // Update file-level `updated` date
    doc.set('updated', todayLocalDate());
    if (isNewFile) {
        saveDocumentWithSchema(filePath, doc);
    } else {
        saveDocument(filePath, doc);
    }
    assertTodoPersisted(filePath, todo.id, 'present', 'createTodo');
    assertTodoFieldsPersisted(filePath, todo.id, plain, 'createTodo');

    return { ...withFiledStatus(todo), _sourceFile: fileName, created: plain.created as string };
}

/** A todo filed with an open decision is `decision-needed` (pefix1, {@link filedStatus}). */
/**
 * `todo` as {@link createTodo} would write it and a reader would read it back, without touching a file: the builder,
 * the YAML text, the reader (sugcheck1: a suggestion is checked as Add todo will see it). Throws what the builder
 * throws for a record it cannot write.
 */
export function todoAsWrittenAndRead(todo: Omit<QuestTodoItem, '_sourceFile'>): QuestTodoItem {
    const doc = new Document({ todos: [] });
    const node = doc.createNode(buildTodoPlain(withFiledStatus(todo)));
    forceBlockStyle(node);
    (doc.get('todos', true) as YAMLSeq).add(node);
    const read = parseDocument(doc.toString()).get('todos', true);
    return nodeToTodo((read as YAMLSeq).items[0] as YAMLMap);
}

function withFiledStatus<T extends { status?: unknown; decisions?: unknown }>(todo: T): T {
    const given = todo.status === undefined ? undefined : String(todo.status);
    const status = filedStatus(given, todo.decisions);
    return status === given ? todo : { ...todo, status } as T;
}

/** An update that adds an open decision moves the todo into `decision-needed` (pefix1, {@link statusForNewOpenDecision}). */
function withDecisionStatus<U extends { status?: unknown; decisions?: unknown }>(before: QuestTodoItem, updates: U): U {
    const status = statusForNewOpenDecision(before, updates);
    return status ? { ...updates, status } as U : updates;
}

// ============================================================================
// Filing a todo: filed_by and the unblock entries
// ============================================================================

let filedByContextProvider: (() => FiledByContext) | undefined;
let todoCompletionHook: ((questId: string, todo: QuestTodoItem) => void) | undefined;

/**
 * Register what happens when an update completes a todo that has an
 * `on_done` (services/todoOnDoneRunner.ts: carried out now, or left to the
 * queue's claim when a walk runs the todo). Set once at activation.
 */
let todoEventHook: ((questId: string, before: QuestTodoItem, after: QuestTodoItem) => void) | undefined;

/** Install what raises a todo's events on every update (services/todoEventRunner.ts; activation). */
export function setTodoEventHook(hook: ((questId: string, before: QuestTodoItem, after: QuestTodoItem) => void) | undefined): void {
    todoEventHook = hook;
}

export function setTodoCompletionHook(hook: ((questId: string, todo: QuestTodoItem) => void) | undefined): void {
    todoCompletionHook = hook;
}

/** Who else hears of a completion (the quest keeper's what-changed prompts, 02_cex5). */
const todoCompletionListeners = new Set<(questId: string, todo: QuestTodoItem) => void>();

/** Hear of every completed todo (a group completed by its members too); answers the unregister function. */
export function onTodoCompleted(listener: (questId: string, todo: QuestTodoItem) => void): () => void {
    todoCompletionListeners.add(listener);
    return () => { todoCompletionListeners.delete(listener); };
}

/** The completion follow-ups: the hook, then the listeners; none ever fails the write. */
function todoCompleted(questId: string, todo: QuestTodoItem): void {
    try { todoCompletionHook?.(questId, todo); } catch { /* the follow-up never fails the write */ }
    for (const listener of [...todoCompletionListeners]) {
        try { listener(questId, todo); } catch { /* the follow-up never fails the write */ }
    }
}

/**
 * The groups todo `todoId` of `questId` is a member of (`part_of`): the live
 * group todos whose `comprised_of` names it, as their id in the same quest or
 * `<quest>/<id>`. Derived on every read, never stored (vscimpb125).
 */
export function todoPartOf(questId: string, todoId: string): string[] {
    // The quests folder is configured by the first write: a read before any write (a fresh window) configures it too.
    configureBlockingSync();
    const root = todoQuestsRoot();
    return root ? todoPartOfIn(root, questId, todoId) : [];
}

// A group the members completed (utils/todoBlockingCascade.ts) runs its `on_done`
// like a todo completed through updateTodo.
setGroupCompletedHook((questId, todoId) => {
    const group = findTodoById(questId, todoId);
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
    const members = Array.isArray(group?.comprised_of) ? group!.comprised_of : [];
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
    configureBlockingSync();
    const root = todoQuestsRoot();
    if (!root || !todoIds.length) { return; }
    const crossings = todoIds.flatMap((id) => {
        const todo = findTodoById(questId, id);
        if (!todo?.status) { return []; }
        // A reference entry (or `<quest>/<id>` of another quest) is settled as its record, in the record's quest:
        // the groups naming the record are there.
        const record = todo.ref ? resolveTodoPointer(questId, id) : undefined;
        return record
            ? [{ quest: record.quest, id: record.item.id, status: String(record.item.status ?? todo.status) }]
            : [{ quest: questId, id, status: String(todo.status) }];
    });
    applyBlockingCascade(crossings, root);
}

/**
 * Register what a call knows about where it runs (window quest, caller
 * session, process run, the queue item's claimed todo and sender), read by
 * {@link fileTodo} for `filed_by`. Set once at activation; without it a todo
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
export function notifyTodoCreated(questId: string, todo: QuestTodoItem): void {
    const forUser = userTodoDraft(questId, todo as unknown as Parameters<typeof userTodoDraft>[1]);
    emitNotifications([todoCreatedDraft(questId, todo as unknown as Record<string, unknown> & { id: string }), ...(forUser ? [forUser] : [])]);
}

/** NOTIFICATIONS: a todo of `questId` was updated; one event per call, its status change or its edit. */
export function notifyTodoUpdated(questId: string, before: QuestTodoItem, after: QuestTodoItem): void {
    // The todo's events (on_event) and the failure event: raised here, the one point every update passes.
    try { todoEventHook?.(questId, before, after); } catch { /* an event never fails the write */ }
    const draft = todoUpdateDraft(questId, before as unknown as Record<string, unknown> & { id: string }, after as unknown as Record<string, unknown> & { id: string });
    // USER NOTIFICATIONS (vscimpb170): a todo that became the user's (decision-needed, a user action).
    const forUser = userTodoDraft(questId, after as unknown as Parameters<typeof userTodoDraft>[1], before as unknown as Parameters<typeof userTodoDraft>[2]);
    const drafts = [...(draft ? [draft] : []), ...(forUser ? [forUser] : [])];
    if (drafts.length) { emitNotifications(drafts); }
}

/**
 * File a NEW todo (the todo tools, the todo panel): {@link createTodo} with
 * `filed_by` written from the call's context (a caller's own value is
 * replaced). Moves and renames use `createTodo`, which keeps the record as it
 * is.
 */
export function fileTodo(
    questId: string,
    todo: Omit<QuestTodoItem, '_sourceFile'>,
    targetFile?: string,
    /** Who files it, when it is not the caller: the agent whose answer suggested it (tomAi_answerUser, vscimpb171). */
    filedBy?: TodoFiledBy,
): QuestTodoItem {
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
    const created = createTodo(questId, { ...todo, filed_by: filedBy ?? currentTodoFiledBy() }, targetFile);
    notifyTodoCreated(questId, created);
    return created;
}

/**
 * Update fields of an existing todo item in place (CST preservation).
 */
export function updateTodo(
    questId: string,
    todoId: string,
    updates: Partial<Omit<QuestTodoItem, 'id' | '_sourceFile'>>,
): QuestTodoItem | undefined {
    // A todo of another quest named `<quest>/<id>` (a member of a referenced group a walk runs here): written in its
    // own quest, as a reference entry's record is.
    const other = qualifiedTodoOfOtherQuest(questId, todoId);
    if (other) {
        const after = updateTodo(other.quest, other.id, updates);
        return after ? { ...after, id: todoId, ref: todoId, recordQuest: after.recordQuest ?? other.quest } : undefined;
    }
    // A reference entry holds only `id` and `ref`: the update is written into its record, in the record's quest
    // (a walk that reached the pointer; the todo tools refuse such a write before it gets here).
    const raw = lookupInQuest(questId, todoId);
    if (raw?.ref) {
        const record = resolveTodoPointer(questId, todoId);
        if (!record) { throw new Error(`"${todoId}" in quest "${questId}" is a reference entry to ${raw.ref}, which does not resolve: nothing written.`); }
        const after = updateTodo(record.quest, record.item.id, updates);
        return after ? { ...after, id: todoId, ref: raw.ref, recordQuest: record.quest } : undefined;
    }
    // Find which file contains this todo — including retired files, so an
    // archived todo can still be edited rather than silently not found.
    const folder = questFolder(questId);
    for (const fileName of listTodoFiles(questId, ALL_TODO_FILES)) {
        const filePath = path.join(folder, fileName);
        const doc = loadDocument(filePath);
        const todosNode = doc.get('todos', true);
        if (!isSeq(todosNode)) { continue; }

        for (const item of todosNode.items) {
            if (!isMap(item)) { continue; }
            if (String(item.get('id')) === todoId) {
                const before = nodeToTodo(item, fileName);
                // What was actually asked for, collected as it is applied, so
                // the read-back compares against the same set the writer
                // touched rather than against every field the caller's object
                // happens to carry.
                const applied = applyTodoUpdates(doc, item, withDecisionStatus(before, updates));
                item.set('updated', todayLocalDate());
                doc.set('updated', todayLocalDate());
                saveDocument(filePath, doc);
                // SCD202. The presence check the other mutators use says
                // nothing here: a lost update leaves the todo present with its
                // OLD content, so the only evidence is the content itself.
                assertTodoPersisted(filePath, todoId, 'present', 'updateTodo');
                assertTodoFieldsPersisted(filePath, todoId, applied, 'updateTodo');
                const after = nodeToTodo(item, fileName);
                notifyTodoUpdated(questId, before, after);
                // Completed (a repeated todo on every completion): its follow-up (ww_a_collab-5).
                if (isCompletion(before, updates.status)) {
                    todoCompleted(questId, after);
                }
                return after;
            }
        }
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
    const todo = findTodoById(questId, todoId);
    if (!todo) { return { ok: false, error: `Todo ${questId}/${todoId} was not found.` }; }
    if (todo.status !== 'decision-needed') { return { ok: true, status: String(todo.status ?? 'not-started'), changed: false }; }
    const status = releasedStatus(todo as { comprised_of?: unknown });
    const after = updateTodo(questId, todoId, { status } as Partial<Omit<QuestTodoItem, 'id' | '_sourceFile'>>);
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
        if (!fs.existsSync(filePath)) return false;
        const doc = loadDocument(filePath);
        const todosNode = doc.get('todos', true);
        if (!isSeq(todosNode)) return false;
        const idx = todosNode.items.findIndex((item: unknown) =>
            isMap(item) && String((item as YAMLMap).get('id')) === todoId,
        );
        if (idx < 0) return false;
        const erased = (todosNode.items[idx] as YAMLMap).toJSON() as Record<string, unknown>;
        todosNode.items.splice(idx, 1);
        doc.set('updated', todayLocalDate());
        saveDocument(filePath, doc);
        assertTodoPersisted(filePath, todoId, 'absent', 'deleteTodo');
        // A process in progress on it is ended (02b_rcy1d): its queue items go, the journal says so.
        notifyTodosRetired([{ quest: questOfTodoFile(filePath) ?? questFolderNameOf(filePath), id: todoId, processes: Array.isArray(erased.processes) ? erased.processes : [], kind: 'erased', ...(typeof erased.ref === 'string' ? { ref: erased.ref } : {}) }]);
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
export function moveTodo(
    questId: string,
    todoId: string,
    targetFileName: string,
): QuestTodoItem | undefined {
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
        const doc = loadDocument(filePath);
        const todosNode = doc.get('todos', true);
        if (!isSeq(todosNode)) { continue; }

        const idx = todosNode.items.findIndex((item: unknown) =>
            isMap(item) && String((item as YAMLMap).get('id')) === todoId,
        );
        if (idx === -1) { continue; }

        const todoNode = todosNode.items[idx] as YAMLMap;
        const todoPlain = nodeToTodo(todoNode);

        // Remove from source
        todosNode.items.splice(idx, 1);
        doc.set('updated', todayLocalDate());
        saveDocument(filePath, doc);
        // SCD202. The target half verifies itself — `createTodo` below checks
        // both presence and fields. The SOURCE half had nothing, and a lost
        // removal here leaves the todo in BOTH files: a duplicate id, which
        // reads as a move that worked.
        assertTodoPersisted(filePath, todoId, 'absent', 'moveTodo');

        // 2. Add to target
        return createTodo(questId, todoPlain, normalizedTarget);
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
        if (findTodoByIdInFile(candidate, todoId)) { return candidate; }
    }
    const found = findTodoById(questId, todoId);
    return found?._sourceFile ? path.join(folder, found._sourceFile) : undefined;
}

/** True when `_ai/quests/<questId>/` exists. */
export function questExists(questId: string): boolean {
    return !!questId && !questId.startsWith('__') && fs.existsSync(questFolder(questId));
}

/** Where {@link moveTodoToDestination} moves a todo: a quest's own todo file, or `workspace.todo.yaml`. */
export type TodoMoveDestination = { kind: 'quest'; questId: string } | { kind: 'workspace' };

export type TodoTransferResult =
    | { ok: true; todo: QuestTodoItem; targetPath: string }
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
    const doc = loadDocument(sourcePath);
    const todosNode = doc.get('todos', true);
    const idx = isSeq(todosNode)
        ? todosNode.items.findIndex((item: unknown) => isMap(item) && String((item as YAMLMap).get('id')) === todoId)
        : -1;
    if (!isSeq(todosNode) || idx === -1) {
        return { ok: false, reason: `${todoId} is not in ${path.basename(sourcePath)}.` };
    }
    const newId = renames?.get(todoId) ?? todoId;
    const refused = newId !== todoId ? todoIdRefusal(newId) : undefined;
    if (refused) { return { ok: false, reason: refused }; }
    if (findTodoByIdInFile(targetPath, newId)) {
        return { ok: false, reason: `${path.basename(targetPath)} already holds a todo ${newId}.` };
    }

    const todo = nodeToTodo(todosNode.items[idx] as YAMLMap);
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
        if (todo.phases) { todo.phases = todo.phases.map((phase) => follow(phase) ?? phase); }
    }

    // 1. The target, verified by the create itself.
    const moved = dest.kind === 'quest'
        ? createTodo(dest.questId, todo)
        : createTodoInFile(targetPath, todo, { scope: { area: 'workspace' } });
    // Numbered into a group: at the end of the group, before its finalizers.
    if (renames?.size && newId !== todoId && todoIdPrefix(newId)) {
        placeTodoInGroup(targetPath, newId, todoIdPrefix(newId));
    }

    // 2. The source.
    todosNode.items.splice(idx, 1);
    doc.set('updated', todayLocalDate());
    saveDocument(sourcePath, doc);
    assertTodoPersisted(sourcePath, todoId, 'absent', 'moveTodoToDestination');

    // 3. The reference entries to it in every quest follow it to its new quest (the same id).
    const sourceQuest = questOfTodoFile(sourcePath);
    if (dest.kind === 'quest' && sourceQuest && sourceQuest !== dest.questId && newId === todoId) {
        retargetPointers(sourceQuest, dest.questId, todoId);
    }

    return { ok: true, todo: { ...moved, _sourceFile: path.basename(targetPath) }, targetPath };
}

/** The ids of a todo file's todos, in file order. */
function idsOf(seq: YAMLSeq): string[] {
    return seq.items.map((item) => (isMap(item) ? String((item as YAMLMap).get('id')) : ''));
}

/**
 * Move todo `todoId` of `filePath` to the end of group `prefix` in that file:
 * after the group's last todo numbered below its finalizers (`<prefix>999` and
 * higher), else before its first finalizer, else to the end
 * (todoDestinationPicker.groupInsertIndex).
 */
export function placeTodoInGroup(filePath: string, todoId: string, prefix: string): void {
    const doc = loadDocument(filePath);
    const seq = doc.get('todos', true);
    if (!isSeq(seq)) { return; }
    const from = idsOf(seq).indexOf(todoId);
    if (from === -1) { return; }
    const [node] = seq.items.splice(from, 1);
    const at = groupInsertIndex(idsOf(seq), prefix);
    if (at === from) { seq.items.splice(from, 0, node); return; }
    seq.items.splice(at, 0, node);
    saveDocument(filePath, doc);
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
    const source = files.find((f) => !!findTodoByIdInFile(f, oldId));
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
    const doc = loadDocument(source);
    const seq = doc.get('todos', true) as YAMLSeq;
    const at = idsOf(seq).indexOf(oldId);
    const node = seq.items[at] as YAMLMap;
    if (id !== oldId) {
        node.set('id', id);
        const notes = node.get('notes');
        node.set('notes', `${typeof notes === 'string' && notes.trim() ? `${notes.trimEnd()}\n` : ''}[renamed from ${oldId}]`);
        node.set('updated', todayLocalDate());
    }
    if (target === source) {
        saveDocument(source, doc);
        assertTodoPersisted(source, id, 'present', 'renameQuestTodo');
    } else {
        seq.items.splice(at, 1);
        const targetDoc = loadDocument(target);
        const targetSeq = targetDoc.get('todos', true);
        if (!isSeq(targetSeq)) { return { ok: false, reason: `${path.basename(target)} has no todos list.` }; }
        targetSeq.items.push(node);
        saveDocument(target, targetDoc);
        assertTodoPersisted(target, id, 'present', 'renameQuestTodo');
        saveDocument(source, doc);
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
        const refDoc = loadDocument(file);
        const refSeq = refDoc.get('todos', true);
        if (!isSeq(refSeq)) { continue; }
        let changed = 0;
        const written = new Map<string, Record<string, unknown>>();
        for (const item of refSeq.items) {
            if (!isMap(item)) { continue; }
            const before = changed;
            for (const field of TODO_REFERENCE_FIELDS) {
                const list = (item as YAMLMap).get(field, true);
                if (!isSeq(list)) { continue; }
                list.items.forEach((entry, k) => {
                    const value = entry instanceof Scalar ? entry.value : entry;
                    const next = typeof value === 'string' ? named.get(value) : undefined;
                    if (next === undefined) { return; }
                    if (entry instanceof Scalar) { entry.value = next; } else { list.items[k] = next; }
                    changed++;
                });
            }
            // A group's phases name its members as comprised_of does (tom_todo_model 7).
            const phases = (item as YAMLMap).get('phases', true);
            if (isSeq(phases)) {
                for (const phase of phases.items) {
                    if (!isSeq(phase)) { continue; }
                    phase.items.forEach((entry, k) => {
                        const value = entry instanceof Scalar ? entry.value : entry;
                        const next = typeof value === 'string' ? named.get(value) : undefined;
                        if (next === undefined) { return; }
                        if (entry instanceof Scalar) { entry.value = next; } else { phase.items[k] = next; }
                        changed++;
                    });
                }
            }
            // A reference entry to the renamed todo follows it: its ref and its id (a pointer's id is its record's).
            if (renamed && (item as YAMLMap).get('ref') === `${renamed.quest}/${renamed.from}`) {
                (item as YAMLMap).set('ref', `${renamed.quest}/${renamed.to}`);
                (item as YAMLMap).set('id', renamed.to);
                changed++;
                if (pointerHolders && !pointerHolders.includes(file)) { pointerHolders.push(file); }
                written.set(renamed.to, { ref: `${renamed.quest}/${renamed.to}` });
                continue;
            }
            if (renamed) { changed += rewriteFollowUpIds(item as YAMLMap, path.basename(path.dirname(file)), renamed); }
            if (changed > before) {
                const fields: Record<string, unknown> = {};
                for (const field of TODO_REFERENCE_FIELDS) {
                    const list = (item as YAMLMap).get(field, true);
                    if (isSeq(list)) { fields[field] = list.toJSON(); }
                }
                if (isSeq(phases)) { fields.phases = phases.toJSON(); }
                const read = nodeToTodo(item as YAMLMap);
                if (read.on_done) { fields.on_done = read.on_done; }
                if (read.filed_by) { fields.filed_by = read.filed_by; }
                written.set(String((item as YAMLMap).get('id')), fields);
            }
        }
        if (changed && !write) { references += changed; continue; }
        if (changed) {
            saveDocument(file, refDoc);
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
            const doc = loadDocument(file);
            const seq = doc.get('todos', true);
            if (!isSeq(seq)) { continue; }
            let changed = 0;
            for (const item of seq.items) {
                if (isMap(item) && (item as YAMLMap).get('ref') === `${fromQuest}/${todoId}`) {
                    (item as YAMLMap).set('ref', `${toQuest}/${todoId}`);
                    changed++;
                }
            }
            if (changed) {
                saveDocument(file, doc);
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
    const live = new Map(readAllTodos(questId).map((t) => [t.id, t] as const));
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
    const doc = loadDocument(file);
    const seq = doc.get('todos', true);
    if (!isSeq(seq)) { return 0; }
    let changed = 0;
    // What each changed todo's link lists are now, to read them back after the write.
    const written = new Map<string, Record<string, string[]>>();
    for (const item of seq.items) {
        const id = isMap(item) ? String((item as YAMLMap).get('id') ?? '') : '';
        if (!isMap(item) || !pick(id)) { continue; }
        for (const key of TODO_LINK_KEYS) {
            const entries = (item as YAMLMap).get(key, true);
            if (!isSeq(entries)) { continue; }
            let here = 0;
            entries.items.forEach((entry, k) => {
                const value = entry instanceof Scalar ? entry.value : entry;
                if (typeof value !== 'string') { return; }
                const next = map(value);
                if (next === undefined || next === value) { return; }
                if (entry instanceof Scalar) { entry.value = next; } else { entries.items[k] = next; }
                here++;
            });
            if (!here) { continue; }
            changed += here;
            const fields = written.get(id) ?? {};
            fields[key] = entries.items.map((e) => String(e instanceof Scalar ? e.value : e));
            written.set(id, fields);
        }
    }
    if (!changed) { return 0; }
    saveDocument(file, doc);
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
function rewriteFollowUpIds(item: YAMLMap, fileQuest: string, renamed: { quest: string; from: string; to: string }): number {
    let changed = 0;
    const onDone = item.get('on_done', true);
    if (isMap(onDone)) {
        // Each target names its quest: a bare id is in the todo's own quest, `<quest>/<id>` in another.
        const todos = (onDone as YAMLMap).get('todos', true);
        if (isSeq(todos)) {
            todos.items.forEach((entry, k) => {
                const value = entry instanceof Scalar ? entry.value : entry;
                if (typeof value !== 'string') { return; }
                const ref = onDoneTargetRef(value, fileQuest);
                if (ref.quest !== renamed.quest || ref.id !== renamed.from) { return; }
                const next = onDoneTargetEntry({ quest: ref.quest, id: renamed.to }, fileQuest);
                if (entry instanceof Scalar) { entry.value = next; } else { todos.items[k] = next; }
                changed++;
            });
        }
    }
    const filedBy = item.get('filed_by', true);
    if (isMap(filedBy)) {
        const map = filedBy as YAMLMap;
        const quest = String(map.get('quest') ?? '').trim() || fileQuest;
        if (quest === renamed.quest && String(map.get('todo') ?? '') === renamed.from) {
            map.set('todo', renamed.to);
            changed++;
        }
    }
    return changed;
}

/** The cancelled stub a renamed todo leaves under its old id, in the `-deleted` sibling of the file it was in. */
function writeRenameStub(questId: string, sourceFile: string, oldId: string, newId: string): void {
    const stubFile = path.join(questFolder(questId), deletedTodoFileName(path.basename(sourceFile)));
    if (findTodoByIdInFile(stubFile, oldId)) { return; }
    const today = todayLocalDate();
    createTodoInFile(stubFile, {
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
    const live = readAllTodos(questId).filter((t) => todoIdPrefix(t.id) === from && !!from);
    if (live.length === 0) { return { ok: false, reason: `Quest ${questId} has no live todo in group ${from || '(none)'}.` }; }
    const renames = live.map((t) => ({ from: t.id, to: `${target}${t.id.slice(from.length)}` }));
    const invalid = todoIdsRefusal(renames.map((r) => r.to));
    if (invalid) { return { ok: false, reason: invalid }; }
    // Only the ids are read: the shared list, no clone of the archives (todolookup1).
    const all = readAllTodosShared(questId, ALL_TODO_FILES);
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
            const todos = readAllTodos(qid);
            for (const t of todos) {
                if (t.tags) t.tags.forEach(tag => tagSet.add(tag));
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
            const todos = readAllTodos(qid);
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
        const remind = item.get('remind', true);
        const next = item.get('next_remind');
        const count = item.get('remind_count');
        const todo = {
            status: String(item.get('status') ?? 'not-started'),
            remind: isMap(remind) ? (remind as YAMLMap).toJSON() as TodoRepeat : undefined,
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
        const list = item.get('reminders', true);
        if (!isSeq(list)) { return undefined; }
        const node = list.items[index];
        if (!isMap(node)) { return undefined; }
        const current = Object.fromEntries(Object.entries((node as YAMLMap).toJSON() as Record<string, unknown>).map(([k, v]) => [k, String(v)])) as TodoReminderEntry;
        const due = item.get('due');
        if (!sameReminderEntry(current, entry) || !isReminderEntryDue(current, String(item.get('status') ?? 'not-started'), due === undefined || due === null ? undefined : String(due), now)) { return undefined; }
        node.set('acknowledged', acknowledgedStamp(now));
        return { reminders: (list.toJSON() as unknown[]) };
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
        const list = item.get('reminders', true);
        const written = applySnooze({
            // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML keys
            due_reminded: text('due_reminded'), next_remind: text('next_remind'),
            reminders: isSeq(list) ? (list.toJSON() as TodoReminderEntry[]) : undefined,
        }, target, until);
        if (!written) { return undefined; }
        if (target.kinds.includes('remind')) { setOrDelete(item, 'next_remind', written.next_remind); }
        // Edited in place, so the list keeps the form the file writes it in.
        const moment = formatRepeatMoment(until);
        for (const index of target.entries) {
            const node = isSeq(list) ? list.items[index] : undefined;
            if (isMap(node)) { node.delete('acknowledged'); node.set('snoozed_until', moment); }
        }
        if (target.kinds.includes('due')) {
            if (isSeq(list)) {
                list.add(new Document().createNode({ at: moment }));
            } else {
                const seq = new Document().createNode([{ at: moment }]);
                item.set('reminders', seq);
            }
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
function checkAndSetTodo(questId: string, todoId: string, operation: string, apply: (item: YAMLMap) => Record<string, unknown> | undefined): boolean {
    const folder = questFolder(questId);
    for (const fileName of listTodoFiles(questId)) {
        const filePath = path.join(folder, fileName);
        const doc = loadDocument(filePath);
        const todosNode = doc.get('todos', true);
        if (!isSeq(todosNode) || !todosNode.items.some((i) => isMap(i) && String(i.get('id')) === todoId)) { continue; }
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
            const fresh = loadDocument(filePath);
            const seq = fresh.get('todos', true);
            if (!isSeq(seq)) { return false; }
            for (const item of seq.items) {
                if (!isMap(item) || String(item.get('id')) !== todoId) { continue; }
                const before = nodeToTodo(item as YAMLMap, fileName);
                const written = apply(item as YAMLMap);
                if (!written) { return false; }
                saveDocument(filePath, fresh);
                assertTodoFieldsPersisted(filePath, todoId, written, operation);
                notifyTodoUpdated(questId, before, nodeToTodo(item as YAMLMap, fileName));
                return true;
            }
            return false;
        } finally {
            try { fs.rmdirSync(lock); } catch { /* already gone */ }
        }
    }
    return false;
}
