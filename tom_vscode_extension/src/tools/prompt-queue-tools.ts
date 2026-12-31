/**
 * Prompt-queue tools — 14 tools that manipulate the Prompt Queue
 * (prompts sent through `AnthropicHandler`).
 *
 * Carved out of `chat-enhancement-tools.ts` for coverage entry #18.
 *
 * ## Conceptual model
 *
 * A queue **item** has three layers of prompts that fire in order:
 *
 *   1. **Pre-prompts** — sent before the main prompt, in order. Each
 *      waits for the prior answer before the next fires.
 *   2. **Main prompt** — the original text in its template.
 *   3. **Follow-ups** — sent after each answer to the main prompt, in
 *      sequence. The queue manager auto-advances through follow-ups.
 *
 * Items live in one of these states (the **status enum**):
 *
 *   - `staged`   — created with `deferSend: true`, not yet ready
 *   - `pending`  — ready to dispatch
 *   - `sending`  — currently in flight
 *   - `sent`     — completed (success path)
 *   - `error`    — failed (rate limit, transport error, etc.)
 *   - `interrupted` — cancelled on purpose (interrupt for continuation);
 *     resent when auto-send is re-armed
 *
 * Every stage routes through `AnthropicHandler.sendMessage` with a
 * profile + configuration resolved at the item or per-stage level.
 * Approval mode is forced to `never` (the queue is unattended).
 *
 * ## Sending
 *
 * **`tomAi_sendQueuedPrompt`** is the one way an agent sends an item: it
 * hands the item to the manager's run loop, which waits for the answer,
 * sends the next follow-up, etc., chaining all the way through the item's
 * stages.
 *
 * The canonical model-side workflow is:
 *
 *   1. `tomAi_addQueueItem` with `deferSend: true` (default) to stage
 *      the main prompt.
 *   2. `tomAi_addQueueFollowUp` 0…N times to append follow-ups.
 *   3. `tomAi_sendQueuedPrompt` to start the lifecycle (manager
 *      handles all the chaining + answer waiting).
 *
 * `tomAi_resendQueueItem` is the recovery
 * tool for rate-limited/interrupted dispatches (re-runs the LAST
 * dispatched stage without touching repetition counters).
 */

import { DEFAULT_RUN } from '../utils/processRuns';
import { walkStageLabel, type WalkStageRun } from '../utils/groupWalkStages';
import { liveQueueWarning } from '../services/manualQueueGuard';
import { controlLabel, controlText, validateQueueControl, type QueueControl } from '../utils/queueControlItems';
import { deriveQueueItemKind } from '../utils/queueItemKind';
import type { WorkTypePinCheck } from '../services/workTypeStart';
import { WORK_TYPE_NONE } from '../utils/workType';
import { choiceOfArgument, choiceOfPin, queuedUnitOf, type ProcessChoice, type ProcessChoiceRefusal, type QueuedUnit } from '../utils/queueProcessChoice';
import { parseQueuedProcess, type ProcessHold, type ProcessProgress, type QueuedProcess } from '../utils/processItem';
import type { QueuedBy } from '../utils/queuedBy';
import { memberMarkerText, type GroupMemberView } from '../utils/groupItemSelection';
import type { TodoQueueItemSpec } from '../utils/todoQueueItems';
import { todoIdPatternOf } from '../utils/todoQueueMarks';
import { SharedToolDefinition } from './shared-tool-registry';
import { todoPrefixPatternError } from '../utils/queueStep3Utils';
import { parseSessionSpec } from '../utils/sessionSpecs';
import { roleRefusal } from '../utils/roleNames';
import { GUIDELINES_SCHEMA, guidelinesRefusal, type AspectSectionsReader } from './aspect-guideline-tools';
import { normalizeAspectChoices } from '../utils/aspectChoices';

// ===========================================================================
// Shared shapes
// ===========================================================================

export type QueueStatus = 'staged' | 'pending' | 'sending' | 'sent' | 'error' | 'decision-needed' | 'todo-blocked' | 'interrupted' | 'chat' | 'chat-sent';
/** The one transport. */
export type QueueTransport = 'anthropic';

export interface PrePromptSpec {
    text: string;
    template?: string;
    repeatCount?: number | string;
    transport?: QueueTransport;
    anthropicProfileId?: string;
    anthropicConfigId?: string;
}

export interface FollowUpSpec {
    originalText: string;
    template?: string;
    repeatCount?: number | string;
    transport?: QueueTransport;
    anthropicProfileId?: string;
    anthropicConfigId?: string;
}

export interface FollowUpItem extends FollowUpSpec {
    id: string;
}

export interface QueueItemSnapshot {
    id: string;
    status: QueueStatus;
    /** A control item (vscimpb187; utils/queueControlItems.ts): its kind and target, or its notify text. */
    control?: QueueControl;
    /** A process-move marker: the control item of kind `process-move`. */
    processMove?: unknown;
    /** What the item holds (utils/queueItemKind.ts): todo, group, prefix, iteration, chat or prompt. */
    itemKind?: string;
    /** A GROUP item's members checked and unchecked by hand (utils/groupItemSelection.ts). */
    groupSelection?: { checked: string[]; unchecked: string[] };
    /** The todos it runs: a todo id, `<prefix>*`, or several separated by commas. */
    todoIdPattern?: string;
    /** Who queued it (utils/queuedBy.ts): where a todo it completes sends its done notification. */
    queuedBy?: QueuedBy;
    /** A process item (04_cex4, utils/processItem.ts): the process and the todo it runs on. */
    process?: QueuedProcess;
    /** What a process item has done: status, prompts per level, the answer in flight. */
    processProgress?: ProcessProgress;
    /** Why a process item is held. */
    processHold?: ProcessHold;
    /** A step's child: the process item whose prompt queued it. */
    processChild?: { item: string; position: string };
    /** A process item: where its process stands (`Work › Review`, `finished`, `not started`). */
    processPosition?: string;
    /** The work type pin (05_cex3): a process id or `none`. */
    workType?: string;
    /** How the process of a queued todo, group or walk was chosen (02b_rcy4). */
    processChoice?: string;
    /** What the item's start did with its work type: a process, `none` or `skipped`. */
    workTypeApplied?: string;
    /** Until the item starts: `work type: X (source)` (utils/workTypeItems.ts itemWorkTypeLine). */
    workTypeLine?: string;
    /** "Let the next item go first" armed: yields after its running iteration (vscimpb60e). */
    yieldAfterIteration?: boolean;
    /** A sending walk: the profile its running iteration uses because its todo names one (vscimpb174). */
    iterationProfile?: string;
    /** A walk's own stages (walkstages1): the group start, finished prompts, group end, a review — and the one in flight. */
    walkStageRuns?: ReadonlyArray<Pick<WalkStageRun, 'kind' | 'todo' | 'answeredAt'>>;
    walkStageActive?: number;
    /** An item of the informed session default@quest-keeper (02_cex4): read-in, compaction, reseed, what-changed, heartbeat. */
    keeperKind?: string;
    /** Why it waits before it is sent (the send gate: the informed session's read-in, what-changed prompts, compaction). */
    sendGate?: string;
    type?: string;
    originalText: string;
    template?: string;
    createdAt: number;
    sentAt?: number;
    repeatCount?: number | string;
    repeatPrefix?: string;
    repeatSuffix?: string;
    templateRepeatCount?: number | string;
    followUpIndex?: number;
    followUps?: FollowUpItem[];
    prePrompts?: PrePromptSpec[];
    transport?: QueueTransport;
    anthropicProfileId?: string;
    anthropicConfigId?: string;
    /** The named Agent SDK session the item runs in (unset: the queue default). */
    session?: string;
    /** How the session is created when missing at dispatch (the item's session was given as a spec). */
    sessionCreate?: { basedOn?: string; mode?: string; profile?: string };
    /** The role the item runs as (a folder of `_ai/roles/`); unset: none of its own. */
    role?: string;
    /** The item's guideline choices (gsel4). */
    guidelines?: Record<string, string | string[]>;
    /** The process run of the quest the item belongs to (`default` for the quest's own position). */
    run?: string;
    answerText?: string;
    lastDispatched?: string;
    /** Why the last send did not complete (rate limit, quota, overload, …), as the queue records it. */
    warning?: { kind: string; message: string; at?: string };
    /** Why the item is in `error` (a failed send, or a `prefix*` walk with nothing to walk over). */
    error?: string;
    /** The stage stopped for a too-low credit balance (src/utils/outOfBudget.ts): which profile, where, when. */
    outOfBudget?: { profileId: string; profileName?: string; session: string; message: string; at: string; suggestedProfileId?: string };
    /** The stage stopped for a rejected subscription limit (rmcfollow9): which profile, which limit, when it resets. */
    subscriptionLimit?: { profileId: string; profileName?: string; session: string; message: string; at: string; limitType: string; resetsAt?: string; resetLabel: string; suggestedProfileId?: string };
    /** A parked (`waiting`) item: the profile whose limit parked it. */
    waitingProfileId?: string;
    /** Its later stages run on another profile (set by Continue on profile). */
    budgetFallback?: { fromProfileId: string; toProfileId: string; session?: string };
    /** Queued right after the item when it is finished (src/utils/doneNotification.ts). */
    doneNotificationPrompt?: string;
    doneNotificationDisabled?: boolean;
    /** A process item: a process step's work; its walk's todos send one what-changed prompt at its end (vscimpb97, DP-202). */
    processItem?: boolean;
    /** The quest the done notification is posted to; unset: this quest. */
    doneNotificationQuest?: string;
    /** The process run it is queued in; unset: the item's run here, `default` in another quest. */
    doneNotificationRun?: string;
    /** Where a done notification for another quest was posted, and whether it waits there for a window. */
    doneNotificationPosted?: { quest: string; run: string; file: string; waiting: boolean; at: string };
    /** On a done-notification item: the item it reports on. */
    notificationOf?: string;
    /** On an item another quest's window sent: its sender. */
    from?: { quest: string; windowId: string; host: string; sentAt: string };
    /** While its turn waits in tomAi_waitFor (utils/waitFor.ts): reason, details, since, until. */
    waitingFor?: { reason: string; details?: string; since: string; until: string };
}

/**
 * Every field of {@link QueueItemSnapshot}, in one list. The live access
 * (chat-enhancement-tools.ts) copies a queue item through
 * {@link projectQueueItem}; a field missing here once made tomAi_listQueue
 * answer `session: null` for items that had one. The check below fails the
 * build when a field is added to the interface but not to this list.
 */
export const QUEUE_ITEM_SNAPSHOT_FIELDS = [
    'id', 'status', 'type', 'originalText', 'template',
    'createdAt', 'sentAt',
    'repeatCount', 'repeatPrefix', 'repeatSuffix', 'templateRepeatCount', 'followUpIndex',
    'followUps', 'prePrompts', 'transport', 'anthropicProfileId', 'anthropicConfigId', 'session', 'sessionCreate', 'role', 'guidelines', 'run',
    'answerText', 'lastDispatched', 'warning', 'error', 'outOfBudget', 'subscriptionLimit', 'waitingProfileId', 'budgetFallback', 'doneNotificationPrompt', 'doneNotificationDisabled', 'doneNotificationQuest', 'doneNotificationRun', 'doneNotificationPosted', 'notificationOf', 'from', 'todoIdPattern',
    'queuedBy', 'yieldAfterIteration', 'waitingFor', 'processItem', 'itemKind', 'groupSelection', 'iterationProfile', 'control', 'processMove',
    'keeperKind', 'sendGate', 'process', 'processProgress', 'processHold', 'processChild', 'processPosition',
    'workType', 'workTypeApplied', 'workTypeLine', 'processChoice', 'walkStageRuns', 'walkStageActive',
] as const satisfies readonly (keyof QueueItemSnapshot)[];

type UnprojectedSnapshotField = Exclude<keyof QueueItemSnapshot, (typeof QUEUE_ITEM_SNAPSHOT_FIELDS)[number]>;
/** Compile-time: `never` unless every field of QueueItemSnapshot is in QUEUE_ITEM_SNAPSHOT_FIELDS. */
export const SNAPSHOT_FIELDS_COMPLETE: [UnprojectedSnapshotField] extends [never] ? true : UnprojectedSnapshotField = true;

/** A queue item as the queue tools see it: every snapshot field copied, `originalText` never undefined. */
export function projectQueueItem(item: object): QueueItemSnapshot {
    const source = item as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const field of QUEUE_ITEM_SNAPSHOT_FIELDS) { out[field] = source[field]; }
    out.originalText = source.originalText || '';
    return out as unknown as QueueItemSnapshot;
}

// ===========================================================================
// Enqueue input — composite that drives addQueueItem
// ===========================================================================

