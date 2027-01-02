/**
 * Quest-todo tools — 6 tools that read/write per-quest todo YAML
 * files (`todos.<quest>.todo.yaml` etc.).
 *
 * Carved out of `chat-enhancement-tools.ts` for coverage entry #16.
 *
 * **Quest todos are NOT session todos.** Different store
 * (`questTodoManager` fs/YAML free functions vs `SessionTodoStore`
 * singleton), different lifetime (persist across sessions vs
 * one per-machine session file), different id space (model-invented vs
 * `wt-N` monotonic). Every description here mirrors the entry #15
 * pattern — opens with the distinction.
 *
 * Changes vs the previous impl:
 *
 *   - **vscode-free at runtime.** Impls take a narrow
 *     `QuestTodoStoreAccess` dep. The bridge in
 *     `chat-enhancement-tools.ts` wires the real `questTodoManager.*`
 *     free functions.
 *
 *   - **JSON envelopes everywhere.** `getQuestTodo`,
 *     `updateQuestTodo`, `moveQuestTodo` previously returned
 *     free-form strings on not-found while `deleteQuestTodo`
 *     returned JSON — now all six use `{ok, ...}` consistently
 *     with `{ok: false, error: "..."}` on failure.
 *
 *   - **Auto-id myth corrected.** Description states explicitly that
 *     there are **no auto-id rules** for quest todos — the model
 *     must invent an id (lowercase, starts with a letter, hyphen-
 *     separated words by convention).
 *
 *   - **Cross-quest move clarified.** `moveQuestTodo` operates
 *     within a single quest only; the description now says so
 *     explicitly and points at "delete + recreate" as the
 *     cross-quest workflow.
 *
 *   - **`listQuestTodos` `file: "all"` documented.** The magic
 *     string isn't in the schema enum (any filename works), but
 *     the description spells out the `"all"` shortcut.
 *
 *   - **Returned-field subset noted** on `listQuestTodos`: only the
 *     summary fields are returned (id/title/description/status/
 *     priority/tags/sourceFile) — call `getQuestTodo` for the full
 *     record including `scope`, `references`, `dependencies`,
 *     `blocked_by`, `notes`, and timestamps.
 *
 *   - **Update-preserves-unknown-fields contract documented**.
 *     YAML round-trip preserves fields the update schema doesn't
 *     list (`scope`, `references`, etc.) — important so the model
 *     doesn't fear it'll lose them by calling update.
 */

/* eslint-disable @typescript-eslint/naming-convention -- field names are the todo schema's YAML keys (snake_case) */
import { crossQuestMarkerText, type CrossQuestMarker } from '../utils/crossQuestTodos';
import { groupCompletionWarning, memberDone } from '../utils/groupOpenMembers';
import { retiredScopeProjectError, scopeProjectNames, scopeProjectsWarning, type TodoScopeProjects } from '../utils/todoScopeProjects';
import type { WorkspaceProject } from '../services/workspaceProjects';
import { SharedToolDefinition } from './shared-tool-registry';
// Type-only imports — erased at compile time, so this module stays free of the
// `vscode` runtime import that `questTodoManager` carries.
import type { QuestTodoStatus } from '../managers/questTodoManager';
import { decisionActionsError, type TodoDecision } from '../utils/todoDecisions';
import { ENTRY_ACTIONS_SCHEMA } from '../utils/entryActions';
import { repeatRuleError, type TodoRepeat } from '../utils/todoRepeat';
import { roleRefusal } from '../utils/roleNames';
import { GUIDELINES_SCHEMA, guidelinesHolderOf, guidelinesRefusal, type AspectSectionsReader } from './aspect-guideline-tools';
import { normalizeTodoChatVariables, todoChatVariablesError, todoProfileShapeError, type TodoChatVariables } from '../utils/todoRunSettings';
import { normalizeAspectChoices } from '../utils/aspectChoices';
import { todoFormFieldError } from '../utils/todoFormSave';
import { remindersError, remindRuleError, type TodoReminderEntry } from '../utils/todoRemind';
import { isTodoOverdue, localDate } from '../utils/todoDue';
import { onDoneShapeError, onDoneTargetRefusal, TODO_ON_DONE_ACTIONS, type TodoFiledBy, type TodoOnDone } from '../utils/todoOnDone';
import {
    normaliseTodoResources, parsePointerRef, pointerRefusal, pointerWriteRefusal, releaseModelShapeError, RELEASE_TODO_TOOLS, releaseModelWriteRefusal,
    TODO_EVENT_ACTIONS, TODO_EVENT_WHEN, TODO_REVIEW_SETTINGS, TODO_REVISIONING_MODES, TODO_SPEC_FORMS, type TodoReleaseModelFields,
} from '../utils/todoReleaseModel';

export type { QuestTodoStatus, TodoDecision };

// ===========================================================================
// Shape — what tools surface to the model
// ===========================================================================

export type QuestTodoPriority = 'low' | 'medium' | 'high' | 'critical';

/**
 * Full quest-todo as surfaced by `getQuestTodo`. Mirrors the YAML
 * on-disk schema but uses optional fields where the YAML would just
 * omit them.
 */
export interface QuestTodoFull extends TodoReleaseModelFields {
    id: string;
    title?: string;
    description: string;
    status: QuestTodoStatus;
    priority?: QuestTodoPriority;
    tags?: string[];
    scope?: { project?: string; projects?: string[]; module?: string; area?: string; files?: string[] };
    references?: Array<{ type?: string; path?: string; url?: string; description?: string; lines?: string }>;
    dependencies?: string[];
    blocked_by?: string[];
    comprised_of?: string[];
    blocked_until?: string[];
    /** Decisions the user has to make before the todo can be started. */
    decisions?: TodoDecision[];
    notes?: string;
    created?: string;
    updated?: string;
    completed_date?: string;
    completed_by?: string;
    /** The target completion date (YYYY-MM-DD); past it an open todo is overdue (utils/todoDue.ts). */
    due?: string;
    /** When the one reminder for `due` was sent (written by the extension; a change of `due` removes it). */
    due_reminded?: string;
    /** Derived, never stored: `due` has passed and the todo is neither completed nor cancelled. */
    overdue?: boolean;
    /** Worktracker orchestration fields (optional strings, see ORCHESTRATION_SCHEMA). */
    execution_role?: string;
    qa_role?: string;
    orchestration_role?: string;
    bundle_id?: string;
    /** The role the todo runs in (a folder of `_ai/roles/`). */
    role?: string;
    /** The todo's guideline choices: aspect → choice or `remove` (gsel4). */
    guidelines?: Record<string, string | string[]>;
    /** The Anthropic profile it is done with (vscimpb174). */
    profile?: string;
    /** Chat variables set while it runs (vscimpb174). */
    chat_variables?: TodoChatVariables;
    derived_from?: string;
    feedback_source?: string;
    /** The todo is the user's to do: a `<prefix>*` walk passes it. */
    user_action?: boolean;
    /** A repeated todo's rule (utils/todoRepeat.ts). */
    repeat?: TodoRepeat | null;
    next_repeat?: string;
    repeat_count?: number;
    /** A reminder schedule (utils/todoRemind.ts): the repeat rule forms but manual. */
    remind?: TodoRepeat | null;
    next_remind?: string;
    remind_count?: number;
    /** One-shot reminders: `{at}` or `{before}` the due date. */
    reminders?: TodoReminderEntry[] | null;
    /** What happens when the todo is completed (utils/todoOnDone.ts). */
    on_done?: TodoOnDone | null;
    /** Who filed the todo; written by the manager, read-only here. */
    filed_by?: TodoFiledBy;
    /** Runtime: which file the item was loaded from. */
    sourceFile?: string;
    /** On a reference entry read through tomAi_getQuestTodo / tomAi_listQuestTodos: the quest its record lives in. */
    recordQuest?: string;
    /** On a reference entry: what resolving it reported (`refDeleted`, `refStale`, ...), each `<code>: <message>`. */
    refFindings?: string[];
}

/** Compact summary surfaced by `listQuestTodos`. */
export interface QuestTodoSummary {
    id: string;
    title?: string;
    description: string;
    status: QuestTodoStatus;
    priority?: QuestTodoPriority;
    tags?: string[];
    /** The target completion date (YYYY-MM-DD), when it has one. */
    due?: string;
    /** Derived: present (true) when `due` has passed and the todo is open. */
    overdue?: boolean;
    /** The Anthropic profile it is done with, when it names one (vscimpb174). */
    profile?: string;
    /** Its chat variables, when it sets any (vscimpb174). */
    chat_variables?: TodoChatVariables;
    /** The product it belongs to, when it names one (tom_todo_model 7). */
    product?: string;
    /** On a group: `release`, `release_phase` or `candidates`. */
    group_kind?: string;
    /** On a reference entry: `<quest>/<id>` of its record (its other fields are the record's). */
    ref?: string;
    /** On a reference entry: the quest its record lives in. */
    recordQuest?: string;
    /** On a reference entry: what resolving it reported, each `<code>: <message>`. */
    refFindings?: string[];
    sourceFile?: string;
}

// ===========================================================================
// Narrow dep — what the impls actually need from questTodoManager
// ===========================================================================

export interface QuestTodoStoreAccess {
    listFiles(questId: string): string[];
    listTodos(questId: string, file?: string): QuestTodoSummary[];
    findById(questId: string, todoId: string): QuestTodoFull | undefined;
    create(questId: string, todo: Omit<QuestTodoFull, 'sourceFile'>, file?: string): QuestTodoFull;
    update(questId: string, todoId: string, updates: Partial<Omit<QuestTodoFull, 'id' | 'sourceFile'>>): QuestTodoFull | undefined;
    move(questId: string, todoId: string, targetFile: string): QuestTodoFull | undefined;
    delete(questId: string, todoId: string, sourceFile?: string): boolean;
}

export interface QuestTodoToolsDeps {
    store: QuestTodoStoreAccess;
    onMutate?(): void;
    /** The groups todo `todoId` of `questId` is a member of (`part_of`, derived; vscimpb125). */
    partOf?(questId: string, todoId: string): string[];
    /** The quest's todos named from other quests and where they are queued there (`cross_quest`, derived; xqref1). */
    crossQuest?(questId: string): ReadonlyMap<string, CrossQuestMarker>;
    /** Today's local date (YYYY-MM-DD), against which `overdue` is computed; a test seam. */
    today?(): string;
    /** Why `id` is no todo id by the todo schema's id pattern, or undefined (a dry-run check; the writer checks it again). */
    idRefusal?(id: string): string | undefined;
    /** The roles folder (`_ai/roles/`) a todo's `role` is checked against; undefined: only its form is checked. */
    rolesDir?(): string | undefined;
    /** The guideline aspects a todo's `guidelines` are checked against (gsel4); undefined: only their form is checked. */
    aspectSections?: AspectSectionsReader;
    /** Alternatives of one aspect that meet in the todo's effective choices (07_cex5; both texts are sent); unset: not checked. */
    guidelineWarnings?(questId: string, todoId: string): string[];
    /** Whether this window's configuration has the Anthropic profile `id` (a todo's `profile`: a warning, not a refusal); unset: not checked. */
    profileExists?(id: string): boolean;
    /**
     * A reference entry `questId`/`todoId` resolved to its record (utils/todoResolver.ts): the record, the quest it
     * lives in and the findings (`<code>: <message>`); unset: pointers are answered as written.
     */
    resolvePointer?(questId: string, todoId: string): { record?: QuestTodoFull; recordQuest?: string; findings: string[] };
    /**
     * The projects of the workspace folder `questId` is bound to (services/questProjects.ts) and that folder, which a
     * todo's `scope.projects` / `scope.project` names are checked against (a warning, never a refusal); unset or
     * undefined (no listing): not checked.
     */
    questProjects?(questId: string): Promise<{ root: string; projects: readonly WorkspaceProject[] } | undefined>;
}