export interface EnqueueInput {
    originalText: string;
    /** The work type pin (05_cex3): a process id or `none`, checked by the caller. */
    workType?: string;
    /** How the process of a queued todo, group or walk was chosen (02b_rcy4). */
    processChoice?: ProcessChoice;
    /** A process item (04_cex4): the process and its todo; refused in the `default` lane and when it does not fit. */
    process?: QueuedProcess;
    /** A control item (vscimpb187): checked by validateQueueControl. */
    control?: QueueControl;
    todoIdPattern?: string;
    allowDuplicateTodo?: boolean;
    template?: string;
    position?: number;
    deferSend?: boolean;
    /**
     * The status the item starts in. The manager's default is `pending` — the
     * queue sends it when its turn comes — and `deferSend` only skips the
     * immediate send, so a caller that means "staged" says so here.
     */
    initialStatus?: 'staged' | 'pending';
    repeatCount?: number | string;
    repeatPrefix?: string;
    repeatSuffix?: string;
    templateRepeatCount?: number | string;
    backgroundWaitLimitMinutes?: number;
    walkContinuations?: number;
    transport?: QueueTransport;
    anthropicProfileId?: string;
    anthropicConfigId?: string;
    /** A session name or a spec `{name, basedOn?, mode?, profile?, contributesToTrailAndMemory?}`. */
    session?: QueueSessionInput;
    /** The role the item runs as (a folder of `_ai/roles/`). */
    role?: string;
    /** The item's guideline choices (gsel4; checked by the caller). */
    guidelines?: Record<string, string | string[]>;
    /** The process run the item belongs to; default the window's current run. */
    run?: string;
    prePrompts?: PrePromptSpec[];
    followUps?: FollowUpSpec[];
    doneNotificationPrompt?: string;
    /** The quest the done notification is posted to; unset: this quest. */
    doneNotificationQuest?: string;
    /** The process run the done notification is queued in. */
    doneNotificationRun?: string;
    /** A process item: a process step's own work; its walk's todos send one what-changed prompt at its end (vscimpb97, DP-202). */
    processItem?: boolean;
    /** Who queued it: the calling agent's quest, run and session (utils/queuedBy.ts). */
    queuedBy?: QueuedBy;
}

/** A queue item's session as a tool takes it: a name, or how to create it when missing. */
export type QueueSessionInput = string | { name: string; basedOn?: string; mode?: string; profile?: string };

// ===========================================================================
// Narrow PromptQueueAccess dep
// ===========================================================================

export interface PromptQueueAccess {
    /** Snapshot of `queue.items`, in queue order. */
    items(): QueueItemSnapshot[];
    /** The window's run's auto-send. */
    autoSendEnabled(): boolean;
    pendingCount(): number;
    /**
     * The queue settings per run (vscimpb60a): those of `run` (default: the
     * window's run) and every run's auto-send. Unset: not reported.
     */
    runSettings?(run?: string): { run: string; settings: Record<string, unknown>; runs: Array<{ run: string; autoSend: boolean }> };

    getById(id: string): QueueItemSnapshot | undefined;

    enqueue(input: EnqueueInput): Promise<QueueItemSnapshot>;
    /** The calling agent's quest, run and session (recorded as the item's `queuedBy`); unset: not recorded. */
    callerQueuedBy?(): QueuedBy | undefined;
    /** The quest's process runs (`tomAi_addQueueItem {run}` must name one); unset: not checked. */
    runs?(): string[];
    /** Whether `quest` exists (`_ai/quests/<quest>/`); for a done notification posted to another quest. */
    questExists?(quest: string): boolean;
    /** Whether `quest` has the process run `run` (`default` always). */
    questRunExists?(quest: string, run: string): boolean;
    /** This window's quest. */
    currentQuest?(): string;
    /**
     * A TODO / GROUP item for todo `id` of this window's quest (vscimpb127): its
     * walk value and id pattern, or why not; and its default text (the walk
     * prompt). Unset: `todo` / `group` are refused.
     */
    todoQueueItem?(kind: 'todo' | 'group', id: string): { spec: TodoQueueItemSpec; text: string };
    /**
     * A work type pin checked against the item it goes on (05_cex3, services/workTypeStart.ts checkWorkTypePin): the
     * value to store, or why not; an agent's pin of a TODO / GROUP item that differs from the effective one goes to the
     * user's picker. Unset: `workType` is refused.
     */
    checkWorkTypePin?(item: { repeatCount?: number | string; run?: string; prePrompts?: readonly unknown[]; followUps?: readonly unknown[] }, pin: string): Promise<WorkTypePinCheck>;
    /** Set or clear ('') a staged or pending item's pin (and its process choice); false when the item cannot change. */
    updateItemWorkType?(id: string, pin: string, choice?: ProcessChoice): boolean;
    /** Why `process` may not run `unit` in lane `run` (02b_rcy4: input, a release lane's lock, another lane); undefined: it may. */
    processChoiceRefusal?(unit: QueuedUnit, run: string, process: string): ProcessChoiceRefusal | undefined;
    /** This window's run (the lane an item without `run` goes to). */
    windowRun?(): string;
    remove(id: string): void;
    setStatus(id: string, status: 'staged' | 'pending'): boolean;

    updateText(id: string, text: string): Promise<void>;
    updateItemTemplate(id: string, opts: { template?: string }): Promise<void>;
    /** A GROUP item's members with their markers (vscimpb129); undefined for another item. Unset: not shown. */
    groupMembers?(id: string): GroupMemberView[] | undefined;
    /** Check exactly these members of a GROUP item (vscimpb129); false when refused. Unset: not offered. */
    setGroupSelection?(id: string, change: { checked: readonly string[] }): boolean;
    /** Move a staged or pending item to another run of the quest, its session renamed to it (queuerun1); unset: not offered. */
    moveItemToRun?(id: string, run: string): { ok: true; moved: boolean } | { ok: false; reason: string };
    /** "Let the next item go first" (vscimpb60e); unset: not offered. */
    letNextGoFirst?(id: string): { ok: true; mode: 'moved' | 'armed' | 'cancelled'; behind?: string } | { ok: false; reason: string };
    updateItemRepetition(id: string, opts: {
        repeatCount?: number | string;
        repeatPrefix?: string;
        repeatSuffix?: string;
        templateRepeatCount?: number | string;
        backgroundWaitLimitMinutes?: number;
        walkContinuations?: number;
    }): void;
    updateItemTransport(id: string, opts: {
        transport?: QueueTransport;
        anthropicProfileId?: string;
        anthropicConfigId?: string;
    }): void;
    /**
     * Set an item's session — a name or a spec ('' = the queue default); false when the item cannot
     * change. Throws when the item's profile cannot continue the session's conversation.
     */
    updateItemSession?(id: string, session: QueueSessionInput): boolean;
    /** Set the role a staged or pending item runs as ('' = none of its own); false when the item cannot change. */
    updateItemRole?(id: string, role: string): boolean;
    /** The roles folder (`_ai/roles/`) a role is checked against; undefined: only its form is checked. */
    rolesDir?(): string | undefined;
    /** Set the guideline choices of a staged or pending item (undefined = none); false when the item cannot change (gsel4). */
    updateItemGuidelines?(id: string, guidelines: Record<string, string | string[]> | undefined): boolean;
    /** The guideline aspects `guidelines` are checked against; undefined: only their form is checked. */
    aspectSections?: AspectSectionsReader;
    /** Alternatives of one aspect that meet in an item's effective choices (07_cex5; both texts are sent); unset: not checked. */
    guidelineWarnings?(itemId: string): string[];
    /** Set an item's done-notification prompt and / or switch it off ('' removes it); false when the item is finished. */
    updateItemDoneNotification?(id: string, patch: { prompt?: string; disabled?: boolean; quest?: string; run?: string }): boolean;

    addPrePrompt(id: string, text: string, template: string | undefined, opts?: {
        transport?: QueueTransport;
        anthropicProfileId?: string;
        anthropicConfigId?: string;
    }): boolean;
    updatePrePrompt(id: string, index: number, opts: Partial<PrePromptSpec>): boolean;
    removePrePrompt(id: string, index: number): boolean;

    addFollowUpPrompt(id: string, opts: Omit<FollowUpSpec, 'repeatCount'> & {
        repeatCount?: never;
    }): FollowUpItem | undefined;
    updateFollowUpPrompt(id: string, followUpId: string, opts: Partial<FollowUpSpec>): boolean;
    removeFollowUpPrompt(id: string, followUpId: string): boolean;

    sendQueuedPrompt(selector: { id?: string }): Promise<QueueItemSnapshot | null>;
    resendLastPrompt(id: string): Promise<void>;
    /**
     * Send the stopped stage again on another profile as the out-of-budget
     * prompt (PromptQueueManager.continueOnProfile: the session rule, later
     * stages following).
     */
    continueOnProfile?(id: string, profileId: string): Promise<void>;
    /** Retry all waiting (rmcfollow9): the items parked for a limit, of `run` / `profileId`, back to pending in order. */
    retryAllWaiting?(opts: { run?: string; profileId?: string }): Promise<string[]>;
    /** Stages of the item that would fail for a missing API key, one line per cause (vscimpa21). */
    missingApiKeyWarnings?(id: string): string[];
}

// ===========================================================================
// Helpers
// ===========================================================================

function ok<T extends object>(extra: T): string {
    return JSON.stringify({ ok: true, ...extra });
}

function err(message: string, extra: Record<string, unknown> = {}): string {
    return JSON.stringify({ ok: false, error: message, ...extra });
}

/**
 * `{ warning }` when stages of the item would fail for a missing API key (a
 * direct-API profile whose key variable is not in this VS Code's
 * environment), else `{}` — spread into the answer of every tool that
 * queues, changes or sends an item. The item is queued all the same: the
 * caller decides.
 */
/** The sentence the queue tools' descriptions carry about {@link apiKeyWarning}. */
const API_KEY_WARNING_DOC =
    ' A `warning` in the answer names stages whose direct-API key is missing (they would fail; the item is kept).';

function apiKeyWarning(access: PromptQueueAccess, itemId: string | undefined): { warning?: string } {
    const lines = itemId ? access.missingApiKeyWarnings?.(itemId) ?? [] : [];
    return lines.length > 0 ? { warning: lines.join('\n') } : {};
}

/**
 * The warning of a just-queued item: the item held in `error` at once (a
 * `prefix*` walk with nothing to walk over) and the stages a missing API key
 * would fail, one line each.
 */
function queuedItemWarning(access: PromptQueueAccess, item: { id: string; status?: string; error?: string }): { warning?: string } {
    const lines = [
        ...(item.status === 'error' && item.error ? [`The item is held in error: ${item.error}`] : []),
        ...(access.missingApiKeyWarnings?.(item.id) ?? []),
    ];
    return lines.length > 0 ? { warning: lines.join('\n') } : {};
}

/** What a queue item's `session` is. */
const SESSION_DOC =
    'The named session the item runs in (tomAi_listSessions): a name, or `{name, basedOn?, mode?, profile?, contributesToTrailAndMemory?}` to create it on first dispatch if missing (`contributesToTrailAndMemory`: whether its turns go into the host trail and memory; unset, the base\'s setting, without a base true). Unset: the queue default. A malformed spec or a profile of the other conversation kind is refused (`invalidSession`).';

/** The JSON schema of a queue item's `session`. */
const SESSION_SCHEMA = {
    description: SESSION_DOC,
    anyOf: [
        { type: 'string' },
        {
            type: 'object',
            properties: {
                name: { type: 'string' },
                basedOn: { type: 'string' },
                mode: { type: 'string', enum: ['continue', 'per-prompt', 'per-iteration', 'fork-from-base'] },
                profile: { type: 'string', description: 'Anthropic profile id the session is created with.' },
                contributesToTrailAndMemory: { type: 'boolean', description: 'Whether its turns go into the host trail and memory. Unset: the base\'s setting, without a base true.' },
            },
            required: ['name'],
            additionalProperties: false,
        },
    ],
};

/** The JSON schema of a queue item's `role` (gsel3). */
const ROLE_SCHEMA = {
    type: 'string',
    description: 'The role the item runs as: a folder of `_ai/roles/`. Its stages run as this role (the tools, `${role}`, the role text) unless the todo a walk or TODO item runs names its own; before the process step\'s role, the run\'s default role and the chat variable `role`, which shows it while the item sends. \'\' (update) removes it. An unknown role is refused.',
} as const;

/** The refusal of a malformed session (name or spec), or null. */
function sessionRefusal(session: unknown): string | null {
    if (session === undefined || session === '') { return null; }
    const parsed = parseSessionSpec(session);
    return parsed.ok ? null : err(parsed.error, { code: 'invalidSession' });
}

/** How a repeat count is written, for every tool that takes one. */
const REPEAT_COUNT_DOC =
    'A number, a chat-variable name, or `<prefix>*`: walk the quest\'s todos whose id starts with <prefix>, lowest number first (`${repeatTodoId}`, `${repeatTodoTitle}`, `${repeatNumber}` in the text; each prompt of the walk ends with the todo\'s whole record). The prefix must not end in a digit (`invalidTodoPrefix`); a walk over nothing without a pre-prompt is held in `error`.';

/** The refusal of the first repeat count no queue item may carry (a todo prefix ending in a digit), or null. */
function repeatCountRefusal(...values: unknown[]): string | null {
    for (const v of values) {
        const error = todoPrefixPatternError(v);
        if (error) { return err(error, { code: 'invalidTodoPrefix' }); }
    }
    return null;
}

function compactItem(i: QueueItemSnapshot): Record<string, unknown> {
    return {
        id: i.id,
        status: i.status,
        kind: i.itemKind ?? deriveQueueItemKind(i),
        // Its work type (05_cex3): the pin, what the start did, and until it starts what it will get.
        ...(i.workType ? { workType: i.workType } : {}),
        ...(i.workTypeApplied ? { workTypeApplied: i.workTypeApplied } : {}),
        ...(i.workTypeLine ? { workTypeLine: i.workTypeLine } : {}),
        // A control item (vscimpb187): its kind and target; never sent to a model.
        ...(i.control ? { control: i.control } : i.processMove ? { control: { kind: 'process-move' } } : {}),
        type: i.type,
        template: i.template,
        createdAt: i.createdAt,
        sentAt: i.sentAt || null,
        followUpIndex: i.followUpIndex || 0,
        followUpCount: i.followUps?.length ?? 0,
        textPreview: String(i.originalText || '').slice(0, 160),
        ...(todoIdPatternOf(i) ? { todoIdPattern: todoIdPatternOf(i) } : {}),
        ...(i.queuedBy ? { queuedBy: i.queuedBy } : {}),
        // A process item (04_cex4): its process and todo, what it has done, why it is held.
        ...(i.process ? { process: i.process } : {}),
        ...(i.processPosition ? { processPosition: i.processPosition } : {}),
        ...(i.processProgress ? { processProgress: { status: i.processProgress.status, prompts: i.processProgress.prompts, levels: i.processProgress.levels } } : {}),
        ...(i.processHold ? { processHold: i.processHold } : {}),
        ...(i.processChild ? { processChild: i.processChild } : {}),
        transport: 'anthropic',
        anthropicProfileId: i.anthropicProfileId || null,
        anthropicConfigId: i.anthropicConfigId || null,
        // The running iteration's todo names its own profile (vscimpb174).
        ...(i.iterationProfile ? { iterationProfile: i.iterationProfile } : {}),
        // A walk's own stages (walkstages1), each with whether it was answered, and the one in flight.
        ...(i.walkStageRuns?.length ? { walkStages: i.walkStageRuns.map((r) => ({ stage: walkStageLabel(r), answered: !!r.answeredAt })) } : {}),
        ...(i.walkStageActive !== undefined && i.walkStageRuns?.[i.walkStageActive] && !i.walkStageRuns[i.walkStageActive].answeredAt
            ? { walkStageInFlight: walkStageLabel(i.walkStageRuns[i.walkStageActive]) } : {}),
        ...(i.keeperKind ? { keeperKind: i.keeperKind } : {}),
        ...(i.sendGate ? { waitsFor: i.sendGate } : {}),
        session: i.session || null,
        ...(i.sessionCreate ? { sessionSpec: { name: i.session, ...i.sessionCreate } } : {}),
        ...(i.role ? { role: i.role } : {}),
        ...(i.guidelines && Object.keys(i.guidelines).length ? { guidelines: i.guidelines } : {}),
        // The process run the item belongs to (a chat send: none).
        ...(i.run ? { run: i.run } : {}),
        answerText: i.answerText || null,
        ...(i.doneNotificationPrompt ? { doneNotificationPrompt: i.doneNotificationPrompt, doneNotificationDisabled: !!i.doneNotificationDisabled } : {}),
        ...(i.processItem ? { processItem: true } : {}),
        ...(i.doneNotificationQuest ? { doneNotificationQuest: i.doneNotificationQuest } : {}),
        ...(i.doneNotificationRun ? { doneNotificationRun: i.doneNotificationRun } : {}),
        ...(i.doneNotificationPosted ? { doneNotificationPosted: i.doneNotificationPosted } : {}),
        ...(i.notificationOf ? { notificationOf: i.notificationOf } : {}),
        ...(i.from ? { from: i.from } : {}),
        // Its turn waits in tomAi_waitFor (vscimpb82): reason, since, until.
        ...(i.status === 'sending' && i.waitingFor ? { waitingFor: { reason: i.waitingFor.reason, since: i.waitingFor.since, until: i.waitingFor.until, ...(i.waitingFor.details ? { details: i.waitingFor.details } : {}) } } : {}),
    };
}

// ===========================================================================
// tomAi_addQueueItem
// ===========================================================================

export interface AddQueueItemInput {
    /** The main prompt; with `todo` / `group` optional (default: the walk prompt). */
    text: string;
    /** The work type pin (05_cex3): a process id or `none`. */
    workType?: string;
    /** A TODO item: walks this one todo of the window's quest (vscimpb127). */
    todo?: string;
    /** A GROUP item: walks this group todo's members in `comprised_of` order. */
    group?: string;
    /**
     * A process item (04_cex4): runs the process `id` on the todo `todo` (`<quest>/<id>` or an id of this quest),
     * prompt after prompt; `input` for a prompt process. Not in the `default` lane; no text, `todo`, `group`,
     * `repeatCount`, pre-prompts or follow-ups beside it.
     */
    process?: { id?: unknown; todo?: unknown; input?: unknown } | string;
    /** The todos it runs (marked as queued in the todo panel); a `<prefix>*` repeatCount gives it when omitted. */
    todoIdPattern?: string;
    /** Queue it although an item with the same todo id pattern is staged, pending or sending. */
    allowDuplicateTodo?: boolean;
    /** Queue it although it gets a manual-queuing warning (02_cex2): without it the answer is `confirmNeeded`. */
    confirm?: boolean;
    template?: string;
    position?: number;
    deferSend?: boolean;
    prePrompts?: PrePromptSpec[];
    followUps?: { text: string } & Omit<FollowUpSpec, 'originalText'>[] extends infer _ ? Array<{
        text: string;
        template?: string;
        repeatCount?: number | string;
    }> : never;
    repeatCount?: number | string;
    repeatPrefix?: string;
    repeatSuffix?: string;
    templateRepeatCount?: number | string;
    backgroundWaitLimitMinutes?: number;
    walkContinuations?: number;
    transport?: QueueTransport;
    anthropicProfileId?: string;
    anthropicConfigId?: string;
    /** The session the item runs in: a name or a spec ('' = the queue default). */
    session?: QueueSessionInput;
    /** The role the item runs as (a folder of `_ai/roles/`; '' = none of its own). */
    role?: string;
    /** The item's guideline choices (gsel4): section → option or `remove`. */
    guidelines?: Record<string, string | string[]> | null;
    doneNotificationPrompt?: string;
    /** The quest the done notification is posted to (its inbox); default this quest. */
    doneNotificationQuest?: string;
    /** The process run the done notification is queued in; default the item's run here, `default` in another quest. */
    doneNotificationRun?: string;
    /** The process run of the quest the item belongs to (tomAi_listProcessRuns); default the window's. */
    run?: string;
    /** A process step's own work: its walk's todos send one what-changed prompt at its end (vscimpb97, DP-202). */
    processItem?: boolean;
    /** A control item (vscimpb187): `{kind, quest?, run?, hard?, text?, title?, channel?, urgency?}` instead of a prompt. */
    control?: Record<string, unknown>;
}

/** The fields of an ordinary item a control item does not take (it is never sent to a model). */
const PROMPT_ONLY_FIELDS: ReadonlyArray<keyof AddQueueItemInput> = [
    'text', 'todo', 'group', 'todoIdPattern', 'allowDuplicateTodo', 'template', 'prePrompts', 'followUps', 'repeatCount', 'repeatPrefix', 'repeatSuffix',
    'templateRepeatCount', 'backgroundWaitLimitMinutes', 'walkContinuations', 'anthropicProfileId', 'anthropicConfigId', 'session', 'role', 'guidelines',
    'doneNotificationPrompt', 'doneNotificationQuest', 'doneNotificationRun',
];

/** A control item's input checked: its spec, or why it is refused. */
export function controlInputRefusal(input: AddQueueItemInput): { control: QueueControl } | { error: string } {
    const given = PROMPT_ONLY_FIELDS.filter((k) => {
        const v = input[k];
        return v !== undefined && v !== '' && v !== null && !(Array.isArray(v) && v.length === 0) && !(k === 'allowDuplicateTodo' && v === false);
    });
    if (given.length) {
        return { error: `A control item is never sent to a model: ${given.map((k) => `\`${k}\``).join(', ')} make${given.length === 1 ? 's' : ''} no sense with \`control\` (a notify item's message is \`control.text\`).` };
    }
    const checked = validateQueueControl(input.control);
    return checked.ok ? { control: checked.control } : { error: checked.error };
}

/**
 * Why a done-notification target cannot be used, or undefined: an unknown
 * quest, or a run that quest does not have. '' (unset) passes.
 */
export function doneNotificationTargetRefusal(access: PromptQueueAccess, quest: string | undefined, run: string | undefined): string | undefined {
    const q = quest?.trim() || '';
    const r = run?.trim() || '';
    const own = access.currentQuest?.() || '';
    if (q && q !== own) {
        if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(q) || (access.questExists && !access.questExists(q))) {
            return `There is no quest "${q}" for the done notification (_ai/quests/${q}/).`;
        }
        if (r && access.questRunExists && !access.questRunExists(q, r)) {
            return `The quest "${q}" has no process run "${r}" for the done notification.`;
        }
        return undefined;
    }
    if (r && access.runs) {
        const known = access.runs();
        if (!known.includes(r)) { return `The quest has no run "${r}" for the done notification; its runs: ${known.join(', ') || '(none)'}.`; }
    }
    return undefined;
}