/** A reference entry answered through its record: the record's fields, the entry's `id` and `ref`, the record's quest. */
function throughPointer(deps: QuestTodoToolsDeps, questId: string, entry: { id: string; ref?: string }): QuestTodoFull | undefined {
    if (!entry.ref || !deps.resolvePointer) { return undefined; }
    const res = deps.resolvePointer(questId, entry.id);
    const { id: _recordId, ...record } = res.record ?? ({ id: entry.id, description: '', status: 'not-started' } as QuestTodoFull);
    return {
        ...record,
        id: entry.id,
        ref: entry.ref,
        ...(res.recordQuest ? { recordQuest: res.recordQuest } : {}),
        ...(res.findings.length ? { refFindings: res.findings } : {}),
    };
}

/** Today for the overdue state: the deps' clock, else the local date now. */
function todayOf(deps: QuestTodoToolsDeps): string {
    return deps.today?.() ?? localDate(new Date());
}

/**
 * Schema fragment for the `decisions` list. Shared by create and update so the
 * model is told the same shape whichever way it writes one.
 */
const DECISIONS_SCHEMA = {
    type: 'array',
    description:
        'Decisions the user has to make first; pair with `status: "decision-needed"` while a `decision` is empty.',
    items: {
        type: 'object',
        required: ['summary'],
        properties: {
            summary: { type: 'string', description: 'One line naming what has to be decided.' },
            decision_needed: { type: 'string', description: 'The question, its context and options.' },
            decision: { type: 'string', description: 'The answer; leave out until given.' },
            actions: { ...ENTRY_ACTIONS_SCHEMA, description: `Buttons on the decision in the Q&A editor's Decisions tab: an \`answer\` one writes its label as the decision. ${ENTRY_ACTIONS_SCHEMA.description}` },
        },
    },
} as const;

const STATUS_ENUM = ['not-started', 'in-progress', 'blocked', 'decision-needed', 'failed', 'waiting-for-repeat', 'group', 'completed', 'cancelled'] as const;

/**
 * The release model's keys the general tools take (tom_todo_model 7, utils/todoReleaseModel.ts). The keys other tools
 * own — `group_kind`, `release`, `release_phase`, `change_item`, `processes` — are refused, naming those tools.
 */
const RELEASE_MODEL_SCHEMA = {
    work_analysis: { type: 'string', description: 'How the todo is done (Markdown).' },
    product: { type: 'string', description: 'A product id of the quest.' },
    work_type: { type: 'string', description: 'On a group: the process that runs it, or `none`.' },
    review: { type: 'string', enum: TODO_REVIEW_SETTINGS },
    revisioning_mode: { type: 'string', enum: TODO_REVISIONING_MODES },
    guidelines_text: { type: 'string', description: 'Markdown sent after the aspect guidelines.' },
    origin_correlation_id: { type: 'string' },
    internal_correlation_id: { type: 'string' },
    remind_target: { type: 'string', description: '`<quest>/<run>` a reminder is also sent to as `remind_prompt`.' },
    remind_prompt: { type: 'string' },
    resources: { type: ['array', 'null'], items: { type: 'string' }, description: 'Resource notation: `git://…`, `git-release://…`, `named://…`; older forms are mapped (a `warning`).' },
    phases: { type: ['array', 'null'], items: { type: 'array', items: { type: 'string' } }, description: 'On an ordinary group: lists of member ids.' },
    on_event: {
        type: ['array', 'null'],
        items: {
            type: 'object',
            properties: {
                when: { type: 'string', enum: TODO_EVENT_WHEN }, flow: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' },
                action: { type: 'array', items: { type: 'string', enum: TODO_EVENT_ACTIONS } },
                quest: { type: 'string' }, run: { type: 'string' }, instructions: { type: 'string' },
            },
            additionalProperties: false,
        },
    },
    spec: { type: ['object', 'null'], properties: { form: { type: 'string', enum: TODO_SPEC_FORMS } } },
    body_type: { type: 'string', description: 'The MIME type of `body`.' },
    body: { description: 'Needs `body_type`.' },
} as const;

/** A schema date field: a date, or a timestamp written as the date it names. */
const DATE_SCHEMA = {
    type: 'string',
    description: 'YYYY-MM-DD (a timestamp is written as its date).',
} as const;

/**
 * The Worktracker orchestration fields the todo schema carries (optional
 * strings). Shared by create and update so neither can drop one.
 */
/** A todo's `chat_variables` (vscimpb174). Shared by create and update. */
const CHAT_VARIABLES_SCHEMA = {
    chat_variables: {
        type: 'object',
        description: 'Chat variables set in the todo\'s run while it runs: `values` maps a custom chat variable\'s name to its value (one line); `restore` (default true) puts each back — or removes it when it had none — when the todo\'s iteration ends, false keeps them. The chat variable `todo` holds `<quest>/<id>` while it runs either way. null or {} (update) removes them.',
        properties: {
            values: { type: 'object', additionalProperties: { type: ['string', 'number', 'boolean'] } },
            restore: { type: 'boolean' },
        },
    },
} as const;

const ORCHESTRATION_SCHEMA = {
    execution_role: { type: 'string', description: 'Worktracker: the role that carries it out.' },
    qa_role: { type: 'string', description: 'Worktracker: the role that checks it.' },
    orchestration_role: { type: 'string', description: 'Worktracker: the role orchestrating its bundle.' },
    bundle_id: { type: 'string', description: 'Worktracker: its execution bundle.' },
    role: { type: 'string', description: 'The role the todo runs in: a folder of `_ai/roles/`. A queued prompt for the todo runs as this role, before its queue item\'s, the process step\'s and the chat variable `role`. "" removes it.' },
    profile: { type: 'string', description: 'The Anthropic profile the todo is done with (a profile id): a `<prefix>*` walk, a GROUP or TODO item and the todo panel\'s Send / Queue run every prompt of the todo with it, before the queue item\'s profile and the run\'s default. Set it when the todo needs a stronger or a cheaper model than the run\'s default. A profile this window does not have is a `warning` here (the file is shared) and an error naming the todo when it is queued. "" removes it.' },
    derived_from: { type: 'string', description: 'Worktracker: the todo it was derived from.' },
    feedback_source: { type: 'string', description: 'Worktracker: the feedback that raised it.' },
} as const;

/**
 * A `blocked_until` entry: `<package> >= <x.y.z>` or `<package> > <x.y.z>`, the
 * todo schema's pattern (_ai/schemas/yaml/todo.schema.json), which
 * _bin/check_todo_blocks.py and the queue's unblock read.
 */
export const BLOCKED_UNTIL_PATTERN = '^\\s*[a-z0-9_]+\\s*(>=|>)\\s*\\d+\\.\\d+\\.\\d+\\s*$';

/** `blocked_until`, shared by create and update. */
const BLOCKED_UNTIL_SCHEMA = {
    blocked_until: {
        type: 'array',
        items: { type: 'string', pattern: BLOCKED_UNTIL_PATTERN },
        description: 'Publish conditions, each `<package> >= <x.y.z>` (or `>`), met by pub.dev\'s latest release. [] removes it.',
    },
} as const;

/**
 * Checks `blocked_until` against the schema's pattern; the error to report, or
 * `undefined` when acceptable (absent counts as acceptable). A condition no
 * reader can parse would keep the todo blocked for ever, so it is refused.
 */
/**
 * `blocking` is derived: every write recomputes it from the `blocked_by` of the
 * live todos (utils/todoBlockingSync.ts). A caller that sends it would see its
 * value replaced at once, so it is refused with the field to set instead.
 */
export function validateNoBlocking(record: unknown): string | undefined {
    if (record && typeof record === 'object' && 'part_of' in (record as Record<string, unknown>)) {
        return '`part_of` is derived from the groups\' `comprised_of` and never stored; it cannot be set. '
            + 'To put todo A into group G, add A to `comprised_of` of G (a bare id in the same quest, `<quest>/<id>` across quests).';
    }
    if (record && typeof record === 'object' && 'blocking' in (record as Record<string, unknown>)) {
        return '`blocking` is derived from `blocked_by` and kept in step by every write; it cannot be set. '
            + 'To make todo A block todo B, set `blocked_by` on B (a bare id in the same quest, `<quest>/<id>` across quests).';
    }
    return undefined;
}

/**
 * `last_answer` is the final answer of the queue run that completed the todo,
 * written by the prompt queue (todoLastAnswer.ts) and stripped on archive; it
 * is not set by hand.
 */
export function validateNoLastAnswer(record: unknown): string | undefined {
    if (record && typeof record === 'object' && 'last_answer' in (record as Record<string, unknown>)) {
        return '`last_answer` is written by the prompt queue when a walked todo is completed (the final answer of that run); it cannot be set. '
            + 'Put notes about the result in `notes`.';
    }
    return undefined;
}

/** `filed_by` is written from the call's context when a todo is filed; a caller cannot set it. */
export function validateNoFiledBy(record: unknown): string | undefined {
    if (record && typeof record === 'object' && 'filed_by' in (record as Record<string, unknown>)) {
        return '`filed_by` is written by the todo tools from the call\'s context (quest, run, session, the walk\'s todo, the queue item whose turn filed it, the time) when the todo is filed; it cannot be set.';
    }
    return undefined;
}

/** `estimate`, `claim_hold`, `claim_free`, `leases` and `ordered`, shared by create and update (todo.schema.json's descriptions). */
const EFFORT_AND_CLAIMS_SCHEMA = {
    estimate: {
        type: 'string',
        description: 'The effort estimate as an ISO-8601 duration (e.g. PT2H30M, P1D); used for slot sizing, required for a small todo tagged to a milestone. "" (update) removes it.',
    },
    claim_hold: {
        type: 'boolean',
        description: 'The queue holds this todo\'s claims for its group (`hold: group`) across the following stages of the same walk item, until a `claim_free` todo is completed or the item ends. false (update) removes it.',
    },
    claim_free: {
        type: 'boolean',
        description: 'When this todo is completed, the queue releases everything its group holds. false (update) removes it.',
    },
    leases: {
        type: 'string',
        enum: ['whole-group', 'per-member', ''],
        description: 'A group todo\'s leases: `whole-group` holds every member\'s resources for the whole walk; unset (`per-member`, the default) each member claims its own while it runs, the group itself only what it names. "" (update) removes it.',
    },
    ordered: {
        type: 'boolean',
        description: 'A group todo whose order matters: its walk never runs a later member while an earlier one waits for a lease (the default skips ahead to a member whose resources are free). false (update) removes it.',
    },
} as const;

/** `author`, on create only: who created the todo (not `completed_by`). */
const AUTHOR_SCHEMA = {
    author: { type: 'string', description: 'Who created the todo; recorded when it is written, distinct from `completed_by`. Set on create only.' },
} as const;

/**
 * Why `estimate`, `claim_hold` or `claim_free` cannot be written (the todo panel's save check, todoFormFieldError: an
 * ISO-8601 estimate, boolean flags), or `undefined`. "" and false are allowed: on update they remove the field.
 */
export function validateEffortAndClaims(record: unknown): string | undefined {
    if (!record || typeof record !== 'object') { return undefined; }
    const r = record as Record<string, unknown>;
    const fields: Record<string, unknown> = {};
    for (const key of ['estimate', 'claim_hold', 'claim_free']) { if (key in r) { fields[key] = r[key]; } }
    if ('leases' in r && r.leases !== undefined && r.leases !== null && !['whole-group', 'per-member', ''].includes(String(r.leases))) {
        return `leases: "${String(r.leases)}" — whole-group or per-member ("" removes it)`;
    }
    if ('ordered' in r && r.ordered !== undefined && r.ordered !== null && typeof r.ordered !== 'boolean') { return 'ordered: true or false'; }
    return todoFormFieldError(fields);
}