export async function addQueueItemImpl(access: PromptQueueAccess, input: AddQueueItemInput): Promise<string> {
    try {
        // A control item (vscimpb187): never sent to a model; its kind does what it says when its lane reaches it.
        if (input.control !== undefined) {
            const checked = controlInputRefusal(input);
            if ('error' in checked) { return err(checked.error, { code: 'invalidControl' }); }
            const run = typeof input.run === 'string' && input.run.trim() ? input.run.trim() : undefined;
            if (run && access.runs) {
                const known = access.runs();
                if (!known.includes(run)) { return err(`The quest has no run "${run}"; its runs: ${known.join(', ') || '(none)'}. tomAi_listProcessRuns lists them.`); }
            }
            const queuedBy = access.callerQueuedBy?.();
            const item = await access.enqueue({
                originalText: controlText(checked.control),
                control: checked.control,
                ...(queuedBy ? { queuedBy } : {}),
                ...(run ? { run } : {}),
                position: input.position,
                deferSend: input.deferSend ?? true,
                initialStatus: input.deferSend === false ? 'pending' : 'staged',
                prePrompts: [],
                followUps: [],
                ...(input.processItem === true ? { processItem: true } : {}),
            });
            return ok({ id: item.id, status: item.status, control: checked.control, label: controlLabel(checked.control), queueLength: access.items().length });
        }
        // A process item (04_cex4): runs a process on a todo; its prompts come from the process. (A process id string
        // goes with `todo`, `group` or a `<prefix>*` walk: the process that runs it, 02b_rcy4, below.)
        if (input.process !== undefined && typeof input.process !== 'string') {
            const process = parseQueuedProcess(input.process);
            if (!process) { return err('`process` is `{id, todo, input?}`: the process id and the todo it runs on.', { code: 'invalidProcess' }); }
            if (input.todo?.trim() || input.group?.trim() || (input.repeatCount !== undefined && input.repeatCount !== '') || input.prePrompts?.length || input.followUps?.length) {
                return err('A process item takes no `todo`, `group`, `repeatCount`, pre-prompts or follow-ups: its prompts come from the process.', { code: 'invalidProcess' });
            }
            const run = typeof input.run === 'string' && input.run.trim() ? input.run.trim() : undefined;
            if (run && access.runs) {
                const known = access.runs();
                if (!known.includes(run)) { return err(`The quest has no run "${run}"; its runs: ${known.join(', ') || '(none)'}. tomAi_listProcessRuns lists them.`); }
            }
            const queuedBy = access.callerQueuedBy?.();
            try {
                const item = await access.enqueue({
                    originalText: '',
                    process,
                    ...(queuedBy ? { queuedBy } : {}),
                    ...(run ? { run } : {}),
                    position: input.position,
                    deferSend: input.deferSend ?? true,
                    initialStatus: input.deferSend === false ? 'pending' : 'staged',
                    transport: input.transport,
                    anthropicProfileId: input.anthropicProfileId,
                    anthropicConfigId: input.anthropicConfigId,
                    ...(input.session ? { session: input.session } : {}),
                    ...(input.role ? { role: input.role } : {}),
                    ...(normalizeAspectChoices(input.guidelines) ? { guidelines: normalizeAspectChoices(input.guidelines) } : {}),
                    ...(input.doneNotificationPrompt ? { doneNotificationPrompt: input.doneNotificationPrompt } : {}),
                    prePrompts: [],
                    followUps: [],
                });
                return ok({ id: item.id, status: item.status, process: item.process, run: item.run, queueLength: access.items().length });
            } catch (e) {
                return err((e as Error).message, { code: 'processRefused' });
            }
        }
        // A TODO / GROUP item (vscimpb127): a walk over one todo, or over a group's members.
        type TodoItemResult = { spec: Extract<TodoQueueItemSpec, { ok: true }>; text: string } | { error: string; code: string };
        const todoItem = input.todo?.trim() || input.group?.trim() ? ((): TodoItemResult => {
            if (input.todo?.trim() && input.group?.trim()) { return { error: '`todo` and `group` exclude each other.', code: 'invalidTodoItem' }; }
            if (input.repeatCount !== undefined && input.repeatCount !== '') { return { error: '`repeatCount` goes with neither `todo` nor `group`: the item walks its todos.', code: 'invalidTodoItem' }; }
            if (!access.todoQueueItem) { return { error: 'TODO and GROUP items are not available here.', code: 'invalidTodoItem' }; }
            const kind = input.group?.trim() ? 'group' as const : 'todo' as const;
            const r = access.todoQueueItem(kind, (input.group ?? input.todo)!.trim());
            const spec = r.spec;
            if (spec.ok) { return { spec, text: r.text }; }
            return { error: spec.error, code: kind === 'group' && /no todo group/.test(spec.error) ? 'notAGroup' : 'unknownTodo' };
        })() : undefined;
        if (todoItem && 'error' in todoItem) { return err(todoItem.error, { code: todoItem.code }); }
        if (todoItem) {
            input = {
                ...input,
                text: input.text?.trim() ? input.text : todoItem.text,
                repeatCount: todoItem.spec.repeatCount,
                todoIdPattern: input.todoIdPattern?.trim() || todoItem.spec.todoIdPattern,
            };
        }
        if (!input.text || !input.text.trim()) {
            return err('`text` is required.');
        }
        const refused = repeatCountRefusal(input.repeatCount, input.templateRepeatCount,
            ...(input.prePrompts ?? []).map((p) => p.repeatCount), ...(input.followUps ?? []).map((f) => f.repeatCount));
        if (refused) { return refused; }
        const badSession = sessionRefusal(input.session);
        if (badSession) { return badSession; }
        const badRole = roleRefusal(input.role, access.rolesDir?.());
        if (badRole) { return err(badRole); }
        const badGuidelines = guidelinesRefusal(input.guidelines, access.aspectSections);
        if (badGuidelines) { return err(badGuidelines); }
        const run = typeof input.run === 'string' && input.run.trim() ? input.run.trim() : undefined;
        if (run && access.runs) {
            const known = access.runs();
            if (!known.includes(run)) { return err(`The quest has no run "${run}"; its runs: ${known.join(', ') || '(none)'}. tomAi_listProcessRuns lists them.`); }
        }
        const badTarget = doneNotificationTargetRefusal(access, input.doneNotificationQuest, input.doneNotificationRun);
        if (badTarget) { return err(badTarget); }
        const queuedBy = access.callerQueuedBy?.();
        // The warnings on manual queuing (02_cex2): an agent's queuing is by hand unless it is the run's own work.
        if (input.confirm !== true) {
            const warning = liveQueueWarning({ run: run ?? queuedBy?.run ?? DEFAULT_RUN, origin: 'manual', ...(queuedBy?.run ? { fromRun: queuedBy.run } : {}), ...(input.role ? { role: input.role } : {}) });
            if (warning) {
                return err(`${warning.message} Queue it anyway with \`confirm: true\`, or leave it.`, { code: 'confirmNeeded', warning: warning.code });
            }
        }
        let workType: { value: string; proposal?: string } | undefined;
        // The process that runs a todo, a group or a walk (02b_rcy4): a process id, `none`, unset the work type.
        const unit = queuedUnitOf(input.repeatCount);
        let processChoice: ProcessChoice | undefined;
        if (typeof input.process === 'string') {
            if (!unit) { return err('`process` as a process id (or `none`) goes with `todo`, `group` or a `<prefix>*` repeatCount; a process item is `process: {id, todo}`.', { code: 'invalidProcess' }); }
            if (input.workType !== undefined && input.workType.trim()) { return err('Give `process` or `workType`, not both: `process` is the process of the todo, group or walk.', { code: 'invalidProcess' }); }
            const chosen = choiceOfArgument(input.process);
            processChoice = chosen.choice;
            if (chosen.process) {
                const refusal = access.processChoiceRefusal?.(unit, run ?? queuedBy?.run ?? access.windowRun?.() ?? DEFAULT_RUN, chosen.process);
                if (refusal) { return err(`${refusal.error}.`, { code: refusal.code }); }
                // An agent's process for a todo or a group that differs from its work type is a proposal (05_cex3): the user picks.
                if (unit.kind !== 'walk' && access.checkWorkTypePin) {
                    const pin = await access.checkWorkTypePin({ repeatCount: input.repeatCount, run: run ?? queuedBy?.run }, chosen.process);
                    if (!pin.ok) { return err(pin.error, { code: pin.code, ...(pin.fitting ? { fitting: pin.fitting } : {}) }); }
                    workType = { value: pin.value, ...(pin.asked ? { proposal: pin.proposal } : {}) };
                    processChoice = choiceOfPin(pin.value);
                } else {
                    workType = { value: chosen.process };
                }
            } else if (chosen.choice === 'none') {
                workType = { value: WORK_TYPE_NONE };
            }
        } else if (unit && input.processItem !== true && !(input.workType !== undefined && input.workType.trim())) {
            // Unset: the work type, looked up when it runs (a walk: each walked todo's, when it reaches it).
            processChoice = 'workType';
        }
        if (input.workType !== undefined && input.workType.trim()) {
            if (!access.checkWorkTypePin) { return err('`workType` is not available here.', { code: 'invalidWorkType' }); }
            const pin = await access.checkWorkTypePin({ repeatCount: input.repeatCount, run: run ?? queuedBy?.run, prePrompts: input.prePrompts, followUps: input.followUps }, input.workType);
            if (!pin.ok) { return err(pin.error, { code: pin.code, ...(pin.fitting ? { fitting: pin.fitting } : {}) }); }
            workType = { value: pin.value, ...(pin.asked ? { proposal: pin.proposal } : {}) };
        }
        const item = await access.enqueue({
            ...(workType ? { workType: workType.value } : {}),
            ...(processChoice ? { processChoice } : {}),
            ...(queuedBy ? { queuedBy } : {}),
            ...(run ? { run } : {}),
            ...(input.doneNotificationQuest?.trim() ? { doneNotificationQuest: input.doneNotificationQuest.trim() } : {}),
            ...(input.doneNotificationRun?.trim() ? { doneNotificationRun: input.doneNotificationRun.trim() } : {}),
            originalText: input.text,
            ...(input.todoIdPattern?.trim() ? { todoIdPattern: input.todoIdPattern.trim() } : {}),
            ...(input.allowDuplicateTodo ? { allowDuplicateTodo: true } : {}),
            template: input.template,
            position: input.position,
            deferSend: input.deferSend ?? true,
            // Staged unless deferSend is false: a staged item waits for
            // tomAi_sendQueuedPrompt, so auto-send cannot dispatch it before the
            // caller has added its pre-prompts and follow-ups.
            initialStatus: input.deferSend === false ? 'pending' : 'staged',
            repeatCount: input.repeatCount,
            repeatPrefix: input.repeatPrefix,
            repeatSuffix: input.repeatSuffix,
            templateRepeatCount: input.templateRepeatCount,
            ...(input.backgroundWaitLimitMinutes !== undefined ? { backgroundWaitLimitMinutes: input.backgroundWaitLimitMinutes } : {}),
            ...(input.walkContinuations !== undefined ? { walkContinuations: input.walkContinuations } : {}),
            transport: input.transport,
            anthropicProfileId: input.anthropicProfileId,
            anthropicConfigId: input.anthropicConfigId,
            ...(input.session ? { session: input.session } : {}),
            ...(input.role ? { role: input.role } : {}),
            ...(normalizeAspectChoices(input.guidelines) ? { guidelines: normalizeAspectChoices(input.guidelines) } : {}),
            ...(input.doneNotificationPrompt ? { doneNotificationPrompt: input.doneNotificationPrompt } : {}),
            ...(input.processItem === true ? { processItem: true } : {}),
            prePrompts: input.prePrompts ?? [],
            followUps: (input.followUps ?? []).map((f) => ({
                originalText: f.text,
                template: f.template,
                repeatCount: f.repeatCount,
            })),
        });
        return ok({
            id: item.id,
            status: item.status,
            queueLength: access.items().length,
            prePromptCount: item.prePrompts?.length ?? 0,
            followUpCount: item.followUps?.length ?? 0,
            ...(workType ? { workType: workType.value, ...(workType.proposal !== undefined ? { workTypeProposal: workType.proposal, workTypeDecidedBy: 'user' } : {}) } : {}),
            ...(processChoice ? { processChoice } : {}),
            ...queuedItemWarning(access, item),
            ...itemGuidelineWarnings(access, input.guidelines ? item.id : undefined),
        });
    } catch (e) {
        return err((e as Error).message);
    }
}

/** `{guidelineWarnings}` when the item's guidelines meet another level's choice (07_cex5), else `{}`. */
function itemGuidelineWarnings(access: { guidelineWarnings?(itemId: string): string[] }, itemId: string | undefined): { guidelineWarnings?: string[] } {
    if (!itemId || !access.guidelineWarnings) { return {}; }
    try {
        const w = access.guidelineWarnings(itemId);
        return w.length ? { guidelineWarnings: w } : {};
    } catch { return {}; }
}

const WORK_TYPE_PIN_DOC = 'The work type pin: a process id or `none`, run instead of the work type the item would look up when it starts (`tomAi_getWorkType`). A TODO / GROUP item takes a todo process, a prompt a queued-prompt process. Refused where no work type is looked up (a walk, the `default` lane, a process item). Your pin of a TODO / GROUP item that differs from its effective work type is a proposal: the user picks.';

/** What a queue item's `doneNotificationPrompt` is. */
const DONE_NOTIFICATION_DOC =
    'A prompt queued right after the item, ahead of the others, once it is finished (done, or an error that will not recover); `${itemOutcome}` reads `done` or `error: <message>`, `${itemAnswer}` the item\'s answer (a walk\'s per todo; cut at 4,000 characters), `${itemTitle}` its prompt\'s first line, `${itemTodos}` the todos it ran with their status, `${senderQuest}` / `${senderRun}` the quest and run it comes from. Where: `doneNotificationQuest` / `doneNotificationRun`.';
const DONE_NOTIFICATION_QUEST_DOC =
    'The quest the done notification is posted to: another quest\'s inbox (queued there with its queue\'s defaults; with no window of it running it waits until one starts, and the item says so). Default: this quest. \'\' resets.';
const DONE_NOTIFICATION_RUN_DOC =
    'The process run the done notification is queued in (its lane; sessions `<session>@<run>`). Default: the item\'s run in this quest, `default` in another. \'\' resets.';

/** A control item as the tools take it (vscimpb187; utils/queueControlItems.ts). */
export const CONTROL_SCHEMA = {
    type: 'object',
    description: 'A control item instead of a prompt: never sent to a model; when its run\'s lane reaches it with every earlier item of the run sent, it acts and ends `sent` with a one-line result (or `error`, resettable). `kind`: `run-start` / `run-pause` / `run-interrupt` / `run-resume` (`run`, `quest` for another open window\'s run; `run: "*"` with pause / interrupt: every run of every open window but its own; interrupt holds each running turn at its next hold point and waits until all hold, `hard: true` cancels now), `silence` (interrupt all plus timers, on_done, incoming items and done notifications held, a banner in every window; `hard`), `unsilence` (puts back what the silence switched off), `notify` (`text` with ${quest} ${run} ${itemTitle} ${itemOutcome} ${todoId} ${todoTitle} ${todoStatus} of the item before it, `title`, `channel` auto / vscode / telegram / statusbar, `urgency`). Waiting kinds (the lane waits, no model turn held; shown in the queue and RUNS): `wait-todo` (`todo`: `<quest>/<id>` completed or cancelled), `wait-run` (`run`, `quest`: that run idle; or `item`: an item of this window sent), `barrier` (`name`, `count`: every lane holding a barrier of that name, in any window, has reached it), `wait-time` (`at`: HH:MM or a date-time, or `minutes`), `wait-user` (`text`, `title`, `channel`: until the user presses Continue). Acting kinds: `set-variable` (`name`, `value` (empty deletes), `run`, `quest`), `set-aspect` (`aspect`, `choice`, `quest`, `"*"` every window), `night-mode` (`on`, `quest`), `proceed` (`run`, `quest`), `heartbeat` (the quest keeper\'s heartbeat now), `send-to-quest` (`quest`, `send`: tomAi_sendItemToQuest\'s arguments without quest). Unknown kinds and fields that make no sense for the kind are refused, so are prompt fields beside it. Examples: `{kind: "run-pause", run: "r2"}`; `{kind: "run-interrupt", run: "*"}`; `{kind: "notify", text: "${itemTitle}: ${itemOutcome}", channel: "telegram"}`; `{kind: "wait-time", at: "03:00"}`; `{kind: "wait-todo", todo: "tom_core/abc1_xyz"}`; `{kind: "night-mode", on: false, quest: "*"}`. Notify (`notify-names`: `names`, `release?`, `data?`: written to the machine\'s notification store at once) and Wait for notifications (`wait-notifications`: `names`, `release?`, `timeoutMinutes?`: until every name is in the store, a Notify of any window before or after; the timeout turns it to error, needs attention).',
    properties: {
        kind: {
            type: 'string',
            enum: [
                'run-start', 'run-pause', 'run-interrupt', 'run-resume', 'silence', 'unsilence', 'notify',
                'wait-todo', 'wait-run', 'barrier', 'wait-time', 'wait-user', 'notify-names', 'wait-notifications',
                'set-variable', 'set-aspect', 'night-mode', 'proceed', 'heartbeat', 'send-to-quest',
            ],
        },
        quest: { type: 'string' },
        run: { type: 'string' },
        hard: { type: 'boolean' },
        text: { type: 'string' },
        title: { type: 'string' },
        channel: { type: 'string', enum: ['auto', 'vscode', 'telegram', 'statusbar'] },
        urgency: { type: 'string', enum: ['info', 'warning', 'error'] },
        todo: { type: 'string' },
        item: { type: 'string' },
        name: { type: 'string' },
        count: { type: 'integer', minimum: 2 },
        at: { type: 'string' },
        minutes: { type: 'number' },
        value: { type: 'string' },
        aspect: { type: 'string' },
        choice: { type: 'string' },
        on: { type: 'boolean' },
        send: { type: 'object' },
        names: { type: 'array', items: { type: 'string' } },
        release: { type: 'string' },
        data: {},
        timeoutMinutes: { type: 'number' },
    },
    required: ['kind'],
} as const;