/** `author` records who created the todo: the update tool does not change it. */
export function validateNoAuthorUpdate(updates: unknown): string | undefined {
    if (updates && typeof updates === 'object' && 'author' in (updates as Record<string, unknown>)) {
        return '`author` records who created the todo and is set on create only; it cannot be updated.';
    }
    return undefined;
}

/**
 * Why an `on_done` cannot be written, or `undefined`: its shape (closed keys,
 * the two actions, `unblock` with `todos`) and, for `unblock`, targets that
 * exist in their quests (archived and deleted included).
 */
export function validateOnDone(deps: QuestTodoToolsDeps, questId: string, onDone: unknown): string | undefined {
    const shape = onDoneShapeError(onDone);
    if (shape || !onDone) { return shape; }
    return onDoneTargetRefusal(onDone as TodoOnDone, questId, (q, id) => !!deps.store.findById(q, id));
}

export function validateBlockedUntil(blockedUntil: unknown): string | undefined {
    if (blockedUntil === undefined) { return undefined; }
    if (!Array.isArray(blockedUntil)) {
        return '`blocked_until` must be a list of conditions such as ["tom_d4rt >= 1.225.0"].';
    }
    const pattern = new RegExp(BLOCKED_UNTIL_PATTERN);
    for (let i = 0; i < blockedUntil.length; i++) {
        const entry: unknown = blockedUntil[i];
        if (typeof entry !== 'string' || !pattern.test(entry)) {
            return `blocked_until[${i}] (${JSON.stringify(entry)}) is not a condition: write \`<package> >= <x.y.z>\` or \`<package> > <x.y.z>\`, e.g. "tom_d4rt >= 1.225.0".`;
        }
    }
    return undefined;
}

/** Why a `repeat` value is not a rule, or undefined (none given, or null: removing it). */
function validateRepeat(repeat: unknown): string | undefined {
    if (repeat === undefined || repeat === null) { return undefined; }
    const why = repeatRuleError(repeat);
    return why ? `repeat: ${why}` : undefined;
}

/** Why a `remind` / `reminders` value is not what the schema allows, or undefined (none given, or null: removing it). */
function validateRemind(todo: { remind?: unknown; reminders?: unknown; next_remind?: unknown; remind_count?: unknown } | undefined): string | undefined {
    if (!todo) { return undefined; }
    if (todo.next_remind !== undefined || todo.remind_count !== undefined) { return '`next_remind` and `remind_count` are kept by the extension: set or change `remind` and it computes them'; }
    if (todo.remind !== undefined && todo.remind !== null) {
        const why = remindRuleError(todo.remind);
        if (why) { return `remind: ${why}`; }
    }
    if (todo.reminders !== undefined && todo.reminders !== null) { return remindersError(todo.reminders) ?? undefined; }
    return undefined;
}

/** `user_action` and the repeat rule, shared by create and update. */
const USER_ACTION_SCHEMA = {
    user_action: {
        type: 'boolean',
        description: "true: the user's to do (a walk passes it; marked 👤). false removes it.",
    },
    repeat: {
        type: ['object', 'null'],
        description: 'A repeated todo\'s rule (marked 🔁): set to `completed`, it goes to `waiting-for-repeat` with `next_repeat` instead, and the Timed Requests list\'s repeated-todo controller moves it back to `not-started` when due; its `due` becomes that day and its `reminders` move with it (ringing again). It does not ring: reminders are `remind` / `reminders` / `due`. `{rule: manual}` (repeated by hand; a walk runs it again), `{rule: after, every, unit: days|weeks|months|years}`, `{rule: daily, every}`, `{rule: weekly, every, weekdays: [mon…sun]}`, `{rule: monthly|yearly, every, day: 1-31|last | nth: 1-5|last + weekday | working_day: first|last}` (yearly adds `month` 1-12); optional `time` HH:MM, `until` YYYY-MM-DD, `count`. null removes it.',
    },
    remind: {
        type: ['object', 'null'],
        description: 'A reminder schedule (marked 🔔): while the todo is open it rings at each moment the rule names, through tomAi_notifyUser (the quest\'s Telegram, else a VS Code message), independent of `repeat`. The rule forms of `repeat` but manual: `{rule: after, every, unit: days|weeks|months|years}` (from the reminder before), `{rule: daily, every}`, `{rule: weekly, every, weekdays: [mon…sun]}`, `{rule: monthly|yearly, every, day: 1-31|last | nth: 1-5|last + weekday | working_day: first|last}` (yearly adds `month` 1-12); optional `time` HH:MM, `until` YYYY-MM-DD, `count` (reminders). The extension keeps `next_remind` and `remind_count`; a new or changed rule starts again from now. Completed, cancelled and waiting-for-repeat todos ring nothing; missed moments ring once. null removes it.',
    },
    reminders: {
        type: ['array', 'null'],
        description: 'One-shot reminders, each ringing once: `{at: "2026-11-20T09:00+01:00"}` (an instant with its offset) or `{before: "PT1H", time: "17:00"}` (an ISO-8601 duration before the `due` date at `time`, the start of the day without one); `snoozed_until` holds it back, `acknowledged` (written when it rang) stops it. A changed `due` lets the `before` ones ring again. Replaces the whole list; null or [] removes it.',
        items: {
            type: 'object',
            properties: {
                at: { type: 'string' }, before: { type: 'string' }, time: { type: 'string' },
                snoozed_until: { type: 'string' }, acknowledged: { type: 'string' },
            },
            additionalProperties: false,
        },
    },
} as const;

/** `on_done`, shared by create and update (todo.schema.json; utils/todoOnDone.ts). */
const ON_DONE_SCHEMA = {
    on_done: {
        type: ['object', 'null'],
        description: 'What happens when the todo is completed. `todos`: the targets (a bare id in this quest, `<quest>/<id>` in another; they must exist). `action`: `unblock` (the targets are set free on completion — `group` for a group todo, else `not-started`, `decision-needed` with an open decision — without looking at their other conditions; a todo that must wait for its conditions names this one in its own `blocked_by` instead) and `notify` (the done notification goes to the quest and run in `filed_by` instead of the run that queued the todo). `instructions`: sent as a prompt, next in the queue of `quest` / `run` (unset: this quest and the run the todo is completed in). `notify_prompt`: the done notification, sent next in the run that queued the todo. `report_to` (`path#section`). For a group, all of it follows when its last member is completed. null removes it.',
        properties: {
            quest: { type: 'string' },
            run: { type: 'string' },
            todos: { type: 'array', items: { type: 'string' } },
            action: { type: 'array', items: { type: 'string', enum: TODO_ON_DONE_ACTIONS } },
            instructions: { type: 'string' },
            finished_prompt: { type: 'string', description: 'Queued in the same run directly after the todo.' },
            notify_prompt: { type: 'string' },
            report_to: { type: 'string' },
        },
        additionalProperties: false,
    },
} as const;

/** The sentence both write tools' descriptions carry about dates and the orchestration fields. */
const DATES_AND_ORCHESTRATION_DOC =
    ' Dates are YYYY-MM-DD (a timestamp is written as its date). `user_action: true`: the user\'s todo (a walk passes it); `blocked_until`: `<package> >= <x.y.z>`. Reminders: `due`, `remind` (a schedule), `reminders` (one-shot).';

// ===========================================================================
// listQuestTodos
// ===========================================================================

export interface ListQuestTodosInput {
    questId: string;
    status?: QuestTodoStatus;
    /** Specific YAML file name, or `"all"` (default) to aggregate across all files in the quest folder. */
    file?: string;
    tags?: string[];
    /** true: only the overdue todos; false: only the others. */
    overdue?: boolean;
}

export async function listQuestTodosImpl(deps: QuestTodoToolsDeps, input: ListQuestTodosInput): Promise<string> {
    try {
        if (!input.questId) {
            return JSON.stringify({ ok: false, error: '`questId` is required.' });
        }
        let items = deps.store.listTodos(input.questId, input.file && input.file !== 'all' ? input.file : undefined);
        // A reference entry is listed through its record, marked with the record's quest (tom_todo_model 7).
        items = items.map((t) => {
            const full = t.ref ? throughPointer(deps, input.questId, t) : undefined;
            if (!full) { return t; }
            return {
                id: t.id, title: full.title, description: full.description, status: full.status, priority: full.priority, tags: full.tags,
                ...(full.due ? { due: full.due } : {}),
                ...(full.product ? { product: full.product } : {}),
                ...(full.group_kind ? { group_kind: full.group_kind } : {}),
                ref: t.ref, ...(full.recordQuest ? { recordQuest: full.recordQuest } : {}),
                ...(full.refFindings ? { refFindings: full.refFindings } : {}),
                sourceFile: t.sourceFile,
            };
        });
        if (input.status) {
            items = items.filter((t) => t.status === input.status);
        }
        if (input.tags && input.tags.length > 0) {
            const tagSet = new Set(input.tags);
            items = items.filter((t) => (t.tags ?? []).some((tag) => tagSet.has(tag)));
        }
        // The overdue state is derived (TD-21): `due` before today, not completed / cancelled.
        const today = todayOf(deps);
        items = items.map((t) => (isTodoOverdue(t, today) ? { ...t, overdue: true } : t));
        if (input.overdue !== undefined) {
            items = items.filter((t) => !!t.overdue === input.overdue);
        }
        // Named from other quests, and where they are queued there (xqref1): derived, never stored.
        const markers = deps.crossQuest?.(input.questId);
        if (markers?.size) { items = items.map((t) => withCrossQuest(t, markers.get(t.id))); }
        return JSON.stringify({ ok: true, questId: input.questId, count: items.length, items }, null, 2);
    } catch (err) {
        return JSON.stringify({ ok: false, error: (err as Error).message });
    }
}

export const LIST_QUEST_TODOS_DESCRIPTION =
    'List **persistent quest todos** (YAML files in `_ai/quests/<questId>/`). ' +
    '**NOT session todos** — those are the per-machine ' +
    '`session-todo.<host>.<quest>.todo.yaml` list; see ' +
    '`tomAi_listSessionTodos`. `file: "all"` (default) aggregates across ' +
    'every `*.todo.yaml` file in the quest folder; pass a specific file name ' +
    '(e.g. `"todos.vscode_extension.todo.yaml"`) to scope to one. **`status`** ' +
    '(`not-started` / `in-progress` / `blocked` / `decision-needed` / `failed` / ' +
    '`completed` / `cancelled`) ' +
    'and **`tags`** (any-match) filter the result; **`overdue: true`** keeps the ' +
    'overdue todos (`due` before today, not completed / cancelled). Response is the **summary** ' +
    'shape (`id`, `title`, `description`, `status`, `priority`, `tags`, `due` and ' +
    '`overdue: true` when it is, `profile`, `chat_variables`, `product` and `group_kind` when set, `cross_quest` when another quest names or queues it, `sourceFile`); a reference entry is listed through its record (`ref`, `recordQuest`, `refFindings`) — call `tomAi_getQuestTodo` for the full record including ' +
    '`scope`, `references`, `dependencies`, `blocked_by`, `notes`, timestamps.';