export const ADD_QUEUE_ITEM_DESCRIPTION =
    'Queue a prompt item: the main prompt `text` with optional `prePrompts` and `followUps`, run in that order, each waiting for its answer. By default the item is staged (`deferSend: true`), NOT sent: start it with tomAi_sendQueuedPrompt. It runs unattended with the Anthropic profile `anthropicProfileId` (default: the profile of its session, else the default profile of its run). `repeatCount` repeats the main prompt or walks `<prefix>*` todos; `todo` / `group` queue a TODO item (one todo) / GROUP item (a group todo\'s members), run like a walk; `session` names the session it runs in. `processItem: true` marks a process step\'s own work (what a step queues while it runs): the todos it completes reach the quest keeper as one what-changed prompt at its end. `control` queues a control item instead of a prompt, e.g. `control: {kind: "run-pause", run: "r2"}` (no `text`). `process: {id, todo}` queues a process item: it runs the whole process on the todo, prompt after prompt (no `text`; never in the `default` lane). Queued by hand into `planning` (or a busy release run) it answers `confirmNeeded`; `confirm: true` queues it.' + API_KEY_WARNING_DOC;

export const ADD_QUEUE_ITEM_TOOL: SharedToolDefinition<AddQueueItemInput> = {
    name: 'tomAi_addQueueItem',
    displayName: 'Add To Prompt Queue',
    description: ADD_QUEUE_ITEM_DESCRIPTION,
    tags: ['queue', 'tom-ai-chat', 'anthropic'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        properties: {
            text: { type: 'string', description: 'Initial prompt text (main prompt). Required, except with `todo` / `group` (default: the quest\'s group prompt, a TODO item\'s without "of this group walk") and with `process` (none).' },
            todo: { type: 'string', description: 'A TODO item: one todo of the window\'s quest, run like a walk iteration — its record appended, claimed (in-progress) when sent, its completion checked with `walkContinuations`. Refused for an unknown todo; not with `repeatCount`.' },
            group: { type: 'string', description: 'A GROUP item: a group todo (status `group`, `comprised_of`) of the window\'s quest; it walks the members of this quest in `comprised_of` order, one per iteration, by the walk\'s rules (open, not blocked, not the user\'s, decisions answered); a reference to another quest\'s group walks its record\'s members in that quest (`<quest>/<id>`, written in their own file). Refused for an unknown todo or one that is no group.' },
            process: {
                type: ['object', 'string'],
                description: 'A process id or `none` with `todo`, `group` or a `<prefix>*` repeatCount: the process that runs it (unset: the work type, looked up when it runs; a walk starts it on each walked todo when it reaches it); refused: `processInputMismatch`, `workTypeLocked` (a release lane), `processInOtherLane`, `defaultLaneNoProcess`. Or an object, a process item: runs the process `id` on the todo `todo` (`<quest>/<id>` or an id of this quest), prompt after prompt, moving the todo\'s `processes` entry (marked `queuedBy` with the item) until it ends, holds or asks. `input` `{kind, text?, issue?}` for a prompt process. Refused in the `default` lane (it runs no process), for a process whose input does not fit the todo (`processRefused`), and beside `todo`, `group`, `repeatCount`, pre-prompts or follow-ups (`invalidProcess`). No `text`.',
                properties: {
                    id: { type: 'string' },
                    todo: { type: 'string' },
                    input: { type: 'object', properties: { kind: { type: 'string', enum: ['prompt', 'todo', 'group', 'release-todo', 'issue'] }, text: { type: 'string' }, issue: { type: 'string' } } },
                },
                required: ['id', 'todo'],
            },
            template: { type: 'string' },
            position: { type: 'number', description: 'Insert index (0: the front of the queue). -1 appends.' },
            deferSend: { type: 'boolean', description: 'Default true → staged. False → enqueue as pending.' },
            todoIdPattern: { type: 'string', description: 'The todos it runs: a todo id, `<prefix>*`, or several, comma-separated; the todo panel marks them queued. Default: a `<prefix>*` repeatCount. An item with the same pattern still staged, pending or sending refuses it (the todo is already queued).' },
            allowDuplicateTodo: { type: 'boolean', description: 'Queue it although its todo id pattern is already queued (a deliberate repeat). Default false.' },
            confirm: { type: 'boolean', description: 'Queue it although it gets a manual-queuing warning (the run planning, a release run while its process item runs, a process into a run that follows another): without it such a call answers `confirmNeeded`. Default false.' },
            prePrompts: { type: 'array', items: { type: 'object', additionalProperties: true } },
            followUps: { type: 'array', items: { type: 'object', additionalProperties: true } },
            repeatCount: { description: REPEAT_COUNT_DOC },
            repeatPrefix: { type: 'string' },
            repeatSuffix: { type: 'string' },
            templateRepeatCount: { description: 'Literal number or chat-variable name.' },
            backgroundWaitLimitMinutes: { type: 'number', description: "The longest a turn of the item waits for its own background work (background tasks / command streams) before it ends with a hint naming what still runs, in minutes; 0 = no wait. Unset: the profile's limit, else 360 (6 h)." },
            walkContinuations: { type: 'number', description: "Continuations a `<prefix>*` walk iteration gets when its todo is not completed after the turn (sent into the same session; then the item stops as needs attention). Unset: the queue's walk-continuations, default 2; 0 = none." },
            transport: { type: 'string', enum: ['anthropic'], description: 'The one transport; may be left out.' },
            anthropicProfileId: { type: 'string' },
            anthropicConfigId: { type: 'string' },
            session: SESSION_SCHEMA,
            role: ROLE_SCHEMA,
            ...GUIDELINES_SCHEMA,
            run: { type: 'string', description: 'The process run of the quest the item belongs to (tomAi_listProcessRuns): its sessions are the run\'s (`<session>@<run>`). A run named is honoured from any caller; queued from a running Proceed into another run, the item is not that Proceed\'s work (its process-move marker does not wait for it). Default: the run of the Proceed prompt it is queued from, else the window\'s run.' },
            doneNotificationPrompt: { type: 'string', description: DONE_NOTIFICATION_DOC },
            doneNotificationQuest: { type: 'string', description: DONE_NOTIFICATION_QUEST_DOC },
            doneNotificationRun: { type: 'string', description: DONE_NOTIFICATION_RUN_DOC },
            processItem: { type: 'boolean', description: 'A process item: the work of a process step (what a step queues while it runs — its walks, its closing item). The todos it completes reach the quest keeper as one what-changed prompt at its end, not one by one. Default false.' },
            workType: { type: 'string', description: WORK_TYPE_PIN_DOC },
            control: CONTROL_SCHEMA,
        },
    },
    execute: async () => '{"ok":false,"error":"execute() must be installed by tool-executors.ts"}',
};

// ===========================================================================
// tomAi_listQueue
// ===========================================================================

export interface ListQueueInput { includeSent?: boolean; run?: string }

export async function listQueueImpl(access: PromptQueueAccess, input: ListQueueInput): Promise<string> {
    try {
        const includeSent = !!input.includeSent;
        const items = access.items()
            .filter((i) => includeSent || (i.status !== 'sent' && i.status !== 'chat-sent'))
            .map((i) => {
                // A GROUP item's members with → / ✓ / ☑ / ☐ (vscimpb129).
                const members = access.groupMembers?.(i.id);
                return members ? { ...compactItem(i), members: members.map((m) => ({
                    id: m.id, status: m.status, ...(m.title ? { title: m.title } : {}), marker: memberMarkerText(m), ...(m.chosen ? { chosen: true } : {}),
                })) } : compactItem(i);
            });
        const run = typeof input.run === 'string' && input.run.trim() ? input.run.trim() : undefined;
        const perRun = access.runSettings ? access.runSettings(run) : undefined;
        return JSON.stringify({
            ok: true,
            ...(perRun
                ? {
                    run: perRun.run,
                    autoSendEnabled: perRun.settings.autoSend,
                    settings: perRun.settings,
                    runs: perRun.runs,
                }
                : { autoSendEnabled: access.autoSendEnabled() }),
            pendingCount: access.pendingCount(),
            totalCount: items.length,
            items,
        }, null, 2);
    } catch (e) {
        return err((e as Error).message);
    }
}

export const LIST_QUEUE_DESCRIPTION =
    'List queue items with status, ids, their `kind` (todo, group, prefix, iteration, chat, prompt), the process run each belongs to, ' +
    '`iterationProfile` on a sending walk whose running todo names its own profile, `keeperKind` on an item of the ' +
    'informed session, `waitsFor` on an item held for it (its read-in, what-changed prompts, compaction), and ' +
    'follow-up counts. **Default excludes `sent` items** — pass ' +
    '`includeSent: true` to see the whole history. Response includes ' +
    'the queue settings of one process run (`run`, default the window\'s run; each run has its own, its lane sending ' +
    'beside the others): `autoSendEnabled` and all of them as `settings`, every run\'s ' +
    'auto-send as `runs`, and `pendingCount` so the ' +
    'model can see the queue\'s run-loop state at a glance. Items have ' +
    '`textPreview` (first 160 chars) — use `tomAi_listQueue` for browsing, ' +
    'and inspect specific items with the other queue tools using `id`.';

export const LIST_QUEUE_TOOL: SharedToolDefinition<ListQueueInput> = {
    name: 'tomAi_listQueue',
    displayName: 'Queue List',
    description: LIST_QUEUE_DESCRIPTION,
    tags: ['queue', 'tom-ai-chat'],
    readOnly: true,
    inputSchema: {
        type: 'object',
        properties: {
            includeSent: { type: 'boolean', description: 'Default false.' },
            run: { type: 'string', description: 'The process run whose queue settings are reported. Default: the window\'s run.' },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() must be installed by tool-executors.ts"}',
};

// ===========================================================================
// tomAi_sendQueuedPrompt — canonical lifecycle entry
// ===========================================================================

export interface SendQueuedPromptInput {
    queueItemId?: string;
}

export async function sendQueuedPromptImpl(access: PromptQueueAccess, input: SendQueuedPromptInput): Promise<string> {
    try {
        const sent = await access.sendQueuedPrompt({ id: input.queueItemId });
        if (!sent) {
            return err('No pending queued prompt matched. Provide the queueItemId of a staged or pending item.');
        }
        return ok({
            id: sent.id,
            status: sent.status,
            followUpCount: sent.followUps?.length ?? 0,
            ...apiKeyWarning(access, sent.id),
        });
    } catch (e) {
        return err((e as Error).message);
    }
}

export const SEND_QUEUED_PROMPT_DESCRIPTION =
    'Hand a staged or pending queue item to the manager\'s run loop — the ' +
    '**canonical lifecycle entry point**. The manager will then: send pre-' +
    'prompts → wait → send main → wait → send follow-up #1 → wait → … → ' +
    'mark sent. Pass `queueItemId`.' + API_KEY_WARNING_DOC;

export const SEND_QUEUED_PROMPT_TOOL: SharedToolDefinition<SendQueuedPromptInput> = {
    name: 'tomAi_sendQueuedPrompt',
    displayName: 'Send Queued Prompt',
    description: SEND_QUEUED_PROMPT_DESCRIPTION,
    tags: ['queue', 'tom-ai-chat', 'anthropic'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        properties: {
            queueItemId: { type: 'string' },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() must be installed by tool-executors.ts"}',
};

// ===========================================================================
// tomAi_resendQueueItem
// ===========================================================================

export interface ResendQueueItemInput {
    /** The item; not with `allWaiting`. */
    queueItemId?: string;
    /** Continue on this Anthropic profile instead of replaying on the same one (an item stopped for lack of credit or a subscription limit). */
    profileId?: string;
    /** Retry all waiting: every item parked for a limit (of `run`, of `profileId` when given) back to pending in its order. */
    allWaiting?: boolean;
    /** With `allWaiting`: only this run's parked items. */
    run?: string;
}

export async function resendQueueItemImpl(access: PromptQueueAccess, input: ResendQueueItemInput): Promise<string> {
    try {
        if (input.allWaiting === true) {
            if (!access.retryAllWaiting) { return err('Retry all waiting is not available here.'); }
            const profile = typeof input.profileId === 'string' && input.profileId.trim() ? input.profileId.trim() : undefined;
            const released = await access.retryAllWaiting({ ...(input.run ? { run: input.run } : {}), ...(profile ? { profileId: profile } : {}) });
            return ok({ released, count: released.length, ...(input.run ? { run: input.run } : {}), ...(profile ? { profileId: profile } : {}) });
        }
        if (!input.queueItemId) { return err('`queueItemId` is required (or `allWaiting: true`).'); }
        // Read before the send: a send clears what the stop recorded.
        const before = access.getById(input.queueItemId);
        const limited = before?.subscriptionLimit;
        const stopped = before?.outOfBudget;
        const profileId = typeof input.profileId === 'string' ? input.profileId.trim() : '';
        if (profileId) {
            if (!access.continueOnProfile) { return err('Continuing on another profile is not available here.'); }
            await access.continueOnProfile(input.queueItemId, profileId);
        } else {
            await access.resendLastPrompt(input.queueItemId);
        }
        const item = access.getById(input.queueItemId);
        if (!item) { return err(`Queue item "${input.queueItemId}" not found after resend.`); }
        return ok({
            id: input.queueItemId,
            status: item.status,
            transport: 'anthropic',
            anthropicProfileId: item.anthropicProfileId || null,
            anthropicConfigId: item.anthropicConfigId || null,
            lastDispatched: item.lastDispatched || null,
            warning: item.warning || null,
            ...(profileId ? { continuedOn: profileId, budgetFallback: item.budgetFallback ?? null } : {}),
            ...(limited ? {
                subscriptionLimit: limited,
                note: profileId
                    ? `The item had stopped at the ${limited.limitType} subscription limit of ${limited.profileName ?? limited.profileId} (resets ${limited.resetLabel}); it continues on ${profileId} with the out-of-budget prompt, and its later stages run there too.`
                    : `The item had stopped at the ${limited.limitType} subscription limit of ${limited.profileName ?? limited.profileId} (resets ${limited.resetLabel}): this resend tries the same profile, which is refused again before the reset. Pass \`profileId\` to continue on another profile${limited.suggestedProfileId ? ` (its fallback: ${limited.suggestedProfileId})` : ''}.`,
            } : {}),
            ...(stopped ? {
                outOfBudget: stopped,
                note: profileId
                    ? `The item had stopped for lack of credit on ${stopped.profileName ?? stopped.profileId}; it continues on ${profileId} with the out-of-budget prompt, and its later stages run there too.`
                    : `The item had stopped for lack of credit on ${stopped.profileName ?? stopped.profileId}: this resend replays it on the same profile, which only works once there is credit again. Pass \`profileId\` to continue on another profile${stopped.suggestedProfileId ? ` (its fallback: ${stopped.suggestedProfileId})` : ''}.`,
            } : {}),
        });
    } catch (e) {
        return err((e as Error).message);
    }
}

export const RESEND_QUEUE_ITEM_DESCRIPTION =
    'Re-send the **last dispatched stage** (pre-prompt / main / follow-up) of ' +
    'a queue item without touching repetition counters. Use to recover from ' +
    'rate-limit, quota-exceeded, overload, or interrupted responses — the ' +
    'manager picks up where it left off without losing loop state. ' +
    '**Distinct from `tomAi_addQueueItem`**: resend reuses the SAME item id ' +
    'and re-runs the previous stage; adding a new item starts fresh. The item ' +
    'must have a recorded `lastDispatched` (i.e. it was previously sent at ' +
    'least once); resend on a never-sent item is an error. An item stopped for ' +
    'lack of credit (its answer carries `outOfBudget`): pass `profileId` to ' +
    'continue it on another Anthropic profile — the stopped stage is sent as ' +
    'the out-of-budget prompt (what stopped where, the session\'s live trail, ' +
    'the original prompt), in the item\'s session unless that profile cannot ' +
    'continue its conversation (then `default`), and its later stages run on ' +
    'that profile too; without it the same profile is tried again. The same for ' +
    'an item stopped by a subscription limit (weekly / 5-hour; its answer carries ' +
    '`subscriptionLimit`, it resumes by itself at the reset). `allWaiting: true` ' +
    '(no `queueItemId`) is Retry all waiting: every item parked for a limit — of ' +
    '`run`, of `profileId` when given — back to pending in its order (`released`).';

export const RESEND_QUEUE_ITEM_TOOL: SharedToolDefinition<ResendQueueItemInput> = {
    name: 'tomAi_resendQueueItem',
    displayName: 'Queue Resend Last Prompt',
    description: RESEND_QUEUE_ITEM_DESCRIPTION,
    tags: ['queue', 'tom-ai-chat', 'anthropic'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        properties: {
            queueItemId: { type: 'string', description: 'The item; required unless `allWaiting`.' },
            profileId: { type: 'string', description: 'Continue on this Anthropic profile (an item stopped for lack of credit or a subscription limit), as the queue editor\'s Continue on profile does. With `allWaiting`: only that profile\'s parked items.' },
            allWaiting: { type: 'boolean', description: 'Retry all waiting: every item parked for a limit back to pending in its order (no `queueItemId`).' },
            run: { type: 'string', description: 'With `allWaiting`: only this run\'s parked items.' },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() must be installed by tool-executors.ts"}',
};

// ===========================================================================
// tomAi_setQueueItemStatus
// ===========================================================================

export interface SetQueueItemStatusInput {
    queueItemId: string;
    status: 'staged' | 'pending';
}

export async function setQueueItemStatusImpl(access: PromptQueueAccess, input: SetQueueItemStatusInput): Promise<string> {
    try {
        if (!input.queueItemId || !input.status) {
            return err('`queueItemId` and `status` are both required.');
        }
        const ok2 = access.setStatus(input.queueItemId, input.status);
        if (!ok2) { return err(`Unable to set status for "${input.queueItemId}".`); }
        return ok({ id: input.queueItemId, status: input.status });
    } catch (e) {
        return err((e as Error).message);
    }
}

export const SET_QUEUE_ITEM_STATUS_DESCRIPTION =
    'Flip queue item status between `staged` (held back from the run loop) ' +
    'and `pending` (eligible for dispatch). Other statuses (`sending`, ' +
    '`sent`, `error`, `decision-needed`, `todo-blocked`, `interrupted`) are state-machine-managed and cannot ' +
    'be set manually — an item held on `decision-needed` is released once its todo has left `decision-needed` ' +
    '(the user sets another status or presses the Q and A editor\'s Answer done, or an agent passes a `status` to ' +
    'tomAi_updateQuestTodo); answering the decisions alone does not release it. One held on `todo-blocked` once the todo that ' +
    'blocks its todo is completed. ' +
    'Use this to temporarily unstage a pending item without removing it.';

export const SET_QUEUE_ITEM_STATUS_TOOL: SharedToolDefinition<SetQueueItemStatusInput> = {
    name: 'tomAi_setQueueItemStatus',
    displayName: 'Queue Set Status',
    description: SET_QUEUE_ITEM_STATUS_DESCRIPTION,
    tags: ['queue', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['queueItemId', 'status'],
        properties: {
            queueItemId: { type: 'string' },
            status: { type: 'string', enum: ['staged', 'pending'] },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() must be installed by tool-executors.ts"}',
};

// ===========================================================================
// tomAi_updateQueueItem
// ===========================================================================

export interface UpdateQueueItemInput {
    queueItemId: string;
    text?: string;
    template?: string;
    repeatCount?: number | string;
    repeatPrefix?: string;
    repeatSuffix?: string;
    templateRepeatCount?: number | string;
    backgroundWaitLimitMinutes?: number;
    walkContinuations?: number;
    transport?: QueueTransport;
    anthropicProfileId?: string;
    anthropicConfigId?: string;
    /** The session the item runs in: a name or a spec ('' = the queue default). */
    session?: QueueSessionInput;
    /** The role the item runs as (a folder of `_ai/roles/`; '' = none of its own). */
    role?: string;
    /** The item's guideline choices (gsel4); {} or null removes them. */
    guidelines?: Record<string, string | string[]> | null;
    /** '' removes it. */
    doneNotificationPrompt?: string;
    doneNotificationDisabled?: boolean;
    /** '' resets to this quest. */
    doneNotificationQuest?: string;
    /** '' resets to the default run. */
    doneNotificationRun?: string;
    /**
     * "Let the next item go first" (vscimpb60e): true lets the next pending item of its lane go before this iteration
     * item (a pending one moves behind it now, a sending one after its running iteration); false cancels an armed one.
     */
    letNextGoFirst?: boolean;
    /** A GROUP item: the members its walk sends (vscimpb129); the others are not sent. */
    groupSelection?: string[];
    /** The work type pin (05_cex3): a process id or `none`; '' removes it. */
    workType?: string;
    /** The process of a todo, group or walk item (02b_rcy4): a process id, `none`, '' the work type. */
    process?: string;
    /** Move the item (staged or pending) to this run of the quest; its session becomes the run's (queuerun1). */
    run?: string;
}

export async function updateQueueItemImpl(access: PromptQueueAccess, input: UpdateQueueItemInput): Promise<string> {
    try {
        if (!input.queueItemId) { return err('`queueItemId` is required.'); }
        const refused = repeatCountRefusal(input.repeatCount, input.templateRepeatCount);
        if (refused) { return refused; }
        const badSession = sessionRefusal(input.session);
        if (badSession) { return badSession; }
        if (!access.getById(input.queueItemId)) {
            return err(`Queue item "${input.queueItemId}" not found.`);
        }
        // Another run first (queuerun1): a refused move changes nothing else.
        let runMove: { from: string; to: string } | undefined;
        if (input.run !== undefined) {
            const to = input.run.trim();
            if (!to) { return err('`run` names a run of the quest.'); }
            if (access.runs) {
                const known = access.runs();
                if (!known.includes(to)) { return err(`The quest has no run "${to}"; its runs: ${known.join(', ') || '(none)'}. tomAi_listProcessRuns lists them.`); }
            }
            if (!access.moveItemToRun) { return err('Moving an item to another run is not available here.'); }
            const from = access.getById(input.queueItemId)?.run ?? DEFAULT_RUN;
            const moved = access.moveItemToRun(input.queueItemId, to);
            if (!moved.ok) { return err(`Queue item "${input.queueItemId}" cannot move to run ${to}: ${moved.reason}.`, { code: 'runMoveRefused' }); }
            if (moved.moved) { runMove = { from, to }; }
        }
        if (input.text !== undefined) {
            await access.updateText(input.queueItemId, input.text);
        }
        if (input.template !== undefined) {
            await access.updateItemTemplate(input.queueItemId, { template: input.template });
        }
        if (input.repeatCount !== undefined || input.repeatPrefix !== undefined ||
            input.repeatSuffix !== undefined || input.templateRepeatCount !== undefined ||
            input.backgroundWaitLimitMinutes !== undefined || input.walkContinuations !== undefined) {
            access.updateItemRepetition(input.queueItemId, {
                repeatCount: input.repeatCount,
                repeatPrefix: input.repeatPrefix,
                repeatSuffix: input.repeatSuffix,
                templateRepeatCount: input.templateRepeatCount,
                ...(input.backgroundWaitLimitMinutes !== undefined ? { backgroundWaitLimitMinutes: input.backgroundWaitLimitMinutes } : {}),
                ...(input.walkContinuations !== undefined ? { walkContinuations: input.walkContinuations } : {}),
            });
        }
        if (input.transport !== undefined || input.anthropicProfileId !== undefined ||
            input.anthropicConfigId !== undefined) {
            access.updateItemTransport(input.queueItemId, {
                transport: input.transport,
                anthropicProfileId: input.anthropicProfileId,
                anthropicConfigId: input.anthropicConfigId,
            });
        }
        if (input.session !== undefined) {
            if (!access.updateItemSession || !access.updateItemSession(input.queueItemId, input.session)) {
                return err(`The session of queue item "${input.queueItemId}" cannot be changed (only staged or pending items).`);
            }
        }
        if (input.role !== undefined) {
            const badRole = roleRefusal(input.role, access.rolesDir?.());
            if (badRole) { return err(badRole); }
            if (!access.updateItemRole || !access.updateItemRole(input.queueItemId, input.role)) {
                return err(`The role of queue item "${input.queueItemId}" cannot be changed (only staged or pending items).`);
            }
        }
        if (input.guidelines !== undefined) {
            const badGuidelines = guidelinesRefusal(input.guidelines, access.aspectSections);
            if (badGuidelines) { return err(badGuidelines); }
            if (!access.updateItemGuidelines || !access.updateItemGuidelines(input.queueItemId, normalizeAspectChoices(input.guidelines))) {
                return err(`The guideline choices of queue item "${input.queueItemId}" cannot be changed (only staged or pending items).`);
            }
        }
        if (input.doneNotificationQuest !== undefined || input.doneNotificationRun !== undefined) {
            const current = access.getById(input.queueItemId);
            const badTarget = doneNotificationTargetRefusal(access,
                input.doneNotificationQuest ?? current?.doneNotificationQuest, input.doneNotificationRun ?? current?.doneNotificationRun);
            if (badTarget) { return err(badTarget); }
        }
        if (input.doneNotificationPrompt !== undefined || input.doneNotificationDisabled !== undefined
            || input.doneNotificationQuest !== undefined || input.doneNotificationRun !== undefined) {
            const changed = access.updateItemDoneNotification?.(input.queueItemId, {
                ...(input.doneNotificationPrompt !== undefined ? { prompt: input.doneNotificationPrompt } : {}),
                ...(input.doneNotificationDisabled !== undefined ? { disabled: input.doneNotificationDisabled } : {}),
                ...(input.doneNotificationQuest !== undefined ? { quest: input.doneNotificationQuest } : {}),
                ...(input.doneNotificationRun !== undefined ? { run: input.doneNotificationRun } : {}),
            });
            if (!changed) {
                return err(`The done-notification of queue item "${input.queueItemId}" cannot be changed (the item is finished).`);
            }
        }
        if (input.groupSelection !== undefined) {
            if (!Array.isArray(input.groupSelection) || input.groupSelection.some((m) => typeof m !== 'string')) {
                return err('`groupSelection` is a list of member ids.');
            }
            const members = access.groupMembers?.(input.queueItemId);
            if (!members) { return err(`Queue item "${input.queueItemId}" walks no group or prefix: \`groupSelection\` is refused.`); }
            const unknown = input.groupSelection.filter((m) => !members.some((x) => x.id === m));
            if (unknown.length) { return err(`Not members of the group: ${unknown.join(', ')}. Its members: ${members.map((m) => m.id).join(', ')}.`); }
            if (!access.setGroupSelection?.(input.queueItemId, { checked: input.groupSelection })) {
                return err(`The selection of queue item "${input.queueItemId}" cannot be changed (only staged, pending or sending items).`);
            }
        }
        let workTypeProposal: string | undefined;
        // The process of a todo, group or walk item (02b_rcy4): a process id, `none`, '' back to the work type.
        if (input.process !== undefined) {
            const current = access.getById(input.queueItemId)!;
            const unit = queuedUnitOf(current.repeatCount);
            if (!unit) { return err(`Queue item "${input.queueItemId}" queues no todo, group or <prefix>* walk: \`process\` names the process of one.`, { code: 'invalidProcess' }); }
            if (input.workType !== undefined) { return err('Give `process` or `workType`, not both.', { code: 'invalidProcess' }); }
            if (!access.updateItemWorkType) { return err('`process` is not available here.', { code: 'invalidProcess' }); }
            const chosen = choiceOfArgument(input.process);
            let pin = chosen.choice === 'none' ? WORK_TYPE_NONE : '';
            let choice = chosen.choice;
            if (chosen.process) {
                const refusal = access.processChoiceRefusal?.(unit, current.run ?? access.windowRun?.() ?? DEFAULT_RUN, chosen.process);
                if (refusal) { return err(`${refusal.error}.`, { code: refusal.code }); }
                pin = chosen.process;
                if (unit.kind !== 'walk' && access.checkWorkTypePin) {
                    const checked = await access.checkWorkTypePin(current, chosen.process);
                    if (!checked.ok) { return err(checked.error, { code: checked.code, ...(checked.fitting ? { fitting: checked.fitting } : {}) }); }
                    if (checked.asked) { workTypeProposal = checked.proposal; }
                    pin = checked.value;
                    choice = choiceOfPin(checked.value);
                }
            }
            if (!access.updateItemWorkType(input.queueItemId, pin, choice)) {
                return err(`The process of queue item "${input.queueItemId}" cannot be changed (only staged or pending items that have not started).`);
            }
        }
        if (input.workType !== undefined) {
            if (!access.updateItemWorkType) { return err('`workType` is not available here.', { code: 'invalidWorkType' }); }
            let value = input.workType.trim();
            if (value) {
                const current = access.getById(input.queueItemId)!;
                if (!access.checkWorkTypePin) { return err('`workType` is not available here.', { code: 'invalidWorkType' }); }
                const pin = await access.checkWorkTypePin(current, value);
                if (!pin.ok) { return err(pin.error, { code: pin.code, ...(pin.fitting ? { fitting: pin.fitting } : {}) }); }
                if (pin.asked) { workTypeProposal = pin.proposal; }
                value = pin.value;
            }
            if (!access.updateItemWorkType(input.queueItemId, value)) {
                return err(`The work type of queue item "${input.queueItemId}" cannot be changed (only staged or pending items that have not started).`);
            }
        }
        let letNextGoFirst: { mode: string; behind?: string } | undefined;
        if (input.letNextGoFirst !== undefined) {
            const armed = access.getById(input.queueItemId)?.yieldAfterIteration === true;
            // true on an armed item and false on an unarmed one change nothing.
            if (input.letNextGoFirst !== armed) {
                const r = access.letNextGoFirst?.(input.queueItemId);
                if (!r) { return err('Let the next item go first is not available here.'); }
                if (!r.ok) { return err(`Let the next item go first: ${r.reason}.`); }
                letNextGoFirst = { mode: r.mode, ...(r.behind ? { behind: r.behind } : {}) };
            }
        }
        const updated = access.getById(input.queueItemId);
        return ok({
            ...(runMove ? { run: runMove } : {}),
            ...(letNextGoFirst ? { letNextGoFirst } : {}),
            ...(input.process !== undefined ? { process: updated?.workType ?? null, processChoice: updated?.processChoice ?? null, ...(workTypeProposal !== undefined && input.workType === undefined ? { processProposal: workTypeProposal, processDecidedBy: 'user' } : {}) } : {}),
            ...(input.workType !== undefined ? { workType: updated?.workType ?? null, ...(workTypeProposal !== undefined ? { workTypeProposal, workTypeDecidedBy: 'user' } : {}) } : {}),
            ...(input.groupSelection !== undefined ? { members: (access.groupMembers?.(input.queueItemId) ?? []).map((m) => ({ id: m.id, marker: memberMarkerText(m) })) } : {}),
            id: input.queueItemId,
            status: updated?.status,
            template: updated?.template,
            repeatCount: updated?.repeatCount ?? null,
            templateRepeatCount: updated?.templateRepeatCount ?? null,
            transport: 'anthropic',
            ...(updated?.doneNotificationPrompt ? { doneNotificationPrompt: updated.doneNotificationPrompt, doneNotificationDisabled: !!updated.doneNotificationDisabled } : {}),
            ...(updated?.doneNotificationQuest ? { doneNotificationQuest: updated.doneNotificationQuest } : {}),
            ...(updated?.doneNotificationRun ? { doneNotificationRun: updated.doneNotificationRun } : {}),
            ...apiKeyWarning(access, input.queueItemId),
            ...itemGuidelineWarnings(access, input.guidelines ? input.queueItemId : undefined),
        });
    } catch (e) {
        return err((e as Error).message);
    }
}

export const UPDATE_QUEUE_ITEM_DESCRIPTION =
    'Update an editable queue item: text, template, main-prompt repetition ' +
    '(count/prefix/suffix), templateRepeatCount, the Anthropic profile and ' +
    'configuration. **Only editable in ' +
    '`staged` / `pending` states** — items in `sending`/`sent`/`error` are ' +
    'frozen. `repeatCount`/`templateRepeatCount` accept literal numbers or ' +
    'chat-variable names. To change pre-prompts use `tomAi_updateQueuePrePrompt`; ' +
    'for follow-ups use `tomAi_updateQueueFollowUp`. `doneNotificationPrompt` (\'\' removes it), ' +
    '`doneNotificationDisabled` and where the notification goes (`doneNotificationQuest`, `doneNotificationRun`; \'\' resets) ' +
    'can be changed until the item is finished, also while it is sending. ' +
    '`letNextGoFirst: true` on a pending or sending iteration item (a `<prefix>*` walk or a repeat count), or on a held ' +
    'item (todo-blocked, decision-needed), lets the next pending item of its lane go first — a pending or held one moves ' +
    'behind it now (a held one keeps its hold), a sending one after its running iteration, the walk resuming after it; ' +
    '`false` cancels it. Refused without a following item in its lane. ' +
    '`groupSelection: [ids]`: the todos a GROUP item\'s or a `<prefix>*` walk sends (staged, pending or sending). ' +
    '`run`: moves a staged or pending item to that run of the quest (the end of its queue, its session renamed to the ' +
    'run\'s `<session>@<run>`); refused for a sending item and an item of a Proceed run.';

export const UPDATE_QUEUE_ITEM_TOOL: SharedToolDefinition<UpdateQueueItemInput> = {
    name: 'tomAi_updateQueueItem',
    displayName: 'Queue Update Item',
    description: UPDATE_QUEUE_ITEM_DESCRIPTION,
    tags: ['queue', 'tom-ai-chat', 'anthropic'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['queueItemId'],
        properties: {
            queueItemId: { type: 'string' },
            text: { type: 'string' },
            template: { type: 'string' },
            repeatCount: { description: REPEAT_COUNT_DOC },
            repeatPrefix: { type: 'string' },
            repeatSuffix: { type: 'string' },
            templateRepeatCount: { description: 'Literal number or chat-variable name.' },
            backgroundWaitLimitMinutes: { type: 'number', description: "The longest a turn of the item waits for its own background work (background tasks / command streams) before it ends with a hint naming what still runs, in minutes; 0 = no wait. Unset: the profile's limit, else 360 (6 h). A negative number clears it." },
            walkContinuations: { type: 'number', description: "Continuations a `<prefix>*` walk iteration gets when its todo is not completed after the turn (sent into the same session; then the item stops as needs attention). Unset: the queue's walk-continuations, default 2; 0 = none." },
            transport: { type: 'string', enum: ['anthropic'], description: 'The one transport; may be left out.' },
            anthropicProfileId: { type: 'string' },
            anthropicConfigId: { type: 'string' },
            session: SESSION_SCHEMA,
            role: ROLE_SCHEMA,
            ...GUIDELINES_SCHEMA,
            doneNotificationPrompt: { type: 'string', description: DONE_NOTIFICATION_DOC },
            doneNotificationQuest: { type: 'string', description: DONE_NOTIFICATION_QUEST_DOC },
            doneNotificationRun: { type: 'string', description: DONE_NOTIFICATION_RUN_DOC },
            doneNotificationDisabled: { type: 'boolean', description: 'Keep the done-notification prompt but do not queue it.' },
            letNextGoFirst: { type: 'boolean', description: 'An iteration item, or a held one, lets the next pending item of its lane go first (a sending one after its running iteration); false cancels it.' },
            groupSelection: { type: 'array', items: { type: 'string' }, description: 'A GROUP item (or a `<prefix>*` walk): the member (todo) ids its walk sends, in the walk\'s order; the others still to come are not sent.' },
            workType: { type: 'string', description: `${WORK_TYPE_PIN_DOC} '' removes it.` },
            process: { type: 'string', description: 'The process of a todo, group or <prefix>* walk item: a process id, `none`, \'\' for the work type (looked up when it runs); checked as on tomAi_addQueueItem; only staged or pending items that have not started.' },
            run: { type: 'string', description: 'Move a staged or pending item to this run of the quest (tomAi_listProcessRuns): the end of its queue, its session renamed to the run\'s. Refused for a sending item and an item of a Proceed run.' },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() must be installed by tool-executors.ts"}',
};

// ===========================================================================
// tomAi_removeQueueItem
// ===========================================================================

export interface RemoveQueueItemInput { queueItemId: string }

export async function removeQueueItemImpl(access: PromptQueueAccess, input: RemoveQueueItemInput): Promise<string> {
    try {
        if (!input.queueItemId) { return err('`queueItemId` is required.'); }
        access.remove(input.queueItemId);
        return ok({ deletedId: input.queueItemId });
    } catch (e) {
        return err((e as Error).message);
    }
}

export const REMOVE_QUEUE_ITEM_DESCRIPTION =
    'Remove a queue item by id. **Idempotent** — succeeds whether the item ' +
    'existed or not (the manager treats removal of a missing id as a no-op). ' +
    'Use `tomAi_setQueueItemStatus` to temporarily unstage instead of ' +
    'removing; use this when you want the item gone permanently.';

export const REMOVE_QUEUE_ITEM_TOOL: SharedToolDefinition<RemoveQueueItemInput> = {
    name: 'tomAi_removeQueueItem',
    displayName: 'Queue Remove Item',
    description: REMOVE_QUEUE_ITEM_DESCRIPTION,
    tags: ['queue', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['queueItemId'],
        properties: { queueItemId: { type: 'string' } },
    },
    execute: async () => '{"ok":false,"error":"execute() must be installed by tool-executors.ts"}',
};

// ===========================================================================
// Pre-prompt tools (3): add / update / remove
// ===========================================================================

export interface AddQueuePrePromptInput {
    queueItemId: string;
    text: string;
    template?: string;
    transport?: QueueTransport;
    anthropicProfileId?: string;
    anthropicConfigId?: string;
}

export async function addQueuePrePromptImpl(access: PromptQueueAccess, input: AddQueuePrePromptInput): Promise<string> {
    try {
        if (!input.queueItemId || !input.text) {
            return err('`queueItemId` and `text` are both required.');
        }
        const ok2 = access.addPrePrompt(input.queueItemId, input.text, input.template, {
            transport: input.transport,
            anthropicProfileId: input.anthropicProfileId,
            anthropicConfigId: input.anthropicConfigId,
        });
        if (!ok2) { return err('Could not add pre-prompt (item not found or not editable).'); }
        const updated = access.getById(input.queueItemId);
        return ok({
            queueItemId: input.queueItemId,
            prePromptCount: updated?.prePrompts?.length ?? 0,
            ...apiKeyWarning(access, input.queueItemId),
        });
    } catch (e) {
        return err((e as Error).message);
    }
}

export const ADD_QUEUE_PRE_PROMPT_DESCRIPTION =
    'Append a pre-prompt to an existing staged/pending queue item. ' +
    '**Pre-prompts run BEFORE the main prompt**, in insertion order, each ' +
    'waiting for its own answer before the next ' +
    'fires. Use `tomAi_updateQueuePrePrompt` to add a `repeatCount` after ' +
    'creation. It runs with the item\'s profile; override per pre-prompt ' +
    'with `anthropicProfileId`.' + API_KEY_WARNING_DOC;

export const ADD_QUEUE_PRE_PROMPT_TOOL: SharedToolDefinition<AddQueuePrePromptInput> = {
    name: 'tomAi_addQueuePrePrompt',
    displayName: 'Add Pre-Prompt',
    description: ADD_QUEUE_PRE_PROMPT_DESCRIPTION,
    tags: ['queue', 'pre-prompt', 'tom-ai-chat', 'anthropic'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['queueItemId', 'text'],
        properties: {
            queueItemId: { type: 'string' },
            text: { type: 'string' },
            template: { type: 'string' },
            transport: { type: 'string', enum: ['anthropic'], description: 'The one transport; may be left out.' },
            anthropicProfileId: { type: 'string' },
            anthropicConfigId: { type: 'string' },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() must be installed by tool-executors.ts"}',
};

// ---

export interface UpdateQueuePrePromptInput {
    queueItemId: string;
    index: number;
    text?: string;
    template?: string;
    repeatCount?: number | string;
    transport?: QueueTransport;
    anthropicProfileId?: string;
    anthropicConfigId?: string;
}

export async function updateQueuePrePromptImpl(access: PromptQueueAccess, input: UpdateQueuePrePromptInput): Promise<string> {
    try {
        if (!input.queueItemId || typeof input.index !== 'number') {
            return err('`queueItemId` and zero-based `index` are both required.');
        }
        const refusedPre = repeatCountRefusal(input.repeatCount);
        if (refusedPre) { return refusedPre; }
        const ok2 = access.updatePrePrompt(input.queueItemId, input.index, {
            text: input.text,
            template: input.template,
            repeatCount: input.repeatCount,
            transport: input.transport,
            anthropicProfileId: input.anthropicProfileId,
            anthropicConfigId: input.anthropicConfigId,
        });
        if (!ok2) { return err('Could not update pre-prompt (item/index not found or item not editable).'); }
        return ok({ queueItemId: input.queueItemId, index: input.index, ...apiKeyWarning(access, input.queueItemId) });
    } catch (e) {
        return err((e as Error).message);
    }
}

export const UPDATE_QUEUE_PRE_PROMPT_DESCRIPTION =
    'Patch fields on an existing pre-prompt by **zero-based index** within ' +
    'the item\'s pre-prompt array. Same field surface as the create form plus ' +
    '`repeatCount`. Reordering is NOT supported — remove and re-add.';

export const UPDATE_QUEUE_PRE_PROMPT_TOOL: SharedToolDefinition<UpdateQueuePrePromptInput> = {
    name: 'tomAi_updateQueuePrePrompt',
    displayName: 'Update Pre-Prompt',
    description: UPDATE_QUEUE_PRE_PROMPT_DESCRIPTION,
    tags: ['queue', 'pre-prompt', 'tom-ai-chat', 'anthropic'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['queueItemId', 'index'],
        properties: {
            queueItemId: { type: 'string' },
            index: { type: 'number', description: 'Zero-based pre-prompt index.' },
            text: { type: 'string' },
            template: { type: 'string' },
            repeatCount: { description: REPEAT_COUNT_DOC },
            transport: { type: 'string', enum: ['anthropic'], description: 'The one transport; may be left out.' },
            anthropicProfileId: { type: 'string' },
            anthropicConfigId: { type: 'string' },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() must be installed by tool-executors.ts"}',
};

// ---

export interface RemoveQueuePrePromptInput {
    queueItemId: string;
    index: number;
}

export async function removeQueuePrePromptImpl(access: PromptQueueAccess, input: RemoveQueuePrePromptInput): Promise<string> {
    try {
        if (!input.queueItemId || typeof input.index !== 'number') {
            return err('`queueItemId` and zero-based `index` are both required.');
        }
        const ok2 = access.removePrePrompt(input.queueItemId, input.index);
        if (!ok2) { return err('Could not remove pre-prompt (item/index not found or item not editable).'); }
        return ok({ queueItemId: input.queueItemId, index: input.index });
    } catch (e) {
        return err((e as Error).message);
    }
}

export const REMOVE_QUEUE_PRE_PROMPT_DESCRIPTION =
    'Remove a pre-prompt by **zero-based index**. Subsequent pre-prompts ' +
    'shift down by one — re-issue `tomAi_listQueue` if you need fresh indices.';

export const REMOVE_QUEUE_PRE_PROMPT_TOOL: SharedToolDefinition<RemoveQueuePrePromptInput> = {
    name: 'tomAi_removeQueuePrePrompt',
    displayName: 'Remove Pre-Prompt',
    description: REMOVE_QUEUE_PRE_PROMPT_DESCRIPTION,
    tags: ['queue', 'pre-prompt', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['queueItemId', 'index'],
        properties: {
            queueItemId: { type: 'string' },
            index: { type: 'number' },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() must be installed by tool-executors.ts"}',
};

// ===========================================================================
// Follow-up tools (3): add / update / remove
// ===========================================================================

export interface AddQueueFollowUpInput {
    queueItemId?: string;
    text: string;
    template?: string;
    repeatCount?: number | string;
    transport?: QueueTransport;
    anthropicProfileId?: string;
    anthropicConfigId?: string;
}

export async function addQueueFollowUpImpl(access: PromptQueueAccess, input: AddQueueFollowUpInput): Promise<string> {
    try {
        if (!input.text) { return err('`text` is required.'); }
        const refusedFollow = repeatCountRefusal(input.repeatCount);
        if (refusedFollow) { return refusedFollow; }
        const item = input.queueItemId ? access.getById(input.queueItemId) : undefined;
        if (!item) {
            return err('Queue item not found. Provide the queueItemId of an existing queued/sending item.');
        }
        const follow = access.addFollowUpPrompt(item.id, {
            originalText: input.text,
            template: input.template,
            transport: input.transport,
            anthropicProfileId: input.anthropicProfileId,
            anthropicConfigId: input.anthropicConfigId,
        });
        if (!follow) { return err('Failed to add follow-up prompt.'); }
        // The manager's addFollowUpPrompt doesn't accept repeatCount — patch via update if provided.
        if (input.repeatCount !== undefined) {
            access.updateFollowUpPrompt(item.id, follow.id, { repeatCount: input.repeatCount });
        }
        const updated = access.getById(item.id);
        return ok({
            queueItemId: item.id,
            followUpId: follow.id,
            followUpCount: updated?.followUps?.length ?? 0,
            ...apiKeyWarning(access, item.id),
        });
    } catch (e) {
        return err((e as Error).message);
    }
}

export const ADD_QUEUE_FOLLOW_UP_DESCRIPTION =
    'Append a follow-up to an existing queue item. **Follow-ups run AFTER the ' +
    'main prompt**, in insertion order — the manager sends follow-up #1, ' +
    'waits for its answer, sends #2, etc., until done. `repeatCount` ' +
    'is accepted here. Pass `queueItemId` to target the item. It runs with ' +
    'the item\'s profile; override per follow-up with `anthropicProfileId`.' + API_KEY_WARNING_DOC;

export const ADD_QUEUE_FOLLOW_UP_TOOL: SharedToolDefinition<AddQueueFollowUpInput> = {
    name: 'tomAi_addQueueFollowUp',
    displayName: 'Add Follow-Up Prompt',
    description: ADD_QUEUE_FOLLOW_UP_DESCRIPTION,
    tags: ['queue', 'follow-up', 'tom-ai-chat', 'anthropic'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['text'],
        properties: {
            queueItemId: { type: 'string' },
            text: { type: 'string' },
            template: { type: 'string' },
            repeatCount: { description: REPEAT_COUNT_DOC },
            transport: { type: 'string', enum: ['anthropic'], description: 'The one transport; may be left out.' },
            anthropicProfileId: { type: 'string' },
            anthropicConfigId: { type: 'string' },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() must be installed by tool-executors.ts"}',
};

// ---

export interface UpdateQueueFollowUpInput {
    queueItemId: string;
    followUpId: string;
    text?: string;
    template?: string;
    repeatCount?: number | string;
    transport?: QueueTransport;
    anthropicProfileId?: string;
    anthropicConfigId?: string;
}

export async function updateQueueFollowUpImpl(access: PromptQueueAccess, input: UpdateQueueFollowUpInput): Promise<string> {
    try {
        if (!input.queueItemId || !input.followUpId) {
            return err('`queueItemId` and `followUpId` are both required.');
        }
        const refusedUpd = repeatCountRefusal(input.repeatCount);
        if (refusedUpd) { return refusedUpd; }
        const ok2 = access.updateFollowUpPrompt(input.queueItemId, input.followUpId, {
            originalText: input.text,
            template: input.template,
            repeatCount: input.repeatCount,
            transport: input.transport,
            anthropicProfileId: input.anthropicProfileId,
            anthropicConfigId: input.anthropicConfigId,
        });
        if (!ok2) { return err('Queue item or follow-up not found.'); }
        return ok({ queueItemId: input.queueItemId, followUpId: input.followUpId, ...apiKeyWarning(access, input.queueItemId) });
    } catch (e) {
        return err((e as Error).message);
    }
}

export const UPDATE_QUEUE_FOLLOW_UP_DESCRIPTION =
    'Update fields on an existing follow-up by its id: text, template, ' +
    'repeat count, profile. **Targeted by `followUpId`** ' +
    '(NOT by index — follow-ups have stable ids the manager generates). ' +
    'Get follow-up ids from the `followUps[].id` array in a queue item ' +
    'inspection.';

export const UPDATE_QUEUE_FOLLOW_UP_TOOL: SharedToolDefinition<UpdateQueueFollowUpInput> = {
    name: 'tomAi_updateQueueFollowUp',
    displayName: 'Queue Update Follow-Up',
    description: UPDATE_QUEUE_FOLLOW_UP_DESCRIPTION,
    tags: ['queue', 'follow-up', 'tom-ai-chat', 'anthropic'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['queueItemId', 'followUpId'],
        properties: {
            queueItemId: { type: 'string' },
            followUpId: { type: 'string' },
            text: { type: 'string' },
            template: { type: 'string' },
            repeatCount: { description: REPEAT_COUNT_DOC },
            transport: { type: 'string', enum: ['anthropic'], description: 'The one transport; may be left out.' },
            anthropicProfileId: { type: 'string' },
            anthropicConfigId: { type: 'string' },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() must be installed by tool-executors.ts"}',
};

// ---

export interface RemoveQueueFollowUpInput {
    queueItemId: string;
    followUpId: string;
}

export async function removeQueueFollowUpImpl(access: PromptQueueAccess, input: RemoveQueueFollowUpInput): Promise<string> {
    try {
        if (!input.queueItemId || !input.followUpId) {
            return err('`queueItemId` and `followUpId` are both required.');
        }
        const ok2 = access.removeFollowUpPrompt(input.queueItemId, input.followUpId);
        if (!ok2) { return err('Queue item or follow-up not found.'); }
        return ok({ queueItemId: input.queueItemId, followUpId: input.followUpId });
    } catch (e) {
        return err((e as Error).message);
    }
}

export const REMOVE_QUEUE_FOLLOW_UP_DESCRIPTION =
    'Remove a follow-up by its id from a queue item. Remaining follow-ups ' +
    'keep their original ids (no shifting like with pre-prompt indices).';

export const REMOVE_QUEUE_FOLLOW_UP_TOOL: SharedToolDefinition<RemoveQueueFollowUpInput> = {
    name: 'tomAi_removeQueueFollowUp',
    displayName: 'Queue Remove Follow-Up',
    description: REMOVE_QUEUE_FOLLOW_UP_DESCRIPTION,
    tags: ['queue', 'follow-up', 'tom-ai-chat'],
    readOnly: false,
    inputSchema: {
        type: 'object',
        required: ['queueItemId', 'followUpId'],
        properties: {
            queueItemId: { type: 'string' },
            followUpId: { type: 'string' },
        },
    },
    execute: async () => '{"ok":false,"error":"execute() must be installed by tool-executors.ts"}',
};

// ===========================================================================
// Master list
// ===========================================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const PROMPT_QUEUE_TOOLS: SharedToolDefinition<any>[] = [
    ADD_QUEUE_ITEM_TOOL,
    LIST_QUEUE_TOOL,
    SEND_QUEUED_PROMPT_TOOL,
    RESEND_QUEUE_ITEM_TOOL,
    SET_QUEUE_ITEM_STATUS_TOOL,
    UPDATE_QUEUE_ITEM_TOOL,
    REMOVE_QUEUE_ITEM_TOOL,
    ADD_QUEUE_PRE_PROMPT_TOOL,
    UPDATE_QUEUE_PRE_PROMPT_TOOL,
    REMOVE_QUEUE_PRE_PROMPT_TOOL,
    ADD_QUEUE_FOLLOW_UP_TOOL,
    UPDATE_QUEUE_FOLLOW_UP_TOOL,
    REMOVE_QUEUE_FOLLOW_UP_TOOL,
];