export const LIST_QUEST_TODOS_TOOL: SharedToolDefinition<ListQuestTodosInput> = {
    name: 'tomAi_listQuestTodos',
    displayName: 'List Quest Todos',
    description: LIST_QUEST_TODOS_DESCRIPTION,
    tags: ['todo', 'quest', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: {
        type: 'object',
        required: ['questId'],
        properties: {
            questId: { type: 'string', description: 'Quest folder name (e.g. `vscode_extension`).' },
            status: { type: 'string', enum: STATUS_ENUM },
            file: { type: 'string', description: '`"all"` (default) or a specific `*.todo.yaml` filename.' },
            tags: { type: 'array', items: { type: 'string' }, description: 'Any-match tag filter.' },
            overdue: { type: 'boolean', description: 'true: only overdue todos (`due` before today, not completed / cancelled); false: only the others.' },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() must be installed by tool-executors.ts"}',
};

// ===========================================================================
// getQuestTodo
// ===========================================================================

export interface GetQuestTodoInput {
    questId: string;
    todoId: string;
}

/** `todo` with its cross-quest marker (xqref1): who names it from another quest and where it is queued there. */
function withCrossQuest<T extends object>(todo: T, marker: CrossQuestMarker | undefined): T {
    if (!marker || (!marker.from.length && !marker.queued.length)) { return todo; }
    // eslint-disable-next-line @typescript-eslint/naming-convention -- a derived key beside `part_of`
    return { ...todo, cross_quest: { from: marker.from, queued: marker.queued, text: crossQuestMarkerText(marker) } };
}

export async function getQuestTodoImpl(deps: QuestTodoToolsDeps, input: GetQuestTodoInput): Promise<string> {
    try {
        if (!input.questId || !input.todoId) {
            return JSON.stringify({ ok: false, error: '`questId` and `todoId` are both required.' });
        }
        const todo = deps.store.findById(input.questId, input.todoId);
        if (!todo) {
            return JSON.stringify({
                ok: false,
                error: `Todo "${input.todoId}" not found in quest "${input.questId}". Use \`tomAi_listQuestTodos\` to see available ids.`,
            });
        }
        const partOf = deps.partOf?.(input.questId, input.todoId) ?? [];
        // A reference entry answers its record's fields, marked with the record's quest (tom_todo_model 7).
        const resolved = throughPointer(deps, input.questId, todo) ?? todo;
        // A todo with a date says whether it is overdue (derived, TD-21).
        const dated = resolved.due ? { ...resolved, overdue: isTodoOverdue(resolved, todayOf(deps)) } : resolved;
        const marked = withCrossQuest(dated, deps.crossQuest?.(input.questId).get(input.todoId));
        // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's key
        return JSON.stringify({ ok: true, todo: partOf.length ? { ...marked, part_of: partOf } : marked }, null, 2);
    } catch (err) {
        return JSON.stringify({ ok: false, error: (err as Error).message });
    }
}

export const GET_QUEST_TODO_DESCRIPTION =
    'Get a single quest todo by id, returning every field on disk — ' +
    '`id`, `title`, `description`, `status`, `priority`, `tags`, `scope` ' +
    '(`project`/`projects`/`module`/`area`/`files`), `references[]`, ' +
    '`dependencies`/`blocked_by`, `blocking` (the todos this one blocks, derived), `comprised_of` (a group todo\'s members, status `group`) and `part_of` (the groups it is a member of, derived), `cross_quest` (derived: other quests naming or queueing it), `decisions[]` (the open questions behind a ' +
    '`decision-needed` status), `on_done` (what happens when it is completed) and `filed_by` (who filed it), `notes`, `created`/`updated`/`completed_date`/' +
    '`completed_by` timestamps, `due` (the target date) with `overdue` (derived: passed and still open) and `due_reminded` (when its one reminder went out), and `sourceFile` (which YAML file holds the ' +
    'item), the release model\'s keys (`processes`, `product`, `release`, `release_phase`, `change_item`, `phases`, `on_event`, `spec`, ...); a reference entry answers its record\'s fields with `ref`, `recordQuest` (the record\'s quest) and `refFindings`. Use this for the full record; `tomAi_listQuestTodos` ' +
    'returns only the summary fields. A missing id answers `{ok: false, error}`.';

export const GET_QUEST_TODO_TOOL: SharedToolDefinition<GetQuestTodoInput> = {
    name: 'tomAi_getQuestTodo',
    displayName: 'Get Quest Todo',
    description: GET_QUEST_TODO_DESCRIPTION,
    tags: ['todo', 'quest', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: {
        type: 'object',
        required: ['questId', 'todoId'],
        properties: {
            questId: { type: 'string' },
            todoId: { type: 'string' },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() must be installed by tool-executors.ts"}',
};

// ===========================================================================
// createQuestTodo
// ===========================================================================

export interface CreateQuestTodoInput {
    questId: string;
    /** Target YAML file. Defaults to `todos.<questId>.todo.yaml` (the persistent file). */
    file?: string;
    todo: {
        id: string;
        description: string;
        status?: QuestTodoStatus;
        title?: string;
        priority?: QuestTodoPriority;
        tags?: string[];
        notes?: string;
        dependencies?: string[];
        scope?: QuestTodoFull['scope'];
        references?: QuestTodoFull['references'];
        blocked_by?: string[];
        comprised_of?: string[];
        blocked_until?: string[];
        decisions?: TodoDecision[];
        /** A date (YYYY-MM-DD); a timestamp is written as the date it names. */
        completed_date?: string;
        completed_by?: string;
        /** The target completion date (YYYY-MM-DD). */
        due?: string;
        execution_role?: string;
        qa_role?: string;
        orchestration_role?: string;
        bundle_id?: string;
        role?: string;
        guidelines?: Record<string, string | string[]> | null;
        profile?: string;
        chat_variables?: TodoChatVariables | null;
        derived_from?: string;
        feedback_source?: string;
        user_action?: boolean;
        repeat?: TodoRepeat | null;
        remind?: TodoRepeat | null;
        reminders?: TodoReminderEntry[] | null;
        on_done?: TodoOnDone | null;
        /** The effort estimate, an ISO-8601 duration. */
        estimate?: string;
        claim_hold?: boolean;
        claim_free?: boolean;
        leases?: 'whole-group' | 'per-member';
        ordered?: boolean;
        /** Who created the todo. */
        author?: string;
    } & Omit<TodoReleaseModelFields, 'resources'> & { resources?: string[] | null };
}

/**
 * The `<stem><number>` of a date-coded todo id, or null when the id is not one.
 *
 * SCD203. Ids in this workspace are conventionally `<baseId>_<datecode>-<what>`
 * — the date code being the four letters `tomAi_generateIdPrefix` derives from
 * the current hour, so that two sessions inventing `vex1` on the same day do
 * not collide. The convention works. What it does NOT do is stop a batch from
 * restarting its numbering: `scc2`..`scc72` were already taken when a later
 * session began again at `scc2`, and every one of those creates was accepted,
 * because the only collision check is on the FULL id and `scc5_aict-…` really
 * is a different id from `scc5_agñd-…`.
 *
 * The file stays valid; the damage is to the `<prefix>*` iteration the user
 * drives work from, which then dispatches two unrelated todos for one request.
 *
 * DELIBERATELY CONSERVATIVE. Measured over the 4 992 ids in this workspace,
 * 3 100 match this shape and 1 892 do not — `doc-yaml-format`, `dgub1`,
 * `add-validation` and friends carry no number, no date code, or neither. An id
 * this cannot parse is passed through unwarned rather than guessed at, because
 * a warning invented from a misread id is worse than the silence it replaces.
 *
 * WHAT IS ALLOWED AFTER THE CODE is anything that is not another code letter.
 * Requiring a `-` would have been the obvious reading and would have covered
 * 1 352 ids instead of 3 100 — the `tcopen172_ahkl_tom_core_server_…` family
 * separates the code from the description with `_`, and is exactly the kind of
 * long-running numbered batch this check is for.
 */
export function questTodoIdStem(id: string): string | null {
    const match = /^([a-z]+)(\d+)_[a-zäñößü]{4}(?![a-zäñößü])/.exec(id);
    return match ? `${match[1]}${match[2]}` : null;
}

/**
 * The warning for a proposed id whose stem is already in use, or null.
 *
 * WARNS, DOES NOT REJECT, and the distinction is the whole design. The two ids
 * are legitimately distinct and a caller may mean exactly what it wrote — one
 * live stem in this workspace carries 22 date codes and is plainly deliberate.
 * The failure was that nobody was TOLD, not that it was allowed, so refusing
 * would break a working practice to fix a reporting gap.
 */
function stemCollisionWarning(
    deps: QuestTodoToolsDeps,
    questId: string,
    proposedId: string,
): string | null {
    const stem = questTodoIdStem(proposedId);
    if (stem === null) { return null; }

    // No `t.id !== proposedId` filter, deliberately. Two things already
    // guarantee the proposed id is not in this list: the exact-id collision
    // check above rejected the call if it were, and this runs BEFORE the
    // create. A filter for a state neither can produce is dead defensive code
    // that reads as though it were load-bearing — and the ordering IS
    // load-bearing, so F-8 pins it rather than leaving it to a comment.
    const sharing = deps.store.listTodos(questId)
        .filter((t) => questTodoIdStem(t.id) === stem)
        .map((t) => t.id)
        .sort();
    if (sharing.length === 0) { return null; }

    // Capped, because the point is that the stem is shared rather than which
    // twenty-two todos share it — and a warning nobody reads to the end is a
    // warning that does not work.
    const shown = sharing.slice(0, 5);
    const rest = sharing.length - shown.length;
    return (
        `The id stem "${stem}" is already in use by ${sharing.length} ` +
        `${sharing.length === 1 ? 'todo' : 'todos'} in quest "${questId}" under a ` +
        `different date code: ${shown.join(', ')}` +
        `${rest > 0 ? ` (+${rest} more)` : ''}. ` +
        `The todo was created — the ids are genuinely distinct. But a ` +
        `\`${stem}*\` iteration now matches ${sharing.length + 1} todos, so if ` +
        `this was a batch restarting its numbering rather than a deliberate ` +
        `reuse, renumber it before dispatching work by prefix.`
    );
}

// ---------------------------------------------------------------------------
// References: one accepted shape (SCE243)
// ---------------------------------------------------------------------------

const REFERENCE_KEYS = ['type', 'path', 'url', 'description', 'lines'] as const;
const REFERENCE_ANCHORS = ['path', 'url', 'description'] as const;

/**
 * The item schema of `references`, mirroring `todo.schema.json`
 * (`$defs/reference`): an object with at least one of path / url /
 * description, optional type and lines, all strings, nothing else.
 */
const REFERENCE_SCHEMA = {
    type: 'object',
    properties: {
        type: { type: 'string', description: 'e.g. file, url, doc.' },
        path: { type: 'string', description: 'Workspace-relative path.' },
        url: { type: 'string' },
        description: { type: 'string' },
        lines: { type: 'string', description: "e.g. '45-60'." },
    },
    additionalProperties: false,
    anyOf: REFERENCE_ANCHORS.map((key) => ({ required: [key] })),
};

/**
 * Checks `references` against the schema's one shape and returns the error to
 * report, or `undefined` when it is acceptable (absent counts as acceptable).
 *
 * Why reject rather than coerce: a bare string could be a path, a URL or a
 * note, and storing it under the wrong key writes a wrong record. The caller
 * knows which it meant, so the message names the object form to send. Strings
 * already on disk stay readable (`nodeToTodo` reads them as `{path}`); only
 * new writes through the tools are held to the schema.
 */
export function validateTodoReferences(references: unknown): string | undefined {
    if (references === undefined) { return undefined; }
    if (!Array.isArray(references)) {
        return '`references` must be a list of objects such as {"path": "doc/a.md"}, '
            + `not ${references === null ? 'null' : typeof references}.`;
    }
    for (let i = 0; i < references.length; i++) {
        const ref: unknown = references[i];
        const at = `references[${i}]`;
        if (typeof ref === 'string') {
            const quoted = JSON.stringify(ref);
            return `${at} is a string (${quoted}). A reference is an object: `
                + `{"path": ${quoted}} for a workspace file, {"url": "…"} for a link, or `
                + `{"description": "…"} for a note, optionally with "type" and "lines". `
                + 'Bare strings are rejected.';
        }
        if (ref === null) { return `${at} is null; a reference is an object such as {"path": "doc/a.md"}.`; }
        if (Array.isArray(ref)) { return `${at} is a list; a reference is an object such as {"path": "doc/a.md"}.`; }
        if (typeof ref !== 'object') {
            return `${at} is a ${typeof ref}; a reference is an object such as {"path": "doc/a.md"}.`;
        }
        const record = ref as Record<string, unknown>;
        for (const key of Object.keys(record)) {
            if (!(REFERENCE_KEYS as readonly string[]).includes(key)) {
                return `${at} has an unknown key "${key}"; allowed: ${REFERENCE_KEYS.join(', ')}.`;
            }
            if (typeof record[key] !== 'string') {
                return `${at}.${key} must be a string.`;
            }
        }
        if (!REFERENCE_ANCHORS.some((key) => typeof record[key] === 'string' && record[key] !== '')) {
            return `${at} needs at least one of ${REFERENCE_ANCHORS.join(', ')}.`;
        }
    }
    return undefined;
}

/**
 * A todo's `profile` this window's configuration does not have (vscimpb174): a warning, not a refusal — the todo
 * file is shared across machines; queuing the todo here refuses it, naming the todo.
 */
function unknownProfileWarning(deps: QuestTodoToolsDeps, profile: string | undefined): string | undefined {
    if (!profile || !deps.profileExists || deps.profileExists(profile)) { return undefined; }
    return `This window's configuration has no Anthropic profile "${profile}": the todo is stored with it, but queuing it here is refused until the profile exists (or the todo names another).`;
}

/** The resources written in the notation instead of the older forms given. */
function mappedResourcesWarning(mapped: string[] | undefined): string | undefined {
    return mapped?.length ? `Resources in an older form were written in the resource notation: ${mapped.join('; ')}.` : undefined;
}

/** The scope's project names the quest's listing does not have, or has more than once (01a_cex8): a warning. */
async function scopeProjectsCheckWarning(deps: QuestTodoToolsDeps, questId: string, scope: unknown): Promise<string | undefined> {
    if (!deps.questProjects || scopeProjectNames(scope as TodoScopeProjects).length === 0) { return undefined; }
    let listing: { root: string; projects: readonly WorkspaceProject[] } | undefined;
    try { listing = await deps.questProjects(questId); } catch { return undefined; }
    return listing ? scopeProjectsWarning(scope as TodoScopeProjects, listing.projects, listing.root) : undefined;
}

/** Two warnings in one (either may be missing). */
function joinWarnings(a: string | null | undefined, b: string | undefined): string | undefined {
    return [a, b].filter(Boolean).join(' ') || undefined;
}

/**
 * Why tomAi_createQuestTodo would refuse `input`, or undefined when it would
 * create the todo: the required fields, the fields a caller may not set, the
 * shapes of references / blocked_until / repeat / on_done, the id rule of the
 * todo schema (`deps.idRefusal`) and an id the quest already has. Nothing is
 * written — also what a suggested todo is checked with (tomAi_suggestTodo, tomAi_answerUser, the Suggested todos
 * tab). `anyFreeId`: the id is checked against the schema's rule only, not against the quest's ids — a suggestion's
 * id is chosen again when it is added.
 */
export function createQuestTodoProblem(deps: QuestTodoToolsDeps, input: CreateQuestTodoInput, opts: { anyFreeId?: boolean } = {}): string | undefined {
    if (!input.questId) { return '`questId` is required.'; }
    if (!input.todo?.id) {
        return '`todo.id` is required — there are NO auto-id rules for quest todos. Pick a stable lowercase id like `add-auth-flow`.';
    }
    if (input.todo.ref !== undefined) { return pointerCreateProblem(deps, input); }
    if (!input.todo?.description) { return '`todo.description` is required.'; }
    const releaseModel = releaseModelWriteRefusal(input.todo) ?? releaseModelShapeError(input.todo) ?? normaliseTodoResources(input.todo.resources).error;
    if (releaseModel) { return releaseModel; }
    const shapeError = retiredScopeProjectError(input.todo.scope) ?? validateNoBlocking(input.todo) ?? validateNoLastAnswer(input.todo) ?? validateNoFiledBy(input.todo) ?? validateEffortAndClaims(input.todo) ?? validateTodoReferences(input.todo.references) ?? decisionActionsError(input.todo.decisions) ?? validateBlockedUntil(input.todo.blocked_until) ?? validateRepeat(input.todo.repeat) ?? validateRemind(input.todo as never) ?? roleRefusal(input.todo.role, deps.rolesDir?.()) ?? guidelinesRefusal(input.todo.guidelines, deps.aspectSections, guidelinesHolderOf(input.todo as never)) ?? todoProfileShapeError(input.todo.profile) ?? todoChatVariablesError(input.todo.chat_variables) ?? validateOnDone(deps, input.questId, input.todo.on_done);
    if (shapeError) { return shapeError; }
    const idRefused = deps.idRefusal?.(String(input.todo.id));
    if (idRefused) { return idRefused; }
    if (!opts.anyFreeId && deps.store.findById(input.questId, input.todo.id)) {
        return `Todo "${input.todo.id}" already exists in quest "${input.questId}". Pick a different id, or use \`tomAi_updateQuestTodo\` to modify it.`;
    }
    return undefined;
}

/**
 * Why a reference entry `{id, ref}` cannot be created: other keys, a malformed `ref`, an id other than the record's,
 * a record that does not exist or is itself a reference entry, an id the quest already has.
 */
function pointerCreateProblem(deps: QuestTodoToolsDeps, input: CreateQuestTodoInput): string | undefined {
    const why = pointerRefusal(input.todo as unknown as Record<string, unknown>);
    if (why) { return why; }
    const ref = parsePointerRef(input.todo.ref)!;
    if (ref.quest === input.questId) { return `A reference entry stands for a todo of another quest; ${String(input.todo.ref)} is in this one.`; }
    const record = deps.store.findById(ref.quest, ref.id);
    if (!record) { return `The record ${String(input.todo.ref)} does not exist: a reference entry names a todo that is there.`; }
    if (record.ref) { return `${String(input.todo.ref)} is itself a reference entry (to ${record.ref}): a reference entry names a record.`; }
    if (deps.store.findById(input.questId, input.todo.id)) {
        return `Todo "${input.todo.id}" already exists in quest "${input.questId}".`;
    }
    return undefined;
}

/** The guideline warnings of a todo just written; a failure to compute them is no failure of the write. */
function safeGuidelineWarnings(deps: QuestTodoToolsDeps, questId: string, todoId: string): string[] {
    try { return deps.guidelineWarnings?.(questId, todoId) ?? []; } catch { return []; }
}

export async function createQuestTodoImpl(deps: QuestTodoToolsDeps, input: CreateQuestTodoInput): Promise<string> {
    try {
        const problem = createQuestTodoProblem(deps, input);
        if (problem) { return JSON.stringify({ ok: false, error: problem }); }
        if (input.todo.ref !== undefined) {
            const created = deps.store.create(input.questId, { id: input.todo.id, ref: input.todo.ref } as QuestTodoFull, input.file);
            deps.onMutate?.();
            return JSON.stringify({ ok: true, todo: created });
        }
        // SCD203: computed BEFORE the create, so the proposed id is not in
        // the list it is being compared against.
        const resources = normaliseTodoResources(input.todo.resources);
        const warning = joinWarnings(
            joinWarnings(joinWarnings(stemCollisionWarning(deps, input.questId, input.todo.id), unknownProfileWarning(deps, input.todo.profile)), mappedResourcesWarning(resources.mapped)),
            await scopeProjectsCheckWarning(deps, input.questId, input.todo.scope),
        );
        const { guidelines, chat_variables: chatVariables, resources: _given, ...todo } = input.todo;
        const choices = normalizeAspectChoices(guidelines);
        const vars = normalizeTodoChatVariables(chatVariables);
        const created = deps.store.create(input.questId, {
            ...todo,
            ...(resources.resources ? { resources: resources.resources } : {}),
            ...(choices ? { guidelines: choices } : {}),
            ...(vars ? { chat_variables: vars } : {}),
            status: input.todo.status ?? 'not-started',
        }, input.file);
        deps.onMutate?.();
        const guidelineWarnings = choices ? safeGuidelineWarnings(deps, input.questId, input.todo.id) : [];
        return JSON.stringify({ ok: true, todo: created, ...(warning ? { warning } : {}), ...(guidelineWarnings.length ? { guidelineWarnings } : {}) });
    } catch (err) {
        return JSON.stringify({ ok: false, error: (err as Error).message });
    }
}

export const CREATE_QUEST_TODO_DESCRIPTION =
    'Create a quest todo in a `*.todo.yaml` (default `todos.<questId>.todo.yaml`). You pick `todo.id` (`<baseId>_<tomAi_generateIdPrefix>-<description>`); an id the todo schema\'s id pattern refuses (named in the error) or an existing id is refused, a reused id stem is only warned about (`warning`: renumber before a `<prefix>*` walk). **List the open questions in `decisions`** (`summary`, `decision_needed`) **and set `status: "decision-needed"`** (an open decision files it so anyway). `references` entries are objects (`{path}`, `{url}` or `{description}`); a bare string is rejected. `on_done`: what happens when it is completed (unblock sets its targets free then; targets of another quest are written `<quest>/<id>` and must exist; the instructions go to `quest` / `run`). `filed_by` is written from the call\'s context, never by you. `ok: true` is verified: the file is re-read and every field checked. Release model keys and refusals: doc/llm_tools.md; `{id, ref}` alone: a reference entry.' + DATES_AND_ORCHESTRATION_DOC;

export const CREATE_QUEST_TODO_TOOL: SharedToolDefinition<CreateQuestTodoInput> = {
    name: 'tomAi_createQuestTodo',
    displayName: 'Create Quest Todo',
    description: CREATE_QUEST_TODO_DESCRIPTION,
    tags: ['todo', 'quest', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['questId', 'todo'],
        properties: {
            questId: { type: 'string' },
            file: { type: 'string', description: 'Target `*.todo.yaml` filename. Default: `todos.<questId>.todo.yaml`.' },
            todo: {
                type: 'object',
                required: ['id', 'description'],
                properties: {
                    id: { type: 'string', description: 'Model-chosen stable id. Lowercase, hyphen-separated by convention.' },
                    ref: { type: 'string', description: 'With `id` alone: a reference entry to `<quest>/<id>` (its record).' },
                    description: { type: 'string' },
                    status: { type: 'string', enum: STATUS_ENUM, description: 'Default `not-started`. Use `decision-needed` when `decisions` are unanswered.' },
                    title: { type: 'string' },
                    priority: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] },
                    tags: { type: 'array', items: { type: 'string' } },
                    notes: { type: 'string' },
                    dependencies: { type: 'array', items: { type: 'string' } },
                    blocked_by: { type: 'array', items: { type: 'string' } },
                    comprised_of: { type: 'array', items: { type: 'string' }, description: 'On a group todo (status `group`): its members, ids in this quest or `<quest>/<id>`. The group completes by itself once every member is completed or cancelled, and returns to `group` when one is reopened. Each member\'s `part_of` is derived; it cannot be set.' },
                    decisions: DECISIONS_SCHEMA,
                    references: { type: 'array', items: REFERENCE_SCHEMA },
                    completed_date: DATE_SCHEMA,
                    due: { ...DATE_SCHEMA, description: 'The target completion date (YYYY-MM-DD). Past it, the todo is overdue while open; on it, the user gets one reminder. "" (update) removes it; another date re-arms the reminder.' },
                    completed_by: { type: 'string' },
                    ...ORCHESTRATION_SCHEMA,
                    ...EFFORT_AND_CLAIMS_SCHEMA,
                    ...AUTHOR_SCHEMA,
                    ...USER_ACTION_SCHEMA,
                    ...BLOCKED_UNTIL_SCHEMA,
                    ...ON_DONE_SCHEMA,
                    ...GUIDELINES_SCHEMA,
                    ...CHAT_VARIABLES_SCHEMA,
                    ...RELEASE_MODEL_SCHEMA,
                },
            },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() must be installed by tool-executors.ts"}',
};

// ===========================================================================
// updateQuestTodo
// ===========================================================================

export interface UpdateQuestTodoInput {
    questId: string;
    todoId: string;
    updates: {
        title?: string;
        description?: string;
        status?: QuestTodoStatus;
        priority?: QuestTodoPriority;
        tags?: string[];
        notes?: string;
        completed_date?: string;
        completed_by?: string;
        /** The target completion date (YYYY-MM-DD); "" removes it. */
        due?: string;
        dependencies?: string[];
        blocked_by?: string[];
        comprised_of?: string[];
        blocked_until?: string[];
        decisions?: TodoDecision[];
        /** Replaces the list; each entry an object (see `validateTodoReferences`). */
        references?: QuestTodoFull['references'];
        /** Replaces the scope as a whole; its project names are checked against the quest's listing (a warning). */
        scope?: QuestTodoFull['scope'];
        execution_role?: string;
        qa_role?: string;
        orchestration_role?: string;
        bundle_id?: string;
        role?: string;
        guidelines?: Record<string, string | string[]> | null;
        profile?: string;
        chat_variables?: TodoChatVariables | null;
        derived_from?: string;
        feedback_source?: string;
        /** The effort estimate, an ISO-8601 duration; "" removes it. */
        estimate?: string;
        /** false removes it. */
        claim_hold?: boolean;
        /** false removes it. */
        claim_free?: boolean;
        /** "" removes it. */
        leases?: 'whole-group' | 'per-member' | '';
        /** false removes it. */
        ordered?: boolean;
        user_action?: boolean;
        repeat?: TodoRepeat | null;
        remind?: TodoRepeat | null;
        reminders?: TodoReminderEntry[] | null;
        /** Replaces the block as a whole; null removes it. */
        on_done?: TodoOnDone | null;
    } & Omit<TodoReleaseModelFields, 'resources'> & { resources?: string[] | null };
}

// ---------------------------------------------------------------------------
/** The open members of a group's `comprised_of` through the store (groupopen1): neither completed nor cancelled. */
function openMembersVia(store: QuestTodoStoreAccess, questId: string, members: readonly string[]): Array<{ id: string; status?: string }> {
    return members.flatMap((ref) => {
        const slash = ref.indexOf('/');
        const [quest, id] = slash > 0 ? [ref.slice(0, slash), ref.slice(slash + 1)] : [questId, ref];
        let status: string | undefined;
        try { status = store.findById(quest, id)?.status; } catch { status = undefined; }
        return memberDone(status) ? [] : [{ id: ref, ...(status ? { status } : {}) }];
    });
}

// Replacement warnings (SCE248)
// ---------------------------------------------------------------------------

/** Text fields whose replacement can silently destroy prose worth keeping. */
const WATCHED_TEXT_FIELDS = ['notes', 'description'] as const;

/** Previous text up to this length is quoted in full, so it can be restored at once. */
const FULL_QUOTE_LIMIT = 1500;

/**
 * Warns when an update throws most of a text field away.
 *
 * Every field `tomAi_updateQuestTodo` is given replaces the stored value, so
 * an update meant to add a status line, if sent as just that line, deletes
 * everything else in `notes`. That happened once and destroyed a todo's own
 * operating instructions, noticed only because the todo was executed next.
 * The write itself is exactly what was asked for, so no read-back can catch
 * it; the response can. A warning rather than a refusal: a deliberate rewrite
 * is legitimate. Fires when the new text keeps less than half the previous
 * length (clearing included). Git holds older versions; the warning quotes the
 * old text so the caller can restore it without going there.
 */
export function replacementWarning(
    before: Partial<Record<(typeof WATCHED_TEXT_FIELDS)[number], unknown>> | undefined,
    updates: Partial<Record<string, unknown>>,
): string | undefined {
    const parts: string[] = [];
    for (const field of WATCHED_TEXT_FIELDS) {
        if (updates[field] === undefined) { continue; }
        const previous = typeof before?.[field] === 'string' ? (before[field] as string) : '';
        const next = typeof updates[field] === 'string' ? (updates[field] as string) : '';
        if (previous.length === 0 || next.length >= previous.length / 2) { continue; }
        const quote = previous.length <= FULL_QUOTE_LIMIT
            ? `The previous text, in full: ${JSON.stringify(previous)}`
            : `The previous text began: ${JSON.stringify(previous.slice(0, 300))}… (${previous.length} characters; `
                + 'git history of the todo file holds all of it).';
        parts.push(
            `\`${field}\` was replaced, not appended: ${previous.length} → ${next.length} characters. ${quote}`,
        );
    }
    if (parts.length === 0) { return undefined; }
    return `${parts.join(' ')} The update was applied as sent. If the old text should have stayed, `
        + 'send it back now. To add to a field rather than replace it, read the todo with '
        + 'tomAi_getQuestTodo and send the old text plus the new.';
}

export async function updateQuestTodoImpl(deps: QuestTodoToolsDeps, input: UpdateQuestTodoInput): Promise<string> {
    try {
        if (!input.questId || !input.todoId) {
            return JSON.stringify({ ok: false, error: '`questId` and `todoId` are both required.' });
        }
        // Checked before anything is written: a rejected update applies none
        // of its fields.
        const referencesError = retiredScopeProjectError(input.updates?.scope) ?? validateNoBlocking(input.updates) ?? validateNoLastAnswer(input.updates) ?? validateNoFiledBy(input.updates) ?? validateNoAuthorUpdate(input.updates) ?? validateEffortAndClaims(input.updates) ?? validateTodoReferences(input.updates?.references) ?? decisionActionsError(input.updates?.decisions) ?? validateBlockedUntil(input.updates?.blocked_until) ?? validateRepeat(input.updates?.repeat) ?? validateRemind(input.updates as never) ?? roleRefusal(input.updates?.role, deps.rolesDir?.()) ?? guidelinesRefusal(input.updates?.guidelines, deps.aspectSections, guidelinesHolderOf({ ...(deps.store.findById(input.questId, input.todoId) ?? {}), ...(input.updates ?? {}) } as never)) ?? todoProfileShapeError(input.updates?.profile) ?? todoChatVariablesError(input.updates?.chat_variables) ?? validateOnDone(deps, input.questId, input.updates?.on_done);
        if (referencesError) {
            return JSON.stringify({ ok: false, error: referencesError });
        }
        const releaseModel = releaseModelWriteRefusal(input.updates) ?? releaseModelShapeError(input.updates) ?? normaliseTodoResources(input.updates?.resources).error;
        if (releaseModel) { return JSON.stringify({ ok: false, error: releaseModel }); }
        // Read before writing: the warning compares against what is replaced.
        const before = deps.store.findById(input.questId, input.todoId);
        // A group set completed while members are open (groupopen1): written, with a warning naming them.
        const groupWarning = input.updates?.status === 'completed' && before && before.status !== 'completed' && Array.isArray(before.comprised_of) && before.comprised_of.length
            ? groupCompletionWarning(input.todoId, openMembersVia(deps.store, input.questId, before.comprised_of))
            : undefined;
        // A reference entry holds only `id` and `ref`: its fields are written into its record.
        if (before?.ref) { return JSON.stringify({ ok: false, error: pointerWriteRefusal(input.questId, input.todoId, before.ref) }); }
        // A release todo's members and phases are its release phase todos: only the release-todo tools write them.
        if ((before as { group_kind?: unknown } | undefined)?.group_kind === 'release') {
            const owned = (['phases', 'comprised_of'] as const).filter((k) => input.updates && Object.prototype.hasOwnProperty.call(input.updates, k));
            if (owned.length) {
                return JSON.stringify({ ok: false, error: `A release todo's ${owned.join(' and ')} — its release phase todos — are written by the release-todo tools (${RELEASE_TODO_TOOLS}), not by the general todo tools.` });
            }
        }
        const resources = input.updates?.resources === undefined ? {} : normaliseTodoResources(input.updates.resources);
        // `guidelines` null or {} removes them (an empty map is what the writer deletes).
        const { guidelines, chat_variables: chatVariables, resources: _given, ...rest } = input.updates ?? {};
        const updates = {
            ...rest,
            // null removes them: the writer deletes a null key.
            ...(input.updates?.resources !== undefined ? { resources: (input.updates.resources === null ? null : resources.resources) as string[] | undefined } : {}),
            ...(guidelines !== undefined ? { guidelines: normalizeAspectChoices(guidelines) ?? {} } : {}),
            // null or {} removes them (vscimpb174): the writer deletes what normalizes to nothing.
            ...(chatVariables !== undefined ? { chat_variables: normalizeTodoChatVariables(chatVariables) ?? ({} as TodoChatVariables) } : {}),
        };
        const updated = deps.store.update(input.questId, input.todoId, updates);
        if (!updated) {
            return JSON.stringify({
                ok: false,
                error: `Todo "${input.todoId}" not found in quest "${input.questId}". Use \`tomAi_listQuestTodos\` to see available ids.`,
            });
        }
        deps.onMutate?.();
        const warning = joinWarnings(joinWarnings(
            joinWarnings(joinWarnings(replacementWarning(before, input.updates ?? {}), unknownProfileWarning(deps, input.updates?.profile)), mappedResourcesWarning(resources.mapped)),
            input.updates?.scope ? await scopeProjectsCheckWarning(deps, input.questId, input.updates.scope) : undefined,
        ), groupWarning);
        const guidelineWarnings = input.updates?.guidelines ? safeGuidelineWarnings(deps, input.questId, input.todoId) : [];
        return JSON.stringify({ ok: true, todo: updated, ...(warning ? { warning } : {}), ...(guidelineWarnings.length ? { guidelineWarnings } : {}) });
    } catch (err) {
        return JSON.stringify({ ok: false, error: (err as Error).message });
    }
}

export const UPDATE_QUEST_TODO_DESCRIPTION =
    'Update fields of a quest todo. **Every field you pass REPLACES the stored value as a whole; nothing is merged or appended**: `notes` and `description` are overwritten, never appended to (send the old text plus the new); `tags`, `dependencies`, `blocked_by`, `blocked_until`, `references` and `decisions` replace the whole list; `scope` replaces the whole object, and so does `on_done`; an empty string or empty list removes the field. Fields you do not pass are kept. `blocking`, `last_answer` and `filed_by` cannot be set. `references` entries are objects; a bare string is rejected. Answers in `decisions[].decision` never change the status: a `decision-needed` todo leaves it only with an explicit `status`. A replacement keeping less than half of a `notes` / `description` text answers a `warning` quoting it. `status: completed` without `completed_date` writes the date of today, unless it has one. Release model keys and refusals: doc/llm_tools.md; a reference entry is refused.' + DATES_AND_ORCHESTRATION_DOC;

export const UPDATE_QUEST_TODO_TOOL: SharedToolDefinition<UpdateQuestTodoInput> = {
    name: 'tomAi_updateQuestTodo',
    displayName: 'Update Quest Todo',
    description: UPDATE_QUEST_TODO_DESCRIPTION,
    tags: ['todo', 'quest', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['questId', 'todoId', 'updates'],
        properties: {
            questId: { type: 'string' },
            todoId: { type: 'string' },
            updates: {
                type: 'object',
                properties: {
                    title: { type: 'string' },
                    description: { type: 'string' },
                    status: { type: 'string', enum: STATUS_ENUM },
                    priority: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] },
                    tags: { type: 'array', items: { type: 'string' } },
                    notes: { type: 'string' },
                    decisions: DECISIONS_SCHEMA,
                    completed_date: DATE_SCHEMA,
                    due: { ...DATE_SCHEMA, description: 'The target completion date (YYYY-MM-DD). Past it, the todo is overdue while open; on it, the user gets one reminder. "" (update) removes it; another date re-arms the reminder.' },
                    completed_by: { type: 'string' },
                    dependencies: { type: 'array', items: { type: 'string' } },
                    blocked_by: { type: 'array', items: { type: 'string' } },
                    comprised_of: { type: 'array', items: { type: 'string' }, description: 'On a group todo (status `group`): its members, ids in this quest or `<quest>/<id>`. The group completes by itself once every member is completed or cancelled, and returns to `group` when one is reopened. Each member\'s `part_of` is derived; it cannot be set.' },
                    references: { type: 'array', items: REFERENCE_SCHEMA },
                    ...ORCHESTRATION_SCHEMA,
                    ...EFFORT_AND_CLAIMS_SCHEMA,
                    ...USER_ACTION_SCHEMA,
                    ...BLOCKED_UNTIL_SCHEMA,
                    ...ON_DONE_SCHEMA,
                    ...GUIDELINES_SCHEMA,
                    ...CHAT_VARIABLES_SCHEMA,
                    ...RELEASE_MODEL_SCHEMA,
                },
            },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() must be installed by tool-executors.ts"}',
};

// ===========================================================================
// moveQuestTodo — within-quest only
// ===========================================================================

export interface MoveQuestTodoInput {
    questId: string;
    todoId: string;
    /** Target `*.todo.yaml` filename within the same quest folder. */
    targetFile: string;
}

export async function moveQuestTodoImpl(deps: QuestTodoToolsDeps, input: MoveQuestTodoInput): Promise<string> {
    try {
        if (!input.questId || !input.todoId || !input.targetFile) {
            return JSON.stringify({ ok: false, error: '`questId`, `todoId`, and `targetFile` are all required.' });
        }
        if (input.targetFile.includes('/') || input.targetFile.includes('\\')) {
            return JSON.stringify({
                ok: false,
                error: '`targetFile` must be a bare filename (no slashes). Cross-quest moves are NOT supported — delete from the source quest and re-create in the target quest instead.',
            });
        }
        const moved = deps.store.move(input.questId, input.todoId, input.targetFile);
        if (!moved) {
            return JSON.stringify({
                ok: false,
                error: `Todo "${input.todoId}" not found in quest "${input.questId}". Use \`tomAi_listQuestTodos\` to see available ids.`,
            });
        }
        deps.onMutate?.();
        return JSON.stringify({ ok: true, todo: moved });
    } catch (err) {
        return JSON.stringify({ ok: false, error: (err as Error).message });
    }
}

export const MOVE_QUEST_TODO_DESCRIPTION =
    'Move a todo from one `*.todo.yaml` file to another **within the same ' +
    'quest folder**. `targetFile` must be a bare filename (no slashes); ' +
    'cross-quest moves are NOT supported — use `tomAi_deleteQuestTodo` on ' +
    'the source and `tomAi_createQuestTodo` on the target if you need to ' +
    'move between quests. YAML formatting and unknown fields are preserved ' +
    'across the move (the impl rewrites both files in a single pass).';

export const MOVE_QUEST_TODO_TOOL: SharedToolDefinition<MoveQuestTodoInput> = {
    name: 'tomAi_moveQuestTodo',
    displayName: 'Move Quest Todo',
    description: MOVE_QUEST_TODO_DESCRIPTION,
    tags: ['todo', 'quest', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['questId', 'todoId', 'targetFile'],
        properties: {
            questId: { type: 'string' },
            todoId: { type: 'string' },
            targetFile: { type: 'string', description: 'Bare filename, e.g. `todos.vscode_extension.todo.yaml`. No slashes.' },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() must be installed by tool-executors.ts"}',
};

// ===========================================================================
// deleteQuestTodo
// ===========================================================================

export interface DeleteQuestTodoInput {
    questId: string;
    todoId: string;
    /** Optional source-file hint to skip the file scan when the model knows where the todo lives. */
    sourceFile?: string;
}

export async function deleteQuestTodoImpl(deps: QuestTodoToolsDeps, input: DeleteQuestTodoInput): Promise<string> {
    try {
        if (!input.questId || !input.todoId) {
            return JSON.stringify({ ok: false, error: '`questId` and `todoId` are both required.' });
        }
        const ok = deps.store.delete(input.questId, input.todoId, input.sourceFile);
        if (!ok) {
            return JSON.stringify({
                ok: false,
                error: `Todo "${input.todoId}" not found in quest "${input.questId}". Use \`tomAi_listQuestTodos\` to see available ids.`,
            });
        }
        deps.onMutate?.();
        return JSON.stringify({ ok: true, deletedId: input.todoId, questId: input.questId });
    } catch (err) {
        return JSON.stringify({ ok: false, error: (err as Error).message });
    }
}

export const DELETE_QUEST_TODO_DESCRIPTION =
    'HARD-remove a quest todo by id — the todo is erased from the YAML ' +
    'file and is NOT recoverable. **Prefer `tomAi_deleteQuestTodos` ' +
    '(plural)**, which MOVES todos to the `-deleted` sibling file instead, ' +
    'keeping them recoverable (and `tomAi_archiveQuestTodos` for completed ' +
    'todos). Optional `sourceFile` hint skips the file-by-file scan when ' +
    'you already know which YAML file holds it (performance only — ' +
    'correctness is the same either way). YAML formatting in the file is ' +
    'preserved across the delete. Missing id returns `{ok: false, error: ' +
    '"..."}` rather than throwing. To mark a todo "completed" without ' +
    'removing it, use `tomAi_updateQuestTodo` with `status: completed`.';

export const DELETE_QUEST_TODO_TOOL: SharedToolDefinition<DeleteQuestTodoInput> = {
    name: 'tomAi_deleteQuestTodo',
    displayName: 'Delete Quest Todo',
    description: DELETE_QUEST_TODO_DESCRIPTION,
    tags: ['todo', 'quest', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['questId', 'todoId'],
        properties: {
            questId: { type: 'string' },
            todoId: { type: 'string' },
            sourceFile: { type: 'string', description: 'Optional source-file hint (relative to quest folder).' },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() must be installed by tool-executors.ts"}',
};

// ===========================================================================
// archiveQuestTodos / deleteQuestTodos — TRA05 move-to-sibling tools
// ===========================================================================

/**
 * Result summary of a TRA01 move operation, as surfaced by the archive/
 * delete tools. Mirrors `TodoMoveResult` from `utils/todoArchive.ts`.
 */
export interface TodoFileMoveSummary {
    moved: string[];
    /**
     * Subset of `moved` whose id was already in the target and was reconciled
     * in place. Optional so a caller that predates the field still type-checks.
     */
    replaced?: string[];
    skipped: Array<{ id: string; reason: string }>;
    /** Target sibling file ('' when the operation was refused). */
    targetFile: string;
    /** Set when the whole operation was refused (terminal/missing source). */
    error?: string;
}

/**
 * Narrow dep over the TRA01 archive/delete operations, keyed by
 * (questId, bare file name). The live bridge resolves the quest folder
 * path and calls `questTodoManager.archiveTodos` etc.
 */
export interface QuestTodoArchiveAccess {
    archiveTodos(questId: string, file: string, todoIds: string[]): TodoFileMoveSummary;
    deleteTodos(questId: string, file: string, todoIds: string[]): TodoFileMoveSummary;
    archiveAllCompleted(questId: string, file: string): TodoFileMoveSummary;
    deleteAllCancelled(questId: string, file: string): TodoFileMoveSummary;
}

export interface QuestTodoArchiveToolsDeps {
    archive: QuestTodoArchiveAccess;
    onMutate?(): void;
}

/** Default persistent todo file for a quest. */
function defaultQuestTodoFile(questId: string): string {
    return `todos.${questId}.todo.yaml`;
}

/**
 * Shared input validation for the two move tools. Returns an error
 * string, or the resolved bare file name on success.
 */
function resolveMoveInput(
    input: { questId: string; file?: string; todoIds?: string[] },
    allFlag: boolean | undefined,
    allFlagName: string,
): { error: string } | { file: string; bulk: boolean } {
    if (!input.questId) {
        return { error: '`questId` is required.' };
    }
    const file = input.file ?? defaultQuestTodoFile(input.questId);
    if (file.includes('/') || file.includes('\\')) {
        return { error: '`file` must be a bare `*.todo.yaml` filename inside the quest folder (no slashes).' };
    }
    const hasIds = Array.isArray(input.todoIds) && input.todoIds.length > 0;
    if (hasIds && allFlag) {
        return { error: `Pass either \`todoIds\` or \`${allFlagName}: true\`, not both.` };
    }
    if (!hasIds && !allFlag) {
        return { error: `Nothing to do — pass \`todoIds\` (non-empty) or \`${allFlagName}: true\`.` };
    }
    return { file, bulk: !hasIds };
}

function moveResultJson(
    input: { questId: string; todoIds?: string[] },
    file: string,
    result: TodoFileMoveSummary,
): string {
    if (result.error) {
        return JSON.stringify({ ok: false, error: result.error, questId: input.questId, file, skipped: result.skipped });
    }
    return JSON.stringify({
        ok: true,
        questId: input.questId,
        file,
        targetFile: result.targetFile,
        movedCount: result.moved.length,
        moved: result.moved,
        // Only surfaced when non-empty: a replacement means the target already
        // held the id, which is worth reporting but is not the normal case.
        ...(result.replaced?.length ? { replaced: result.replaced } : {}),
        skipped: result.skipped,
    }, null, 2);
}

export interface ArchiveQuestTodosInput {
    questId: string;
    /** Bare `*.todo.yaml` filename. Defaults to `todos.<questId>.todo.yaml`. */
    file?: string;
    /** Explicit ids to archive (each must be status=completed). */
    todoIds?: string[];
    /** Archive every completed todo in the file instead of explicit ids. */
    allCompleted?: boolean;
}

export async function archiveQuestTodosImpl(
    deps: QuestTodoArchiveToolsDeps,
    input: ArchiveQuestTodosInput,
): Promise<string> {
    try {
        const resolved = resolveMoveInput(input, input.allCompleted, 'allCompleted');
        if ('error' in resolved) {
            return JSON.stringify({ ok: false, error: resolved.error });
        }
        const result = resolved.bulk
            ? deps.archive.archiveAllCompleted(input.questId, resolved.file)
            : deps.archive.archiveTodos(input.questId, resolved.file, input.todoIds!);
        if (!result.error && result.moved.length > 0) { deps.onMutate?.(); }
        return moveResultJson(input, resolved.file, result);
    } catch (err) {
        return JSON.stringify({ ok: false, error: (err as Error).message });
    }
}

export const ARCHIVE_QUEST_TODOS_DESCRIPTION =
    'Archive **completed** quest todos by MOVING them from a `*.todo.yaml` ' +
    'file to its `-archived` sibling (first dot-segment suffixed, e.g. ' +
    '`todos.myquest.todo.yaml` → `todos-archived.myquest.todo.yaml`), ' +
    'stamping each with `archived: <date>`; one without `completed_date` gets its `updated` date (else today). Only `status: completed` todos ' +
    'are eligible — others are skipped per-id with a reason (use ' +
    '`tomAi_deleteQuestTodos` for non-completed todos). Pass EITHER ' +
    '`todoIds` (explicit) OR `allCompleted: true` (bulk over the file). ' +
    '`file` defaults to the persistent `todos.<questId>.todo.yaml`. A source ' +
    'file that is itself an `-archived`/`-deleted` sibling is refused ' +
    '(terminal files). Safe to repeat: an id already in the target is ' +
    'replaced in place, never duplicated. Returns `{ok, targetFile, moved[], ' +
    'skipped[]}`, plus `replaced[]` when the target already held some ids.';

export const ARCHIVE_QUEST_TODOS_TOOL: SharedToolDefinition<ArchiveQuestTodosInput> = {
    name: 'tomAi_archiveQuestTodos',
    displayName: 'Archive Quest Todos',
    description: ARCHIVE_QUEST_TODOS_DESCRIPTION,
    tags: ['todo', 'quest', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['questId'],
        properties: {
            questId: { type: 'string', description: 'Quest folder name (e.g. `vscode_extension`).' },
            file: { type: 'string', description: 'Bare `*.todo.yaml` filename. Default: `todos.<questId>.todo.yaml`.' },
            todoIds: { type: 'array', items: { type: 'string' }, description: 'Explicit ids to archive (status must be `completed`).' },
            allCompleted: { type: 'boolean', description: 'Archive every completed todo in the file. Mutually exclusive with `todoIds`.' },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() must be installed by tool-executors.ts"}',
};

export interface DeleteQuestTodosInput {
    questId: string;
    /** Bare `*.todo.yaml` filename. Defaults to `todos.<questId>.todo.yaml`. */
    file?: string;
    /** Explicit ids to delete (each must be NON-completed). */
    todoIds?: string[];
    /** Delete every cancelled todo in the file instead of explicit ids. */
    allCancelled?: boolean;
}

export async function deleteQuestTodosImpl(
    deps: QuestTodoArchiveToolsDeps,
    input: DeleteQuestTodosInput,
): Promise<string> {
    try {
        const resolved = resolveMoveInput(input, input.allCancelled, 'allCancelled');
        if ('error' in resolved) {
            return JSON.stringify({ ok: false, error: resolved.error });
        }
        const result = resolved.bulk
            ? deps.archive.deleteAllCancelled(input.questId, resolved.file)
            : deps.archive.deleteTodos(input.questId, resolved.file, input.todoIds!);
        if (!result.error && result.moved.length > 0) { deps.onMutate?.(); }
        return moveResultJson(input, resolved.file, result);
    } catch (err) {
        return JSON.stringify({ ok: false, error: (err as Error).message });
    }
}

export const DELETE_QUEST_TODOS_DESCRIPTION =
    'Delete quest todos RECOVERABLY by MOVING them from a `*.todo.yaml` ' +
    'file to its `-deleted` sibling (first dot-segment suffixed, e.g. ' +
    '`todos.myquest.todo.yaml` → `todos-deleted.myquest.todo.yaml`), ' +
    'stamping each with `deleted: <date>`. Only NON-completed todos are ' +
    'eligible — completed todos can only be archived (use ' +
    '`tomAi_archiveQuestTodos`); they are skipped per-id with a reason. ' +
    'Pass EITHER `todoIds` (explicit) OR `allCancelled: true` (bulk move of ' +
    'every `status: cancelled` todo). `file` defaults to the persistent ' +
    '`todos.<questId>.todo.yaml`. A source file that is itself an ' +
    '`-archived`/`-deleted` sibling is refused (terminal files). Prefer ' +
    'this over `tomAi_deleteQuestTodo` (hard-remove) — the moved todo stays ' +
    'recoverable. Safe to repeat: an id already in the target is replaced in ' +
    'place, never duplicated. Returns `{ok, targetFile, moved[], skipped[]}`, ' +
    'plus `replaced[]` when the target already held some ids.';

export const DELETE_QUEST_TODOS_TOOL: SharedToolDefinition<DeleteQuestTodosInput> = {
    name: 'tomAi_deleteQuestTodos',
    displayName: 'Delete Quest Todos (to file)',
    description: DELETE_QUEST_TODOS_DESCRIPTION,
    tags: ['todo', 'quest', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['questId'],
        properties: {
            questId: { type: 'string', description: 'Quest folder name (e.g. `vscode_extension`).' },
            file: { type: 'string', description: 'Bare `*.todo.yaml` filename. Default: `todos.<questId>.todo.yaml`.' },
            todoIds: { type: 'array', items: { type: 'string' }, description: 'Explicit ids to delete (status must NOT be `completed`).' },
            allCancelled: { type: 'boolean', description: 'Delete every cancelled todo in the file. Mutually exclusive with `todoIds`.' },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() must be installed by tool-executors.ts"}',
};

// ===========================================================================
// Master list
// ===========================================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const QUEST_TODO_TOOLS: SharedToolDefinition<any>[] = [
    LIST_QUEST_TODOS_TOOL,
    GET_QUEST_TODO_TOOL,
    CREATE_QUEST_TODO_TOOL,
    UPDATE_QUEST_TODO_TOOL,
    MOVE_QUEST_TODO_TOOL,
    DELETE_QUEST_TODO_TOOL,
    ARCHIVE_QUEST_TODOS_TOOL,
    DELETE_QUEST_TODOS_TOOL,
];

// ===========================================================================
// `tomAi_moveToProduct` (release_cycles 01b_rcy4)
// ===========================================================================

export interface MoveToProductInput {
    questId: string;
    todoIds: string[];
    /** A product id of the quest, or `""` for the quest itself (the `product` key removed). */
    product: string;
}

/** What `tomAi_moveToProduct` reads beside the todo store. */
export interface MoveToProductDeps {
    /** The product ids of a quest's record. */
    questProducts(questId: string): string[];
    /** Whether a release (`<product>@<version>`) of the quest is in work (its release todo open, its process not completed). */
    releaseInWork(questId: string, release: string): boolean;
}

/** A group kind whose todos move with their product, never on their own. */
const PRODUCT_FIXED_KINDS = new Set(['release', 'release_phase', 'candidates', 'change_set']);

/**
 * Why a todo may not move to another product, or undefined: a reference entry (the record's quest decides), a todo
 * of a release todo's tree, a candidates group or a change-set group (`productFixed`), a change item whose release
 * is in work (`releaseInWork`) or only planned (the release planning tools take it out of the change set first).
 */
export function moveToProductRefusal(deps: QuestTodoToolsDeps & MoveToProductDeps, questId: string, todo: QuestTodoFull): { code: string; reason: string } | undefined {
    if (todo.ref) { return { code: 'pointerEntry', reason: `${todo.id} is a reference entry to ${todo.ref}: its record's quest decides its product (tomAi_moveToProduct there).` }; }
    if (todo.group_kind && PRODUCT_FIXED_KINDS.has(todo.group_kind)) {
        return { code: 'productFixed', reason: `${todo.id} is a ${todo.group_kind} group: it moves with its product (tomAi_moveProduct).` };
    }
    if (todo.release || todo.release_phase) { return { code: 'productFixed', reason: `${todo.id} belongs to the release ${todo.release ?? todo.release_phase}: it moves with its product.` }; }
    // A member (at any depth) of a release todo's tree, a candidates or a change-set group.
    const seen = new Set<string>();
    const queue = [...(deps.partOf?.(questId, todo.id) ?? [])];
    while (queue.length) {
        const id = queue.shift()!;
        if (seen.has(id) || id.includes('/')) { continue; }
        seen.add(id);
        const group = deps.store.findById(questId, id);
        if (group?.group_kind && PRODUCT_FIXED_KINDS.has(group.group_kind)) {
            return { code: 'productFixed', reason: `${todo.id} is in the ${group.group_kind} group ${group.id}: it moves with its product.` };
        }
        queue.push(...(deps.partOf?.(questId, id) ?? []));
    }
    if (todo.change_item) {
        const release = todo.change_item.split('#')[0];
        if (deps.releaseInWork(questId, release)) {
            return { code: 'releaseInWork', reason: `${todo.id} is the change item ${todo.change_item}, and the release ${release} is in work.` };
        }
        return { code: 'changeItemPlanned', reason: `${todo.id} is the change item ${todo.change_item} of the planned release ${release}: take it out of the change set with the release planning tools first.` };
    }
    return undefined;
}

export async function moveToProductImpl(deps: QuestTodoToolsDeps & MoveToProductDeps, input: MoveToProductInput): Promise<string> {
    try {
        if (!input.questId) { return JSON.stringify({ ok: false, error: '`questId` is required.' }); }
        const ids = Array.isArray(input.todoIds) ? input.todoIds.filter((id) => typeof id === 'string' && id.trim()) : [];
        if (!ids.length) { return JSON.stringify({ ok: false, error: '`todoIds` must name at least one todo.' }); }
        const product = typeof input.product === 'string' ? input.product.trim() : '';
        if (product && !deps.questProducts(input.questId).includes(product)) {
            const known = deps.questProducts(input.questId);
            return JSON.stringify({ ok: false, code: 'unknownProduct', error: `Quest ${input.questId} has no product "${product}"${known.length ? ` (its products: ${known.join(', ')})` : ' (it has no products)'}.` });
        }
        const moved: string[] = [];
        const unchanged: string[] = [];
        const refused: Array<{ id: string; code: string; reason: string }> = [];
        for (const id of ids) {
            const todo = deps.store.findById(input.questId, id);
            if (!todo) { refused.push({ id, code: 'unknownTodo', reason: `No todo "${id}" in quest ${input.questId}.` }); continue; }
            if ((todo.product ?? '') === product) { unchanged.push(id); continue; }
            const why = moveToProductRefusal(deps, input.questId, todo);
            if (why) { refused.push({ id, ...why }); continue; }
            // null removes the key: the todo is the quest's own again.
            const updated = deps.store.update(input.questId, id, { product: (product || null) as unknown as string });
            if (updated) { moved.push(id); } else { refused.push({ id, code: 'unknownTodo', reason: `"${id}" could not be written.` }); }
        }
        if (moved.length) { deps.onMutate?.(); }
        return JSON.stringify({
            ok: refused.length === 0,
            product: product ? `${product}@${input.questId}` : `${input.questId} (the quest itself)`,
            moved,
            ...(unchanged.length ? { unchanged } : {}),
            ...(refused.length ? { refused } : {}),
        });
    } catch (err) {
        return JSON.stringify({ ok: false, error: (err as Error).message });
    }
}

export const MOVE_TO_PRODUCT_DESCRIPTION =
    'Set or clear the `product` of todos of one quest: `product` a product id of the quest (tomAi_listProducts), or "" for the ' +
    'quest itself (the key removed). Nothing changes file, so ids and references stay valid. Refused per todo, the others ' +
    'still moved: `unknownTodo`; a reference entry (`pointerEntry`: its record\'s quest decides); a release todo, a release ' +
    'phase, a candidates group or any todo inside one (`productFixed`: they move with their product, tomAi_moveProduct); a ' +
    'change item whose release is in work (`releaseInWork`) or only planned (`changeItemPlanned`: the release planning tools ' +
    'take it out of the change set first). An unknown product refuses the call (`unknownProduct`). Answers `{ok, product, ' +
    'moved, unchanged?, refused?}`.';

export const MOVE_TO_PRODUCT_TOOL_DEF: SharedToolDefinition<MoveToProductInput> = {
    name: 'tomAi_moveToProduct',
    displayName: 'Move Todos to Product',
    description: MOVE_TO_PRODUCT_DESCRIPTION,
    tags: ['todo', 'quest', 'products', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['questId', 'todoIds', 'product'],
        properties: {
            questId: { type: 'string', description: 'The quest the todos are in.' },
            todoIds: { type: 'array', items: { type: 'string' }, description: 'The todos to move.' },
            product: { type: 'string', description: 'A product id of the quest, or "" for the quest itself.' },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() must be installed by chat-enhancement-tools.ts"}',
};
