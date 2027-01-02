/**
 * Prompt Queue Manager (§3.2)
 *
 * Manages an ordered queue of prompts sent through the Anthropic handler.
 * Supports auto-send on answer detection, manual reordering,
 * and integration with the Timer system.
 */

import { checkKeeperPrompt, KEEPER_PROMPT_TOKEN_BUDGET, parseRefusalSizes } from '../services/keeperOverLimit';
import { partnerOfMember } from '../utils/releaseTodoMembers';
import { canUpdateRunningPrompt, sendUpdateToRunningPrompt } from '../services/agentSdkLiveInputs';
import { mergeDependencyUpdate } from '../services/dependencyEvents';
import { intakeInboxEvent, withStageDigest } from '../services/releaseEventHooks';
import { DEFAULT_RUN, STANDARD_RUNS, coordinatorRoleOfRun, isStandardRun, normalizeRun, parseReleaseRunName } from '../utils/processRuns';
import { parseItemProcess, parsePromptOrigin, promptOriginToYaml, promptOriginVariables, type ItemProcess, type PromptOrigin } from '../utils/promptOrigin';
import { todoChatVariablesPlan, todoProfilesRefusal, type TodoChatVariables } from '../utils/todoRunSettings';
import { BUILTIN_RUN_QUEUE_SETTINGS, DEFAULT_RUN_ROLE, DEFAULT_SETTING_FIELDS, RUNS_BY_QUEST_KEY, defaultSettingsDiff, questRunsInFile, readQuestRunQueueSettings, runQueueSettingsToKeys, startWithDefaultsFrom, type RunQueueSettings } from '../utils/runQueueSettings';
import { runQueueSession, runSessionName, sessionBaseName } from '../utils/runSessions';
import { HELD_LANE_STATUSES, itemRun, itemsAheadOfHeld, laneConflict, laneOf, laneSummaries, pickLaneStarts, type LaneSummary, type LaneTarget } from '../utils/queueLanes';
import { runQueueRemovalPlan, type RunQueueRemovalMode } from '../utils/runQueueRemoval';
import { resolveItemTemplate, isRunDefaultChoice, RUN_DEFAULT_TEMPLATE } from '../utils/runDefaultChoice';
import { applyRunDefaultsToItem, runDefaultFieldsOf, type RunDefaultField, type RunDefaultsApplyResult, type RunDefaultsMode } from '../utils/queueRunDefaultsApply';
import * as vscode from 'vscode';
import { normalizeAspectChoices } from '../utils/aspectChoices';
import { renameInChoices, type AspectRename } from '../utils/aspectRename';
import { inheritedProcessRun, parseProcessRun, runInProcessPosition, type ProcessRun } from '../services/processRunContext';
import { livePromptRole, runWithQueueRole } from '../services/queueRoleContext';
import { RoleOverrides, queueItemRoleView, rolesShownInChatVariable, type QueueItemRoleView, type QueueRoleSource } from '../utils/promptRole';
import { markerInsertIndex, openMarkerIds, stepRunProgress, type ProcessMoveSpec, type StepRunProgress, type TodoProcessScope } from '../utils/processMoveMarker';
import { positionKey, type RunnerAction } from '../utils/queuedProcessRunner';
import {
    orderForSlot, withChildInHistory, withHistory, type ProcessHistoryEntry, parseProcessChild, parseAppliedProcessSettings, type AppliedProcessSettings, parseProcessHold, parseProcessProgress, parseQueuedProcess, processSlot, processTodoOf, runBusyBy,
    type ProcessChild, type ProcessHold, type ProcessProgress, type QueuedProcess,
} from '../utils/processItem';
import { PHASE_HOLD_INCONSISTENT, type QueuedProcessService } from '../services/queuedProcessService';
import { describeSettings, processSettingsRuntime } from '../services/processSettingsRuntime';
import { isReviewTodo, isReviewerSession, REVIEW_SWITCH, REVIEWER_ROLE, REVIEWER_SESSION, reviewerSessionName, reviewLine, singleTodoReviewText } from '../utils/reviewSetting';
import type { ProcessChange, ProcessState } from '../utils/processDefinition';
import { revisioningModesOf } from '../utils/processDefinition';
import {
    ALL_RUNS, ALL_WINDOWS, HOLD_WAIT_ASK_MS, TODO_FINISHED_STATUSES, barrierText, barrierVerdict, controlOf, controlVerdict, isControlItem,
    controlText, itemBefore, notYetHeld, parseProcessMoveSpec, readStoredControl, renderNotifyText, storedControl, todoRef, waitTimeText, waitTimeUntil,
    confirmationText, controlProgressRows, controlRequestLabel, namesWithMore,
    type BarrierParticipant, type ControlProgressRow, type ControlReportEntry, type ControlRequestReply, type HoldTarget, type QueueControl,
} from '../utils/queueControlItems';
import { barrierFilesOf, readBarrierParticipant, readBarrierParticipants, removeBarrierParticipant, writeBarrierParticipant } from '../services/queueBarriers';
import { COMMAND_SILENCE_ID, readSilenceRestore, readWorkspaceSilence, silenceBanner, sparedRunOf, writeSilenceRestore, type SilenceRestore, type WorkspaceSilence } from '../services/workspaceSilence';
import { overlayTitle } from '../utils/reloadOverlayRows';
import {
    readAllWindowRoundStates, readReloadRound, readWindowRoundState, ReadyForReloadRegistry, RELOAD_CANCELLED_TEXT, RELOAD_ROUND_MESSAGE,
    windowRoundKey, writeReloadRound, writeWindowRoundState, type ReloadRound, type RoundPrompt, type RoundPromptStatus, type WindowRoundState,
} from '../services/reloadRound';
import { activityLineOf, runActivity, runBusy } from '../utils/runActivity';
import { LiveTrailWriter, type LiveTrailEvent } from '../services/live-trail';
import { REPLY_KEEP_MS, REQUEST_TAKE_LIMIT_MS, type RequestHandle, type RequestReply, type RunControlAction } from '../services/windowRequests';

/** A run of another open window, as a control item sees it (its state file). */
export interface ControlWindowRun {
    run: string;
    /** A turn of it is out and not at a hold point (RunActivity.busy). */
    busy?: boolean;
    /** What it is doing (RunActivity.state): `idle`, `running`, `paused`, … — what a `wait-run` item waits on. */
    state?: string;
    /** Its pending items (RunActivity.pending). */
    pending?: number;
}

/** What an acting control item's host call answers (vscimpb188). */
export type ControlActResult = { ok: true; detail?: string; request?: RequestHandle } | { ok: false; error: string };

/** Another open window of this machine, as a control item sees it. */
export interface ControlWindow {
    windowId: string;
    quest: string;
    runs: ControlWindowRun[];
}

/**
 * What control items need beyond this queue (vscimpb187), installed by the
 * extension at activation (setControlHost): the other open windows of this
 * machine and the requests to them, the notifications, the silence file.
 */
export interface QueueControlHost {
    /** This window's id. */
    ownWindowId(): string;
    /** The other open windows of this machine, with their runs (their state files). */
    windows(): ControlWindow[];
    /**
     * Ask window `windowId` to start / pause / interrupt / resume its run `run` (`'*'`: every run); answers the
     * request (its reply is waited for, vscimpb214), undefined when it could not be written.
     */
    requestRunControl(windowId: string, action: RunControlAction, run: string, opts: { hard: boolean; by: string }): RequestHandle | undefined;
    /** Record the silence (undefined: lifted) and tell every other open window; answers the requests sent. */
    publishSilence(silence: WorkspaceSilence | undefined): RequestHandle[];
    /** The other window's reply to a request, once it took it and answered (read once). */
    replyOf(request: RequestHandle): RequestReply | undefined;
    /** Whether a request still waits to be taken. */
    requestPending(request: RequestHandle): boolean;
    /** Withdraw a request not taken (its item stopped or was removed). */
    withdrawRequest(request: RequestHandle): void;
    /** A message to the user, as tomAi_notifyUser sends it (VS Code, the status bar, Telegram). */
    notify(input: { message: string; title?: string; channel: 'auto' | 'vscode' | 'telegram' | 'statusbar'; urgency: 'info' | 'warning' | 'error' }): Promise<unknown>;
    /** An interrupt waited long for runs to hold: ask the user — stop them now (`hard`) or wait on. */
    holdTimeout(itemId: string, waiting: readonly HoldTarget[]): Promise<'hard' | 'wait'>;
    /** `set-variable`: chat variable `name` of run `run` set to `value` ('' deletes) — in this window (`''`) or window `windowId`. */
    setChatVariable(windowId: string, run: string, name: string, value: string, by: string): Promise<ControlActResult>;
    /** `set-aspect`: the window's choice of aspect `aspect` ('' back to the inherited one) — this window (`''`) or window `windowId`. */
    setAspectChoice(windowId: string, aspect: string, choice: string): Promise<ControlActResult>;
    /** `night-mode`: on or off in this window (`''`) or window `windowId`. */
    setNightMode(windowId: string, on: boolean): Promise<ControlActResult>;
    /** `proceed`: a Proceed of run `run`'s process — in this window (`''`) or window `windowId`. */
    proceed(windowId: string, run: string, by: string): Promise<ControlActResult>;
    /** `send-to-quest`: deliver `send` (tomAi_sendItemToQuest's arguments) to quest `quest`'s window now. */
    sendToQuest(quest: string, send: Record<string, unknown>): Promise<ControlActResult>;
    /** `wait-user`: the checkpoint opened (a USER NOTIFICATIONS row with Continue, and its channel) or passed. */
    checkpoint(info: { itemId: string; run: string; text: string; title?: string; channel?: string; open: boolean }): void;
}

/** A control item's request to another window, with the reply it read (ctrlstuck1: kept over a reload). */
export type ControlRequest = RequestHandle & { reply?: ControlRequestReply };

/** A control item's requests as the queue file keeps them (`control-requests`); undefined when none or malformed. */
function controlRequestsFromYaml(raw: unknown): ControlRequest[] | undefined {
    if (!Array.isArray(raw)) { return undefined; }
    const out = raw.flatMap((r): ControlRequest[] => {
        const o = r as Record<string, unknown>;
        const rep = o?.reply as Record<string, unknown> | undefined;
        const reply = rep && typeof rep.window === 'string' ? { ok: rep.ok !== false, window: rep.window, ...(typeof rep.quest === 'string' ? { quest: rep.quest } : {}), at: typeof rep.at === 'string' ? rep.at : '' } : undefined;
        return o && typeof o.id === 'string' && typeof o.file === 'string' && typeof o.to === 'string'
            ? [{ id: o.id, file: o.file, to: o.to, sentAt: typeof o['sent-at'] === 'number' ? o['sent-at'] : Date.now(), ...(reply ? { reply } : {}) }]
            : [];
    });
    return out.length ? out : undefined;
}

/** A control item's report as the queue file keeps it (`control-report`); undefined when none or malformed. */
function controlReportFromYaml(raw: unknown): ControlReportEntry[] | undefined {
    if (!Array.isArray(raw)) { return undefined; }
    const states = ['confirmed', 'refused', 'unknown', 'withdrawn'];
    const out = raw.flatMap((r): ControlReportEntry[] => {
        const o = r as Record<string, unknown>;
        return o && typeof o.to === 'string' && states.includes(String(o.state))
            ? [{ to: o.to, state: o.state as ControlReportEntry['state'], ...(typeof o.window === 'string' ? { window: o.window } : {}), ...(typeof o.at === 'string' ? { at: o.at } : {}) }]
            : [];
    });
    return out.length ? out : undefined;
}

/** The statuses of an item that keep its run from being idle (what a `wait-run` item waits on). */
const RUN_OPEN_STATUSES: readonly string[] = ['pending', 'sending', 'waiting', 'retry', 'interrupted', 'decision-needed', 'todo-blocked'];

/**
 * Whether `item`'s turn was cut short by a VS Code restart or window reload
 * (pefix14): it was sending a prompt (`awaitingAnswer`, persisted while the
 * prompt is in flight) whose stage is on record (`lastDispatched`). An item
 * sending but idle between two iterations is not: it starts its next
 * iteration as before. A control item holds no turn.
 */
export function isCutShortByRestart(item: Pick<QueuedPrompt, 'status' | 'awaitingAnswer' | 'lastDispatched' | 'control' | 'processMove'>): boolean {
    return item.status === 'sending' && item.awaitingAnswer === true && !!item.lastDispatched && !isControlItem(item);
}

/** A control item's wait abandoned: its status was changed by hand (the queue's status change), or it was removed. */
class ControlWaitAbandoned extends Error {
    constructor(itemId: string) { super(`control item ${itemId}: its wait was abandoned`); }
}
import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { expandTemplate } from '../handlers/promptTemplate';
import { loadSendToChatConfig } from '../handlers/handler_shared';
import {
    readAllEntries,
    writeEntry,
    deleteEntry,
    generateEntryFileName,
    entryIdFromFileName,
    startWatching as startQueueWatching,
    stopWatching as stopQueueWatching,
    onQueueChanged,
    onInboxChanged,
    getQueueFolder,
    trimSentEntries,
    countEntryFiles,
    readQueueSettings,
    writeQueueSettings,
    type QueueEntryFile,
    type QueueFileYaml,
    type QueuePromptYaml,
} from '../storage/queueFileStorage';
import { appendSentRecord, pruneSentTexts, referencedSentTexts, sentRecordsFromYaml, sentRecordsToYaml, sentStageLabel, withComposedTexts, type SentPromptRecord } from '../utils/sentPrompts';
import { debugLog } from '../utils/debugLogger';
import { logQueue, logQueueError, promptPreview } from '../utils/queueLogger';
import { describeQueueSendTarget } from '../utils/queueSendTarget';
import { buildTodoContext, runWithTodoContext, type TodoContext } from '../utils/todoFieldPlaceholders';
import { TodoResolver } from '../utils/todoResolver';
import { groupEndText, groupStartText, parseWalkStage, parseWalkStageRuns, parseWalkStagesDone, promptStageOf, todoFinishedText, walkStageLabel, walkStageRunsToYaml, type PromptStage, type StageTodo, type WalkStage, type WalkStageRun, type WalkStageRunKind, type WalkStagesDone } from '../utils/groupWalkStages';
import { applyQueueDefaultTransportToItem, collectWalkTodos, applyRepeatEditToItem, applyRepetitionAffixes, buildNextTemplateIterationParams, computeRemovalEffect, computeRepeatEditability, convertStagedToPending, decideAdvanceAfterCompletion, emptyTodoIterationReason, isEmptyTodoIterationError, parseTodoWalk, pickNextTodoForIteration, planMainStageDispatch, todoPrefixPatternError, walkableRepeatIds, releaseResolvedDecisionItems, releaseUnblockedTodos, needsAttentionStatus, blockHoldingWalk, resolveResendText, resolveTodoPrefixRepeatCount, shouldAutoPauseOnEmpty, type TodoIterationEntry, type TodoIterationSource, type TodoUnblockPort } from '../utils/queueStep3Utils';
import { todoForStage, todoYamlBlock, withTodoYaml, type IterationStage } from '../utils/todoIterationRecord';
import { applyCrashRecovery } from '../utils/queueCrashRecoveryUtils';
import { mergeQueueReload } from '../utils/queueReloadMergeUtils';
import { applyErrorTransition, applyInterruptForContinuation, applyResetToPending, applyWaitingTransition, clearWaitingState, dispatchWasSuperseded, isWaitingDue, itemHasInFlightProgress, pickInterruptedResume, resolveAnswerContainer } from '../utils/queueErrorTransitions';
import { canSendNow, pausesBeforeNextDispatch, resetItemRunState } from '../utils/queueSendNow';
import { addStageUsage, type ItemSendUsage } from '../utils/usageCost';
import type { LiveTrailTokenCounts } from '../services/live-trail';
import {
    applyBudgetFallback, decideOutOfBudget, isOutOfBudgetFailure, LIMIT_RESUME_NOTE, limitTypeLabel, localResetLabel, outOfBudgetPrompt, subscriptionLimitFromYaml, subscriptionLimitOfText, subscriptionLimitToYaml, UNKNOWN_RESET_WAIT_MS,
    type BudgetFallback, type OutOfBudgetMark, type SubscriptionLimitInfo, type SubscriptionLimitMark,
} from '../utils/outOfBudget';
import { RATE_LIMIT_RESET_SKEW_MS } from '../services/agent-sdk-retry';
import { applyRetryScheduling, applyStopRetrying, clearRetryBookkeeping, computeRetryDecision, fireRetry, isPreviousMessageIdError, isPromptTooLong, isRetryDue, isUnretryableRequestError, rollbackInFlightRepetition, type InFlightRepetition } from '../utils/queueRetryTransitions';
import { parseResetClause } from '../utils/queueResetClause';
import { apiRateLimitClause, readRetryNotBefore } from '../utils/rateLimitHeaders';
import type { RetryWait } from '../utils/retryBudgetLoop';
import { questTodoUnblockPort } from '../utils/questTodoUnblockPort';
import { todoBlockState } from '../utils/todoBlockState';
import { questStatusIndex, untilStatusNow } from '../utils/todoBlockingCascade';
import { effectiveBlock, walkBlockView, type ViewTodo, type WalkBlockContext } from '../utils/walkBlockView';
import { todoQuestsRoot } from '../utils/todoBlockingSync';
import { queuedByFrom, queuedByToYaml, type QueuedBy } from '../utils/queuedBy';
import { onDoneDueAtSettle } from '../utils/todoOnDoneRun';
import { runTodoOnDone, takeDeferredTodoOnDone } from '../services/todoOnDoneRunner';
import { recordTodoAnswer, type TodoAnswerPort } from '../utils/todoLastAnswer';
import { itemToSendBetween, isLoopItem, orderForBetween, toggleSendBetween, nextQueuePosition, runningLoopAbove, topQueuePosition } from '../utils/queueSendBetween';
import { ACTIVE_QUEUE_STATUSES, PARKED_QUEUE_STATUSES, canRelocateQueueItem, laneInsertIndex, queueStatusChoices, type LaneItem, type LanePlace, type ManualQueueStatus } from '../utils/queueStatusChange';
import { orderForYield, yieldTarget, yieldUnavailableReason } from '../utils/queueYield';
import { groupItemMembers, memberDetailsOf, parseGroupSelection, selectionOf, walkPausesAt, withMemberChoice, withSelectionFlags, type GroupMemberView, type GroupSelection, type MemberDetails, type MemberDetailsSource } from '../utils/groupItemSelection';
import { todayLocalDate } from '../utils/todoDates';
import { groupOpenAcceptedNote, groupOpenHoldText, memberDone, openMemberText, openWalkMembers, userActionGate, type OpenMember, type WalkMemberState } from '../utils/groupOpenMembers';
import { closeGroupOpenAttention, reportGroupOpen } from '../services/groupOpenAttention';
import { claimTodo, reclaimForResend, releaseTodoClaim, settleGroupClaim, todoClaimFromYaml, todoClaimToYaml, type TodoClaim, type TodoStatusPort } from '../utils/queueTodoClaim';
import { resolveVariables } from '../utils/variableResolver.js';
import { computeHealthCheckDecisions } from '../utils/queueStep4Utils';
import { setWindowSubsystemActive, loadAllWindowStates } from '../services/windowState';
import { isWindowAlive } from '../utils/windowHeartbeat';
import { currentQueueItemId, onUserWaitsChanged, queueItemsWaitingForUser, runAsQueueItem, type UserWaitKind } from '../services/userWaits';
import { queueInsertIndex } from '../utils/queuePositionRule';
import { AGENT_ROLE_ASPECT } from '../utils/agentGroups';
import { deputyName, deputyTarget, patienceOver, processDeputy, userFirstOver, type DeputyQuestion } from '../utils/processDeputy';
import { handOverNote } from '../utils/deputySetting';
import { deputyQuestionPrompt } from '../utils/deputyPrompts';
import { EXTENSION_SENDER, agentMessageMetaToYaml, combineEvents, eventItemToJoin, messageChatVariables, messageInLongItemSlot, messagesBetweenIterations, messageText, parseAgentMessageMeta, type AgentMessageMeta } from '../utils/agentMessages';
import { isAskLiveHere, openAskContinuationPrompt, sendOpenAskChatContinuation, openAskRecordToYaml, parseOpenAskRecord, runOpenAskTool, setOpenAskStore, shouldRestoreOpenAsk, type OpenAskRecord, type OpenAskTool } from '../services/openAskRecord';
import { ASK_OWNER_ENDED_NOTE, AskUserRegistry } from '../services/askUserRegistry';
import { QUESTION_CLOSED_BY_RESEND, QUESTION_CLOSED_BY_SKIP, QUESTION_CLOSED_BY_STOP, RESEND_AFTER_RESTART_NOTE, RESEND_INTERRUPTED_NOTE } from '../utils/pendingQuestion';
import { backgroundWaitFromYaml, backgroundWaitToYaml, validLimit, type BackgroundWaitControl, type BackgroundWaitState } from '../utils/backgroundWait';
import { WAIT_RESUME_NOTE, waitForFromYaml, waitForToYaml, type WaitForState } from '../utils/waitFor';
import { runStatusBarText } from '../utils/queueRunStatus';
import { BACKGROUND_WORK_HOLD, heldForLine, heldResultResendLine, prefixHeldConversation, SoftInterruptRegistry, softInterruptFromYaml, softInterruptToYaml, type SoftInterruptState } from '../services/softInterrupt';
import { WaitForRegistry } from '../services/waitForRegistry';
import { keptAnswer, lastOpenWaitMessage, waitMessageProblem, waitMessagesFromYaml, waitMessagesToYaml, withWaitMessage, type ItemWaitMessage } from '../utils/itemWaitMessages';
import { appendQuestionLogEntry } from '../services/qaJournal';
import { completionVerdict, continuationPrompt, needsAttentionReason, validContinuations, type WalkedTodo } from '../utils/walkCompletionCheck';
import { recordRepetitionAnswer, repetitionAnswersFromYaml, type RepetitionAnswer } from '../utils/repetitionAnswers';
import { todoIdPatternOf } from '../utils/todoQueueMarks';
import { deriveQueueItemKind, parseQueueItemKind, type QueueItemKind } from '../utils/queueItemKind';
import { queuedItemForTodoPattern, TodoAlreadyQueuedError } from '../utils/todoQueueDuplicates';
import { queueItemKindFromYaml } from '../utils/timedQueueItems';
import { queueMoveTarget } from '../utils/queueMove';
import { CHAT_SENT_STATUS, CHAT_STATUS, appendChatItemNote, finishChatItem, isChatStatus, newChatItem, settleRunningChatItems, type ChatQueueItem } from '../utils/chatQueueItems';
import { sessionHolderOf, type SessionBusyItem, type SessionHolder } from '../utils/sessionBusy';
import { abandonChatSend, interruptChatSend, isChatSendActive } from '../handlers/chatQueueTracking';
import { WsPaths } from '../utils/workspacePaths';
import { normalizeResponseValues, splitResponseValues } from '../utils/answerResponseValues';
import { extractResponseValuesFromText } from '../utils/responseValues';
import { fillTemplate, userMessageTemplateBody } from '../utils/userMessageTemplateLookup';
import { directApiKeyEnvVar, isMissingApiKeyFailure, missingApiKeyFailureText, missingDirectApiKey, missingApiKeyMessage, stageKeyRefusal } from '../utils/anthropicApiKeyCheck';
import type { ChangeSource } from './chatVariablesStore';
import { createSession, deleteSession, ensureSession, readSession } from '../services/agentSdkSessionStore';
import { removeSessionStorage } from '../services/sessionStorage';
import {
    applyPlanToItem,
    deletesTemporarySession,
    doneNotificationMetaFromYaml,
    doneNotificationMetaToYaml,
    planDoneNotification,
    type DoneNotificationItem,
    type DoneNotificationPosted,
    type ItemOutcome,
} from '../utils/doneNotification';
import {
    claimInboxFile,
    listInboxFiles,
    listStaleClaims,
    parseInboxItem,
    planInboxConversion,
    rejectClaimedFile,
    type InboxItem,
    type InboxSender,
} from '../utils/questInbox';
import { getWorkspaceName } from '../utils/panelYamlStore';
import * as os from 'os';
import { configuredDefaultProfiles, lookupProfile, parseSessionSpec, pinnedProfileOf, resolveProfileChoice, specExtras, type ProfileSection, type ProfileSource, type SessionSpec } from '../utils/sessionSpecs';
import { ensureRunId, iterationKeyFor } from '../utils/queueIterations';
import { emitNotifications } from '../services/notificationLog';
import { queueItemDraft } from '../utils/notificationDrafts';
import { RunFinishTracker } from '../utils/runFinishTracker';
import { DEFAULT_RUN_SESSION, canonicalSessionName, isRunDefaultSession } from '../utils/runSessions';
import { InvalidWorkTypeError, RevisioningModeError, checkWorkTypePin, startWithWorkType, workTypeOfItem, type WorkTypePinCheck, type WorkTypeStartItem, type WorkTypeStartPorts } from '../services/workTypeStart';
import { processModeMismatch } from '../utils/revisioningMode';
import {
    AUTO_MERGE_SWITCH, BRANCHES_ASPECT, BRANCHES_ASPECT_CHOICE, MERGE_ROLE, effectiveAutoMerge, isMergeTodoOf, mergeItemText, mergeTodoRecord,
    needsMergeStep, parseBranchWork, planBranch, planBranchName, unitKey, type BranchWork, type PlannedUnit,
} from '../utils/branchPlan';
import { BranchesError, queueBranchCreator } from '../services/queueBranches';
import { logResource } from '../services/resourceLog';
import { DEFAULT_MEMBER_WAIT, acquireLeases, leaseHandOverResumeNote, leaseSummary, memberSkipAfterWait, memberSkipStart, parseLeaseWork, queueLeasePorts, releaseLeases, type HeldLeases, type LeaseHandOver, type LeaseWork, type QueueLeasePorts } from '../services/queueLeases';
import { LEASES_ASPECT, LEASES_ASPECT_CHOICE, addedResources, leaseAction, type LeaseAction } from '../utils/leasePolicy';
import { leaseRetryDelayMs, resourcesOverlap, type LeaseHolder } from '../utils/leaseTable';
import { switchValue } from '../utils/processSettings';
import { erasePromptTodoOf, liveWorkTypePinPorts, liveWorkTypeStartPorts, memoizedWorkTypeStartPorts } from '../tools/workTypeStartLive';
import { processAskChoice, processAskInput, type ProcessAskInput } from '../services/processAsk';
import type { ProcessMover } from '../utils/processItem';

/** How a process item's automatic ask runs: the item and the tomAi_askUser input; answers the ask's answer text. */
export type ProcessAskRunner = (item: QueuedPrompt, input: ProcessAskInput) => Promise<string>;
/** How long an automatic ask that could not open waits before it is opened again. */
const PROCESS_ASK_RETRY_MS = 30_000;
import { itemWorkTypeLine, type ItemWorkType } from '../utils/workTypeItems';
import { promptInputBlock } from '../utils/processItem';
import { WORK_TYPE_NONE } from '../utils/workType';
import { PROCESS_CHOICES, choiceOfPin, walkProcessLine, walkTodoProcess, type ProcessChoice } from '../utils/queueProcessChoice';
import { resolveWorkType } from '../utils/workType';
import { workTypeGroupChain, workTypeUnitOf } from '../utils/workTypeItems';
import { isKeeperItemKind, type KeeperItemKind } from '../utils/keeperItems';
import { dismissQueueHoldNotices, emitRunPaused, emitRunResumed, type HoldingItem } from '../services/userNotificationEmitter';

// ============================================================================
// Types
// ============================================================================

/**
 * `'decision-needed'` is the todo-iteration block: the todo the `prefix*` walk
 * of this item would take next has questions the user has not answered, so the
 * item is held rather than run on a guess (a decision further down the series
 * holds nothing until the walk reaches it). The item goes back to `'pending'`
 * once that todo has left `decision-needed` — set to another status by the
 * user, by the Q and A editor's Answer done (`releaseDecisions`) or by an agent;
 * answering a decision changes nothing (see `releaseResolvedDecisionItems`).
 * While the todo is `decision-needed` the item stays held and the rest of the
 * queue runs past it.
 *
 * `'todo-blocked'` is the same hold for a blocked todo: the todo the item is
 * about — the one its walk would take next, or the one a plain item names in
 * `todoIdPattern` — waits for a todo that is not completed (`blockedOn` says
 * which). Blockers completed in the meantime never hold it: the todo is
 * released and runs. The item goes back to `'pending'` once its todo is no
 * longer blocked.
 *
 * `'interrupted'` is interrupt-for-continuation: the in-flight dispatch was
 * cancelled on purpose (the network is about to go away) and the item is
 * held at that exact rep with auto-send off. Re-arming auto-send replays the
 * rep — same expanded text — before anything else moves. See
 * `interruptActiveItemForContinuation` / `pickInterruptedResume`.
 */
export type QueuedPromptStatus = 'staged' | 'pending' | 'sending' | 'sent' | 'error' | 'waiting' | 'retry' | 'decision-needed' | 'todo-blocked' | 'interrupted' | 'chat' | 'chat-sent';
export type QueuedPromptType = 'normal' | 'timed';

/** The error a held process-move marker shows. */
export const PROCESS_MARKER_HELD_ERROR = 'held: an item of this process step failed — repeat the step or move on (PROCESS view, Proceed)';

/** A process-move marker's move as stored in the queue file; undefined when it is not one. */
export function parseProcessMove(raw: unknown): ProcessMoveSpec | undefined {
    return parseProcessMoveSpec(raw);
}

/**
 * Outcome of one `dispatchNextStageForSendingItem` invocation. Drives
 * the two branches every caller has to differentiate:
 *
 *   - `'done'`       — all stages + all repetitions are complete.
 *     Callers mark the item `'sent'` and advance the queue.
 *   - `'paused'`     — no further repetition starts, for one of two
 *     reasons. (a) Auto-send is OFF and this item has at least one
 *     prior dispatch on record: the in-flight repetition (if any)
 *     finishes naturally and callers MUST leave the item in
 *     `'sending'` so the webview can render "SENDING (PAUSED)" and
 *     `set autoSendEnabled(true)` knows where to resume. (b) The
 *     todo the item's `prefix*` walk would take next is an unanswered
 *     `decision-needed` todo: the gate has already moved the item to `'decision-needed'`
 *     and switched auto-send off before returning. (c) The frame must not
 *     dispatch at all (vscimpb53): its item is no longer `sending` (sent,
 *     removed, error), or another dispatch frame took the item over — the
 *     frame stands down, and leaving the item alone is what its caller does.
 *
 * Both reasons share one outcome deliberately. Every caller of this
 * method reacts to `'paused'` by logging and leaving the item alone,
 * which is exactly right for both; a distinct fourth value would have
 * to be handled at each of them, and a missed one marks the item
 * `'sent'` — silently completing a queue item that never ran.
 */
export type DispatchOutcome = 'done' | 'paused';

/** Appended to the answer of a stage the user moved past with Continue while its turn still ran. */
export const CONTINUE_ANSWER_MARK = '\n\n_(Ended by Continue: the turn was still running; this is its last text.)_';

/**
 * Snapshot of the last prompt dispatched on a queue item — pre-prompt,
 * main, or follow-up. Written **right before** every `dispatchStage` call
 * so the Resend button can re-send the exact same expanded text without
 * touching repetition counters. See multi_transport_prompt_queue_revised.md.
 */
export interface LastDispatchedInfo {
    kind: 'prePrompt' | 'main' | 'followUp' | 'walkStage';
    /** Index into `item.prePrompts` when kind === 'prePrompt'. */
    prePromptIndex?: number;
    /** Index into `item.followUps` when kind === 'followUp'. */
    followUpIndex?: number;
    /** Index into `item.walkStageRuns` when kind === 'walkStage' (walkstages1). */
    walkStageIndex?: number;
    /** Byte-identical expanded text — what `dispatchStage` was called with. */
    expandedText: string;
    transport: QueuedTransport;
    anthropicProfileId?: string;
    anthropicConfigId?: string;
    /** The queue iteration it belonged to (src/utils/queueIterations.ts), so a resend runs in it again. */
    iterationKey?: string;
    /** ISO timestamp of the last dispatch. Updated on each resend. */
    dispatchedAt: string;
}

/** Classified interruption kinds — mirrors `anthropicErrorClassifier.InterruptionKind`. */
export type QueueWarningKind = 'rate_limit' | 'quota_exceeded' | 'overloaded' | 'cancelled' | 'interrupted';

/**
 * Yellow interruption banner on a queue item. Recorded when a dispatch
 * throws with a classified cause so the webview can render a chip and
 * the user can decide whether to resend.
 */
export interface QueueItemWarning {
    kind: QueueWarningKind;
    message: string;
    at: string;
}

/**
 * The backend a queued prompt goes through: the Anthropic handler
 * (`AnthropicHandler.sendMessage`), which forks into Direct / Agent SDK /
 * VS Code LM / Local LLM by the profile's configuration.
 */
export type QueuedTransport = 'anthropic';

/** A stored `transport` value as read: `anthropic`; undefined for none. */
export function readStoredTransport(value: unknown): QueuedTransport | undefined {
    return value === 'anthropic' ? 'anthropic' : undefined;
}

/** Why an item waits before it is sent (PromptQueueManager.setSendGate): the line shown on it, or undefined. */
export type SendGate = (item: QueuedPrompt, session: string | undefined) => string | undefined;

/** Told when an item is finished: done, or an error that will not recover. */
export type ItemFinishedListener = (item: QueuedPrompt, outcome: { kind: 'done' } | { kind: 'error'; message: string }) => void;

export interface QueuedFollowUpPrompt {
    id: string;
    originalText: string;
    template?: string;
    repeatCount?: number | string;
    resolvedRepeatCount?: number; // Cached resolved value when repeatCount is a variable name
    repeatIndex?: number;         // How many times this follow-up has been sent (0-based counter)
    createdAt: string;
    // Multi-transport fields (design doc §4.1).
    transport?: QueuedTransport;
    anthropicProfileId?: string;
    anthropicConfigId?: string;   // may reference an Anthropic config OR a Local LLM config
    answerText?: string;          // captured text from a direct (anthropic) send
}

export interface QueuedPrePrompt {
    text: string;
    template?: string;
    status: 'pending' | 'sent' | 'error';
    repeatCount?: number | string;
    resolvedRepeatCount?: number; // Cached resolved value when repeatCount is a variable name
    repeatIndex?: number;         // How many times this pre-prompt has been sent (0-based counter)
    // Multi-transport fields (design doc §4.1).
    transport?: QueuedTransport;
    anthropicProfileId?: string;
    anthropicConfigId?: string;
    answerText?: string;
}

/** A retry wait inside one send on the direct, Local LLM or VS Code LM transport (`QueuedPrompt.sendWait`). */
export interface QueueSendWait {
    /** `rate_limit`: the server said when to retry (`retry-after`, reset headers); `backoff`: overload / 5xx backoff. */
    kind: 'rate_limit' | 'backoff';
    /** ISO instant the next attempt goes out. */
    until: string;
    /** That attempt's number (2 = the first retry). */
    attempt: number;
}

export interface QueuedPrompt {
    id: string;
    template: string;             // Template name or "(None)"
    originalText: string;         // User's raw prompt
    expandedText: string;         // After template processing
    status: QueuedPromptStatus;
    type: QueuedPromptType;
    /**
     * On an item a timed request queued (`type: 'timed'`): the id of that
     * timed request. How the timer engine finds its own items (one in flight
     * per entry, removed with the entry); `template` is the entry's template.
     */
    timedEntryId?: string;
    /** A chat send shown in the queue (status `chat` / `chat-sent`): where it came from. */
    chatSource?: string;
    /**
     * Where the prompt came from (09_cex9, utils/promptOrigin.ts): set by the chat panel and the queue; while the item
     * is sent its run's chat variables `prompt-origin-*`.
     */
    promptOrigin?: PromptOrigin;
    /** The prompt process the item runs through (09_cex9; set by the extension): its queue line names it and what it filed. */
    itemProcess?: ItemProcess;
    /**
     * Queued with a queue button of the @CHAT panel (Save to Queue, Queue on top, Queue next): the subpanel (`anthropic`).
     * The queue editor's "From the chat panel" filter shows these and the chat sends.
     */
    fromChatPanel?: string;
    /** A chat send shown in the queue: the window that ran it (src/utils/chatQueueItems.ts). */
    chatWindowId?: string;
    createdAt: string;            // ISO timestamp
    sentAt?: string;              // When actually sent
    error?: string;
    prePrompts?: QueuedPrePrompt[];  // Pre-prompts sent before the main prompt
    followUps?: QueuedFollowUpPrompt[];
    followUpIndex?: number;       // Number of follow-ups already sent
    repeatCount?: number | string;
    resolvedRepeatCount?: number; // Cached resolved value when repeatCount is a variable name
    repeatIndex?: number;
    /**
     * TODO ITERATION only (`prefix*` repeat count): the id of the quest todo
     * the last main-prompt dispatch picked up. Persisted so the queue entry
     * can name it after a reload; the title is re-derived at pick time.
     */
    repeatTodoId?: string;
    repeatPrefix?: string;
    repeatSuffix?: string;
    templateRepeatCount?: number | string; // Repeat the entire template this many times
    templateRepeatIndex?: number;  // Current template repeat iteration (0-based)
    /**
     * The longest a turn of this item waits for its own background work
     * before it ends with a hint naming what still runs; wins over the
     * profile's (utils/backgroundWait.ts). Unset: the profile's, else 6 h; 0: no wait.
     */
    backgroundWaitLimitMinutes?: number;
    /**
     * While a turn of the sending item waits for its background work: what it
     * waits for, since when and the limit. Persisted, so a reload shows it;
     * cleared when the wait ends.
     */
    backgroundWait?: BackgroundWaitState;
    /** The latest main answer's turn ended with background work still running (its answer carries the hint): shown red. */
    answerBackgroundLeft?: true;
    /**
     * While a turn of the sending item waits in `tomAi_waitFor` (utils/waitFor.ts):
     * the reason, since when and until when. Persisted, so the editor shows it after a
     * merge reload; cleared when the wait ends and by crash recovery.
     */
    waitingFor?: WaitForState;
    /**
     * The messages the user wrote to the item's waiting turn from the item (vscimpb173;
     * utils/itemWaitMessages.ts), with the agent's answer where known and whether the wait went on.
     * Persisted as `wait-messages`.
     */
    waitMessages?: ItemWaitMessage[];
    /**
     * Interrupt for continuation, soft (vscimpb112; services/softInterrupt.ts):
     * while the item is `sending`, the request and — once a hold point has it —
     * the held tool result; on an `interrupted` item, what the lost or
     * hard-interrupted turn held, for the resend. Persisted.
     */
    softInterrupt?: SoftInterruptState;
    /** The conversation the item's current turn runs in (the Agent SDK session id, captured at its first message). */
    turnSessionId?: string;
    /**
     * The item was hard-interrupted or its turn was lost (vscimpb112): its
     * resend starts with RESEND_INTERRUPTED_NOTE (plus a held result the agent
     * never saw) and continues the conversation `turnSessionId` names.
     */
    interruptNote?: true;
    /**
     * Direct API / Local LLM: the file holding the conversation a soft
     * interrupt held, so the turn continues from it after a restart.
     */
    heldConversationFile?: string;
    /**
     * The user interrupted the item's wait and moved on: the item stepped back to
     * pending (or staged) and, when it runs again, sends its last stage again with
     * WAIT_RESUME_NOTE instead of starting afresh.
     */
    resumeAfterWait?: boolean;
    /**
     * The last activity of the item's running turn (the remote control's run detail, utils/runActivity.ts): a short
     * line from its session's live trail — the last tool call, the start of a text, a retry — and when. Kept in
     * memory only, never written to the queue files; it goes with the item's turn.
     */
    lastActivity?: { line: string; at: string };
    /** Continuations a walk iteration of this item gets while its todo is not completed; unset: the queue's (default 2). */
    walkContinuations?: number;
    /**
     * Why the item stopped as needs attention: a walk iteration whose todo was
     * still not completed after its continuations. Auto-send was switched off;
     * cleared when the item sends its next main prompt.
     */
    needsAttention?: string;
    /**
     * A failed item of a queued release phase todo (08_cex13; services/releaseTodoControl.ts): what it ran, for the
     * item's Retry / Cancel group / Abort release todo. Not persisted: set when it fails and again at window start.
     */
    releaseFailure?: { phaseTodo: string; releaseTodo: string; way: string; member?: string };
    /** While the item is `todo-blocked`: the todo it is held at and what that waits for. Persisted as `blocked-on`. */
    blockedOn?: string;
    /** While the item is `todo-blocked`: the id of the todo it is held at. Persisted as `blocked-todo`. */
    blockedTodo?: string;
    /**
     * Held at its end with open members (groupopen1, utils/groupOpenMembers.ts): a walk over a group (a GROUP item, a
     * `<prefix>*` walk of group members) or a process item over a group has nothing left to send while members are
     * neither completed nor cancelled. The item is `todo-blocked`; `members` the open ones with the reason each was
     * passed, `groups` the groups (`<quest>/<id>`) whose notes an acceptance writes, `attention` its Needs attention
     * entry. Persisted as `group-open`.
     */
    groupOpen?: { group: string; groups: string[]; members: OpenMember[]; since: string; attention?: string };
    /** The user accepted the open members (groupopen1): the walk or process finishes. Persisted as `group-open-accepted`. */
    groupOpenAccepted?: boolean;
    /**
     * The item's hold (`todo-blocked` or `decision-needed`) switched its run's auto-send off: once the hold is
     * over (the blocker completed, the todo out of decision-needed), the queue switches it on again by itself, unless the
     * run's `autoResumeHeld` is off or the run's auto-send was set since (by the user or a tool). Persisted as
     * `hold-paused-run`.
     */
    holdPausedRun?: boolean;
    /**
     * Items were placed in front of this held item and its hold had switched the run's auto-send off: the queue
     * switched it on again so they are sent (pefix2a). Once they are done the held item's gate runs again; held
     * again, the run's auto-send goes off again. Persisted as `hold-lent-auto-send`.
     */
    holdLentAutoSend?: boolean;
    /** Todos the user skipped on this held item (Continue): its walk passes them. Persisted as `skipped-todos`. */
    skippedTodos?: string[];
    /** Todos the user runs anyway on this held item: their blockers do not hold. Persisted as `ignore-block-todos`. */
    ignoreBlockTodos?: string[];
    /**
     * "Pause after this": when set, the queue stops once this item has
     * finished its **last** stage / repetition — the item itself always runs
     * to completion. Sticky, not one-shot: it stays on the item, so sending
     * it again pauses the queue again, which is what the flag says on the tin.
     */
    pauseAfter?: boolean;
    /**
     * "Send between iterations" (src/utils/queueSendBetween.ts): this pending
     * item, directly under a running loop, is sent after the loop's current
     * iteration and before its next one. At most one item carries it.
     */
    sendBetween?: boolean;
    /**
     * "Let the next item go first" (src/utils/queueYield.ts): this sending
     * iteration item steps back after its running iteration and moves behind
     * the next pending item of its lane; the walk resumes after that item.
     */
    yieldAfterIteration?: boolean;
    // The transport (always `anthropic`) and the profile / configuration it runs with.
    transport?: QueuedTransport;
    anthropicProfileId?: string;
    anthropicConfigId?: string;
    /**
     * The named session the item's stages run in (a `<name>.session.json`
     * of the quest's history folder; see src/utils/agentSdkSessions.ts): the
     * Agent SDK conversation it continues, or the direct transport's history
     * (src/services/directSessionHistory.ts). Unset: the queue default, else
     * the queue's own `default` session.
     */
    session?: string;
    /**
     * The role the item's stages run as (a folder of `_ai/roles/`; gsel3):
     * after its todo's role, before the process step's, the run's default and
     * the chat variable (utils/promptRole.ts). Unset: none of its own.
     */
    role?: string;
    /**
     * The item's guideline choices (gsel4): aspect section → option or
     * `remove`; the item level, under its todo's (utils/aspectGuidelines.ts).
     */
    guidelines?: Record<string, string | string[]>;
    /**
     * How to create `session` when it is missing at dispatch (the item's
     * session was given as a spec `{name, basedOn, mode, profile}`); absent
     * for a bare name, which creates a fresh `continue` session.
     */
    sessionCreate?: Omit<SessionSpec, 'name'>;
    /** This run of the item and the main prompts it sent (src/utils/queueIterations.ts). */
    runId?: string;
    iterationSeq?: number;
    /**
     * The process position this item's prompt belongs to (a Proceed prompt,
     * or what a running Proceed prompt queued): while it is sent, the role and
     * the *Current process* section are those of this position, wherever the
     * quest has moved since (src/services/processRunContext.ts).
     */
    processRun?: ProcessRun;
    /**
     * The process run of the quest the item belongs to (vscimpb45;
     * src/utils/processRuns.ts): its Proceed's run, else the run of the
     * Proceed prompt it was queued from, else the one named when it was
     * added, else the window's run then — `default` for the quest's own
     * position. Chat sends carry none (they are outside the runs).
     */
    run?: string;
    /**
     * Set on a process-move marker (src/utils/processMoveMarker.ts): the item
     * is never sent to a model; when the queue reaches it and every earlier
     * item of its Proceed run is sent, it moves the process (`processRun` is
     * the position it moves from).
     */
    processMove?: ProcessMoveSpec;
    /**
     * A control item of another kind (src/utils/queueControlItems.ts,
     * vscimpb187): never sent to a model; when its lane reaches it with every
     * earlier item of its run sent, it starts / pauses / interrupts / resumes
     * a run, silences or unsilences the workspace, or notifies the user. Its
     * one-line result is its `answerText`.
     */
    control?: QueueControl;
    /** A control item that waits: what for (its lane, the runs its interrupt waits to hold, its wait gate). Runtime only. */
    controlWait?: string;
    /** A `wait-time` item: when it stops waiting (ISO), fixed when its lane reached it; kept over a reload. */
    controlUntil?: string;
    /** A `wait-user` item: when its checkpoint opened (ISO); kept over a reload, so it is not reported twice. */
    controlOpenedAt?: string;
    /**
     * A `barrier` item: when its lane reached the barrier (ISO); kept over a reload and an interrupt, so its file
     * says the same time and the rendezvous it counts (`barrierVerdict`'s `since`) stays the same.
     */
    controlReachedAt?: string;
    /**
     * The requests to other windows a control item waits on (vscimpb214), kept over a reload of this window: run again,
     * the item waits for those it sent already instead of sending them again (a Proceed would run twice).
     */
    controlRequests?: ControlRequest[];
    /**
     * How a control item's requests to other windows ended (ctrlstuck1): confirmed, refused, unknown (its reply was
     * lost in a reload, or never came), withdrawn — its body lists them, also once it is done. Persisted as `control-report`.
     */
    controlReport?: ControlReportEntry[];
    /**
     * A process item (vscimpb97): the work of a process step — the prompt
     * Proceed queues for a position, its process-move marker, and what the
     * step's agent queues with `processItem: true`. The todos its walk
     * completes reach the quest keeper as one what-changed prompt at its end
     * (handlers/whatChangedLive.ts, DP-202).
     */
    processItem?: boolean;
    /**
     * The Status Page's *Send prompt after reload* (vscimpb109): queued at the
     * front of the window's run when the window starts, by the window named
     * here, and sent as Continue does. The queue editor badges it.
     */
    reloadPrompt?: { windowId: string };
    answerText?: string;
    /**
     * Snapshot of the last prompt actually dispatched for this item —
     * stamped right before each `dispatchStage` call. Consumed by
     * `resendLastPrompt()` to re-send without touching repetition counters.
     */
    lastDispatched?: LastDispatchedInfo;
    /**
     * Every stage this item sent, oldest first: its label, when, and the user
     * message and system prompt as sent (references into the queue folder's
     * `sent-prompts/`; utils/sentPrompts.ts). The Recent Prompts panel's *As
     * sent* view.
     */
    sentPrompts?: SentPromptRecord[];
    /**
     * Classified interruption warning (rate-limit / quota / overload /
     * cancelled / mid-stream interrupted). Renders as a yellow chip in
     * the queue editor; cleared on the next successful dispatch or on
     * resend.
     */
    warning?: QueueItemWarning;
    /**
     * A stage stopped because the API credit balance is too low: which
     * profile, in which session. The queue editor offers "Continue on
     * profile" and "Resend"; cleared when either starts (src/utils/outOfBudget.ts).
     */
    outOfBudget?: OutOfBudgetMark;
    /**
     * A stage stopped because the profile's subscription limit (weekly / 5-hour) was rejected (rmcfollow9): which
     * profile, which limit, when it resets. The queue editor offers "Continue on profile" and "Resume at reset";
     * cleared when the stage is sent again.
     */
    subscriptionLimit?: SubscriptionLimitMark;
    /**
     * When `status === 'waiting'`: the profile whose limit parked it (and the limit), so only items that would run
     * on that profile are held, and a turn that succeeds on it releases the item. Unset on items parked before it
     * was recorded: they hold every send, and Retry all waiting releases them.
     */
    waitingProfileId?: string;
    waitingLimitType?: string;
    /** Sent again after a subscription limit: its next send resends its stopped stage with LIMIT_RESUME_NOTE. */
    resumeAfterLimit?: boolean;
    /**
     * The item continues on another profile after running out of credit:
     * every later stage that would run on `fromProfileId` runs on
     * `toProfileId` instead (and in `session` when the original one cannot
     * take that profile).
     */
    budgetFallback?: BudgetFallback;
    /**
     * When `status === 'waiting'`: the ISO instant at which the item
     * should auto-retry. Set to the reset time parsed from a
     * "resets <time> (<tz>)" rate-limit error **plus a 5-minute buffer**
     * (see `RESET_RETRY_BUFFER_MS`). The health-check timer flips the
     * item back to `pending` and drives `sendNext()` once this instant
     * is reached, so the retry survives a window reload.
     */
    waitingUntil?: string;
    /**
     * Human-friendly reset time shown in the "Waiting for <date/time>"
     * header — rendered in the source timezone of the error clause,
     * e.g. "Sun, Jul 20, 11:00 AM". This is the reset time *stated in
     * the message*, not the +5-minute retry instant.
     */
    waitingResetLabel?: string;
    /**
     * When `status === 'retry'`: number of retries already consumed in the
     * current failure cascade (0-based index into `RETRY_BACKOFF_MS`). Set by
     * `applyRetryScheduling`, preserved by `fireRetry` so a fired retry that
     * fails again continues the backoff instead of restarting at 30s, and
     * cleared on the next successful dispatch so a later repetition starts a
     * fresh cascade.
     */
    /**
     * While `sending` on the direct transport: the wait the retry loop is in
     * (a rate limit waited out until the stated reset, or a backoff after an
     * overload / 5xx), so the queue shows why the item is not answering. Set
     * and cleared by the dispatch; never meaningful outside `sending`.
     */
    sendWait?: QueueSendWait;
    /**
     * The token usage the item's direct-transport stages reported in its
     * current run (pre-prompts, main prompt, repetitions, follow-ups), summed;
     * the queue editor shows it on the item. Reset when the item starts again.
     */
    sendUsage?: ItemSendUsage;
    retryAttempt?: number;
    /**
     * When `status === 'retry'`: the ISO instant at which the next retry
     * should fire. The health-check timer flips the item back to `pending`
     * and drives `sendNext()` once this instant is reached, so the retry
     * survives a window reload (mirrors `waitingUntil`).
     */
    retryUntil?: string;
    /**
     * True while a dispatched prompt is genuinely in flight — set at each
     * dispatch and cleared the moment the queue stops actively processing this
     * item (pause gate, completion, or error). Drives the webview's green→amber
     * header: a `sending` item stays green while `awaitingAnswer`, and turns
     * amber once it is idle/paused between iterations — so a stopped queue shows
     * at a glance whether the current iteration is still running or already
     * done. Persisted (`awaiting-answer`, pefix14): an item still marked so
     * after a restart or reload had its turn cut short, and is resent (its
     * last dispatched stage, its conversation) instead of starting afresh.
     */
    awaitingAnswer?: boolean;
    /**
     * Its turn was cut short by a VS Code restart or a window reload
     * (pefix14): the resend says so, and that a refusal seen as the window
     * went away was not the user's.
     */
    restartResume?: true;
    /**
     * Snapshot of the single repetition-counter advance the in-flight dispatch
     * made, so a failed send can be rolled back to re-send the *same* prompt
     * (see `rollbackInFlightRepetition`). The dispatcher advances a stage's
     * counter optimistically before the send resolves; on a genuine failure the
     * item is parked in `retry`/`waiting` and later re-dispatched — without this
     * rollback the re-dispatch would skip to the next repetition, so a retry
     * cascade would walk the loop index forward instead of retrying the failure.
     * Transient runtime state (not persisted); cleared at the top of every
     * dispatch attempt and consumed on rollback.
     */
    inFlightRepetition?: InFlightRepetition;
    /**
     * TODO ITERATION: the runner's claim on the quest todo its current main
     * dispatch works on — the `in-progress` it wrote and the status that write
     * overwrote. Settled (dropped) once the dispatch concludes; released
     * (prior status restored, only if the todo still holds the runner's write)
     * when the run stops, is interrupted or errors before the answer arrives.
     * Persisted, so a reload in between does not lose what is owed. See
     * `utils/queueTodoClaim.ts`.
     */
    todoClaim?: TodoClaim;
    /**
     * What the claimed todo's chat variables (and the `todo` variable) were before its iteration set them
     * (vscimpb174, utils/todoRunSettings.ts): written back to run `run` when the claim is settled or released.
     * Persisted, so a reload in between still puts them back.
     */
    todoChatRestore?: { run: string; values: Record<string, string> };
    /**
     * The todos this item runs: a todo's id when one todo was queued,
     * `<prefix>*` for a todo-group walk (taken from a `<prefix>*` repeat count
     * when not given), several separated by commas. The todo panel marks those
     * todos as queued while the item has not finished (utils/todoQueueMarks.ts).
     */
    todoIdPattern?: string;
    /**
     * What the item holds (utils/queueItemKind.ts, vscimpb127): todo, group,
     * prefix, iteration, chat or prompt. Persisted as `item-kind`, derived for
     * an item written before it, and written from the item's fields on every
     * save, so it follows an edit of the repeat count.
     */
    itemKind?: QueueItemKind;
    /**
     * A GROUP item's selection of its members (utils/groupItemSelection.ts,
     * vscimpb129): the members checked and unchecked by hand; a member without
     * a choice follows the walk's rules. The walk sends exactly the checked
     * members, in order. Persisted as `group-selection`.
     */
    groupSelection?: GroupSelection;
    /**
     * The member of its walked group (a GROUP item's, a group process's) the item pauses at (qmemorder1): when the
     * walk or the loop would start it, or a member after it (a user-action member is passed), the run's auto-send goes
     * off and the mark is cleared, so turning it on again goes on there. One per item. Persisted as `pause-at-todo`.
     */
    pauseAtTodo?: string;
    /**
     * The ask tool call the item's turn waits in (tomAi_askUser,
     * tomAi_askUserPicker, tomAi_askInMdBrowser): recorded while it is open and
     * persisted as `open-ask`, so a window reload shows it again and its answer
     * continues the item (services/openAskRecord.ts, vscimpb166).
     */
    openAsk?: OpenAskRecord;
    /**
     * The todos the item's walk claimed and sent, in order (the walk's own
     * record, beside the repetition answers, which an empty answer does not
     * extend). Persisted as `walked-todos`.
     */
    walkedTodos?: string[];
    /**
     * A repeated item's main-prompt answer per repetition (the walked todo's
     * id, or the repetition number), shown as chips under the Answer in the
     * queue editor (utils/repetitionAnswers.ts). `answerText` is the latest.
     */
    repetitionAnswers?: RepetitionAnswer[];
    /**
     * Queued right after this item when it is finished — done, or ended in an
     * error that will not recover (src/utils/doneNotification.ts).
     * `${itemOutcome}` in it reads `done` / `error: <message>`; `${itemAnswer}`,
     * `${itemTitle}` and `${itemTodos}` what came out (vscimpb72).
     */
    doneNotificationPrompt?: string;
    /** The done-notification prompt is kept but not queued. */
    doneNotificationDisabled?: boolean;
    /**
     * Who queued the item (utils/queuedBy.ts): the calling agent's quest, run and session, or the run and session
     * the user chose in the todo panel. A todo it completes sends its done notification (on_done `notify`) there.
     */
    queuedBy?: QueuedBy;
    /**
     * The running item whose turn queued this one (02_cex2): the queue-position rule puts a turn's items directly
     * after it, in the order queued.
     */
    queuedByItem?: string;
    /**
     * A process item (04_cex4, utils/processItem.ts): it runs the process `process.id` on the todo `process.todo`,
     * prompt after prompt (services/queuedProcessService.ts). Its main prompt text is empty; the todo's `processes`
     * entry holds the position (`queuedBy: <this item>`). Persisted as `process`.
     */
    process?: QueuedProcess;
    /**
     * The work type pin (05_cex3, utils/workTypeItems.ts): a process id or `none`, taken instead of the looked-up work
     * type when the item starts. Persisted as `work-type`.
     */
    workType?: string;
    /** A chat panel Send routed through the queue: it takes the chat-prompt work type. Persisted as `work-type-category`. */
    workTypeCategory?: 'chatPrompt';
    /**
     * What the start did with the work type: `<process>` (the item became a process item on it), `none`, `skipped`
     * (the run follows a user-led process). Set once: a resend does not look it up again. Persisted as `work-type-applied`.
     */
    workTypeApplied?: string;
    /**
     * The branches its unit works on (06_cex3, utils/branchPlan.ts): made or reused before its first prompt (a walk:
     * before each todo's), the worktrees named by the chat variable `branchWorktrees`, the merge item or todo
     * appended. Persisted as `branch-work`.
     */
    branchWork?: BranchWork;
    /**
     * Its leases (06_cex5, services/queueLeases.ts): what it holds per scope, what it waits for, what runs without a
     * lease (Proceed anyway) or uncoordinated, the packages the listing does not know, the action its unit's mode and
     * switch decide and a group unit's id. Persisted as `lease-work`.
     */
    leaseWork?: ItemLeaseWork;
    /**
     * How the process of a queued todo, group or `<prefix>*` walk was chosen (02b_rcy4, utils/queueProcessChoice.ts):
     * `none`, `workType` (looked up when it runs) or `explicit` (the process in `workType`). A walk with a choice starts
     * the process on each walked todo in turn. Persisted as `process-choice`.
     */
    processChoice?: ProcessChoice;
    /** What a process item has done (prompts per level, the answer in flight, a loop's progress). Persisted as `process-progress`. */
    processProgress?: ProcessProgress;
    /** Why a process item is held (shown in its header). Persisted as `process-hold`. */
    processHold?: ProcessHold;
    /** A step's child: queued by a prompt of the process item named, without a position. Persisted as `process-child`. */
    processChild?: ProcessChild;
    /** Its process's `settings`, applied to its run while it runs (04_cex7). Persisted as `process-settings`. */
    processSettings?: AppliedProcessSettings;
    /** A message (02_cex2): it runs in a process item's between-prompts slot. Persisted as `message`. */
    message?: boolean;
    /**
     * A message item's payload (07_cex2, utils/agentMessages.ts): an exchange's ask / tell / wait, an event or a
     * reminder; always with `message`. Persisted as `agent-message`.
     */
    agentMessage?: AgentMessageMeta;
    /**
     * An item of the informed session `default@quest-keeper` (02_cex4, services/questKeeper.ts): its read-in,
     * a compaction or its re-seed, a what-changed prompt or a heartbeat. The items based on that session wait
     * for the ones that are open.
     */
    keeperKind?: KeeperItemKind;
    /**
     * A judge item (03_cex6, services/gateJudgeLive.ts): it decides the agent-decided gate whose Proceed run ends at
     * the process-move marker `markerId`, before that marker moves. A judge that fails does not hold the marker.
     */
    gateJudge?: { markerId: string };
    /**
     * A stage item of a walk (04_cex1, utils/groupWalkStages.ts): a GROUP walk's group start or group end, or a
     * todo's finished prompt; `prompt.stage` follows it, and a group start's answer becomes the group's `last_answer`.
     * No longer created (walkstages1: the walk item sends its stages itself, `walkStageRuns`); items queued before
     * run out as they are.
     */
    walkStage?: WalkStage;
    /**
     * What the guideline levels noted for the todos it sent (07_cex5/07_cex6), once per todo: a package the listing
     * does not know (`todo t1: package x not found`), two package types choosing different choices of one aspect.
     */
    guidelineNotes?: string[];
    /** What a walk item has done of its stages: the group start, the group end, the todos whose finished prompt it sent. */
    walkStagesDone?: WalkStagesDone;
    /**
     * The stages the walk item sent itself (walkstages1, utils/groupWalkStages.ts), in order: the group start, each
     * todo's finished prompt, the group end, a single todo's review; each with its text and answer (the item's chips).
     */
    walkStageRuns?: WalkStageRun[];
    /** The index into `walkStageRuns` of the stage in flight (or answered and not yet settled); unset between them. */
    walkStageActive?: number;
    /** When the item first went out (its work began): a todo it completes counts the commits since then. */
    startedAt?: string;
    /** The send-run the done-notification was queued for (not again for the same send-run). */
    doneNotificationQueuedFor?: string;
    /** The quest the done-notification is posted to (through its inbox); unset: this item's own. */
    doneNotificationQuest?: string;
    /** The process run the done-notification is queued in; unset: the item's run here, `default` in another quest. */
    doneNotificationRun?: string;
    /** Where a done-notification for another quest was posted, and whether it waits there for a window. */
    doneNotificationPosted?: DoneNotificationPosted;
    /** On a done-notification item: the id of the item it reports on. */
    notificationOf?: string;
    /** On an item another quest's window sent (tomAi_sendItemToQuest): who sent it. */
    from?: InboxSender;
    /** The item's session is temporary: deleted (file and history) once the item and its notification are done. */
    temporarySession?: boolean;
}

// ============================================================================
// Singleton
// ============================================================================

const MAX_SENT_HISTORY = 50;
const MAX_TOTAL_ITEMS = 100;
const HEALTH_CHECK_INTERVAL_MS = 60_000;
/**
 * Grace period added to a parsed rate-limit reset time before the queue
 * auto-retries a `waiting` item. The reset instant is when the *provider*
 * lifts the limit; retrying a hair earlier just earns another block, so
 * the queue waits 5 minutes past it.
 */
const RESET_RETRY_BUFFER_MS = 5 * 60_000;
/** A missing-API-key notice with the same text is sent at most this often (a run of items on one keyless profile). */
const MISSING_KEY_NOTICE_INTERVAL_MS = 10 * 60 * 1000;

/**
 * Resolve a template name to its body: a user-message template of the one
 * store (`anthropic.userMessageTemplates`, by id or name). Exported so
 * preview panels can use the exact same logic.
 */
export function resolveTemplateString(templateName: string): string | undefined {
    if (!templateName || templateName === '(None)') { return undefined; }
    let config: ReturnType<typeof loadSendToChatConfig> | undefined;
    try { config = loadSendToChatConfig(); } catch { config = undefined; }
    return userMessageTemplateBody(config, templateName);
}

/** Apply template wrapping to expanded text, expanding the placeholders the
 *  template introduces. Exported so preview panels can use the exact same logic.
 */
export async function applyTemplateWrapping(expanded: string, templateName: string): Promise<string> {
    const body = resolveTemplateString(templateName);
    if (body !== undefined) {
        expanded = await expandTemplate(fillTemplate(body, expanded), { includeEditorContext: false });
    }
    return expanded;
}

/**
 * Resolve a repeat count value. If it's a number, return it directly.
 * If it's a string, try to get the value from a chat variable with that name.
 * Returns 1 if the value cannot be determined.
 */
/**
 * Refuse a repeat count no queue item may carry: a `prefix*` todo pattern whose
 * prefix ends in a digit (todoPrefixPatternError). Thrown where the value is
 * set, so the item is never queued; callers show the message.
 */
export function assertValidRepeatCount(value: unknown): void {
    const error = todoPrefixPatternError(value);
    if (error) { throw new Error(error); }
}

export function resolveRepeatCount(value: number | string | undefined): number {
    if (value === undefined || value === null) {
        return 1;
    }
    if (typeof value === 'number') {
        return Math.max(1, Math.round(value));
    }
    // String value - try to parse as number first
    const parsed = parseInt(String(value), 10);
    if (!isNaN(parsed) && parsed > 0) {
        return parsed;
    }
    // Try to get from chat variable
    const varName = String(value).trim();
    if (!varName) {
        return 1;
    }
    try {
        const chatStore = await_import_ChatVariablesStore() as any;
        if (chatStore && typeof chatStore.getRaw === 'function') {
            // Try both with and without 'custom.' prefix
            let varValue = chatStore.getRaw(`custom.${varName}`);
            if (varValue === undefined || varValue === '' || varValue === null) {
                varValue = chatStore.getRaw(varName);
            }
            if (varValue !== undefined && varValue !== '' && varValue !== null) {
                const resolved = parseInt(String(varValue), 10);
                if (!isNaN(resolved) && resolved > 0) {
                    debugLog(`[PromptQueueManager] Resolved repeat count '${varName}' = ${resolved}`, 'DEBUG', 'queue');
                    return resolved;
                }
            }
        }
    } catch (e) {
        debugLog(`[PromptQueueManager] Failed to resolve repeat count variable '${varName}': ${e}`, 'WARN', 'queue');
    }
    debugLog(`[PromptQueueManager] Could not resolve repeat count '${varName}', defaulting to 1`, 'DEBUG', 'queue');
    return 1;
}

/** An item's leases with the action its unit decides and a group unit's id (06_cex5). */
type ItemLeaseWork = LeaseWork & { action?: LeaseAction; group?: string };

/** A process item's todo as the branch plan needs it: whether it exists and is a group; undefined for a prompt todo. */
function findProcessTodo(quest: string, id: string): { isGroup: boolean } | undefined {
    // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/naming-convention -- loaded lazily; the todo schema's key
    const t = (require('../managers/questTodoManager') as typeof import('../managers/questTodoManager')).findTodoById(quest, id) as { status?: string; comprised_of?: unknown } | undefined;
    if (!t) { return undefined; }
    return { isGroup: t.status === 'group' || (Array.isArray(t.comprised_of) && t.comprised_of.length > 0) };
}

/** The revisioning mode's live lookups (services/revisioningModeLookup.ts), loaded lazily: the todo manager reaches back into the queue. */
function liveRevisioningModeTools(): typeof import('../services/revisioningModeLookup') {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('../services/revisioningModeLookup.js') as typeof import('../services/revisioningModeLookup');
}

/** The run's `agent_role` choice (07_cex3, tools/agentCollabLive.ts), registered at activation. */
let agentRoleSource: ((run: string) => string | undefined) | undefined;
export function setAgentRoleSource(source: ((run: string) => string | undefined) | undefined): void { agentRoleSource = source; }

/**
 * A process item stopped for a reason no retry can change (08_cex12/13): an inconsistent phase hold, a refusal at its
 * start (its process gone, a lane that runs none). Failed at once, without a retry.
 */
export class ProcessItemUnretryableError extends Error {}

/** How a phase hold stands (08_cex11/12): `release`, `wait` with its text, `inconsistent` with the reason. */
export type PhaseHoldLook = (quest: string, at: Pick<QueueControl, 'releaseTodo' | 'phaseTodo' | 'phase'>) =>
    { verdict: 'release' } | { verdict: 'wait'; text: string } | { verdict: 'inconsistent'; reason: string };
/** Told when an inconsistent phase hold stops a process item. */
export type PhaseHoldInconsistent = (quest: string, phaseTodo: string, reason: string) => void;

export class PromptQueueManager {
    private static _inst: PromptQueueManager | undefined;

    private _items: QueuedPrompt[] = [];
    /** Items run again with Send Now whose current run must not queue their next template iteration again. */
    private readonly _repeatRuns = new Set<string>();
    // Last 'queue' window-status active state written, to skip redundant
    // writes in _refreshQueueWindowStatus(). undefined = never written yet.
    private _lastQueueActiveWritten?: boolean;
    private _autoSendDelayMs = 2000;
    /**
     * The queue settings of each process run (vscimpb60a, utils/runQueueSettings.ts):
     * auto-send, Auto-Start / -Pause / -Continue, the walk continuations, the
     * defaults new items take (profile, configuration, session, prompt
     * template).
     * `default` always; another run once a setting of it was set. A run with
     * none of its own reads {@link _runStart}.
     */
    private _runSettings = new Map<string, RunQueueSettings>([[DEFAULT_RUN, { ...BUILTIN_RUN_QUEUE_SETTINGS }]]);
    /** The start values of a run without settings of its own: the settings file's top-level keys over the built-in ones (Make default writes them). */
    private _runStart: RunQueueSettings = { ...BUILTIN_RUN_QUEUE_SETTINGS };
    /** Auto-Continue's start, by run. */
    private _autoContinueTimers = new Map<string, ReturnType<typeof setTimeout>>();
    private _reloadDebounceTimer?: ReturnType<typeof setTimeout>;
    private _healthCheckTimer?: ReturnType<typeof setInterval>;
    private _statusBarItem?: vscode.StatusBarItem;
    private _statusBarChangeDisposable?: vscode.Disposable;

    /**
     * Cancellation source of each in-flight Anthropic dispatch, by the id of
     * the item it runs for (`''` for a dispatch of no item) — with Queue per
     * run several items dispatch at once (src/utils/queueLanes.ts).
     * Created in `dispatchStage` immediately before `sendMessage`,
     * disposed in the matching `finally`. The Stop button in the queue
     * editor triggers `stopActiveItem()`, which cancels this CTS so the
     * Anthropic round loop bails out at its next checkpoint.
     */
    private _activeAnthropicCts = new Map<string, vscode.CancellationTokenSource>();

    /**
     * Monotonic "dispatch epoch" bumped every time an in-flight dispatch
     * is intentionally cancelled via `_cancelActiveDispatch` (i.e. from
     * the user-facing Continue / Stop / set-to-staged actions). A
     * send-owning frame captures this value before awaiting its dispatch
     * and, when the await settles, asks `dispatchWasSuperseded` whether a
     * cancel happened in the meantime — if so the frame becomes a no-op
     * instead of promoting the item to `error` / advancing the queue.
     * See `dispatchWasSuperseded` for the full rationale. Kept per item (a
     * cancel of one lane's item does not stand down another lane's frames)
     * plus one for a cancel of no item in particular, which concerns all:
     * a frame's epoch is their sum. With one item sending at a time this is
     * the single counter it always was.
     */
    private _itemEpochs = new Map<string, number>();
    private _globalEpoch = 0;

    /**
     * The dispatch frame that owns each item (vscimpb53): one frame per item
     * runs its stages — `sendItem`, a resume, a resend, an answer's advance,
     * Continue. A frame takes the item over when it starts; an older frame
     * still running for it (its stage was in flight) stops at its next stage
     * instead of dispatching beside the new one. While an item has an owner,
     * a stage of it is in flight: it is not "paused", whatever auto-send says.
     */
    private _frameOwners = new Map<string, symbol>();
    /** The controls of each sending item's background wait (Wait without limit, Keep waiting, Stop waiting), while its send runs. */
    private readonly _backgroundControls = new Map<string, BackgroundWaitControl>();
    /** The sending items whose wait (tomAi_waitFor) the user interrupted: they step back when their turn ends. */
    private readonly _waitInterrupted = new Set<string>();
    /**
     * The subscription limits in force, by profile (rmcfollow9): until when (the reset plus the skew), which limit,
     * and the fallback the profile switches to by itself. An item that would run on such a profile is not started
     * before the reset — or runs on the fallback when the profile switches. A turn that succeeds on it clears it.
     */
    private readonly _profileLimits = new Map<string, { untilMs: number; limitType: string; switchTo?: string }>();


    /** Maps QueuedPrompt.id → entry filename on disk. */
    private _fileNameMap = new Map<string, string>();
    /** Disposable for queue file change listener. */
    private _queueChangeDisposable?: vscode.Disposable;
    private _inboxChangeDisposable?: vscode.Disposable;
    /** A take-up of the inbox is running (the watcher and the health check may both call it). */
    private _takingInbox = false;

    private readonly _onDidChange = new vscode.EventEmitter<void>();
    /**
     * The chat variable `role` while items whose role comes from their todo,
     * themselves or their run's default send (gsel3; utils/promptRole.ts):
     * held per item id by {@link _holdStageRole}, released when the item stops
     * sending ({@link _syncRoleHolds}, on every queue change).
     */
    private readonly _roleHolds = new RoleOverrides(
        () => {
            try {
                // eslint-disable-next-line @typescript-eslint/no-require-imports
                return (require('./chatVariablesStore') as typeof import('./chatVariablesStore')).ChatVariablesStore.instance?.role ?? '';
            } catch { return ''; }
        },
        (role) => {
            try {
                // eslint-disable-next-line @typescript-eslint/no-require-imports
                (require('./chatVariablesStore') as typeof import('./chatVariablesStore')).ChatVariablesStore.instance?.set('role', role, 'anthropic');
            } catch { /* no chat variables */ }
        },
    );
    public readonly onDidChange = this._onDidChange.event;

    private readonly _onPromptSent = new vscode.EventEmitter<QueuedPrompt>();
    public readonly onPromptSent = this._onPromptSent.event;

    private readonly _onAnswerReceived = new vscode.EventEmitter<Record<string, unknown> | undefined>();
    public readonly onAnswerReceived = this._onAnswerReceived.event;

    /** The quest the queue resolves todos against, or `undefined` when none is set. */
    private activeQuestId(): string | undefined {
        return await_import_ChatVariablesStore()?.quest;
    }

    /**
     * Why the item's main prompt, a `prefix*` walk (only the main prompt
     * walks), would go over nothing (emptyTodoIterationReason); undefined when
     * it has work or is no walk. An item with pre-prompts is not judged: they
     * run first and may create the todos the walk goes over.
     */
    private emptyIterationReason(item: QueuedPrompt): string | undefined {
        if (isControlItem(item) || (item.prePrompts?.length ?? 0) > 0) { return undefined; }
        if (parseTodoWalk(item.repeatCount) === undefined) { return undefined; }
        const questId = this.activeQuestId();
        return emptyTodoIterationReason(item.repeatCount, questId ? walkEntriesOf(item, questId) : [], questId);
    }

    /**
     * A walk is over (its plan is exhausted, or it had nothing to walk over): the groups naming its todos — a GROUP
     * item's group itself, the groups of a `<prefix>*` walk's todos — complete when every member is completed or
     * cancelled, one of them completed (pefix2, questTodoManager `settleGroupsOf`): the check a member's status
     * change runs, here for a group whose last member was done before or outside the walk.
     */
    private _settleWalkGroups(item: QueuedPrompt, questId: string, entries: readonly TodoIterationSource[]): void {
        const walk = parseTodoWalk(item.repeatCount);
        if (!walk) { return; }
        const ids = collectWalkTodos(walk, entries).map((e) => e.id);
        if (walk.kind === 'group') { ids.push(walk.id); }
        try {
            const { settleGroupsOf } = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
            settleGroupsOf(questId, ids);
        } catch (err) { logQueue(`Walk ${item.id}: settling its groups failed: ${String(err)}`); }
    }

    /** The item is held in `error` because its walk had nothing to walk over. */
    private isEmptyIterationItem(item: QueuedPrompt): boolean {
        return item.status === 'error' && isEmptyTodoIterationError(item.error);
    }

    /** May the item be edited: staged, or held for an empty walk (an edit may give it work). */
    private isEditableItem(item: QueuedPrompt): boolean {
        return this.isEditableStatus(item.status) || this.isEmptyIterationItem(item);
    }

    /**
     * After an edit of an item held for an empty walk: still nothing to walk
     * over → the reason is renewed; work now → the item is staged again.
     */
    private recheckEmptyIteration(item: QueuedPrompt): void {
        if (!this.isEmptyIterationItem(item)) { return; }
        const reason = this.emptyIterationReason(item);
        if (reason) { item.error = reason; return; }
        item.error = undefined;
        item.status = 'staged';
        logQueue(`Item ${item.id}: its walk has work now — error → staged`);
    }

    /**
     * The todo's run settings (vscimpb174): its chat variables are set in the item's run and the chat variable
     * `todo` names it (`<quest>/<id>`) while its iteration runs; what they were is kept on the item for
     * {@link _restoreTodoChatVariables}. A todo without chat variables sets `todo` only.
     */
    private _applyTodoChatVariables(item: QueuedPrompt, questId: string, todoId: string): void {
        const store = chatVariables();
        if (!store) { return; }
        // A claim never left settled (a crash): what it owes is put back first.
        this._restoreTodoChatVariables(item);
        let vars: TodoChatVariables | undefined;
        // A GROUP walk of a group inside a release todo (derived membership): `release` and `releaseTodoId`.
        let walkVariables: Record<string, string> = {};
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { findTodoById, releaseOfTodo } = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
            vars = findTodoById(questId, todoId)?.chat_variables;
            const walk = parseTodoWalk(item.repeatCount);
            const release = walk?.kind === 'group' ? releaseOfTodo(walk.quest, walk.id) : undefined;
            if (release) { walkVariables = { release: release.release, releaseTodoId: release.releaseTodoId }; }
        } catch { /* no todo store */ }
        const run = itemRun(item);
        const plan = todoChatVariablesPlan(questId, todoId, vars, (name) => {
            const value = store.withRun(run, () => store.getRaw(name));
            return typeof value === 'string' && value !== '' ? value : undefined;
        }, walkVariables);
        store.withRun(run, () => { for (const [k, v] of Object.entries(plan.set)) { store.set(k, v, 'agent'); } });
        item.todoChatRestore = { run, values: plan.restore };
        logQueue(`Todo ${questId}/${todoId}: chat variables set in run ${run} (${Object.keys(plan.set).join(', ')})`);
    }

    /** Put back what {@link _applyTodoChatVariables} set: the previous values, '' (removed) where there were none. */
    private _restoreTodoChatVariables(item: QueuedPrompt): void {
        const owed = item.todoChatRestore;
        if (!owed) { return; }
        item.todoChatRestore = undefined;
        const store = chatVariables();
        if (!store) { return; }
        store.withRun(owed.run, () => { for (const [k, v] of Object.entries(owed.values)) { store.set(k, v, 'agent'); } });
        logQueue(`Chat variables put back in run ${owed.run} (${Object.keys(owed.values).join(', ')})`);
    }

    /**
     * The profile the todo a walk stage runs names (vscimpb174): `todoId` when given (a pre-prompt: the todo its
     * iteration is about to run), else the claimed todo, else the todo the last iteration ran (a follow-up). Only for
     * a walk (`<prefix>*`, a GROUP item, a TODO item); undefined when the todo names none.
     */
    private _walkTodoProfile(item: QueuedPrompt, todoId?: string): string | undefined {
        if (parseTodoWalk(item.repeatCount) === undefined) { return undefined; }
        const questId = item.todoClaim?.questId ?? this.activeQuestId();
        const id = todoId ?? item.todoClaim?.todoId ?? item.repeatTodoId;
        if (!id || !questId) { return undefined; }
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { findTodoById } = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
            return findTodoById(questId, id)?.profile || undefined;
        } catch { return undefined; }
    }

    /**
     * Why the todos `ids` of `item`'s walk cannot run with their profiles (decisions 2 and 3, utils/todoRunSettings.ts):
     * a profile this window does not have. Another conversation family than the session's is no reason: the todo runs
     * in the session's slot of its kind (profkind1). Checked when the item is queued and again when a todo's turn
     * comes; undefined when they can.
     */
    private _todoProfilesRefusal(item: QueuedPrompt, ids?: readonly string[]): string | undefined {
        const walk = parseTodoWalk(item.repeatCount);
        if (!walk) { return undefined; }
        const questId = item.todoClaim?.questId ?? this.activeQuestId();
        if (!questId) { return undefined; }
        let todos: Array<{ id: string; profile?: string }> = [];
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const qt = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
            const wanted = ids ?? collectWalkTodos(walk, readQuestTodoEntries(questId, new Set()))
                .filter((e) => e.status !== 'completed' && e.status !== 'cancelled').map((e) => e.id);
            todos = wanted.map((id) => ({ id, profile: qt.findTodoById(questId, id)?.profile }));
        } catch { return undefined; }
        if (!todos.some((t) => t.profile)) { return undefined; }
        const section = loadSendToChatConfig()?.anthropic as ProfileSection | undefined;
        // A missing profile is refused; one of the other kind runs in the session's slot of its kind (profkind1).
        return todoProfilesRefusal(todos, (id) => lookupProfile(section, id));
    }

    /**
     * Claim a quest todo for the dispatch that is about to go out: write
     * `in-progress` and record on the item what that write overwrote. Returns
     * `false` when the status could not be written — see
     * {@link writeQuestTodoStatus} for why the caller must then stop.
     */
    private claimQuestTodo(item: QueuedPrompt, todo: { id: string; status?: string }): boolean {
        const questId = this.activeQuestId();
        if (!questId) {
            logQueue(`MP dispatch: no active quest — cannot claim todo '${todo.id}'`);
            return false;
        }
        const claim = claimTodo(QUEST_TODO_STATUS_PORT, questId, todo.id, todo.status);
        if (!claim) { return false; }
        item.todoClaim = claim;
        this._applyTodoChatVariables(item, questId, todo.id);
        // What the walk sent, whatever its answer: a checked member of a GROUP item is sent once (vscimpb129).
        if (!item.walkedTodos?.includes(todo.id)) { item.walkedTodos = [...(item.walkedTodos ?? []), todo.id]; }
        return true;
    }


    /**
     * The todo the sending item of lane `run` works on now (agent groups: the release a run works for, a partner run's
     * home group): the todo a walk or a process loop reached, else the claimed one, else a process item's; undefined
     * when nothing sends in the lane.
     */
    currentTodoOfRun(run: string): string | undefined {
        const item = this._items.find((i) => i.status === 'sending' && itemRun(i) === run);
        if (!item) { return undefined; }
        const processTodo = item.processRun?.todoId ?? (item.process as { todo?: string } | undefined)?.todo;
        const own = item.leaseWork?.currentTodo ?? (item.todoClaim && !item.todoClaim.released ? item.todoClaim.todoId : undefined) ?? processTodo;
        // A process item names its todo `<quest>/<id>` when it is another quest's: the home group asks this quest's.
        return own && own.includes('/') ? own.slice(own.indexOf('/') + 1) : own;
    }

    /**
     * Whether a sending item holds a live claim on the todo (a walk runs it):
     * the todo writer then leaves the todo's `on_done` to that claim's settle.
     */
    holdsTodoClaim(questId: string, todoId: string): boolean {
        return this.todoClaimHolder(questId, todoId) !== undefined;
    }

    /** The sending item holding a live claim on the todo (a walk runs it), if any. */
    todoClaimHolder(questId: string, todoId: string): QueuedPrompt | undefined {
        return this._items.find((i) => i.status === 'sending' && !!i.todoClaim && !i.todoClaim.released
            && i.todoClaim.questId === questId && i.todoClaim.todoId === todoId);
    }

    /**
     * At a claim's settle: the todo's `on_done` is carried out when its completion was left here or it is
     * completed now; its `notify` goes to whoever queued the item (`queuedBy`).
     */
    private async _settleTodoOnDone(claim: TodoClaim, item: QueuedPrompt): Promise<void> {
        const wasDeferred = takeDeferredTodoOnDone(claim.questId, claim.todoId);
        if (onDoneDueAtSettle(wasDeferred, readQuestTodoStatus(claim.questId, claim.todoId))) {
            this._runTodoOnDone(claim.questId, claim.todoId, item.run, item.queuedBy);
        }
    }

    /**
     * The todo a stage of `item` is about: for a `<prefix>*` walk the todo the stage's record names
     * (src/utils/todoIterationRecord.ts: a pre-prompt the todo its iteration is about to run, the main prompt the
     * claimed one, a follow-up the iteration's); for another item its claimed todo or the one it ran.
     */
    /**
     * The todo context a stage of `item` expands in (04_cex2, utils/todoFieldPlaceholders.ts), computed on first use:
     * the todo it runs, the group a GROUP walk (or a group's stage item) walks, the release todo in their chain, the
     * release run's version and folder. Undefined for a stage that works on none of them.
     */
    private _todoContextOf(item: QueuedPrompt, todoId: string | undefined): () => TodoContext | undefined {
        return () => {
            const quest = item.todoClaim?.questId ?? this.activeQuestId();
            if (!quest) { return undefined; }
            const walk = parseTodoWalk(item.repeatCount);
            const stage = walkStageOf(item);
            const groupId = walk?.kind === 'group' ? walk.id : stage && stage.kind !== 'todo-finished' ? stage.todo : undefined;
            const ownTodo = todoId ?? (stage?.kind === 'todo-finished' ? stage.todo : undefined);
            const releaseRun = this._releaseRunVariables(itemRun(item));
            if (!groupId && !ownTodo && !releaseRun) { return undefined; }
            try {
                // eslint-disable-next-line @typescript-eslint/no-require-imports
                const { liveTodoSource } = require('../services/todoResolverLive') as typeof import('../services/todoResolverLive');
                const source = liveTodoSource();
                return buildTodoContext(new TodoResolver(source), source.quests(), {
                    quest, ...(ownTodo ? { todoId: ownTodo } : {}), ...(groupId ? { groupId } : {}), ...(releaseRun ? { releaseRun } : {}),
                });
            } catch (err) {
                logQueueError(`the todo context of ${item.id}`, err);
                return releaseRun ? { releaseRun } : undefined;
            }
        };
    }

    /** A release run's `release-version` and `release-folder` (its run variables; the version else from its name); undefined outside one. */
    private _releaseRunVariables(run: string): { version?: string; folder?: string } | undefined {
        const parsed = parseReleaseRunName(run);
        if (!parsed) { return undefined; }
        const store = chatVariables();
        const read = (name: string): string | undefined => {
            const v = store?.withRun(run, () => store.getRaw(name));
            return typeof v === 'string' && v !== '' ? v : undefined;
        };
        const folder = read('release-folder');
        return { version: read('release-version') ?? parsed.version, ...(folder ? { folder } : {}) };
    }

    private _stageTodoId(item: QueuedPrompt, stage: 'prePrompt' | 'main' | 'followUp'): string | undefined {
        const questId = item.todoClaim?.questId ?? this.activeQuestId();
        const isTodoIteration = parseTodoWalk(item.repeatCount) !== undefined;
        return isTodoIteration
            ? todoForStage(stage, {
                isTodoIteration,
                claimedId: item.todoClaim?.todoId ?? item.repeatTodoId,
                nextId: stage === 'prePrompt' && questId ? pickNextTodoForIteration(item.repeatCount, walkEntriesOf(item, questId))?.id : undefined,
                lastId: item.repeatTodoId,
            })
            : (item.todoClaim?.todoId ?? item.repeatTodoId);
    }

    /**
     * The roles a stage of `item` runs with (gsel3; utils/promptRole.ts): the
     * todo it runs — for a `<prefix>*` walk the todo the stage's record names
     * (src/utils/todoIterationRecord.ts: a pre-prompt the todo its iteration is
     * about to run, the main prompt the claimed one, a follow-up the
     * iteration's); for another item its claimed todo or the one it ran
     * (a TODO item) — the item's own role and its run's default role.
     */
    stageRoleSource(item: QueuedPrompt | undefined, stage: 'prePrompt' | 'main' | 'followUp', todoId?: string): QueueRoleSource | undefined {
        if (!item) { return undefined; }
        const questId = item.todoClaim?.questId ?? this.activeQuestId();
        // A walk stage in flight (walkstages1) works on its own todo (a finished prompt's) or none, with its own role.
        const stageRun = activeWalkStageRun(item);
        const id = stageRun ? (stageRun.kind === 'todo-finished' ? stageRun.todo : undefined) : (todoId ?? this._stageTodoId(item, stage));
        const itemRole = stageRun?.role ?? item.role;
        let todoRole: string | undefined;
        let todoGuidelines: Record<string, string | string[]> | undefined;
        if (id && questId) {
            try {
                // eslint-disable-next-line @typescript-eslint/no-require-imports
                const { findTodoById } = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
                const todo = findTodoById(questId, id);
                todoRole = todo?.role || undefined;
                todoGuidelines = todo?.guidelines && Object.keys(todo.guidelines).length ? { ...todo.guidelines } : undefined;
            } catch { /* no todo store */ }
        }
        const settings = this._settingsOf(itemRun(item));
        const runDefaultRole = settings.defaultRole;
        const chain = questId ? this._guidelineChainOf(item, questId, id) : undefined;
        return {
            ...(todoRole ? { todoRole } : {}),
            ...(itemRole ? { itemRole } : {}),
            ...(runDefaultRole ? { runDefaultRole } : {}),
            ...(todoGuidelines ? { todoGuidelines } : {}),
            ...(chain ?? {}),
            ...(item.guidelines && Object.keys(item.guidelines).length ? { itemGuidelines: { ...item.guidelines } } : {}),
            ...(settings.guidelines && Object.keys(settings.guidelines).length ? { runGuidelines: { ...settings.guidelines } } : {}),
            // The prompt facts aspect conditions read (gsel20).
            kind: id ? 'todo' : item.type === 'timed' ? 'timed' : item.processRun && !item.processItem ? 'proceed' : 'queue',
            ...(id ? { todoId: id } : {}),
            run: itemRun(item),
            ...(promptStageOf({ walkStage: walkStageOf(item), repeatCount: item.repeatCount }, id) ? { stage: promptStageOf({ walkStage: walkStageOf(item), repeatCount: item.repeatCount }, id) as Exclude<PromptStage, ''> } : {}),
        };
    }

    /**
     * The review line of a GROUP or TODO item that has not ended (07_cex9): *review: on, from the release todo* — the
     * setting as it would be resolved when its work starts; undefined for other items or when the todos cannot be read.
     */
    reviewLineOf(item: QueuedPrompt, lookups?: import('../services/reviewTodos').ReviewPorts): string | undefined {
        const walk = parseTodoWalk(item.repeatCount);
        if (!walk || (walk.kind !== 'group' && walk.kind !== 'todo') || !['staged', 'pending', 'sending'].includes(item.status)) { return undefined; }
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const reviews = require('../services/reviewTodos') as typeof import('../services/reviewTodos');
            const quest = item.todoClaim?.questId ?? this.activeQuestId() ?? walk.quest;
            return reviewLine(reviews.resolveReviewFor(lookups ?? reviews.liveReviewPorts(), quest, `${walk.quest}/${walk.id}`, itemRun(item)));
        } catch { return undefined; }
    }

    /** The review lookups for one pass over many items (queuestate1): read once, remembered for the pass. Pass it to {@link reviewLineOf}. */
    reviewLookups(): import('../services/reviewTodos').ReviewPorts | undefined {
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const reviews = require('../services/reviewTodos') as typeof import('../services/reviewTodos');
            return reviews.memoizedReviewPorts(reviews.liveReviewPorts());
        } catch { return undefined; }
    }

    /** Add the review todo of a group whose work starts in run `run` (07_cex9, services/reviewTodos.ts); logged, never fatal. */
    private _ensureGroupReview(quest: string, groupRef: string, run: string): void {
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const reviews = require('../services/reviewTodos') as typeof import('../services/reviewTodos');
            const result = reviews.ensureReviewTodo(reviews.liveReviewPorts(), quest, groupRef, run);
            // The group's work starts: the base of its review ranges (07_cex10).
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            if (result.setting?.review) { (require('../services/reviewTools') as typeof import('../services/reviewTools')).noteReviewStart(quest, groupRef, run); }
            logQueue(result.action === 'add'
                ? `review: ${String(result.todo.id)} added to ${result.group} (${result.setting ? reviewLine(result.setting) : ''})`
                : `review: none for ${groupRef}: ${result.why}`);
        } catch (err) {
            logQueueError(`the review todo of ${groupRef}`, err);
        }
    }

    /**
     * A single todo's review (07_cex9) when its review is on: the review's text, the last stage of its item
     * (walkstages1); undefined when it is off. `start`: the item starts — the base of its review ranges is noted.
     */
    private _singleTodoReview(item: QueuedPrompt, quest: string, todoId: string, start: boolean): string | undefined {
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const reviews = require('../services/reviewTodos') as typeof import('../services/reviewTodos');
            const ports = reviews.liveReviewPorts();
            const found = ports.find(quest, todoId);
            if (!found || isReviewTodo(found.record)) { return undefined; }
            const setting = reviews.resolveReviewFor(ports, quest, todoId, itemRun(item));
            if (!setting.review) { return undefined; }
            if (start) {
                logQueue(`review: a review stage after ${todoId} (${reviewLine(setting)})`);
                // eslint-disable-next-line @typescript-eslint/no-require-imports
                (require('../services/reviewTools') as typeof import('../services/reviewTools')).noteReviewStart(quest, todoId, itemRun(item));
            }
            return singleTodoReviewText(found.record, quest, setting);
        } catch (err) {
            logQueueError(`the review of ${todoId}`, err);
            return undefined;
        }
    }

    /** Whether a stage of `item` works on a review todo: a walk's todo, or the todo a process item's loop is at. */
    private _stageWorksOnReviewTodo(item: QueuedPrompt, todoId?: string): boolean {
        try {
            const questId = item.todoClaim?.questId ?? this.activeQuestId();
            if (!questId) { return false; }
            let ref = parseTodoWalk(item.repeatCount) !== undefined ? (todoId ?? item.todoClaim?.todoId ?? item.repeatTodoId) : undefined;
            if (!ref && item.process) { ref = this.processService.guidelineContext(item, questId)?.todoRef; }
            if (!ref) { return false; }
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { findTodoById } = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
            const slash = ref.indexOf('/');
            const todo = slash > 0 ? findTodoById(ref.slice(0, slash), ref.slice(slash + 1)) : findTodoById(questId, ref);
            return isReviewTodo(todo as never);
        } catch { return false; }
    }

    /**
     * Note on `item` what the package-types level found for the todo a stage runs (07_cex6), once per todo: the
     * packages the listing does not know and the package types whose choices of one aspect meet.
     */
    private _noteGuidelines(item: QueuedPrompt, source: QueueRoleSource | undefined): void {
        if (!source?.todoId || !source.todoProjects?.length) { return; }
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const levels = require('../services/aspectChoiceLevels') as typeof import('../services/aspectChoiceLevels');
            if (!levels.promptNamesPackages(source)) { return; }
            const found = levels.packageTypeLevel(source.todoProjects);
            const notes = [
                ...found.notes,
                ...found.warnings.map((w) => `package types meet on aspect ${w.aspect}: ${w.choices.map((c) => `${c.choice} (${c.from})`).join(', ')}; both texts are sent`),
            ].map((n) => `todo ${source.todoId}: ${n}`);
            const next = [...new Set([...(item.guidelineNotes ?? []), ...notes])];
            if (next.length !== (item.guidelineNotes?.length ?? 0)) { item.guidelineNotes = next; }
        } catch (err) {
            logQueueError(`the guideline notes of ${item.id}`, err);
        }
    }

    /**
     * The guideline chain and process-type level of a stage of `item` (07_cex5, utils/aspectChainLevels.ts): the
     * process running it (a process item, a child its step queued, a Proceed prompt of a todo's process) with its
     * type and level, and from the todos — the same with and without a process — the group whose walk or loop sends
     * the todo (a GROUP walk, a group's start or end item, a loop's group level), the release todo in the chain and
     * their `guidelines` and `guidelines_text`. Undefined when nothing of it applies or the todos cannot be read.
     */
    private _guidelineChainOf(item: QueuedPrompt, quest: string, todoId: string | undefined): Partial<QueueRoleSource> | undefined {
        try {
            let proc: import('../services/queuedProcessService').ProcessGuidelineContext | undefined;
            const owner = item.process ? item : item.processChild ? this.getById(item.processChild.item) : undefined;
            if (owner?.process) {
                proc = this.processService.guidelineContext(owner, owner.todoClaim?.questId ?? quest);
            } else if (item.processRun?.todoId && item.processRun.process) {
                proc = this.processService.guidelineContextOfTodo(item.processRun.quest, item.processRun.todoId, item.processRun.process);
            }
            const walk = parseTodoWalk(item.repeatCount);
            const stage = walkStageOf(item);
            const groupId = walk?.kind === 'group' ? `${walk.quest}/${walk.id}`
                : stage && stage.kind !== 'todo-finished' ? `${stage.quest}/${stage.todo}`
                    : proc?.groupRef;
            // A group's own prompt (its start, its end, a group process's step) works on no todo of its own.
            const groupLevel = (stage && stage.kind !== 'todo-finished') || proc?.processType === 'group' || proc?.processType === 'release';
            const ownTodo = groupLevel ? undefined : todoId ?? (stage?.kind === 'todo-finished' ? stage.todo : undefined) ?? proc?.todoRef;
            const processGroup = proc?.processType === 'group' && !proc.groupRef && item.process ? item.process.todo : undefined;
            const releaseOwn = proc?.processType === 'release' && item.process ? item.process.todo : undefined;
            const groupRef = groupId ?? processGroup;
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { liveTodoSource } = require('../services/todoResolverLive') as typeof import('../services/todoResolverLive');
            const source = liveTodoSource();
            const { chainSourceOf } = require('../utils/aspectChainLevels') as typeof import('../utils/aspectChainLevels'); // eslint-disable-line @typescript-eslint/no-require-imports
            const chain = chainSourceOf(new TodoResolver(source), source.quests(), {
                quest, ...(ownTodo ? { todoId: ownTodo } : {}), ...(releaseOwn ? { groupId: releaseOwn } : groupRef ? { groupId: groupRef } : {}),
            });
            const { release: _r, group: _g, todo: _t, ...fields } = chain;
            const out: Partial<QueueRoleSource> = {
                ...fields,
                ...(proc ? { processType: proc.processType, ...(proc.guidelines ? { processGuidelines: { ...proc.guidelines } } : {}) } : {}),
            };
            return Object.keys(out).length ? out : undefined;
        } catch (err) {
            logQueueError(`the guideline chain of ${item.id}`, err);
            return undefined;
        }
    }

    /**
     * The role chip of `item` in the Prompt Queue editor (gsel11;
     * utils/promptRole.ts queueItemRoleView): the role it runs as by the
     * queue's order and where that comes from. The todo is the one it runs: its
     * claim, a TODO item's todo, a finished walk's last one; a walk over several
     * todos with none in hand shows `perTodo`. The step role is its Proceed
     * run's position. `todoRoleOf` reads a todo's role (the editor passes one
     * that reads each quest's todos once per state it builds).
     */
    roleViewOf(item: QueuedPrompt, todoRoleOf: (quest: string, id: string) => string | undefined = readTodoRole): QueueItemRoleView {
        const active = this.activeQuestId();
        const walk = parseTodoWalk(item.repeatCount);
        let todo: { quest: string; id: string } | undefined;
        let perTodo = false;
        if (item.todoClaim) {
            todo = { quest: item.todoClaim.questId, id: item.todoClaim.todoId };
        } else if (walk?.kind === 'todo') {
            todo = { quest: walk.quest, id: walk.id };
        } else if (walk) {
            const quest = walk.kind === 'group' ? walk.quest : active;
            if (item.status === 'sent' && item.repeatTodoId && quest) { todo = { quest, id: item.repeatTodoId }; } else { perTodo = true; }
        } else if (item.repeatTodoId && active) {
            todo = { quest: active, id: item.repeatTodoId };
        }
        let todoRole: string | undefined;
        if (todo) { try { todoRole = todoRoleOf(todo.quest, todo.id); } catch { /* no todo store */ } }
        let stepRole: string | undefined;
        if (item.processRun && active && item.processRun.quest === active) {
            try {
                // eslint-disable-next-line @typescript-eslint/no-require-imports
                const { ProcessStateStore } = require('./processStateStore') as typeof import('./processStateStore');
                const r = item.processRun;
                const todo = r.todoId && r.process ? { quest: r.quest, todoId: r.todoId, process: r.process, ...(r.owner ? { owner: r.owner } : {}) } : undefined;
                stepRole = ProcessStateStore.instance?.runOverview(r.run ?? 'default', todo).role || undefined;
            } catch { /* no process store */ }
        }
        return queueItemRoleView({ todoRole, itemRole: item.role, stepRole, runDefaultRole: this._settingsOf(itemRun(item)).defaultRole, perTodo });
    }

    /**
     * The chat variable `role` while `item`'s stage sends: held at the role the
     * stage runs as when that role is the queue's own (its todo's, the item's,
     * the run default's), else released (gsel3).
     */
    private async _holdStageRole(item: QueuedPrompt | undefined, processRun: ProcessRun | undefined, source: QueueRoleSource | undefined): Promise<void> {
        if (!item) { return; }
        const decided = await runInProcessPosition(processRun, () => runWithQueueRole(source, async () => livePromptRole()));
        if (rolesShownInChatVariable(decided.from)) {
            this._roleHolds.hold(item.id, decided.role);
            logQueue(`Item ${item.id}: runs as role ${decided.role} (${decided.from}); the chat variable role shows it while it sends`);
        } else {
            this._roleHolds.release(item.id);
        }
    }

    /** Release the chat-variable role of every item that no longer sends (gsel3). */
    private _syncRoleHolds(): void {
        for (const key of this._roleHolds.keys()) {
            const item = this._items.find((i) => i.id === key);
            if (!item || item.status !== 'sending') { this._roleHolds.release(key); }
        }
    }

    private _runTodoOnDone(questId: string, todoId: string, run: string | undefined, queuedBy: QueuedBy | undefined): void {
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { findTodoById } = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
            const todo = findTodoById(questId, todoId);
            if (!todo) { return; }
            void runTodoOnDone(questId, { ...todo, sourceFile: todo._sourceFile }, run || DEFAULT_RUN, queuedBy ? { queuedBy } : {})
                .catch((err) => logQueueError(`on_done of ${questId}/${todoId} failed`, err));
        } catch (err) {
            logQueueError(`on_done of ${questId}/${todoId} failed`, err);
        }
    }

    /**
     * The run ended before the claimed todo's answer arrived (stop, interrupt,
     * error, removal): put back the status the claim overwrote — only if the
     * todo still holds the runner's `in-progress`. Anything else is somebody
     * else's write and stays.
     */
    private releaseQuestTodoClaim(item: QueuedPrompt, reason: string): void {
        // A completion the todo writer left to this claim is still carried out: the agent completed it before the stop.
        if (item.todoClaim && !item.todoClaim.released && takeDeferredTodoOnDone(item.todoClaim.questId, item.todoClaim.todoId)) {
            this._runTodoOnDone(item.todoClaim.questId, item.todoClaim.todoId, item.run, item.queuedBy);
        }
        this._restoreTodoChatVariables(item);
        const result = releaseTodoClaim(QUEST_TODO_STATUS_PORT, item.todoClaim);
        if (result.outcome === 'none') { return; }
        item.todoClaim = result.claim;
        const claim = result.claim!;
        if (result.outcome === 'restored') {
            logQueue(`Todo claim released (${reason}): ${claim.questId}/${claim.todoId} back to '${claim.priorStatus}'`);
        } else if (result.outcome === 'left') {
            logQueue(`Todo claim released (${reason}): ${claim.questId}/${claim.todoId} is '${result.found}', not the runner's 'in-progress' — left as it is`);
        } else {
            logQueue(`Todo claim release FAILED (${reason}): could not restore ${claim.questId}/${claim.todoId} to '${claim.priorStatus}'`);
        }
    }

    /**
     * The todo record a stage of a todo iteration carries, or undefined
     * (src/utils/todoIterationRecord.ts): the main prompt its claimed todo, a
     * pre-prompt the todo the walk picks next, a follow-up the todo walked last.
     */
    private iterationTodoBlock(item: QueuedPrompt, stage: IterationStage, claimedId?: string): string | undefined {
        const isTodoIteration = parseTodoWalk(item.repeatCount) !== undefined;
        const questId = isTodoIteration ? this.activeQuestId() : undefined;
        if (!questId) { return undefined; }
        const todoId = todoForStage(stage, {
            isTodoIteration,
            claimedId,
            nextId: stage === 'prePrompt' ? pickNextTodoForIteration(item.repeatCount, walkEntriesOf(item, questId))?.id : undefined,
            lastId: item.repeatTodoId,
        });
        return todoId ? readQuestTodoBlock(questId, todoId) : undefined;
    }

    /**
     * The template an item's text is built with: "Run default" (RUN_DEFAULT_TEMPLATE) is the item's run's default
     * template at this moment (utils/runDefaultChoice.ts), anything else the template as stored.
     */
    private _templateOf(template: string | undefined, item: { run?: string } | undefined): string | undefined {
        return resolveItemTemplate(template, this._settingsOf(item ? itemRun(item as QueuedPrompt) : undefined).defaultMessageTemplateId);
    }

    private async _buildExpandedText(
        originalText: string,
        template?: string,
        repetition?: {
            repeatCount?: number;
            repeatIndex?: number;
            repeatPrefix?: string;
            repeatSuffix?: string;
            /** TODO ITERATION: the todo this dispatch is working on. */
            repeatTodoId?: string;
            repeatTodoTitle?: string;
        },
        templateRepetition?: { templateRepeatCount?: number; templateRepeatIndex?: number },
        /** A todo iteration's stage: the todo's record, appended (src/utils/todoIterationRecord.ts). */
        todoBlock?: string,
    ): Promise<string> {
        const repeatCount = Math.max(0, Math.round(repetition?.repeatCount || 0));
        const repeatIndex = Math.max(0, Math.round(repetition?.repeatIndex || 0));
        const repeatNumber = repeatIndex + 1;
        // Outer (template-level) repetition — same semantics as the inner
        // repeat, but counts how many times this item's entire PP/main/FU
        // sequence has been replayed. Zero when the item isn't part of a
        // template-repeat cycle, in which case the placeholders still
        // resolve to `0` / `1` rather than leaking `${...}` into prompts.
        const templateRepeatCount = Math.max(0, Math.round(templateRepetition?.templateRepeatCount || 0));
        const templateRepeatIndex = Math.max(0, Math.round(templateRepetition?.templateRepeatIndex || 0));
        const templateRepeatNumber = templateRepeatIndex + 1;
        const withAffixes = applyRepetitionAffixes({
            originalText,
            repeatCount,
            repeatIndex,
            repeatPrefix: repetition?.repeatPrefix,
            repeatSuffix: repetition?.repeatSuffix,
        });

        // Resolve repeat affix placeholders via the standard variable resolver.
        // repeatIndex is 0-based, repeatNumber is 1-based (repeatIndex + 1).
        // Supported syntax for repeat placeholders is ${repeatNumber}, ${repeatIndex}, ${repeatCount}.
        // Outer (template-repeat) variants use the templateRepeat* prefix.
        // Mustache placeholders are intentionally not supported for repeat affixes.
        const withResolvedAffixes = resolveVariables(withAffixes, {
            includeEditor: false,
            unresolvedBehavior: 'empty',
            enableExpressions: true,
            values: {
                repeatCount: String(repeatCount),
                repeatIndex: String(repeatIndex),
                repeatNumber: String(repeatNumber),
                templateRepeatCount: String(templateRepeatCount),
                templateRepeatIndex: String(templateRepeatIndex),
                templateRepeatNumber: String(templateRepeatNumber),
                // TODO ITERATION: empty outside `prefix*` mode, so a prompt
                // that references them in counter mode gets '' rather than a
                // leaked `${...}`.
                repeatTodoId: repetition?.repeatTodoId ?? '',
                repeatTodoTitle: repetition?.repeatTodoTitle ?? '',
            },
        });

        // The todo's record goes with the prompt text, inside the template's
        // `${userMessage}`. Its `${`
        // are escaped, so the passes below leave it as stored.
        let expanded = await expandTemplate(withTodoYaml(withResolvedAffixes, todoBlock), { includeEditorContext: false });
        expanded = await applyTemplateWrapping(expanded, template ?? '(None)');
        return expanded;
    }

    /**
     * Refresh the 'queue' window-status dot to reflect this window's *live*
     * local queue state — not a per-event stamp.
     *
     * The prompt queue is a single global queue shared by every window (it
     * lives in the symlinked `_ai/queue`). A discrete prompt-sent /
     * answer-received stamp would therefore show the same colour in every
     * window. What actually differs per window is whether *this* window is
     * driving the queue: auto-send enabled AND an item pending, or an item
     * mid-send. We light the dot in that case and clear it (idle/grey)
     * otherwise.
     *
     * Skips redundant writes when the computed active state is unchanged.
     */
    private _refreshQueueWindowStatus(): void {
        try {
            const hasSending = this._items.some(i => i.status === 'sending');
            const hasPending = this._items.some(i => i.status === 'pending');
            const active = hasSending || (hasPending && this._anyRunMayStart());
            if (active === this._lastQueueActiveWritten) { return; }
            const quest = (await_import_ChatVariablesStore())?.quest || '';
            const windowId = getWindowStatusWindowId();
            const workspaceName = getWindowStatusWorkspaceName();
            setWindowSubsystemActive(windowId, workspaceName, quest, 'queue', active);
            this._lastQueueActiveWritten = active;
        } catch {
            // Best-effort status panel update; queue processing must continue.
        }
    }

    // ----- lifecycle ---------------------------------------------------------

    static init(ctx: vscode.ExtensionContext): void {
        if (PromptQueueManager._inst) { return; }
        logQueue('PromptQueueManager initialising');
        const m = new PromptQueueManager();
        m.restore();
        m.startHealthCheck();
        m.setupStatusBarItem();
        // Start file watcher for cross-window sync
        startQueueWatching();
        m._queueChangeDisposable = onQueueChanged(() => {
            debugLog('[PromptQueueManager] Queue files changed on disk, reloading', 'INFO', 'queue');
            m._reloadFromDisk();
        });
        PromptQueueManager._inst = m;
        // `branches.autoMerge` (06_cex3) is read where a merge step would be appended: the override needs no action.
        const unregisterAutoMerge = processSettingsRuntime.register(AUTO_MERGE_SWITCH, { apply: () => undefined, restore: () => undefined });
        ctx.subscriptions?.push({ dispose: unregisterAutoMerge });
        // `leases` (06_cex5) too: the lease switch reads the run's override where a claim is decided.
        const unregisterLeases = processSettingsRuntime.register('leases', {
            // A process switching its run's leases is a resource log entry (06_cex6).
            apply: (run, value) => { logResource({ kind: 'process-switch', run, detail: `leases ${String(value)}, set by a process` }); },
            restore: (run, remaining) => { logResource({ kind: 'process-switch', run, detail: `leases back to ${remaining === undefined ? 'the run\'s own' : String(remaining)}` }); },
        });
        ctx.subscriptions?.push({ dispose: unregisterLeases });
        // `review` (07_cex9) is read where a group's work starts (services/reviewTodos.ts): the override needs no action.
        const unregisterReview = processSettingsRuntime.register(REVIEW_SWITCH, {
            apply: (run, value) => { logQueue(`review ${String(value)} in run ${run}, set by a process`); },
            restore: (run, remaining) => { logQueue(`review back to ${remaining === undefined ? 'the run\'s own' : String(remaining)} in run ${run}`); },
        });
        ctx.subscriptions?.push({ dispose: unregisterReview });
        // What the walk view reads of the queue: the todos items ahead run, the todos running items claim.
        walkQueueFacts = (item, questId) => m._walkQueueFacts(item, questId);
        PromptQueueManager._readyResolve?.(m);
        // The running turns' last activity line, from their sessions' live trails (the run detail of the remote control).
        const stopActivity = LiveTrailWriter.addObserver((event) => m.noteTurnActivity(event));
        ctx.subscriptions?.push(stopActivity);
        // An open ask is recorded on its item; asks a reload left open are shown again (vscimpb166).
        setOpenAskStore({ record: (itemId, call) => m._recordOpenAsk(itemId, call), clear: (itemId) => m._clearOpenAsk(itemId) });
        ctx.subscriptions?.push({ dispose: () => setOpenAskStore(undefined) });
        m._scheduleOpenAskRestore();
        // An item that stops sending (done, failed, interrupted, stopped, removed) gives the chat variable role back (gsel3).
        const stopRoleHolds = m._onDidChange.event(() => m._syncRoleHolds());
        ctx.subscriptions?.push(stopRoleHolds);
        // Items placed in front of a held item are sent; the held item runs its gate again after them (pefix2a).
        const stopHeldReview = m._onDidChange.event(() => m._scheduleHeldLaneReview());
        ctx.subscriptions?.push(stopHeldReview);
        // A run's queue done (its lane from sending to empty, nothing pending or held): `runFinished` (remote_control).
        const stopRunFinished = m._onDidChange.event(() => m._noteRunFinishes());
        ctx.subscriptions?.push(stopRunFinished);
        // A prompt starts or stops waiting for the user: the editor shows it on the item.
        const stopWaits = onUserWaitsChanged(() => m._onDidChange.fire());
        ctx.subscriptions?.push({ dispose: stopWaits });
        // A question opens or closes: the editor shows it (and its Open question button) on the item.
        const stopQuestions = AskUserRegistry.instance.onDidChange(() => m._onDidChange.fire());
        ctx.subscriptions?.push({ dispose: stopQuestions });
        // A turn starts or stops waiting in tomAi_waitFor: the item shows it (vscimpb82).
        const stopWaitFor = WaitForRegistry.instance.onChange((wait, phase, outcome) => m._onWaitForChange(wait.queueItemId, phase === 'begin' ? wait.state : undefined, outcome));
        ctx.subscriptions?.push({ dispose: stopWaitFor });
        // A soft interrupt is requested, holds, is released or ends: the item records it (vscimpb112).
        const stopSoft = SoftInterruptRegistry.instance.onDidChange((itemId) => m._onSoftInterruptChange(itemId));
        ctx.subscriptions?.push({ dispose: stopSoft });
        // Items other quests' windows sent while this window was not running, and from now on as they arrive.
        m._inboxChangeDisposable = onInboxChanged(() => { void m.takeInbox(); });
        void m.takeInbox();
        logQueue(`PromptQueueManager initialised — ${m._items.length} items restored, runs paused: ${m._pausedRuns().join(', ') || 'none'}`);
    }

    static get instance(): PromptQueueManager {
        if (!PromptQueueManager._inst) { throw new Error('PromptQueueManager not initialised'); }
        return PromptQueueManager._inst;
    }

    private static _readyResolve: ((m: PromptQueueManager) => void) | undefined;
    private static readonly _ready: Promise<PromptQueueManager> = new Promise((resolve) => { PromptQueueManager._readyResolve = resolve; });

    /**
     * The manager once it runs. A view that subscribes while the extension
     * activates — an editor tab VS Code restores after a reload, before
     * `init` — subscribes through this, or it would listen to nothing.
     */
    static whenReady(): Promise<PromptQueueManager> {
        return PromptQueueManager._inst ? Promise.resolve(PromptQueueManager._inst) : PromptQueueManager._ready;
    }

    dispose(): void {
        logQueue('PromptQueueManager disposing');
        for (const timer of this._autoContinueTimers.values()) { clearTimeout(timer); }
        this._autoContinueTimers.clear();
        if (this._reloadDebounceTimer) {
            clearTimeout(this._reloadDebounceTimer);
            this._reloadDebounceTimer = undefined;
        }
        if (this._heldReviewTimer) { clearTimeout(this._heldReviewTimer); this._heldReviewTimer = undefined; }
        this.stopHealthCheck();
        this._queueChangeDisposable?.dispose();
        this._inboxChangeDisposable?.dispose();
        this._statusBarChangeDisposable?.dispose();
        this._statusBarItem?.dispose();
        stopQueueWatching();
        this._onDidChange.dispose();
        this._onPromptSent.dispose();
        this._onAnswerReceived.dispose();
    }

    private setupStatusBarItem(): void {
        if (this._statusBarItem) { return; }
        this._statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
        this._statusBarItem.command = 'tomAi.editor.promptQueue';
        this._statusBarItem.name = 'Prompt Queue Status';
        this._statusBarItem.show();
        this._statusBarChangeDisposable = this.onDidChange(() => this.updateStatusBarItem());
        this.updateStatusBarItem();
    }

    private updateStatusBarItem(): void {
        if (!this._statusBarItem) { return; }
        const pending = this._items.filter(i => i.status === 'pending').length;
        const sending = this._items.filter(i => i.status === 'sending').length;

        // The window's run held or waiting: the same icon and word as its run tab (vscimpb112).
        const runSending = this._items.find((i) => i.status === 'sending' && itemRun(i) === this._windowRun());
        const held = runSending ? runStatusBarText({
            run: this._windowRun(),
            softInterrupt: SoftInterruptRegistry.instance.stateOf(runSending.id) ?? runSending.softInterrupt,
            ...(this.waitingForUserOf(runSending.id).includes('question') ? { question: { firstLine: this.pendingQuestionOf(runSending.id)?.firstLine } } : {}),
            waitingFor: runSending.waitingFor,
        }) : undefined;
        if (held) {
            this._statusBarItem.text = held.text;
            this._statusBarItem.tooltip = held.tooltip;
            return;
        }
        if (sending > 0) {
            this._statusBarItem.text = '$(sync~spin) Queue Sending...';
            this._statusBarItem.tooltip = `Prompt Queue active: sending ${sending}, pending ${pending}`;
            return;
        }

        const paused = this._pausedRuns();
        if (this.allRunQueueSettings().some((r) => r.settings.autoSend) || this._items.some((i) => i.status === 'pending' && this._autoSendFor(i))) {
            this._statusBarItem.text = `$(play) Queue Active (${pending} pending)`;
            this._statusBarItem.tooltip = `Prompt Queue auto-send on${paused.length ? `; paused runs: ${paused.join(', ')}` : ''}`;
            return;
        }

        this._statusBarItem.text = '$(debug-pause) Queue Paused';
        this._statusBarItem.tooltip = `Prompt Queue paused (${pending} pending)`;
    }

    private startHealthCheck(): void {
        if (this._healthCheckTimer) { return; }
        this._healthCheckTimer = setInterval(() => {
            void this.runHealthCheck();
        }, HEALTH_CHECK_INTERVAL_MS);
    }

    private stopHealthCheck(): void {
        if (!this._healthCheckTimer) { return; }
        clearInterval(this._healthCheckTimer);
        this._healthCheckTimer = undefined;
    }

    private async runHealthCheck(): Promise<void> {
        // The inbox: a file the folder watcher missed, or a claim a stopped window left behind.
        await this.takeInbox();
        // Resume rate-limit "waiting" items whose reset+buffer instant has
        // arrived: flip them back to `pending` so the normal send path retries
        // them. Because this runs on the health-check timer (which survives a
        // window reload) the retry fires at the right instant even if the
        // window was reloaded while the item was parked.
        const nowMs = Date.now();
        /** The runs of the parked items that became due: they resume even while their run is paused. */
        const resumedRuns = new Set<string>();
        let resumedWaiting = false;
        for (const item of this._items) {
            if (item.status === 'waiting' && isWaitingDue(item.waitingUntil, nowMs)) {
                clearWaitingState(item);
                resumedWaiting = true;
                resumedRuns.add(itemRun(item));
                logQueue(`Health check: reset window elapsed for item ${item.id}; resuming as pending`);
            }
        }

        // Fire due `retry` items: flip them back to `pending` (preserving the
        // backoff attempt) so the normal send path retries them. Because this
        // runs on the health-check timer the retry fires at the right instant
        // even across a window reload. See queueRetryTransitions.fireRetry.
        let resumedRetry = false;
        for (const item of this._items) {
            if (item.status === 'retry' && isRetryDue(item.retryUntil, nowMs)) {
                fireRetry(item);
                resumedRetry = true;
                resumedRuns.add(itemRun(item));
                logQueue(`Health check: retry countdown elapsed for item ${item.id}; resuming as pending`);
            }
        }

        // An ask whose window has gone since (closed, or reloaded while its heartbeat was still fresh) is taken
        // over and shown here (vscimpb166).
        this._keepItemsWithOpenAsk(this._items);
        this._scheduleOpenAskRestore(0);

        if (resumedWaiting || resumedRetry) {
            this.persistSettings();
            this.persist();
            this._onDidChange.fire();
        }

        // While any item is still parked in `waiting` (rate-limit reset not yet
        // due) or `retry` (backoff countdown not yet due), hold every send: the
        // parked item keeps its queue position at the top and the queue stays
        // visibly stopped rather than draining past the stuck prompt. The
        // health-check above resumes the parked item when its instant arrives.
        // An item parked for its profile's limit (`waitingProfileId`, rmcfollow9) holds only the items that would
        // run on that profile (`_limitHoldOf`); one parked before the profile was recorded holds every send.
        const hasBlockingWaiting = this._items.some(i => (i.status === 'waiting' && !i.waitingProfileId) || i.status === 'retry');

        const pendingCount = this._items.filter(i => i.status === 'pending').length;
        const interruptedCount = this._items.filter(i => i.status === 'interrupted').length;
        const sendingCount = this._items.filter(i => i.status === 'sending').length;
        const decisions = computeHealthCheckDecisions({
            autoSendEnabled: this._anyRunMayStart(),
            // A lane can be idle while another sends: the drain is due whenever an item could start
            // (the stale-sending check still sees what sends).
            laneStartPossible: this._laneStarts().length > 0,
            // An interrupted item is work the drain must pick up — it resumes via
            // the hook at the top of `sendNext` — so it counts towards the
            // trigger. This is what lets Auto-Start replay it after a reload.
            pendingCount: pendingCount + interruptedCount,
            sendingCount,
        });

        logQueue(`Health check: items=${this._items.length}, sending=${sendingCount}, pending=${pendingCount}, pausedRuns=${this._pausedRuns().join(',') || 'none'}, blockingWaiting=${hasBlockingWaiting}`);

        if (hasBlockingWaiting) {
            logQueue('Health check holding all sends: an item is waiting for its rate-limit reset or retry backoff');
        } else if (decisions.shouldTriggerSendNext) {
            logQueue('Health check detected pending prompts without active sending; triggering sendNext');
            await this.sendNext();
        } else if (resumedWaiting || resumedRetry) {
            // A parked item (waiting reset OR retry backoff) just became due,
            // but auto-send may be off (the
            // queue could have been paused independently). Drive the drain
            // directly so it resumes regardless of the auto-send flag.
            logQueue('Health check resuming after a parked window (rate-limit reset, retry backoff, or deferred start)');
            await this.sendNext(resumedRuns);
        }
    }

    /**
     * Apply the chat-variable updates carried by one *final* answer. Every
     * final answer goes through here so a repeating / multi-stage queue item
     * propagates responseValues for EVERY stage — each pre-prompt, the main
     * prompt, every repeat, and every follow-up: {@link _propagateDirectAnswer}
     * parses responseValues out of the answer text and passes
     * `source: 'anthropic'`.
     */
    private propagateAnswerResponseValues(
        answer: Record<string, unknown> | undefined,
        source: ChangeSource,
        item?: QueuedPrompt,
    ): void {
        debugLog(`[PromptQueueManager] propagateAnswerResponseValues called (source=${source})`, 'DEBUG', 'queue');
        if (!answer || typeof answer !== 'object') {
            debugLog(`[PromptQueueManager] propagateAnswerResponseValues: no answer object`, 'DEBUG', 'queue');
            return;
        }

        const normalized = normalizeResponseValues((answer as any).responseValues as Record<string, unknown> | undefined);
        if (Object.keys(normalized).length === 0) {
            debugLog(`[PromptQueueManager] propagateAnswerResponseValues: no values to propagate`, 'DEBUG', 'queue');
            return;
        }

        const { chatResponseValues, customValues } = splitResponseValues(normalized);
        debugLog(`[PromptQueueManager] propagateAnswerResponseValues: propagating ${Object.keys(chatResponseValues).length} values: ${JSON.stringify(chatResponseValues)}`, 'INFO', 'queue');

        const answerRequestId = typeof (answer as any).requestId === 'string' ? (answer as any).requestId : undefined;

        try {
            const { updateChatResponseValues } = require('../handlers/handler_shared');
            updateChatResponseValues(chatResponseValues);
            debugLog(`[PromptQueueManager] propagateAnswerResponseValues: updated handler_shared`, 'DEBUG', 'queue');
        } catch (e) {
            debugLog(`[PromptQueueManager] propagateAnswerResponseValues: handler_shared error: ${e}`, 'WARN', 'queue');
        }

        try {
            const chatStore = await_import_ChatVariablesStore() as any;
            if (chatStore && typeof chatStore.setCustomBulk === 'function') {
                if (Object.keys(customValues).length > 0) {
                    debugLog(`[PromptQueueManager] propagateAnswerResponseValues: calling setCustomBulk with ${Object.keys(customValues).length} values: ${JSON.stringify(customValues)}`, 'INFO', 'queue');
                    // Lanes send several runs at once (Queue per run): the values go to the answering item's run.
                    const write = (): void => chatStore.setCustomBulk(customValues, source, answerRequestId);
                    if (item && typeof chatStore.withRun === 'function') {
                        chatStore.withRun(laneOf(item), write);
                    } else {
                        write();
                    }
                    debugLog(`[PromptQueueManager] propagateAnswerResponseValues: setCustomBulk completed`, 'DEBUG', 'queue');
                } else {
                    debugLog(`[PromptQueueManager] propagateAnswerResponseValues: no custom values to set (all built-in)`, 'DEBUG', 'queue');
                }
            } else {
                debugLog(`[PromptQueueManager] propagateAnswerResponseValues: chatStore not available or setCustomBulk not a function`, 'WARN', 'queue');
            }
        } catch (e) {
            debugLog(`[PromptQueueManager] propagateAnswerResponseValues: chatStore error: ${e}`, 'WARN', 'queue');
        }
    }

    /**
     * Propagate responseValues carried by a *direct* (Anthropic) answer. The
     * queue's Anthropic transport returns the model's answer text inline rather
     * than through an answer file, so we parse the structured responseValues out
     * of the free-form text here. Called once per direct dispatch — i.e. for
     * every pre-prompt, the main prompt, every repeat, and every follow-up — so
     * variable setting works on every final answer, not only the last.
     */
    private _propagateDirectAnswer(text: string, item?: QueuedPrompt): void {
        if (!text) { return; }
        this.propagateAnswerResponseValues({ responseValues: extractResponseValuesFromText(text) }, 'anthropic', item);
    }

    // ----- queue CRUD --------------------------------------------------------

    get items(): readonly QueuedPrompt[] { return this._items; }

    /** The items as USER NOTIFICATIONS reads their holding state (vscimpb170). */
    holdingItems(): HoldingItem[] {
        return this._items.map((i) => {
            const decisionTodo = i.status === 'decision-needed' ? this._decisionTodoOf(i) : undefined;
            return {
                id: i.id,
                status: i.status,
                run: itemRun(i),
                ...(i.needsAttention ? { needsAttention: i.needsAttention } : {}),
                ...(i.error ? { error: i.error } : {}),
                ...(i.blockedOn ? { blockedOn: i.blockedOn } : {}),
                ...(decisionTodo ? { decisionTodo } : {}),
                preview: (i.originalText ?? '').replace(/\s+/g, ' ').trim().slice(0, 60) || i.id,
            };
        });
    }

    /**
     * The todo a `decision-needed` item waits at (USER NOTIFICATIONS offers to continue the queue once the todo
     * has left decision-needed): a walk's first todo still `decision-needed`, else the first of its
     * `todoIdPattern` todos that is. Undefined when none is found.
     */
    private _decisionTodoOf(item: QueuedPrompt): { quest: string; id: string } | undefined {
        const questId = this.activeQuestId();
        if (!questId) { return undefined; }
        try {
            const walk = parseTodoWalk(item.repeatCount);
            if (walk) {
                const hit = collectWalkTodos(walk, walkEntriesOf(item, questId)).find((e) => needsAttentionStatus(e.status) && !e.excluded);
                if (hit) { return { quest: walk.kind === 'prefix' ? questId : walk.quest, id: hit.id }; }
            }
            const ids = (item.todoIdPattern ?? '').split(',').map((p) => p.trim()).filter((p) => p && !p.endsWith('*'));
            const entries = readQuestTodoEntries(questId);
            const hit = ids.find((id) => entries.some((e) => e.id === id && needsAttentionStatus(e.status)));
            return hit ? { quest: questId, id: hit } : undefined;
        } catch { return undefined; }
    }
    get pendingCount(): number { return this._items.filter(i => i.status === 'pending').length; }
    /** The window's run's auto-send (settings per run: {@link runQueueSettings}). */
    get autoSendEnabled(): boolean { return this._settingsOf(undefined).autoSend; }

    /**
     * Switch the window's run's auto-send. Pausing has no immediate effect —
     * the pause gate catches the run's next repetition; an in-flight rep
     * finishes naturally. Switching on replays the run's interrupted item,
     * else resumes its paused item, else starts its lane (setRunQueueSettings).
     */
    set autoSendEnabled(v: boolean) {
        this.setRunAutoSend(undefined, v, 'autoSendEnabled (the window\'s run; the caller named no source)');
    }

    /**
     * Put back to `pending` the items whose decision block is over, just before
     * picking the next one to send.
     *
     * Held items are re-checked here rather than when auto-send is switched on,
     * because the answer can arrive at any point — while the queue is draining
     * other prompts, not only while it is paused. Reading the todos on every
     * drain step is cheap next to dispatching a prompt, and the alternative
     * (release on resume) re-blocked the item immediately and switched auto-send
     * back off, which is what made the play button look like a no-op.
     */
    private _releaseResolvedDecisionItems(): void {
        const unblocked = this._releaseUnblockedItems();
        const decided = this._releaseDecidedItems();
        this._resumeRunsAfterHolds([...unblocked, ...decided]);
    }

    /**
     * Put back to `pending` the `decision-needed` items whose todo has left `decision-needed` — set to another
     * status by the user, by the Q and A editor's Answer done (`releaseDecisions`) or by an agent. Answering a
     * decision never releases an item: the todo keeps its status until one of those changes it (pefix1).
     * Answers the released items.
     */
    private _releaseDecidedItems(): QueuedPrompt[] {
        if (!this._items.some(i => i.status === 'decision-needed')) { return []; }
        const questId = this.activeQuestId();
        const released = releaseResolvedDecisionItems(this._items, (item) => (questId ? walkEntriesOf(item, questId) : []));
        if (released.length === 0) { return []; }
        logQueue(`Todo out of decision-needed — releasing ${released.map(i => i.id).join(', ')} back to pending`);
        this.persist();
        this._onDidChange.fire();
        return released;
    }

    /**
     * Held items were released (blocker completed, the todo out of decision-needed): switch on again the runs their hold had
     * paused (`holdPausedRun`), when the run's `autoResumeHeld` is on, its auto-send was not set since, and no
     * other item of it is still held by a hold that paused it. A run the user paused stays paused.
     */
    private _resumeRunsAfterHolds(released: readonly QueuedPrompt[], why = 'no longer held (blocker completed or the todo out of decision-needed)'): void {
        const runs = new Map<string, QueuedPrompt[]>();
        for (const item of released) {
            delete item.holdLentAutoSend;
            if (!item.holdPausedRun) { continue; }
            delete item.holdPausedRun;
            const run = itemRun(item);
            runs.set(run, [...(runs.get(run) ?? []), item]);
        }
        for (const [run, items] of runs) {
            const settings = this._settingsOf(run);
            const stillHeld = this._items.some((i) => i.holdPausedRun && itemRun(i) === run && (i.status === 'todo-blocked' || i.status === 'decision-needed'));
            if (settings.autoSend || !settings.autoResumeHeld || stillHeld) {
                logQueue(`Run ${run}: held item(s) ${items.map((i) => i.id).join(', ')} released; not resumed (${settings.autoSend ? 'it sends already' : !settings.autoResumeHeld ? 'auto-resume after a hold is off' : 'another item of it is still held'})`);
                continue;
            }
            const reason = `${items.map((i) => i.id).join(', ')} ${why}`;
            logQueue(`Run ${run} resumed by itself: ${reason}`);
            emitRunResumed(run, reason, items[0]?.id);
            this.setRunAutoSend(run, true, `the queue: ${reason}`);
        }
        if (runs.size) { this.persist(); }
    }

    private _heldReviewTimer: ReturnType<typeof setTimeout> | undefined;

    /** Review the held lanes once the current change is through ({@link _reviewHeldLanes}). */
    private _scheduleHeldLaneReview(): void {
        if (this._heldReviewTimer) { return; }
        if (!this._items.some((i) => HELD_LANE_STATUSES.includes(i.status) || i.holdLentAutoSend)) { return; }
        this._heldReviewTimer = setTimeout(() => {
            this._heldReviewTimer = undefined;
            this._reviewHeldLanes();
        }, 0);
    }

    /**
     * Items in front of a held item (pefix2a; utils/queueLanes.ts itemsAheadOfHeld): an item placed ahead of a
     * `todo-blocked` / `decision-needed` item of its lane — moved up or to the front, queued next or at the top —
     * is sent while the held item keeps its status and walk position. When the hold had switched the run's
     * auto-send off, it is switched on again and that is recorded (`holdLentAutoSend`). Once nothing stands in
     * front of the held item any more it is the head again and its gate runs again: released (the blocker done,
     * the todo out of decision-needed) it goes on at the same todo; still held, the run's auto-send goes off again
     * if it was lent.
     */
    private _reviewHeldLanes(): void {
        const ahead = itemsAheadOfHeld(this._items);
        let changed = false;
        let send = false;
        for (const held of this._items.filter((i) => HELD_LANE_STATUSES.includes(i.status))) {
            const run = itemRun(held);
            const before = ahead.get(held.id);
            if (before) {
                if (held.holdPausedRun && !held.holdLentAutoSend && !this._settingsOf(run).autoSend) {
                    held.holdLentAutoSend = true;
                    this._putRunSettings(run, { ...this._settingsOf(run), autoSend: true });
                    this.persistSettings();
                    logQueue(`Run ${run}: ${before.map((i) => i.id).join(', ')} placed in front of held item ${held.id} — sent first (the hold's pause lifted meanwhile)`);
                    emitRunResumed(run, `${before.map((i) => i.id).join(', ')} placed in front of held item ${held.id}`, before[0].id);
                    changed = true;
                }
                if (this._settingsOf(run).autoSend && before.some((i) => i.status === 'pending')) { send = true; }
                continue;
            }
            if (!held.holdLentAutoSend) { continue; }
            // The head again: its gate runs again.
            delete held.holdLentAutoSend;
            changed = true;
            this._releaseResolvedDecisionItems();
            if (HELD_LANE_STATUSES.includes(held.status)) {
                if (held.holdPausedRun) {
                    this._putRunSettings(run, { ...this._settingsOf(run), autoSend: false });
                    this.persistSettings();
                    logQueue(`Run ${run} paused again: held item ${held.id} is the head again and still ${held.status}`);
                    emitRunPaused(run, `item ${held.id} is still ${held.status}`, held.id);
                }
            } else {
                logQueue(`Held item ${held.id} is the head again and goes on (${held.status})`);
                send = true;
            }
        }
        if (changed) { this.persist(); this._onDidChange.fire(); }
        if (send && this._mayDrain()) { void this.sendNext(); }
    }

    /**
     * The user took held `item` out of its hold (`todo-blocked` or `decision-needed` → staged or pending): its
     * hold notices are dismissed in USER NOTIFICATIONS, and the run its hold paused goes on as when the hold is
     * over by itself ({@link _resumeRunsAfterHolds}: only when the hold had switched the run's auto-send off).
     * The walk position stays: a later Pending resumes at the same todo.
     */
    private _releaseStoppedHold(item: QueuedPrompt, fromStatus: QueuedPromptStatus): void {
        dismissQueueHoldNotices(item.id);
        this._resumeRunsAfterHolds([item], `no longer held (moved from ${fromStatus} to ${item.status} by the user)`);
    }

    /**
     * Look again at the held items (`todo-blocked`, `decision-needed`) now: a todo file changed (a blocker was
     * completed, a todo left decision-needed — in this window, another window or another quest). Released items go back to
     * pending and the runs their hold paused go on ({@link _resumeRunsAfterHolds}).
     */
    recheckHeldItems(): void {
        if (!this._items.some((i) => i.status === 'todo-blocked' || i.status === 'decision-needed')) { return; }
        this._releaseResolvedDecisionItems();
    }

    /**
     * Put back to `pending` the `todo-blocked` items whose todo is no longer
     * blocked: its blockers were completed (a todo still marked `blocked` whose
     * blockers are all done is set back to `not-started` first).
     */
    private _releaseUnblockedItems(): QueuedPrompt[] {
        const held = this._items.filter(i => i.status === 'todo-blocked');
        if (!held.length) { return []; }
        const questId = this.activeQuestId();
        const released: QueuedPrompt[] = [];
        let textChanged = false;
        for (const item of held) {
            // A process item (04_cex4) is looked at again by its runner; an open ask waits for its decision.
            if (item.processHold) {
                if (item.processHold.kind === 'ask-user') { continue; }
                // Run-busy (qslotloop1): not released while the process item it waits for is still open — one that only
                // steps aside for its slot has not finished; released, the two would swap without end.
                if (item.processHold.kind === 'run-busy' && runBusyBy(this._items, item)) { continue; }
            } else if (item.groupOpen && questId) {
                // Held at its end with open members (groupopen1): released once a member can be sent again or none is open.
                const still = this._groupOpenStill(item, questId);
                if (still) {
                    const why = groupOpenHoldText(still.group, still.open);
                    if (item.blockedOn !== why) {
                        item.blockedOn = why;
                        item.groupOpen = { ...item.groupOpen, members: still.open };
                        textChanged = true;
                    }
                    continue;
                }
                this._endGroupOpen(item);
            } else if (item.leaseWork?.wait) {
                // Why: a lease wait is retried by its own timer, with its back-off. Released here, every todo-file
                // change (its own claim's among them) would send it again at once (heldlease1).
                continue;
            } else if (questId) {
                const block = this._todoBlockOf(item, questId);
                if (block) {
                    // Still held: its text names the blockers open now, not those of when it was first held (heldtext1).
                    if (item.blockedOn !== block.why || item.blockedTodo !== block.id) {
                        item.blockedOn = block.why;
                        item.blockedTodo = block.id;
                        textChanged = true;
                    }
                    continue;
                }
            }
            item.status = 'pending';
            delete item.blockedOn;
            delete item.blockedTodo;
            delete item.processHold;
            released.push(item);
        }
        if (!released.length) {
            if (textChanged) { this.persist(); this._onDidChange.fire(); }
            return [];
        }
        logQueue(`Blockers completed — releasing ${released.map((i) => i.id).join(', ')} back to pending`);
        this.persist();
        this._onDidChange.fire();
        return released;
    }

    /**
     * What blocks the todo item `item` is about, or undefined when nothing
     * does. A walk: the todo it would take next (the todos whose blockers are
     * done are released first). A plain item naming todos in `todoIdPattern`:
     * the first of them that is blocked. Blockers completed in the meantime
     * never block: a todo still marked `blocked` is set back to `not-started`.
     */
    private _todoBlockOf(item: QueuedPrompt, questId: string): { id: string; why: string } | undefined {
        if (parseTodoWalk(item.repeatCount) !== undefined) {
            releaseUnblockedTodos(item.repeatCount, questId, QUEST_TODO_UNBLOCK_PORT);
            const entries = walkEntriesOf(item, questId);
            const blocked = blockHoldingWalk(item.repeatCount, entries);
            if (blocked.length) { return { id: blocked[0].id, why: `todo ${blocked[0].id} ${blocked[0].blockedReason}` }; }
            // The user's todo a later member depends on (groupopen1) holds it until it is done.
            const plan = planMainStageDispatch(item.repeatCount, item.repeatIndex || 0, item.resolvedRepeatCount ?? 0, entries);
            return plan.mode === 'todo' ? this._userActionGateOf(item, questId, entries, plan.todo.id) : undefined;
        }
        const ids = (item.todoIdPattern ?? '').split(',').map((p) => p.trim()).filter((p) => p && !p.endsWith('*'));
        if (!ids.length) { return undefined; }
        const { states, todos } = questTodoBlockData(questId, new Set(ids));
        const ctx = walkBlockContextOf(item, questId);
        for (const id of ids) {
            const state = states.get(id);
            if (!state) { continue; }
            if (state.releasable) {
                logQueue(`Item ${item.id}: todo ${id} unblocked (blockers done: ${state.met.join(', ')})`);
                // Through the unblock port, as the walk's release (the claim rules write no status back themselves).
                QUEST_TODO_UNBLOCK_PORT.writeStatus(questId, id, 'not-started');
                continue;
            }
            const todo = todos.get(id);
            const block = effectiveBlock({ id, status: todo?.status, blockedBy: todo?.blocked_by, blockedUntil: todo?.blocked_until }, state, ctx);
            if (block.blocked) { return { id, why: `todo ${id} ${block.reason}` }; }
        }
        return undefined;
    }

    /** Hold `item` as `todo-blocked` (`why`: the todo and what it waits for) and pause its run, as an open decision does. */
    private _holdTodoBlocked(item: QueuedPrompt, why: string, todoId?: string): void {
        logQueue(`Item ${item.id}: held, ${why}`);
        item.status = 'todo-blocked';
        item.blockedOn = why;
        if (todoId) { item.blockedTodo = todoId; } else { delete item.blockedTodo; }
        item.awaitingAnswer = false;
        item.inFlightRepetition = undefined;
        if (this._pauseRunOf(item, `item ${item.id} is blocked: ${why}`)) { item.holdPausedRun = true; }
        this.persist();
        this._onDidChange.fire();
        void this._giveBackLeasesWhileHeld(item, why);
    }

    /**
     * A walk, TODO or GROUP item held before its work runs (a blocked todo, an open decision) gives back every lease it
     * holds, so a hold that lasts days keeps no resource from another run (heldlease1). The leases are claimed again
     * before it is sent: its group's at the next dispatch, its todo's when the walk takes the todo. A process item keeps
     * its own (its holds stop a step that is running; its phase hold releases them itself) — but at its loop's
     * `todo-blocked` hold (`processLoop`: no step runs, a member or its todo is blocked) it gives them back too, and
     * claims its group's again when the loop goes on ({@link _reclaimGroupLeases}, grplease2).
     */
    private async _giveBackLeasesWhileHeld(item: QueuedPrompt, reason: string, opts: { processLoop?: boolean } = {}): Promise<void> {
        const p = queueLeasePorts();
        const work = item.leaseWork;
        if (!p || !work?.held.length || (item.process && !opts.processLoop)) { return; }
        try {
            const released = await releaseLeases(p, work);
            const resources = [...new Set(released.flatMap((h) => h.resources))];
            delete work.currentTodo;
            delete work.freeAfter;
            work.givenBack = { resources, at: p.now().toISOString(), reason };
            logQueue(`Item ${item.id}: held (${reason}) — leases given back: ${resources.join(', ')}; claimed again before it is sent`);
            const waiting = this._items.filter((o) => o !== item && o.leaseWork?.wait?.resources?.some((r) => resources.some((x) => resourcesOverlap(r, x))));
            if (waiting.length) {
                try {
                    // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the tools reach back into the queue
                    (require('../tools/work-type-tools.js') as typeof import('../tools/work-type-tools')).liveWorkTypePorts()
                        .notify('Leases given back', `${item.id} is held (${reason}) and gave back ${resources.join(', ')}; waiting for them: ${waiting.map((o) => o.id).join(', ')}.`);
                } catch { /* no notifications yet: the queue log says it */ }
            }
            this.persist();
            this._onDidChange.fire();
        } catch (err) { logQueueError(`giving back the leases of held item ${item.id}`, err); }
    }

    /**
     * What the walk view (utils/walkBlockView.ts) reads of the queue for `item`:
     * the todos the items ahead of it run — the single todos they name, the open
     * todos of their walks and groups — and the todos another running item holds
     * a claim on. Ahead: before it in the queue, in its own lane, and not finished (sent, failed and chat sends do
     * not count). Lanes run side by side, so an item of another lane never runs first (walkahead1).
     */
    private _walkQueueFacts(item: QueuedPrompt, questId: string): { queuedAhead(quest: string, id: string): boolean; claimedElsewhere(id: string): boolean } {
        let ahead: Set<string> | undefined;
        const aheadSet = (): Set<string> => {
            if (ahead) { return ahead; }
            ahead = new Set<string>();
            const at = this._items.indexOf(item);
            const lane = itemRun(item);
            const before = at < 0 ? [] : this._items.slice(0, at).filter((i) => itemRun(i) === lane && !['sent', 'error', 'chat', 'chat-sent'].includes(i.status));
            let entries: TodoIterationSource[] | undefined;
            for (const i of before) {
                for (const id of (i.todoIdPattern ?? '').split(',').map((p) => p.trim()).filter((p) => p && !p.endsWith('*'))) { ahead.add(id); }
                const walk = parseTodoWalk(i.repeatCount);
                if (!walk) { continue; }
                entries ??= readQuestTodoEntries(questId);
                for (const e of collectWalkTodos(walk, entries)) {
                    if (e.status !== 'completed' && e.status !== 'cancelled') { ahead.add(e.id); }
                }
            }
            return ahead;
        };
        return {
            queuedAhead: (quest, id) => quest === questId && aheadSet().has(id),
            claimedElsewhere: (id) => this._items.some((i) => i !== item && i.status === 'sending' && !!i.todoClaim && !i.todoClaim.released
                && i.todoClaim.questId === questId && i.todoClaim.todoId === id),
        };
    }

    /** The todo a held (`todo-blocked`) item waits at: `blockedTodo`, else read from `blockedOn` (an item held by an older build). */
    private _blockedTodoOf(item: QueuedPrompt): string | undefined {
        if (item.blockedTodo) { return item.blockedTodo; }
        const m = /^todo (\S+) /.exec(item.blockedOn ?? '');
        return m ? m[1] : undefined;
    }

    /** Which actions a held item offers (the queue editor's buttons): Continue only for a walk or a GROUP item. */
    blockedItemActions(id: string): { canSkip: boolean; canRunAnyway: boolean; canAcceptOpen?: boolean } {
        const item = this._items.find((i) => i.id === id);
        if (!item || item.status !== 'todo-blocked') { return { canSkip: false, canRunAnyway: false }; }
        // Held at its end with open members: the one way on by hand is Accept with open members (groupopen1).
        if (item.groupOpen) { return { canSkip: false, canRunAnyway: false, canAcceptOpen: true }; }
        return { canSkip: parseTodoWalk(item.repeatCount) !== undefined && parseTodoWalk(item.repeatCount)?.kind !== 'todo', canRunAnyway: !!this._blockedTodoOf(item) };
    }

    /**
     * **Accept with open members** (groupopen1): the user's, after a confirmation naming them (the queue editor) or the
     * click on the Needs attention entry that lists them; never a deputy's. The item held at its end with open members
     * finishes: the open members, the reason each was passed and the date are written into its groups' notes, and the
     * groups stay open (a group completes only once every member is done), so what waits for them still waits.
     */
    acceptGroupOpen(id: string): { ok: boolean; reason?: string; open?: OpenMember[] } {
        const item = this._items.find((i) => i.id === id);
        if (!item?.groupOpen || item.status !== 'todo-blocked') { return { ok: false, reason: `${id} is not held with open members` }; }
        const open = item.groupOpen.members;
        const line = groupOpenAcceptedNote(todayLocalDate(), item.id, open);
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the todo store imports the queue's neighbours
            const store = require('./questTodoManager') as typeof import('./questTodoManager');
            for (const ref of item.groupOpen.groups) {
                const slash = ref.indexOf('/');
                const [quest, groupId] = slash > 0 ? [ref.slice(0, slash), ref.slice(slash + 1)] : [this.activeQuestId() ?? '', ref];
                const group = store.findTodoById(quest, groupId);
                if (!group) { continue; }
                const notes = typeof group.notes === 'string' && group.notes.trim() ? `${group.notes.trimEnd()}\n\n${line}` : line;
                store.updateTodo(quest, groupId, { notes } as never);
            }
        } catch (err) { logQueueError(`writing the acceptance of ${item.id} into its groups' notes`, err); }
        logQueue(`Item ${item.id}: accepted with open members by the user — ${open.map(openMemberText).join(', ')}`);
        item.groupOpenAccepted = true;
        this._endGroupOpen(item);
        delete item.processHold;
        this._releaseHeldByUser(item);
        return { ok: true, open };
    }

    /**
     * The open members of walk `item` at its end (groupopen1), or undefined when none is open: a GROUP walk's group
     * members (its own walked ones with the reason each was passed, another quest's or a partner's as run elsewhere, a
     * reference whose record is gone); a `<prefix>*` walk's todos that are members of a group.
     */
    private _walkGroupOpen(item: QueuedPrompt, questId: string, entries: readonly TodoIterationSource[]): { group: string; groups: string[]; open: OpenMember[] } | undefined {
        const walk = parseTodoWalk(item.repeatCount);
        if (!walk || walk.kind === 'todo') { return undefined; }
        const walked = collectWalkTodos(walk, entries);
        const state = (e: TodoIterationEntry): WalkMemberState => ({ id: e.id, status: e.status, ...(e.userAction ? { userAction: true } : {}), ...(e.blockedReason ? { blockedReason: e.blockedReason } : {}) });
        const ctx = { unchecked: item.groupSelection?.unchecked, skipped: item.skippedTodos, sent: walkableRepeatIds(item) };
        if (walk.kind === 'group') {
            const group = entries.find((e) => e.id === walk.id && (e.quest === undefined || e.quest === walk.quest));
            if (!group?.comprisedOf?.length) { return undefined; }
            const byId = new Map(walked.map((e) => [e.id, e]));
            const members = group.comprisedOf.map((ref): WalkMemberState => {
                const own = byId.get(ref);
                if (own) { return state(own); }
                const slash = ref.indexOf('/');
                const found = slash > 0
                    ? entries.find((e) => e.id === ref || (e.quest === ref.slice(0, slash) && e.id === ref.slice(slash + 1)))
                    : entries.find((e) => e.id === ref && e.quest === undefined);
                return found ? { id: ref, status: found.status, elsewhere: true } : { id: ref, missing: true };
            });
            const open = openWalkMembers(members, ctx);
            return open.length ? { group: walk.id, groups: [`${group.recordQuest ?? walk.quest}/${walk.id}`], open } : undefined;
        }
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the todo store imports the queue's neighbours
        const { todoPartOf } = require('./questTodoManager') as typeof import('./questTodoManager');
        const inGroup = walked.filter((e) => todoPartOf(questId, e.id).length > 0);
        const open = openWalkMembers(inGroup.map(state), ctx);
        if (!open.length) { return undefined; }
        const groups = [...new Set(inGroup.filter((e) => open.some((o) => o.id === e.id)).flatMap((e) => todoPartOf(questId, e.id)).map((g) => (g.includes('/') ? g : `${questId}/${g}`)))];
        return { group: `${walk.kind === 'prefix' ? walk.prefix : ''}*`, groups, open };
    }

    /** Hold walk `item` at its end with `open` members (groupopen1): `todo-blocked`, and its Needs attention entry once. */
    private _holdGroupOpen(item: QueuedPrompt, questId: string, open: { group: string; groups: string[]; open: OpenMember[] }): void {
        this._recordGroupOpen(item, questId, open);
        this._holdTodoBlocked(item, groupOpenHoldText(open.group, open.open));
    }

    /** Record the open members on `item` and post its Needs attention entry, unless the same members are recorded. */
    private _recordGroupOpen(item: QueuedPrompt, questId: string, open: { group: string; groups: string[]; open: OpenMember[] }): void {
        const prev = item.groupOpen;
        const same = !!prev && JSON.stringify(prev.members) === JSON.stringify(open.open);
        item.groupOpen = { group: open.group, groups: open.groups, members: open.open, since: same ? prev!.since : new Date().toISOString(), ...(same && prev!.attention ? { attention: prev!.attention } : {}) };
        if (same && prev!.attention) { return; }
        if (prev?.attention) { closeGroupOpenAttention(prev.attention); }
        try {
            const attention = reportGroupOpen({ itemId: item.id, quest: questId, run: itemRun(item), group: open.group, open: open.open }, this);
            if (attention) { item.groupOpen.attention = attention; }
        } catch (err) { logQueueError(`posting the open members of ${item.id}`, err); }
        logQueue(`Item ${item.id}: holds at its end — ${groupOpenHoldText(open.group, open.open)}`);
    }

    /** The hold with open members is over: its Needs attention entry closed, its record gone. */
    private _endGroupOpen(item: QueuedPrompt): void {
        if (!item.groupOpen) { return; }
        closeGroupOpenAttention(item.groupOpen.attention);
        delete item.groupOpen;
    }

    /** A walk held with open members, looked at again: still held (its open members), or undefined to release it. */
    private _groupOpenStill(item: QueuedPrompt, questId: string): { group: string; groups: string[]; open: OpenMember[] } | undefined {
        if (item.process) { return undefined; }
        const entries = walkEntriesOf(item, questId);
        const plan = planMainStageDispatch(item.repeatCount, item.repeatIndex || 0, item.resolvedRepeatCount ?? 0, entries);
        // A member it can send again (unblocked, decided, checked by hand): released, the walk sends it.
        if (plan.mode !== 'exhausted') { return undefined; }
        return this._walkGroupOpen(item, questId, entries);
    }

    /**
     * The user's todo walk `item` may not pass before `target` (groupopen1, utils/groupOpenMembers.ts userActionGate):
     * an open user-action member that a later open member depends on. Members the user skipped or ran anyway on
     * this item are passed.
     */
    private _userActionGateOf(item: QueuedPrompt, questId: string, entries: readonly TodoIterationSource[], target: string): { id: string; why: string } | undefined {
        const walk = parseTodoWalk(item.repeatCount);
        if (!walk || walk.kind === 'todo') { return undefined; }
        const passed = new Set([...(item.skippedTodos ?? []), ...(item.ignoreBlockTodos ?? [])]);
        const walked = collectWalkTodos(walk, entries).filter((e) => !passed.has(e.id));
        if (!walked.some((e) => e.userAction && !memberDone(e.status))) { return undefined; }
        const waitsFor = new Map<string, string[]>();
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the todo store imports the queue's neighbours
            const { readAllTodos } = require('./questTodoManager') as typeof import('./questTodoManager');
            for (const t of readAllTodos(questId)) { waitsFor.set(t.id, [...(t.dependencies ?? []), ...(t.blocked_by ?? [])]); }
        } catch { return undefined; }
        const gate = userActionGate(walked.map((e) => ({ id: e.id, status: e.status, ...(e.userAction ? { userAction: true } : {}), waitsFor: waitsFor.get(e.id) ?? [] })), target);
        if (!gate) { return undefined; }
        return { id: gate.id, why: `todo ${gate.id} is the user's own (user action) and ${gate.dependents.join(', ')} ${gate.dependents.length === 1 ? 'depends' : 'depend'} on it: the walk waits until it is done` };
    }

    /** The open members of process item `item`'s group at its end (groupopen1), or undefined: no group (a release kind counts as none), or none open. */
    private _processGroupOpen(item: QueuedPrompt, quest: string): { group: string; groups: string[]; open: OpenMember[] } | undefined {
        const [todoQuest, todoId] = processTodoOf(item.process!, quest);
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the todo store imports the queue's neighbours
            const store = require('./questTodoManager') as typeof import('./questTodoManager');
            const group = store.findTodoById(todoQuest, todoId);
            const members = group?.comprised_of ?? [];
            if (!group || !members.length) { return undefined; }
            // Release todos, release phase todos and candidates groups finish by their own rules (releaseTodoControl:
            // phase holds, Proceed anyway, a deleted record counts as cancelled).
            if (['release', 'release_phase', 'candidates'].includes(String((group as { group_kind?: unknown }).group_kind ?? ''))) { return undefined; }
            const states = members.map((ref): WalkMemberState => {
                const slash = ref.indexOf('/');
                const [q, id] = slash > 0 ? [ref.slice(0, slash), ref.slice(slash + 1)] : [todoQuest, ref];
                const t = store.findTodoById(q, id);
                if (!t) { return { id: ref, missing: true }; }
                return { id: ref, status: t.status, ...(t.user_action === true ? { userAction: true } : {}), ...(q !== todoQuest ? { elsewhere: true } : {}) };
            });
            const open = openWalkMembers(states, {});
            return open.length ? { group: todoId, groups: [`${todoQuest}/${todoId}`], open } : undefined;
        } catch { return undefined; }
    }

    /**
     * Continue past the todo a held walk or GROUP item waits at: the todo is
     * skipped for this item (its walk passes it), the item goes back to
     * `pending` and its run's auto-send comes on, so the walk goes on with its
     * next todo. A single-todo item has no next todo: refused.
     */
    skipBlockedTodo(id: string): boolean {
        const item = this._items.find((i) => i.id === id);
        if (!item || item.status !== 'todo-blocked') { return false; }
        const walk = parseTodoWalk(item.repeatCount);
        const todoId = this._blockedTodoOf(item);
        if (!walk || walk.kind === 'todo' || !todoId) { return false; }
        item.skippedTodos = [...new Set([...(item.skippedTodos ?? []), todoId])];
        logQueue(`Item ${item.id}: todo ${todoId} skipped by the user — the walk goes on`);
        this._releaseHeldByUser(item);
        return true;
    }

    /**
     * Run the todo a held item waits at anyway (its blocking information may be
     * out of date): its blockers no longer hold it for this item, a todo still
     * marked `blocked` is set to `not-started`, the item goes back to `pending`
     * and its run's auto-send comes on.
     */
    runBlockedTodoAnyway(id: string): boolean {
        const item = this._items.find((i) => i.id === id);
        if (!item || item.status !== 'todo-blocked') { return false; }
        const todoId = this._blockedTodoOf(item);
        if (!todoId) { return false; }
        item.ignoreBlockTodos = [...new Set([...(item.ignoreBlockTodos ?? []), todoId])];
        const questId = this.activeQuestId();
        if (questId) {
            const raw = questTodoBlockData(questId, new Set([todoId])).todos.get(todoId);
            if (raw?.status === 'blocked') { QUEST_TODO_UNBLOCK_PORT.writeStatus(questId, todoId, 'not-started'); }
        }
        logQueue(`Item ${item.id}: todo ${todoId} run anyway by the user (its blockers are not waited for)`);
        this._releaseHeldByUser(item);
        return true;
    }

    /** A held item the user released: `pending`, the hold's record gone, its run's auto-send on. */
    private _releaseHeldByUser(item: QueuedPrompt): void {
        item.status = 'pending';
        delete item.blockedOn;
        delete item.blockedTodo;
        this.persist();
        this._onDidChange.fire();
        this.setRunAutoSend(itemRun(item), true, `user: held item ${item.id} released`);
    }

    /**
     * Continue a paused 'sending' item from where the pause gate
     * stopped it. The item's counters already reflect the last
     * dispatched repetition; we just re-enter the dispatch loop so
     * the next repetition (or stage, or follow-up) goes out.
     *
     * Mirrors the tail of `sendItem` for outcome bookkeeping:
     *
     *   - `'paused'`     — somehow paused again (e.g. user toggled
     *     off in the same tick); leave item alone.
     *   - `'done'`       — mark sent + advance queue.
     */
    private async _resumePausedSendingItem(item: QueuedPrompt): Promise<void> {
        const epoch = this._epochOf(item);
        try {
            const outcome = await this._runDispatchFrame(item);
            if (dispatchWasSuperseded(epoch, this._epochOf(item))) {
                logQueue(`_resumePausedSendingItem(${item.id}): dispatch superseded by an explicit action — original frame stands down`);
                return;
            }
            if (outcome === 'paused') {
                logQueue(`_resumePausedSendingItem(${item.id}): re-paused`);
            } else {
                const liveItem = this._items.find(i => i.id === item.id) ?? item;
                liveItem.status = 'sent';
                // Continue the outer template-repeat loop — see the
                // matching call in sendItem for the rationale.
                await this._afterItemDone(liveItem, 'resume/anthropic');
                this.persist();
                this._onDidChange.fire();
                logQueue(`Resumed item ${item.id} completed`);
                if (this._shouldAdvanceQueueAfter(liveItem)) {
                    void this.sendNext();
                }
            }
        } catch (err) {
            if (dispatchWasSuperseded(epoch, this._epochOf(item))) {
                logQueue(`_resumePausedSendingItem(${item.id}): dispatch cancelled by an explicit action — error suppressed`);
                return;
            }
            const liveItem = this._items.find(i => i.id === item.id) ?? item;
            this._markItemError(liveItem, err, `_resumePausedSendingItem(${item.id})`, readInterruptionFromError(err));
        }
    }


    get autoSendDelayMs(): number { return this._autoSendDelayMs; }
    set autoSendDelayMs(v: number) { this._autoSendDelayMs = Math.max(500, v); }

    get autoContinueEnabled(): boolean { return this._settingsOf(undefined).autoContinue; }
    set autoContinueEnabled(v: boolean) { this.setRunQueueSettings(undefined, { autoContinue: v }); }

    get autoStartEnabled(): boolean { return this._settingsOf(undefined).autoStart; }
    set autoStartEnabled(v: boolean) { this.setRunQueueSettings(undefined, { autoStart: v }); }

    get autoPauseEnabled(): boolean { return this._settingsOf(undefined).autoPause; }
    set autoPauseEnabled(v: boolean) { this.setRunQueueSettings(undefined, { autoPause: v }); }

    /** Restart the queue: reset stuck "sending" items to "pending" and restart processing. */
    restartQueue(run?: string): void {
        logQueue(`Restarting queue processing${run !== undefined ? ` of run ${normalizeRun(run)}` : ''}`);
        let resetCount = 0;
        for (const item of this._items) {
            if (item.status === 'sending' && this._inRun(item, run)) {
                item.status = 'pending';
                resetCount++;
            }
        }
        if (resetCount > 0) {
            logQueue(`Reset ${resetCount} stuck sending items to pending`);
        }
        this._onDidChange.fire();
        // If auto-send is on, start processing
        if (this._anyRunMayStart()) {
            void this.sendNext();
        }
    }

    /**
     * Add a prompt to the queue.
     * @param position Insert index. -1 = end (default). 1 = high priority (after current sending).
     */
    async enqueue(opts: {
        originalText: string;
        /** The todos it runs (QueuedPrompt.todoIdPattern); a `<prefix>*` repeat count gives it when omitted. */
        todoIdPattern?: string;
        template?: string;
        type?: QueuedPromptType;
        /** With `type: 'timed'`: the timed request that queued it (QueuedPrompt.timedEntryId). */
        timedEntryId?: string;
        position?: number;
        prePrompts?: Array<{
            text: string;
            template?: string;
            repeatCount?: number | string;
        }>;
        followUps?: Array<{
            originalText: string;
            template?: string;
            repeatCount?: number | string;
        }>;
        repeatCount?: number | string;
        repeatIndex?: number;
        repeatPrefix?: string;
        repeatSuffix?: string;
        templateRepeatCount?: number | string;
        templateRepeatIndex?: number;
        /** The background-wait limit in minutes (0 = no wait); unset: the profile's. */
        backgroundWaitLimitMinutes?: number;
        /** Continuations a walk iteration gets while its todo is not completed; unset: the queue's. */
        walkContinuations?: number;
        initialStatus?: 'staged' | 'pending';
        deferSend?: boolean;
        // Multi-transport pin-through (spec §4.1).
        transport?: QueuedTransport;
        anthropicProfileId?: string;
        anthropicConfigId?: string;
        /** The named session the item runs in: a name, or a spec `{name, basedOn?, mode?, profile?}`. */
        session?: string | Record<string, unknown>;
        /** The role the item runs as (a folder of `_ai/roles/`); unset or "": none of its own. */
        role?: string;
        /** The item's guideline choices (gsel4; the caller validated them); unset or {}: none. */
        guidelines?: Record<string, string | string[]>;
        /** The process position the item belongs to; default: the one the current send runs for, if any. */
        processRun?: ProcessRun;
        /** The process run the item belongs to; default the Proceed's, else the window's current run. */
        run?: string;
        /** Make the item a process-move marker (with `processRun`, the position it moves from). */
        processMove?: ProcessMoveSpec;
        /** Make the item a control item of another kind (vscimpb187; checked by the caller: validateQueueControl). */
        control?: QueueControl;
        /** Queued by an automatic source (a timer, a todo's on_done, a done notification): staged while the workspace is silenced. */
        automatic?: boolean;
        /** A process item: a process step's own work (vscimpb97). */
        processItem?: boolean;
        /** Queued with a queue button of the @CHAT panel: its subpanel (QueuedPrompt.fromChatPanel). */
        fromChatPanel?: string;
        /** The reload prompt of the window named (vscimpb109). */
        reloadPrompt?: { windowId: string };
        /** "Pause after this". */
        pauseAfter?: boolean;
        doneNotificationPrompt?: string;
        doneNotificationDisabled?: boolean;
        /** Who queued it (QueuedPrompt.queuedBy). */
        queuedBy?: QueuedBy;
        /** A message (02_cex2): the queue-position rule puts it at the front of its lane. */
        message?: boolean;
        /**
         * A message item (07_cex2): `originalText` is the message as written; the item's text adds who sends it and
         * how to answer. An event joins the event item of its release still waiting in the run.
         */
        agentMessage?: AgentMessageMeta;
        /** A process item (04_cex4): the process and the todo it runs on; refused in the `default` lane and when it does not fit. */
        process?: QueuedProcess;
        /** The work type pin (QueuedPrompt.workType). */
        workType?: string;
        /** A chat panel Send routed through the queue (QueuedPrompt.workTypeCategory). */
        workTypeCategory?: 'chatPrompt';
        /** How the process of a queued todo, group or walk was chosen (QueuedPrompt.processChoice). */
        processChoice?: ProcessChoice;
        /** An item of the informed session (QueuedPrompt.keeperKind). */
        keeperKind?: KeeperItemKind;
        /** Where the prompt came from (QueuedPrompt.promptOrigin). */
        promptOrigin?: PromptOrigin;
        /** A judge item of the marker named (QueuedPrompt.gateJudge). */
        gateJudge?: { markerId: string };
        /** A walk's stage item (QueuedPrompt.walkStage). */
        walkStage?: WalkStage;
        /** The quest the done-notification is posted to; unset: this quest. */
        doneNotificationQuest?: string;
        /** The process run the done-notification is queued in. */
        doneNotificationRun?: string;
        notificationOf?: string;
        from?: InboxSender;
        temporarySession?: boolean;
        /** `run` is named on purpose: a running Proceed's position is not inherited (a done notification for another run). */
        runIsExplicit?: boolean;
        /** Queue the todo(s) even while an item with the same todo id pattern is staged, pending or sending (a deliberate repeat). */
        allowDuplicateTodo?: boolean;
    }): Promise<QueuedPrompt> {
        // One todo, one waiting item (todoQueueDuplicates.ts): a second enqueue of a queued todo is refused.
        const duplicatePattern = todoIdPatternOf({ todoIdPattern: opts.todoIdPattern, repeatCount: opts.repeatCount });
        if (duplicatePattern && !opts.allowDuplicateTodo) {
            const existing = queuedItemForTodoPattern(this._items, duplicatePattern);
            if (existing) {
                logQueue(`Enqueue refused: ${duplicatePattern} is already queued (item ${existing.id}, ${existing.status})`);
                throw new TodoAlreadyQueuedError(duplicatePattern, existing.id, existing.status);
            }
        }
        for (const value of [opts.repeatCount, opts.templateRepeatCount, ...(opts.prePrompts ?? []).map((p) => p.repeatCount),
            ...(opts.followUps ?? []).map((f) => f.repeatCount)]) {
            assertValidRepeatCount(value);
        }
        const parsedSession = this.parseItemSession(opts.session);
        // The item's process run: the one named, else its Proceed's (also inherited while one runs), else the
        // window's (inheritedRunOf). It uses the run's own sessions: a named session becomes `<session>@<run>`
        // (src/utils/runSessions.ts).
        const inherited = this.inheritedRunOf(opts);
        const itemRun = this.runOfNewItem(opts);
        const sessionSpec = parsedSession ? { ...parsedSession, name: runSessionName(parsedSession.name, itemRun) } : parsedSession;
        // A message item (07_cex2): its text says who sends it and how to answer; an event joins the waiting event of its release.
        if (opts.agentMessage) {
            const body = opts.originalText;
            const joined = opts.agentMessage.kind === 'event' ? this._joinEvent(itemRun, { ...opts.agentMessage, body }) : undefined;
            if (joined) { return joined; }
            // Without a role of its own it runs as its run's coordinator (09_cex1): a release lane's release_master,
            // the quest master in `quest-master`.
            const role = opts.role?.trim() || coordinatorRoleOfRun(itemRun);
            opts = { ...opts, message: true, agentMessage: { ...opts.agentMessage, body }, originalText: messageText(opts.agentMessage, body), ...(role ? { role } : {}) };
        }
        const resolvedRepeatCount = resolveRepeatCount(opts.repeatCount);
        const expanded = await this._buildExpandedText(
            opts.originalText,
            resolveItemTemplate(opts.template, this._settingsOf(itemRun).defaultMessageTemplateId),
            {
                repeatCount: resolvedRepeatCount,
                repeatIndex: opts.repeatIndex,
                repeatPrefix: opts.repeatPrefix,
                repeatSuffix: opts.repeatSuffix,
            },
            {
                templateRepeatCount: resolveRepeatCount(opts.templateRepeatCount),
                templateRepeatIndex: opts.templateRepeatIndex,
            },
        );

        const item: QueuedPrompt = {
            id: randomUUID(),
            template: isRunDefaultChoice(opts.template) ? RUN_DEFAULT_TEMPLATE : (opts.template ?? '(None)'),
            originalText: opts.originalText,
            expandedText: expanded,
            status: opts.initialStatus ?? 'pending',
            type: opts.type ?? 'normal',
            ...(opts.timedEntryId ? { timedEntryId: opts.timedEntryId } : {}),
            createdAt: new Date().toISOString(),
            prePrompts: (opts.prePrompts || [])
                .filter(p => !!(p.text || '').trim())
                .map(p => ({
                    text: p.text,
                    template: p.template,
                    status: 'pending' as const,
                    repeatCount: p.repeatCount,
                })),
            followUps: (opts.followUps || [])
                .filter(f => !!(f.originalText || '').trim())
                .map(f => ({
                    id: randomUUID(),
                    originalText: f.originalText,
                    template: f.template,
                    repeatCount: f.repeatCount,
                    createdAt: new Date().toISOString(),
                })),
            followUpIndex: 0,
            repeatCount: opts.repeatCount,
            repeatIndex: Math.max(0, Math.round(opts.repeatIndex || 0)),
            repeatPrefix: opts.repeatPrefix,
            repeatSuffix: opts.repeatSuffix,
            templateRepeatCount: opts.templateRepeatCount,
            templateRepeatIndex: Math.max(0, Math.round(opts.templateRepeatIndex || 0)),
            ...(validLimit(opts.backgroundWaitLimitMinutes) !== undefined ? { backgroundWaitLimitMinutes: validLimit(opts.backgroundWaitLimitMinutes) } : {}),
            ...(validContinuations(opts.walkContinuations) !== undefined ? { walkContinuations: validContinuations(opts.walkContinuations) } : {}),
            transport: opts.transport,
            anthropicProfileId: opts.anthropicProfileId,
            anthropicConfigId: opts.anthropicConfigId,
            ...(sessionSpec ? { session: sessionSpec.name } : {}),
            ...(sessionSpec && specExtras(sessionSpec) ? { sessionCreate: specExtras(sessionSpec) } : {}),
            ...(opts.role && opts.role.trim() ? { role: opts.role.trim() } : {}),
            ...(normalizeAspectChoices(opts.guidelines) ? { guidelines: normalizeAspectChoices(opts.guidelines) } : {}),
            // A prompt queued while a Proceed prompt runs (a planning step queuing
            // its todo walks) belongs to the same position.
            ...(inherited ? { processRun: inherited } : {}),
            run: itemRun,
            itemKind: deriveQueueItemKind({ status: opts.initialStatus ?? 'pending', repeatCount: opts.repeatCount }),
            ...(todoIdPatternOf({ todoIdPattern: opts.todoIdPattern, repeatCount: opts.repeatCount }) ? { todoIdPattern: todoIdPatternOf({ todoIdPattern: opts.todoIdPattern, repeatCount: opts.repeatCount }) } : {}),
            ...(opts.processMove ? { processMove: opts.processMove } : {}),
            ...(opts.control && opts.control.kind !== 'process-move' ? { control: { ...opts.control } } : {}),
            ...(opts.processItem ? { processItem: true } : {}),
            ...(opts.fromChatPanel ? { fromChatPanel: opts.fromChatPanel } : {}),
            ...(opts.reloadPrompt ? { reloadPrompt: { windowId: opts.reloadPrompt.windowId } } : {}),
            ...(opts.pauseAfter ? { pauseAfter: true } : {}),
            ...(opts.doneNotificationPrompt !== undefined && opts.doneNotificationPrompt !== '' ? { doneNotificationPrompt: opts.doneNotificationPrompt } : {}),
            ...(opts.doneNotificationDisabled ? { doneNotificationDisabled: true } : {}),
            ...(opts.queuedBy ? { queuedBy: { ...opts.queuedBy } } : {}),
            // This quest is the default: stored as unset.
            ...(opts.doneNotificationQuest && opts.doneNotificationQuest !== (WsPaths.getWorkspaceQuestId() || 'default') ? { doneNotificationQuest: opts.doneNotificationQuest } : {}),
            ...(opts.doneNotificationRun ? { doneNotificationRun: normalizeRun(opts.doneNotificationRun) } : {}),
            ...(opts.notificationOf ? { notificationOf: opts.notificationOf } : {}),
            ...(opts.from ? { from: opts.from } : {}),
            ...(opts.temporarySession ? { temporarySession: true } : {}),
            ...(opts.keeperKind ? { keeperKind: opts.keeperKind } : {}),
            ...(opts.promptOrigin ? { promptOrigin: opts.promptOrigin } : {}),
            ...(opts.gateJudge ? { gateJudge: { markerId: opts.gateJudge.markerId } } : {}),
            ...(opts.walkStage ? { walkStage: { ...opts.walkStage } } : {}),
            ...(opts.process ? { process: { ...opts.process }, processProgress: { status: 'running' as const, prompts: 0, levels: [] } } : {}),
            ...(opts.message ? { message: true } : {}),
            ...(opts.agentMessage ? { agentMessage: { ...opts.agentMessage } } : {}),
            ...(opts.workType && opts.workType.trim() ? { workType: opts.workType.trim() } : {}),
            ...(opts.workTypeCategory === 'chatPrompt' ? { workTypeCategory: 'chatPrompt' as const } : {}),
            ...(opts.processChoice && PROCESS_CHOICES.includes(opts.processChoice) ? { processChoice: opts.processChoice } : {}),
        };
        if (item.process) {
            // A process item (04_cex4): its text comes from the process; the default lane runs none, and the process must fit its todo.
            item.originalText = '';
            item.expandedText = '';
            const quest = this.activeQuestId() ?? '';
            const refusal = this.processService.refusal(item, quest, this._knownRuns());
            if (refusal) { throw new Error(`Process item refused: ${refusal}`); }
        }

        const sessionRefusal = this.sessionRefusal(item);
        if (sessionRefusal) { throw new Error(sessionRefusal); }
        // While the workspace is silenced (vscimpb187), what an automatic source queues waits staged until the silence is lifted.
        if (this._silence && item.status === 'pending' && (opts.automatic || item.type === 'timed' || item.notificationOf)) {
            item.status = 'staged';
            this._noteSilenceStaged(item.id);
            logQueue(`Item ${item.id} staged: the workspace is silenced (${silenceBanner(this._silence)})`);
        }

        // A walk with nothing to walk over is held in error at once, with the
        // reason, instead of ending later without a single send.
        const emptyIteration = this.emptyIterationReason(item);
        if (emptyIteration) {
            // Nothing left to walk: a group whose members are all done completes now (pefix2).
            const emptyQuest = this.activeQuestId();
            if (emptyQuest) { this._settleWalkGroups(item, emptyQuest, walkEntriesOf(item, emptyQuest)); }
            item.status = 'error';
            item.error = emptyIteration;
            logQueue(`Item ${item.id} held in error: ${emptyIteration}`);
        }

        logQueue(`Item enqueued: id=${item.id}, type=${item.type}, status=${item.status}, text=${promptPreview(item.originalText)}`);

        // The queue-position rule (02_cex2, utils/queuePositionRule.ts): a running item's own items right after it,
        // a message at the front of its lane, a done notification after its item, an item of a running Proceed
        // before that run's process-move marker; anything else at the end. An explicit `position` wins.
        const queuing = currentQueueItemId();
        if (queuing && queuing !== item.id && this._items.some((i) => i.id === queuing && i.status === 'sending')) { item.queuedByItem = queuing; }
        // A step's child (04_cex4): queued by a prompt of a process item into its own lane, without an explicit position.
        const parentProcess = item.queuedByItem ? this._items.find((i) => i.id === item.queuedByItem && i.process) : undefined;
        if (parentProcess && opts.position === undefined && !opts.message && laneOf(parentProcess) === laneOf(item) && parentProcess.processProgress?.sent) {
            item.processChild = { item: parentProcess.id, position: parentProcess.processProgress.sent.position };
            parentProcess.processProgress = { ...parentProcess.processProgress, history: withChildInHistory(parentProcess.processProgress.history, item.id) };
        }
        const pos = opts.position ?? queueInsertIndex(this._items, item, {
            ...(opts.message ? { message: true } : {}),
            proceedMarkerIndex: item.processMove ? -1 : markerInsertIndex(this._items, item.processRun),
        });
        if (pos >= 0 && pos < this._items.length) {
            this._items.splice(pos, 0, item);
        } else {
            this._items.push(item);
        }

        this.persist();
        // @TOM INFO › NOTIFICATIONS (vscimpb124): every path that queues an item comes through here.
        emitNotifications([queueItemDraft('itemQueued', item)]);
        this._onDidChange.fire();

        if (emptyIteration) {
            // Its done-notification (if any) reports the error, as for any item that cannot run.
            await this._itemFinished(item, { kind: 'error', message: emptyIteration });
            return item;
        }

        // If nothing is sending and auto-send is on, kick off unless explicitly deferred
        if (!opts.deferSend && this._autoSendFor(item) && this._mayDrain()) {
            await this.sendNext();
        }

        return item;
    }

    /**
     * "Queue next" (the @CHAT ANTHROPIC panel): the item is queued pending
     * where it is sent next (nextQueuePosition) — directly under the item that
     * is sending — and, when that item is a repeating loop, marked to go
     * between its iterations (as Send next does in the queue editor). The
     * other options are enqueue's; `position` and `initialStatus` are set here.
     */
    async enqueueNext(opts: Parameters<PromptQueueManager['enqueue']>[0]): Promise<QueuedPrompt> {
        const item = await this.enqueue({ ...opts, initialStatus: 'pending', position: nextQueuePosition(this._items, this.runOfNewItem(opts)) });
        if (item.status === 'pending' && runningLoopAbove(this._items, item.id)) {
            this.toggleSendBetween(item.id);
        }
        return item;
    }

    /**
     * "Queue on top" (vscimpb181: the @CHAT panels' top buttons, the todo panel's switch on top): the item is queued
     * at the front of its run's queue (topQueuePosition) — behind the item that run is sending, which finishes its
     * iterations first; never between them. The other options are enqueue's (its status, deferSend).
     */
    async enqueueTop(opts: Parameters<PromptQueueManager['enqueue']>[0]): Promise<QueuedPrompt> {
        const run = this.runOfNewItem(opts);
        const position = topQueuePosition(this._items, run);
        return this.enqueue(position === undefined ? opts : { ...opts, position });
    }

    // ----- editing a pending item's text ------------------------------------

    /** Pending items whose text the user is editing: the queue holds before sending one. */
    private readonly _textEdits = new Set<string>();

    /**
     * The user opened the text of a staged or pending item for editing. While
     * it is open the item keeps its place, and when its turn comes the queue
     * waits (sendNext holds) until the edit is saved or cancelled
     * (endTextEdit). Answers false when the item cannot be edited.
     */
    beginTextEdit(id: string): boolean {
        const item = this._items.find(i => i.id === id);
        if (!item || !this.canEditText(item.status)) { return false; }
        this._textEdits.add(id);
        logQueue(`Text edit opened on item ${id} (${item.status}): the queue waits for it`);
        return true;
    }

    /** Whether the text of `id` is open for editing. */
    isTextBeingEdited(id: string): boolean {
        return this._textEdits.has(id);
    }

    /**
     * The edit of `id` is saved (`text` given: the new text) or cancelled;
     * the queue goes on — if it was waiting for this item, it sends it now.
     * `id` undefined ends every open edit (the editor closed).
     */
    async endTextEdit(id: string | undefined, text?: string): Promise<void> {
        if (id !== undefined && text !== undefined) { await this.updateText(id, text); }
        const ended = id === undefined ? [...this._textEdits] : (this._textEdits.has(id) ? [id] : []);
        for (const e of ended) { this._textEdits.delete(e); }
        if (ended.length === 0) { return; }
        logQueue(`Text edit closed on ${ended.join(', ')}${text !== undefined ? ' (saved)' : ''}`);
        this._onDidChange.fire();
        if (this._anyRunMayStart() && this._mayDrain()) {
            // Not awaited: the send runs until its turn ends, and the editor's Save must not wait for that.
            void this.sendNext();
        }
    }

    /** Remove an item by id. */
    remove(id: string): void {
        this._textEdits.delete(id);
        const removing = this._items.find(i => i.id === id);
        // A chat send still running in this window is stopped with its entry
        // (its send ends with an error and frees the chat send slot).
        if (removing?.status === CHAT_STATUS && abandonChatSend(id)) {
            logQueue(`Chat send ${id} stopped: its entry was removed`);
        }
        if (removing && (removing.status === 'sending' || removing.status === 'interrupted')) {
            this.releaseQuestTodoClaim(removing, `removed while ${removing.status}`);
        }
        // A process item's settings go back to its run's own values.
        if (removing?.processSettings) { this._restoreProcessSettings(removing, 'removed'); }
        // A process item that started its process: removing it aborts the process (its todo's entry set back).
        if (removing?.process && removing.processProgress?.started && this._isLiveItem(id)) {
            try {
                const entry = this.processService.abort(removing, this.activeQuestId() ?? '');
                logQueue(`Process item ${id} removed: its process on ${removing.process.todo} ${entry}`);
            } catch (err) { logQueueError(`aborting the removed process item ${id}`, err); }
        }
        if (removing?.process) { this._erasePromptTodo(removing); this._closeProcessAsk(removing, 'The process item was removed.'); }
        // A removed item gives its leases back (also a failed one, which kept them).
        if (removing?.leaseWork?.held.length) { void this._releaseItemLeases(removing); }
        const removingAutoSend = removing ? this._autoSendFor(removing) : false;
        const effect = computeRemovalEffect(this._items, id, removingAutoSend);
        this._items = effect.items;
        if (effect.removed) {
            logQueue(`Item removed: id=${effect.removed.id}, type=${effect.removed.type}, status=${effect.removed.status}`);
            emitNotifications([queueItemDraft('itemDeleted', effect.removed)]);
        }

        // Deleting the item that is currently sending must interrupt it: abort
        // the in-flight dispatch (otherwise the handler keeps executing a prompt
        // that no longer exists in the queue, and the stop button can't reach it
        // because the sending item is gone) and drop auto-send to OFF so the
        // queue doesn't immediately fire the next pending prompt.
        if (effect.wasSending) {
            this._cancelActiveDispatch(removing);
            if (removingAutoSend && !effect.nextAutoSendEnabled) {
                this._pauseRunOf(removing, `its sending item ${id} was deleted`);
            }
        }

        this.persist();
        this._onDidChange.fire();
    }

    /**
     * Remove a deleted run's queue (vscimpb86): `all` deletes every item of the
     * run — a sending one is stopped, as {@link remove} stops it — and the run's
     * queue settings (`runs.<run>`), so a run created again under that name
     * starts from the defaults; `finished` deletes only its sent and failed
     * items, and the settings too when nothing is left. `default` and the
     * quest's live runs are the caller's to refuse (utils/runQueueRemoval.ts).
     */
    /** How many items of `run` are not finished (not sent or failed): a lane with some is not deleted. */
    unfinishedRunItems(run: string): number {
        return runQueueRemovalPlan(this._items, normalizeRun(run)).open.length;
    }

        removeRunQueue(run: string, mode: RunQueueRemovalMode = 'all'): { removed: number; kept: number; settingsRemoved: boolean } {
        const plan = runQueueRemovalPlan(this._items, run);
        const ids = mode === 'all' ? [...plan.finished, ...plan.open] : plan.finished;
        for (const id of ids) { this.remove(id); }
        const kept = this._items.filter((i) => itemRun(i) === run).length;
        let settingsRemoved = false;
        if (kept === 0 && run !== DEFAULT_RUN && this._runSettings.has(run)) {
            this._dropRunSettings(run);
            const timer = this._autoContinueTimers.get(run);
            if (timer) { clearTimeout(timer); this._autoContinueTimers.delete(run); }
            this.persistSettings();
            settingsRemoved = true;
        }
        logQueue(`Run queue removed: run=${run}, mode=${mode}, removed=${ids.length}, kept=${kept}${settingsRemoved ? ', settings removed' : ''}`);
        this._onDidChange.fire();
        return { removed: ids.length, kept, settingsRemoved };
    }

    /**
     * Move items into another lane (release_cycles 10_rcy1, utils/processRuns.ts `applyLaneRename`): each item of
     * `itemIds` gets run `to` (its process run's too); with `settings` — the lane renamed as a whole — a session
     * `<x>@<from>` becomes `<x>@<to>` and the lane's queue settings (its default role among them) move to `to`.
     */
    moveQueueLane(from: string, to: string, itemIds: readonly string[], settings: boolean): void {
        const src = normalizeRun(from);
        const dst = normalizeRun(to);
        const ids = new Set(itemIds);
        const suffix = `@${src}`;
        let changed = 0;
        for (const item of this._items) {
            if (!ids.has(item.id)) { continue; }
            item.run = dst === DEFAULT_RUN ? undefined : dst;
            if (item.processRun) { item.processRun = { ...item.processRun, run: dst }; }
            if (settings && item.session?.endsWith(suffix)) { item.session = `${item.session.slice(0, -suffix.length)}@${dst}`; }
            changed++;
        }
        if (settings && src !== DEFAULT_RUN && this._runSettings.has(src)) {
            this._putRunSettings(dst, { ...this._runSettings.get(src)! });
            this._dropRunSettings(src);
            this.persistSettings();
        }
        if (changed) { this.persist(); }
        logQueue(`Lane moved: ${src} -> ${dst}, items=${changed}${settings ? ', settings moved' : ''}`);
        this._onDidChange.fire();
    }

    /**
     * Move a pending or held (todo-blocked, decision-needed) item one place up
     * or down, or to the top (`'front'`), within the pending-or-held items of
     * its lane (queueMove.ts; rmcfollow17). Its status, walk position and hold
     * notices stay; the held-lane review then sends what now stands in front of
     * a held item, or holds the lane again when a held item is the head.
     *
     * `'front'` places it before the first other pending or held item of its
     * lane: next to be sent (or to hold the lane), right after the item running
     * — an item sending, also one waiting in an ask, is never overtaken.
     */
    move(id: string, direction: 'up' | 'down' | 'front'): void {
        const idx = this._items.findIndex(i => i.id === id);
        if (idx < 0) { return; }
        const item = this._items[idx];
        if (item.status !== 'pending' && !HELD_LANE_STATUSES.includes(item.status)) { return; }

        if (direction === 'front') {
            const lane = laneOf(item);
            const inLane = (i: QueuedPrompt): boolean => i !== item && laneOf(i) === lane;
            const firstWaiting = this._items.findIndex(i => inLane(i) && (i.status === 'pending' || HELD_LANE_STATUSES.includes(i.status)));
            if (firstWaiting < 0 || firstWaiting >= idx) { return; }
            const rest = this._items.filter(i => i !== item);
            const afterRunning = rest.reduce((at, i, k) => (inLane(i) && i.status === 'sending' ? k + 1 : at), 0);
            const at = Math.max(rest.indexOf(this._items[firstWaiting]), afterRunning);
            rest.splice(at, 0, item);
            this._items = rest;
            this.persist();
            this._onDidChange.fire();
            return;
        }

        // One place as the editor shows it: past the nearest item of the same move group in its lane (queueMove.ts),
        // not the array neighbour — often a sent item, so the swap changed nothing visible.
        const swap = queueMoveTarget(this._items, idx, direction, laneOf);
        if (swap < 0) { return; }
        [this._items[idx], this._items[swap]] = [this._items[swap], this._items[idx]];
        this.persist();
        this._onDidChange.fire();
    }

    /** Update the original text of a queued item and re-expand. */
    private isEditableStatus(status: QueuedPromptStatus): boolean {
        return status === 'staged';
    }

    /**
     * May the item's session change: staged or pending. Unlike the other
     * edits, the session changes nothing already built into the item (text,
     * expansion, repetitions) — the run loop reads it when the item is
     * dispatched — so a pending item can change it until it starts sending.
     */
    private canChangeSession(status: QueuedPromptStatus): boolean {
        return status === 'staged' || status === 'pending';
    }

    /**
     * May the item's text change: staged or pending. A pending item has not
     * been dispatched, so its expansion is simply built again; the queue waits
     * for an open edit (beginTextEdit).
     */
    private canEditText(status: QueuedPromptStatus): boolean {
        return status === 'staged' || status === 'pending';
    }

    async updateText(id: string, newText: string): Promise<void> {
        const item = this._items.find(i => i.id === id);
        if (!item || !this.canEditText(item.status)) { return; }
        item.originalText = newText;
        // Pass the item's effective transport so template lookup hits
        // the right store (spec §4.16). Falls back to the queue default
        // when the item has no explicit transport set.
        item.expandedText = await this._buildExpandedText(newText, this._templateOf(item.template, item), {
            repeatCount: resolveRepeatCount(item.repeatCount),
            repeatIndex: item.repeatIndex,
            repeatPrefix: item.repeatPrefix,
            repeatSuffix: item.repeatSuffix,
        }, {
            templateRepeatCount: resolveRepeatCount(item.templateRepeatCount),
            templateRepeatIndex: item.templateRepeatIndex,
        });
        this.persist();
        this._onDidChange.fire();
    }

    async updateItemTemplate(id: string, patch: { template?: string }): Promise<boolean> {
        const item = this._items.find(i => i.id === id);
        if (!item || !this.isEditableStatus(item.status)) { return false; }

        let changed = false;
        if (patch.template !== undefined) {
            item.template = isRunDefaultChoice(patch.template) ? RUN_DEFAULT_TEMPLATE : (patch.template || '(None)');
            changed = true;
        }

        if (!changed) { return false; }

        item.expandedText = await this._buildExpandedText(item.originalText, this._templateOf(item.template, item), {
            repeatCount: resolveRepeatCount(item.repeatCount),
            repeatIndex: item.repeatIndex,
            repeatPrefix: item.repeatPrefix,
            repeatSuffix: item.repeatSuffix,
        }, {
            templateRepeatCount: resolveRepeatCount(item.templateRepeatCount),
            templateRepeatIndex: item.templateRepeatIndex,
        });
        this.persist();
        this._onDidChange.fire();
        return true;
    }

    /**
     * Patch the queued item's transport + anthropic target ids. Editable
     * only while the item is in an editable status — once sending has
     * started the dispatcher has already resolved the transport and a
     * mid-flight change would desync the stage state.
     */
    updateItemTransport(id: string, patch: {
        transport?: QueuedTransport;
        anthropicProfileId?: string;
        anthropicConfigId?: string;
    }): void {
        const item = this._items.find(i => i.id === id);
        if (!item) { return; }
        if (!this.isEditableStatus(item.status)) { return; }
        // `'key' in patch` lets us differentiate "field omitted" (no
        // change) from "field present but undefined" (clear the
        // override — semantic used by the queue editor's Inherit
        // option at stage + item level).
        if ('transport' in patch) {
            item.transport = patch.transport;
        }
        if ('anthropicProfileId' in patch) {
            item.anthropicProfileId = patch.anthropicProfileId || undefined;
        }
        if ('anthropicConfigId' in patch) {
            item.anthropicConfigId = patch.anthropicConfigId || undefined;
        }
        this.persist();
        this._onDidChange.fire();
    }

    /**
     * Adopt the queue-level default transport + Anthropic profile (the
     * selection shown in the dropdowns above the queue) onto a single item.
     *
     * Unlike {@link updateItemTransport}, this is intentionally allowed for an
     * item in ANY status — including a currently sending/repeating item.
     * Only the transport and Anthropic profile/config are changed; the item's
     * status, repetition counters, template and text are left intact. For a
     * repeating item the in-flight dispatch has already resolved its
     * transport, so the change takes effect on the next repetition, whose
     * {@link resolveStageTransport} then reads the freshly-adopted values.
     */
    applyQueueDefaultsToItem(id: string): void {
        const item = this._items.find(i => i.id === id);
        if (!item) { return; }
        const runDefaults = this._itemSettings(item);
        applyQueueDefaultTransportToItem(item, {
            transport: runDefaults.defaultTransport,
            anthropicProfileId: runDefaults.defaultAnthropicProfileId,
            anthropicConfigId: runDefaults.defaultAnthropicConfigId,
        });
        this.persist();
        this._onDidChange.fire();
    }

    /**
     * Put run `run`'s current defaults onto every item of its queue (the queue
     * editor's *Apply run defaults to all items*): for each of `fields` —
     * profile, template, session, role — `set` writes the run's default onto
     * the item, `clear` removes the item's own setting so it follows the run's
     * default (the template: none). Only staged and pending items change;
     * process-move markers and chat sends are not queue items of that kind
     * and are passed over, items that already started are counted. An item
     * whose session its profile cannot continue keeps its session. Items whose
     * template or transport changed get their text built again.
     */
    async applyRunDefaultsToItems(run: string | undefined, fields: readonly RunDefaultField[], mode: RunDefaultsMode): Promise<RunDefaultsApplyResult> {
        const r = normalizeRun(run);
        const picked = runDefaultFieldsOf(fields);
        const result: RunDefaultsApplyResult = { run: r, mode, fields: picked, changed: 0, unchanged: 0, notEditable: 0, refused: [] };
        if (!picked.length) { return result; }
        const defaults = this._settingsOf(r);
        const rebuild: QueuedPrompt[] = [];
        for (const item of this._items) {
            if (!this._inRun(item, r) || isControlItem(item) || isChatStatus(item.status)) { continue; }
            if (!this.canChangeSession(item.status)) { result.notEditable++; continue; }
            const before = {
                transport: item.transport, anthropicProfileId: item.anthropicProfileId, anthropicConfigId: item.anthropicConfigId,
                template: item.template, session: item.session, sessionCreate: item.sessionCreate, role: item.role,
            };
            const changed = applyRunDefaultsToItem(item, defaults, r, picked, mode);
            if (!changed.length) { result.unchanged++; continue; }
            if (changed.includes('session') || changed.includes('profile')) {
                // A session spec naming a profile that does not exist, a todo's missing profile: the item stays as it was.
                const refusal = this.sessionRefusal(item);
                if (refusal) {
                    Object.assign(item, before);
                    for (const key of Object.keys(before) as Array<keyof typeof before>) {
                        if (before[key] === undefined) { delete item[key]; }
                    }
                    result.refused.push({ id: item.id, reason: refusal });
                    continue;
                }
            }
            result.changed++;
            if (changed.includes('template') || before.transport !== item.transport) { rebuild.push(item); }
        }
        for (const item of rebuild) {
            item.expandedText = await this._buildExpandedText(item.originalText, this._templateOf(item.template, item), {
                repeatCount: resolveRepeatCount(item.repeatCount),
                repeatIndex: item.repeatIndex,
                repeatPrefix: item.repeatPrefix,
                repeatSuffix: item.repeatSuffix,
            }, {
                templateRepeatCount: resolveRepeatCount(item.templateRepeatCount),
                templateRepeatIndex: item.templateRepeatIndex,
            });
        }
        if (result.changed) {
            logQueue(`Run defaults applied to run ${r}: ${mode} ${picked.join(', ')} on ${result.changed} item(s)`);
            this.persist();
            this._onDidChange.fire();
        }
        return result;
    }

    /**
     * Toggle "pause after this" on an item: it runs to the end of its repeat
     * loop, then the queue stops instead of starting the next item.
     *
     * Settable in **every** status — the point of the flag is that the user
     * can arm it on the item that is already sending, once they notice they
     * want to stop after it. Returns the flag's new value, or `undefined`
     * when the id is unknown.
     */
    /**
     * Mark or unmark a pending item to be sent between two iterations of the
     * running loop directly above it (queueSendBetween.ts); marking it clears
     * any other mark. Returns its new value, or `undefined` when the id is
     * unknown or the item is not under a running loop.
     */
    /** The items of `item`'s lane (its run), in queue order. */
    private _laneItemsOf(item: QueuedPrompt): QueuedPrompt[] {
        return this._items.filter(i => i === item || laneOf(i) === laneOf(item));
    }

    /** Why "Let the next item go first" is not offered on item `id` now (undefined when it is; vscimpb60e). */
    letNextGoFirstUnavailable(id: string): string | undefined {
        const item = this._items.find(i => i.id === id);
        if (!item) { return `Queue item ${id} not found`; }
        if (item.yieldAfterIteration) { return undefined; }
        return yieldUnavailableReason(this._laneItemsOf(item), item);
    }

    /**
     * "Let the next item go first" (src/utils/queueYield.ts): a pending
     * iteration item, or a held one (rmcfollow17), moves at once behind the
     * next pending item of its lane (`moved`); a sending one is armed and yields after its running
     * iteration (`armed`); pressed again while armed, it is cancelled
     * (`cancelled`). Refused (`{ok: false, reason}`) without a following
     * pending item in its lane, or on an item that does not iterate.
     */
    letNextGoFirst(id: string): { ok: true; mode: 'moved' | 'armed' | 'cancelled'; behind?: string } | { ok: false; reason: string } {
        const item = this._items.find(i => i.id === id);
        if (!item) { return { ok: false, reason: `Queue item ${id} not found` }; }
        if (item.yieldAfterIteration) {
            item.yieldAfterIteration = undefined;
            logQueue(`Let the next item go first: cancelled on ${id}`);
            this.persist();
            this._onDidChange.fire();
            return { ok: true, mode: 'cancelled' };
        }
        const lane = this._laneItemsOf(item);
        const reason = yieldUnavailableReason(lane, item);
        if (reason) { return { ok: false, reason }; }
        const target = yieldTarget(lane, item)!;
        if (item.status === 'pending' || HELD_LANE_STATUSES.includes(item.status)) {
            this._items = orderForYield(this._items, item, target);
            logQueue(`Let the next item go first: ${item.status} ${id} moved behind ${target.id}`);
            this.persist();
            this._onDidChange.fire();
            return { ok: true, mode: 'moved', behind: target.id };
        }
        item.yieldAfterIteration = true;
        logQueue(`Let the next item go first: ${id} yields to ${target.id} after its running iteration`);
        this.persist();
        this._onDidChange.fire();
        return { ok: true, mode: 'armed', behind: target.id };
    }

    toggleSendBetween(id: string): boolean | undefined {
        const changed = toggleSendBetween(this._items, id);
        if (changed.length === 0) { return undefined; }
        this.persist();
        this._onDidChange.fire();
        const item = this._items.find(i => i.id === id);
        logQueue(`Send-between ${item?.sendBetween ? 'set' : 'cleared'} on item ${id}`);
        return !!item?.sendBetween;
    }

    /**
     * Give an item the answers of its repetitions read back from the trail
     * (repetitionAnswersFromTrail: a walk that ran before answers were kept).
     * Only an item that has none; answers already kept are never replaced.
     */
    backfillRepetitionAnswers(id: string, answers: RepetitionAnswer[]): boolean {
        const item = this._items.find(i => i.id === id);
        if (!item || item.repetitionAnswers?.length || answers.length === 0) { return false; }
        item.repetitionAnswers = answers;
        this.persist();
        this._onDidChange.fire();
        logQueue(`Repetition answers of item ${id} read back from the trail: ${answers.length}`);
        return true;
    }

    setPauseAfter(id: string, pauseAfter: boolean): boolean | undefined {
        const item = this._items.find(i => i.id === id);
        if (!item) { return undefined; }
        item.pauseAfter = pauseAfter || undefined;
        this.persist();
        this._onDidChange.fire();
        logQueue(`Pause-after ${pauseAfter ? 'set' : 'cleared'} on item ${id}`);
        return !!item.pauseAfter;
    }

    /**
     * Patch the main item's repetition fields. Editable while the
     * item is in an editable status (staged or pending).
     */
    updateItemRepetition(id: string, patch: {
        repeatCount?: number | string;
        repeatPrefix?: string;
        repeatSuffix?: string;
        templateRepeatCount?: number | string;
        /** The background-wait limit in minutes; a negative number clears it (the profile's applies). */
        backgroundWaitLimitMinutes?: number;
        /** Continuations a walk iteration gets; a negative number clears it (the queue's applies). */
        walkContinuations?: number;
    }): boolean {
        assertValidRepeatCount(patch.repeatCount);
        assertValidRepeatCount(patch.templateRepeatCount);
        const item = this._items.find(i => i.id === id);
        if (!item || !this.isEditableItem(item)) { return false; }
        if (patch.repeatCount !== undefined) {
            item.repeatCount = patch.repeatCount;
            item.resolvedRepeatCount = undefined;
        }
        if (patch.repeatPrefix !== undefined) { item.repeatPrefix = patch.repeatPrefix || undefined; }
        if (patch.repeatSuffix !== undefined) { item.repeatSuffix = patch.repeatSuffix || undefined; }
        if (patch.templateRepeatCount !== undefined) { item.templateRepeatCount = patch.templateRepeatCount; }
        if (patch.backgroundWaitLimitMinutes !== undefined) {
            item.backgroundWaitLimitMinutes = validLimit(patch.backgroundWaitLimitMinutes);
        }
        if (patch.walkContinuations !== undefined) {
            item.walkContinuations = validContinuations(patch.walkContinuations);
        }
        this.recheckEmptyIteration(item);
        this.persist();
        this._onDidChange.fire();
        return true;
    }

    getById(id: string): QueuedPrompt | undefined {
        return this._items.find(i => i.id === id);
    }

    /**
     * A GROUP item's members — or a `<prefix>*` walk's todos — with their
     * markers (utils/groupItemSelection.ts, vscimpb129): → the todo being sent,
     * ✓ those it sent, a checkbox for the others. Read from the todo files each
     * time, so a todo added, renumbered, cancelled or archived shows at once.
     * Undefined for an item that walks no group or prefix.
     */
    groupMembers(id: string): GroupMemberView[] | undefined {
        const item = this.getById(id);
        // A process item over a group todo (qmemorder1) lists its group's members as a GROUP item does.
        const group = item && !parseTodoWalk(item.repeatCount) ? this.groupOfItem(item.id) : undefined;
        const walk = item ? (parseTodoWalk(item.repeatCount) ?? (group ? { kind: 'group' as const, quest: group.quest, id: group.groupId } : undefined)) : undefined;
        if (!item || !walk || walk.kind === 'todo') { return undefined; }
        const questId = this.activeQuestId() ?? (walk.kind === 'group' ? walk.quest : undefined);
        if (!questId) { return undefined; }
        const sent = walkableRepeatIds(item);
        // The member in flight: the one being sent, or the one whose turn handed a lease claim over (leasewait1).
        const handedOver = item.leaseWork?.handOver?.resume ? item.leaseWork.handOver.todo : undefined;
        const sendingId = item.status === 'sending' && item.todoClaim && !item.todoClaim.released ? item.todoClaim.todoId : (handedOver ?? group?.running);
        if (sendingId) { sent.delete(sendingId); }
        // The rows' details (qmeminfo1) from the records the walk's read reads anyway: no second read.
        const details = new Map<string, MemberDetails>();
        const todos = readQuestTodoEntries(questId, undefined, (t) => { details.set(t.id, memberDetailsOf(t, (c) => untilStatusNow(c).text)); });
        // Its leases (qmemicons1): the member it waits at, and the one working unprotected after Proceed anyway.
        const work = item.leaseWork;
        const lease = work ? {
            ...(item.status === 'todo-blocked' && work.wait ? {
                member: work.wait.todo ?? work.skip?.trying,
                wait: {
                    text: work.wait.text, resources: work.wait.resources ?? [],
                    holders: (work.wait.holders ?? []).map((h) => ({ resource: h.resource, quest: h.quest, run: h.run, machine: h.machine, ...(h.todo ? { todo: h.todo } : {}), ...(h.since ? { since: h.since } : {}), ...(h.stale ? { stale: true } : {}) })),
                },
            } : {}),
            ...(work.notProtected?.length && work.currentTodo ? { unprotectedMember: work.currentTodo, unprotected: work.notProtected } : {}),
        } : undefined;
        return groupItemMembers({
            walk, todos, selection: item.groupSelection, sent, sendingId, details, today: todayLocalDate(),
            itemProfile: item.anthropicProfileId, itemRole: item.role, ...(lease ? { lease } : {}),
            ...(item.pauseAtTodo ? { pauseAt: item.pauseAtTodo } : {}),
        });
    }

    /**
     * The group todo item `id` walks (qmemorder1): a GROUP item's (`group:<quest>/<id>`), or a process item's over a
     * group todo; with `running`, the member it sends now — the anchor of the member order actions. Undefined for a
     * `<prefix>*` walk, a single todo or a prompt.
     */
    groupOfItem(id: string): { quest: string; groupId: string; running?: string } | undefined {
        const item = this.getById(id);
        if (!item) { return undefined; }
        const walk = parseTodoWalk(item.repeatCount);
        const sending = item.status === 'sending';
        if (walk?.kind === 'group') {
            const running = sending && item.todoClaim && !item.todoClaim.released ? item.todoClaim.todoId : undefined;
            return { quest: walk.quest, groupId: walk.id, ...(running ? { running } : {}) };
        }
        const quest = this.activeQuestId();
        if (walk || !item.process || !quest) { return undefined; }
        const [groupQuest, groupId] = processTodoOf(item.process, quest);
        if (!findProcessTodo(groupQuest, groupId)?.isGroup) { return undefined; }
        const running = sending ? item.leaseWork?.currentTodo : undefined;
        return { quest: groupQuest, groupId, ...(running ? { running } : {}) };
    }

    /**
     * Pause item `id` at member `todo` of its walked group (qmemorder1): one per item, the last set wins; undefined
     * (or the member it pauses at already) clears it. Answers the member it pauses at now, or undefined.
     */
    setPauseAtTodo(id: string, todo: string | undefined): { ok: boolean; pauseAt?: string } {
        const item = this.getById(id);
        if (!item || item.status === 'sent') { return { ok: false }; }
        item.pauseAtTodo = todo && todo !== item.pauseAtTodo ? todo : undefined;
        logQueue(item.pauseAtTodo ? `Item ${id}: pauses at ${item.pauseAtTodo}` : `Item ${id}: pauses at no member`);
        this.persist();
        this._onDidChange.fire();
        return { ok: true, ...(item.pauseAtTodo ? { pauseAt: item.pauseAtTodo } : {}) };
    }

    /**
     * The walk reached the member it pauses at (qmemorder1): the mark is cleared and the run's auto-send goes off, so
     * the item holds before `next` and goes on there once it is turned on again. Answers whether it paused.
     */
    private _pauseAtTodoReached(item: QueuedPrompt, order: readonly string[], next: string): boolean {
        if (!walkPausesAt(order, item.pauseAtTodo, next)) { return false; }
        const at = item.pauseAtTodo!;
        item.pauseAtTodo = undefined;
        this._pauseRunOf(item, `walk ${item.id} reached ${at}, where it was told to pause`);
        this.persist();
        this._onDidChange.fire();
        return true;
    }

    /**
     * A member's Unblock check (qmemorder1): the walked group's blocked members whose blockers are all done are set
     * back to not-started (the walk's own check, releaseUnblockedTodos); answers whether `member` was freed, else what
     * still blocks it.
     */
    unblockCheckMember(id: string, member: string): { ok: boolean; freed: boolean; message: string } {
        const group = this.groupOfItem(id);
        if (!group) { return { ok: false, freed: false, message: 'The item walks no group todo.' }; }
        const r = releaseUnblockedTodos(`group:${group.quest}/${group.groupId}`, group.quest, QUEST_TODO_UNBLOCK_PORT);
        if (r.released.some((x) => x.id === member)) {
            this._onDidChange.fire();
            setTimeout(() => { void this.sendNext(); }, 0);
            return { ok: true, freed: true, message: `${member} is free: ${r.released.find((x) => x.id === member)!.blockers.join(', ')} ${r.released.find((x) => x.id === member)!.blockers.length === 1 ? 'is' : 'are'} done.` };
        }
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the todo store imports the queue's neighbours
        const store = require('./questTodoManager') as typeof import('./questTodoManager');
        const t = store.findTodoById(group.quest, member);
        if (!t) { return { ok: false, freed: false, message: `${member} is no todo of ${group.quest}.` }; }
        if (t.status !== 'blocked') { return { ok: true, freed: false, message: `${member} is ${t.status}, not blocked.` }; }
        const open = (t.blocked_by ?? []).filter((ref) => {
            const slash = ref.indexOf('/');
            const other = store.findTodoById(slash > 0 ? ref.slice(0, slash) : group.quest, slash > 0 ? ref.slice(slash + 1) : ref);
            return !other || !['completed', 'cancelled'].includes(String(other.status));
        });
        const until = t.blocked_until ?? [];
        const why = [open.length ? `waits for ${open.join(', ')}` : '', until.length ? `blocked until ${until.join(', ')}` : '', !open.length && !until.length ? 'names no blocker (blocked_by) to check' : ''].filter(Boolean).join('; ');
        return { ok: true, freed: false, message: `${member} stays blocked: ${why}.` };
    }

    /**
     * Change a GROUP item's selection: check or uncheck one member, check all
     * (`all`), back to the rules (`rules`), or check exactly `checked`. Only
     * while the item is staged, pending or sending (or held for a walk with
     * nothing to send); a member already sent or
     * being sent keeps its marker. False when refused.
     */
    setGroupSelection(id: string, change: { member: string; checked: boolean } | { all: true } | { rules: true } | { checked: readonly string[] }): boolean {
        const item = this.getById(id);
        // An item held because its walk had nothing to send may change too: checking a member gives it work.
        // Held at its end with open members (groupopen1): checking a member gives it work again.
        if (!item || !(['staged', 'pending', 'sending'].includes(item.status) || this.isEmptyIterationItem(item) || (item.status === 'todo-blocked' && !!item.groupOpen))) { return false; }
        const members = this.groupMembers(id);
        if (!members) { return false; }
        const open = members.filter((m) => m.marker === 'todo').map((m) => m.id);
        let next: GroupSelection | undefined;
        if ('member' in change) {
            if (!open.includes(change.member)) { return false; }
            next = withMemberChoice(item.groupSelection, change.member, change.checked);
        } else if ('all' in change) {
            next = selectionOf(open, open);
        } else if ('rules' in change) {
            next = undefined;
        } else {
            const unknown = change.checked.filter((m) => !members.some((x) => x.id === m));
            if (unknown.length) { return false; }
            next = selectionOf(open, change.checked);
        }
        item.groupSelection = next && (next.checked.length || next.unchecked.length) ? next : undefined;
        this.recheckEmptyIteration(item);
        this.persist();
        this._onDidChange.fire();
        return true;
    }

    /**
     * Why stages of an item would fail before they are sent: each stage that
     * resolves to an Anthropic profile on the direct API whose key variable is
     * not in this VS Code's environment. One line per distinct cause, naming
     * the stages it affects; [] when every stage can be sent (or the item is
     * unknown). Asked by the queue tools and the queue editor, so a missing
     * key is said when the item is queued, not after hours of retries.
     */
    missingApiKeyWarnings(id: string, env: Record<string, string | undefined> = process.env): string[] {
        const item = this.getById(id);
        if (!item) { return []; }
        const section = loadSendToChatConfig()?.anthropic;
        const stages: Array<{ label: string; stage?: QueuedPrePrompt | QueuedFollowUpPrompt }> = [
            { label: 'the main prompt' },
            ...(item.prePrompts ?? []).map((stage, i) => ({ label: `pre-prompt ${i + 1}`, stage })),
            ...(item.followUps ?? []).map((stage, i) => ({ label: `follow-up ${i + 1}`, stage })),
        ];
        const byMessage = new Map<string, string[]>();
        for (const { label, stage } of stages) {
            const resolved = this.resolveStageTransport(item, stage);
            if (resolved.transport !== 'anthropic') { continue; }
            const missing = missingDirectApiKey(section, { profileId: resolved.anthropicProfileId, configId: resolved.anthropicConfigId }, env);
            if (!missing) { continue; }
            const message = missingApiKeyMessage(missing);
            byMessage.set(message, [...(byMessage.get(message) ?? []), label]);
        }
        return [...byMessage].map(([message, labels]) => `${labels.join(', ')}: ${message}`);
    }


    addFollowUpPrompt(itemId: string, followUp: {
        originalText: string;
        template?: string;
        transport?: QueuedTransport;
        anthropicProfileId?: string;
        anthropicConfigId?: string;
    }): QueuedFollowUpPrompt | undefined {
        const item = this._items.find(i => i.id === itemId);
        if (!item || !this.isEditableStatus(item.status)) { return undefined; }
        const text = (followUp.originalText || '').trim();
        if (!text) { return undefined; }
        const entry: QueuedFollowUpPrompt = {
            id: randomUUID(),
            originalText: text,
            template: followUp.template,
            createdAt: new Date().toISOString(),
            transport: followUp.transport,
            anthropicProfileId: followUp.anthropicProfileId,
            anthropicConfigId: followUp.anthropicConfigId,
        };
        if (!item.followUps) { item.followUps = []; }
        item.followUps.push(entry);
        this.persist();
        this._onDidChange.fire();
        return entry;
    }

    addEmptyFollowUpPrompt(itemId: string): QueuedFollowUpPrompt | undefined {
        const item = this._items.find(i => i.id === itemId);
        if (!item || !this.isEditableStatus(item.status)) { return undefined; }
        const entry: QueuedFollowUpPrompt = {
            id: randomUUID(),
            originalText: '',
            template: undefined,
            createdAt: new Date().toISOString(),
        };
        if (!item.followUps) { item.followUps = []; }
        item.followUps.push(entry);
        this.persist();
        this._onDidChange.fire();
        return entry;
    }

    updateFollowUpPrompt(itemId: string, followUpId: string, patch: {
        originalText?: string;
        template?: string;
        repeatCount?: number | string;
        transport?: QueuedTransport;
        anthropicProfileId?: string;
        anthropicConfigId?: string;
    }): boolean {
        assertValidRepeatCount(patch.repeatCount);
        const item = this._items.find(i => i.id === itemId);
        if (!item || !this.isEditableStatus(item.status)) { return false; }
        if (!item?.followUps) { return false; }
        const follow = item.followUps.find(f => f.id === followUpId);
        if (!follow) { return false; }
        if (typeof patch.originalText === 'string') {
            follow.originalText = patch.originalText;
        }
        if (patch.template !== undefined) {
            follow.template = patch.template || undefined;
        }
        if (patch.repeatCount !== undefined) {
            follow.repeatCount = patch.repeatCount;
            follow.resolvedRepeatCount = undefined;
        }
        // `'key' in patch` → differentiate "no change" from "clear".
        if ('transport' in patch) { follow.transport = patch.transport; }
        if ('anthropicProfileId' in patch) { follow.anthropicProfileId = patch.anthropicProfileId || undefined; }
        if ('anthropicConfigId' in patch) { follow.anthropicConfigId = patch.anthropicConfigId || undefined; }
        this.persist();
        this._onDidChange.fire();
        return true;
    }

    removeFollowUpPrompt(itemId: string, followUpId: string): boolean {
        const item = this._items.find(i => i.id === itemId);
        if (!item || !this.isEditableStatus(item.status)) { return false; }
        if (!item?.followUps) { return false; }
        const before = item.followUps.length;
        item.followUps = item.followUps.filter(f => f.id !== followUpId);
        const removed = item.followUps.length !== before;
        if (removed) {
            this.persist();
            this._onDidChange.fire();
        }
        return removed;
    }

    // ----- pre-prompt management ---------------------------------------------

    /** Add a pre-prompt to a queue item. */
    addPrePrompt(itemId: string, text: string, template?: string, opts?: {
        transport?: QueuedTransport;
        anthropicProfileId?: string;
        anthropicConfigId?: string;
    }): boolean {
        const item = this._items.find(i => i.id === itemId);
        if (!item || !this.isEditableItem(item)) { return false; }
        if (!item.prePrompts) { item.prePrompts = []; }
        item.prePrompts.push({
            text,
            template,
            status: 'pending',
            transport: opts?.transport,
            anthropicProfileId: opts?.anthropicProfileId,
            anthropicConfigId: opts?.anthropicConfigId,
        });
        this.recheckEmptyIteration(item);
        this.persist();
        this._onDidChange.fire();
        return true;
    }

    /** Update a pre-prompt by index. */
    updatePrePrompt(itemId: string, index: number, patch: {
        text?: string;
        template?: string;
        repeatCount?: number | string;
        transport?: QueuedTransport;
        anthropicProfileId?: string;
        anthropicConfigId?: string;
    }): boolean {
        assertValidRepeatCount(patch.repeatCount);
        const item = this._items.find(i => i.id === itemId);
        if (!item || !this.isEditableItem(item)) { return false; }
        if (!item.prePrompts || index < 0 || index >= item.prePrompts.length) { return false; }
        const pp = item.prePrompts[index];
        if (patch.text !== undefined) pp.text = patch.text;
        if (patch.template !== undefined) pp.template = patch.template || undefined;
        if (patch.repeatCount !== undefined) {
            pp.repeatCount = patch.repeatCount;
            pp.resolvedRepeatCount = undefined;
        }
        // `'key' in patch` → differentiate "no change" from "clear".
        if ('transport' in patch) { pp.transport = patch.transport; }
        if ('anthropicProfileId' in patch) { pp.anthropicProfileId = patch.anthropicProfileId || undefined; }
        if ('anthropicConfigId' in patch) { pp.anthropicConfigId = patch.anthropicConfigId || undefined; }
        this.recheckEmptyIteration(item);
        this.persist();
        this._onDidChange.fire();
        return true;
    }

    /** Remove a pre-prompt by index. */
    removePrePrompt(itemId: string, index: number): boolean {
        const item = this._items.find(i => i.id === itemId);
        if (!item || !this.isEditableItem(item)) { return false; }
        if (!item.prePrompts || index < 0 || index >= item.prePrompts.length) { return false; }
        item.prePrompts.splice(index, 1);
        this.recheckEmptyIteration(item);
        this.persist();
        this._onDidChange.fire();
        return true;
    }

    /**
     * Send a specific item immediately (skip queue order). A `sent` item is
     * started again from its first prompt: the whole item runs once more —
     * every repetition or `prefix*` todo and every follow-up. With auto-send
     * off it holds after its first prompt like any other item.
     */
    async sendNow(id: string): Promise<void> {
        const item = this._items.find(i => i.id === id);
        if (!item || !canSendNow(item.status)) { return; }
        if (item.status === 'sent') {
            logQueue(`Send Now on sent item ${id}: starting it again from its first prompt`);
            resetItemRunState(item);
            // Its template iteration already queued the next one when it
            // first finished; a repeat run must not queue it twice.
            this._repeatRuns.add(id);
        }
        await this.sendItem(item);
    }

    /**
     * The Status Page's *Send prompt after reload* (vscimpb109): `text` becomes
     * an item of `run` (default: the window's current run) with that run's
     * defaults, inserted at the front of the queue (position 0), and is sent as
     * Continue / Send Now send it — also while the run is paused, without
     * switching its auto-send on. An unsent reload item this window queued
     * before is replaced; another window's stays (several windows of a quest
     * may each queue one). When the run's lane is busy (an item of it runs a
     * stage) it is sent as soon as none does — a sending item held at the pause
     * gate does not count. Answers the item.
     */
    async queueReloadPrompt(text: string, opts: { run?: string; windowId?: string } = {}): Promise<QueuedPrompt | undefined> {
        const prompt = text.trim();
        if (!prompt) { return undefined; }
        const windowId = opts.windowId ?? getWindowStatusWindowId();
        const run = normalizeRun(opts.run ?? windowProcessRun());
        for (const old of this._items.filter((i) => i.reloadPrompt?.windowId === windowId && itemRun(i) === run && (i.status === 'staged' || i.status === 'pending'))) {
            logQueue(`Reload prompt: replacing the unsent reload item ${old.id} of an earlier reload`);
            this.remove(old.id);
        }
        const item = await this.enqueue({
            originalText: prompt,
            run,
            runIsExplicit: true,
            position: 0,
            initialStatus: 'pending',
            deferSend: true,
            reloadPrompt: { windowId },
        });
        logQueue(`Reload prompt: queued item ${item.id} at the front of run ${run}`);
        this._sendReloadPromptWhenFree(item.id, run);
        return item;
    }

    /** Whether an item of `run` runs a stage now (a sending item held at the pause gate does not). */
    runLaneBusy(run: string | undefined): boolean {
        const name = normalizeRun(run);
        return this._items.some((i) => itemRun(i) === name && i.status === 'sending' && !this._isPausedAtGate(i));
    }

    /** Send the reload item now, or once its run's lane is free. */
    private _sendReloadPromptWhenFree(id: string, run: string): void {
        const trySend = (): boolean => {
            const item = this._items.find((i) => i.id === id);
            if (!item || item.status !== 'pending') { return true; }
            if (this.runLaneBusy(run)) { return false; }
            logQueue(`Reload prompt: sending item ${id} (as Continue: the run's auto-send is ${this._settingsOf(run).autoSend ? 'on' : 'off'})`);
            void this.sendNow(id);
            return true;
        };
        if (trySend()) { return; }
        logQueue(`Reload prompt: run ${run} is busy — item ${id} is sent once its running stage has ended`);
        const sub = this._onDidChange.event(() => { if (trySend()) { sub.dispose(); } });
    }

    /**
     * Abort waiting for the current sending item and continue queue progression.
     * This behaves like receiving an answer for progression purposes:
     * - send next pre/main/follow-up stage if one exists,
     * - otherwise mark sent, enqueue repeat (if configured), and send next pending item.
     */
    async continueSending(id?: string): Promise<boolean> {
        const sending = id
            ? this._items.find(i => i.id === id && i.status === 'sending')
            : this._items.find(i => i.status === 'sending');
        if (!sending) {
            return false;
        }
        if (id && sending.id !== id) {
            return false;
        }

        logQueue(`Manual continue requested for sending item ${sending.id}`);

        // Cancel any in-flight Anthropic dispatch for this item before advancing.
        // Without this, the next stage/item is dispatched while the original handler
        // is still running, and the late answer triggers a duplicate send.
        // The CTS lifecycle guard in dispatchStage (`if (this._activeAnthropicCts === cts)`)
        // ensures the cancelled handler's `finally` will not clobber the freshly-set
        // CTS for the next stage's dispatch.
        // The advance is the item's frame from now on — claimed before the cancel, so the
        // cancelled frame, whenever its turn ends, finds the item taken over (vscimpb54).
        const frame = this._claimFrame(sending);
        this._cancelActiveDispatch(sending);
        // A question the turn waits in is closed with it, answered so (vscimpb55): the
        // user chose to skip it, and a question left open would block the next ask.
        if (AskUserRegistry.instance.cancelForQueueItem(sending.id, QUESTION_CLOSED_BY_SKIP)) {
            logQueue(`continueSending(${sending.id}): closed the question the turn waited in`);
        }

        // Baseline epoch *after* our own cancel: this advance frame now
        // owns the item. If a *further* explicit action (a second
        // Continue / Stop) bumps the epoch again while we await, stand
        // down rather than marking `error` — that later action owns the
        // item's next state.
        const epoch = this._epochOf(sending);
        try {
            return await this.advanceSendingItemWithoutAnswer(sending, 'manual-continue', frame);
        } catch (err) {
            if (dispatchWasSuperseded(epoch, this._epochOf(sending))) {
                logQueue(`continueSending(${sending.id}): superseded by a later explicit action — error suppressed`);
                return false;
            }
            this._markItemError(sending, err, `continueSending(${sending.id})`);
            return false;
        }
    }

    private async advanceSendingItemWithoutAnswer(sending: QueuedPrompt, reason: string, frame?: symbol): Promise<boolean> {
        // Capture the most-recent LLM answer as the completing stage's
        // answer. The user clicks Continue precisely when the model
        // produced an answer that the queue didn't auto-detect as final
        // (e.g. it stalled mid tool-loop). For Anthropic-transport
        // stages the handler tracks the latest assistant text; route it
        // onto the stage that was last dispatched so the captured answer
        // is persisted (and ${answer} placeholders resolve) before we
        // advance.
        await this._captureLastAnswerForSendingItem(sending, reason === 'manual-continue');

        const outcome = await this._runDispatchFrame(sending, frame);
        if (outcome === 'paused') {
            logQueue(`advanceSendingItemWithoutAnswer paused for ${sending.id} (${reason}): auto-send off, item kept in 'sending' for resume`);
            this.persist();
            this._onDidChange.fire();
            return true;
        }
        sending.status = 'sent';

        await this._afterItemDone(sending, reason);

        this.persist();
        this._onDidChange.fire();

        // Continue is a completion path like any other: driving the item over
        // the finish line by hand does not entitle the queue to start the next
        // one — a paused queue stays paused, and "pause after this" still bites.
        if (this._shouldAdvanceQueueAfter(sending)) {
            // Auto-Pause per run: the run whose lane has nothing left pauses; the other runs go on.
            const runSettings = this._itemSettings(sending);
            const pendingCount = this._items.filter(i => i.status === 'pending' && itemRun(i) === itemRun(sending)).length;
            if (shouldAutoPauseOnEmpty(runSettings.autoSend, pendingCount, runSettings.autoPause)) {
                this._pauseRunOf(sending, 'its lane is empty (Auto-Pause)');
            } else {
                await this.delaySendNext();
            }
        }

        logQueue(`Manual continue completed for ${sending.id} (${reason})`);
        return true;
    }

    /**
     * Record the LLM's most-recent answer onto the stage the item last
     * dispatched, so a manual continue treats the in-flight (aborted)
     * send as if it had completed normally with that answer.
     *
     * Only applies to Anthropic-transport stages: the handler tracks
     * `lastAssistantText` across the round loop, so even a send that
     * stalled mid tool-loop has the latest assistant text available.
     * Never clobbers a stage
     * that already has an `answerText` (the normal direct-completion
     * path already recorded the real answer).
     */
    private async _captureLastAnswerForSendingItem(sending: QueuedPrompt, byContinue = false): Promise<void> {
        const last = sending.lastDispatched;
        if (!last || last.transport !== 'anthropic') {
            return;
        }
        const container = resolveAnswerContainer(sending);
        if (!container || (container.answerText && container.answerText.length > 0)) {
            return;
        }
        try {
            const { AnthropicHandler } = await import('../handlers/anthropic-handler.js');
            const answer = AnthropicHandler.instance.lastAssistantText;
            if (answer && answer.length > 0) {
                // The turn's last text, marked: the stage did not finish, the user moved past it.
                const kept = byContinue ? `${answer}${CONTINUE_ANSWER_MARK}` : answer;
                container.answerText = kept;
                if (container === sending) { recordRepetitionAnswer(sending, kept, resolveRepeatCount, new Date(), false, this._walkTodoProfile(sending), sending.todoClaim?.claimedAt); }
                logQueue(`Captured most-recent LLM answer (${answer.length} chars) for ${sending.id} stage=${last.kind}`);
            }
        } catch (err) {
            logQueue(`captureLastAnswer: failed to read last assistant text: ${err instanceof Error ? err.message : String(err)}`);
        }
    }

    setStatus(id: string, status: 'staged' | 'pending'): boolean {
        const item = this._items.find(i => i.id === id);
        if (!item) { return false; }
        const fromStatus = item.status;
        // Allow interrupting a sending item back to staged — and abandoning an
        // interrupted (held-for-continuation) item the same way.
        if ((item.status === 'sending' || item.status === 'interrupted') && status === 'staged') {
            // Cancel any in-flight Anthropic dispatch for this item so
            // the handler stops executing even when setStatus is called
            // directly (e.g. from the queue editor's "set to staged"
            // action, not through stopActiveItem).
            this._cancelActiveDispatch(item);
            // Stopped before the answer: hand back a todo this dispatch claimed.
            this.releaseQuestTodoClaim(item, `stopped (${fromStatus} → staged)`);
            // A fresh restart: nothing of an interrupt for continuation carries over (vscimpb112).
            delete item.interruptNote;
            delete item.softInterrupt;
            this._dropHeldConversation(item);
            if (item.prePrompts && item.prePrompts.length > 0) {
                for (const pp of item.prePrompts) {
                    pp.status = 'pending';
                }
            }
            item.status = 'staged';
            item.followUpIndex = 0;
            // The cancelled dispatch is over, so its counter snapshot is spent.
            // Leaving it set would let a *later* failure (a Resend that fails,
            // say) roll back a repetition that was actually dispatched — see
            // the lifecycle contract on `InFlightRepetition`.
            item.inFlightRepetition = undefined;
            item.sentAt = undefined;
            item.error = undefined;
            logQueue(`Status changed: id=${item.id}, from=${fromStatus} → to=${item.status}`);
            this.persist();
            this._onDidChange.fire();
            return true;
        }
        // An item held for an empty walk goes back when its walk has work now.
        if (this.isEmptyIterationItem(item)) {
            const reason = this.emptyIterationReason(item);
            if (reason) {
                item.error = reason;
                this.persist();
                this._onDidChange.fire();
                return false;
            }
            item.error = undefined;
        } else if (item.status === 'error') {
            // Allow sent items to be re-staged, but not error items
            return false;
        }
        if (item.status === 'sending') { return false; }
        // `interrupted` -> `pending` would re-dispatch with the counter one ahead
        // and skip the interrupted rep; its only exits are resume or staged.
        if (item.status === 'interrupted') { return false; }
        if (item.status === 'todo-blocked') { delete item.blockedOn; delete item.blockedTodo; }
        const wasHeld = fromStatus === 'todo-blocked' || fromStatus === 'decision-needed';
        item.status = status;
        logQueue(`Status changed: id=${item.id}, from=${fromStatus} → to=${item.status}`);
        if (wasHeld) { this._releaseStoppedHold(item, fromStatus); }
        this.persist();
        this._onDidChange.fire();
        
        // If changed to pending and autoSend is on, try to send
        if (status === 'pending' && this._autoSendFor(item) && this._mayDrain()) {
            void this.sendNext();
        }
        return true;
    }

    /**
     * Set an item's status by hand (the queue editor's status label, utils/queueStatusChange.ts): an item in
     * `error`, `waiting` or `retry` goes back to `pending` or `staged` — its failure, wait and retry countdown
     * cleared — or is marked `sent` when its work was done; a running or held item is stopped first (as
     * Stop does: its dispatch cancelled, its todo claim handed back) and then takes the status chosen.
     * Answers why it is refused.
     */
    changeItemStatus(id: string, to: ManualQueueStatus): { ok: true } | { ok: false; reason: string } {
        const item = this._items.find(i => i.id === id);
        if (!item) { return { ok: false, reason: 'no such item' }; }
        if (!queueStatusChoices(item.status).some((c) => c.status === to)) {
            return { ok: false, reason: `an item that is ${item.status} cannot be set to ${to}` };
        }
        const fromStatus = item.status;
        if (ACTIVE_QUEUE_STATUSES.includes(item.status)) {
            // Stopped first, as Stop does; then the status chosen.
            if (item.status === 'sending' || item.status === 'interrupted') {
                this.setStatus(id, 'staged');
            } else {
                delete item.blockedOn;
                delete item.blockedTodo;
                item.status = 'staged';
                this._releaseStoppedHold(item, fromStatus);
            }
        }
        if (PARKED_QUEUE_STATUSES.includes(item.status)) {
            item.waitingUntil = undefined;
            item.waitingResetLabel = undefined;
            clearRetryBookkeeping(item);
            item.outOfBudget = undefined;
            item.subscriptionLimit = undefined;
            delete item.waitingProfileId;
            delete item.waitingLimitType;
            delete item.resumeAfterLimit;
            item.warning = undefined;
            item.error = undefined;
            item.status = 'staged';
        }
        if (to === 'sent') {
            item.status = 'sent';
            item.sentAt = item.sentAt || new Date().toISOString();
            item.sendBetween = undefined;
            item.yieldAfterIteration = undefined;
            logQueue(`Status set by hand: id=${item.id}, from=${fromStatus} → to=${item.status}`);
            this.persist();
            this._onDidChange.fire();
            // Done by hand is a completion like any other: its lane goes on — unless the run is paused or the
            // item says "pause after this" (the one gate every completion asks).
            if (this._shouldAdvanceQueueAfter(item)) {
                void this.sendNext();
            }
            return { ok: true };
        }
        item.status = to;
        logQueue(`Status set by hand: id=${item.id}, from=${fromStatus} → to=${item.status}`);
        this.persist();
        this._onDidChange.fire();
        if (to === 'pending' && this._autoSendFor(item) && this._mayDrain()) {
            void this.sendNext();
        }
        return { ok: true };
    }

    /**
     * Move an item that is not sent (staged, pending, parked after a failure, running or held) to run `run`,
     * with session `session` (a name in that run, `''` for the run's queue default, undefined to keep its own
     * as that run's), at `place` in the run's lane (utils/queueStatusChange.ts laneInsertIndex): the end, the
     * top, or next — between the iterations of the run's iterating sending item. A running or held item is
     * stopped first and goes on as pending, a parked one as pending too. Refused for an item of a Proceed run
     * and a process-move marker (they belong to their run), and for a session the item's profile cannot
     * continue.
     */
    relocateItem(id: string, opts: { run: string; session?: string; place: LanePlace }): { ok: true; sendBetween: boolean } | { ok: false; reason: string } {
        const item = this._items.find(i => i.id === id);
        if (!item) { return { ok: false, reason: 'no such item' }; }
        if (!canRelocateQueueItem(item.status)) { return { ok: false, reason: `an item that is ${item.status} stays where it is` }; }
        if (item.processMove) { return { ok: false, reason: 'a process-move marker stays with its Proceed run' }; }
        const to = normalizeRun(opts.run);
        if (item.processRun && to !== itemRun(item)) { return { ok: false, reason: 'the item belongs to a Proceed run and runs as its process position' }; }
        const nextSession = opts.session === undefined
            ? (item.session ? runSessionName(sessionBaseName(item.session), to) : undefined)
            : (opts.session || undefined);
        const refusal = this.sessionRefusal({ ...item, session: nextSession, sessionCreate: undefined });
        if (refusal) { return { ok: false, reason: refusal }; }
        if (ACTIVE_QUEUE_STATUSES.includes(item.status) || PARKED_QUEUE_STATUSES.includes(item.status)) {
            const r = this.changeItemStatus(id, 'staged');
            if (!r.ok) { return r; }
            item.status = 'pending';
        }
        item.run = to;
        item.session = nextSession;
        item.sessionCreate = undefined;
        item.sendBetween = undefined;
        item.yieldAfterIteration = undefined;
        this._items.splice(this._items.indexOf(item), 1);
        const lane: LaneItem[] = this._items.map((i) => ({ id: i.id, status: i.status, run: itemRun(i), iterates: isLoopItem(i) }));
        const at = laneInsertIndex(lane, to, opts.place);
        this._items.splice(at, 0, item);
        let between = false;
        if (opts.place === 'next' && item.status === 'pending' && runningLoopAbove(this._items, item.id)) {
            between = toggleSendBetween(this._items, item.id).length > 0 && !!item.sendBetween;
        }
        logQueue(`Item ${item.id} moved by hand to run ${to}${item.session ? `, session ${item.session}` : ''}, ${opts.place}${between ? ' (between iterations)' : ''}`);
        this.persist();
        this._onDidChange.fire();
        if (item.status === 'pending' && this._autoSendFor(item) && this._mayDrain()) {
            void this.sendNext();
        }
        return { ok: true, sendBetween: between };
    }

    /**
     * Give every item of run `run` that is not sent yet and may change its session (staged, pending) session
     * `session` (`''`: the run's queue default). Answers how many changed and which could not (their profile
     * cannot continue it).
     */
    setSessionOfRunItems(run: string, session: string, exceptId?: string): { changed: number; refused: string[] } {
        const to = normalizeRun(run);
        let changed = 0;
        const refused: string[] = [];
        for (const item of this._items) {
            if (item.id === exceptId || itemRun(item) !== to || !this.canChangeSession(item.status)) { continue; }
            const next = session || undefined;
            if (this.sessionRefusal({ ...item, session: next, sessionCreate: undefined })) { refused.push(item.id); continue; }
            if (item.session === next) { continue; }
            item.session = next;
            item.sessionCreate = undefined;
            changed++;
        }
        if (changed) {
            this.persist();
            this._onDidChange.fire();
        }
        return { changed, refused };
    }

    /**
     * Cancel the in-flight Anthropic dispatch, if any.
     *
     * Cancels `_activeAnthropicCts` (idempotent — safe to call when
     * nothing is running or when already cancelled) and releases any
     * pending approval-bar awaiters.  The CTS is NOT cleared here;
     * it is disposed and unset by `dispatchStage`'s `finally` block
     * once the handler call returns.
     */
    private _cancelActiveDispatch(item?: QueuedPrompt): void {
        // Bump the dispatch epoch so any send-owning frame currently
        // awaiting a dispatch (sendItem / resume / resend / continue)
        // recognises that this cancellation was intentional and turns
        // its completion into a no-op rather than an `error` transition
        // or a duplicate queue advance. See `dispatchWasSuperseded`.
        // The item's dispatch (and one of no item); without an item, every dispatch.
        if (item) {
            this._itemEpochs.set(item.id, (this._itemEpochs.get(item.id) ?? 0) + 1);
            // A soft interrupt of its turn ends with it (a held result is let go as aborted, vscimpb112).
            SoftInterruptRegistry.instance.clear(item.id);
            // A wait its turn is in (tomAi_waitFor) ends with it.
            if (WaitForRegistry.instance.cancelForQueueItem(item.id)) {
                logQueue(`Item ${item.id}: its wait (tomAi_waitFor) was cancelled with the dispatch`);
            }
            this._waitInterrupted.delete(item.id);
        } else {
            this._globalEpoch++;
        }
        const keys = item ? [item.id, ''] : [...this._activeAnthropicCts.keys()];
        for (const key of keys) {
            const cts = this._activeAnthropicCts.get(key);
            if (!cts) { continue; }
            try {
                cts.cancel();
            } catch (err) {
                logQueue(`cancelActiveDispatch: CTS cancel failed: ${err instanceof Error ? err.message : String(err)}`);
            }
        }
        // Release approval awaiters. Best-effort dynamic import so
        // the queue manager doesn't pull in the Anthropic SDK at
        // module load. If the import fails we fall through.
        void (async () => {
            try {
                const { AnthropicHandler } = await import('../handlers/anthropic-handler.js');
                // This item's approvals only: another run's turn keeps its open approval (vscimpb81).
                AnthropicHandler.instance.abortPendingApprovals(item ? (a) => a.queueItemId === item.id : undefined);
            } catch (err) {
                logQueue(`cancelActiveDispatch: abortPendingApprovals skipped: ${err instanceof Error ? err.message : String(err)}`);
            }
        })();
    }

    /**
     * Stop whichever queue item is currently `sending` and revert it
     * to `staged`.
     *
     * Behaviour:
     *  - Uses `_activeAnthropicCts` as ground truth for whether an
     *    Anthropic dispatch is actually executing, independent of the
     *    item's status field.  If the CTS is set, the call is
     *    cancelled even when no item shows `status === 'sending'`
     *    (e.g. a status-race that left the item in a stale state
     *    while the handler is still mid-flight).
     *  - Releases any approval-bar awaiters via
     *    `AnthropicHandler.abortPendingApprovals()`.
     *  - Reverts the item to `staged` via `setStatus`, which clears
     *    `sentAt` and
     *    flips any `sent` pre-prompts back to `pending`.
     *
     * Returns `true` if a sending item was found and/or an active
     * dispatch was cancelled; `false` if there was nothing to stop.
     */
    stopActiveItem(id?: string, run?: string): boolean {
        // Without an id: the sending item (of `run`, when given — a tab of the queue editor).
        const sending = id
            ? this._items.find(i => i.id === id && i.status === 'sending')
            : this._items.find(i => i.status === 'sending' && this._inRun(i, run));
        const hasActiveCts = sending
            ? this._activeAnthropicCts.has(sending.id) || this._activeAnthropicCts.has('')
            : run === undefined && this._activeAnthropicCts.size > 0;

        if (!sending && !hasActiveCts) {
            // A held item of the run (todo-blocked) is stopped too: back to staged, so its todos can be rearranged
            // and the item restarted.
            const held = this._heldTodoBlockedItem(id, run);
            if (held) {
                logQueue(`stopActiveItem: ${held.id} was held at a blocked todo — back to staged`);
                return this.setStatus(held.id, 'staged');
            }
            logQueue('stopActiveItem: no sending item and no active dispatch to stop');
            return false;
        }

        // Cancel the in-flight Anthropic dispatch regardless of item
        // status — the CTS is the authoritative signal that the handler
        // is actually executing.
        this._cancelActiveDispatch(sending);
        if (sending && AskUserRegistry.instance.cancelForQueueItem(sending.id, QUESTION_CLOSED_BY_STOP)) {
            logQueue(`stopActiveItem(${sending.id}): closed the question the turn waited in`);
        }

        if (!sending) {
            // The handler was mid-flight but the item's status had
            // already drifted out of 'sending' (race / stale state).
            // Cancellation is done; nothing to revert status-wise.
            logQueue('stopActiveItem: cancelled active dispatch (item was no longer in sending state)');
            return true;
        }

        logQueue(`stopActiveItem: stopping ${sending.id}`);
        // Revert item to staged. setStatus handles the full reset
        // (pre-prompts → pending, requestId cleared,
        // persist + onDidChange + window status update).
        // It also calls _cancelActiveDispatch() again — harmless
        // because cancel on an already-cancelled token is a no-op.
        return this.setStatus(sending.id, 'staged');
    }

    /**
     * Interrupt the running item **for continuation** (vscimpb112). The first
     * press asks for a SOFT interrupt: the result of the turn's next tool call
     * is held (services/softInterrupt.ts), so the turn stays open without a
     * request in flight; the run's auto-send goes off. Re-arming auto-send (or
     * Resume) releases the result and the turn goes on — nothing is resent.
     * Nothing held within 15 s: a turn waiting in an ask* tool, tomAi_waitFor or
     * for its background work counts as held, any other gets the HARD interrupt. A second press while it still
     * waits for its hold point: it waits WITHOUT A LIMIT (no hard interrupt by the timer; a long tool call may
     * take many minutes before its result can be held). A third press — or a press once held, or `hard`, or
     * a turn that cannot hold: the hard interrupt now — the dispatch is cancelled, the item `interrupted`, and its resend
     * starts with RESEND_INTERRUPTED_NOTE in the conversation it ran in.
     * Between two stages (no turn running) the press only pauses the run.
     *
     * `id` narrows the action to one item (the per-row button); omitted, the
     * currently `sending` item of `run` is taken (the toolbar button). Returns
     * `true` when something was done.
     */
    interruptActiveItemForContinuation(id?: string, run?: string, opts?: { hard?: boolean }): boolean {
        const sending = id
            ? this._items.find(i => i.id === id && i.status === 'sending')
            : this._items.find(i => i.status === 'sending' && this._inRun(i, run));
        if (!sending) {
            // A held item (todo-blocked) has no turn to interrupt: it is stopped (back to staged), as Stop does.
            const held = this._heldTodoBlockedItem(id, run);
            if (held) {
                logQueue(`interruptActiveItemForContinuation: ${held.id} was held at a blocked todo — back to staged`);
                return this.setStatus(held.id, 'staged');
            }
            // A chat send running in this window: its turn is interrupted the same way, without a run to pause.
            const chat = id ? this._runningChatItem(id) : this._items.find(i => i.status === CHAT_STATUS && this._inRun(i, run) && isChatSendActive(i.id));
            if (chat) { return this._interruptChatSend(chat, opts); }
            logQueue(`interruptActiveItemForContinuation: no sending item${id ? ` with id ${id}` : ''}`);
            return false;
        }
        const soft = SoftInterruptRegistry.instance.stateOf(sending.id);
        const requested = soft !== undefined;
        // Second press: still waiting for the hold point — wait for it without a limit instead of the hard interrupt.
        if (!opts?.hard && soft && soft.heldAt === undefined && !soft.unlimited && SoftInterruptRegistry.instance.waitWithoutLimit(sending.id)) {
            this.persist();
            this._onDidChange.fire();
            logQueue(`interruptActiveItemForContinuation: ${sending.id} waits for its hold point without a limit (second click)`);
            return true;
        }
        if (opts?.hard || requested) {
            this._hardInterrupt(sending, opts?.hard ? 'hard interrupt' : soft?.unlimited ? 'third click' : 'click while held');
            return true;
        }
        if (!this._activeAnthropicCts.has(sending.id)) {
            // Between two stages: nothing runs, so the press only pauses the run; the next stage goes out on resume.
            this._pauseRunOf(sending, `${sending.id} interrupted between two stages`);
            this.persist();
            this._onDidChange.fire();
            logQueue(`interruptActiveItemForContinuation: ${sending.id} runs no turn — run paused`);
            return true;
        }
        const pausedAutoSend = this._settingsOf(itemRun(sending)).autoSend;
        SoftInterruptRegistry.instance.request(sending.id, () => this._softInterruptTimedOut(sending.id), undefined, { pausedAutoSend });
        // A turn already waiting for the user, in tomAi_waitFor or for its background work counts as held.
        this._markHeldIfWaiting(sending);
        this._pauseRunOf(sending, `${sending.id} soft-interrupted for continuation`);
        this.persist();
        this._onDidChange.fire();
        logQueue(`interruptActiveItemForContinuation: ${sending.id} soft interrupt requested — its next tool result is held; hard interrupt in 15 s unless held`);
        return true;
    }

    /**
     * Interrupt the running chat send `chat` (rmcfollow7), as a sending item's turn is interrupted: the first press
     * asks its turn to hold at its next tool result (a turn waiting for the user, in tomAi_waitFor or for its
     * background work counts as held), a second press while it waits for its hold point waits without a limit, a
     * third press — or a press once held, or `hard` — stops the send (it ends with CHAT_INTERRUPTED_ERROR). A chat
     * send has no run to pause and is never resent: Cancel interruption lets a held turn go on.
     */
    private _interruptChatSend(chat: QueuedPrompt, opts?: { hard?: boolean }): boolean {
        const soft = SoftInterruptRegistry.instance.stateOf(chat.id);
        if (!opts?.hard && soft && soft.heldAt === undefined && !soft.unlimited && SoftInterruptRegistry.instance.waitWithoutLimit(chat.id)) {
            this._onDidChange.fire();
            logQueue(`interruptActiveItemForContinuation: chat send ${chat.id} waits for its hold point without a limit (second click)`);
            return true;
        }
        if (opts?.hard || soft) {
            this._hardInterruptChat(chat, opts?.hard ? 'hard interrupt' : soft?.unlimited ? 'third click' : 'click while held');
            return true;
        }
        SoftInterruptRegistry.instance.request(chat.id, () => this._softInterruptTimedOut(chat.id));
        this._markHeldIfWaiting(chat);
        this._onDidChange.fire();
        logQueue(`interruptActiveItemForContinuation: chat send ${chat.id} soft interrupt requested — its next tool result is held; hard interrupt in 15 s unless held`);
        return true;
    }

    /** The hard interrupt of a running chat send: its hold released and the send stopped (it ends `chat-sent` with the error). */
    private _hardInterruptChat(chat: QueuedPrompt, why: string): void {
        SoftInterruptRegistry.instance.clear(chat.id);
        const stopped = interruptChatSend(chat.id);
        this._onDidChange.fire();
        logQueue(`interruptActiveItemForContinuation: chat send ${chat.id} hard-interrupted (${why})${stopped ? '' : ' — it had already ended'}`);
    }

    /** The chat item `id` whose send runs in this window; undefined otherwise. */
    private _runningChatItem(id: string): QueuedPrompt | undefined {
        const item = this._items.find(i => i.id === id);
        return item?.status === CHAT_STATUS && isChatSendActive(id) ? item : undefined;
    }

    /** The item `id` with a running turn: a sending item, or a chat send running in this window (rmcfollow7). */
    private _runningTurnItem(id: string): QueuedPrompt | undefined {
        const item = this._items.find(i => i.id === id);
        if (item?.status === 'sending') { return item; }
        return this._runningChatItem(id);
    }

    /**
     * Whether item `id` has a running turn: a sending item, or a chat send running in this window. Its turn's
     * controls — interrupt, the waits, the messages — work on both (rmcfollow7).
     */
    hasRunningTurn(id: string): boolean {
        return this._runningTurnItem(id) !== undefined;
    }

    /** The item held at a blocked todo: `id`'s, else the first of `run`. */
    private _heldTodoBlockedItem(id: string | undefined, run: string | undefined): QueuedPrompt | undefined {
        return id
            ? this._items.find((i) => i.id === id && i.status === 'todo-blocked')
            : this._items.find((i) => i.status === 'todo-blocked' && this._inRun(i, run));
    }

    /** The hard interrupt (vscimpb112): cancel the turn now; the item is `interrupted` and its run paused. */
    private _hardInterrupt(sending: QueuedPrompt, why: string): void {
        const soft = SoftInterruptRegistry.instance.stateOf(sending.id) ?? sending.softInterrupt;
        this._cancelActiveDispatch(sending);
        // Interrupted before the answer: hand the todo back. The resume replays
        // the same main prompt through Resend, which claims it again.
        this.releaseQuestTodoClaim(sending, 'interrupted for continuation');
        const result = applyInterruptForContinuation(sending);
        // The resend says the turn was interrupted, carries a result it held, and goes on in its conversation.
        sending.interruptNote = true;
        if (soft) { sending.softInterrupt = soft; } else { delete sending.softInterrupt; }
        this._dropHeldConversation(sending);
        SoftInterruptRegistry.instance.clear(sending.id);
        // Off, not merely paused: the pause gate only refuses the *next* rep,
        // and the point here is that nothing at all goes out of its run until re-armed.
        this._pauseRunOf(sending, `${sending.id} interrupted for continuation`);
        this.persist();
        this._onDidChange.fire();
        logQueue(`interruptActiveItemForContinuation: ${sending.id} hard-interrupted (${why}; ${result.canResend ? 'will resend its last dispatch with the interrupted note' : 'nothing dispatched yet — will restart as pending'}); auto-send off`);
    }

    /** No hold point within the wait: a turn waiting for the user, in tomAi_waitFor or for its background work counts as held, any other is hard-interrupted. */
    private _softInterruptTimedOut(id: string): void {
        const item = this._runningTurnItem(id);
        if (!item) { SoftInterruptRegistry.instance.clear(id); return; }
        if (this._markHeldIfWaiting(item)) { return; }
        if (item.status === CHAT_STATUS) { this._hardInterruptChat(item, 'no tool result to hold within 15 s'); return; }
        this._hardInterrupt(item, 'no tool result to hold within 15 s');
    }

    /**
     * Mark `item`'s soft interrupt held when its turn waits for the user (a
     * question), in tomAi_waitFor, or for its background work (the model has
     * ended its answer and the turn waits for its background tasks: no tool
     * result comes until one of them reports).
     */
    private _markHeldIfWaiting(item: QueuedPrompt): boolean {
        const question = AskUserRegistry.instance.pendingForQueueItem(item.id);
        if (question || this.waitingForUserOf(item.id).length > 0) {
            return SoftInterruptRegistry.instance.markHeld(item.id, 'question', question ? 'tomAi_askUser' : undefined);
        }
        if (item.waitingFor) {
            return SoftInterruptRegistry.instance.markHeld(item.id, 'wait', 'tomAi_waitFor');
        }
        if (item.backgroundWait) {
            return SoftInterruptRegistry.instance.markHeld(item.id, 'wait', BACKGROUND_WORK_HOLD);
        }
        return false;
    }

    /**
     * The soft interrupt of item `itemId` changed (registry): a sending item
     * records the state (and a direct API conversation held with it, saved for
     * a restart); an interrupted item keeps what it recorded for its resend.
     */
    private _onSoftInterruptChange(itemId: string): void {
        const item = this._items.find(i => i.id === itemId);
        if (!item || item.status !== 'sending') { this._onDidChange.fire(); return; }
        const state = SoftInterruptRegistry.instance.stateOf(itemId);
        if (state) {
            item.softInterrupt = state;
            const conversation = SoftInterruptRegistry.instance.extrasOf(itemId)?.conversation;
            if (conversation && state.heldAt !== undefined && !item.heldConversationFile) {
                item.heldConversationFile = this._saveHeldConversation(item, conversation);
            }
        } else {
            delete item.softInterrupt;
            this._dropHeldConversation(item);
        }
        this.persist();
        this._onDidChange.fire();
    }

    /** Write the conversation a soft interrupt held (direct API / Local LLM) beside the queue files; answers its path. */
    private _saveHeldConversation(item: QueuedPrompt, conversation: unknown): string | undefined {
        try {
            const folder = getQueueFolder();
            if (!folder) { return undefined; }
            const dir = path.join(folder, 'held');
            fs.mkdirSync(dir, { recursive: true });
            const file = path.join(dir, `${item.id}.conversation.json`);
            fs.writeFileSync(file, JSON.stringify(conversation));
            return file;
        } catch (err) {
            logQueue(`Item ${item.id}: the held conversation could not be saved: ${err instanceof Error ? err.message : String(err)}`);
            return undefined;
        }
    }

    /** The held conversation of `item`, when it reads (a restart continues it). */
    private _readHeldConversation(item: QueuedPrompt): { transport: 'direct' | 'localLlm'; messages: unknown[] } | undefined {
        if (!item.heldConversationFile) { return undefined; }
        try {
            const c = JSON.parse(fs.readFileSync(item.heldConversationFile, 'utf8')) as { transport?: unknown; messages?: unknown };
            if ((c.transport === 'direct' || c.transport === 'localLlm') && Array.isArray(c.messages)) { return { transport: c.transport, messages: c.messages }; }
        } catch { /* gone or unreadable: the resend takes over */ }
        return undefined;
    }

    private _dropHeldConversation(item: QueuedPrompt): void {
        if (!item.heldConversationFile) { return; }
        try { fs.rmSync(item.heldConversationFile, { force: true }); } catch { /* best effort */ }
        delete item.heldConversationFile;
    }

    /**
     * The turn of a soft-interrupted item is gone (the SDK process ended, the
     * window reloaded): the item becomes `interrupted`, its run stays paused,
     * and its resume continues a saved conversation or resends with the note.
     */
    private _softTurnLost(item: QueuedPrompt, why: string): void {
        const soft = SoftInterruptRegistry.instance.stateOf(item.id) ?? item.softInterrupt;
        this.releaseQuestTodoClaim(item, 'interrupted for continuation');
        // Interrupted first: the registry's change then leaves the item's record (and its saved conversation) alone.
        applyInterruptForContinuation(item);
        item.interruptNote = true;
        if (soft) { item.softInterrupt = soft; }
        SoftInterruptRegistry.instance.clear(item.id);
        this._pauseRunOf(item, `${item.id}: its held turn was lost (${why})`);
        this.persist();
        this._onDidChange.fire();
        logQueue(`Item ${item.id}: its soft-interrupted turn was lost (${why}) — interrupted; resume ${item.heldConversationFile ? 'continues the saved conversation' : 'resends with the interrupted note'}`);
    }

    /**
     * Release the held items of `run`: their turns go on (vscimpb112). A soft
     * interrupt still waiting for its hold point is withdrawn. Answers whether
     * an item was released.
     */
    private _releaseHeldItems(run: string): boolean {
        let released = false;
        for (const item of this._items.filter((i) => i.status === 'sending' && itemRun(i) === run)) {
            if (SoftInterruptRegistry.instance.stateOf(item.id) === undefined) { continue; }
            SoftInterruptRegistry.instance.release(item.id);
            delete item.softInterrupt;
            this._dropHeldConversation(item);
            released = true;
            logQueue(`Item ${item.id}: released — its turn goes on where the soft interrupt held it`);
        }
        if (released) { this.persist(); this._onDidChange.fire(); }
        return released;
    }

    /**
     * Cancel item `id`'s interruption (the item's panel): a request still waiting for its hold point is
     * withdrawn, a held turn goes on; when the press switched the run's auto-send off it comes back on (as
     * Resume does), else it stays off. Answers whether there was one.
     */
    cancelSoftInterrupt(id: string): boolean {
        const item = this._runningTurnItem(id);
        const state = SoftInterruptRegistry.instance.stateOf(id);
        if (!item || !state) { return false; }
        if (state.pausedAutoSend) { return this.resumeHeldItem(id); }
        SoftInterruptRegistry.instance.release(id);
        delete item.softInterrupt;
        this._dropHeldConversation(item);
        this.persist();
        this._onDidChange.fire();
        logQueue(item.status === CHAT_STATUS
            ? `Chat send ${id}: interruption cancelled — its turn goes on`
            : `Item ${id}: interruption cancelled — its turn goes on; the run's auto-send stays off`);
        return true;
    }

    /** What item `id`'s soft interrupt is: requested (waiting for a hold point), held, or none. */
    softInterruptOf(id: string): SoftInterruptState | undefined {
        return SoftInterruptRegistry.instance.stateOf(id);
    }

    /**
     * Resume a soft-interrupted item (Continue's Resume, Telegram `continue`):
     * the run's auto-send comes back on, which releases the held result. A held
     * item whose turn cannot go on is hard-interrupted and resent with the note.
     * Answers whether the item was held.
     */
    resumeHeldItem(id: string): boolean {
        const item = this._items.find(i => i.id === id);
        if (!item || item.status !== 'sending' || (!item.softInterrupt && !SoftInterruptRegistry.instance.stateOf(id))) { return false; }
        if (!SoftInterruptRegistry.instance.stateOf(id)) {
            // Recorded as held, but no turn holds it any more: resend with the note.
            this._hardInterrupt(item, 'the held turn cannot be resumed');
        }
        const run = itemRun(item);
        if (this._settingsOf(run).autoSend) {
            if (!this._releaseHeldItems(run)) { this._onRunResumed(run); }
        } else {
            this.setRunAutoSend(run, true, `user: held item ${id} resumed`);
        }
        return true;
    }

    /**
     * Replay the interrupted item of a run whose auto-send is on (or of `run`
     * only), if its lane sends nothing. Returns `true` when a resume was
     * started, so the caller stops draining.
     */
    private _resumeInterruptedItem(run?: string): boolean {
        const runs = run !== undefined ? [normalizeRun(run)]
            : [...new Set(this._items.filter((i) => i.status === 'interrupted' && this._autoSendFor(i)).map((i) => itemRun(i)))];
        for (const name of runs) {
            if (this._resumeInterruptedItemOfRun(name)) { return true; }
        }
        return false;
    }

    private _resumeInterruptedItemOfRun(run: string): boolean {
        const resume = pickInterruptedResume(this._items.filter((i) => itemRun(i) === run));
        if (!resume) { return false; }
        const item = this._items.find(i => i.id === resume.id);
        if (!item) { return false; }
        if (resume.action === 'resend') {
            logQueue(`Resuming interrupted item ${item.id}: resending its last dispatch`);
            void this.resendLastPrompt(item.id).catch(err => {
                this._markItemError(item, err, `_resumeInterruptedItem(${item.id})`, readInterruptionFromError(err));
            });
            return true;
        }
        // Nothing was dispatched before the interrupt — re-enter the backlog.
        // The fresh-vs-resume gate in `sendItem` keeps whatever cursor it has.
        logQueue(`Resuming interrupted item ${item.id}: nothing dispatched yet — restarting as pending`);
        item.status = 'pending';
        this.persist();
        this._onDidChange.fire();
        void this.sendNext();
        return true;
    }

    sendAllStaged(run?: string): number {
        const changed = convertStagedToPending(this._items.filter((i) => this._inRun(i, run)));
        if (changed === 0) { return 0; }

        this.persist();
        this._onDidChange.fire();
        logQueue(`Converted ${changed} staged items to pending`);

        if (this._anyRunMayStart() && this._mayDrain()) {
            void this.sendNext();
        }
        return changed;
    }

    updateRepeat(id: string, patch: { repeatCount?: number | string; repeatIndex?: number; repeatPrefix?: string; repeatSuffix?: string; templateRepeatCount?: number | string; templateRepeatIndex?: number }): void {
        const item = this._items.find(i => i.id === id);
        if (!item) { return; }

        // staged/pending → every field; sending/waiting → loop counters only
        // (so a running loop can be steered, applying next repetition); terminal
        // → frozen. computeRepeatEditability + applyRepeatEditToItem hold the
        // decision + field logic (pure, unit-tested in repeatEditability.test).
        const mode = computeRepeatEditability(item.status);
        if (mode === 'none') { return; }

        applyRepeatEditToItem(item, patch, mode);

        this.persist();
        this._onDidChange.fire();
    }

    /**
     * Explicitly send a queued prompt by queue item ID.
     * Only pending items are eligible.
     */
    async sendQueuedPrompt(target: { id?: string }): Promise<QueuedPrompt | undefined> {
        const item = target.id ? this._items.find(i => i.id === target.id) : undefined;
        if (!item || !(item.status === 'pending' || item.status === 'staged')) {
            return undefined;
        }
        await this.sendItem(item);
        return item;
    }

    /** Clear all items with the given status. */
    // ----- chat sends shown in the queue (src/utils/chatQueueItems.ts) ---------

    /**
     * Show a chat send in the queue: an item with status `chat` while it runs.
     * The queue never picks, sends or counts it. A stale `chat` item (this
     * window's older one, or one of a window that is gone) is settled first.
     * Answers the item's id for completeChatItem.
     */
    addChatItem(opts: { text: string; profileId?: string; session: string; source: string; run?: string }): string {
        const ownWindowId = getWindowStatusWindowId();
        const chat = newChatItem({ id: randomUUID(), text: opts.text, profileId: opts.profileId, session: opts.session, source: opts.source, windowId: ownWindowId, now: new Date(), run: opts.run });
        const item: QueuedPrompt = {
            ...(chat as unknown as QueuedPrompt),
            prePrompts: [],
            followUps: [],
            itemKind: 'chat',
        };
        this._items.push(item);
        settleRunningChatItems(this._items, { ownWindowId, liveWindowIds: liveWindowIdSet(), keepId: item.id, isActive: (id) => isChatSendActive(id) || this._openAsksToRestore.has(id) || this._restoringAsks.has(id) });
        this.trimSentHistory();
        this.persist();
        this._onDidChange.fire();
        logQueue(`Chat send shown in the queue: ${item.id} (${opts.source}, session ${opts.session})`);
        return item.id;
    }

    /**
     * The hooks a chat send's turn reports its background wait through (rmcfollow7): shown on its chat entry, its
     * choices (Wait without limit, Keep waiting, Stop waiting, Message) working on the send's turn as on a sending
     * item's. Undefined unless `id` is a running chat entry. AnthropicHandler.sendMessage takes them for a send that
     * runs as its chat entry and brings none of its own.
     */
    chatTurnHooks(id: string): { onBackgroundWait: (state: BackgroundWaitState | undefined) => void; onBackgroundWaitControl: (control: BackgroundWaitControl | undefined) => void } | undefined {
        const item = this._items.find(i => i.id === id);
        if (item?.status !== CHAT_STATUS) { return undefined; }
        return {
            onBackgroundWait: (state) => this._showBackgroundWait(item, state),
            onBackgroundWaitControl: (control) => {
                if (control) { this._backgroundControls.set(id, control); } else { this._backgroundControls.delete(id); }
            },
        };
    }

    /** A chat send's prompt as sent (the Recent Prompts panel's As sent view, utils/sentPrompts.ts). */
    recordChatPrompt(id: string, sent: { systemPrompt: string; userMessage: string }): void {
        const item = this._items.find(i => i.id === id);
        if (!item) { return; }
        const record = this._beginSentRecord(item, 'Chat send');
        this._fillSentRecord(record, sent);
        this.persist();
    }

    /** The chat send ended: `chat-sent`, with its answer or its error. A queue item waiting for its session goes now. */
    /** A chat item's prompt process and origin (09_cex9: a chat-prompt process run now), shown in its queue line. */
    setItemProcess(id: string, itemProcess: ItemProcess, promptOrigin?: PromptOrigin): void {
        const item = this._items.find((i) => i.id === id);
        if (!item) { return; }
        item.itemProcess = itemProcess;
        if (promptOrigin) { item.promptOrigin = promptOrigin; }
        this.persist();
        this._onDidChange.fire();
    }

    completeChatItem(id: string, result: { answerText?: string; error?: string; usage?: LiveTrailTokenCounts }): void {
        const item = this._items.find(i => i.id === id);
        // Its turn is over: an interruption, a wait and the controls of a background wait go with it.
        SoftInterruptRegistry.instance.clear(id);
        this._backgroundControls.delete(id);
        if (item) {
            delete item.softInterrupt;
            delete item.waitingFor;
            delete item.backgroundWait;
            finishChatItem(item as unknown as ChatQueueItem, result);
            if (result.usage) { this._addItemSendUsage(item, result.usage); }
            this.persist();
            this._onDidChange.fire();
        }
        if (this._anyRunMayStart() && this._mayDrain()) {
            void this.sendNext();
        }
    }

    /**
     * Add what followed an ended chat send to its entry (an assist's closing answer, vscimpb63): the note goes
     * under its answer and into the Tom Prompt Queue channel. Answers whether the entry was there.
     */
    noteChatItem(id: string, note: string): boolean {
        const item = this._items.find(i => i.id === id);
        logQueue(`Chat send ${id}: ${note.replace(/\s+/g, ' ').trim()}`);
        if (!item || !isChatStatus(item.status)) { return false; }
        appendChatItemNote(item as unknown as ChatQueueItem, note);
        this.persist();
        this._onDidChange.fire();
        return true;
    }

    // ----- busy sessions (src/utils/sessionBusy.ts) --------------------------

    /**
     * A live-trail event of a queued turn (source `queue`): the item sending in that session gets the event's activity
     * line (utils/runActivity.ts `activityLineOf`) as its `lastActivity`. In memory only; the window's next heartbeat
     * writes it into the run's entry. Answers the item updated.
     */
    noteTurnActivity(event: LiveTrailEvent, now: Date = new Date()): QueuedPrompt | undefined {
        if (event.source !== 'queue' || !event.session) { return undefined; }
        const line = activityLineOf(event);
        if (!line) { return undefined; }
        const session = canonicalSessionName(event.session);
        const item = this._items.find((i) => i.status === 'sending' && !i.control && this.anthropicSessionOf(i) === session);
        if (!item) { return undefined; }
        item.lastActivity = { line, at: now.toISOString() };
        return item;
    }

    /** The session a queue item runs in when it runs on the Anthropic transport, else undefined. */
    private anthropicSessionOf(item: QueuedPrompt): string {
        return canonicalSessionName(this.resolveStageTransport(item).session ?? DEFAULT_RUN_SESSION);
    }

    /** Whether a `chat` item's send still runs: this window's active send, or one of another live window. */
    private chatAlive(item: { id: string; chatWindowId?: string }): boolean {
        const own = getWindowStatusWindowId();
        if (!item.chatWindowId || item.chatWindowId === own) { return isChatSendActive(item.id); }
        return liveWindowIdSet().has(item.chatWindowId);
    }

    /**
     * Who holds `session`: a queue item running in it or a chat send running
     * in it (this or another window of the quest); undefined when it is free.
     */
    /** What item `id`'s running dispatch waits for the user for (a question, an approval); none when it waits for nothing. */
    waitingForUserOf(id: string): UserWaitKind[] {
        return queueItemsWaitingForUser().get(id) ?? [];
    }

    /** The tomAi_askUser question item `id`'s turn waits in: its request id and when it was asked. */
    pendingQuestionOf(id: string): { requestId: string; askedAt: number; title?: string; firstLine: string } | undefined {
        const pending = AskUserRegistry.instance.pendingForQueueItem(id);
        if (!pending) { return undefined; }
        // The first line of what it asks (its title, else its first question): the run tab's tooltip (vscimpb112).
        const firstLine = (pending.title || pending.questions[0] || '').split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 0) ?? '';
        return { requestId: pending.requestId, askedAt: pending.createdAt, ...(pending.title ? { title: pending.title } : {}), firstLine };
    }

    /**
     * The Anthropic session item `id` runs (or will run) in — its own, else its
     * run's queue session — whose live trail the queue editor's item icon opens;
     * undefined for an unknown item.
     */
    stageSessionOf(id: string): string | undefined {
        const item = this._items.find(i => i.id === id);
        if (!item) { return undefined; }
        const resolved = this.resolveStageTransport(item);
        return canonicalSessionName(resolved.session || DEFAULT_RUN_SESSION);
    }

    /** The transport item `id`'s running stage went out on (its last dispatch, else as resolved now). */
    stageTransportOf(id: string): QueuedTransport | undefined {
        const item = this._items.find(i => i.id === id);
        if (!item) { return undefined; }
        return item.lastDispatched?.transport ?? this.resolveStageTransport(item).transport;
    }

    /**
     * The profile the running iteration of a walk item uses because its todo names one (vscimpb174): the claimed
     * todo's, else the todo the last iteration ran. Undefined for an item that is not sending, not a walk, or whose
     * todo names none (it then runs with the item's or the run's profile).
     */
    iterationTodoProfileOf(id: string): string | undefined {
        const item = this._items.find(i => i.id === id);
        return item && item.status === 'sending' ? this._walkTodoProfile(item) : undefined;
    }

    /** The transport and profile the item's main prompt is sent with now: its own, else its session's, else the queue default's. */
    resolvedProfileOf(id: string): { transport: QueuedTransport; anthropicProfileId?: string } | undefined {
        const item = this._items.find(i => i.id === id);
        if (!item) { return undefined; }
        const resolved = this.resolveStageTransport(item);
        return { transport: resolved.transport, ...(resolved.anthropicProfileId ? { anthropicProfileId: resolved.anthropicProfileId } : {}) };
    }

    /**
     * Give the item a profile of its own (the click on its header's profile),
     * whatever the profile's transport: it is sent on the Anthropic transport
     * with that profile and the profile's own configuration. `undefined`
     * takes its own profile away again: the session's, else the queue default.
     * Allowed until the item has finished; on a sending item it applies from
     * its next stage or iteration. A profile chosen by hand ends an
     * out-of-budget fallback.
     *
     * A profile of the other kind than the session's last conversation is no
     * refusal: the item runs in the session's slot of its kind (profkind1).
     */
    setItemProfile(id: string, profileId: string | undefined): { ok: true } | { ok: false; reason: string } {
        const item = this._items.find(i => i.id === id);
        if (!item) { return { ok: false, reason: 'no such item' }; }
        if (item.status === 'sent' || isChatStatus(item.status)) { return { ok: false, reason: 'the item has finished' }; }
        if (isControlItem(item)) { return { ok: false, reason: 'a control item is never sent to a model' }; }
        if (profileId) {
            const section = loadSendToChatConfig()?.anthropic as ProfileSection | undefined;
            if (!lookupProfile(section, profileId)) { return { ok: false, reason: `there is no Anthropic profile "${profileId}"` }; }
        }
        const next: QueuedPrompt = {
            ...item,
            transport: profileId ? 'anthropic' : undefined,
            anthropicProfileId: profileId || undefined,
            anthropicConfigId: undefined,
            budgetFallback: undefined,
        };
        const refusal = this.sessionRefusal(next);
        if (refusal) { return { ok: false, reason: refusal }; }
        item.transport = next.transport;
        item.anthropicProfileId = next.anthropicProfileId;
        item.anthropicConfigId = undefined;
        delete item.budgetFallback;
        this.persist();
        this._onDidChange.fire();
        return { ok: true };
    }

    /**
     * Resend the stage a sending item runs now (vscimpb55): its turn is ended, the
     * question it waits in closed, and the same stage dispatched again with a note
     * that the turn was interrupted, so the agent picks up from its trail. The
     * counters stay as they are; the walk goes on from the resent stage.
     */
    async resendSendingStage(id: string): Promise<void> {
        const item = this._items.find(i => i.id === id);
        if (!item || item.status !== 'sending') {
            throw new Error(`Queue item ${id} is not sending`);
        }
        if (!item.lastDispatched) {
            throw new Error(`Queue item ${id} has not dispatched a stage yet`);
        }
        logQueue(`resendSendingStage(${item.id}): resending the running ${item.lastDispatched.kind} stage`);
        await this.resendLastPrompt(id, undefined, { interruptRunning: true });
    }

    sessionHolder(session: string, exceptId?: string): SessionHolder | undefined {
        return sessionHolderOf(this._items as unknown as SessionBusyItem[], session, {
            queueSession: (i) => this.anthropicSessionOf(i as unknown as QueuedPrompt),
            chatAlive: (i) => this.chatAlive(i as unknown as { id: string; chatWindowId?: string }),
            exceptId,
        });
    }

    /** The sessions of `candidates` nobody runs in now, in their order. */
    freeSessions(candidates: readonly string[]): string[] {
        return candidates.filter((s, i) => candidates.indexOf(s) === i && !this.sessionHolder(s));
    }

    /** What holds `item` back before it is sent (the send gate), or undefined. */
    private _sendGate: SendGate | undefined;
    /** Who hears when an item is finished (done, or an error that will not recover). */
    private readonly _finishedListeners = new Set<ItemFinishedListener>();

    /**
     * Register the send gate: asked for every pending item a lane would start, it answers why the item waits
     * (shown on the item, e.g. "waits for the read-in of default@quest-keeper") or undefined. Answers the
     * unregister function. A gate that opens again calls {@link sendNext}.
     */
    setSendGate(gate: SendGate | undefined): () => void {
        this._sendGate = gate;
        return () => { if (this._sendGate === gate) { this._sendGate = undefined; } };
    }

    /** Why `item` waits before it is sent (the send gate), or undefined; an item already sending never waits. */
    sendGateOf(item: QueuedPrompt): string | undefined {
        // A reload round (reloadready1): no new item starts in this window until the reload or a cancel.
        if (this._reloadRound && item.status === 'pending' && !isControlItem(item)) { return 'waits: the window is being prepared for a reload'; }
        if (!this._sendGate || item.status !== 'pending' || isControlItem(item)) { return undefined; }
        try { return this._sendGate(item, this.anthropicSessionOf(item)); } catch (err) { logQueueError(`send gate of ${item.id}`, err); return undefined; }
    }

    /** Hear when an item is finished; answers the unregister function. */
    onItemFinished(listener: ItemFinishedListener): () => void {
        this._finishedListeners.add(listener);
        return () => { this._finishedListeners.delete(listener); };
    }

    /** A chat send holding the session `item` would run in, if any: then the item waits. */
    chatHoldingSessionOf(item: QueuedPrompt): { session: string; holder: SessionHolder } | undefined {
        if (isChatStatus(item.status)) { return undefined; }
        const session = this.anthropicSessionOf(item);
        if (!session) { return undefined; }
        const holder = this.sessionHolder(session, item.id);
        return holder?.kind === 'chat' ? { session, holder } : undefined;
    }

    /**
     * "Run after the current item" (a chat send into a busy session): queued
     * pending directly under the item that is sending — after all of its
     * iterations, not between them — or at the front of the pending items.
     */
    async enqueueAfterCurrent(opts: Parameters<PromptQueueManager['enqueue']>[0]): Promise<QueuedPrompt> {
        return this.enqueue({ ...opts, initialStatus: 'pending', position: nextQueuePosition(this._items, this.runOfNewItem(opts)) });
    }

    /**
     * The run a new item of `opts` is queued in, as enqueue decides it: its Proceed's (also inherited while one runs),
     * else the one named, else the window's. Queue next, on top and after the current item place it in that run.
     */
    private runOfNewItem(opts: Pick<Parameters<PromptQueueManager['enqueue']>[0], 'run' | 'processRun' | 'runIsExplicit'>): string {
        const inherited = this.inheritedRunOf(opts);
        return normalizeRun(inherited?.run ?? opts.run ?? windowProcessRun());
    }

    /**
     * The Proceed position a new item carries (queuerun1): the one it names (`processRun`); else, while a Proceed's
     * prompt runs, that Proceed's — unless the item names another run (`run`): an item queued on purpose into another
     * run is not that Proceed's work, so it neither lands in the Proceed's run nor holds its process-move marker.
     * Naming the Proceed's own run keeps it the Proceed's work. `runIsExplicit` takes `run` as named, never inheriting.
     */
    private inheritedRunOf(opts: Pick<Parameters<PromptQueueManager['enqueue']>[0], 'run' | 'processRun' | 'runIsExplicit'>): ProcessRun | undefined {
        if (opts.runIsExplicit || opts.processRun) { return opts.processRun; }
        const running = inheritedProcessRun(undefined);
        if (running && opts.run?.trim() && normalizeRun(opts.run) !== normalizeRun(running.run ?? DEFAULT_RUN)) { return undefined; }
        return running;
    }

    clearByStatus(status: QueuedPromptStatus, run?: string): void {
        // "Clear sent" also clears the finished chat sends shown in the queue; `run`: only that run's items.
        const matches = (i: QueuedPrompt): boolean => (i.status === status || (status === 'sent' && i.status === CHAT_SENT_STATUS)) && this._inRun(i, run);
        this._releaseClaimsOfDroppedItems(this._items.filter(matches), 'cleared');
        emitNotifications(this._items.filter(matches).map((i) => queueItemDraft('itemDeleted', i)));
        this._items = this._items.filter(i => !matches(i));
        this.trimSentHistory();
        this.persist();
        this._onDidChange.fire();
    }

    /** Clear entire queue (all statuses); `run`: only that run's items. */
    clearAll(run?: string): void {
        const dropped = this._items.filter((i) => this._inRun(i, run));
        this._releaseClaimsOfDroppedItems(dropped, 'queue cleared');
        emitNotifications(dropped.map((i) => queueItemDraft('itemDeleted', i)));
        this._items = this._items.filter((i) => !this._inRun(i, run));
        this.persist();
        this._onDidChange.fire();
    }

    /** Release the todo claims of in-flight items that are about to be dropped. */
    private _releaseClaimsOfDroppedItems(items: QueuedPrompt[], reason: string): void {
        for (const item of items) {
            if (item.status === 'sending' || item.status === 'interrupted') {
                this.releaseQuestTodoClaim(item, reason);
            }
        }
    }

    // ----- lanes: Queue per run (src/utils/queueLanes.ts) --------------------

    /**
     * The lanes: always one per run (vscimpb60a); a run whose auto-send is off
     * is held — its lane starts nothing (`force`: runs started anyway, by an
     * explicit retry).
     */
    private _laneOptions(force?: ReadonlySet<string>): { heldRuns: readonly string[] } {
        return { heldRuns: this._pausedRuns(force) };
    }

    /** The dispatch epoch a frame of `item` watches (see `_itemEpochs`). */
    private _epochOf(item: QueuedPrompt | undefined): number {
        return this._globalEpoch + (item ? this._itemEpochs.get(item.id) ?? 0 : 0);
    }

    /** How `item` runs now: its session. */
    private _laneTarget(item: QueuedPrompt): LaneTarget {
        return { session: this.anthropicSessionOf(item) };
    }

    /**
     * Whether a drain may be started: with one lane only while nothing sends
     * (as always); with lanes whenever — `sendNext` fills the free lanes.
     */
    private _mayDrain(): boolean {
        return true;
    }

    /** The items that may start now, one per free lane. */
    private _laneStarts(force?: ReadonlySet<string>): QueuedPrompt[] {
        return pickLaneStarts(this._items, this._laneOptions(force), (i) => this._laneTarget(i))
            .filter((i) => !this._textEdits.has(i.id) && !this.chatHoldingSessionOf(i) && !this.sendGateOf(i) && !this._limitHoldOf(i));
    }

    /** `sendNext`: every free lane of a run that sends takes its next item; they send in parallel. */
    private async _sendNextInLanes(force?: ReadonlySet<string>): Promise<void> {
        if (!this._items.some(i => i.status === 'pending')) {
            logQueue('sendNext: no pending items');
            this._autoPauseIdleRuns();
            return;
        }
        const starts = this._laneStarts(force);
        if (starts.length === 0) {
            logQueue('sendNext: every lane with pending items is sending, paused, waiting for a session or being edited');
            return;
        }
        logQueue(`sendNext: starting ${starts.map(i => `${i.id} (run ${laneOf(i)})`).join(', ')}`);
        await Promise.all(starts.map((item) => this.sendItem(item)));
    }

    /** Auto-Pause per run: a sending run with Auto-Pause whose items are all done (none pending, sending or interrupted) pauses. */
    private _autoPauseIdleRuns(): void {
        const runs = new Set(this._items.map((i) => itemRun(i)));
        for (const run of runs) {
            const settings = this._settingsOf(run);
            const own = this._items.filter((i) => itemRun(i) === run);
            // A held process item (04_cex4) goes on by itself once its hold is over: its run is not idle.
            if (own.some((i) => i.status === 'pending' || i.status === 'sending' || i.status === 'interrupted' || (i.status === 'todo-blocked' && !!i.processHold))) { continue; }
            if (shouldAutoPauseOnEmpty(settings.autoSend, 0, settings.autoPause)) {
                const first = own[0];
                this._pauseRunOf(first, 'its lane is empty (Auto-Pause)');
            }
        }
    }

    /** Resume the paused sending items of the runs that send (of `run` only when given): auto-send just came on. */
    private _resumePausedLanes(run?: string): void {
        for (const item of this._items) {
            if (!this._isPausedAtGate(item)) { continue; }
            if (!this._autoSendFor(item) || (run !== undefined && itemRun(item) !== normalizeRun(run))) { continue; }
            logQueue(`Resuming paused item ${item.id} of run ${itemRun(item)}`);
            void this._resumePausedSendingItem(item);
        }
    }

    /** The queue always runs one lane per run (vscimpb60a): kept for callers reading it. */
    get queuePerRun(): boolean { return true; }

    /** The runs whose auto-send is off. */
    get heldRuns(): readonly string[] { return this._pausedRuns(); }

    /** Pause or resume one run (its auto-send). Returns whether it changed. */
    setRunHeld(run: string, held: boolean, source: string): boolean {
        const name = normalizeRun(run);
        if (this._settingsOf(name).autoSend === !held) { return false; }
        this.setRunAutoSend(name, !held, source);
        return true;
    }

    /** The lanes as the queue editor shows them. */
    laneSummaries(runs: readonly string[]): LaneSummary[] {
        return laneSummaries(this._items, runs, this._laneOptions());
    }

    // ----- sending -----------------------------------------------------------

    /**
     * The one gate every completion path asks before starting the next item:
     * is the queue still running, and did this item ask to stop after itself?
     *
     * Call it at each point where an item reaches `'sent'` and advance only
     * when it returns true. `sendNext()` deliberately does **not** check
     * auto-send itself — the explicit escape hatches (health-check resume,
     * per-item "retry now", "retry all errors") rely on being able to kick a
     * paused queue. That makes checking it here mandatory rather than
     * optional, which is why the check lives in one method instead of being
     * re-written at six call sites.
     */
    private _shouldAdvanceQueueAfter(item: QueuedPrompt): boolean {
        const decision = decideAdvanceAfterCompletion(item.pauseAfter, this._autoSendFor(item));
        if (decision.disableAutoSend) { this._pauseRunOf(item, `"pause after this" on ${item.id}`); }
        if (!decision.advance) {
            logQueue(
                `Queue held after item ${item.id} — `
                + (item.pauseAfter ? '"pause after this" is set' : 'auto-send is off'),
            );
        }
        return decision.advance;
    }

    private async delaySendNext(): Promise<void> {
        // No guard here: sendNext() has its own guard against concurrent sending.
        await new Promise(r => setTimeout(r, this._autoSendDelayMs));
        await this.sendNext();
    }

    /**
     * Start what may start: the interrupted item of a run that sends goes
     * first (ahead of its backlog); else every free lane of a run that sends
     * takes its next item. `force`: runs started even while paused — the
     * explicit escape hatches (health-check resume of a parked item, retry now).
     */
    async sendNext(force?: ReadonlySet<string>): Promise<void> {
        this._releaseResolvedDecisionItems();
        if (this._resumeInterruptedItem()) { return; }
        await this._sendNextInLanes(force);
    }

    // ----- process-move markers (src/utils/processMoveMarker.ts) ------------

    private _processMoveHandler?: (marker: QueuedPrompt) => Promise<{ ok: true } | { ok: false; error: string }>;
    private _gateJudgeHook?: (marker: QueuedPrompt) => Promise<boolean>;

    /**
     * Install the judge (03_cex6, services/gateJudgeLive.ts): asked when a marker would move, it queues a judge item
     * into the marker's Proceed run (before the marker) and answers true when it did — the marker then waits for it.
     */
    setGateJudgeHook(hook: ((marker: QueuedPrompt) => Promise<boolean>) | undefined): () => void {
        this._gateJudgeHook = hook;
        return () => { if (this._gateJudgeHook === hook) { this._gateJudgeHook = undefined; } };
    }

    /** Let the open process-move marker `id` act now (its judge has finished): it moves, waits or is held as the queue would. */
    async reachMarker(id: string): Promise<void> {
        const marker = this._items.find((i) => i.id === id);
        if (!marker?.processMove || marker.status === 'sent' || marker.status === 'sending') { return; }
        await this._runControlItem(marker);
    }

    /** Install what a process-move marker does when it moves (processActionService: the process state store). */
    setProcessMoveHandler(handler: (marker: QueuedPrompt) => Promise<{ ok: true } | { ok: false; error: string }>): void {
        this._processMoveHandler = handler;
    }

    /** The open Proceed run of `quest` (its `level`, its run `run` and its todo process `todo` when given). */
    stepRunProgress(quest: string, level?: number, run?: string, todo?: TodoProcessScope): StepRunProgress | undefined {
        return stepRunProgress(this._items, quest, level, run, todo);
    }

    /** Remove the open process-move markers of `quest` (Skip, Back, a state set by hand; of one todo's process with `todo`). Answers how many. */
    dropProcessMoveMarkers(quest: string, why: string, run?: string, todo?: TodoProcessScope): number {
        const ids = new Set(openMarkerIds(this._items, quest, run, todo));
        if (ids.size === 0) { return 0; }
        emitNotifications(this._items.filter((i) => ids.has(i.id)).map((i) => queueItemDraft('itemDeleted', i, { kind: 'extension', label: why })));
        this._items = this._items.filter((i) => !ids.has(i.id));
        logQueue(`Process-move marker(s) of ${quest} removed (${why}): ${[...ids].join(', ')}`);
        this.persist();
        this._onDidChange.fire();
        return ids.size;
    }

    // ----- control items (src/utils/queueControlItems.ts, vscimpb187) ---------

    private _controlHost?: QueueControlHost;
    /** Per run: who paused or interrupted it (`paused by <quest>/<run>`), shown in RUNS until its auto-send comes back on. */
    private readonly _controlNotes = new Map<string, string>();
    /** The silence this window keeps (services/workspaceSilence.ts), while it is on. */
    private _silence?: WorkspaceSilence;
    /** The control items being carried out now, each with the token of its carrying-out (vscimpb188). */
    private readonly _controlTokens = new Map<string, number>();
    private _controlTokenSeq = 0;
    /** Waits asleep until their next look (wakeControlWaits ends the sleep early). */
    private readonly _controlSleepers = new Set<() => void>();
    /** `wait-user` items whose checkpoint the user passed (Continue). */
    private readonly _checkpointsPassed = new Set<string>();

    /** Install what control items need beyond this queue: the other windows, the notifications, the silence file (extension.ts). */
    setControlHost(host: QueueControlHost): void {
        this._controlHost = host;
        // A window opened while the workspace is silenced keeps the silence too.
        this._resumeSilenceAtStart();
        // A window reloaded in a reload round goes on where it left off (reloadready1).
        if (!this._reloadResumeDone) { this._resumeReloadRoundAtStart(); }
    }

    /** Who paused or interrupted each run by a control item (RUNS reads it). */
    get controlNotes(): Readonly<Record<string, string>> {
        return Object.fromEntries(this._controlNotes);
    }

    /** The silence this window keeps, if the workspace is silenced. */
    get silence(): WorkspaceSilence | undefined {
        return this._silence;
    }

    /**
     * The queue reached a control item: when its kind's rule lets it run
     * (controlVerdict), it runs — the process move through the installed
     * handler, every other kind here — and becomes `sent` with its one-line
     * result (`answerText`), or `error` with the reason. Waiting, it stays
     * pending and so does its lane; held (an earlier item failed), it is an
     * error item, resettable.
     */
    private async _runControlItem(item: QueuedPrompt): Promise<void> {
        const control = controlOf(item);
        if (!control) { return; }
        const verdict = controlVerdict(this._items, item);
        if (verdict.verdict === 'wait') {
            if (item.controlWait !== verdict.on) { item.controlWait = verdict.on; this._onDidChange.fire(); }
            logQueue(`Control item ${item.id} (${control.kind}): waiting — ${verdict.on}`);
            return;
        }
        item.controlWait = undefined;
        if (verdict.verdict === 'held') {
            item.status = 'error';
            item.error = control.kind === 'process-move' ? PROCESS_MARKER_HELD_ERROR : `held: ${verdict.on}`;
            logQueue(`Control item ${item.id} (${control.kind}): held — ${verdict.on}`);
            // A silence that cannot be lifted by its item: the user is told it is still on (decision 3).
            if (control.kind === 'unsilence' && this._silence) {
                void this._controlHost?.notify({
                    title: 'The workspace is still silenced',
                    message: `The item that lifts the silence (${item.id}) did not run: ${verdict.on}. Lift it with Lift silence in the Prompt Queue or RUNS once the tree is in order.`,
                    channel: 'auto', urgency: 'warning',
                });
            }
            this.persist();
            this._onDidChange.fire();
            if (this._shouldAdvanceQueueAfter(item)) { void this.sendNext(); }
            return;
        }
        if (control.kind === 'process-move' && this._gateJudgeHook) {
            // An agent-decided gate's run has ended: its judge goes first, and the marker waits for it.
            let judged = false;
            try { judged = await this._gateJudgeHook(item); } catch (err) { logQueueError(`the judge of marker ${item.id}`, err); }
            if (judged) {
                logQueue(`Process-move marker ${item.id}: a judge item is queued before it`);
                this.persist();
                this._onDidChange.fire();
                if (this._shouldAdvanceQueueAfter(item)) { void this.sendNext(); }
                return;
            }
        }
        if (control.kind === 'process-move') {
            const result = this._processMoveHandler
                ? await this._processMoveHandler(item)
                : { ok: false as const, error: 'the process state is not ready' };
            if (result.ok) {
                item.status = 'sent';
                item.sentAt = new Date().toISOString();
                item.error = undefined;
                logQueue(`Process-move marker ${item.id}: ${item.originalText}`);
            } else {
                item.status = 'error';
                item.error = `the process could not move: ${result.error}`;
                logQueue(`Process-move marker ${item.id}: ${item.error}`);
            }
        } else {
            await this._carryOutControlItem(item, control);
            return;
        }
        this.persist();
        this._onDidChange.fire();
        if (this._shouldAdvanceQueueAfter(item)) { void this.sendNext(); }
    }

    /**
     * Carry out a control item of any kind but the process move: `sending`
     * while it acts or waits, then `sent` with its result or `error` — unless
     * its status was changed by hand meanwhile (abandoned: that status stays).
     * Its lane goes on through the one completion gate.
     */
    private async _carryOutControlItem(item: QueuedPrompt, control: QueueControl): Promise<void> {
        item.status = 'sending';
        this.persist();
        this._onDidChange.fire();
        // One carrying-out per token: a status changed by hand (or the item removed) abandons it, and a later
        // run of the same item does not take over an older wait (vscimpb188).
        const token = ++this._controlTokenSeq;
        this._controlTokens.set(item.id, token);
        // A fresh run starts a fresh report; a run carried over a reload keeps what it recorded (ctrlstuck1).
        if (!item.controlRequests?.length) { item.controlReport = undefined; }
        let outcome: { ok: true; result: string } | { ok: false; error: string };
        try {
            // Requests it sent before this window's reload: some taken already, so it waits for them, not sends again.
            // Awaited only when there are some: a control item acts in the tick its lane reached it (a silence before auto-pause).
            const carried = item.controlRequests?.length ? await this._carriedOverRequests(item, control, token) : undefined;
            outcome = { ok: true, result: carried ?? await this._carryOutControl(item, control, token) };
        } catch (err) {
            outcome = { ok: false, error: err instanceof Error ? err.message : String(err) };
        } finally {
            if (this._controlTokens.get(item.id) === token) { this._controlTokens.delete(item.id); }
        }
        const liveItem = this._items.find((i) => i.id === item.id);
        if (!liveItem || liveItem.status !== 'sending') {
            // Abandoned: the status the user set stays; a wait-time starts afresh when it runs again.
            if (liveItem) { liveItem.controlWait = undefined; liveItem.controlUntil = undefined; liveItem.controlOpenedAt = undefined; liveItem.controlRequests = undefined; }
            // Ended from outside as done (its silence lifted by hand, ctrlstuck1): its lane goes on.
            if (liveItem?.status === 'sent') {
                logQueue(`Control item ${item.id} (${control.kind}): ended — ${liveItem.answerText ?? 'done'}`);
                this.persist();
                this._onDidChange.fire();
                if (this._shouldAdvanceQueueAfter(liveItem)) { void this.sendNext(); }
                return;
            }
            // A barrier item removed (or failed by hand) left its barrier: its file goes; held, it keeps it (barrierheal1).
            if (!liveItem) { this._leaveBarrier(item, 'removed'); } else if (liveItem.status === 'error') { this._leaveBarrier(liveItem, 'error'); }
            logQueue(`Control item ${item.id} (${control.kind}): abandoned — its status was changed by hand or it was removed`);
            return;
        }
        if (outcome.ok) {
            liveItem.status = 'sent';
            liveItem.sentAt = new Date().toISOString();
            liveItem.error = undefined;
            liveItem.answerText = outcome.result;
            logQueue(`Control item ${item.id} (${control.kind}): ${outcome.result}`);
        } else {
            liveItem.status = 'error';
            liveItem.error = outcome.error;
            logQueue(`Control item ${item.id} (${control.kind}): ${outcome.error}`);
            // A failed barrier item left its barrier; run again, it reaches it afresh.
            this._leaveBarrier(liveItem, 'error');
            liveItem.controlReachedAt = undefined;
        }
        liveItem.controlWait = undefined;
        liveItem.controlRequests = undefined;
        this.persist();
        this._onDidChange.fire();
        if (this._shouldAdvanceQueueAfter(liveItem)) { void this.sendNext(); }
    }

    /**
     * A control item run again with requests it sent before (this window was reloaded while it waited): none taken
     * yet, they are withdrawn and it sends afresh (undefined); some taken, it waits for all of them and answers
     * without sending again.
     */
    private async _carriedOverRequests(item: QueuedPrompt, control: QueueControl, token: number): Promise<string | undefined> {
        const prior = item.controlRequests ?? [];
        const host = this._controlHost;
        if (!prior.length || !host) { item.controlRequests = undefined; return undefined; }
        if (prior.every((r) => !r.reply && host.requestPending(r))) {
            for (const r of prior) { host.withdrawRequest(r); }
            item.controlRequests = undefined;
            return undefined;
        }
        // The replies read before the reload count (ctrlstuck1); a request taken whose reply is gone is unknown after a
        // bounded wait — at once for a silence whose silence is in force, an unsilence whose silence is gone.
        const effectDone = control.kind === 'silence' ? () => readWorkspaceSilence()?.itemId === item.id
            : control.kind === 'unsilence' ? () => readWorkspaceSilence() === undefined : undefined;
        const replies = await this._awaitReplies(item, token, prior, { carried: true, ...(effectDone ? { effectDone } : {}) });
        const what = control.kind === 'silence' ? 'silenced the workspace' : control.kind === 'unsilence' ? 'lifted the silence' : controlText(control);
        return `${what}: sent before this window was reloaded${PromptQueueManager._confirmed(replies)}`;
    }

    /** Who a control item acts as: `<quest>/<run>`. */
    private _controlBy(item: QueuedPrompt): string {
        return `${this.activeQuestId() || 'default'}/${itemRun(item)}`;
    }

    /** A control item as the source of what it does (pausesrc1): `control item <id> in <quest>/<run>`, and who queued it. */
    private _controlSource(item: QueuedPrompt): string {
        const queued = item.queuedByItem ? `, queued by item ${item.queuedByItem}` : item.queuedBy ? `, queued by ${item.queuedBy.quest}/${item.queuedBy.run}` : '';
        return `control item ${item.id} in ${this._controlBy(item)}${queued}`;
    }

    /** Carry out a control item's kind (not the process move); answers its one-line result, throws its error. */
    private async _carryOutControl(item: QueuedPrompt, control: QueueControl, token: number): Promise<string> {
        const by = this._controlBy(item);
        switch (control.kind) {
            case 'run-start':
            case 'run-pause':
            case 'run-resume':
            case 'run-interrupt': {
                const action = control.kind === 'run-start' ? 'start' : control.kind === 'run-pause' ? 'pause' : control.kind === 'run-resume' ? 'resume' : 'interrupt';
                const targets = this._runControlTargets(item, control);
                const sent: RequestHandle[] = [];
                for (const t of targets) {
                    if (t.window === '') { this.applyRunControl(action, t.run, { hard: !!control.hard, by, source: `run control ${action} by ${this._controlSource(item)}` }); continue; }
                    const request = this._controlHost?.requestRunControl(t.window, action, t.run, { hard: !!control.hard, by });
                    if (!request) {
                        for (const r of sent) { this._controlHost?.withdrawRequest(r); }
                        throw new Error(`the request to the window of ${t.quest ?? t.window} could not be written`);
                    }
                    sent.push(request);
                }
                // The other windows' replies (vscimpb214): the item answers what they did, not that a file was written.
                const replies = await this._awaitReplies(item, token, sent);
                const where = control.run === ALL_RUNS
                    ? `${targets.length} run(s) in ${new Set(targets.map((t) => t.window)).size} window(s)`
                    : `run ${control.run}${control.quest ? ` of ${control.quest}` : ''}`;
                if (action === 'interrupt') { await this._waitUntilHeld(item, targets, !!control.hard, token); }
                return `${action === 'start' ? 'started' : action === 'pause' ? 'paused' : action === 'resume' ? 'resumed' : 'interrupted'} ${where}${PromptQueueManager._confirmed(replies)}`;
            }
            case 'silence': {
                const { told } = this.startSilence({ run: itemRun(item), itemId: item.id, hard: !!control.hard });
                const replies = await this._awaitReplies(item, token, told);
                const targets = this._runControlTargets(item, { kind: 'run-interrupt', run: ALL_RUNS });
                await this._waitUntilHeld(item, targets, !!control.hard, token);
                return `silenced the workspace: ${targets.length} run(s) held in ${told.length + 1} window(s)${PromptQueueManager._confirmed(replies)}`;
            }
            case 'unsilence': {
                const told = this._controlHost?.publishSilence(undefined) ?? [];
                const restored = this.liftSilence({ by: `by control item ${item.id}` });
                const replies = await this._awaitReplies(item, token, told);
                return `lifted the silence (${told.length + 1} window(s); here ${restored.runs} run(s) resumed, ${restored.staged} item(s) released)${PromptQueueManager._confirmed(replies)}`;
            }
            case 'notify': {
                if (!this._controlHost) { throw new Error('notifications are not available here'); }
                const before = itemBefore(this._items, item);
                const ctx = {
                    quest: this.activeQuestId() || 'default',
                    run: itemRun(item),
                    itemTitle: before ? (before.originalText ?? '').split('\n')[0].trim() : '',
                    itemOutcome: !before ? '' : before.status === 'error' ? `error: ${before.error ?? 'unknown'}` : before.status === 'sent' ? 'done' : before.status,
                    ...this._lastTodoOf(before),
                };
                const message = renderNotifyText(control.text ?? '', ctx);
                const title = control.title ? renderNotifyText(control.title, ctx) : undefined;
                const channel = control.channel ?? 'auto';
                await this._controlHost.notify({ message, ...(title ? { title } : {}), channel, urgency: control.urgency ?? 'info' });
                return `notified (${channel}): ${message.split('\n')[0].slice(0, 80)}`;
            }
            // The waiting kinds (vscimpb188): the lane waits, holding no model turn.
            case 'wait-todo': return this._waitForTodo(item, control, token);
            case 'wait-run': return this._waitForRun(item, control, token);
            case 'barrier': return this._passBarrier(item, control, token);
            case 'wait-time': return this._waitForTime(item, control, token);
            case 'wait-user': return this._waitForUser(item, control, token);
            // Notify and Wait for notifications (08_cex8): the machine's notification store.
            case 'notify-names': return this._notifyNames(item, control);
            case 'wait-notifications': return this._waitForNotifications(item, control, token);
            // The manual way's phase hold (08_cex11): released by phaseHoldVerdict, read from the todo files.
            case 'phase-hold': return this._waitPhaseHold(item, control, token);
            // The acting kinds (vscimpb188).
            case 'heartbeat': return this._heartbeatNow();
            case 'set-variable':
            case 'set-aspect':
            case 'night-mode':
            case 'proceed':
            case 'send-to-quest':
                return this._act(item, control, token);
            default:
                throw new Error(`a ${control.kind} item has no handler`);
        }
    }

    /** How long a request may wait for its reply before the item says it was not taken (tests shorten it). */
    private _replyLateMs = REQUEST_TAKE_LIMIT_MS;

    /** How long a request carried over a reload waits for a reply that may be gone before it counts as unknown (tests shorten it). */
    private _carriedReplyMs = 60_000;

    /** Who a request went to, for the item's wait and error: `the window of <quest>` or `window <id>`. */
    private static _requestLabel(request: RequestHandle): string {
        return controlRequestLabel(request.to);
    }

    /**
     * ` (its window confirmed)` / ` (N windows confirmed)` after an item's answer, with the unknown ones
     * ` (9 windows confirmed, 2 unknown (reload))`; nothing when nothing was sent. An unknown answer is a reply marked
     * `data.unknown` by {@link _awaitReplies}.
     */
    private static _confirmed(replies: readonly RequestReply[]): string {
        const unknown = replies.filter((r) => r.data?.unknown);
        const known = replies.filter((r) => !r.data?.unknown);
        return confirmationText(new Set(known.map((r) => r.window)).size, unknown.length, unknown.some((r) => r.data?.unknown === 'reload'));
    }

    /**
     * The rows of a control item's body (ctrlstuck1): each window it asked and how far it got — confirmed, refused,
     * unknown, withdrawn, not taken yet, taken and waiting for its answer. Undefined when it asked none.
     */
    controlProgressOf(id: string): ControlProgressRow[] | undefined {
        const item = this.getById(id);
        const host = this._controlHost;
        if (!item || (!item.controlRequests?.length && !item.controlReport?.length)) { return undefined; }
        return controlProgressRows(item.controlRequests ?? [], item.controlReport, (r) => !!host?.requestPending(r as RequestHandle));
    }

    /**
     * What a sending control item has done so far, for the confirmation before it is removed (ctrlstuck1): the
     * windows that confirmed and those still open, and for a silence whether it is in force. Undefined: not a sending
     * control item.
     */
    controlRemovalNote(id: string): string | undefined {
        const item = this.getById(id);
        if (!item || item.status !== 'sending' || !isControlItem(item)) { return undefined; }
        const rows = this.controlProgressOf(id) ?? [];
        const confirmed = rows.filter((r) => r.state === 'confirmed').length;
        const open = rows.filter((r) => r.state === 'untaken' || r.state === 'waiting').length;
        const kind = item.control?.kind;
        const silence = readWorkspaceSilence();
        const parts = [
            rows.length ? `${confirmed} of ${rows.length} window(s) confirmed${open ? `; the ${open} unanswered request(s) are withdrawn` : ''}.` : '',
            kind === 'silence' && silence?.itemId === id ? `The workspace is silenced (since ${silence.since}); removing the item does not lift it: use Lift silence.` : '',
            kind === 'unsilence' && silence ? 'The silence is still in force.' : '',
        ].filter(Boolean);
        return parts.join(' ') || 'It has not acted on another window yet.';
    }

    /**
     * Wait for the other windows' replies to `requests` (vscimpb214): `waiting
     * for the window of <quest> to confirm`, after {@link REQUEST_TAKE_LIMIT_MS}
     * `... to take the request` while the file still waits (decision 2: the item
     * waits on). A refusal is the item's error. Stopped or removed, the item
     * withdraws the requests not answered, so none acts later by surprise.
     */
    private async _awaitReplies(item: QueuedPrompt, token: number, requests: readonly RequestHandle[], opts: { carried?: boolean; effectDone?: () => boolean } = {}): Promise<RequestReply[]> {
        const host = this._controlHost;
        if (!host || !requests.length) { return []; }
        const replies = new Map<string, RequestReply>();
        const unknown = new Map<string, 'reload' | 'expired'>();
        const started = Date.now();
        // Kept on the item over a reload of this window (persisted), until answered or withdrawn.
        const keep = (live: QueuedPrompt | undefined, list: ControlRequest[] | undefined): void => {
            if (!live) { return; }
            live.controlRequests = list && list.length ? list : undefined;
            this.persist();
        };
        const own = this._items.find((i) => i.id === item.id);
        const entries: ControlRequest[] = requests.map((r) => own?.controlRequests?.find((x) => x.id === r.id) ?? { ...r });
        keep(own, [...(own?.controlRequests ?? []).filter((r) => !requests.some((x) => x.id === r.id)), ...entries]);
        // The replies read before a reload of this window count (ctrlstuck1): the reply file is removed once read.
        for (const e of entries) { if (e.reply?.ok) { replies.set(e.id, { ...e.reply }); } }
        // Each reply is recorded on its request at once, so a reload meanwhile keeps it.
        const record = (r: RequestHandle, reply: RequestReply): void => {
            const live = this._items.find((i) => i.id === item.id);
            const e = live?.controlRequests?.find((x) => x.id === r.id);
            if (e) {
                e.reply = { ok: reply.ok, window: reply.window, ...(reply.quest ? { quest: reply.quest } : {}), at: reply.at || new Date().toISOString() };
                this.persist();
                this._onDidChange.fire();
            }
        };
        const names = (rs: readonly RequestHandle[]): string => namesWithMore(rs.map((r) => PromptQueueManager._requestLabel(r)));
        let finished = false;
        try {
            await this._controlWaitLoop(item, token, () => {
                for (const r of requests) {
                    if (replies.has(r.id) || unknown.has(r.id)) { continue; }
                    const reply = host.replyOf(r);
                    if (reply) {
                        record(r, reply);
                        if (!reply.ok) { throw new Error(`${PromptQueueManager._requestLabel(r)}: ${reply.error ?? 'refused'}`); }
                        replies.set(r.id, reply);
                        continue;
                    }
                    // Taken, and its reply cannot appear any more: too old (the reply sweep), or carried over a reload
                    // whose reply is gone — after a bounded wait, or at once when the state file shows it acted.
                    if (host.requestPending(r)) { continue; }
                    if (Date.now() - r.sentAt >= REPLY_KEEP_MS) { unknown.set(r.id, 'expired'); continue; }
                    if (opts.carried && (opts.effectDone?.() || Date.now() - started >= this._carriedReplyMs)) { unknown.set(r.id, 'reload'); }
                }
                const left = requests.filter((r) => !replies.has(r.id) && !unknown.has(r.id));
                if (!left.length) { return { done: '' }; }
                const late = left.filter((r) => Date.now() - r.sentAt >= this._replyLateMs);
                const untaken = late.filter((r) => host.requestPending(r));
                if (untaken.length) { return { wait: `waiting for ${names(untaken)} to take the request` }; }
                return { wait: late.length ? `waiting for ${names(late)} to answer` : `waiting for ${names(left)} to confirm` };
            });
            finished = true;
            return requests.map((r) => replies.get(r.id) ?? { ok: true, window: r.to, at: '', data: { unknown: unknown.get(r.id) ?? 'reload' } });
        } finally {
            if (!finished) { for (const r of requests) { if (!replies.has(r.id) && !unknown.has(r.id)) { host.withdrawRequest(r); } } }
            const live = this._items.find((i) => i.id === item.id);
            // How each request ended, for the item's body (ctrlstuck1).
            if (live) {
                const ended = requests.map((r): ControlReportEntry => {
                    const e = live.controlRequests?.find((x) => x.id === r.id);
                    const reply = replies.get(r.id) ?? (e?.reply ? { ...e.reply } : undefined);
                    if (reply) { return { to: r.to, state: reply.ok ? 'confirmed' : 'refused', window: reply.window, ...(reply.at ? { at: reply.at } : {}) }; }
                    return { to: r.to, state: unknown.has(r.id) ? 'unknown' : 'withdrawn' };
                });
                live.controlReport = [...(live.controlReport ?? []), ...ended];
            }
            keep(live, live?.controlRequests?.filter((r) => !requests.some((x) => x.id === r.id)));
        }
    }

    /** The todo the item ran (its last one): id, title, status as the todo file has it now. */
    private _lastTodoOf(item: QueuedPrompt | undefined): { todoId?: string; todoTitle?: string; todoStatus?: string } {
        if (!item) { return {}; }
        const id = item.walkedTodos?.[item.walkedTodos.length - 1] ?? item.todoClaim?.todoId ?? (item.todoIdPattern && !item.todoIdPattern.includes('*') && !item.todoIdPattern.includes(',') ? item.todoIdPattern : undefined);
        if (!id) { return {}; }
        const quest = item.todoClaim?.questId ?? this.activeQuestId();
        let todo: { title?: string; status?: string } | undefined;
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { findTodoById } = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
            todo = quest ? findTodoById(quest, id) : undefined;
        } catch { todo = undefined; }
        return { todoId: id, ...(todo?.title ? { todoTitle: todo.title } : {}), ...(todo?.status ? { todoStatus: todo.status } : {}) };
    }

    /**
     * The runs a run control item acts on: `{window: ''}` for this window's;
     * `run: '*'` every run of this window but the item's own and every run of
     * every other open window of this machine; a `quest` other than this
     * window's: that quest's open window (the run must be one of its runs).
     */
    private _runControlTargets(item: QueuedPrompt, control: QueueControl): Array<{ window: string; run: string; quest?: string }> {
        const own = itemRun(item);
        const ownQuest = this.activeQuestId() || 'default';
        if (control.run === ALL_RUNS) {
            const here = this._knownRuns().filter((r) => r !== own).map((run) => ({ window: '', run }));
            const there = (this._controlHost?.windows() ?? []).flatMap((w) => w.runs.map((r) => ({ window: w.windowId, run: r.run, quest: w.quest })));
            return [...here, ...there];
        }
        const run = normalizeRun(control.run ?? DEFAULT_RUN);
        if (!control.quest || control.quest === ownQuest) {
            if (!this._knownRuns().includes(run)) { throw new Error(`this window has no run "${run}"; its runs: ${this._knownRuns().join(', ')}`); }
            return [{ window: '', run }];
        }
        const windows = (this._controlHost?.windows() ?? []).filter((w) => w.quest === control.quest);
        if (!windows.length) { throw new Error(`no open window of quest "${control.quest}" on this machine`); }
        const holding = windows.filter((w) => w.runs.some((r) => r.run === run));
        if (!holding.length) { throw new Error(`the window of "${control.quest}" has no run "${run}"; its runs: ${[...new Set(windows.flatMap((w) => w.runs.map((r) => r.run)))].join(', ') || '(none)'}`); }
        return holding.map((w) => ({ window: w.windowId, run, quest: control.quest }));
    }

    /** The runs this window's queue knows: its quest's process runs and every run an item names. */
    knownRuns(): string[] { return this._knownRuns(); }

    private _knownRuns(): string[] {
        const runs = new Set<string>([DEFAULT_RUN]);
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { ProcessStateStore } = require('./processStateStore') as typeof import('./processStateStore');
            for (const r of ProcessStateStore.instance?.runs() ?? []) { runs.add(normalizeRun(r.run)); }
        } catch { /* no process store */ }
        for (const i of this._items) { if (!isChatStatus(i.status)) { runs.add(itemRun(i)); } }
        return [...runs];
    }

    /**
     * Wait until every target run holds (decision 1 of vscimpb187): no turn of
     * it out but at a hold point — this window's from its items, another
     * window's from its state file (RunActivity.busy). The item shows `waiting
     * for N runs to hold`; after {@link HOLD_WAIT_ASK_MS} the user is asked:
     * stop them now (hard), or wait on.
     */
    private async _waitUntilHeld(item: QueuedPrompt, targets: ReadonlyArray<{ window: string; run: string; quest?: string }>, hard: boolean, token: number): Promise<void> {
        let askAt = Date.now() + HOLD_WAIT_ASK_MS;
        for (;;) {
            this._liveControlItem(item.id, token);
            const remote = this._controlHost?.windows() ?? [];
            const states: HoldTarget[] = targets.map((t) => ({
                window: t.window,
                run: t.run,
                busy: t.window === ''
                    ? runBusy(t.run, this._items.filter((i) => i.id !== item.id) as never)
                    : !!remote.find((w) => w.windowId === t.window)?.runs.find((r) => r.run === t.run)?.busy,
            }));
            const left = notYetHeld(states);
            if (!left.length) { return; }
            const wait = `waiting for ${left.length} run(s) to hold: ${left.map((t) => (t.window ? `${t.run} (${targets.find((x) => x.window === t.window)?.quest ?? t.window})` : t.run)).join(', ')}`;
            if (item.controlWait !== wait) { item.controlWait = wait; this._onDidChange.fire(); }
            if (!hard && Date.now() >= askAt) {
                const choice = await (this._controlHost?.holdTimeout(item.id, left) ?? Promise.resolve('wait' as const));
                if (choice === 'hard') {
                    const by = this._controlBy(item);
                    for (const t of left) {
                        if (t.window === '') { this.applyRunControl('interrupt', t.run, { hard: true, by }); }
                        // Its reply is not waited for: the hold wait sees the interrupt take effect (old replies are cleared).
                        else { this._controlHost?.requestRunControl(t.window, 'interrupt', t.run, { hard: true, by }); }
                    }
                }
                askAt = Date.now() + HOLD_WAIT_ASK_MS;
            }
            await this._controlSleep(this._controlPollMs);
        }
    }

    /** How often a waiting control item looks again (tests shorten it); wakeControlWaits looks at once. */
    private _controlPollMs = 2_000;

    /**
     * The live item of a control item being carried out under `token`; throws
     * ControlWaitAbandoned when its status was changed by hand, it was removed,
     * or a later carrying-out took over.
     */
    private _liveControlItem(id: string, token: number): QueuedPrompt {
        const live = this._items.find((i) => i.id === id);
        if (!live || live.status !== 'sending' || this._controlTokens.get(id) !== token) { throw new ControlWaitAbandoned(id); }
        return live;
    }

    /** Sleep `ms`, or until wakeControlWaits. */
    private _controlSleep(ms: number): Promise<void> {
        return new Promise((resolve) => {
            const done = (): void => { clearTimeout(timer); this._controlSleepers.delete(done); resolve(); };
            const timer = setTimeout(done, Math.max(0, ms));
            this._controlSleepers.add(done);
        });
    }

    /**
     * Every waiting control item looks again now — what it waits for may have
     * happened (a todo file changed, another window's state, a checkpoint
     * passed). They look every few seconds anyway.
     */
    wakeControlWaits(): void {
        for (const wake of [...this._controlSleepers]) { wake(); }
    }

    /**
     * A waiting kind's loop (vscimpb188): `look` answers the result once what
     * it waits for happened, else what it waits for (`WAITING FOR TODO …`, shown
     * on the item, in RUNS and tomAi_getQuestWindowStatus) and how long to
     * sleep at most. It holds no model turn; it ends when the status is changed
     * by hand (ControlWaitAbandoned).
     */
    private async _controlWaitLoop(item: QueuedPrompt, token: number, look: (live: QueuedPrompt) => { done: string } | { wait: string; sleepMs?: number }): Promise<string> {
        for (;;) {
            const live = this._liveControlItem(item.id, token);
            const r = look(live);
            if ('done' in r) { return r.done; }
            if (live.controlWait !== r.wait) { live.controlWait = r.wait; this._onDidChange.fire(); }
            await this._controlSleep(Math.min(this._controlPollMs, r.sleepMs ?? this._controlPollMs));
        }
    }

    /** `wait-todo`: until the todo (any quest) is completed or cancelled; an unknown todo is an error. */
    private _waitForTodo(item: QueuedPrompt, control: QueueControl, token: number): Promise<string> {
        const ref = todoRef(control.todo ?? '', this.activeQuestId() || 'default');
        return this._controlWaitLoop(item, token, () => {
            let todo: { status?: string } | undefined;
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { findTodoById } = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
            try { todo = findTodoById(ref.quest, ref.id); } catch { todo = undefined; }
            if (!todo) { throw new Error(`no todo ${ref.quest}/${ref.id}`); }
            const status = todo.status ?? 'not-started';
            if (TODO_FINISHED_STATUSES.includes(status)) { return { done: `todo ${ref.quest}/${ref.id} is ${status}` }; }
            return { wait: `WAITING FOR TODO ${ref.quest}/${ref.id} (${status})` };
        });
    }

    /** `wait-run`: until a run (this window or another) is idle, or until an item of this window is sent. */
    private _waitForRun(item: QueuedPrompt, control: QueueControl, token: number): Promise<string> {
        const own = itemRun(item);
        if (control.item) {
            const id = control.item;
            if (id === item.id) { throw new Error('it cannot wait for itself'); }
            return this._controlWaitLoop(item, token, () => {
                const target = this._items.find((i) => i.id === id);
                if (!target) { throw new Error(`item ${id} is not in the queue`); }
                if (target.status === 'sent') { return { done: `item ${id} is sent` }; }
                return { wait: `WAITING FOR ITEM ${id} (${target.status})` };
            });
        }
        const run = normalizeRun(control.run ?? DEFAULT_RUN);
        const ownQuest = this.activeQuestId() || 'default';
        if (!control.quest || control.quest === ownQuest) {
            if (run === own) { throw new Error(`it cannot wait for its own run ${run} to be idle`); }
            if (!this._knownRuns().includes(run)) { throw new Error(`this window has no run "${run}"; its runs: ${this._knownRuns().join(', ')}`); }
            return this._controlWaitLoop(item, token, (live) => {
                // Idle: nothing of it pending, running or held — a paused run with nothing left counts too.
                const others = this._items.filter((i) => i.id !== live.id);
                const open = others.some((i) => itemRun(i) === run && RUN_OPEN_STATUSES.includes(i.status));
                if (!open) { return { done: `run ${run} is idle` }; }
                const state = runActivity(run, others as never, [], this._pausedRuns().includes(run)).state;
                return { wait: `WAITING FOR RUN ${run} (${state})` };
            });
        }
        return this._controlWaitLoop(item, token, () => {
            const windows = (this._controlHost?.windows() ?? []).filter((w) => w.quest === control.quest);
            if (!windows.length) { throw new Error(`no open window of quest "${control.quest}" on this machine`); }
            const r = windows.flatMap((w) => w.runs).find((x) => x.run === run);
            if (!r) { throw new Error(`the window of "${control.quest}" has no run "${run}"`); }
            const state = r.state ?? (r.busy ? 'running' : 'idle');
            const idle = state === 'idle' || (state === 'paused' && !r.pending);
            return idle ? { done: `run ${run} of ${control.quest} is idle` } : { wait: `WAITING FOR RUN ${run} (${control.quest}): ${state}` };
        });
    }

    /**
     * `barrier`: this lane has reached it (its file says so, with the time kept on the item); it waits until
     * every lane holding a barrier item of that name, in any open window, has reached it (and `count` lanes, when
     * given), then goes on — its file then says it went on, so a slower lane of the same rendezvous still counts it.
     * Every poll first syncs this window's barrier files (barrierheal1): a file deleted meanwhile — its own or one of
     * a lane still to come — is written again within one poll. The file stays when the wait is left for an
     * interrupt or a hold; it goes when the item leaves the barrier (`_carryOutControlItem`, `_syncBarrierFiles`).
     */
    private async _passBarrier(item: QueuedPrompt, control: QueueControl, token: number): Promise<string> {
        const name = control.name ?? '';
        const own = this._controlHost?.ownWindowId() ?? 'this-window';
        if (!item.controlReachedAt) {
            item.controlReachedAt = new Date().toISOString();
            this.persist();
        }
        const me = this._barrierParticipant(item, own, true);
        writeBarrierParticipant(name, me);
        return this._controlWaitLoop(item, token, () => {
            this._syncBarrierFiles();
            // Its own file, also without a control host: gone or no longer saying reached, it is written again.
            const mine = readBarrierParticipant(name, own, item.id);
            if (!mine || !mine.reached || mine.releasedAt) {
                logQueue(`Barrier ${name}: file of ${item.id} ${mine ? 'no longer said reached' : 'was gone'} — written again`);
                writeBarrierParticipant(name, me);
            }
            const alive = new Set([own, ...(this._controlHost?.windows() ?? []).map((w) => w.windowId)]);
            const v = barrierVerdict(readBarrierParticipants(name, alive), me, control.count, alive);
            if (!v.release) { return { wait: barrierText(name, v) }; }
            writeBarrierParticipant(name, { ...me, releasedAt: new Date().toISOString() });
            return { done: `passed barrier ${name} (${v.reached} lane(s))` };
        });
    }

    /** The file of barrier item `item` of window `own`: reached (with its time) or still to come. */
    private _barrierParticipant(item: QueuedPrompt, own: string, reached: boolean): BarrierParticipant {
        return {
            windowId: own, quest: this.activeQuestId() || 'default', run: itemRun(item), itemId: item.id, reached,
            ...(reached && item.controlReachedAt ? { reachedAt: item.controlReachedAt } : {}),
        };
    }

    /** Whether barrier item `i` is still at (or on its way to) its barrier: its file is kept. */
    private static _holdsBarrier(i: QueuedPrompt): boolean {
        return i.control?.kind === 'barrier' && !!i.control.name && i.status !== 'sent' && i.status !== 'error';
    }

    /** A barrier item left its barrier (failed, or removed): its file goes, unless it went on already. */
    private _leaveBarrier(item: QueuedPrompt, reason: 'error' | 'removed'): void {
        const name = item.control?.kind === 'barrier' ? item.control.name : undefined;
        if (!name) { return; }
        const own = this._controlHost?.ownWindowId() ?? 'this-window';
        if (readBarrierParticipant(name, own, item.id)?.releasedAt) { return; }
        removeBarrierParticipant(name, own, item.id, reason);
    }

    /**
     * The barrier files of this window's barrier items, written as the items stand (barrierheal1): `reached`
     * (with its time) for an item waiting at its barrier (`sending`, `controlReachedAt` set), not reached for one
     * still to come or held (pending, staged, ...), so the lanes there wait for it; a missing or wrong file is
     * written again. The files of items no longer here, sent by hand or failed go — those that went on stay until
     * they are old. Runs on every persist and on every poll of a waiting barrier item.
     */
    private _syncBarrierFiles(): void {
        if (!this._controlHost) { return; }
        const own = this._controlHost.ownWindowId();
        const held = new Map<string, QueuedPrompt>();
        for (const i of this._items) {
            if (PromptQueueManager._holdsBarrier(i)) { held.set(i.id, i); }
        }
        const files = held.size || this._hadBarrierFiles ? barrierFilesOf(own) : [];
        this._hadBarrierFiles = held.size > 0;
        for (const f of files) {
            if (held.has(f.itemId)) { continue; }
            const p = readBarrierParticipant(f.name, own, f.itemId);
            if (p && !p.releasedAt) { removeBarrierParticipant(f.name, own, f.itemId, 'sync'); }
        }
        for (const i of held.values()) {
            const name = i.control!.name!;
            const reached = i.status === 'sending' && !!i.controlReachedAt;
            const want = this._barrierParticipant(i, own, reached);
            const have = readBarrierParticipant(name, own, i.id);
            // A file saying it went on is never rewritten: a slower lane of that rendezvous still counts it.
            if (have?.releasedAt) { continue; }
            if (have && have.reached === want.reached && have.reachedAt === want.reachedAt) { continue; }
            if (have) {
                logQueue(`Barrier ${name}: file of ${i.id} written again (${have.reached ? 'reached' : 'not reached'} → ${reached ? 'reached' : 'not reached'})`);
            } else if (reached) {
                logQueue(`Barrier ${name}: file of ${i.id} was gone — written again (reached)`);
            }
            writeBarrierParticipant(name, want);
        }
    }
    private _hadBarrierFiles = false;

    /** `wait-time`: until its time, fixed when its lane reached it (kept over a reload). */
    private _waitForTime(item: QueuedPrompt, control: QueueControl, token: number): Promise<string> {
        if (!item.controlUntil) {
            item.controlUntil = new Date(waitTimeUntil(control, Date.now())).toISOString();
            this.persist();
        }
        const until = Date.parse(item.controlUntil);
        return this._controlWaitLoop(item, token, () => {
            const now = Date.now();
            if (now >= until) { return { done: `waited until ${new Date(until).toISOString()}` }; }
            return { wait: waitTimeText(until, now), sleepMs: until - now };
        });
    }

    /**
     * How a phase hold stands (08_cex11; set at activation from the live plan, utils/releaseTodoPlan.ts
     * `phaseHoldVerdict`): `release`, `wait` with its text, or `inconsistent` with the reason.
     */
    private _phaseHoldLook?: PhaseHoldLook;
    /** An inconsistent phase hold stopped a process item (08_cex12): the release's coordinator is told. */
    private _phaseHoldInconsistent?: PhaseHoldInconsistent;

    /** Set how a phase hold is looked at (the extension: the live plan; tests their own), and who hears of an inconsistent one. */
    setPhaseHoldLook(look: PhaseHoldLook | undefined, onInconsistent?: PhaseHoldInconsistent): void {
        this._phaseHoldLook = look;
        this._phaseHoldInconsistent = onInconsistent;
    }

    /** Bumped whenever the phase holds must read the plan again (a todo file changed, a heartbeat, a resend, the timer). */
    private _phaseHoldGeneration = 0;

    /** The generation the phase holds' plan reads are valid for (the live look keys its cache by it). */
    get phaseHoldGeneration(): number { return this._phaseHoldGeneration; }

    /**
     * Look at the phase holds again now (08_cex12): a todo file changed in any quest, the quest keeper's heartbeat, the
     * timer kind `phase-hold-recheck`. The plan is read anew; held process items and waiting phase-hold items go on
     * when it releases them.
     */
    recheckPhaseHolds(): void {
        this._phaseHoldGeneration++;
        this.wakeControlWaits();
        this.recheckHeldItems();
        if (this._items.some((i) => i.status === 'pending') && this._mayDrain()) { void this.sendNext(); }
    }

    /**
     * The user's **Proceed anyway** past a process item's phase hold (08_cex12): the hold before that phase of its
     * release phase todo is passed for this item, recorded as a hand change in the release phase todo's notes, and the
     * item goes on. Agents cannot choose it. Answers whether the item was held at a phase hold.
     */
    proceedAnywayPhaseHold(id: string): boolean {
        const item = this._items.find((i) => i.id === id);
        if (!item || item.status !== 'todo-blocked' || item.processHold?.kind !== 'phase-hold') { return false; }
        const quest = this.activeQuestId() || 'default';
        const point = this.processService.phaseHoldPoint(item, quest);
        if (!point) { return false; }
        const text = item.processHold.text;
        const progress = item.processProgress ?? { status: 'running' as const, prompts: 0, levels: [] };
        item.processProgress = { ...progress, phaseHoldPassed: [...new Set([...(progress.phaseHoldPassed ?? []), point.key])] };
        this._recordProcess(item, { kind: 'decision', text: `Proceed anyway past the phase hold before phase ${point.phase + 1} (${text})` });
        try {
            const todos = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager'); // eslint-disable-line @typescript-eslint/no-require-imports
            const old = String(todos.findTodoById(quest, point.phaseTodo)?.notes ?? '').replace(/\s+$/, '');
            const line = `${new Date().toISOString().slice(0, 10)}: hand change — Proceed anyway (by the user) past the phase hold before phase ${point.phase + 1} of ${point.phaseTodo} (item ${item.id}; ${text}).`;
            todos.updateTodo(quest, point.phaseTodo, { notes: old ? `${old}\n${line}` : line } as never);
        } catch (err) { logQueueError(`recording Proceed anyway on ${point.phaseTodo}`, err); }
        logQueue(`Item ${id}: Proceed anyway (by the user) past ${text}`);
        item.status = 'pending';
        delete item.blockedOn;
        delete item.processHold;
        this.persist();
        this._onDidChange.fire();
        this._resumeRunsAfterHolds([item], 'Proceed anyway past its phase hold');
        if (this._mayDrain()) { void this.sendNext(); }
        return true;
    }

    /** Mark (or clear) item `id` as a failed item of a release phase todo (08_cex13): the editor shows its actions. */
    setReleaseFailure(id: string, failure: QueuedPrompt['releaseFailure']): void {
        const item = this._items.find((i) => i.id === id);
        if (!item) { return; }
        if (failure) { item.releaseFailure = failure; } else { delete item.releaseFailure; }
        this._onDidChange.fire();
    }

    /**
     * **Cancel group** for a failed process item of a release phase todo (08_cex13): the member its loop runs is ended
     * (services/queuedProcessService.ts cancelRunningMember) and the item is pending again, the loop going on with the
     * next member. The caller sets the member cancelled.
     */
    cancelProcessMember(id: string): { ok: true; member: string } | { ok: false; reason: string } {
        const item = this._items.find((i) => i.id === id);
        if (!item?.process) { return { ok: false, reason: `no process item ${id}` }; }
        if (item.status === 'sending') { return { ok: false, reason: `${id} is running: stop it first` }; }
        const r = this.processService.cancelRunningMember(item, this.activeQuestId() || 'default');
        if (!r.ok) { return r; }
        clearRetryBookkeeping(item);
        item.error = undefined;
        item.warning = undefined;
        delete item.blockedOn;
        delete item.processHold;
        delete item.releaseFailure;
        item.status = 'pending';
        logQueue(`Process item ${id}: Cancel group — ${r.member} ended, the loop goes on`);
        this.persist();
        this._onDidChange.fire();
        if (this._mayDrain()) { void this.sendNext(); }
        return r;
    }

    /** Set the data a Notify item (`notify-names`) writes with its names (a cancelled member's outcome, 08_cex13). */
    setNotifyData(id: string, data: Record<string, unknown>): boolean {
        const item = this._items.find((i) => i.id === id);
        if (item?.control?.kind !== 'notify-names' || item.status === 'sent') { return false; }
        item.control = { ...item.control, data: { ...((item.control.data as Record<string, unknown> | undefined) ?? {}), ...data } };
        this.persist();
        this._onDidChange.fire();
        return true;
    }

    /** Mark item `id` done by hand with `answer` (a cancelled member's walk, 08_cex13). */
    markItemDone(id: string, answer: string): boolean {
        const item = this._items.find((i) => i.id === id);
        if (!item || item.status === 'sent') { return false; }
        if (item.status === 'sending') { return false; }
        const r = this.changeItemStatus(id, 'sent');
        if (!r.ok) { return false; }
        item.answerText = answer;
        delete item.releaseFailure;
        this.persist();
        this._onDidChange.fire();
        return true;
    }

    /** The phase-hold look and its event, for the process items' ports (services/queuedProcessLive.ts). */
    phaseHoldPorts(): { look?: PhaseHoldLook; inconsistent?: PhaseHoldInconsistent } {
        return { look: this._phaseHoldLook, inconsistent: this._phaseHoldInconsistent };
    }


    /** `phase-hold`: waits until every member of the earlier phases is completed or cancelled, in every quest. */
    private _waitPhaseHold(item: QueuedPrompt, control: QueueControl, token: number): Promise<string> {
        const quest = this.activeQuestId() || 'default';
        return this._controlWaitLoop(item, token, () => {
            if (!this._phaseHoldLook) { throw new Error('the phase hold cannot be looked at in this window'); }
            const v = this._phaseHoldLook(quest, control);
            if (v.verdict === 'inconsistent') { throw new Error(`the phase hold is inconsistent: ${v.reason}`); }
            if (v.verdict === 'release') { return { done: `phase ${(control.phase ?? 0) + 1} of ${control.phaseTodo} may start` }; }
            return { wait: `⏸ ${v.text}` };
        });
    }

    /** The machine's notification store (services/notificationStore.ts), loaded on use. */
    private _notificationStore(): import('../services/notificationStore').NotificationStore {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const store = (require('../services/notificationStore') as typeof import('../services/notificationStore')).notificationStore();
        if (!store) { throw new Error('the notification store is not set up in this window'); }
        return store;
    }

    /** `notify-names`: its names written to the notification store, by this quest and run; sent at once. */
    private _notifyNames(item: QueuedPrompt, control: QueueControl): string {
        const names = control.names ?? [];
        this._notificationStore().notify(names, `${this.activeQuestId() || 'default'}/${itemRun(item)}`, {
            ...(control.release ? { release: control.release } : {}), ...(control.data !== undefined ? { data: control.data } : {}),
        });
        return `notified ${names.join(', ')}${control.release ? ` (${control.release})` : ''}`;
    }

    /**
     * `wait-notifications`: until every name is in the notification store (a Notify of any window, before or after it
     * was reached); with `timeoutMinutes`, an error that needs attention once that long has passed since its lane
     * reached it (kept over a reload).
     */
    private _waitForNotifications(item: QueuedPrompt, control: QueueControl, token: number): Promise<string> {
        const names = control.names ?? [];
        if (!item.controlOpenedAt) {
            item.controlOpenedAt = new Date().toISOString();
            this.persist();
        }
        const opened = Date.parse(item.controlOpenedAt);
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { waitState } = require('../utils/notificationNames') as typeof import('../utils/notificationNames');
        return this._controlWaitLoop(item, token, (live) => {
            const state = waitState(this._notificationStore().entries(), names, control.release);
            if (state.done) { return { done: `notified: ${names.join(', ')}` }; }
            if (control.timeoutMinutes !== undefined) {
                const limit = opened + control.timeoutMinutes * 60_000;
                if (Date.now() >= limit) {
                    live.needsAttention = `waited ${control.timeoutMinutes} minute(s) for ${state.missing.join(', ')}`;
                    throw new Error(`timed out after ${control.timeoutMinutes} minute(s): still missing ${state.missing.join(', ')} (needs attention)`);
                }
                return { wait: state.text, sleepMs: limit - Date.now() };
            }
            return { wait: state.text };
        });
    }

    /** `wait-user`: a checkpoint — USER NOTIFICATIONS (and its channel) until the user presses Continue. */
    private async _waitForUser(item: QueuedPrompt, control: QueueControl, token: number): Promise<string> {
        const text = control.text ?? 'Continue when you are ready.';
        const info = { itemId: item.id, run: itemRun(item), text, ...(control.title ? { title: control.title } : {}), ...(control.channel ? { channel: control.channel } : {}) };
        if (!item.controlOpenedAt) {
            item.controlOpenedAt = new Date().toISOString();
            this.persist();
            this._controlHost?.checkpoint({ ...info, open: true });
        }
        const result = await this._controlWaitLoop(item, token, (live) => (this._checkpointsPassed.has(live.id)
            ? { done: 'you continued' }
            : { wait: `WAITING FOR YOU: ${text.split('\n')[0].slice(0, 80)} — Continue here or in USER NOTIFICATIONS` }));
        this._checkpointsPassed.delete(item.id);
        this._controlHost?.checkpoint({ ...info, open: false });
        return result;
    }

    /**
     * The user passed a `wait-user` checkpoint (Continue in the queue editor or
     * USER NOTIFICATIONS): its lane goes on. False when the item is no
     * checkpoint waiting here.
     */
    continueCheckpoint(itemId: string): boolean {
        const item = this._items.find((i) => i.id === itemId);
        if (!item || item.control?.kind !== 'wait-user' || item.status !== 'sending') { return false; }
        this._checkpointsPassed.add(itemId);
        this.wakeControlWaits();
        return true;
    }

    /**
     * The windows an acting kind reaches: this one (`''`), the window of
     * `quest`, or every open window (`*`, set-aspect and night-mode).
     */
    private _actTargets(control: QueueControl): Array<{ windowId: string; quest: string; runs: string[] }> {
        const ownQuest = this.activeQuestId() || 'default';
        const here = { windowId: '', quest: ownQuest, runs: this._knownRuns() };
        const others = this._controlHost?.windows() ?? [];
        if (control.quest === ALL_WINDOWS) { return [here, ...others.map((w) => ({ windowId: w.windowId, quest: w.quest, runs: w.runs.map((r) => r.run) }))]; }
        if (!control.quest || control.quest === ownQuest) { return [here]; }
        const windows = others.filter((w) => w.quest === control.quest);
        if (!windows.length) { throw new Error(`no open window of quest "${control.quest}" on this machine`); }
        return windows.map((w) => ({ windowId: w.windowId, quest: w.quest, runs: w.runs.map((r) => r.run) }));
    }

    /** One target's answer as the item's error, with where. */
    private static _acted(result: ControlActResult, where: string): string {
        if (!result.ok) { throw new Error(where ? `${where}: ${result.error}` : result.error); }
        return result.detail ?? '';
    }

    /** The acting kinds of vscimpb188: set a chat variable, a guideline choice or night mode, proceed, the heartbeat, send. */
    private async _act(item: QueuedPrompt, control: QueueControl, token: number): Promise<string> {
        const host = this._controlHost;
        if (!host) { throw new Error('control items that act on windows are not available here'); }
        const by = this._controlBy(item);
        const where = (t: { windowId: string; quest: string }): string => (t.windowId ? `the window of ${t.quest}` : '');
        // A request to another window: its reply is waited for (vscimpb214), and its detail is the answer's.
        const replied = async (result: ControlActResult, at: string): Promise<{ detail: string; replies: RequestReply[] }> => {
            const detail = PromptQueueManager._acted(result, at);
            if (!result.ok || !result.request) { return { detail, replies: [] }; }
            const replies = await this._awaitReplies(item, token, [result.request]);
            return { detail: replies[0]?.detail ?? '', replies };
        };
        switch (control.kind) {
            case 'set-variable': {
                const [t] = this._actTargets(control);
                const run = normalizeRun(control.run ?? (t.windowId ? DEFAULT_RUN : itemRun(item)));
                if (!t.runs.includes(run)) { throw new Error(`${t.windowId ? `the window of "${t.quest}"` : 'this window'} has no run "${run}"; its runs: ${t.runs.join(', ')}`); }
                const r = await replied(await host.setChatVariable(t.windowId, run, control.name ?? '', control.value ?? '', by), where(t));
                return `${control.value ? `set ${control.name} = "${control.value}"` : `deleted ${control.name}`} in run ${run}${t.windowId ? ` of ${t.quest}` : ''}${PromptQueueManager._confirmed(r.replies)}`;
            }
            case 'set-aspect': {
                const targets = this._actTargets(control);
                const replies: RequestReply[] = [];
                for (const t of targets) { replies.push(...(await replied(await host.setAspectChoice(t.windowId, control.aspect ?? '', control.choice ?? ''), where(t))).replies); }
                return `guideline choice ${control.aspect} = ${control.choice || '(inherited)'} in ${targets.length} window(s)${PromptQueueManager._confirmed(replies)}`;
            }
            case 'night-mode': {
                const targets = this._actTargets(control);
                const replies: RequestReply[] = [];
                for (const t of targets) { replies.push(...(await replied(await host.setNightMode(t.windowId, control.on === true), where(t))).replies); }
                return `night mode ${control.on ? 'on' : 'off'} in ${targets.length} window(s)${PromptQueueManager._confirmed(replies)}`;
            }
            case 'proceed': {
                const [t] = this._actTargets(control);
                const run = normalizeRun(control.run ?? DEFAULT_RUN);
                if (!t.runs.includes(run)) { throw new Error(`${t.windowId ? `the window of "${t.quest}"` : 'this window'} has no run "${run}"; its runs: ${t.runs.join(', ')}`); }
                const r = await replied(await host.proceed(t.windowId, run, by), where(t));
                return `proceeded run ${run}${t.windowId ? ` of ${t.quest}` : ''}${r.detail ? `: ${r.detail}` : ''}${PromptQueueManager._confirmed(r.replies)}`;
            }
            case 'send-to-quest': {
                const detail = PromptQueueManager._acted(await host.sendToQuest(control.quest ?? '', control.send ?? {}), '');
                return `sent to ${control.quest}${detail ? `: ${detail}` : ''}`;
            }
            default:
                throw new Error(`a ${control.kind} item has no handler`);
        }
    }

    /** `heartbeat`: the quest keeper's heartbeat now, without the nothing-new skip (services/questKeeperHeartbeatLive.ts). */
    private async _heartbeatNow(): Promise<string> {
        const { heartbeatNow } = await import('../services/questKeeperHeartbeatLive.js');
        const outcome = await heartbeatNow();
        if (!outcome) { throw new Error('the quest keeper\'s heartbeat runs only in a quest\'s window'); }
        return outcome === 'queued' ? 'the heartbeat is queued in the quest-keeper lane' : `the heartbeat: ${outcome}`;
    }

    /**
     * A run control of this window's run `run` (`'*'`: every run; a control
     * item of this window or of another — `by` names it): start (auto-send
     * on), pause (off; a running item finishes), interrupt (its running turn
     * soft-interrupted and held at its next hold point without the 15 s limit,
     * or cancelled now with `hard`; the run paused), resume (on again, a held
     * turn released, an interrupted item resent).
     */
    applyRunControl(action: RunControlAction, run: string, opts: { hard?: boolean; by: string; source?: string }): boolean {
        // The auto-send switch's source (pausesrc1): a control item names itself; else who asked.
        const sourceOf = (a: string): string => opts.source ?? `run control ${a} by ${opts.by}`;
        const runs = run === ALL_RUNS ? this._knownRuns() : [normalizeRun(run)];
        for (const r of runs) {
            switch (action) {
                case 'start':
                case 'resume': {
                    this._controlNotes.delete(r);
                    const held = this._items.find((i) => i.status === 'sending' && itemRun(i) === r && (i.softInterrupt || SoftInterruptRegistry.instance.stateOf(i.id)));
                    if (action === 'resume' && held) { this.resumeHeldItem(held.id); } else { this.setRunAutoSend(r, true, sourceOf(action)); }
                    break;
                }
                case 'pause':
                    this._controlNotes.set(r, `paused by ${opts.by}`);
                    this.setRunHeld(r, true, sourceOf('pause'));
                    break;
                case 'interrupt': {
                    this._controlNotes.set(r, `interrupted by ${opts.by}`);
                    const sending = this._items.find((i) => i.status === 'sending' && itemRun(i) === r && !isControlItem(i));
                    if (sending) {
                        if (opts.hard) {
                            this.interruptActiveItemForContinuation(sending.id, r, { hard: true });
                        } else {
                            // The soft interrupt, then its second press: held at the next hold point without the 15 s limit.
                            const first = this.interruptActiveItemForContinuation(sending.id, r);
                            if (first && sending.status === 'sending' && SoftInterruptRegistry.instance.stateOf(sending.id)) {
                                this.interruptActiveItemForContinuation(sending.id, r);
                            }
                        }
                    }
                    this.setRunHeld(r, true, sourceOf('interrupt'));
                    break;
                }
            }
        }
        this._onDidChange.fire();
        return true;
    }

    /**
     * The workspace silence reaches this window (vscimpb187, decision 2):
     * every run with auto-send on — but `sparedRun`, the silence item's own —
     * is interrupted (soft, or hard as the silence says) and paused; what an
     * automatic source queues from now on is staged; the inbox is left for
     * later. What it switched off is recorded (services/workspaceSilence.ts)
     * so lifting it puts back exactly that.
     */
    /**
     * Silence the workspace from this window — the one path of the `silence` control item and of the command
     * @T: Silence the Workspace (silencecmd1): the silence recorded and told to every other open window
     * (`publishSilence`), then applied here, `run` left working (none: every run of this window held too). The
     * command passes its marker as `itemId` ({@link COMMAND_SILENCE_ID}) and `by: command`. Answers the silence and
     * the requests sent to the other windows.
     */
    startSilence(input: { run: string; itemId: string; hard?: boolean; by?: 'command' }): { silence: WorkspaceSilence; told: RequestHandle[] } {
        const silence: WorkspaceSilence = {
            quest: this.activeQuestId() || 'default', run: input.run, windowId: this._controlHost?.ownWindowId() ?? '',
            itemId: input.itemId, since: new Date().toISOString(), ...(input.by ? { by: input.by } : {}), ...(input.hard ? { hard: true } : {}),
        };
        const told = this._controlHost?.publishSilence(silence) ?? [];
        const spared = sparedRunOf(silence);
        this.applySilence(silence, spared !== undefined ? { sparedRun: spared } : {});
        return { silence, told };
    }

    applySilence(silence: WorkspaceSilence, opts: { sparedRun?: string } = {}): boolean {
        const quest = this.activeQuestId() || 'default';
        const restore = readSilenceRestore(quest);
        this._silence = { ...silence };
        const by = silence.itemId === COMMAND_SILENCE_ID ? 'you (command)' : `${silence.quest}/${silence.run}`;
        for (const r of this._knownRuns()) {
            if (opts.sparedRun !== undefined && r === normalizeRun(opts.sparedRun)) { continue; }
            if (!this._settingsOf(r).autoSend) { continue; }
            restore.runs.push(r);
            this.applyRunControl('interrupt', r, { hard: !!silence.hard, by: `the silence of ${by}` });
            this._controlNotes.set(r, `silenced by ${by}`);
        }
        writeSilenceRestore(quest, restore);
        logQueue(`Workspace silenced by ${by} (since ${silence.since}): ${restore.runs.length} run(s) of this queue held`);
        this._onDidChange.fire();
        return true;
    }

    /** Note an item a silence staged (released when it is lifted). */
    private _noteSilenceStaged(id: string): void {
        const quest = this.activeQuestId() || 'default';
        const restore = readSilenceRestore(quest);
        restore.staged.push(id);
        writeSilenceRestore(quest, restore);
    }

    /**
     * Lift the silence in this window: the runs it paused resume (a run the
     * user had paused stays paused), the items it staged go pending, the inbox
     * is taken. Answers how many runs and items it put back.
     */
    liftSilence(opts: { by?: string } = {}): { runs: number; staged: number } {
        const quest = this.activeQuestId() || 'default';
        const restore: SilenceRestore = readSilenceRestore(quest);
        this._silence = undefined;
        // A silence item of this window still waiting (its windows' answers, its runs to hold) ends (ctrlstuck1): its
        // silence is over, so it must not keep its lane sending. Its wait stops at its next look; unanswered requests are withdrawn.
        const at = new Date().toTimeString().slice(0, 5);
        for (const s of this._items.filter((i) => i.status === 'sending' && i.control?.kind === 'silence')) {
            s.status = 'sent';
            s.sentAt = new Date().toISOString();
            s.answerText = `silenced the workspace${PromptQueueManager._confirmed((s.controlRequests ?? []).filter((r) => r.reply?.ok).map((r) => ({ ...r.reply!, at: r.reply!.at })))}; lifted ${opts.by ?? 'by hand'} at ${at}`;
            s.controlWait = undefined;
            logQueue(`Control item ${s.id} (silence): ${s.answerText}`);
        }
        this.wakeControlWaits();
        let staged = 0;
        for (const id of restore.staged) {
            const item = this._items.find((i) => i.id === id && i.status === 'staged');
            if (item) { item.status = 'pending'; staged++; }
        }
        for (const r of restore.runs) {
            this._controlNotes.delete(r);
            this.applyRunControl('resume', r, { by: 'the lifted silence' });
        }
        for (const [r, note] of [...this._controlNotes]) { if (note.startsWith('silenced by')) { this._controlNotes.delete(r); } }
        writeSilenceRestore(quest, { runs: [], staged: [] });
        logQueue(`Silence lifted: ${restore.runs.length} run(s) resumed, ${staged} item(s) released`);
        this.persist();
        this._onDidChange.fire();
        void this.takeInbox();
        if (this._anyRunMayStart()) { void this.sendNext(); }
        return { runs: restore.runs.length, staged };
    }

    /** At start: a silence still on (the file) is kept by this window too. */
    private _resumeSilenceAtStart(): void {
        const silence = readWorkspaceSilence();
        const spared = silence ? sparedRunOf(silence) : undefined;
        if (silence) { this.applySilence(silence, silence.windowId === this._controlHost?.ownWindowId() && spared !== undefined ? { sparedRun: spared } : {}); }
    }

    // ----- the reload round (reloadready1, services/reloadRound.ts) ------------------------------------------------

    /** This window's part in the reload round that is on, if any. */
    private _reloadRound?: { round: ReloadRound; state: WindowRoundState };
    /** The prompts parked when the window was reloaded (item → note): their call, run again, answers the continuation. */
    private readonly _reloadedNotes = new Map<string, string>();
    /** The reload round this window went on from already (its part read once at start). */
    private _reloadResumeDone = false;

    /** The reload round this window takes part in, with its part (the Tom panels' banner reads it). */
    get reloadRound(): { round: ReloadRound; state: WindowRoundState } | undefined {
        return this._reloadRound ? { round: this._reloadRound.round, state: { ...this._reloadRound.state, prompts: this._reloadRound.state.prompts.map((p) => ({ ...p })) } } : undefined;
    }

    /** Whether `item` runs a prompt now: a sending item with a prompt in flight or waiting, or a chat send running here. */
    private _runsPromptNow(item: QueuedPrompt): boolean {
        if (item.status === 'sending') { return !isControlItem(item) && (item.awaitingAnswer === true || !!item.openAsk || item.waitingFor !== undefined); }
        return this._runningChatItem(item.id) !== undefined;
    }

    /** Where a running prompt stands: parked in tomAi_readyForReload, waiting in an ask or tomAi_waitFor, or working. */
    private _roundStatusOf(item: QueuedPrompt): RoundPromptStatus {
        if (ReadyForReloadRegistry.instance.isParked(item.id) || item.openAsk?.tool === 'tomAi_readyForReload') { return 'parked'; }
        if (item.openAsk) { return 'asking'; }
        if (item.waitingFor !== undefined) { return 'waiting'; }
        return 'working';
    }

    /**
     * The reload round reaches this window: every run whose auto-send is on is paused (recorded, so a run the user
     * paused stays paused afterwards: no new item starts), and every running prompt is told to park
     * ({@link refreshReloadRound}). Answers the window's part.
     */
    startReloadRound(round: ReloadRound): WindowRoundState {
        if (this._reloadRound?.round.id === round.id) { return this._reloadRound.state; }
        if (this._reloadRound) { this.cancelReloadRound({ by: `the new reload round ${round.id}` }); }
        const quest = this.activeQuestId() || 'default';
        const now = new Date().toISOString();
        const restoreRuns: string[] = [];
        for (const r of new Set([...this._knownRuns(), ...this._runSettings.keys()])) {
            if (!this._settingsOf(r).autoSend) { continue; }
            restoreRuns.push(r);
            this.setRunHeld(r, true, `the reload round ${round.id} (Prepare all windows for reload)`);
            this._controlNotes.set(r, 'paused for the reload');
        }
        this._reloadRound = { round, state: { roundId: round.id, windowId: getWindowStatusWindowId(), quest, prompts: [], restoreRuns, startedAt: now, updatedAt: now, ready: true } };
        logQueue(`Reload round ${round.id} (from ${round.quest}): ${restoreRuns.length} run(s) paused; the running prompts are told to park`);
        this.refreshReloadRound(true);
        return this._reloadRound.state;
    }

    /**
     * Bring this window's part up to date: the prompts running now, each parked, waiting, asking or working; a prompt
     * that started meanwhile is told to park; one that ended is dropped. Written when it changed (`force`: always).
     */
    refreshReloadRound(force = false): void {
        const rr = this._reloadRound;
        if (!rr) { return; }
        const now = new Date().toISOString();
        const prompts: RoundPrompt[] = [];
        for (const item of this._items) {
            if (!this._runsPromptNow(item)) { continue; }
            const old = rr.state.prompts.find((p) => p.id === item.id);
            const status = this._roundStatusOf(item);
            if (!old && status === 'working') { this._tellToPark(item); }
            prompts.push({
                id: item.id, run: itemRun(item), session: item.session || (item.status === CHAT_STATUS ? 'chat' : 'default'),
                kind: item.status === CHAT_STATUS ? 'chat' : 'item', title: overlayTitle(item.originalText), status,
                since: old?.since ?? now,
                ...(status === 'parked' && (old?.note ?? '') ? { note: old!.note } : {}),
                ...(status === 'parked' ? { parkedAt: old?.parkedAt ?? now } : {}),
            });
        }
        const changed = JSON.stringify(prompts) !== JSON.stringify(rr.state.prompts);
        if (!changed && !force) { return; }
        rr.state = { ...rr.state, prompts, updatedAt: now, ready: prompts.every((p) => p.status !== 'working') };
        writeWindowRoundState(rr.state.quest, rr.state);
        if (changed) { this._onDidChange.fire(); }
    }

    /** Tell a running prompt to park: into its running turn (Agent SDK), else with its next tool result (direct API, local LLM). */
    private _tellToPark(item: QueuedPrompt): void {
        const pushed = sendUpdateToRunningPrompt(this._turnSessionOf(item), RELOAD_ROUND_MESSAGE);
        if (!pushed) { SoftInterruptRegistry.instance.addNotice(item.id, RELOAD_ROUND_MESSAGE); }
        logQueue(`Reload round: item ${item.id} told to park (${pushed ? 'into its running turn' : 'with its next tool result'})`);
    }

    /** Where item `itemId` stands for tomAi_readyForReload: reloaded (with its note), in a round, or none. */
    reloadRoundSituation(itemId: string | undefined): { kind: 'none' } | { kind: 'round' } | { kind: 'reloaded'; note?: string } {
        if (!this._reloadResumeDone) { this._resumeReloadRoundAtStart(); }
        if (itemId && this._reloadedNotes.has(itemId)) { return { kind: 'reloaded', note: this._reloadedNotes.get(itemId) || undefined }; }
        return this._reloadRound ? { kind: 'round' } : { kind: 'none' };
    }

    /**
     * Item `itemId` parks (tomAi_readyForReload): marked parked with its note; the window is ready once no prompt works.
     * The wait ends with the reload (the window afterwards answers the restored call) or a cancel.
     */
    parkForReload(itemId: string, note: string): Promise<'reloaded' | 'cancelled'> {
        const rr = this._reloadRound;
        if (!rr) { return Promise.resolve('cancelled'); }
        const wait = ReadyForReloadRegistry.instance.park(itemId);
        const now = new Date().toISOString();
        const item = this._items.find((i) => i.id === itemId);
        const parked: RoundPrompt = {
            id: itemId, run: item ? itemRun(item) : 'default', session: item?.session || 'default', kind: item?.status === CHAT_STATUS ? 'chat' : 'item',
            title: overlayTitle(item?.originalText), status: 'parked', since: now, parkedAt: now, ...(note ? { note } : {}),
        };
        const at = rr.state.prompts.findIndex((p) => p.id === itemId);
        const prompts = at >= 0
            ? rr.state.prompts.map((p, i) => (i === at ? { ...p, status: 'parked' as const, parkedAt: now, ...(note ? { note } : {}) } : p))
            : [...rr.state.prompts, parked];
        rr.state = { ...rr.state, prompts, updatedAt: now, ready: prompts.every((p) => p.status !== 'working') };
        writeWindowRoundState(rr.state.quest, rr.state);
        logQueue(`Reload round: item ${itemId} parked${note ? ` — ${note.split('\n')[0].slice(0, 80)}` : ''}${rr.state.ready ? '; the window is ready for the reload' : ''}`);
        this._onDidChange.fire();
        return wait.then((text) => (text === RELOAD_CANCELLED_TEXT ? 'cancelled' : 'reloaded'));
    }

    /**
     * End this window's part without a reload (Cancel, Cancel here): every parked wait is answered *no reload: go on*,
     * the runs the round paused resume (a run the user had paused stays paused), the part is removed. Answers what was put back.
     */
    cancelReloadRound(opts: { by?: string } = {}): { runs: number; prompts: number } {
        const rr = this._reloadRound;
        if (!rr) { return { runs: 0, prompts: 0 }; }
        this._reloadRound = undefined;
        const answered = ReadyForReloadRegistry.instance.answerAll(RELOAD_CANCELLED_TEXT);
        for (const p of rr.state.prompts) { SoftInterruptRegistry.instance.dropNotices(p.id); }
        for (const r of rr.state.restoreRuns) {
            if (this._controlNotes.get(r) === 'paused for the reload') { this._controlNotes.delete(r); }
            this.setRunHeld(r, false, `the reload round ${rr.round.id} cancelled${opts.by ? ` ${opts.by}` : ''}`);
        }
        writeWindowRoundState(rr.state.quest, undefined);
        logQueue(`Reload round ${rr.round.id} cancelled here${opts.by ? ` ${opts.by}` : ''}: ${answered.length} parked prompt(s) go on, ${rr.state.restoreRuns.length} run(s) resumed`);
        this.persist();
        this._onDidChange.fire();
        if (this._anyRunMayStart()) { void this.sendNext(); }
        return { runs: rr.state.restoreRuns.length, prompts: answered.length };
    }

    /**
     * At start: a part of a reload round written by this window before its reload (its window id differs) — every
     * parked prompt's call, restored with the open asks, answers the continuation; the runs the round paused resume
     * exactly (a run the user had paused stays paused); the part is removed (the round ends with the last one);
     * USER NOTIFICATIONS lists what continued. A part of this window's own session (the queue set up again) is kept.
     */
    private _resumeReloadRoundAtStart(): void {
        this._reloadResumeDone = true;
        const quest = this.activeQuestId() || 'default';
        const state = readWindowRoundState(quest);
        const round = readReloadRound();
        if (!state) {
            // A round nobody takes part in any more ends here.
            if (round && readAllWindowRoundStates(round.id).length === 0 && Date.now() - Date.parse(round.at) > 60_000) { writeReloadRound(undefined); }
            return;
        }
        if (state.windowId === getWindowStatusWindowId()) {
            if (round && round.id === state.roundId && !this._reloadRound) { this._reloadRound = { round, state }; }
            return;
        }
        for (const p of state.prompts) {
            if (p.status === 'parked') { this._reloadedNotes.set(p.id, p.note ?? ''); }
        }
        for (const r of state.restoreRuns) { this.setRunHeld(r, false, `the reload round ${state.roundId}: put back after the reload`); }
        writeWindowRoundState(quest, undefined);
        // The round ends with the last window's part; until then this window is cleared from the starter's overview.
        if (round && round.id === state.roundId) {
            if (readAllWindowRoundStates(round.id).length === 0) { writeReloadRound(undefined); } else {
                writeReloadRound({ ...round, reloaded: [...new Set([...(round.reloaded ?? []), windowRoundKey(quest)])] });
            }
        }
        const lines = state.prompts.map((p) => `${p.status === 'parked' ? '✓ parked' : p.status === 'working' ? '… was still working (resumable from its item)' : `waited (${p.status})`}: ${p.run} / ${p.session} — ${p.title}${p.note ? ` — ${p.note}` : ''}`);
        logQueue(`Reload round ${state.roundId}: the window was reloaded — ${this._reloadedNotes.size} parked prompt(s) go on, ${state.restoreRuns.length} run(s) resumed`);
        try {
            emitNotifications([{
                type: 'userNotified',
                user: {
                    title: `Reloaded: ${state.prompts.length} prompt(s) and ${state.restoreRuns.length} run(s) go on where they left off`,
                    details: [...lines, ...(state.restoreRuns.length ? [`Runs resumed: ${state.restoreRuns.join(', ')}`] : [])],
                    urgency: 'info',
                    channel: 'vscode',
                },
            } as never]);
        } catch { /* a notice only */ }
        this._onDidChange.fire();
        if (this._anyRunMayStart()) { void this.sendNext(); }
    }

    private async sendItem(item: QueuedPrompt): Promise<void> {
        if (item.status === 'sending') { return; }
        // A chat send runs in the session this item runs in: it waits (two
        // prompts never share a conversation). completeChatItem starts it.
        const waitingFor = this.chatHoldingSessionOf(item);
        if (waitingFor) {
            logQueue(`sendItem: held — item ${item.id} waits for session ${waitingFor.session}, where the chat send ${waitingFor.holder.id} runs`);
            this._onDidChange.fire();
            return;
        }
        // A send gate (the informed session's read-in, compaction, what-changed prompts: services/questKeeper.ts).
        const gate = this.sendGateOf(item);
        if (gate) {
            logQueue(`sendItem: held — item ${item.id} ${gate}`);
            this._onDidChange.fire();
            return;
        }
        // A quest keeper prompt over its budget is not sent (keepersize1, services/keeperOverLimit.ts).
        if (item.keeperKind) {
            const check = checkKeeperPrompt(item.originalText ?? '');
            if (check.over) {
                this._stopKeeperOverLimit(item, 'budget', check.promptTokens, undefined,
                    new Error(`the quest keeper's ${item.keeperKind} prompt is ~${check.promptTokens} tokens, over its budget of ${check.budget}`));
                return;
            }
        }
        // Its turn has come: a "send between iterations" mark has done its job.
        if (item.sendBetween) { item.sendBetween = undefined; }
        // A message item's data as chat variables of its run (07_cex2).
        if (item.agentMessage) { this._setMessageVariables(item); }
        // Where the prompt came from, as chat variables of its run (09_cex9).
        if (item.promptOrigin) { this._setPromptOriginVariables(item); }
        // The run's place among the agents as the system aspect `agent_role` (07_cex3).
        this._setAgentRoleAspect(item);
        if (isControlItem(item)) {
            await this._runControlItem(item);
            return;
        }
        // A subscription limit stopped it (rmcfollow9): its stopped stage is sent again on its profile, with a note.
        if (item.resumeAfterLimit) {
            item.resumeAfterLimit = undefined;
            if (item.lastDispatched) {
                logQueue(`sendItem: item ${item.id} resumes after its subscription limit — its stopped stage is sent again`);
                try {
                    await this.resendLastPrompt(item.id, undefined, { note: LIMIT_RESUME_NOTE });
                } catch (err) {
                    this._markItemError(item, err, `sendItem(${item.id}) after a subscription limit`, readInterruptionFromError(err));
                }
                return;
            }
        }
        // Its turn handed a lease claim over (leasewait1): claimed now — waiting, with Proceed anyway, as before its work
        // was sent — then its last stage is sent again in its session, with a note.
        const handOver = item.leaseWork?.handOver;
        if (handOver?.resume && item.lastDispatched) {
            const p = queueLeasePorts();
            if (p) {
                const quest = this.activeQuestId() ?? '';
                const go = await this._takeLeases(item, p, {
                    scope: 'tool', key: `handover:${handOver.at}`, action: 'claim', resources: handOver.resources,
                    holder: this._leaseHolder(item, p, quest, handOver.todo ? { todo: handOver.todo } : {}),
                });
                if (!go) { return; }
            }
            delete item.leaseWork!.handOver;
            this.persist();
            logQueue(`sendItem: item ${item.id} has the leases its turn handed over — its last stage is sent again`);
            try {
                await this.resendLastPrompt(item.id, undefined, { note: leaseHandOverResumeNote(handOver, item.leaseWork) });
            } catch (err) {
                this._markItemError(item, err, `sendItem(${item.id}) after a handed-over lease claim`, readInterruptionFromError(err));
            }
            return;
        }
        // Its wait was interrupted (vscimpb82): the stage it waited in is sent again, with a note.
        if (item.resumeAfterWait) {
            item.resumeAfterWait = undefined;
            if (item.lastDispatched) {
                logQueue(`sendItem: item ${item.id} resumes after its interrupted wait — its last stage is sent again`);
                try {
                    await this.resendLastPrompt(item.id, undefined, { note: WAIT_RESUME_NOTE });
                } catch (err) {
                    this._markItemError(item, err, `sendItem(${item.id}) after an interrupted wait`, readInterruptionFromError(err));
                }
                return;
            }
        }

        // **Resume vs fresh-start gate.** Items that carry prior
        // dispatch counters (paused mid-flight, reset from error
        // via `applyResetToPending`, or post-reload after crash
        // recovery flipped them back to 'pending') keep their
        // cursors so the dispatcher picks up at the next
        // un-dispatched repetition. Fresh items (never sent or
        // explicitly reset to staged) get the full reset.
        const hasProgress = this._itemHasInFlightProgress(item);
        // The main stage's target, resolved as dispatchStage resolves it — the log names where it goes.
        const target = describeQueueSendTarget(this.resolveStageTransport(item));
        if (hasProgress) {
            logQueue(`Resuming prompt ${item.id} ${target} from prior progress (mp.idx=${item.repeatIndex ?? 0}, fu.idx=${item.followUpIndex ?? 0}) — text=${promptPreview(item.originalText)}`);
            // Clear only the transient error markers so the
            // resumed dispatch isn't shadowed by them. `lastDispatched`
            // and counters survive so the user can still Resend the
            // last stage if needed.
            item.error = undefined;
            item.warning = undefined;
        } else {
            logQueue(`Sending prompt ${item.id} ${target} — text=${promptPreview(item.originalText)}`);
            // Fresh start: reset run state before first dispatch.
            resetItemRunState(item);
            // A fresh start begins its work anew.
            delete item.startedAt;
        }
        item.status = 'sending';
        // When its work began: a todo's commits are those since then (services/whatChanged.ts).
        if (!item.startedAt) { item.startedAt = new Date().toISOString(); }
        this.persist();
        this._onDidChange.fire();

        // Snapshot the dispatch epoch: if it advances while we await the
        // dispatch, an explicit Continue / Stop / set-to-staged cancelled
        // this send and now owns the item's next state. We must then
        // neither advance the queue (success path) nor mark `error`
        // (catch path). See `dispatchWasSuperseded`.
        const epoch = this._epochOf(item);

        try {
            const outcome = await this._runDispatchFrame(item);
            if (dispatchWasSuperseded(epoch, this._epochOf(item))) {
                logQueue(`sendItem(${item.id}): dispatch superseded by an explicit action — original frame stands down`);
                return;
            }
            // An item cascades through all its stages; on 'done' it is
            // finished. On 'paused' the item stays in 'sending' so the UI
            // shows "SENDING (PAUSED)" and `set autoSendEnabled(true)`
            // knows where to resume.
            if (outcome === 'paused') {
                logQueue(`sendItem(${item.id}): paused — held in 'sending' for resume`);
            } else {
                // Re-look up the live item by ID: if _reloadFromDisk() ran
                // during the async dispatch (despite the guard above, a
                // reload could still have happened in an earlier tick before
                // the guard was reached), the original `item` reference may
                // no longer be the object stored in _items.  Updating a
                // discarded object would leave _items showing 'sending' and
                // stall the queue permanently.
                const liveItem = this._items.find(i => i.id === item.id) ?? item;
                liveItem.status = 'sent';
                // Continue the outer template-repeat loop. Without this,
                // Anthropic items with templateRepeatCount > 1 terminate
                // after iteration 1 and the user perceives "the outer
                // loop always starts at 1 again" when they retry.
                await this._afterItemDone(liveItem, 'sendItem/anthropic');
                this.persist();
                this._onDidChange.fire();
                logQueue(`Prompt ${item.id} completed`);
                // A completion like any other: same gate as every other
                // tail, so a paused queue does not march on from here.
                if (this._shouldAdvanceQueueAfter(liveItem)) {
                    void this.sendNext();
                }
            }
        } catch (err) {
            if (dispatchWasSuperseded(epoch, this._epochOf(item))) {
                // The throw is the byproduct of an intentional cancel
                // (Continue / Stop / set-to-staged); the action that
                // cancelled already set the item's terminal state. Do
                // NOT mark `error` or disable auto-send.
                logQueue(`sendItem(${item.id}): dispatch cancelled by an explicit action — error suppressed`);
                return;
            }
            const liveItem = this._items.find(i => i.id === item.id) ?? item;
            // If the Anthropic leaf stamped an Interruption onto the
            // thrown error, surface it as a yellow warning chip so the
            // user can tell a recoverable rate-limit / quota / cancel
            // apart from a hard protocol failure.
            this._markItemError(liveItem, err, `sendItem(${item.id})`, readInterruptionFromError(err));
        }
    }

    /**
     * Resend the most recent dispatch on a queue item — the exact
     * expanded text that `dispatchStage` was last called with, routed
     * through the same transport / profile / configuration. Repetition
     * counters are **not** touched; they were already incremented for
     * the stage the resend replays, so after the resend
     * `dispatchNextStageForSendingItem` advances naturally to the next
     * stage.
     *
     * Used by (a) the Resend icon in the queue editor webview and
     * (b) the `tomAi_resendQueueItem` tool. Throws when there is no
     * recorded `lastDispatched` (never sent) or when another item is
     * currently `sending` (serialisation invariant — see sendNext).
     */
    async resendLastPrompt(
        id: string,
        override?: { text: string; anthropicProfileId: string; session: string },
        opts?: { interruptRunning?: boolean; note?: string; continuation?: string },
    ): Promise<void> {
        const item = this._items.find(i => i.id === id);
        if (!item) {
            throw new Error(`Queue item ${id} not found`);
        }
        // A resend looks at the phase holds anew (08_cex12).
        this._phaseHoldGeneration++;
        const last = item.lastDispatched;
        if (!last) {
            throw new Error(`Queue item ${id} has no previously-dispatched prompt to resend`);
        }
        // Resending a running stage (resendSendingStage): the item itself is sending, and is not in its own way.
        const interruptRunning = opts?.interruptRunning === true && item.status === 'sending';
        // The continuation of a turn a reload ended while it waited in an ask (vscimpb166): the item is sending
        // (no turn runs); the answer goes into the conversation that turn ran in, the stage's text stays.
        const continuation = opts?.continuation;
        const others = this._items.filter(i => i.status === 'sending' && !((interruptRunning || continuation !== undefined) && i.id === item.id));
        const busy = laneConflict(item, others, this._laneOptions(), (i) => this._laneTarget(i));
        if (busy) {
            throw new Error(`Cannot resend now: ${busy}; wait for it to finish before resending`);
        }

        logQueue(`Resending last ${last.kind} prompt for item ${item.id} via ${last.transport}${interruptRunning ? ' (its running turn is ended)' : ''}`);
        // The running turn's frame loses the item before its turn is cancelled, so however the
        // cancelled turn ends, it does not go on (vscimpb54); its question is closed with it.
        const takeover = interruptRunning ? this._claimFrame(item) : undefined;
        if (interruptRunning) {
            this._cancelActiveDispatch(item);
            if (AskUserRegistry.instance.cancelForQueueItem(item.id, QUESTION_CLOSED_BY_RESEND)) {
                logQueue(`resendLastPrompt(${item.id}): closed the question the running turn waited in`);
            }
        }

        // Clear prior failure markers so the UI reflects the in-flight resend.
        item.error = undefined;
        item.warning = undefined;
        item.outOfBudget = undefined;
        item.subscriptionLimit = undefined;
        // A resend is a fresh dispatch attempt that advances no counter, so any
        // snapshot still hanging off the item belongs to an earlier dispatch and
        // is moot — same rule as the top of `dispatchNextStageForSendingItem`.
        // Without this, a resend that fails would hit `rollbackInFlightRepetition`
        // and silently rewind a counter, contradicting the contract above that
        // repetition counters are not touched.
        item.inFlightRepetition = undefined;
        // Replaying a main prompt whose todo claim was released (stop,
        // interrupt, error) claims that todo again — it is being worked on.
        if (last.kind === 'main' && item.todoClaim?.released) {
            item.todoClaim = reclaimForResend(QUEST_TODO_STATUS_PORT, item.todoClaim);
        }
        item.status = 'sending';
        item.sentAt = new Date().toISOString();
        this.persist();
        this._onDidChange.fire();

        // Resolve the container that should absorb the returned answer
        // text — same contract as the dispatch loop.
        const container = resolveAnswerContainer(item);

        // The item's session and process position, and the iteration the
        // replayed prompt ran in, so the resend continues the same conversation.
        // A walk stage runs in its own session (a review in the reviewer's), with its finished todo's profile.
        const resendStage = last.kind === 'walkStage' ? item.walkStageRuns?.[last.walkStageIndex ?? -1] : undefined;
        const resolved = {
            ...this.resolveStageTransport(item, undefined, resendStage?.kind === 'todo-finished' ? resendStage.todo : undefined),
            ...(resendStage?.session ? { session: resendStage.session } : {}),
            transport: last.transport,
            anthropicProfileId: override?.anthropicProfileId ?? last.anthropicProfileId,
            anthropicConfigId: override ? undefined : last.anthropicConfigId,
            iterationKey: last.iterationKey,
            ...(override ? { session: override.session } : {}),
            item,
        };

        const epoch = this._epochOf(item);
        // The resend is the item's frame from its replayed stage on: an older frame stops at its next stage.
        const frame = takeover ?? this._claimFrame(item);
        try {
            // An edit made after the last dispatch wins over the snapshot for
            // the main stage — cancel / correct / resend is a workflow the
            // queue invites, and replaying the snapshot there sent the very
            // text the user had just cancelled. See `resolveResendText`.
            const resendText = continuation !== undefined ? last.expandedText : (override?.text ?? resolveResendText(last, item.expandedText));
            // After a hard interrupt or a lost turn (vscimpb112): a held direct / Local LLM conversation goes on
            // where it stopped (no resend); else the resend says the turn was interrupted, carries a result the
            // agent never saw, and continues the conversation the turn ran in.
            const interrupted = item.interruptNote === true && !override;
            // Cut short by a restart or reload (pefix14): the resend says so rather than "interrupted".
            const afterRestart = interrupted && item.restartResume === true;
            delete item.restartResume;
            const heldConversation = interrupted && last.transport === 'anthropic' ? this._readHeldConversation(item) : undefined;
            const soft = item.softInterrupt;
            const resumeConversation = heldConversation
                ? prefixHeldConversation(heldConversation, soft?.heldAt !== undefined ? heldForLine(Date.now() - soft.heldAt) : undefined)
                : undefined;
            const continueSessionId = (interrupted && !resumeConversation) || continuation !== undefined ? item.turnSessionId : undefined;
            delete item.interruptNote;
            delete item.softInterrupt;
            if (!resumeConversation) { this._dropHeldConversation(item); }
            // A running turn resent: the agent is told its turn was interrupted (not recorded as the stage's text).
            // A stage sent again after an interrupted wait carries its own note (vscimpb82).
            const note = interruptRunning || (interrupted && !resumeConversation)
                ? [afterRestart ? RESEND_AFTER_RESTART_NOTE : RESEND_INTERRUPTED_NOTE, interrupted ? heldResultResendLine(soft) : undefined].filter(Boolean).join('\n\n')
                : opts?.note;
            const sentText = continuation ?? (note ? `${note}\n\n${resendText}` : resendText);
            if (resumeConversation) { logQueue(`resendLastPrompt(${item.id}): continuing the held conversation (${resumeConversation.transport})`); }
            // In flight, on disk: a restart during the resend resends it again (pefix14).
            item.awaitingAnswer = true;
            this.persist();
            await this.dispatchStage(sentText, {
                ...resolved,
                ...(continueSessionId ? { continueSessionId } : {}),
                ...(resumeConversation ? { resumeConversation } : {}),
                sentLabel: `${continuation !== undefined ? 'Continuation' : 'Resend'} of ${sentStageLabel(item).replace(/^Main prompt/, 'the main prompt')}`,
            }, container);
            if (resumeConversation) { this._dropHeldConversation(item); }
            if (dispatchWasSuperseded(epoch, this._epochOf(item))) {
                logQueue(`resendLastPrompt(${item.id}): dispatch superseded by an explicit action — original frame stands down`);
                return;
            }
            // Refresh the timestamp so the user can see the resend happened,
            // and record the text that actually went out — otherwise a second
            // resend would replay the superseded snapshot all over again.
            item.lastDispatched = {
                ...last,
                expandedText: resendText,
                ...(override ? { anthropicProfileId: override.anthropicProfileId, anthropicConfigId: undefined } : {}),
                dispatchedAt: new Date().toISOString(),
            };
            this._onPromptSent.fire(item);
            item.awaitingAnswer = false;
            // A walk stage resent has its answer: the item's dispatch settles it and goes on.
            if (resendStage) { resendStage.answeredAt = new Date().toISOString(); item.walkStageActive = last.walkStageIndex; }
            this.persist();
            this._onDidChange.fire();

            {
                // The counters for the resent stage were already
                // incremented by the original send, so the next dispatch
                // advances to the *next* stage. Mirrors the tail of sendItem.
                const outcome = await this._runDispatchFrame(item, frame);
                const liveItem = this._items.find(i => i.id === item.id) ?? item;
                if (outcome === 'done') {
                    liveItem.status = 'sent';
                    // Continue the outer template-repeat loop — same
                    // rationale as in sendItem / _resumePausedSendingItem.
                    // Without this a Resend on the last iteration of a
                    // failed multi-iteration sequence would never spawn
                    // the next iteration.
                    await this._afterItemDone(liveItem, 'resend/anthropic');
                    this.persist();
                    this._onDidChange.fire();
                    if (this._shouldAdvanceQueueAfter(liveItem)) {
                        void this.sendNext();
                    }
                } else if (outcome === 'paused') {
                    logQueue(`resendLastPrompt(${item.id}): paused after resending the failed rep — held in 'sending' for resume`);
                }
            }
        } catch (err) {
            if (dispatchWasSuperseded(epoch, this._epochOf(item))) {
                logQueue(`resendLastPrompt(${item.id}): dispatch cancelled by an explicit action — error suppressed`);
                return;
            }
            const liveItem = this._items.find(i => i.id === item.id) ?? item;
            this._markItemError(liveItem, err, `resendLastPrompt(${item.id})`, readInterruptionFromError(err));
        } finally {
            this._releaseFrame(item, frame);
        }
    }

    /**
     * Promote a queue item to `error`. Centralises the four catch
     * sites (sendItem / resendLastPrompt / continueSending /
     * onAnswerFileChanged) so they all:
     *   - stamp `error` and (when classifiable) `warning`,
     *   - log the error,
     *   - flip the queue's auto-send flag off so a single failure
     *     doesn't burn quota by cascading through the next pending
     *     items (which usually fail for the same root cause —
     *     rate-limit, quota, overload, network outage),
     *   - persist and fire the change event exactly once.
     *
     * Idempotent: a second call on an already-errored item refreshes
     * the error/warning markers but doesn't re-trip the auto-send
     * brake. The user re-enables auto-send when they're ready (via
     * the toggle, by clicking Send, or via Retry All Errors).
     */
    /**
     * Assemble the text scanned for a rate-limit "resets …" clause. The
     * clause can live in the thrown error's string form *or* in the
     * classified interruption message the Anthropic leaf attaches — scan
     * both so the reset time is found regardless of which layer surfaced it.
     */
    private _errorSearchText(
        err: unknown,
        interruption?: { kind: QueueWarningKind; message: string } | null,
    ): string {
        const parts: string[] = [];
        try { parts.push(String(err)); } catch { /* non-stringifiable */ }
        if (interruption?.message) { parts.push(interruption.message); }
        return parts.join('\n');
    }

    /**
     * A todo's profile the window does not have, or that cannot continue the walk's session (vscimpb174): a
     * configuration error no retry can fix — straight to `error`, naming the todo, as an unretryable request is.
     */
    private _failForTodoProfile(item: QueuedPrompt, message: string, scope: string): void {
        item.awaitingAnswer = false;
        rollbackInFlightRepetition(item);
        clearRetryBookkeeping(item);
        const refused = applyErrorTransition(item, new Error(message), { interruption: null });
        logQueue(`Item ${item.id} failed (${scope}): ${message}`);
        if (refused.shouldDisableAutoSend) { this._pauseRunOf(item, `error on item ${item.id} (${scope})`); }
        this.persist();
        this._onDidChange.fire();
        void this._itemFinished(item, { kind: 'error', message: item.error ?? message });
    }

    private _markItemError(
        item: QueuedPrompt,
        err: unknown,
        scope: string,
        interruption?: { kind: QueueWarningKind; message: string } | null,
    ): void {
        // Rate-limit "resets <time> (<tz>)" clause → park the item in
        // 'waiting' and auto-retry after the stated reset time (plus a
        // 5-minute buffer) instead of hard-failing. The item keeps its
        // queue position; the health-check timer drives the retry, so it
        // survives a window reload. See queueResetClause / applyWaitingTransition.
        // The dispatch that was in flight has now failed — no longer awaiting.
        item.awaitingAnswer = false;
        // Roll back the optimistic repetition-counter advance the failed
        // dispatch made, so whichever recovery path runs (waiting / retry /
        // hard error) re-sends the *same* prompt rather than skipping to the
        // next repetition. No-op when the send failed before any counter was
        // bumped (e.g. during prompt expansion).
        //
        // TODO ITERATION: release the todo claim so the retry picks up the
        // same todo rather than skipping past it. The release restores the
        // status the claim overwrote, and only while the todo still holds the
        // runner's `in-progress` (see utils/queueTodoClaim.ts). Rolling the
        // counter back without releasing the todo would lose it silently.
        const searchText = this._errorSearchText(err, interruption);
        // A rejected subscription limit (rmcfollow9): stopped as running out of credit is — the fallback profile,
        // Continue on profile, or a resume at the reset — not a busy retry.
        const subscriptionLimit = (err as { subscriptionLimit?: SubscriptionLimitInfo } | undefined)?.subscriptionLimit
            ?? subscriptionLimitOfText(searchText, (t) => parseResetClause(t));
        // A stop that goes on through a resend of the stopped stage (a subscription limit, running out of credit:
        // Continue on profile, the resume at the reset, Resend) keeps its counters advanced, as a hard interrupt
        // does: the resend replays the stage, and a rolled-back counter would send it a second time after it.
        if ((subscriptionLimit || isOutOfBudgetFailure(searchText)) && item.lastDispatched) {
            item.inFlightRepetition = undefined;
        } else {
            rollbackInFlightRepetition(item);
        }
        this.releaseQuestTodoClaim(item, `error in ${scope}`);
        if (subscriptionLimit) {
            this._handleSubscriptionLimit(item, err, scope, subscriptionLimit);
            return;
        }
        // A direct send rate limited past its retry budget stamps the reset
        // instant the API stated (rateLimitHeaders); that is exact, so the
        // item resumes right after it rather than five minutes later.
        const notBefore = readRetryNotBefore(err);
        const clause = notBefore !== undefined ? apiRateLimitClause(notBefore) : parseResetClause(searchText);
        if (clause) {
            applyWaitingTransition(item, clause, {
                retryBufferMs: notBefore !== undefined ? 0 : RESET_RETRY_BUFFER_MS,
                kind: interruption?.kind ?? 'rate_limit',
            });
            // The limit is the profile's: only its items are held, and a turn that succeeds on it releases the item.
            const parkedOn = this._stoppedProfileOf(item);
            if (parkedOn) { item.waitingProfileId = parkedOn; } else { delete item.waitingProfileId; }
            delete item.waitingLimitType;
            logQueue(`Item ${item.id} hit a usage limit (${scope}); waiting for ${item.waitingResetLabel}, auto-retry at ${item.waitingUntil}`);
            this.persist();
            this._onDidChange.fire();
            return;
        }

        // No API key for the direct transport: a configuration error, which no
        // retry can fix — straight to `error`, with why and what to do.
        if (isMissingApiKeyFailure(searchText)) {
            this._failForMissingApiKey(item, scope);
            return;
        }

        // Out of credit (400 "Your credit balance is too low"): no retry can
        // help. The profile's policy continues on another profile; else the
        // item waits for the user — continue on a profile, or resend.
        if (isOutOfBudgetFailure(searchText)) {
            this._handleOutOfBudget(item, err, scope, searchText);
            return;
        }

        // A request the API refused as malformed (400 invalid_request_error):
        // every retry would send the same messages and be refused the same way.
        // Fails like an exhausted retry schedule: error, auto-send off.
        if (isUnretryableRequestError(searchText)) {
            if (item.keeperKind && isPromptTooLong(searchText)) {
                this._stopKeeperOverLimit(item, 'refused', checkKeeperPrompt(item.originalText ?? '').promptTokens, searchText, err, scope);
                return;
            }
            this._failUnretried(item, err, scope, { interruption: interruption ?? null }, isPromptTooLong(searchText) ? 'the prompt is too long for the model\'s context' : 'the API refused the request (400 invalid_request_error)');
            return;
        }
        // An inconsistent phase hold, a refused start (08_cex12/13): a retry would fail the same way.
        if (err instanceof ProcessItemUnretryableError) {
            this._failUnretried(item, err, scope, { interruption: interruption ?? null }, 'nothing a retry could change');
            return;
        }
        // An invalid work type (05_cex3): the same item would start the same way; it waits for a pin or a setting.
        if (err instanceof InvalidWorkTypeError) {
            this._failUnretried(item, err, scope, { interruption: interruption ?? null }, err instanceof RevisioningModeError ? 'its revisioning mode does not fit' : err instanceof BranchesError ? 'its branches could not be made' : 'its work type does not fit');
            return;
        }

        // Generic (non-rate-limit) failure: instead of hard-failing straight to
        // `error`, park the item in `retry` on a fixed backoff schedule
        // (30s, +15m, +30m, +45m, +60m, +60m, +60m — 7 attempts). The item
        // keeps its queue position; the health-check timer fires due retries so
        // a reload doesn't strand it. Only once the schedule is exhausted does
        // the item drop to `error` and the queue pause. See queueRetryTransitions.
        const decision = computeRetryDecision(item.retryAttempt);
        if (decision.kind === 'retry') {
            // The Claude Agent SDK "stale previous_message_id" 400 survives an
            // ordinary session reset — the bad id lives in default.session.json.
            // Delete it *now*, before the retry fires, so the next dispatch
            // starts a clean SDK session. See isPreviousMessageIdError.
            if (isPreviousMessageIdError(searchText)) {
                this._clearAgentSdkSessionForRetry(item, scope);
            }
            applyRetryScheduling(item, decision, {
                nowMs: Date.now(),
                interruption: interruption ?? null,
                errorText: searchText,
            });
            logQueueError(scope, err);
            logQueue(`Item ${item.id} failed (${scope}); scheduled retry ${decision.attempt}/${decision.total} at ${item.retryUntil}`);
            this.persist();
            this._onDidChange.fire();
            return;
        }

        // Schedule exhausted → hard-fail and pause the queue (existing behaviour).
        const result = applyErrorTransition(item, err, { interruption: interruption ?? null });
        logQueueError(scope, err);

        if (result.shouldDisableAutoSend) { this._pauseRunOf(item, `error on item ${item.id} (${scope})`); }

        this.persist();
        this._onDidChange.fire();
        // The schedule is exhausted: the item will not recover by itself.
        void this._itemFinished(item, { kind: 'error', message: item.error ?? String(err) });
    }

    /** When each missing-key notice was last sent (by its text), so a run of items on one keyless profile notifies once. */
    private readonly _missingKeyNoticeAt = new Map<string, number>();

    /**
     * A send failed because the direct transport has no API key. Retrying
     * cannot help (the key comes from the environment VS Code was launched
     * with), so the item goes to `error` at once with the causes and the fix,
     * and the user is told (Telegram when configured, else a VS Code message;
     * the same text at most once in ten minutes). Auto-send stays on: items on
     * other profiles keep running — an item on the same keyless profile fails
     * the same way, at once.
     */
    private _failForMissingApiKey(item: QueuedPrompt, scope: string): void {
        const envVar = directApiKeyEnvVar(loadSendToChatConfig()?.anthropic);
        const text = missingApiKeyFailureText(this.missingApiKeyWarnings(item.id), envVar);
        clearRetryBookkeeping(item);
        applyErrorTransition(item, text);
        logQueue(`Item ${item.id} failed (${scope}): no API key (${envVar}) — not retried`);
        this.persist();
        this._onDidChange.fire();
        void this._itemFinished(item, { kind: 'error', message: item.error ?? text });
        const now = Date.now();
        const last = this._missingKeyNoticeAt.get(text);
        if (last !== undefined && now - last < MISSING_KEY_NOTICE_INTERVAL_MS) { return; }
        this._missingKeyNoticeAt.set(text, now);
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { notifyUserLive } = require('../tools/chat-enhancement-tools') as typeof import('../tools/chat-enhancement-tools');
            void notifyUserLive({ title: 'Queue item not sent: no API key', message: text, urgency: 'error' }).catch(() => undefined);
        } catch { /* the notice is best-effort; the item carries the reason */ }
    }

    /**
     * A stage stopped for a too-low credit balance: record where (profile,
     * session), then switch to the profile's fallback when it switches by
     * itself, else stop the item and auto-send so the user decides — the
     * queue editor offers "Continue on profile" and "Resend".
     */
    private _handleOutOfBudget(item: QueuedPrompt, err: unknown, scope: string, searchText: string): void {
        clearRetryBookkeeping(item);
        const section = loadSendToChatConfig()?.anthropic;
        const profiles = (section?.profiles ?? []) as Array<{ id: string; name?: string; configurationId?: string; outOfBudget?: { fallbackProfileId?: string; autoSwitch?: boolean } }>;
        const resolved = this.resolveStageTransport(item);
        const profileId = item.lastDispatched?.anthropicProfileId ?? resolved.anthropicProfileId ?? '';
        const profile = profiles.find((p) => p?.id === profileId);
        const model = (section?.configurations ?? []).find((c) => c?.id === profile?.configurationId)?.model;
        let decision = decideOutOfBudget(profileId, profiles);
        // Switch by itself once per item: a fallback out of credit too asks,
        // so two profiles naming each other cannot pass the item back and forth.
        if (decision.kind === 'switch' && item.budgetFallback) {
            decision = { kind: 'ask', suggestedProfileId: decision.profileId };
        }
        const message = /Your credit balance is too low[^"\n]*/.exec(searchText)?.[0] ?? 'The API credit balance is too low.';
        item.outOfBudget = {
            profileId,
            ...(profile?.name ? { profileName: profile.name } : {}),
            ...(model ? { model } : {}),
            session: canonicalSessionName(resolved.session ?? DEFAULT_RUN_SESSION),
            message,
            at: new Date().toISOString(),
            ...(decision.kind === 'ask' && decision.suggestedProfileId ? { suggestedProfileId: decision.suggestedProfileId } : {}),
        };
        applyErrorTransition(item, err, { interruption: { kind: 'quota_exceeded', message } });
        logQueueError(scope, err);
        if (decision.kind === 'switch') {
            logQueue(`Item ${item.id} ran out of credit on profile ${profileId} (${scope}); continuing on ${decision.profileId}`);
            this.persist();
            this._onDidChange.fire();
            void this.continueOnProfile(item.id, decision.profileId, { automatic: true })
                .catch((e) => logQueueError(`continueOnProfile(${item.id})`, e));
            return;
        }
        logQueue(`Item ${item.id} ran out of credit on profile ${profileId} (${scope}); waiting for the user (continue on a profile, or resend)`);
        this._pauseRunOf(item, `out of credit on item ${item.id}`);
        this.persist();
        this._onDidChange.fire();
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { notifyUserLive } = require('../tools/chat-enhancement-tools') as typeof import('../tools/chat-enhancement-tools');
            void notifyUserLive({
                title: 'Queue stopped: credit balance too low',
                message: `Profile "${profile?.name ?? profileId}" ran out of credit in session "${item.outOfBudget.session}". Continue on another profile or resend from the queue editor.`,
                urgency: 'warning',
            }).catch(() => undefined);
        } catch { /* the notice is best-effort; the item carries the reason */ }
    }

    /** The profile the item's last stage ran on (its stop is that profile's). */
    private _stoppedProfileOf(item: QueuedPrompt): string | undefined {
        return item.lastDispatched?.anthropicProfileId ?? this.resolveStageTransport(item).anthropicProfileId ?? undefined;
    }

    /**
     * A stage stopped by a rejected subscription limit (rmcfollow9), as one out of credit stops: the mark (profile,
     * limit, reset, message), a notice (USER NOTIFICATIONS, Telegram per the quest's settings), the profile held
     * until the reset; then the profile's policy — its fallback by itself (`outOfBudget.autoSwitch`) — else the item
     * parks in `waiting` for its profile: the editor offers Continue on profile and Resume at reset, and without an
     * answer it resumes by itself at the reset plus the skew, its stopped stage sent again in its session with
     * LIMIT_RESUME_NOTE. No turn sleeps meanwhile, and the run is not paused: items on other profiles go on.
     */
    private _handleSubscriptionLimit(item: QueuedPrompt, err: unknown, scope: string, limit: SubscriptionLimitInfo): void {
        clearRetryBookkeeping(item);
        const section = loadSendToChatConfig()?.anthropic;
        const profiles = (section?.profiles ?? []) as Array<{ id: string; name?: string; configurationId?: string; outOfBudget?: { fallbackProfileId?: string; autoSwitch?: boolean } }>;
        const resolved = this.resolveStageTransport(item);
        const profileId = this._stoppedProfileOf(item) ?? '';
        const profile = profiles.find((p) => p?.id === profileId);
        const model = (section?.configurations ?? []).find((c) => c?.id === profile?.configurationId)?.model;
        let decision = decideOutOfBudget(profileId, profiles);
        // Switch by itself once per item, as for credit: two profiles naming each other cannot pass it back and forth.
        if (decision.kind === 'switch' && item.budgetFallback) { decision = { kind: 'ask', suggestedProfileId: decision.profileId }; }
        const nowMs = Date.now();
        const resetLabel = limit.resetLabel ?? (limit.resetAtMs !== undefined ? localResetLabel(limit.resetAtMs, nowMs) : 'unknown');
        const what = limitTypeLabel(limit.limitType);
        const profileName = profile?.name ?? profileId;
        item.subscriptionLimit = {
            profileId,
            ...(profile?.name ? { profileName: profile.name } : {}),
            ...(model ? { model } : {}),
            session: canonicalSessionName(resolved.session ?? DEFAULT_RUN_SESSION),
            message: limit.message,
            at: new Date(nowMs).toISOString(),
            limitType: limit.limitType,
            ...(limit.resetAtMs !== undefined ? { resetsAt: new Date(limit.resetAtMs).toISOString() } : {}),
            resetLabel,
            ...(decision.kind === 'ask' && decision.suggestedProfileId ? { suggestedProfileId: decision.suggestedProfileId } : {}),
        };
        delete item.outOfBudget;
        const resumeAtMs = limit.resetAtMs !== undefined ? limit.resetAtMs + RATE_LIMIT_RESET_SKEW_MS : nowMs + UNKNOWN_RESET_WAIT_MS;
        if (profileId) {
            this._profileLimits.set(profileId, { untilMs: resumeAtMs, limitType: limit.limitType, ...(decision.kind === 'switch' ? { switchTo: decision.profileId } : {}) });
        }
        logQueueError(scope, err);
        const notice = (tail: string, urgency: 'warning' | 'info'): void => {
            try {
                // eslint-disable-next-line @typescript-eslint/no-require-imports
                const { notifyUserLive } = require('../tools/chat-enhancement-tools') as typeof import('../tools/chat-enhancement-tools');
                void notifyUserLive({ title: `Subscription limit: profile "${profileName}"`, message: `Profile "${profileName}" hit its ${what} (resets ${resetLabel}). ${tail}`, urgency }).catch(() => undefined);
            } catch { /* the notice is best-effort; the item carries the reason */ }
        };
        if (decision.kind === 'switch') {
            applyErrorTransition(item, err, { interruption: { kind: 'rate_limit', message: limit.message } });
            logQueue(`Item ${item.id} hit the ${what} of profile ${profileId} (${scope}; resets ${resetLabel}); continuing on ${decision.profileId}`);
            this.persist();
            this._onDidChange.fire();
            notice(`Item ${item.id} continues on profile "${decision.profileId}"; the other items of "${profileName}" run there until the reset.`, 'info');
            void this.continueOnProfile(item.id, decision.profileId, { automatic: true })
                .catch((e) => logQueueError(`continueOnProfile(${item.id})`, e));
            return;
        }
        applyWaitingTransition(item, { resetAtMs: resumeAtMs - RATE_LIMIT_RESET_SKEW_MS, displayLabel: resetLabel }, { retryBufferMs: RATE_LIMIT_RESET_SKEW_MS, kind: 'rate_limit' });
        item.warning = {
            kind: 'rate_limit',
            message: `Subscription ${what} of profile "${profileName}" reached — resumes at ${localResetLabel(resumeAtMs, nowMs)} (the reset ${resetLabel} plus ${Math.round(RATE_LIMIT_RESET_SKEW_MS / 60_000)} min), or Continue on profile`,
            at: new Date(nowMs).toISOString(),
        };
        if (profileId) { item.waitingProfileId = profileId; } else { delete item.waitingProfileId; }
        item.waitingLimitType = limit.limitType;
        item.resumeAfterLimit = true;
        logQueue(`Item ${item.id} hit the ${what} of profile ${profileId} (${scope}); parked until ${item.waitingUntil} (resets ${resetLabel}) — continue on a profile, or it resumes at the reset`);
        this.persist();
        this._onDidChange.fire();
        notice(`Item ${item.id} stopped: it resumes by itself at the reset, or continue it on another profile in the queue editor${decision.kind === 'ask' && decision.suggestedProfileId ? ` (its fallback: ${decision.suggestedProfileId})` : ''}.`, 'warning');
    }

    /** The subscription limit in force on `profileId`, if its reset has not come yet. */
    private _activeProfileLimit(profileId: string, nowMs = Date.now()): { untilMs: number; limitType: string; switchTo?: string } | undefined {
        const limit = this._profileLimits.get(profileId);
        if (limit && limit.untilMs > nowMs) { return limit; }
        if (limit) { this._profileLimits.delete(profileId); }
        // After a reload: an item still parked for the profile's limit holds it.
        const parked = this._items.find((i) => i.status === 'waiting' && i.waitingProfileId === profileId && !isWaitingDue(i.waitingUntil, nowMs));
        return parked ? { untilMs: Date.parse(parked.waitingUntil ?? '') || nowMs, limitType: parked.waitingLimitType ?? 'rate_limit' } : undefined;
    }

    /**
     * Why `item` may not start now: it would run on a profile whose limit holds (rmcfollow9). A profile that
     * switches to its fallback by itself sends the item there instead (its `budgetFallback`), so it starts.
     */
    private _limitHoldOf(item: QueuedPrompt): string | undefined {
        if (item.status !== 'pending') { return undefined; }
        const profileId = this.resolveStageTransport(item).anthropicProfileId;
        if (!profileId) { return undefined; }
        const limit = this._activeProfileLimit(profileId);
        if (!limit) { return undefined; }
        if (limit.switchTo && !item.budgetFallback) {
            item.budgetFallback = { fromProfileId: profileId, toProfileId: limit.switchTo };
            logQueue(`Item ${item.id}: profile ${profileId} is at its ${limitTypeLabel(limit.limitType)} — it runs on ${limit.switchTo} until the reset`);
            this.persist();
            return undefined;
        }
        return `profile ${profileId} is at its ${limitTypeLabel(limit.limitType)} until ${new Date(limit.untilMs).toISOString()}`;
    }

    /**
     * A turn succeeded on `profileId` (rmcfollow9): its limit no longer holds — it was lifted early, or another
     * account signed in behind the profile. Every item parked for it goes back to `pending` in its place, and the
     * user gets a USER NOTIFICATIONS line. Answers the items released.
     */
    private _releaseLimitParkedFor(profileId: string | undefined): string[] {
        if (!profileId) { return []; }
        this._profileLimits.delete(profileId);
        const parked = this._items.filter((i) => i.status === 'waiting' && i.waitingProfileId === profileId);
        if (!parked.length) { return []; }
        for (const item of parked) { this._releaseWaiting(item); }
        logQueue(`A turn succeeded on profile ${profileId}: its limit no longer holds — released ${parked.map((i) => i.id).join(', ')}`);
        this.persist();
        this._onDidChange.fire();
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { notifyUserLive } = require('../tools/chat-enhancement-tools') as typeof import('../tools/chat-enhancement-tools');
            void notifyUserLive({
                title: `Limit lifted: profile "${profileId}"`,
                message: `A turn succeeded on profile "${profileId}": ${parked.length} item${parked.length === 1 ? '' : 's'} parked for its limit ${parked.length === 1 ? 'goes' : 'go'} on (${parked.map((i) => i.id).join(', ')}).`,
                urgency: 'info',
                channel: 'vscode',
            }).catch(() => undefined);
        } catch { /* the notice is best-effort */ }
        setTimeout(() => { void this.sendNext(new Set(parked.map((i) => itemRun(i)))); }, 0);
        return parked.map((i) => i.id);
    }

    /** A parked (`waiting`) item back to `pending` in its place; its profile record goes with the wait. */
    private _releaseWaiting(item: QueuedPrompt): void {
        clearWaitingState(item);
        delete item.waitingProfileId;
        delete item.waitingLimitType;
    }

    /**
     * Retry all waiting (rmcfollow9): every item parked in `waiting` — of `run` and of `profileId` when given (an
     * item parked before its profile was recorded counts for every profile) — back to `pending` in its order, then
     * sent as the queue sends. The queue editor's button (per run, per profile), tomAi_resendQueueItem `allWaiting`
     * and the remote page call it. Answers the ids released, in queue order.
     */
    // eslint-disable-next-line @typescript-eslint/require-await -- async for the callers' one shape (the tool, the editor)
    async retryAllWaiting(opts: { run?: string; profileId?: string } = {}): Promise<string[]> {
        const run = opts.run !== undefined ? normalizeRun(opts.run) : undefined;
        const released = this._items.filter((i) => i.status === 'waiting'
            && (run === undefined || itemRun(i) === run)
            && (!opts.profileId || !i.waitingProfileId || i.waitingProfileId === opts.profileId));
        if (!released.length) { return []; }
        for (const item of released) { this._releaseWaiting(item); }
        if (opts.profileId) { this._profileLimits.delete(opts.profileId); } else {
            for (const p of new Set(released.map((i) => i.subscriptionLimit?.profileId).filter((x): x is string => !!x))) { this._profileLimits.delete(p); }
        }
        logQueue(`retryAllWaiting(${run ?? 'every run'}${opts.profileId ? `, profile ${opts.profileId}` : ''}): released ${released.map((i) => i.id).join(', ')}`);
        this.persist();
        this._onDidChange.fire();
        // Started, not waited for: the caller (a button, a tool call) answers at once while the items run.
        if (this._mayDrain()) { void this.sendNext(new Set(released.map((i) => itemRun(i)))); }
        return released.map((i) => i.id);
    }

    /**
     * Resume at reset (rmcfollow9): the user keeps the item parked for its subscription limit; it resumes by itself
     * at the reset plus the skew, and its panel no longer asks. Answers whether it was such an item.
     */
    resumeAtReset(id: string): boolean {
        const item = this._items.find((i) => i.id === id);
        if (!item?.subscriptionLimit || item.status !== 'waiting') { return false; }
        item.subscriptionLimit = { ...item.subscriptionLimit, atReset: true };
        logQueue(`Item ${id}: resumes at the reset of its ${limitTypeLabel(item.subscriptionLimit.limitType)} (${item.waitingUntil})`);
        this.persist();
        this._onDidChange.fire();
        return true;
    }

    /**
     * Send the stage an item stopped at (out of credit) again on another
     * profile, as the out-of-budget prompt: what stopped where, the session's
     * live trail, and the original prompt. Later stages of the item run on
     * that profile too. The session stays the item's unless its conversation
     * is kept where the profile cannot continue it; then `default`.
     */
    async continueOnProfile(id: string, profileId: string, opts: { automatic?: boolean } = {}): Promise<void> {
        const item = this._items.find(i => i.id === id);
        if (!item) { throw new Error(`Queue item ${id} not found`); }
        const last = item.lastDispatched;
        if (!last) { throw new Error(`Queue item ${id} has no previously-dispatched prompt to continue`); }
        const config = loadSendToChatConfig();
        const section = config?.anthropic as ProfileSection | undefined;
        const target = (section?.profiles ?? []).find((p) => p?.id === profileId) as { id?: string; name?: string } | undefined;
        if (!target) { throw new Error(`There is no Anthropic profile "${profileId}"`); }
        const resolved = this.resolveStageTransport(item);
        // Out of credit, or a subscription limit (rmcfollow9): the same prompt, naming what stopped where.
        const mark: OutOfBudgetMark = item.outOfBudget ?? item.subscriptionLimit ?? {
            profileId: last.anthropicProfileId ?? resolved.anthropicProfileId ?? '',
            session: canonicalSessionName(resolved.session ?? DEFAULT_RUN_SESSION),
            message: item.error ?? 'The API credit balance is too low.',
            at: last.dispatchedAt,
        };
        const session = mark.session;
        // The item continues in its session, in the slot of the new profile's kind (profkind1).
        const runsInSession = session;
        const quest = await_import_ChatVariablesStore()?.quest || undefined;
        const text = outOfBudgetPrompt(mark, {
            quest,
            toProfileName: target.name || profileId,
            runsInSession,
            originalPrompt: resolveResendText(last, item.expandedText),
        }, config?.assistPrompts);
        item.budgetFallback = {
            fromProfileId: mark.profileId,
            toProfileId: profileId,
            ...(runsInSession !== session ? { session: runsInSession } : {}),
        };
        logQueue(`${opts.automatic ? 'Automatically continuing' : 'Continuing'} item ${id} on profile ${profileId} (${item.subscriptionLimit ? `${limitTypeLabel(item.subscriptionLimit.limitType)}` : 'out of credit'} on ${mark.profileId}, session ${session}${runsInSession !== session ? ` → ${runsInSession}` : ''})`);
        // A parked item leaves its wait: it is sent now, on the other profile.
        if (item.status === 'waiting') { this._releaseWaiting(item); }
        delete item.resumeAfterLimit;
        await this.resendLastPrompt(id, { text, anthropicProfileId: profileId, session: runsInSession });
    }

    /**
     * Delete the Agent SDK session file (`default.session.json`) for the active
     * quest so the next retry of `item` starts a fresh SDK session. Called only
     * for the "stale previous_message_id" 400, whose bad id survives a normal
     * reset. Lazy `require` mirrors the other manager helpers so the memory
     * service (which pulls in heavy history machinery) stays out of the import
     * graph. Best-effort — a failure here must not block the retry.
     */
    private _clearAgentSdkSessionForRetry(item: QueuedPrompt, scope: string): void {
        try {
            const questId = await_import_ChatVariablesStore()?.quest || undefined;
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { TwoTierMemoryService } = require('../services/memory-service');
            TwoTierMemoryService.instance.clearAgentSdkSessionId(questId, canonicalSessionName(item.session) ?? runQueueSession(this._itemSettings(item).defaultAgentSdkSession, item.run));
            logQueue(`Item ${item.id} (${scope}): cleared Agent SDK session (previous_message_id 400) for quest '${questId ?? 'none'}' before retry`);
        } catch (e) {
            logQueue(`Item ${item.id} (${scope}): failed to clear Agent SDK session before retry: ${String(e)}`);
        }
    }

    /**
     * Reset an error item back to `pending` *without* sending it.
     * Used by the per-item "Set to Pending" button in the queue
     * editor — the user has reviewed the failure and wants the
     * prompt to wait its turn again. Auto-send is *not* touched: the
     * error transition already flipped it off, and pressing this
     * button is deliberately a soft action ("queue this for later",
     * not "send now"). Even when the user has separately re-enabled
     * auto-send, this method does not call `sendNext()` — the
     * pending item will be picked up by the next normal dispatch
     * cycle, not by the click itself. The user re-enables auto-send
     * via the queue toggle when they're ready.
     *
     * No-op (returns false) on items whose status is not `error`, so
     * an accidental webview message can't downgrade an in-flight
     * item.
     */
    resetItemToPending(id: string): boolean {
        const item = this._items.find(i => i.id === id);
        if (!item) {
            throw new Error(`Queue item ${id} not found`);
        }
        if (this.isEmptyIterationItem(item)) {
            // Held because its walk had nothing to walk over: back only when it has work now.
            const reason = this.emptyIterationReason(item);
            if (reason) {
                item.error = reason;
                this.persist();
                this._onDidChange.fire();
                throw new Error(reason);
            }
        }
        const ok = applyResetToPending(item);
        if (!ok) {
            logQueue(`resetItemToPending(${id}): no-op (status was ${item.status})`);
            return false;
        }
        logQueue(`resetItemToPending(${id}): error → pending`);
        this.persist();
        this._onDidChange.fire();
        return true;
    }

    /**
     * Manually cut a `waiting` (rate-limit parked) item short: clear its
     * reset countdown, flip it back to `pending`, and — unless another item
     * is already sending — dispatch it immediately. This is the "retry now"
     * escape hatch for when the user knows the limit has lifted early (or
     * simply wants to try). It bypasses the reset-time gate that the
     * health-check driver otherwise enforces.
     *
     * No-op (returns false) on items whose status is not `waiting`.
     */
    async retryWaitingNow(id: string): Promise<boolean> {
        const item = this._items.find(i => i.id === id);
        if (!item) {
            throw new Error(`Queue item ${id} not found`);
        }
        if (item.status !== 'waiting') {
            logQueue(`retryWaitingNow(${id}): no-op (status was ${item.status})`);
            return false;
        }
        this._releaseWaiting(item);
        logQueue(`retryWaitingNow(${id}): waiting → pending (manual retry)`);
        this.persist();
        this._onDidChange.fire();
        // An explicit retry: its run starts it even while paused.
        if (this._mayDrain()) {
            await this.sendNext(new Set([itemRun(item)]));
        }
        return true;
    }

    /**
     * Manually fire a parked `retry` item now: flip it back to `pending`
     * (preserving the backoff attempt so a further failure continues the
     * cascade) and — unless another item is already sending — dispatch it
     * immediately. This is the per-item "retry now" button, bypassing the
     * backoff countdown the health-check driver otherwise enforces.
     *
     * No-op (returns false) on items whose status is not `retry`.
     */
    async retryRetryingNow(id: string): Promise<boolean> {
        const item = this._items.find(i => i.id === id);
        if (!item) {
            throw new Error(`Queue item ${id} not found`);
        }
        if (item.status !== 'retry') {
            logQueue(`retryRetryingNow(${id}): no-op (status was ${item.status})`);
            return false;
        }
        fireRetry(item);
        logQueue(`retryRetryingNow(${id}): retry → pending (manual retry, attempt ${item.retryAttempt ?? 0})`);
        this.persist();
        this._onDidChange.fire();
        // An explicit retry: its run starts it even while paused.
        if (this._mayDrain()) {
            await this.sendNext(new Set([itemRun(item)]));
        }
        return true;
    }

    /**
     * Give up retrying a parked `retry` item (the per-item "Stop retrying"
     * button): promote it to `error`, stop the countdown, and pause the queue —
     * mirroring the exhausted-schedule path so the user reviews the failure and
     * explicitly re-arms. The item keeps its queue position and its warning
     * chip so the cause stays visible.
     *
     * No-op (returns false) on items whose status is not `retry`.
     */
    stopRetrying(id: string): boolean {
        const item = this._items.find(i => i.id === id);
        if (!item) {
            throw new Error(`Queue item ${id} not found`);
        }
        const ok = applyStopRetrying(item);
        if (!ok) {
            logQueue(`stopRetrying(${id}): no-op (status was ${item.status})`);
            return false;
        }
        this._pauseRunOf(item, `stopRetrying on item ${item.id}`);
        logQueue(`stopRetrying(${id}): retry → error (queue paused)`);
        this.persist();
        this._onDidChange.fire();
        return true;
    }

    /**
     * Bulk-retry every queue item currently in `error` state. Mirrors
     * the per-item Resend icon, but scoped to the whole queue so the
     * user can recover from a batch-wide interruption (rate-limit,
     * quota, overload) with a single click.
     *
     * Strategy:
     *   - The first error item with a recorded `lastDispatched` is
     *     resent via `resendLastPrompt` — that call takes the single
     *     sending slot and drives the item through the remainder of
     *     its stages.
     *   - All other error items are flipped back to `pending`,
     *     clearing their error/warning markers. Queue order is
     *     preserved. When the first resend completes, `sendNext()`
     *     (called at the tail of `resendLastPrompt`) picks
     *     the next pending item — so retries cascade even when
     *     auto-send is off.
     *   - Items without `lastDispatched` (defensive — shouldn't
     *     normally happen, since error implies a prior dispatch) are
     *     also reset to `pending`.
     *
     * Throws when another item is currently `sending` — same
     * serialisation invariant as `resendLastPrompt`.
     *
     * Returns `{ resent, requeued }`: `resent` is 1 when the lead
     * error item was re-dispatched, 0 otherwise; `requeued` counts
     * the remaining error items that were flipped to `pending`.
     */
    async retryAllErrors(run?: string): Promise<{ resent: number; requeued: number }> {
        // `run`: only that run's errors, and only its own lane must be free.
        if (this._items.some(i => i.status === 'sending' && this._inRun(i, run))) {
            throw new Error(run !== undefined
                ? `Run ${normalizeRun(run)} is sending an item; wait for it to finish before retrying its errors`
                : 'Another queue item is currently sending; wait for it to finish before retrying errors');
        }
        const errorItems = this._items.filter(i => i.status === 'error' && this._inRun(i, run));
        if (errorItems.length === 0) {
            return { resent: 0, requeued: 0 };
        }

        // Pick the first error item with a recorded dispatch — it
        // becomes the lead resend. Everything else falls through to
        // the pending-reset branch.
        const lead = errorItems.find(i => i.lastDispatched);

        let requeued = 0;
        for (const item of errorItems) {
            if (item === lead) { continue; }
            applyResetToPending(item);
            requeued += 1;
        }

        // The error transitions that produced these failures will
        // have flipped auto-send off — see `_markItemError`. The user
        // clicking "Retry All Errors" is an explicit opt-in to a
        // cascade, so re-enable auto-send before kicking the queue;
        // otherwise the lead resend would complete and the answer-
        // file poll loop / sendNext call would refuse to start the
        // next pending item.
        for (const run of new Set(errorItems.map((i) => itemRun(i)))) {
            if (this._settingsOf(run).autoSend) { continue; }
            this._putRunSettings(run, { ...this._settingsOf(run), autoSend: true });
            logQueue(`retryAllErrors: re-enabled auto-send of run ${run} for the retry cascade`);
        }
        this.persistSettings();

        this.persist();
        this._onDidChange.fire();
        logQueue(`retryAllErrors: ${errorItems.length} error item(s); lead=${lead?.id ?? 'none'} requeued=${requeued}`);

        if (!lead) {
            // No dispatchable lead — kick the queue so the first
            // requeued item goes out even if auto-send is off.
            void this.sendNext();
            return { resent: 0, requeued };
        }

        await this.resendLastPrompt(lead.id);
        return { resent: 1, requeued };
    }

    private resolveStableRepeatCount(
        repeatCountRaw: number | string | undefined,
        cachedResolved: number | undefined,
        sentCount: number,
        scope: string,
    ): number {
        const normalizedCached = cachedResolved !== undefined && cachedResolved !== null
            ? Math.max(1, Math.round(Number(cachedResolved) || 1))
            : undefined;
        if (normalizedCached) {
            return normalizedCached;
        }

        // `prefix*` repeat counts (e.g. `dsa*`) resolve at processing time
        // against the active quest's todos: the count is the highest trailing
        // number among ids matching the prefix. Resolved here — never at
        // enqueue — so a series can grow between queuing and dispatch. Takes
        // priority over the variable-recovery branch below because it is
        // deterministic against the live todos rather than a sentCount guess.
        // A TODO item counts 1, a GROUP item its members in this quest (vscimpb127).
        if (parseTodoWalk(repeatCountRaw) !== undefined) {
            const questId = await_import_ChatVariablesStore()?.quest;
            const todoIds = questId ? readQuestTodoEntries(questId) : [];
            const prefixCount = resolveTodoPrefixRepeatCount(repeatCountRaw, todoIds);
            if (prefixCount !== undefined) {
                logQueue(`${scope} dispatch: resolved prefix repeat '${repeatCountRaw}' -> ${prefixCount} from quest '${questId ?? 'none'}' todos`);
                return prefixCount;
            }
        }

        const isVariableRepeat = typeof repeatCountRaw === 'string' && isNaN(parseInt(repeatCountRaw, 10));
        if (isVariableRepeat && sentCount > 0) {
            // Keep variable-driven repeats from expanding if cache was lost mid-run.
            const fallback = Math.max(1, sentCount);
            logQueue(`${scope} dispatch: recovered stable repeat from sentCount=${fallback} for repeatCount=${String(repeatCountRaw)}`);
            return fallback;
        }

        return Math.max(1, resolveRepeatCount(repeatCountRaw));
    }

    /**
     * Resolve the profile, configuration and session a stage runs with —
     * the stage's own win over the item's, the item's over the run's
     * queue defaults.
     */
    private resolveStageTransport(
        item: QueuedPrompt,
        stage?: { transport?: QueuedTransport; anthropicProfileId?: string; anthropicConfigId?: string },
        todoId?: string,
    ): { transport: QueuedTransport; anthropicProfileId?: string; anthropicConfigId?: string; session?: string; processRun?: ProcessRun; iterationKey?: string; item?: QueuedPrompt } {
        const asQueued = this.resolveStageTransportAsQueued(item, stage);
        // The profile the walk's todo names wins over the stage's, the item's and the run's (vscimpb174, decision 1
        // (a)): every prompt of its iteration runs with it, on Anthropic, its configuration the profile's own.
        const todoProfile = this._walkTodoProfile(item, todoId);
        const withProfile = todoProfile && asQueued.transport === 'anthropic'
            ? { ...asQueued, anthropicProfileId: todoProfile, anthropicConfigId: undefined }
            : asQueued;
        // A review todo runs in the reviewer's fresh session, whatever session the group's other members run in (07_cex9).
        const resolved = this._stageWorksOnReviewTodo(item, todoId) ? { ...withProfile, session: reviewerSessionName(item.run) } : withProfile;
        // After running out of credit the item continues on another profile.
        return applyBudgetFallback(resolved, item.budgetFallback);
    }

    /** The stage's transport, profile and session as the item and the queue defaults name them. */
    private resolveStageTransportAsQueued(
        item: QueuedPrompt,
        stage?: { transport?: QueuedTransport; anthropicProfileId?: string; anthropicConfigId?: string },
    ): { transport: QueuedTransport; anthropicProfileId?: string; anthropicConfigId?: string; session?: string; processRun?: ProcessRun; iterationKey?: string; item?: QueuedPrompt } {
        // A run's item without its own session runs in the run's queue session (default@<run>), never in another run's.
        const runDefaults = this._itemSettings(item);
        // A stored bare `default` (an older build's) is `default@default`.
        const session = canonicalSessionName(item.session) ?? runQueueSession(runDefaults.defaultAgentSdkSession, item.run);
        const processRun = item.processRun;
        // The profile (profkind1): the stage's, else the item's, else the session's pinned one, else the run's own
        // default, else the quest default (`anthropic.defaultProfileId`); without any, the workspace default
        // (`profiles[].isDefault`) is taken where the profile is resolved.
        const choice = (stageProfile?: string, itemProfile?: string): string | undefined => this.profileChoiceOf(item, session, stageProfile, itemProfile).id;
        if (stage?.transport) {
            return {
                session,
                processRun,
                transport: stage.transport,
                anthropicProfileId: choice(stage.anthropicProfileId, item.anthropicProfileId),
                anthropicConfigId: stage.anthropicConfigId ?? item.anthropicConfigId ?? runDefaults.defaultAnthropicConfigId,
            };
        }
        if (item.transport) {
            return {
                session,
                processRun,
                transport: item.transport,
                anthropicProfileId: choice(undefined, item.anthropicProfileId),
                anthropicConfigId: item.anthropicConfigId ?? runDefaults.defaultAnthropicConfigId,
            };
        }
        return {
            session,
            processRun,
            transport: runDefaults.defaultTransport,
            anthropicProfileId: choice(),
            anthropicConfigId: runDefaults.defaultAnthropicConfigId,
        };
    }

    /**
     * Dispatch one stage's expanded text: it goes
     * through `AnthropicHandler.sendMessage` with the profile's
     * `toolApprovalMode` coerced to `'never'` (queue runs are unattended
     * — see spec §2 decision 7); the returned text is captured into the
     * target container's `answerText` field.
     */
    /** Append the record of the stage `item` sends now (texts filled when the transport composed them). */
    private _beginSentRecord(item: QueuedPrompt, label?: string): SentPromptRecord {
        const record: SentPromptRecord = { label: label ?? sentStageLabel(item), sentAt: new Date().toISOString() };
        item.sentPrompts = appendSentRecord(item.sentPrompts, record);
        return record;
    }

    /** Fill a record with the stage's texts as sent (kept once in the queue folder's `sent-prompts/`). */
    private _fillSentRecord(record: SentPromptRecord, sent: { systemPrompt: string; userMessage: string }): void {
        const folder = getQueueFolder();
        if (!folder) { return; }
        try {
            Object.assign(record, withComposedTexts(folder, record, sent));
            pruneSentTexts(folder, referencedSentTexts(this._items.flatMap((i) => i.sentPrompts ?? [])));
        } catch (err) {
            logQueue(`sent prompt not kept: ${err instanceof Error ? err.message : String(err)}`);
        }
    }

    private async dispatchStage(
        expandedText: string,
        resolved: ReturnType<typeof this.resolveStageTransport> & {
            /** Continue exactly this Agent SDK conversation (a resend after a hard interrupt, vscimpb112). */
            continueSessionId?: string;
            /** Go on with this saved conversation (a held direct / Local LLM turn lost to a restart). */
            resumeConversation?: { transport: 'direct' | 'localLlm'; messages: unknown[] };
            /** The label of the sent-prompt record, when not the stage's own (a resend, a continuation). */
            sentLabel?: string;
        },
        stageForAnswer: { answerText?: string } | undefined,
    ): Promise<{ answerText: string; superseded?: true }> {
        // The role this stage runs as (gsel3): its todo's (none for a pre-prompt),
        // the item's, the step's, the run default's; the chat variable shows the
        // queue's own while the item sends.
        const stageItem = resolved.item;
        const isPrePrompt = !!stageItem && !!stageForAnswer && (stageItem.prePrompts ?? []).some((pp) => pp === stageForAnswer);
        const roleSource = stageForAnswer ? this.stageRoleSource(stageItem, isPrePrompt ? 'prePrompt' : 'main') : undefined;
        await this._holdStageRole(stageItem, resolved.processRun, roleSource);
        // Deferred imports because promptQueueManager is
        // a module-level singleton and we don't want its module init to
        // pull in the Anthropic handler (which pulls in the SDK).
        const { AnthropicHandler } = await import('../handlers/anthropic-handler.js');
        type AnthropicProfile = import('../types/anthropicConfig.js').AnthropicProfile;
        const { resolveAnthropicTargets } = await import('../utils/resolveAnthropicTargets.js');
        const resolvedTargets = resolveAnthropicTargets({
            profileId: resolved.anthropicProfileId,
            configId: resolved.anthropicConfigId,
        });
        if ('error' in resolvedTargets) {
            throw new Error(resolvedTargets.error);
        }
        const { profile, configuration } = resolvedTargets;

        const { ALL_SHARED_TOOLS } = await import('../tools/tool-executors.js');
        // Queue runs are unattended — force auto-approve to prevent
        // deadlock on the tool-approval bar (spec §2 decision 7).
        const coercedProfile: AnthropicProfile = {
            ...profile,
            toolApprovalMode: 'never',
        };

        logQueue(`dispatchStage: anthropic profile=${profile.id} config=${configuration.id}${resolved.session ? ` session=${resolved.session}` : ''}${resolved.iterationKey ? ` iteration=${resolved.iterationKey}` : ''}`);
        // A stage whose direct-API key is missing is not sent: the refusal is the
        // transport's own no-key failure, so the error path fails the item at
        // once without retry (`_failForMissingApiKey`). Read from the config
        // file as it is now — the same section the warnings were given from.
        const keyRefusal = stageKeyRefusal(loadSendToChatConfig()?.anthropic, {
            profileId: resolved.anthropicProfileId,
            configId: resolved.anthropicConfigId,
        }, process.env);
        if (keyRefusal) {
            logQueue(`dispatchStage: not sent — ${keyRefusal}`);
            throw new Error(keyRefusal);
        }
        // A missing named session is created from the item's spec before the first send.
        if (resolved.item) { this.ensureItemSession(resolved.item, resolved.session); }
        // The item whose retry waits the queue shows (unset for a dispatch that belongs to no item).
        const waitItem = resolved.item;
        // The record of this stage as sent (no item: none is kept).
        const sentRecord = waitItem ? this._beginSentRecord(waitItem, resolved.sentLabel) : undefined;
        // CTS scope: created here so the Stop button (`stopActiveItem`)
        // can cancel the in-flight round loop. Disposed in `finally` so
        // a stale token never lingers across dispatches.
        const cts = new vscode.CancellationTokenSource();
        const ctsKey = waitItem?.id ?? '';
        // A Continue / Stop / Resend while the turn runs bumps the item's epoch. The turn may still end
        // normally (the Agent SDK ends a turn whose tool call was cancelled): its result is then not the
        // stage's answer, and the frame that sent it must not go on (vscimpb54).
        const sendEpoch = this._epochOf(waitItem);
        this._activeAnthropicCts.set(ctsKey, cts);
        // The conversation this turn runs in is captured anew at its first message (vscimpb112).
        if (waitItem) { delete waitItem.turnSessionId; }
        try {
            // The prompt runs as the process position it belongs to (processRunContext).
            // Its tool calls run as this item: a wait for the user they open is shown on it (userWaits).
            // A prompt of the lane's process or a release-master event item carries the lane's release events
            // once (relevt1, services/releaseEventHooks.ts).
            const sentText = stageItem
                ? withStageDigest({ run: itemRun(stageItem), ofProcess: !!(stageItem.processRun || stageItem.process), ...(stageItem.agentMessage ? { agentMessage: stageItem.agentMessage } : {}) }, expandedText)
                : expandedText;
            const result = await runAsQueueItem(waitItem?.id, () => runInProcessPosition(resolved.processRun, () => runWithQueueRole(roleSource, () => AnthropicHandler.instance.sendMessage({
                userText: sentText,
                profile: coercedProfile,
                configuration,
                tools: ALL_SHARED_TOOLS,
                cancellationToken: cts.token,
                source: 'queue',
                // The item's named session, else the queue default, else `default`.
                ...(resolved.session ? { sessionKey: resolved.session } : {}),
                // The queue iteration (a per-iteration session keeps one conversation per key).
                ...(resolved.iterationKey ? { iterationKey: resolved.iterationKey } : {}),
                onRetryWait: (wait) => this._showSendWait(waitItem, wait),
                // The turn waits for its own background work, at most the item's (else the profile's) limit.
                ...(waitItem?.backgroundWaitLimitMinutes !== undefined ? { backgroundWaitLimitMinutes: waitItem.backgroundWaitLimitMinutes } : {}),
                onBackgroundWait: (state) => this._showBackgroundWait(waitItem, state),
                // The user's controls of the wait (the editor's and @CHAT's buttons, Continue's choices).
                onBackgroundWaitControl: (control) => {
                    if (!waitItem) { return; }
                    if (control) { this._backgroundControls.set(waitItem.id, control); } else { this._backgroundControls.delete(waitItem.id); }
                },
                // The conversation the turn runs in: a resend after a hard interrupt continues it (vscimpb112).
                onTurnSessionId: (sid) => {
                    if (!waitItem || waitItem.turnSessionId === sid) { return; }
                    waitItem.turnSessionId = sid;
                    this.persist();
                },
                ...(resolved.continueSessionId ? { continueSessionId: resolved.continueSessionId } : {}),
                ...(resolved.resumeConversation ? { resumeConversation: resolved.resumeConversation } : {}),
                // The stage as sent, for the Recent Prompts panel's As sent view (utils/sentPrompts.ts).
                ...(sentRecord ? { onPromptComposed: (sent: { systemPrompt: string; userMessage: string }) => this._fillSentRecord(sentRecord, sent) } : {}),
            }))), waitItem ? itemRun(waitItem) : undefined).catch((err: unknown) => {
                // The turn of a soft-interrupted item ended without our cancel (the SDK process ended):
                // the item becomes interrupted, its run stays paused (vscimpb112).
                if (waitItem && waitItem.status === 'sending' && !cts.token.isCancellationRequested
                    && SoftInterruptRegistry.instance.stateOf(waitItem.id) !== undefined) {
                    this._softTurnLost(waitItem, err instanceof Error ? err.message : String(err));
                    return undefined;
                }
                throw err;
            });
            if (result === undefined) {
                return { answerText: '', superseded: true };
            }
            // The turn ended by itself within the soft interrupt's wait: the stage is done, the run stays paused.
            if (waitItem && SoftInterruptRegistry.instance.stateOf(waitItem.id) !== undefined && !SoftInterruptRegistry.instance.hasLiveHold(waitItem.id)) {
                SoftInterruptRegistry.instance.clear(waitItem.id);
                logQueue(`Item ${waitItem.id}: its turn ended within the soft interrupt's wait — the stage is done, the run stays paused`);
            }
            if (dispatchWasSuperseded(sendEpoch, this._epochOf(waitItem))) {
                logQueue(`dispatchStage: the turn of ${waitItem?.id ?? '(no item)'} ended after an explicit Continue / Stop / Resend — its result is not taken as the stage's answer`);
                if (waitItem) { this._addItemSendUsage(waitItem, result.usage); }
                return { answerText: result.text, superseded: true };
            }
            // The user interrupted the turn's wait and moved on (vscimpb82): the turn ended with its note, and
            // the item steps back behind the next item of its lane instead of going on with its next stage.
            if (waitItem && this._waitInterrupted.delete(waitItem.id)) {
                this._addItemSendUsage(waitItem, result.usage);
                this._stepBackAfterWaitInterrupt(waitItem);
                return { answerText: result.text, superseded: true };
            }
            // The turn handed a lease claim over (leasewait1): the item waits for it, then sends this stage again.
            if (waitItem?.leaseWork?.handOver && !waitItem.leaseWork.handOver.resume) {
                this._addItemSendUsage(waitItem, result.usage);
                this._stepBackForLeaseHandOver(waitItem);
                return { answerText: result.text, superseded: true };
            }
            if (stageForAnswer) {
                stageForAnswer.answerText = result.text;
                if (waitItem && stageForAnswer === waitItem) {
                    // A turn that ended with background work still running: its answer (the hint in it) shows red.
                    // The todo's own profile, when it named one: the answer chip names it (vscimpb174).
                    recordRepetitionAnswer(waitItem, result.text, resolveRepeatCount, new Date(), result.backgroundLeft === true, this._walkTodoProfile(waitItem), waitItem.todoClaim?.claimedAt);
                    if (result.backgroundLeft) { waitItem.answerBackgroundLeft = true; } else { delete waitItem.answerBackgroundLeft; }
                }
            }
            if (waitItem) { this._addItemSendUsage(waitItem, result.usage); }
            // Propagate responseValues on EVERY direct answer — pre-prompt,
            // main prompt, each repeat, follow-up — so chat-variable setting and
            // TODO analysis run on all final answers, not only the last stage.
            this._propagateDirectAnswer(result.text, waitItem);
            this._clearRetryOnDispatchSuccess(waitItem);
            // A turn that succeeds on the profile: a limit parked for it no longer holds (rmcfollow9).
            this._releaseLimitParkedFor(profile.id);
            return { answerText: result.text };
        } finally {
            this._showSendWait(waitItem, null);
            this._showBackgroundWait(waitItem, undefined);
            if (waitItem) { this._backgroundControls.delete(waitItem.id); }
            if (this._activeAnthropicCts.get(ctsKey) === cts) {
                this._activeAnthropicCts.delete(ctsKey);
            }
            cts.dispose();
        }
    }

    /**
     * A stage dispatch just succeeded — clear the retry backoff cascade on the
     * currently-sending item so a *later* failure (e.g. a subsequent
     * repetition) starts a fresh cascade at 30s instead of continuing a stale
     * one. Only touches the retry bookkeeping (attempt + countdown); if there
     * is nothing to clear this is a cheap no-op and no change event fires.
     */
    /**
     * Show (or clear, `wait === null`) the retry wait a direct send is in on
     * its queue item, so the queue editor says "rate limited until …" instead
     * of a silent SENDING. Persisted like every item change, but only
     * meaningful while the item is `sending`.
     */
    private _showSendWait(item: QueuedPrompt | undefined, wait: RetryWait | null): void {
        if (!item) { return; }
        const live = this._items.find(i => i.id === item.id) ?? item;
        if (wait === null) {
            if (live.sendWait === undefined) { return; }
            delete live.sendWait;
        } else {
            live.sendWait = {
                kind: wait.kind,
                until: new Date(wait.untilMs).toISOString(),
                attempt: wait.attempt,
            };
            logQueue(`Item ${live.id}: ${wait.kind === 'rate_limit' ? 'rate limited' : 'API busy'} — attempt ${wait.attempt} at ${live.sendWait.until}`);
        }
        this.persist();
        this._onDidChange.fire();
    }

    /**
     * Show (or clear, `undefined`) what a turn of the item waits for in the
     * background: persisted, so the editor shows it after a reload too.
     */
    private _showBackgroundWait(item: QueuedPrompt | undefined, state: BackgroundWaitState | undefined): void {
        if (!item) { return; }
        const live = this._items.find(i => i.id === item.id) ?? item;
        if (state === undefined) {
            if (live.backgroundWait === undefined) { return; }
            delete live.backgroundWait;
            logQueue(`Item ${live.id}: the background wait is over`);
        } else {
            const changed = JSON.stringify(live.backgroundWait) !== JSON.stringify(state);
            if (!changed) { return; }
            // The wait begins again after a message the user wrote into it (the direct transports end the
            // wait for the message's turn): shown as resumed.
            if (live.backgroundWait === undefined) {
                const written = lastOpenWaitMessage(live.waitMessages, 'background');
                if (written) { written.resumed = true; }
            }
            live.backgroundWait = state;
            logQueue(`Item ${live.id}: waiting for ${state.items.length} background item(s) since ${state.since}, limit ${state.limitMinutes} min`);
        }
        this.persist();
        this._onDidChange.fire();
    }

    /** What a turn of item `id` waits for in the background, while it waits. */
    backgroundWaitOf(id: string): BackgroundWaitState | undefined {
        return this._items.find(i => i.id === id)?.backgroundWait;
    }

    /** The controls of the background wait of the sending item `id`, while it waits. */
    private _backgroundControlOf(id: string): BackgroundWaitControl | undefined {
        const item = this._runningTurnItem(id);
        if (!item || !item.backgroundWait) { return undefined; }
        return this._backgroundControls.get(id);
    }

    /** Wait without limit for the background work item `id`'s turn waits for. Answers whether it waited. */
    waitWithoutLimit(id: string): boolean {
        const control = this._backgroundControlOf(id);
        if (!control) { return false; }
        logQueue(`Item ${id}: wait without limit for its background work (the user's choice)`);
        control.waitWithoutLimit();
        return true;
    }

    /** Start the background-wait limit of item `id` again from now. Answers whether it waited. */
    keepWaitingForBackground(id: string): boolean {
        const control = this._backgroundControlOf(id);
        if (!control) { return false; }
        logQueue(`Item ${id}: keep waiting for its background work, the limit again from now (the user's choice)`);
        control.keepWaiting();
        return true;
    }

    /**
     * Stop waiting for the background work of item `id`: its turn ends with the
     * still-running hint and the queue goes on with the next stage or item. Answers whether it waited.
     */
    stopBackgroundWait(id: string): boolean {
        const control = this._backgroundControlOf(id);
        if (!control) { return false; }
        logQueue(`Item ${id}: stop waiting for its background work (the user's choice)`);
        control.stop();
        return true;
    }

    // ----- A message to the item's waiting turn (vscimpb173) ------------------

    /** The messages the user wrote to item `id`'s waiting turn. */
    waitMessagesOf(id: string): ItemWaitMessage[] {
        return this._items.find(i => i.id === id)?.waitMessages ?? [];
    }

    /** The session item `id`'s running turn runs in (a sending item, a running chat send); undefined when none runs. */
    runningSessionOf(id: string): string | undefined {
        const item = this._runningTurnItem(id);
        if (!item) { return undefined; }
        return this._turnSessionOf(item);
    }

    /** The session a running turn runs in: a chat send's own, a queue item's resolved one. */
    private _turnSessionOf(item: QueuedPrompt): string {
        return item.status === CHAT_STATUS ? canonicalSessionName(item.session ?? 'chat') : this.anthropicSessionOf(item);
    }

    /** Whether a message can go into the running prompt of item `id`: an Agent SDK query runs in its session. */
    canMessageRunningItem(id: string): boolean {
        const session = this.runningSessionOf(id);
        return !!session && canUpdateRunningPrompt(session);
    }

    // ----- Messages as queue items (07_cex2; utils/agentMessages.ts, services/agentMessageDelivery.ts) -----

    /** An event joined to the event item of its release still waiting in `run` (the texts and data together); undefined: none waits. */
    private _joinEvent(run: string, meta: AgentMessageMeta): QueuedPrompt | undefined {
        const target = eventItemToJoin(this._items.map((i) => ({ id: i.id, run: itemRun(i), status: i.status, agentMessage: i.agentMessage, item: i })), run, meta.release)?.item;
        if (!target?.agentMessage) { return undefined; }
        const waiting = { meta: target.agentMessage, body: target.agentMessage.body ?? '' };
        const next = { meta, body: meta.body ?? '' };
        // A dependency update of a PRM the item already holds is one update, listing every todo (services/dependencyEvents.ts).
        const joined = mergeDependencyUpdate(waiting, next) ?? combineEvents(waiting, next);
        target.agentMessage = { ...joined.meta, body: joined.body };
        target.originalText = messageText(target.agentMessage, joined.body);
        target.expandedText = target.originalText;
        logQueue(`Item ${target.id}: an event of ${meta.release} joins it (${target.agentMessage.events} events)`);
        this.persist();
        this._onDidChange.fire();
        return target;
    }

    /** The sending item of `run` whose turn waits in tomAi_waitFor (delivery rule 1). */
    waitingItemOfRun(run: string): QueuedPrompt | undefined {
        const lane = normalizeRun(run);
        return this._items.find((i) => i.status === 'sending' && i.waitingFor !== undefined && itemRun(i) === lane);
    }

    /** The sending item of `run` whose running turn takes a message (delivery rule 2: the Agent SDK). */
    runningMessageTakerOfRun(run: string): QueuedPrompt | undefined {
        const lane = normalizeRun(run);
        return this._items.find((i) => i.status === 'sending' && itemRun(i) === lane && this.canMessageRunningItem(i.id));
    }

    /** The message items of `run` not yet sent (oldest first). */
    waitingMessagesOfRun(run: string): QueuedPrompt[] {
        const lane = normalizeRun(run);
        return this._items.filter((i) => i.agentMessage && itemRun(i) === lane && (i.status === 'pending' || i.status === 'staged'));
    }

    /** Replace the text of a waiting reminder item (a reminder is replaced, never stacked). */
    replaceReminder(id: string, body: string, exchanges: readonly string[]): boolean {
        const item = this._items.find((i) => i.id === id && i.agentMessage?.kind === 'reminder' && i.status === 'pending');
        if (!item?.agentMessage) { return false; }
        item.agentMessage = { ...item.agentMessage, exchanges: [...exchanges], body };
        item.originalText = messageText(item.agentMessage, body);
        item.expandedText = item.originalText;
        this.persist();
        this._onDidChange.fire();
        return true;
    }

    /**
     * The system aspect `agent_role` (07_cex3) at item level: the run's role in its groups (collaborator, supervisor,
     * supervisor-with-parent); removed when the run talks to nobody.
     */
    private _setAgentRoleAspect(item: QueuedPrompt): void {
        let choice: string | undefined;
        try { choice = agentRoleSource?.(itemRun(item)); } catch { choice = undefined; }
        if (choice) {
            item.guidelines = { ...(item.guidelines ?? {}), [AGENT_ROLE_ASPECT]: choice };
        } else if (item.guidelines?.[AGENT_ROLE_ASPECT]) {
            const { [AGENT_ROLE_ASPECT]: _r, ...rest } = item.guidelines;
            item.guidelines = Object.keys(rest).length ? rest : undefined;
        }
    }

    /** The item's `prompt-origin-*` chat variables in its run, as it is sent (09_cex9). */
    private _setPromptOriginVariables(item: QueuedPrompt): void {
        const store = chatVariables();
        if (!store || !item.promptOrigin) { return; }
        try { store.withRun(itemRun(item), () => store.setCustomBulk(promptOriginVariables(item.promptOrigin!), 'agent')); } catch (err) {
            logQueue(`Item ${item.id}: the prompt-origin variables were not set: ${err instanceof Error ? err.message : String(err)}`);
        }
    }

    /** A message item's chat variables in its run, as it is sent. */
    private _setMessageVariables(item: QueuedPrompt): void {
        if (!item.agentMessage) { return; }
        const store = chatVariables();
        if (!store) { return; }
        try { store.withRun(itemRun(item), () => store.setCustomBulk(messageChatVariables(item.agentMessage!), 'agent')); } catch (err) {
            logQueue(`Item ${item.id}: the message variables were not set: ${err instanceof Error ? err.message : String(err)}`);
        }
    }

    /**
     * The user writes `text` into the running prompt of the sending item `id`, from the speech bubble of its
     * header: another user message of the running Agent SDK conversation (services/agentSdkLiveInputs.ts), which
     * the agent answers in the same turn. Kept on the item (`wait-messages`, `into: running`) with its answer.
     * Answers the session, the item's run and the answer to come (the caller shows it as a chat send of source
     * `update`, in that run's tab).
     */
    messageRunningItem(id: string, text: string): { ok: true; session: string; run: string; answer: Promise<string> } | { ok: false; reason: string } {
        const item = this._runningTurnItem(id);
        if (!item) { return { ok: false, reason: 'The item is not running.' }; }
        const problem = waitMessageProblem(text);
        if (problem) { return { ok: false, reason: problem }; }
        const session = this._turnSessionOf(item);
        const pushed = sendUpdateToRunningPrompt(session, text.trim());
        if (!pushed) { return { ok: false, reason: `No Agent SDK prompt runs in session ${session} now: only an Agent SDK prompt takes a message while it runs.` }; }
        const message: ItemWaitMessage = { at: new Date().toISOString(), into: 'running', text: text.trim() };
        item.waitMessages = withWaitMessage(item.waitMessages, message);
        pushed.answer.then((answer) => {
            message.answer = keptAnswer(answer);
            this.persist();
            this._onDidChange.fire();
        }).catch(() => undefined);
        logQueue(`Item ${id}: the user wrote into its running prompt (session ${session}): ${message.text.split('\n')[0].slice(0, 80)}`);
        const run = itemRun(item);
        try {
            const now = Date.now();
            appendQuestionLogEntry({
                tool: 'message to a running prompt',
                title: `Written from queue item ${id} into session ${session}`,
                questions: [],
                answer: message.text,
                source: 'queue item',
                askedAt: now,
                answeredAt: now,
                run,
            });
        } catch { /* the journal is best effort */ }
        this.persist();
        this._onDidChange.fire();
        return { ok: true, session, run, answer: pushed.answer };
    }

    /** Whether a message can be written to item `id` now: its turn waits in tomAi_waitFor or for its background work. */
    canMessageWaitingItem(id: string): boolean {
        const item = this._runningTurnItem(id);
        if (!item) { return false; }
        return item.waitingFor !== undefined || (item.backgroundWait !== undefined && this._backgroundControls.get(id)?.message !== undefined);
    }

    /**
     * The user writes `text` to the waiting turn of the sending item `id`, from the item itself: it goes to the
     * item's own turn (its session and run, no chat send) — a tomAi_waitFor call returns with it (`message`) and
     * the agent waits on; a turn waiting for its background work gets it as its next user message and waits on
     * after its answer. The message is kept on the item, logged to the Q&A journal and to NOTIFICATIONS.
     */
    messageWaitingItem(id: string, text: string): { ok: true; into: ItemWaitMessage['into'] } | { ok: false; reason: string } {
        const item = this._runningTurnItem(id);
        if (!item) { return { ok: false, reason: 'The item is not running.' }; }
        const problem = waitMessageProblem(text);
        if (problem) { return { ok: false, reason: problem }; }
        const message: ItemWaitMessage = { at: new Date().toISOString(), into: item.waitingFor ? 'waitFor' : 'background', text: text.trim() };
        if (item.waitingFor) {
            // Recorded first: the wait's end fires the change the editor draws from.
            item.waitMessages = withWaitMessage(item.waitMessages, message);
            if (!WaitForRegistry.instance.message(id, message.text)) {
                item.waitMessages = item.waitMessages.filter((m) => m !== message);
                return { ok: false, reason: 'The item no longer waits.' };
            }
        } else {
            const control = item.backgroundWait ? this._backgroundControls.get(id) : undefined;
            if (!control) { return { ok: false, reason: 'The item no longer waits.' }; }
            if (!control.message) { return { ok: false, reason: 'This transport takes no message into a waiting turn.' }; }
            const sent = control.message(message.text);
            if (!sent) { return { ok: false, reason: 'The item no longer waits.' }; }
            item.waitMessages = withWaitMessage(item.waitMessages, message);
            // The agent's answer (the Agent SDK knows it): kept with the message; the wait goes on after it.
            sent.answer?.then((answer) => {
                message.answer = keptAnswer(answer);
                if (this._items.find(i => i.id === id)?.backgroundWait) { message.resumed = true; }
                this.persist();
                this._onDidChange.fire();
            }).catch(() => undefined);
        }
        logQueue(`Item ${id}: the user wrote to its waiting turn (${message.into === 'waitFor' ? 'tomAi_waitFor' : 'background work'}): ${message.text.split('\n')[0].slice(0, 80)}`);
        const run = itemRun(item);
        try {
            const now = Date.now();
            appendQuestionLogEntry({
                tool: message.into === 'waitFor' ? 'message to a waiting turn (tomAi_waitFor)' : 'message to a waiting turn (background work)',
                title: `Written from queue item ${id}${item.waitingFor ? `, waiting: ${item.waitingFor.reason}` : ''}`,
                questions: [],
                answer: message.text,
                source: 'queue item',
                askedAt: now,
                answeredAt: now,
                run,
            });
        } catch { /* the journal is best effort */ }
        emitNotifications([{
            type: 'message',
            run,
            who: { kind: 'user' },
            user: {
                kind: message.into,
                title: message.text.split('\n')[0].slice(0, 120),
                details: [`To the waiting turn of queue item ${id} (${message.into === 'waitFor' ? 'tomAi_waitFor' : 'its background work'})`, ...message.text.split('\n').slice(0, 20)],
                queueItemId: id,
            },
        }]);
        this.persist();
        this._onDidChange.fire();
        return { ok: true, into: message.into };
    }

    // ----- tomAi_waitFor (vscimpb82; src/utils/waitFor.ts) -------------------

    /**
     * A turn of item `id` starts (`state`) or stops (undefined) waiting in
     * tomAi_waitFor: the item shows it; an interrupted wait marks the item to
     * step back when its turn ends.
     */
    private _onWaitForChange(id: string | undefined, state: WaitForState | undefined, outcome?: string): void {
        if (!id) { this._onDidChange.fire(); return; }
        const live = this._items.find(i => i.id === id);
        if (!live) { return; }
        if (state) {
            live.waitingFor = state;
            // The agent waits again after a message the user wrote into its wait: shown as resumed.
            const written = lastOpenWaitMessage(live.waitMessages, 'waitFor');
            if (written) { written.resumed = true; }
            logQueue(`Item ${id}: its turn waits until ${state.until} — ${state.reason}`);
        } else {
            if (live.waitingFor === undefined) { return; }
            delete live.waitingFor;
            logQueue(`Item ${id}: its wait ended (${outcome ?? 'ended'})`);
        }
        this.persist();
        this._onDidChange.fire();
    }

    /** What a turn of item `id` waits for in tomAi_waitFor, while it waits. */
    waitForOf(id: string): WaitForState | undefined {
        return this._runningTurnItem(id)?.waitingFor;
    }

    /**
     * Interrupt the wait of the sending item `id` and move on (decision (a)):
     * the tool answers that the user interrupted it, the agent ends its turn
     * with a note of what is still to do, and the item then steps back behind
     * the next item of its lane. Answers whether it waited.
     */
    interruptWaitFor(id: string): boolean {
        const item = this._runningTurnItem(id);
        if (!item) { return false; }
        // A chat send ends with its turn: there is no queue place to step back to.
        if (item.status === CHAT_STATUS) {
            if (!WaitForRegistry.instance.interrupt(id)) { return false; }
            logQueue(`Chat send ${id}: the user interrupted its wait — the agent ends its turn with a note`);
            return true;
        }
        this._waitInterrupted.add(id);
        if (!WaitForRegistry.instance.interrupt(id)) {
            this._waitInterrupted.delete(id);
            return false;
        }
        logQueue(`Item ${id}: the user interrupted its wait and moved on — it steps back when its turn ends`);
        return true;
    }

    /**
     * After the turn whose wait the user interrupted: the item goes back to
     * pending behind the next pending item of its lane (staged when none
     * follows, so it does not run again at once), its counters, run id and
     * answers kept; when it runs again its last stage is sent again with
     * WAIT_RESUME_NOTE (`resumeAfterWait`). The lane goes on.
     */
    private _stepBackAfterWaitInterrupt(item: QueuedPrompt): void {
        const live = this._items.find(i => i.id === item.id) ?? item;
        // This frame's dispatch is over; a frame still holding the item stands down.
        this._itemEpochs.set(live.id, (this._itemEpochs.get(live.id) ?? 0) + 1);
        const target = yieldTarget(this._laneItemsOf(live), live);
        if (target) { this._items = orderForYield(this._items, live, target); }
        live.status = target ? 'pending' : 'staged';
        live.resumeAfterWait = true;
        live.awaitingAnswer = false;
        live.inFlightRepetition = undefined;
        live.yieldAfterIteration = undefined;
        delete live.waitingFor;
        logQueue(target
            ? `Item ${live.id}: after its interrupted wait it steps back behind ${target.id}; it resumes after it`
            : `Item ${live.id}: after its interrupted wait nothing follows in its lane — held as staged until sent again`);
        this.persist();
        this._onDidChange.fire();
        setTimeout(() => { void this.sendNext(); }, 0);
    }

    /** Add one stage's usage to the item's run sum (`sendUsage`), so the queue editor shows it while the item runs. */
    private _addItemSendUsage(item: QueuedPrompt, usage: LiveTrailTokenCounts | undefined): void {
        const live = this._items.find(i => i.id === item.id) ?? item;
        const next = addStageUsage(live.sendUsage, usage);
        if (next === live.sendUsage) { return; }
        live.sendUsage = next;
        this.persist();
        this._onDidChange.fire();
    }

    private _clearRetryOnDispatchSuccess(item?: QueuedPrompt): void {
        const sending = item ?? this._items.find(i => i.status === 'sending');
        if (!sending) { return; }
        if (sending.retryAttempt === undefined && sending.retryUntil === undefined) { return; }
        clearRetryBookkeeping(sending);
        this.persist();
    }

    /**
     * Delegates to the shared `itemHasInFlightProgress` helper in
     * `queueErrorTransitions.ts` — kept as a thin private wrapper so
     * call sites in this file stay readable. See the helper's doc
     * comment for the contract.
     */
    private _itemHasInFlightProgress(item: QueuedPrompt): boolean {
        return itemHasInFlightProgress(item);
    }

    /**
     * The pause gate, checked just before a further prompt of `item` would go
     * out: with auto-send off, an item that has already sent a prompt holds
     * here in `sending` (SENDING (PAUSED)), and turning auto-send on resumes
     * it. The first prompt always goes out, which is how Send Now runs an item
     * while the queue is paused.
     */
    private _pauseBeforeNextDispatch(item: QueuedPrompt): boolean {
        // The item's run's auto-send (settings per run).
        if (!pausesBeforeNextDispatch(this._autoSendFor(item), item)) { return false; }
        // Between prompts and paused: none is in flight, so the item is idle
        // (its header goes amber).
        item.awaitingAnswer = false;
        item.inFlightRepetition = undefined;
        logQueue(`dispatchNext: run ${laneOf(item)} paused, leaving item ${item.id} in 'sending' with progress preserved`);
        return true;
    }

    /**
     * If `sending` is one iteration of a template-repeat sequence and
     * more iterations remain, enqueue the next one as a fresh pending
     * item with `templateRepeatIndex` advanced by one. Returns `true`
     * iff an iteration was actually enqueued.
     *
     * Called from every completion site:
     *  - manual continue (`continueSending`),
     *  - `sendItem` completion,
     *  - `_resumePausedSendingItem` completion,
     *  - `resendLastPrompt` completion.
     *
     * The last three were missing prior to this method and caused
     * Anthropic items with `templateRepeatCount > 1` to terminate
     * after the first iteration — so retrying the same prompt after
     * an error appeared to "always start at iteration 1 again" instead
     * of continuing the outer loop.
     */
    /**
     * Take up the inbox files other quests' windows wrote for this window's
     * workspace (tomAi_sendItemToQuest; src/utils/questInbox.ts): claim each
     * by renaming it (so a second window on the quest leaves it), queue it as
     * an item with this queue's defaults, delete it. A file that cannot be
     * read is set aside as `<file>.rejected`. Answers how many were queued.
     */
    async takeInbox(): Promise<number> {
        if (this._takingInbox) { return 0; }
        // Silenced (vscimpb187): incoming items wait in the inbox until the silence is lifted.
        if (this._silence) { return 0; }
        const folder = getQueueFolder();
        if (!folder || !fs.existsSync(folder)) { return 0; }
        this._takingInbox = true;
        let taken = 0;
        try {
            const host = os.hostname();
            const workspace = getWorkspaceName();
            const files = [...listInboxFiles(folder, host, workspace), ...listStaleClaims(folder, host, workspace, Date.now())];
            for (const file of files) {
                const claimed = claimInboxFile(folder, file, getWindowStatusWindowId());
                if (!claimed) { continue; }
                const parsed = parseInboxItem(fs.readFileSync(claimed, 'utf-8'));
                if (!parsed.ok) {
                    const aside = rejectClaimedFile(claimed);
                    logQueue(`Inbox file ${file} rejected (${parsed.error}); kept as ${path.basename(aside)}`);
                    continue;
                }
                await this._queueInboxItem(parsed.item, file);
                fs.rmSync(claimed, { force: true });
                taken += 1;
            }
        } catch (err) {
            logQueueError('inbox', err);
        } finally {
            this._takingInbox = false;
        }
        return taken;
    }

    /**
     * Queue one inbox item with this queue's defaults (what the sender left
     * unset stays unset). Its new session is created now, before the first
     * send. A profile or session this window does not have makes the item an
     * error — queued all the same, so its done-notification tells the sender.
     */
    /** A control item from another quest's inbox file: queued in its run (else `default`); it acts when its lane reaches it. */
    private async _queueInboxControlItem(inbox: InboxItem, control: QueueControl, file: string): Promise<void> {
        const run = inbox.run && questRunExists(WsPaths.getWorkspaceQuestId() || 'default', inbox.run) ? inbox.run : DEFAULT_RUN;
        const opts = { originalText: inbox.text, control, run, runIsExplicit: true, deferSend: true, initialStatus: 'pending' as const,
            from: { quest: inbox.from.quest, ...(inbox.from.run ? { run: inbox.from.run } : {}), windowId: inbox.from.windowId, host: inbox.from.host, sentAt: inbox.from.sentAt } };
        const item = inbox.position === 'next' ? await this.enqueueNext(opts) : inbox.position === 'top' ? await this.enqueueTop(opts) : await this.enqueue(opts);
        logQueue(`Inbox item ${file}: control item ${item.id} (${control.kind}) from ${inbox.from.quest} queued in run ${run}`);
    }

    private async _queueInboxItem(inbox: InboxItem, file: string): Promise<void> {
        // A control item another quest sent (vscimpb187): queued as one in the named run, without session or profile.
        if (inbox.control) { await this._queueInboxControlItem(inbox, inbox.control, file); return; }
        // A release event another quest's window sent follows the event rules here (relevt1): a turn, the front of the
        // lane for an urgent kind, the lane's digest, a burst item — not an item of its own at the end of the lane.
        if (inbox.agentMessage?.kind === 'event') {
            const run = inbox.run && questRunExists(WsPaths.getWorkspaceQuestId() || 'default', inbox.run) ? inbox.run : DEFAULT_RUN;
            if (await intakeInboxEvent(run, inbox.text, inbox.agentMessage)) { logQueue(`Inbox item ${file}: an event from ${inbox.from.quest}, placed in run ${run}`); return; }
        }
        const section = loadSendToChatConfig()?.anthropic as ProfileSection | undefined;
        const folder = this.sessionsFolder();
        const conversion = planInboxConversion(inbox, {
            profileExists: (id) => !!lookupProfile(section, id),
            readSession: (name) => readSession(folder, name),
            now: new Date(),
            token: randomUUID().slice(0, 8),
            runExists: (run) => questRunExists(WsPaths.getWorkspaceQuestId() || 'default', run),
        });
        let error = conversion.error;
        let created: string | undefined;
        if (!error && conversion.createSession) {
            const c = conversion.createSession;
            const model = c.profile ? lookupProfile(section, c.profile)?.model : undefined;
            const made = createSession(folder, c.name, {
                basedOn: c.basedOn,
                mode: c.mode,
                ...(c.profile ? { profile: { id: c.profile, ...(model ? { model } : {}) } } : {}),
                ...(c.contributesToTrailAndMemory !== undefined ? { contributesToTrailAndMemory: c.contributesToTrailAndMemory } : {}),
            });
            if (made.ok) { created = c.name; } else { error = made.error; }
        }
        // An item another quest sends is deliberate: it is queued even when its todos already are.
        // `queueNext` (the todo panel's "next", vscimpb139): sent next; `queueTop` (its "top", vscimpb181): the front of its run's queue.
        // Its run: the one the sender named, else `default` (vscimpb168) — never this window's current run, nor a
        // process position the take-up happens to run in: a delivered item does not land in the run the user works on.
        const { queueNext, queueTop, ...named } = conversion.enqueue;
        const asQueued = { ...named, run: named.run ?? DEFAULT_RUN, runIsExplicit: true as const };
        const withoutSession = { ...asQueued, session: undefined, temporarySession: undefined, allowDuplicateTodo: true };
        let item: QueuedPrompt;
        try {
            item = error
                ? await this.enqueue({ ...withoutSession, initialStatus: 'staged', deferSend: true })
                : queueNext
                    ? await this.enqueueNext({ ...asQueued, allowDuplicateTodo: true })
                    : queueTop
                        ? await this.enqueueTop({ ...asQueued, initialStatus: 'pending', allowDuplicateTodo: true })
                        : await this.enqueue({ ...asQueued, initialStatus: 'pending', allowDuplicateTodo: true });
        } catch (refused) {
            // The item's profile cannot continue the session's conversation (sessionRefusal).
            error = (refused as Error).message;
            if (created && conversion.createSession?.temporary) { this._deleteTemporarySession(created); }
            // A refused process item (the default lane, a process that does not fit its todo) is kept as a plain error item.
            item = await this.enqueue({
                ...withoutSession, initialStatus: 'staged', deferSend: true,
                ...(withoutSession.process ? { process: undefined, originalText: `(process item: ${withoutSession.process.id} on ${withoutSession.process.todo})` } : {}),
            });
        }
        if (error) {
            applyErrorTransition(item, `Sent by ${inbox.from.quest}: ${error}`);
            this.persist();
            this._onDidChange.fire();
            logQueue(`Inbox item from ${inbox.from.quest} (${file}) queued as error ${item.id}: ${error}`);
            await this._itemFinished(item, { kind: 'error', message: item.error ?? error });
            return;
        }
        logQueue(`Inbox item from ${inbox.from.quest} (${file}) queued as ${item.id}${created ? ` in new session ${created}` : ''}`);
    }

    /**
     * Everything that follows an item reaching `sent`: its next template
     * iteration, or — when it was the last — its done-notification and the
     * clean-up of a temporary session. Called on every completion path,
     * before the queue decides whether to advance (so a "pause after this"
     * the notification takes over is already moved).
     */
    private async _afterItemDone(sending: QueuedPrompt, reason: string): Promise<void> {
        const nextIteration = await this._enqueueNextTemplateIterationIfNeeded(sending, reason);
        if (nextIteration) { return; }
        await this._itemFinished(sending, { kind: 'done' });
    }

    /**
     * The item is finished — done, or ended in an error that will not recover:
     * queue its done-notification (once per run) ahead of every pending item,
     * and delete its temporary session unless the notification runs in it.
     */
    /**
     * The walk's next stage (04_cex1, walkstages1; utils/groupWalkStages.ts), sent inside the walk item as its
     * pre-prompts and follow-ups are: the finished prompt of the todo the last iteration ran, when it is completed; a
     * GROUP walk's group start before its first member and its group end once it is exhausted; a single todo's review
     * after it. Each is sent at most once (walkStagesDone). Answers the dispatch's outcome, or undefined when no stage
     * is due (the main stage goes on).
     */
    private async _runWalkStages(item: QueuedPrompt, mode: string, mainSentCount: number, questId: string, frame: symbol | undefined): Promise<DispatchOutcome | undefined> {
        const walk = parseTodoWalk(item.repeatCount);
        if (!walk) { return undefined; }
        const done: WalkStagesDone = { ...(item.walkStagesDone ?? {}) };
        const record = (id: string): (StageTodo & { comprised_of?: string[] }) | undefined => readStageTodo(questId, id);
        let next: { kind: WalkStageRunKind; todo: string; text: string; role?: string; session?: string } | undefined;
        // The todo the last iteration ran: its finished prompt, once it is completed.
        const last = mainSentCount > 0 ? item.repeatTodoId : undefined;
        if (last && !(done.finished ?? []).includes(last)) {
            const todo = record(last);
            const text = todo && readQuestTodoStatus(questId, last) === 'completed' && !todo.comprised_of ? todoFinishedText(todo, questId) : undefined;
            if (text) {
                done.finished = [...(done.finished ?? []), last];
                next = { kind: 'todo-finished', todo: last, text };
            }
        }
        if (walk.kind === 'group' && !next) {
            const group = record(walk.id);
            if (!done.start && mode === 'todo' && mainSentCount === 0) {
                done.start = true;
                // The group's work starts: its review todo, when the review setting says so (07_cex9).
                this._ensureGroupReview(questId, walk.quest ? `${walk.quest}/${walk.id}` : walk.id, itemRun(item));
                const text = group ? groupStartText(group, questId, walkStageAspect('group_start')) : undefined;
                if (text) { next = { kind: 'group-start', todo: walk.id, text }; }
            } else if (!done.end && mode === 'exhausted' && (mainSentCount > 0 || done.start)) {
                done.end = true;
                const text = group ? groupEndText(group, questId, walkStageAspect('group_end')) : undefined;
                if (text) { next = { kind: 'group-end', todo: walk.id, text }; }
            }
        }
        // A single todo whose review is on: its start noted as the item starts, the review sent after it (07_cex9).
        if (walk.kind === 'todo' && !next) {
            const reviewQuest = walk.quest ?? questId;
            if (!done.start && mainSentCount === 0) {
                done.start = true;
                this._singleTodoReview(item, reviewQuest, walk.id, true);
            } else if (done.start && !done.review && mode === 'exhausted' && mainSentCount > 0) {
                done.review = true;
                const text = this._singleTodoReview(item, reviewQuest, walk.id, false);
                if (text) { next = { kind: 'review', todo: walk.id, text, role: REVIEWER_ROLE, session: reviewerSessionName(item.run) }; }
            }
        }
        if (!next && JSON.stringify(done) === JSON.stringify(item.walkStagesDone ?? {})) { return undefined; }
        item.walkStagesDone = done;
        if (!next) { this.persist(); return undefined; }
        // A stage is a further prompt: held here when paused, as a member's turn would be.
        if (this._pauseBeforeNextDispatch(item)) {
            // Not sent: it is due again when the walk resumes.
            if (next.kind === 'todo-finished') { done.finished = (done.finished ?? []).filter((t) => t !== next!.todo); }
            if (next.kind === 'group-start') { delete done.start; }
            if (next.kind === 'group-end') { delete done.end; }
            if (next.kind === 'review') { delete done.review; }
            this.persist();
            return 'paused';
        }
        const runs = item.walkStageRuns ?? (item.walkStageRuns = []);
        runs.push({ ...next, quest: questId, at: new Date().toISOString() });
        logQueue(`MP dispatch: walk ${item.id} sends its stage ${walkStageLabel(next)}`);
        return this._dispatchWalkStage(item, runs.length - 1, frame);
    }

    /**
     * A walk stage left in flight (walkstages1), as the item's dispatch is entered again: answered, it is settled (a
     * group start's answer becomes the group's `last_answer`); not answered (a reload, a Stop, a failed send), it is
     * sent again. Undefined when nothing is left to do here.
     */
    private async _resumeWalkStage(item: QueuedPrompt, frame: symbol | undefined): Promise<DispatchOutcome | undefined> {
        const index = item.walkStageActive;
        const run = activeWalkStageRun(item);
        if (index === undefined || !run) { item.walkStageActive = undefined; return undefined; }
        if (!run.answeredAt) {
            logQueue(`MP dispatch: walk ${item.id} sends its stage ${walkStageLabel(run)} again (it had no answer)`);
            return this._dispatchWalkStage(item, index, frame);
        }
        item.walkStageActive = undefined;
        if (run.kind === 'group-start' && run.answerText?.trim()) {
            try { QUEST_TODO_ANSWER_PORT.writeLastAnswer(run.quest, run.todo, run.answerText.trim()); } catch (err) { logQueueError(`last_answer of ${run.todo}`, err); }
        }
        this.persist();
        this._onDidChange.fire();
        return undefined;
    }

    /** Send walk stage `index` of `item` (walkstages1): in the item's session (a review in the reviewer's), as its role. */
    private async _dispatchWalkStage(item: QueuedPrompt, index: number, frame: symbol | undefined): Promise<DispatchOutcome> {
        const run = item.walkStageRuns![index];
        item.walkStageActive = index;
        delete run.answeredAt;
        const todo = run.kind === 'todo-finished' ? run.todo : undefined;
        const transport = this.resolveStageTransport(item, undefined, todo);
        const resolved = {
            ...transport,
            ...(run.session ? { session: run.session } : {}),
            iterationKey: iterationKeyFor(item, run.kind === 'group-start' ? 'prePrompt' : 'followUp'),
            item,
        };
        const expanded = await runInProcessPosition(item.processRun, () => runWithQueueRole(this.stageRoleSource(item, 'main'), () => runWithTodoContext(this._todoContextOf(item, todo), () => this._buildExpandedText(
            run.text,
            undefined,
            { repeatCount: 1, repeatIndex: 0 },
            { templateRepeatCount: resolveRepeatCount(item.templateRepeatCount), templateRepeatIndex: item.templateRepeatIndex },
        ))));
        item.expandedText = expanded;
        item.sentAt = new Date().toISOString();
        item.awaitingAnswer = true;
        item.lastDispatched = {
            kind: 'walkStage',
            walkStageIndex: index,
            expandedText: expanded,
            transport: resolved.transport,
            anthropicProfileId: resolved.anthropicProfileId,
            anthropicConfigId: resolved.anthropicConfigId,
            iterationKey: resolved.iterationKey,
            dispatchedAt: new Date().toISOString(),
        };
        // On disk before it is sent: a restart meanwhile sends this stage again (pefix14).
        this.persist();
        this._onDidChange.fire();
        let dispatchResult: Awaited<ReturnType<typeof this.dispatchStage>>;
        try {
            dispatchResult = await this.dispatchStage(expanded, resolved, run);
        } catch (err) {
            // The item's error names the stage; Resend sends it again.
            if (err instanceof Error && !err.message.startsWith('Stage ')) { err.message = `Stage ${walkStageLabel(run)}: ${err.message}`; }
            throw err;
        }
        if (this._frameLostAfterDispatch(item, frame, dispatchResult)) { return 'paused'; }
        run.answeredAt = new Date().toISOString();
        this._onPromptSent.fire(item);
        logQueue(`Walk stage ${walkStageLabel(run)} of ${item.id} sent via ${resolved.transport}`);
        this.persist();
        this._onDidChange.fire();
        return await this.dispatchNextStageForSendingItem(item, frame);
    }

    private async _itemFinished(item: QueuedPrompt, outcome: ItemOutcome): Promise<void> {
        // Its leases go back when its work ended; a failed item keeps them (renewed) until it is retried or removed.
        if (outcome.kind !== 'error' && item.leaseWork?.held.length) { await this._releaseItemLeases(item); }
        // A process item that ended (done, or an error that will not recover): its settings go back (04_cex7).
        if (item.processSettings) { this._restoreProcessSettings(item, outcome.kind === 'error' ? 'failed' : 'ended'); this.persist(); }
        for (const listener of [...this._finishedListeners]) {
            try { listener(item, outcome); } catch (err) { logQueueError(`item-finished listener of ${item.id}`, err); }
        }
        // A group start's answer is the group's `last_answer` (04_cex1).
        if (outcome.kind === 'done' && item.walkStage?.kind === 'group-start' && item.answerText?.trim()) {
            try { QUEST_TODO_ANSWER_PORT.writeLastAnswer(item.walkStage.quest, item.walkStage.todo, item.answerText.trim()); } catch (err) { logQueueError(`last_answer of ${item.walkStage.todo}`, err); }
        }
        try {
            const ownQuest = WsPaths.getWorkspaceQuestId() || 'default';
            const plan = planDoneNotification(item as DoneNotificationItem, outcome, this._items, ownQuest, this._todoStatusLookup(ownQuest));
            const deleteSessionNow = deletesTemporarySession(item as DoneNotificationItem, plan);
            if (plan) {
                applyPlanToItem(item as DoneNotificationItem, plan);
                await this._deliverDoneNotification(item, plan, outcome);
            }
            if (deleteSessionNow && item.session) {
                item.temporarySession = false;
                this.persist();
                this._deleteTemporarySession(item.session);
            }
        } catch (err) {
            logQueueError(`done-notification of ${item.id}`, err);
        }
    }

    /** `${itemTodos}`: each todo's status now, archived todos included. */
    private _todoStatusLookup(ownQuest: string): { todoStatus(id: string): string | undefined } {
        return {
            todoStatus: (id) => {
                try {
                    // eslint-disable-next-line @typescript-eslint/no-require-imports
                    const qt = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
                    return qt.findTodoByIdRaw(ownQuest, id)?.status;
                } catch { return undefined; }
            },
        };
    }

    /** Who queued item `id` (QueuedPrompt.queuedBy), for the todo completion hook. */
    queuedByOf(id: string): QueuedBy | undefined {
        const q = this._items.find((i) => i.id === id)?.queuedBy;
        return q ? { ...q } : undefined;
    }

    /** Record who queued item `id` (a chat send the todo panel made with its Done notification box on). */
    setItemQueuedBy(id: string, queuedBy: QueuedBy | undefined): void {
        const item = this._items.find((i) => i.id === id);
        if (!item) { return; }
        if (queuedBy) { item.queuedBy = { ...queuedBy }; } else { delete item.queuedBy; }
        this.persist();
    }

    /** Queue a planned done notification: into this queue, or another quest's inbox. */
    private async _deliverDoneNotification(item: QueuedPrompt, plan: NonNullable<ReturnType<typeof planDoneNotification>>, outcome: ItemOutcome): Promise<void> {
        const ownQuest = WsPaths.getWorkspaceQuestId() || 'default';
        if (plan.targetQuest) {
            // Another quest: posted into its inbox, queued there with its own defaults in the named run.
            const posted = this._doneNotificationPoster()({
                quest: plan.targetQuest,
                run: plan.targetRun,
                text: plan.text,
                notificationOf: item.id,
                from: { quest: ownQuest, run: item.run || DEFAULT_RUN },
            });
            item.doneNotificationPosted = {
                quest: plan.targetQuest, run: plan.targetRun, file: posted.file, waiting: !posted.targetRunning, at: new Date().toISOString(),
            };
            this.persist();
            this._onDidChange.fire();
            logQueue(`Item ${item.id} finished (${outcome.kind}): done-notification posted to ${plan.targetQuest} / ${plan.targetRun}`
                + `${posted.targetRunning ? '' : ' (no window of that quest is running: it waits in its inbox)'}`);
        } else {
            this.persist();
            const notification = await this.enqueue({
                run: plan.targetRun,
                ...(plan.explicitRun ? { runIsExplicit: true } : {}),
                originalText: plan.text,
                position: plan.position,
                initialStatus: 'pending',
                deferSend: true,
                transport: plan.transport,
                anthropicProfileId: plan.anthropicProfileId,
                anthropicConfigId: plan.anthropicConfigId,
                ...(plan.session ? { session: plan.session } : {}),
                pauseAfter: plan.pauseAfter,
                notificationOf: plan.notificationOf,
                temporarySession: plan.temporarySession,
                ...(item.from ? { from: item.from } : {}),
            });
            logQueue(`Item ${item.id} finished (${outcome.kind}): done-notification ${notification.id} queued next in run ${notification.run ?? DEFAULT_RUN}`);
        }
    }

    /** Posts a done notification into another quest's inbox; replaceable for tests. */
    private _postDoneNotification?: DoneNotificationPoster;

    /** Set the poster of done notifications for other quests (tests); undefined restores the live one. */
    setDoneNotificationPoster(poster: DoneNotificationPoster | undefined): void {
        this._postDoneNotification = poster;
    }

    private _doneNotificationPoster(): DoneNotificationPoster {
        if (this._postDoneNotification) { return this._postDoneNotification; }
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { liveQuestSendAccess } = require('../tools/chat-enhancement-tools') as typeof import('../tools/chat-enhancement-tools');
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { postInboxItem } = require('../tools/send-to-quest-tools') as typeof import('../tools/send-to-quest-tools');
        return (n) => postInboxItem(liveQuestSendAccess, n.quest, {
            text: n.text,
            run: n.run,
            notificationOf: n.notificationOf,
            from: { ...n.from, ...liveQuestSendAccess.sender(), sentAt: new Date().toISOString() },
        });
    }

    /**
     * Delete a temporary session: its file and its whole storage — history,
     * trails, live trail, tool results (src/services/sessionStorage.ts).
     */
    private _deleteTemporarySession(name: string): void {
        if (isRunDefaultSession(name) || name === 'chat') { return; }
        try {
            const folder = this.sessionsFolder();
            const result = deleteSession(folder, name);
            if (!result.ok) { logQueue(`Temporary session ${name} kept: ${result.error}`); return; }
            removeSessionStorage(folder, name);
            logQueue(`Temporary session ${name} deleted`);
        } catch (err) {
            logQueueError(`delete temporary session ${name}`, err);
        }
    }

    private async _enqueueNextTemplateIterationIfNeeded(
        sending: QueuedPrompt,
        reason: string,
    ): Promise<boolean> {
        if (this._repeatRuns.delete(sending.id)) {
            logQueue(`Template repeat check (${reason}): item ${sending.id} was run again with Send Now — its next template iteration was queued by its first run`);
            return false;
        }
        const resolvedTemplateRepeatCount = resolveRepeatCount(sending.templateRepeatCount);
        logQueue(`Template repeat check (${reason}): templateRepeatCount=${String(sending.templateRepeatCount)}, resolved=${resolvedTemplateRepeatCount}, templateRepeatIndex=${sending.templateRepeatIndex}, repeatCount=${String(sending.repeatCount)}`);
        const params = buildNextTemplateIterationParams(sending, resolvedTemplateRepeatCount);
        if (!params) {
            return false;
        }
        const { progressLabel: _progressLabel, ...enqueueParams } = params;
        await this.enqueue({
            ...enqueueParams,
            type: enqueueParams.type as QueuedPromptType | undefined,
        });
        logQueue(`Repeat ${params.progressLabel} queued for item ${sending.id} (${reason})`);
        return true;
    }

    /**
     * See `DispatchOutcome` for the return-value contract. Callers
     * that interpret the result wrongly (e.g. marking the item
     * `'sent'` on `'paused'`) will leak the in-flight cursor and
     * break the resume semantics — keep them in sync with this
     * comment and `_itemHasInFlightProgress`.
     */
    /** Take item `item` over for a new dispatch frame (an older one stops at its next stage). */
    private _claimFrame(item: QueuedPrompt): symbol {
        const frame = Symbol(item.id);
        this._frameOwners.set(item.id, frame);
        return frame;
    }

    /** The frame is done: the item has no owner any more, unless another frame took it over meanwhile. */
    private _releaseFrame(item: QueuedPrompt, frame: symbol): void {
        if (this._frameOwners.get(item.id) === frame) { this._frameOwners.delete(item.id); }
    }

    /**
     * Right after a stage's dispatch returned: whether this frame must stop
     * instead of going on (vscimpb54) — the turn ended after an explicit
     * Continue / Stop / Resend (`superseded`: the Agent SDK ends a cancelled
     * turn normally), another frame took the item over, or the item is no
     * longer `sending`. Whatever the transport reported.
     */
    private _frameLostAfterDispatch(item: QueuedPrompt, frame: symbol | undefined, result: { superseded?: true }): boolean {
        const why = result.superseded
            ? 'its turn ended after an explicit Continue / Stop / Resend'
            : frame && this._frameOwners.get(item.id) !== frame
                ? 'another dispatch frame took the item over'
                : this._items.find(i => i.id === item.id)?.status !== 'sending'
                    ? 'the item is no longer sending'
                    : '';
        if (!why) { return false; }
        logQueue(`dispatchNext: ${item.id} — ${why}; this frame stops without going on`);
        return true;
    }

    /** Whether a dispatch frame is running for item `id` (a stage of it is in flight). */
    private _frameActive(id: string): boolean {
        return this._frameOwners.has(id);
    }

    /** Run the item's next stages as one frame that owns the item (see `_frameOwners`). */
    private async _runDispatchFrame(item: QueuedPrompt, frame: symbol = this._claimFrame(item)): Promise<DispatchOutcome> {
        try {
            return await this.dispatchNextStageForSendingItem(item, frame);
        } finally {
            this._releaseFrame(item, frame);
        }
    }

    /**
     * Whether `item` is held at the pause gate and so may be resumed: it is
     * `sending` with progress, no dispatch frame runs for it and no prompt of
     * it awaits its answer. An item whose stage is still in flight is not —
     * switching auto-send on lets its running frame go on past the gate by
     * itself; a second frame beside it would dispatch the same walk twice.
     */
    private _isPausedAtGate(item: QueuedPrompt): boolean {
        return item.status === 'sending' && this._itemHasInFlightProgress(item)
            && !this._frameActive(item.id) && item.awaitingAnswer !== true;
    }

    /** Continuations a walk iteration of `item` gets: its own, else the queue's. */
    walkContinuationsOf(item: QueuedPrompt): number {
        return item.walkContinuations ?? this._itemSettings(item).walkContinuations;
    }

    /** The window's run's default for walk continuations (setting `walk-continuations`). */
    get walkContinuations(): number { return this._settingsOf(undefined).walkContinuations; }
    set walkContinuations(n: number) {
        if (validContinuations(n) === undefined) { return; }
        this.setRunQueueSettings(undefined, { walkContinuations: n });
    }

    /**
     * A walk iteration's todo is not completed after its main prompt answered
     * (utils/walkCompletionCheck.ts): unless the todo says why — blocked,
     * decision-needed, an open decision — or a question waits, send the
     * continuation into the iteration's own session, up to the item's (or the
     * queue's) number of continuations. The iteration's answer is the last
     * turn's; the earlier ones go on its repetition answer, folded. Still not
     * completed: the item stops as needs attention — auto-send off, the reason
     * on the item — and is held before the next todo. 'stop': this frame ends here.
     */
    private async _continueUnfinishedIteration(
        item: QueuedPrompt,
        frame: symbol | undefined,
        todoId: string,
        resolved: Parameters<PromptQueueManager['dispatchStage']>[1],
    ): Promise<'ok' | 'stop'> {
        const questId = this.activeQuestId();
        if (!questId) { return 'ok'; }
        const max = this.walkContinuationsOf(item);
        const earlier: string[] = [];
        for (let n = 0; ; n++) {
            const verdict = completionVerdict(readQuestTodo(questId, todoId), AskUserRegistry.instance.pendingForQueueItem(item.id) !== undefined);
            if (verdict.kind !== 'continue') {
                if (verdict.kind === 'reason') { logQueue(`Walk ${item.id}: todo ${todoId} not completed, but ${verdict.why} — no continuation`); }
                return 'ok';
            }
            if (n >= max) {
                item.needsAttention = needsAttentionReason(todoId, verdict.status, n);
                this._pauseRunOf(item, `walk ${item.id} needs attention`);
                this.persist();
                this._onDidChange.fire();
                logQueue(`Walk ${item.id}: todo ${todoId} still ${verdict.status} after ${n} continuation(s) — needs attention, auto-send off`);
                // Settle the iteration (its answer onto the todo) and hold before the next todo.
                return 'ok';
            }
            earlier.push(item.answerText ?? '');
            logQueue(`Walk ${item.id}: todo ${todoId} is ${verdict.status} after its turn — continuation ${n + 1} of ${max} in the same session`);
            const result = await this.dispatchStage(continuationPrompt(todoId), resolved, item);
            if (this._frameLostAfterDispatch(item, frame, result)) { return 'stop'; }
            // The iteration's answer is this last turn's; its chip says how many continuations it took.
            const entry = item.repetitionAnswers?.find((a) => a.key === todoId);
            if (entry) {
                entry.continuations = n + 1;
                entry.earlier = earlier.filter((t) => t.trim() !== '');
            }
            this.persist();
            this._onDidChange.fire();
        }
    }

    private async dispatchNextStageForSendingItem(item: QueuedPrompt, frame?: symbol): Promise<DispatchOutcome> {
        // The stage is dispatched as the item: its prompts are expanded in its context, so the built-in chat variables
        // of the prompt being sent (the revisioning mode, `branchWorktrees`) are the item's.
        if (currentQueueItemId() !== item.id) { return runAsQueueItem(item.id, () => this.dispatchNextStageForSendingItem(item, frame), itemRun(item)); }
        // A frame dispatches only for an item that is still sending and still its own (vscimpb53):
        // a stage that ended after the item was sent, removed or failed, or after another
        // frame took the item over, must not send the next one.
        const live = this._items.find(i => i.id === item.id);
        if (!live || live.status !== 'sending') {
            logQueue(`dispatchNext: item ${item.id} is ${live ? `'${live.status}'` : 'gone'} — this frame stops, nothing more is dispatched`);
            return 'paused';
        }
        if (frame && this._frameOwners.get(item.id) !== frame) {
            logQueue(`dispatchNext: item ${item.id} was taken over by another dispatch frame — this one stops`);
            return 'paused';
        }
        // Re-entering the dispatcher means the previous dispatch concluded
        // (its answer arrived, or the user advanced past it), so a todo claim
        // it made is settled: the todo keeps whatever status it now has, and
        // when it is completed it keeps the main prompt's answer (todoLastAnswer.ts).
        if (item.todoClaim) {
            const answer = item.lastDispatched?.kind === 'main' ? item.answerText : undefined;
            const outcome = recordTodoAnswer(QUEST_TODO_ANSWER_PORT, item.todoClaim, answer);
            if (outcome === 'written' || outcome === 'write-failed') {
                logQueue(`Todo answer ${outcome === 'written' ? 'kept on' : 'could not be written to'} ${item.todoClaim.questId}/${item.todoClaim.todoId} (${answer?.length ?? 0} chars)`);
            }
            // The todo's follow-up, once its answer is on it (ww_a_collab-5).
            if (!item.todoClaim.released) { await this._settleTodoOnDone(item.todoClaim, item); }
            // A group todo the item ran as a TODO item stays a group unless it was completed.
            const group = settleGroupClaim(QUEST_TODO_STATUS_PORT, item.todoClaim);
            if (group === 'restored' || group === 'failed') {
                logQueue(`Group todo ${item.todoClaim.questId}/${item.todoClaim.todoId} not completed by its TODO item — ${group === 'restored' ? 'back to group' : 'could not be set back to group'}`);
            }
            item.todoClaim = undefined;
            this._restoreTodoChatVariables(item);
        }
        // Its work type, looked up once as it starts (05_cex3): it may become a process item.
        if (!item.process && !item.workTypeApplied) { this._applyWorkTypeAtStart(item); }
        // Its branches (06_cex3), before its first prompt: a process item makes them as its process starts.
        if (!item.process) {
            const unit = this._branchUnitOf(item);
            if (unit) { await this._prepareBranches(item, unit); }
            // A GROUP walk whose next member is blocked holds no group lease (grplease1): it holds there without claiming
            // — the blocker's own walk may need the same resources — and claims them once the member is free.
            if (unit?.kind === 'group' && this._holdWalkBlockedBeforeLeases(item)) { return 'paused'; }
            // Its leases (06_cex5): a queued todo's or group's, before its work is sent; a prompt claims nothing.
            if (unit && unit.kind !== 'prompt' && !(await this._leasesAtStart(item, unit.kind, unit.quest, unit.id!))) { return 'paused'; }
        }
        // A process item (04_cex4) sends what its process says, not stages of its own.
        if (item.process) { return this._dispatchProcessItem(item, frame); }
        // The pause gate (auto-send off) is checked in each stage just before
        // a further prompt would go out (`_pauseBeforeNextDispatch`), not
        // here: an item with nothing left falls through to 'done' and becomes
        // `sent` whether auto-send is on or off.

        // Entering a fresh dispatch attempt: any snapshot from the previous
        // (now-succeeded) dispatch is moot. Clear it so that a failure during
        // prompt expansion — before this attempt advances any counter — does
        // not roll back the *previous* repetition. The snapshot is re-set the
        // instant this attempt bumps a stage counter.
        item.inFlightRepetition = undefined;
        // The run the iteration keys belong to (src/utils/queueIterations.ts).
        ensureRunId(item, () => randomUUID().slice(0, 8));
        // A walk stage left in flight (walkstages1): settled when answered, else sent again.
        const resumedStage = await this._resumeWalkStage(item, frame);
        if (resumedStage) { return resumedStage; }

        // Stage 1: Pre-prompts with individual repeat support.
        // Each stage uses a stable numeric repeat target for normal loop control.
        const prePrompts = item.prePrompts || [];
        for (let ppIndex = 0; ppIndex < prePrompts.length; ppIndex++) {
            const pp = prePrompts[ppIndex];
            const ppSentCount = pp.repeatIndex || 0;
            const ppRepeatCount = this.resolveStableRepeatCount(pp.repeatCount, pp.resolvedRepeatCount, ppSentCount, `PP#${ppIndex + 1}`);
            if (pp.resolvedRepeatCount !== ppRepeatCount) {
                pp.resolvedRepeatCount = ppRepeatCount;
                this.persist();
                this._onDidChange.fire();
            }
            logQueue(`PP dispatch: repeatCount=${String(pp.repeatCount)}, resolved=${ppRepeatCount}, cachedResolved=${pp.resolvedRepeatCount}, sentCount=${ppSentCount}`);
            if (ppSentCount < ppRepeatCount) {
                if (this._pauseBeforeNextDispatch(item)) { return 'paused'; }
                // A pre-prompt runs in the iteration it precedes, with the profile of the todo that iteration runs.
                const ppTodo = this._stageTodoId(item, 'prePrompt');
                const ppRefusal = ppTodo ? this._todoProfilesRefusal(item, [ppTodo]) : undefined;
                if (ppRefusal) {
                    this._failForTodoProfile(item, ppRefusal, 'pre-prompt');
                    return 'paused';
                }
                const resolved = { ...this.resolveStageTransport(item, pp, ppTodo), iterationKey: iterationKeyFor(item, 'prePrompt'), item };
                const prePromptExpanded = await runInProcessPosition(item.processRun, () => runWithQueueRole(this.stageRoleSource(item, 'prePrompt'), () => runWithTodoContext(this._todoContextOf(item, this._stageTodoId(item, 'prePrompt')), () => this._buildExpandedText(
                    pp.text,
                    this._templateOf(pp.template, item),
                    { repeatCount: ppRepeatCount, repeatIndex: ppSentCount },
                    {
                        templateRepeatCount: resolveRepeatCount(item.templateRepeatCount),
                        templateRepeatIndex: item.templateRepeatIndex,
                    },
                    this.iterationTodoBlock(item, 'prePrompt'),
                ))));
                pp.status = 'sent';
                pp.repeatIndex = ppSentCount + 1;
                // Record the advance so a failed send can roll back to re-send
                // this same pre-prompt repetition (not the next one).
                item.inFlightRepetition = { stage: 'prePrompt', stageIndex: ppIndex, prevRepeatIndex: ppSentCount };
                item.expandedText = prePromptExpanded;
                item.sentAt = new Date().toISOString();
                item.awaitingAnswer = true; // in flight — a prompt is being processed
                this.persist();
                this._onDidChange.fire();

                // Snapshot what we're about to send so Resend can replay it.
                item.lastDispatched = {
                    kind: 'prePrompt',
                    prePromptIndex: ppIndex,
                    expandedText: prePromptExpanded,
                    transport: resolved.transport,
                    anthropicProfileId: resolved.anthropicProfileId,
                    anthropicConfigId: resolved.anthropicConfigId,
                    iterationKey: resolved.iterationKey,
                    dispatchedAt: new Date().toISOString(),
                };
                // On disk before it is sent: a restart meanwhile resends this stage (pefix14).
                this.persist();
                const dispatchResult = await this.dispatchStage(prePromptExpanded, resolved, pp);
                if (this._frameLostAfterDispatch(item, frame, dispatchResult)) { return 'paused'; }
                this._onPromptSent.fire(item);
                logQueue(`Pre-prompt sent (${ppSentCount + 1}/${ppRepeatCount}) via ${resolved.transport}`);
                // Advance to the next stage. The recursive call hits the pause
                // gate first thing, so pause-mid-flight propagates up.
                this.persist();
                this._onDidChange.fire();
                return await this.dispatchNextStageForSendingItem(item, frame);
            }
        }

        // Stage 2: Main prompt with repeat support.
        const mainSentCount = item.repeatIndex || 0;
        const mainRepeatCount = this.resolveStableRepeatCount(item.repeatCount, item.resolvedRepeatCount, mainSentCount, 'MP');
        if (item.resolvedRepeatCount !== mainRepeatCount) {
            item.resolvedRepeatCount = mainRepeatCount;
            this.persist();
            this._onDidChange.fire();
        }
        // TODO ITERATION (`prefix*` repeat count): the loop is driven by the
        // quest's numbered todos rather than by a counter. `planMainStageDispatch`
        // reduces both modes to one gate.
        const isTodoIteration = parseTodoWalk(item.repeatCount) !== undefined;
        const iterationQuestId = isTodoIteration ? this.activeQuestId() : undefined;
        if (iterationQuestId) {
            // A blocked todo of the series whose blockers are all done (or gone)
            // goes back to not-started first, so this pick can take it — e.g. a
            // todo that waited on an earlier one of the same list.
            const unblocked = releaseUnblockedTodos(item.repeatCount, iterationQuestId, QUEST_TODO_UNBLOCK_PORT);
            for (const u of unblocked.released) {
                logQueue(`MP dispatch: todo ${u.id} unblocked (blockers done or gone: ${u.blockers.join(', ')})`);
            }
            for (const id of unblocked.failed) {
                logQueue(`MP dispatch: todo ${id} could be unblocked, but writing not-started failed — it stays blocked`);
            }
        }
        // A plain item that names its todo (the todo panel's Queue button): a blocked todo holds it before its
        // prompt goes out; blockers completed in the meantime never do.
        if (!isTodoIteration && mainSentCount === 0) {
            const plainQuest = this.activeQuestId();
            const blockedOn = plainQuest ? this._todoBlockOf(item, plainQuest) : undefined;
            if (blockedOn) {
                this._holdTodoBlocked(item, blockedOn.why, blockedOn.id);
                return 'paused';
            }
        }
        const walkEntries = iterationQuestId ? walkEntriesOf(item, iterationQuestId) : [];
        let plan = planMainStageDispatch(
            item.repeatCount,
            mainSentCount,
            mainRepeatCount,
            walkEntries,
        );
        // The user's todo the walk may not pass (groupopen1): a later member depends on it.
        if (plan.mode === 'todo' && iterationQuestId) {
            const gate = this._userActionGateOf(item, iterationQuestId, walkEntries, plan.todo.id);
            if (gate) {
                this._holdTodoBlocked(item, gate.why, gate.id);
                return 'paused';
            }
        }
        // The member it was told to pause at (qmemorder1): the run pauses before the walk starts it (or the one after it).
        if (plan.mode === 'todo' && item.pauseAtTodo && iterationQuestId) {
            const pauseWalk = parseTodoWalk(item.repeatCount);
            const order = pauseWalk && pauseWalk.kind !== 'todo' ? collectWalkTodos(pauseWalk, walkEntries).map((e) => e.id) : [];
            this._pauseAtTodoReached(item, order, plan.todo.id);
        }
        // Nothing left to send while members are open (groupopen1): the walk holds instead of finishing — no group
        // end, nothing waiting for it released — until they are done or the user accepts them.
        if (plan.mode === 'exhausted' && iterationQuestId && !item.groupOpenAccepted) {
            const open = this._walkGroupOpen(item, iterationQuestId, walkEntries);
            if (open) {
                this._holdGroupOpen(item, iterationQuestId, open);
                return 'paused';
            }
        }
        if (plan.mode === 'exhausted' && item.groupOpen) { this._endGroupOpen(item); }
        if (plan.mode === 'exhausted' && iterationQuestId) { this._settleWalkGroups(item, iterationQuestId, walkEntries); }
        if (plan.mode === 'todo-blocked') {
            // The todo the walk would take next waits for a todo that is not completed: hold the item there
            // (the todos before it have run), as at an open decision.
            const t = plan.todos[0];
            this._holdTodoBlocked(item, `todo ${t.id} ${t.blockedReason ?? 'is blocked'}`, t.id);
            return 'paused';
        }
        if (plan.mode === 'decision-needed') {
            // The todo the walk would take next is still waiting on the user:
            // hold the item there (the todos before it have run). Auto-send goes OFF so the queue
            // does not simply move on to the next item and bury the question.
            const waiting = plan.todos.map(t => (t.title ? `${t.id} (${t.title})` : t.id)).join(', ');
            logQueue(`MP dispatch: todo iteration '${String(item.repeatCount)}' blocked — decision needed on ${waiting}`);
            item.status = 'decision-needed';
            item.awaitingAnswer = false;
            item.inFlightRepetition = undefined;
            if (this._pauseRunOf(item, `walk ${item.id} waits for a decision`)) { item.holdPausedRun = true; }
            this.persist();
            this._onDidChange.fire();
            void this._giveBackLeasesWhileHeld(item, `a decision is needed on ${waiting}`);
            return 'paused';
        }
        // The walk's stages (04_cex1, walkstages1): a todo's finished prompt directly after it, a GROUP walk's start
        // before its first member and its end after its last — sent inside this item, so nothing gets between them.
        if (iterationQuestId && isTodoIteration && !item.processItem) {
            const stageOutcome = await this._runWalkStages(item, plan.mode, mainSentCount, iterationQuestId, frame);
            if (stageOutcome) { return stageOutcome; }
        }
        if ((plan.mode === 'todo' || plan.mode === 'exhausted') && plan.waitingForUser) {
            // The user's own todos are passed, not sent: they stay not-started
            // for the user, and the series goes on without them.
            const forUser = plan.waitingForUser.map(t => (t.title ? `${t.id} (${t.title})` : t.id)).join(', ');
            logQueue(`MP dispatch: todo iteration '${String(item.repeatCount)}' passes the user's todos (user_action): ${forUser}`);
        }
        // Something of the main stage is left to send: hold here when paused,
        // before a todo is claimed for it.
        if (plan.mode !== 'exhausted' && this._pauseBeforeNextDispatch(item)) { return 'paused'; }
        // An item marked "send between iterations" goes now, before this
        // loop's next iteration: it moves in front of the loop item, which
        // steps back to pending with its counters kept and resumes after it.
        // With lanes (Queue per run) only a marked item of this loop's own lane steps in; another lane's runs on its own.
        // "Let the next item go first" (vscimpb60e): the iteration that ran is finished — its answer, its waits,
        // its continuation check — and the next one has not started. The item steps back (counters, run id and
        // answers kept) behind the next pending item of its lane, which goes now; the walk resumes after it.
        if (item.yieldAfterIteration) {
            item.yieldAfterIteration = undefined;
            const target = mainSentCount >= 1 && plan.mode !== 'exhausted' ? yieldTarget(this._laneItemsOf(item), item) : undefined;
            if (target) {
                this._items = orderForYield(this._items, item, target);
                item.status = 'pending';
                item.awaitingAnswer = false;
                item.inFlightRepetition = undefined;
                logQueue(`MP dispatch: item ${item.id} lets ${target.id} go first after iteration ${mainSentCount}; it resumes after it`);
                this.persist();
                this._onDidChange.fire();
                setTimeout(() => { void this.sendNext(); }, 0);
                return 'paused';
            }
            logQueue(`MP dispatch: item ${item.id} was to let the next item go first, but ${plan.mode === 'exhausted' ? 'its walk is done' : 'no pending item follows it in its lane'} — it goes on`);
            this.persist();
        }
        // The messages that came in during the iteration that ran (07_cex2, DP-401): all of them now, oldest first,
        // each as a plain prompt; the loop steps back behind them and goes on with its next iteration.
        const messages = messagesBetweenIterations(this._laneItemsOf(item), item, mainSentCount, plan.mode !== 'exhausted');
        if (messages.length) {
            this._items = orderForSlot(this._items, item, messages);
            item.status = 'pending';
            item.awaitingAnswer = false;
            item.inFlightRepetition = undefined;
            logQueue(`MP dispatch: item ${item.id} steps aside after iteration ${mainSentCount} for ${messages.length} message(s): ${messages.map((m) => m.id).join(', ')}`);
            this.persist();
            this._onDidChange.fire();
            setTimeout(() => { void this.sendNext(); }, 0);
            return 'paused';
        }
        const between = itemToSendBetween(this._items.filter(i => i === item || laneOf(i) === laneOf(item)), item, mainSentCount, plan.mode !== 'exhausted');
        if (between) {
            this._items = orderForBetween(this._items, item, between);
            item.status = 'pending';
            item.awaitingAnswer = false;
            item.inFlightRepetition = undefined;
            logQueue(`MP dispatch: item ${item.id} steps aside after iteration ${mainSentCount} — ${between.id} is sent between iterations`);
            this.persist();
            this._onDidChange.fire();
            // After this frame unwinds (its callers leave a 'paused' item alone).
            setTimeout(() => { void this.sendNext(); }, 0);
            return 'paused';
        }
        // The todo that this dispatch will work on, already marked in-progress.
        // Marking happens BEFORE the send: an in-progress todo no longer
        // qualifies, and that is what makes the walk terminate. A write that
        // doesn't stick would have the same todo picked on every pass, so it
        // ends the iteration rather than spinning.
        // A todo whose profile this window does not have, or that cannot continue the walk's session, is an error
        // naming it — before it is claimed (vscimpb174, decisions 2 and 3).
        const profileRefusal = plan.mode === 'todo' ? this._todoProfilesRefusal(item, [plan.todo.id]) : undefined;
        if (profileRefusal) {
            this._failForTodoProfile(item, profileRefusal, 'main prompt');
            return 'paused';
        }
        // The leases of the todo a walk or a GROUP item reaches (06_cex5), before the todo is claimed (heldlease1): a
        // lane that waits for them leaves the todo's status alone and retries with its back-off. A TODO item took its
        // todo's at its start; a todo the walk runs as a process item claims nothing here.
        const leaseQuest = this.activeQuestId() ?? '';
        let leaseTodo = plan.mode === 'todo' && workTypeUnitOf(item).kind !== 'todo' && !item.processRun && !item.processChild && !item.processItem
            && !this._walkTodoProcess(item, plan.todo.id) ? plan.todo : undefined;
        if (leaseTodo && plan.mode === 'todo') {
            // A GROUP walk whose member waits for a lease may run another member first (rmcfollow21).
            const chosen = await this._leaseTodoOfWalk(item, leaseQuest, leaseTodo, walkEntries);
            if (!chosen) { return 'paused'; }
            if (chosen.id !== leaseTodo.id) {
                logQueue(`MP dispatch: ${item.id} runs ${chosen.id} while ${leaseTodo.id} waits for a lease`);
                plan = { ...plan, todo: chosen };
                leaseTodo = chosen;
            }
        }
        const iterationTodo = plan.mode === 'todo' && this.claimQuestTodo(item, plan.todo)
            ? plan.todo
            : undefined;
        // Not claimed after all (its write did not stick): what it took goes back, nothing is sent for it.
        if (leaseTodo && !iterationTodo) { await this._releaseTodoLeases(item); }
        // A walk queued with a process (02b_rcy4): the process starts on the todo it reached, as a process item run
        // before the walk goes on; the todo is not sent as the walk's prompt.
        const walkProcess = iterationTodo ? this._walkTodoProcess(item, iterationTodo.id) : undefined;
        if (iterationTodo && walkProcess) { return this._startWalkTodoProcess(item, iterationTodo, walkProcess); }
        // A walk queues each todo alone: its branches, before its prompt (06_cex3).
        // Only a `<prefix>*` walk: the members of a queued group work on the group's branches (DP-502).
        if (iterationTodo && typeof item.repeatCount === 'string' && item.repeatCount.trim().endsWith('*') && !item.processRun && !item.processChild && !item.processItem) {
            await this._prepareBranches(item, { kind: 'todo', quest: this.activeQuestId() ?? '', id: iterationTodo.id });
        }
        const hasMainToSend = plan.mode === 'counter' || iterationTodo !== undefined;
        if (isTodoIteration && !hasMainToSend && mainSentCount === 0) {
            // Nothing ever went out. Silence here looks like a dropped prompt,
            // so name the reason.
            logQueue(`MP dispatch: todo iteration '${String(item.repeatCount)}' has no dispatchable todo — main prompt skipped`);
        }
        if (hasMainToSend) {
            // The main prompt starts the next iteration.
            this._noteGuidelines(item, this.stageRoleSource(item, 'main', iterationTodo?.id));
            const resolved = { ...this.resolveStageTransport(item), iterationKey: iterationKeyFor(item, 'main'), item };
            item.expandedText = await runInProcessPosition(item.processRun, () => runWithQueueRole(this.stageRoleSource(item, 'main', iterationTodo?.id), () => runWithTodoContext(this._todoContextOf(item, iterationTodo?.id ?? this._stageTodoId(item, 'main')), () => this._buildExpandedText(
                item.originalText,
                this._templateOf(item.template, item),
                {
                    repeatCount: mainRepeatCount,
                    // In todo mode the "repetition number" is the todo's own
                    // number, so `${repeatNumber}` prints `7` for `dsa7` —
                    // uniform with counter mode, where it prints the rep.
                    repeatIndex: iterationTodo ? iterationTodo.index - 1 : mainSentCount,
                    repeatPrefix: item.repeatPrefix,
                    repeatSuffix: item.repeatSuffix,
                    repeatTodoId: iterationTodo?.id,
                    repeatTodoTitle: iterationTodo?.title,
                },
                {
                    templateRepeatCount: resolveRepeatCount(item.templateRepeatCount),
                    templateRepeatIndex: item.templateRepeatIndex,
                },
                this.iterationTodoBlock(item, 'main', iterationTodo?.id),
            ))));
            // In todo mode the counter follows the todo's own number, so the
            // entry reads "todo 7 of 9" rather than "rep 3 of 9".
            const prevRepeatTodoId = item.repeatTodoId;
            item.repeatIndex = iterationTodo ? iterationTodo.index : mainSentCount + 1;
            item.repeatTodoId = iterationTodo?.id ?? item.repeatTodoId;
            // Record the advance so a failed send can roll back to re-send this
            // same main-prompt repetition instead of skipping to the next.
            const prevIterationSeq = item.iterationSeq ?? 0;
            item.iterationSeq = prevIterationSeq + 1;
            item.inFlightRepetition = {
                stage: 'main',
                prevRepeatIndex: mainSentCount,
                todoId: iterationTodo?.id,
                prevRepeatTodoId,
                prevIterationSeq,
            };
            item.sentAt = new Date().toISOString();
            item.awaitingAnswer = true; // in flight — a prompt is being processed
            // The walk goes on: a needs-attention stop is over.
            delete item.needsAttention;
            this.persist();
            this._onDidChange.fire();

            // Snapshot what we're about to send so Resend can replay it.
            item.lastDispatched = {
                kind: 'main',
                expandedText: item.expandedText,
                transport: resolved.transport,
                anthropicProfileId: resolved.anthropicProfileId,
                anthropicConfigId: resolved.anthropicConfigId,
                iterationKey: resolved.iterationKey,
                dispatchedAt: new Date().toISOString(),
            };
            // On disk before it is sent: a restart meanwhile resends this stage (pefix14).
            this.persist();
            const dispatchResult = await this.dispatchStage(item.expandedText, resolved, item);
            if (this._frameLostAfterDispatch(item, frame, dispatchResult)) { return 'paused'; }
            this._onPromptSent.fire(item);
            logQueue(iterationTodo
                ? `Main prompt sent for todo ${iterationTodo.id} (${iterationTodo.index}/${mainRepeatCount}) via ${resolved.transport}`
                : `Main prompt sent (${mainSentCount + 1}/${mainRepeatCount}) via ${resolved.transport}`);
            this.persist();
            this._onDidChange.fire();
            // A walk iteration whose todo is not completed gets continuations in its own session first.
            if (iterationTodo && await this._continueUnfinishedIteration(item, frame, iterationTodo.id, resolved) === 'stop') {
                return 'paused';
            }
            return await this.dispatchNextStageForSendingItem(item, frame);
        }

        // Stage 3: Follow-ups with individual repeat support.
        const followUps = item.followUps ?? [];
        const currentFuIndex = item.followUpIndex ?? 0;
        if (currentFuIndex < followUps.length) {
            const nextFollowUp = followUps[currentFuIndex];
            const fuSentCount = nextFollowUp.repeatIndex || 0;
            const fuRepeatCount = this.resolveStableRepeatCount(nextFollowUp.repeatCount, nextFollowUp.resolvedRepeatCount, fuSentCount, `FU#${currentFuIndex + 1}`);
            if (nextFollowUp.resolvedRepeatCount !== fuRepeatCount) {
                nextFollowUp.resolvedRepeatCount = fuRepeatCount;
                this.persist();
                this._onDidChange.fire();
            }
            logQueue(`FU dispatch: repeatCount=${String(nextFollowUp.repeatCount)}, resolved=${fuRepeatCount}, cachedResolved=${nextFollowUp.resolvedRepeatCount}, sentCount=${fuSentCount}`);
            if (fuSentCount < fuRepeatCount) {
                if (this._pauseBeforeNextDispatch(item)) { return 'paused'; }
                // A follow-up runs in the iteration it follows (the last).
                const resolved = { ...this.resolveStageTransport(item, nextFollowUp), iterationKey: iterationKeyFor(item, 'followUp'), item };
                const followUpExpanded = await runInProcessPosition(item.processRun, () => runWithQueueRole(this.stageRoleSource(item, 'followUp'), () => runWithTodoContext(this._todoContextOf(item, this._stageTodoId(item, 'followUp')), () => this._buildExpandedText(
                    nextFollowUp.originalText,
                    this._templateOf(nextFollowUp.template, item),
                    { repeatCount: fuRepeatCount, repeatIndex: fuSentCount },
                    {
                        templateRepeatCount: resolveRepeatCount(item.templateRepeatCount),
                        templateRepeatIndex: item.templateRepeatIndex,
                    },
                    this.iterationTodoBlock(item, 'followUp'),
                ))));
                nextFollowUp.repeatIndex = fuSentCount + 1;
                item.expandedText = followUpExpanded;
                // Advance to next follow-up only when all repeats for this one are done
                if (nextFollowUp.repeatIndex >= fuRepeatCount) {
                    item.followUpIndex = currentFuIndex + 1;
                }
                // Record the advance (this follow-up's repeat counter plus any
                // followUpIndex bump) so a failed send can roll back to re-send
                // this same follow-up repetition instead of skipping ahead.
                item.inFlightRepetition = {
                    stage: 'followUp',
                    stageIndex: currentFuIndex,
                    prevRepeatIndex: fuSentCount,
                    prevFollowUpIndex: currentFuIndex,
                };
                item.sentAt = new Date().toISOString();
                item.awaitingAnswer = true; // in flight — a prompt is being processed
                this.persist();
                this._onDidChange.fire();

                // Snapshot what we're about to send so Resend can replay it.
                item.lastDispatched = {
                    kind: 'followUp',
                    followUpIndex: currentFuIndex,
                    expandedText: followUpExpanded,
                    transport: resolved.transport,
                    anthropicProfileId: resolved.anthropicProfileId,
                    anthropicConfigId: resolved.anthropicConfigId,
                    iterationKey: resolved.iterationKey,
                    dispatchedAt: new Date().toISOString(),
                };
                // On disk before it is sent: a restart meanwhile resends this stage (pefix14).
                this.persist();
                const dispatchResult = await this.dispatchStage(followUpExpanded, resolved, nextFollowUp);
                if (this._frameLostAfterDispatch(item, frame, dispatchResult)) { return 'paused'; }
                this._onPromptSent.fire(item);
                logQueue(`Follow-up ${currentFuIndex + 1} sent (${fuSentCount + 1}/${fuRepeatCount}) via ${resolved.transport}`);
                this.persist();
                this._onDidChange.fire();
                return await this.dispatchNextStageForSendingItem(item, frame);
            }
            // All repeats done for this follow-up, advance to next.
            // The recursive call hits the pause gate first, so pause
            // between follow-ups behaves like pause between reps.
            item.followUpIndex = currentFuIndex + 1;
            return this.dispatchNextStageForSendingItem(item, frame);
        }

        // No more stages left.
        item.awaitingAnswer = false;
        item.inFlightRepetition = undefined;
        return 'done';
    }

    // ----- process items (04_cex4, services/queuedProcessService.ts) ------------------------------------------

    private _processService?: QueuedProcessService;
    private _processJudgeHook?: (item: QueuedPrompt, position: string, choices: string[], text?: string) => Promise<string | undefined>;
    private _processAskRunner?: ProcessAskRunner;
    /** The process items whose automatic ask is open in this window. */
    private readonly _processAsksOpen = new Set<string>();

    /** The process item's service: over the live ports unless one was set (a test). */
    get processService(): QueuedProcessService {
        if (!this._processService) {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { liveQueuedProcessService } = require('../services/queuedProcessLive') as typeof import('../services/queuedProcessLive');
            this._processService = liveQueuedProcessService();
        }
        return this._processService;
    }

    /** Use `service` for the process items (undefined: the live one again). */
    setProcessService(service: QueuedProcessService | undefined): void { this._processService = service; }

    /**
     * Hand the decision `decision` at `position` of process item `item` to its deputy (07_cex4, utils/processDeputy.ts):
     * the user when the definition says so (the runner then asks); with `userFirst` the automatic ask first, the
     * deputy once its minutes are over; the judge as a judge item, the coordinator and the quest keeper as a message
     * item (kind `deputy-question`) in their lane — each the step's child, so the item waits for it, and the caller the
     * decide tools accept. Answers `held` when the item waits now.
     */
    private async _dispatchDeputy(item: QueuedPrompt, quest: string, position: string, decision: 'gate' | 'repeat' | 'decision' | 'subprocess'): Promise<'held' | 'continue'> {
        const service = this.processService;
        const ctx = service.deputyContext(item, quest, decision);
        const verdict = processDeputy(decision, ctx?.spec);
        const progress = item.processProgress ?? { status: 'running' as const, prompts: 0, levels: [] };
        const record = progress.judge?.position === position ? progress.judge : undefined;
        if (verdict.who === 'user') {
            service.judgeQueued(item, position, '');
            service.judgeFinished(item);
            return 'continue';
        }
        const now = Date.now();
        // The user's first chance: the automatic ask until `until`, then the deputy.
        if (verdict.userFirst > 0) {
            const until = record?.status === 'user-first' && record.until ? Date.parse(record.until) : now + verdict.userFirst * 60_000;
            if (!userFirstOver(until, now)) {
                item.processProgress = { ...progress, judge: { position, status: 'user-first', deputy: verdict.who, kind: decision, until: new Date(until).toISOString() } };
                this._holdProcess(item, { kind: 'ask-user', text: `${decision === 'subprocess' ? 'a subprocess to choose' : decision === 'gate' ? 'the gate to decide' : 'a decision'} — ${handOverNote(verdict.who, verdict.userFirst)}` });
                this._scheduleUserFirst(item, until);
                return 'held';
            }
            this._closeProcessAsk(item, `The user's first chance is over: ${deputyName(verdict.who)} decides.`);
        }
        const target = deputyTarget(verdict.who, { quest, run: itemRun(item) });
        const question: DeputyQuestion = {
            kind: decision, deputy: verdict.who, item: item.id, process: ctx?.process, todo: ctx?.todo, position: ctx?.position ?? position,
            choices: ctx?.choices ?? [], ...(ctx?.lastAnswer ? { lastAnswer: ctx.lastAnswer } : {}),
            ...(ctx?.iteration ? { iteration: ctx.iteration } : {}), ...(ctx?.cap ? { cap: ctx.cap } : {}),
            ...(ctx?.suggestions ? { suggestions: ctx.suggestions } : {}),
        };
        const text = deputyQuestionPrompt(question);
        let deputyItem: string | undefined;
        if (target.via === 'judge-item') {
            deputyItem = this._processJudgeHook ? await this._processJudgeHook(item, position, [...(question.choices ?? [])], text) : undefined;
        } else {
            const asked = await this.enqueue({
                originalText: text, run: target.run, runIsExplicit: true, role: target.role, initialStatus: 'pending', automatic: true, deferSend: true,
                agentMessage: { kind: 'deputy-question', from: EXTENSION_SENDER, data: { item: item.id, position, decision, deputy: verdict.who } },
            });
            deputyItem = asked.id;
        }
        if (!deputyItem) {
            service.judgeQueued(item, position, '');
            service.judgeFinished(item);
            return 'continue';
        }
        const child = this._items.find((i) => i.id === deputyItem);
        if (child) { child.processChild = { item: item.id, position }; }
        item.processProgress = { ...(item.processProgress ?? progress), judge: { position, status: 'queued', item: deputyItem, deputy: verdict.who, kind: decision, since: new Date(now).toISOString() } };
        this._recordProcess(item, { kind: 'judge', items: [{ id: deputyItem, why: 'judge' }], position, text: `${deputyName(verdict.who)} decides ${decision === 'repeat' ? 'repeat or go on' : decision}` });
        logQueue(`Process item ${item.id}: ${deputyName(verdict.who)} decides the ${decision} at ${position} (item ${deputyItem}${target.run !== itemRun(item) ? ` in lane ${target.run}` : ''})`);
        if (target.run !== itemRun(item)) { setTimeout(() => { void this.sendNext(); }, 0); }
        return 'continue';
    }

    /** When the user's first chance at a process item's decision ends, the item goes on to its deputy (07_cex4). */
    private _scheduleUserFirst(item: QueuedPrompt, untilMs: number): void {
        const existing = this._userFirstTimers.get(item.id);
        if (existing) { clearTimeout(existing); }
        const timer = setTimeout(() => {
            this._userFirstTimers.delete(item.id);
            const live = this._items.find((i) => i.id === item.id);
            if (!live || live.status !== 'todo-blocked' || live.processHold?.kind !== 'ask-user' || live.processProgress?.judge?.status !== 'user-first') { return; }
            this._closeProcessAsk(live, 'The user\'s first chance is over: the deputy decides.');
            live.status = 'pending';
            delete live.blockedOn;
            delete live.processHold;
            logQueue(`Process item ${live.id}: the user's first chance is over — its deputy decides`);
            this.persist();
            this._onDidChange.fire();
            void this.sendNext();
        }, Math.max(0, untilMs - Date.now()));
        this._userFirstTimers.set(item.id, timer);
    }
    private readonly _userFirstTimers = new Map<string, ReturnType<typeof setTimeout>>();

    /**
     * The deputy's patience (07_cex4): a question to the coordinator or the quest keeper unanswered for `minutes`
     * goes back to the user — its message item is withdrawn when it has not started, the process item asks the user.
     * Answers the process items it gave back.
     */
    checkDeputyPatience(minutes: number, nowMs = Date.now()): string[] {
        const back: string[] = [];
        for (const item of this._items.filter((i) => i.process && i.processProgress?.judge?.status === 'queued')) {
            const judge = item.processProgress!.judge!;
            if (!judge.deputy || judge.deputy === 'judge' || !judge.since || !patienceOver(Date.parse(judge.since), nowMs, minutes)) { continue; }
            const child = judge.item ? this._items.find((i) => i.id === judge.item) : undefined;
            if (child && child.status === 'sending') { continue; }
            if (child && this._isLiveItem(child.id)) { this.remove(child.id); }
            this.processService.judgeFinished(item);
            if (item.status === 'todo-blocked') { item.status = 'pending'; delete item.blockedOn; delete item.processHold; }
            this._recordProcess(item, { kind: 'decision', text: `${deputyName(judge.deputy)} did not answer within ${minutes} min: the decision goes back to you` });
            logQueue(`Process item ${item.id}: ${judge.deputy} did not answer within ${minutes} min — the decision goes back to the user`);
            back.push(item.id);
        }
        if (back.length) { this.persist(); this._onDidChange.fire(); setTimeout(() => { void this.sendNext(); }, 0); }
        return back;
    }

    /**
     * The process item whose decision queue item `callerId` was asked to take (07_cex4): the deputy, the decision,
     * whether the item still waits at that position, its choices. Undefined: the caller is no deputy.
     */
    deputyQuestionOf(callerId: string): { item: string; deputy: 'judge' | 'coordinator' | 'questKeeper'; decision: string; position: string; current: boolean; choices: string[]; where: string; process: string; todo: string } | undefined {
        const item = this._items.find((i) => i.process && i.processProgress?.judge?.item === callerId);
        const judge = item?.processProgress?.judge;
        if (!item || !judge) { return undefined; }
        const quest = this.activeQuestId() ?? '';
        const current = judge.status === 'queued' && this.processService.currentPositionKey(item, quest) === judge.position;
        const decision = (judge.kind ?? 'gate') as 'gate' | 'repeat' | 'decision' | 'subprocess';
        const ctx = current ? this.processService.deputyContext(item, quest, decision) : undefined;
        return {
            item: item.id, deputy: judge.deputy ?? 'judge', decision, position: judge.position, current,
            choices: ctx?.choices ?? [], where: ctx?.position ?? judge.position, process: item.process!.id, todo: item.process!.todo,
        };
    }

    /** Install the judge of a process item's gate or decision: it queues the judge item and answers its id (none: the user decides). */
    setProcessJudgeHook(hook: ((item: QueuedPrompt, position: string, choices: string[], text?: string) => Promise<string | undefined>) | undefined): () => void {
        this._processJudgeHook = hook;
        return () => { if (this._processJudgeHook === hook) { this._processJudgeHook = undefined; } };
    }

    /**
     * Install how a held process item's automatic ask runs (05_cex4, services/processAsk.ts): a tomAi_askUser ask for
     * the item, its answer the decision. The asks held over a reload are opened again (a live other window keeps its
     * own).
     */
    setProcessAskRunner(runner: ProcessAskRunner | undefined): () => void {
        this._processAskRunner = runner;
        for (const held of this._items.filter((i) => i.status === 'todo-blocked' && i.processHold?.kind === 'ask-user')) {
            this._openProcessAsk(held, true);
            // A user's first chance held over a reload (07_cex4): the record's time decides; one already over hands over now.
            const first = held.processProgress?.judge;
            if (first?.status === 'user-first' && first.until) { this._scheduleUserFirst(held, Date.parse(first.until)); }
        }
        return () => { if (this._processAskRunner === runner) { this._processAskRunner = undefined; } };
    }

    /**
     * Open the automatic ask of process item `item` held for the user (05_cex4): its decision's options as choices,
     * recorded on the item (`openAsk`, kind `process-ask`) until it is answered. A click on an option takes it, moved
     * by `user`; an answer without an option asks again; an ask that could not open (another ask open in the run, the
     * window going down) is tried again later, its record kept for a reload.
     */
    private _openProcessAsk(item: QueuedPrompt, restore = false): void {
        const runner = this._processAskRunner;
        if (!runner || !item.process || this._processAsksOpen.has(item.id)) { return; }
        const own = getWindowStatusWindowId();
        if (restore && item.openAsk?.tool === 'process-ask' && !shouldRestoreOpenAsk(item.openAsk, own, liveWindowIdSet())) { return; }
        const options = this.processService.decisionOptions(item, this.activeQuestId() ?? '');
        if (!options) { return; }
        // The user's first chance (07_cex4): the ask says who decides when it is over.
        const first = item.processProgress?.judge?.status === 'user-first' ? item.processProgress.judge : undefined;
        const decision = first?.deputy && first.until
            ? { ...options, detail: `${options.detail ? `${options.detail}\n\n` : ''}(${handOverNote(first.deputy, Math.max(0, Math.ceil((Date.parse(first.until) - Date.now()) / 60_000)))})` }
            : options;
        const input = processAskInput({ id: item.id, process: item.process }, decision);
        item.openAsk = { tool: 'process-ask', input: JSON.parse(JSON.stringify(input)) as Record<string, unknown>, windowId: own, startedAt: new Date().toISOString() };
        this._processAsksOpen.add(item.id);
        this.persist();
        this._onDidChange.fire();
        logQueue(`Process item ${item.id}: asks you — ${decision.message} (${decision.options.map((o) => o.label).join(' | ')})`);
        const stillHeld = (): QueuedPrompt | undefined => {
            const live = this._items.find((i) => i.id === item.id);
            return live && live.status === 'todo-blocked' && live.processHold?.kind === 'ask-user' ? live : undefined;
        };
        void runAsQueueItem(item.id, () => runner(item, input), itemRun(item)).then((answer) => {
            this._processAsksOpen.delete(item.id);
            const live = stillHeld();
            if (!live) { return; }
            const choice = processAskChoice(input, decision, answer);
            if (choice) {
                delete live.openAsk;
                const result = this.decideProcessItem(live.id, choice, 'user');
                if (!result.ok) { logQueue(`Process item ${live.id}: the answer "${choice}" was not taken — ${result.reason}`); setTimeout(() => this._openProcessAsk(live), 0); }
                return;
            }
            // Not opened (another ask of the run, an error) or closed by the window going down: later, or after the reload.
            if (/^askUser error/.test(answer) || answer === ASK_OWNER_ENDED_NOTE || /cancelled before the user answered/.test(answer)) {
                logQueue(`Process item ${live.id}: its ask did not get an answer (${answer.slice(0, 120)}) — asked again later`);
                setTimeout(() => { if (stillHeld()) { this._openProcessAsk(live); } }, PROCESS_ASK_RETRY_MS);
                return;
            }
            logQueue(`Process item ${live.id}: the answer named no option — asked again`);
            this._openProcessAsk(live);
        }, (err: unknown) => {
            this._processAsksOpen.delete(item.id);
            logQueueError(`the ask of process item ${item.id}`, err);
        });
    }

    /** Close the automatic ask of `item` (decided elsewhere, aborted, removed). */
    private _closeProcessAsk(item: QueuedPrompt, why: string): void {
        if (item.openAsk?.tool === 'process-ask') { delete item.openAsk; }
        if (this._processAsksOpen.delete(item.id)) {
            try { AskUserRegistry.instance.cancelForQueueItem(item.id, why); } catch { /* nothing open */ }
        }
    }

    /** Whether queue item `id` is still open (not sent, not in error, not gone). */
    private _isLiveItem(id: string): boolean {
        const i = this._items.find((x) => x.id === id);
        return !!i && i.status !== 'sent' && i.status !== 'error' && i.status !== CHAT_STATUS && i.status !== 'chat-sent';
    }

    /** The todo of a process item in this window's quest, as an id there (undefined when it lives elsewhere). */
    private _processTodoIdHere(ref: string): string | undefined {
        const quest = this.activeQuestId();
        return quest && ref.startsWith(`${quest}/`) ? ref.slice(quest.length + 1) : undefined;
    }

    /** Append to a process item's history (its nested display), at the position its todo's entry stands at now unless given. */
    private _recordProcess(item: QueuedPrompt, entry: Pick<ProcessHistoryEntry, 'kind'> & Partial<ProcessHistoryEntry>): void {
        try {
            const quest = this.activeQuestId() ?? '';
            const levels = this.processService.levels(item, quest)?.levels ?? [];
            const depth = Math.max(0, levels.length - 1);
            const full: ProcessHistoryEntry = {
                at: new Date().toISOString(),
                position: levels.length ? positionKey(levels[depth]) : '',
                todo: levels.length ? this.processService.levelTodoRef(item, quest, levels) : '',
                depth,
                ...entry,
            } as ProcessHistoryEntry;
            const progress = item.processProgress ?? { status: 'running' as const, prompts: 0, levels: [] };
            item.processProgress = { ...progress, history: withHistory(progress.history, full) };
        } catch (err) { logQueueError(`the history of process item ${item.id}`, err); }
    }

    /** Hold a process item (its header shows why): held as `todo-blocked`, its lane waits; its run is not paused. */
    private _holdProcess(item: QueuedPrompt, hold: { kind: ProcessHold['kind']; text: string }, busy?: QueuedPrompt): void {
        item.processHold = { kind: hold.kind, text: hold.text, since: new Date().toISOString() };
        item.status = 'todo-blocked';
        item.blockedOn = `${hold.kind}: ${hold.text}`;
        delete item.blockedTodo;
        item.awaitingAnswer = false;
        item.inFlightRepetition = undefined;
        // Held behind the process item it waits for, so that one's lane is not held by this one.
        if (busy) {
            const rest = this._items.filter((i) => i !== item);
            const at = rest.indexOf(busy);
            if (at >= 0 && this._items.indexOf(item) < this._items.indexOf(busy)) { this._items = [...rest.slice(0, at + 1), item, ...rest.slice(at + 1)]; }
        }
        logQueue(`Process item ${item.id} held — ${hold.kind}: ${hold.text}`);
        // No work lease is kept while a phase hold waits (08_cex12); the release lease is the lane's and stays.
        if (hold.kind === 'phase-hold' && item.leaseWork?.held.length) { void this._releaseItemLeases(item); }
        this.persist();
        this._onDidChange.fire();
        if (hold.kind === 'ask-user') { this._openProcessAsk(item); }
    }

    /** A process item finished or was aborted: the items it held (run-busy, a step's parent) are looked at again. */
    private _afterProcessChange(): void {
        if (this._items.some((i) => i.processHold && i.status === 'todo-blocked')) {
            setTimeout(() => { void this.sendNext(); }, 0);
        }
    }

    /** Run a process item: prompt after prompt, moving its todo's entry, until it holds, steps aside or ends. */
    /** Fail `item` without a retry (the same send would fail the same way): error, its run paused when auto-send went off. */
    /**
     * A quest keeper item too large for the context (keepersize1): stopped in `error`, not retried, and a Needs
     * attention entry names the parts and their sizes, with Start the quest keeper fresh / Resend / Leave it.
     */
    private _stopKeeperOverLimit(item: QueuedPrompt, cause: 'budget' | 'refused', promptTokens: number, refusal: string | undefined, err: unknown, scope = `sendItem(${item.id})`): void {
        this._failUnretried(item, err, scope, { interruption: null }, cause === 'budget' ? 'the quest keeper prompt is over its budget' : 'the prompt is too long for the model\'s context');
        try {
            // eslint-disable-next-line @typescript-eslint/no-var-requires
            const live = require('../handlers/keeperOverLimitLive') as typeof import('../handlers/keeperOverLimitLive');
            live.reportKeeperOverLimit({
                quest: this.activeQuestId() ?? '', itemId: item.id, keeperKind: String(item.keeperKind ?? 'quest keeper'), cause,
                promptTokens, budget: KEEPER_PROMPT_TOKEN_BUDGET, ...(refusal ? { sizes: parseRefusalSizes(refusal) } : {}),
            }, { getById: (id) => this.getById(id), remove: (id) => this.remove(id), resendLastPrompt: (id) => this.resendLastPrompt(id) });
        } catch (e) {
            logQueue(`Quest keeper: no Needs attention entry for ${item.id}: ${String(e)}`);
        }
    }

    private _failUnretried(item: QueuedPrompt, err: unknown, scope: string, opts: Parameters<typeof applyErrorTransition>[2], why: string): void {
        clearRetryBookkeeping(item);
        const refused = applyErrorTransition(item, err, opts);
        logQueueError(scope, err);
        logQueue(`Item ${item.id} failed (${scope}): ${why} — not retried`);
        if (refused.shouldDisableAutoSend) { this._pauseRunOf(item, `error on item ${item.id} (${scope})`); }
        this.persist();
        this._onDidChange.fire();
        void this._itemFinished(item, { kind: 'error', message: item.error ?? String(err) });
    }

    /**
     * The work type applied as `item` starts (services/workTypeStart.ts): a TODO / GROUP item or a queued prompt whose
     * work type is a process becomes a process item (a prompt on a prompt todo of its session); an invalid work type
     * throws, which stops the item with `error` (its USER NOTIFICATIONS entry is written by the start).
     */
    private _applyWorkTypeAtStart(item: QueuedPrompt): void {
        const quest = this.activeQuestId() ?? '';
        if (!quest) { return; }
        // A queued todo or group in a release-branch mode outside every release stops before it starts (06_cex1).
        const unit = workTypeUnitOf(item);
        if (unit.kind !== 'prompt') {
            const mode = liveRevisioningModeTools().liveUnitMode(unit.quest, { kind: unit.kind, id: unit.id }, itemRun(item));
            if (mode.missingRelease) { this._stopForMode(item, `Item ${item.id} (${unit.kind} ${unit.id}): ${mode.missingRelease}`); }
        }
        // A message run in the slot of its lane's running process item goes as it is: a process of its own would wait for that one.
        const inProcessSlot = this._items.some((i) => i !== item && laneOf(i) === laneOf(item) && i.process && i.processProgress?.status === 'running' && !!i.processProgress.started && processSlot(this._items, i).some((e) => e.item === item))
            // ... or between the iterations of a walk that stepped aside for it (07_cex2, DP-401).
            || messageInLongItemSlot(this._laneItemsOf(item), item, (i) => isLoopItem(i));
        const start = startWithWorkType(liveWorkTypeStartPorts(quest), { ...item, session: this.anthropicSessionOf(item), ...(inProcessSlot ? { inProcessSlot } : {}) }, quest);
        if (start.kind === 'error') { throw new InvalidWorkTypeError(start.message); }
        if (!start.applied) { return; }
        item.workTypeApplied = start.applied;
        if (start.kind === 'process' && start.promptTodo) {
            // A prompt run through a prompt process (09_cex9): its item process, and where it came from — the panel's
            // origin when it set one, else what the item says (an agent's or the queue editor's prompt).
            item.itemProcess = { process: start.process.id, mode: item.promptOrigin?.mode ?? 'when-reached' };
            item.promptOrigin ??= {
                run: itemRun(item), mode: 'when-reached', place: 'end',
                ...(this.anthropicSessionOf(item) ? { session: this.anthropicSessionOf(item) } : {}),
                ...(item.anthropicProfileId ? { profile: item.anthropicProfileId } : {}),
                ...(item.template && item.template !== '(None)' ? { template: item.template } : {}),
                ...(item.role ? { role: item.role } : {}),
                ...(item.guidelines && Object.keys(item.guidelines).length ? { guidelines: item.guidelines } : {}),
            };
        }
        if (start.kind === 'process') {
            item.process = start.process;
            item.processProgress = { status: 'running', prompts: 0, levels: [] };
            // A TODO / GROUP item runs as the process item on its todo, not as a walk.
            item.repeatCount = 1;
            item.repeatIndex = 0;
            item.expandedText = '';
            logQueue(`Item ${item.id}: work type ${start.applied} (${start.work.source}) — runs as a process item on ${start.process.todo}`);
        } else {
            logQueue(`Item ${item.id}: work type ${start.applied === 'skipped' ? 'skipped (the run follows a user-led process)' : 'none'} — runs as it is`);
        }
        this.persist();
        this._onDidChange.fire();
    }

    /**
     * The unit `item` works on as it starts, for its branches (06_cex3): a queued todo or group, a queued prompt (a
     * release run's prompt works on the release branch); none for a walk (each todo is its own unit, prepared as the
     * walk reaches it) and for the items a running process or the extension queued.
     */
    private _branchUnitOf(item: QueuedPrompt): PlannedUnit | undefined {
        if (item.process || item.processRun || item.processChild || item.processItem) { return undefined; }
        if (item.processMove !== undefined || item.control !== undefined || item.keeperKind || item.notificationOf) { return undefined; }
        if (item.chatSource) { return undefined; }
        if (typeof item.repeatCount === 'string' && item.repeatCount.trim().endsWith('*')) { return undefined; }
        const unit = workTypeUnitOf(item);
        return unit.kind === 'prompt' ? { kind: 'prompt', quest: this.activeQuestId() ?? '' } : { kind: unit.kind, quest: unit.quest, id: unit.id };
    }

    /**
     * Whether the automatic merge is on for `item` in `run`: a process item's own process setting (its overrides are
     * applied only once it started), else a running process's override of the run, else the run's setting, else on.
     */
    private _autoMerge(item: QueuedPrompt, run: string): boolean {
        let own: unknown;
        if (item.process) {
            try { own = switchValue(this.processService.settingsOf(item), AUTO_MERGE_SWITCH); } catch { own = undefined; }
        }
        return effectiveAutoMerge(typeof own === 'boolean' ? own : processSettingsRuntime.value(run, AUTO_MERGE_SWITCH), this.runQueueSettings(run).branchesAutoMerge);
    }

    /**
     * The branches `unit` works on, made or reused before its first prompt (06_cex3): the plan of its revisioning mode
     * (utils/branchPlan.ts), the worktrees from the registered creator, the `branches` aspect at item level, and for a
     * branch that ends with its unit the merge todo (a group) or merge item (a single todo) unless `branches.autoMerge`
     * is off. Once per unit: a resend and a running item keep what their start made, whatever the mode is now.
     */
    private async _prepareBranches(item: QueuedPrompt, unit: PlannedUnit): Promise<void> {
        const key = unitKey(unit);
        if (item.branchWork?.preparedFor === key) { return; }
        const run = itemRun(item);
        const tools = liveRevisioningModeTools();
        const mode = unit.kind === 'prompt' ? tools.liveQuestUnitMode(unit.quest, run) : tools.liveUnitMode(unit.quest, { kind: unit.kind, id: unit.id! }, run);
        const plan = planBranch(unit, mode);
        const hadBranches = !!item.branchWork?.worktrees;
        if (!plan) {
            item.branchWork = { preparedFor: key };
            if (hadBranches && item.guidelines?.[BRANCHES_ASPECT]) {
                const { [BRANCHES_ASPECT]: _b, ...rest } = item.guidelines;
                item.guidelines = Object.keys(rest).length ? rest : undefined;
            }
            this.persist();
            return;
        }
        const create = queueBranchCreator();
        if (!create) { this._stopForBranches(item, `${planBranchName(plan)}: no branch creator is registered (the extension has not activated the branch tools)`); }
        const made = await create!(plan, unit, run);
        const repositories = Object.keys(made.worktrees);
        if (made.refused.length) {
            const why = made.refused.map((r) => `${r.repository}: ${r.code} — ${r.error}`).join('; ');
            if (!repositories.length) { this._stopForBranches(item, `${planBranchName(plan)} could not be made in any repository: ${why}`); }
            logQueue(`Item ${item.id}: ${planBranchName(plan)} not made in every repository — ${why}`);
        }
        const work: BranchWork = {
            preparedFor: key,
            plan: { kind: plan.kind, id: plan.id, endsWithUnit: plan.endsWithUnit, ...(plan.release ? { release: plan.release } : {}) },
            worktrees: made.worktrees,
        };
        item.branchWork = work;
        if (repositories.length) { item.guidelines = { ...(item.guidelines ?? {}), [BRANCHES_ASPECT]: BRANCHES_ASPECT_CHOICE }; }
        logQueue(`Item ${item.id} (${key}): works on ${planBranchName(plan)} in ${repositories.join(', ') || 'no repository'}`);
        if (needsMergeStep(plan, this._autoMerge(item, run))) {
            if (unit.kind === 'group') {
                work.mergeTodo = this._appendMergeTodo(unit.quest, unit.id!, plan, made.worktrees);
            } else if (unit.kind === 'todo') {
                work.mergeItem = await this._queueMergeItem(item, plan, unit.id!, made.worktrees);
            }
        }
        this.persist();
        this._onDidChange.fire();
    }

    // ------------------------------------------------------------------
    // Leases (06_cex5, services/queueLeases.ts)
    // ------------------------------------------------------------------

    /** The holder of `item`'s leases: this machine and window, its quest, run and item, the todo and group given. */
    private _leaseHolder(item: QueuedPrompt, p: QueueLeasePorts, quest: string, extra: { todo?: string; group?: string }): LeaseHolder {
        const base = p.holderBase();
        return { machine: base.machine, window: base.window, quest, run: itemRun(item), item: item.id, todo: extra.todo ?? null, group: extra.group ?? null, feature: null };
    }

    /** The lease action of `item`'s unit (its mode and the switch), kept on the item: a group's members follow it (DP-502). */
    private _leaseActionOf(item: QueuedPrompt, quest: string, unit: { kind: 'todo' | 'group'; id: string }): LeaseAction {
        const p = queueLeasePorts();
        if (!p) { return 'none'; }
        const run = itemRun(item);
        const action = leaseAction(p.mode(quest, unit, run), this._leaseSwitchOn(item, p, quest, run));
        item.leaseWork = { ...(item.leaseWork ?? { held: [] }), action, ...(unit.kind === 'group' ? { group: unit.id } : {}) };
        this._setLeasesAspect(item, action);
        return action;
    }

    /** The system aspect `leases` (06_cex6) goes with the item's prompts when it claims; with the switch off it is not sent. */
    private _setLeasesAspect(item: QueuedPrompt, action: LeaseAction): void {
        if (action === 'claim') {
            item.guidelines = { ...(item.guidelines ?? {}), [LEASES_ASPECT]: LEASES_ASPECT_CHOICE };
        } else if (item.guidelines?.[LEASES_ASPECT]) {
            const { [LEASES_ASPECT]: _l, ...rest } = item.guidelines;
            item.guidelines = Object.keys(rest).length ? rest : undefined;
        }
    }

    /** The queue item tomAi_claimLeases and its siblings work for: the item, its quest and run (06_cex6). */
    leaseToolItem(id: string): { id: string; quest: string; run: string; todo?: string } | undefined {
        const item = this._items.find((i) => i.id === id);
        const quest = this.activeQuestId();
        if (!item || !quest) { return undefined; }
        return { id: item.id, quest, run: itemRun(item), ...(item.leaseWork?.currentTodo ? { todo: item.leaseWork.currentTodo } : {}) };
    }

    /** An item's leases (what it holds, waits for, works on unprotected). */
    leaseWorkOf(id: string): LeaseWork | undefined {
        return this._items.find((i) => i.id === id)?.leaseWork;
    }

    /** Record what an agent claimed for item `id` with tomAi_claimLeases: released with the item's others. */
    recordToolLeases(id: string, held: HeldLeases): void {
        const item = this._items.find((i) => i.id === id);
        if (!item) { return; }
        const work: ItemLeaseWork = item.leaseWork ?? { held: [] };
        item.leaseWork = work;
        const own = work.held.find((h) => h.scope === 'tool' && JSON.stringify(h.holder) === JSON.stringify(held.holder));
        if (own) {
            own.resources = [...new Set([...own.resources, ...held.resources])];
            own.repositories = [...new Set([...own.repositories, ...held.repositories])];
        } else {
            work.held.push({ ...held, scope: 'tool' });
        }
        this.persist();
        this._onDidChange.fire();
    }

    /**
     * Take over an agent's timed-out claim (leasewait1, tomAi_claimLeases): the item, while its turn runs, keeps the
     * claim; when the turn ends it waits for the resources as before its work was sent (holders shown, Proceed
     * anyway offered) and then sends its last stage again in its session. False: no sending item to take it over.
     */
    handOverLeaseClaim(id: string, handOver: LeaseHandOver): boolean {
        const item = this._items.find((i) => i.id === id);
        if (!item || item.status !== 'sending' || !item.lastDispatched) { return false; }
        const work: ItemLeaseWork = item.leaseWork ?? { held: [] };
        item.leaseWork = work;
        const before = work.handOver;
        work.handOver = before && !before.resume
            ? { ...before, resources: [...new Set([...before.resources, ...handOver.resources])], reason: [...new Set([before.reason, handOver.reason])].join('; ') }
            : { ...handOver, resources: [...handOver.resources] };
        delete work.handOver.resume;
        logQueue(`Item ${id}: an agent's lease claim handed over to the item — ${work.handOver.resources.join(', ')} (${handOver.reason})`);
        this.persist();
        this._onDidChange.fire();
        return true;
    }

    /**
     * After the turn that handed a claim over (leasewait1): this frame stands down and the item goes back to pending
     * at its place; when it runs again it claims the resources (waiting, with Proceed anyway) and sends its last
     * stage again with leaseHandOverResumeNote.
     */
    private _stepBackForLeaseHandOver(item: QueuedPrompt): void {
        const live = this._items.find(i => i.id === item.id) ?? item;
        this._itemEpochs.set(live.id, (this._itemEpochs.get(live.id) ?? 0) + 1);
        if (live.leaseWork?.handOver) { live.leaseWork.handOver.resume = true; }
        live.status = 'pending';
        live.awaitingAnswer = false;
        live.inFlightRepetition = undefined;
        delete live.waitingFor;
        logQueue(`Item ${live.id}: its turn handed a lease claim over — it waits for ${live.leaseWork?.handOver?.resources.join(', ')} before its prompt is sent again`);
        this.persist();
        this._onDidChange.fire();
        setTimeout(() => { void this.sendNext(); }, 0);
    }

    /** Release what an agent claimed for item `id` (all, or `resources`); answers what was released. */
    async releaseToolLeases(id: string, resources?: readonly string[]): Promise<string[]> {
        const p = queueLeasePorts();
        const work = this._items.find((i) => i.id === id)?.leaseWork;
        if (!p || !work) { return []; }
        const released: string[] = [];
        for (const h of work.held.filter((x) => x.scope === 'tool')) {
            const going = resources ? h.resources.filter((r) => resources.includes(r)) : h.resources;
            if (!going.length) { continue; }
            await p.release(h.holder, h.repositories, resources ? going : undefined);
            released.push(...going);
            h.resources = h.resources.filter((r) => !going.includes(r));
            if (!h.resources.length) { p.holdingsRemove?.(h.holder); }
        }
        work.held = work.held.filter((h) => h.scope !== 'tool' || h.resources.length);
        this.persist();
        this._onDidChange.fire();
        return released;
    }

    /**
     * Whether the lease switch is on for `item`: a process item's own `settings.leases` (its overrides are applied
     * only once it started), else the switch at its levels (a running process's override, the run, the quest, the
     * workspace).
     */
    private _leaseSwitchOn(item: QueuedPrompt, p: QueueLeasePorts, quest: string, run: string): boolean {
        if (item.process) {
            let own: unknown;
            try { own = switchValue(this.processService.settingsOf(item), 'leases'); } catch { own = undefined; }
            if (own === 'on' || own === 'off') { return own === 'on'; }
        }
        return p.leaseSwitch(quest, run).on;
    }

    /** A queued todo's (`item` scope) or group's (`group` scope) leases before the item's work is sent; false: it waits. */
    /**
     * A group process that gave its leases back at a `todo-blocked` hold (grplease2) claims its group's again as its
     * loop goes on — a wait holds it (`lease-wait`, Proceed anyway) like any lease wait. True: it holds them (or has
     * nothing to claim again).
     */
    private async _reclaimGroupLeases(item: QueuedPrompt, quest: string): Promise<boolean> {
        const work = item.leaseWork;
        if (!item.process || !work?.givenBack || !work.group || work.held.some((h) => h.scope === 'group')) { return true; }
        const [groupQuest] = processTodoOf(item.process, quest);
        logQueue(`Process item ${item.id}: goes on after its hold — claims the leases of group ${work.group} again`);
        if (!(await this._leasesAtStart(item, 'group', groupQuest, work.group))) { return false; }
        // A group that names nothing of its own holds nothing after the claim: the hold's mark goes all the same.
        delete item.leaseWork?.givenBack;
        return true;
    }

    private async _leasesAtStart(item: QueuedPrompt, kind: 'todo' | 'group', quest: string, id: string): Promise<boolean> {
        const p = queueLeasePorts();
        if (!p) { return true; }
        const action = item.leaseWork?.action ?? this._leaseActionOf(item, quest, { kind, id });
        const needs = await p.needs(quest, id);
        // A group holds for the whole walk only what it names itself (its packages and resources), unless it holds the
        // whole group (`leases: whole-group`): then what its needs give, their fallbacks included (rmcfollow21).
        const wholeGroup = kind === 'group' && p.flags(quest, id).wholeGroup === true;
        if (kind === 'group' && item.leaseWork) { if (wholeGroup) { item.leaseWork.wholeGroup = true; } else { delete item.leaseWork.wholeGroup; } }
        const resources = kind === 'group' && !wholeGroup && needs.source !== 'todo' ? [] : needs.resources;
        return this._takeLeases(item, p, {
            scope: kind === 'group' ? 'group' : 'item', key: kind === 'group' ? `group:${id}` : 'item', action,
            resources, unknownPackages: needs.unknownPackages,
            holder: this._leaseHolder(item, p, quest, kind === 'group' ? { group: id } : { todo: id }),
        });
    }

    /**
     * The leases of the todo a walk, a GROUP item or a process loop reached: the todo before it gives back what it
     * added (and, after a `claim_free` todo, the group's or the walk's hold goes too); this todo claims what it adds
     * to the group's or hold's leases (a prefix walk's `claim_hold` todo starts a hold). False: it waits.
     */
    private async _leasesForTodo(item: QueuedPrompt, quest: string, todoId: string, opts: { report?: boolean } = {}): Promise<boolean> {
        const p = queueLeasePorts();
        if (!p) { return true; }
        const work: ItemLeaseWork = item.leaseWork ?? { held: [] };
        item.leaseWork = work;
        if (work.currentTodo === todoId) { return true; }
        if (work.currentTodo) {
            // What an agent claimed for the todo (tomAi_claimLeases) goes with the todo's own: nothing outlives its turn.
            await releaseLeases(p, work, ['todo', 'tool']);
            if (work.freeAfter === work.currentTodo) {
                await releaseLeases(p, work, ['group', 'hold']);
                delete work.freeAfter;
            }
            delete work.currentTodo;
        }
        const run = itemRun(item);
        // Inside a group the group's action holds for every member; a walk's todo is its own unit.
        const action = work.group ? (work.action ?? 'none') : leaseAction(p.mode(quest, { kind: 'todo', id: todoId }, run), this._leaseSwitchOn(item, p, quest, run));
        // A walk's todo is its own unit: the aspect follows its action.
        if (!work.group) { this._setLeasesAspect(item, action); }
        const flags = p.flags(quest, todoId);
        const needs = await p.needs(quest, todoId);
        // A `claim_hold` todo starts a hold: in a walk, and in a group that does not hold the whole group (rmcfollow21).
        if (flags.claimHold && !(work.group && work.wholeGroup) && !work.held.some((h) => h.scope === 'hold')) {
            const held = await this._takeLeases(item, p, { scope: 'hold', key: 'hold', action, resources: needs.resources, unknownPackages: needs.unknownPackages, holder: this._leaseHolder(item, p, quest, {}) }, opts);
            if (!held) { return false; }
        }
        const already = work.held.filter((h) => h.scope === 'group' || h.scope === 'hold').flatMap((h) => h.resources);
        const go = await this._takeLeases(item, p, {
            scope: 'todo', key: `todo:${todoId}`, action, resources: addedResources(needs.resources, already, resourcesOverlap), unknownPackages: needs.unknownPackages,
            holder: this._leaseHolder(item, p, quest, { todo: todoId, ...(work.group ? { group: work.group } : {}) }),
        }, opts);
        if (!go) { return false; }
        work.currentTodo = todoId;
        if (flags.claimFree) { work.freeAfter = todoId; }
        this.persist();
        return true;
    }

    /** Claim or check through the ports; a wait holds the item (a process item with its `lease-wait` hold) and retries. */
    private async _takeLeases(item: QueuedPrompt, p: QueueLeasePorts, req: Parameters<typeof acquireLeases>[2], opts: { report?: boolean } = {}): Promise<boolean> {
        const work: ItemLeaseWork = item.leaseWork ?? { held: [] };
        item.leaseWork = work;
        const outcome = await acquireLeases(p, work, req);
        if (outcome.go) {
            if (work.givenBack && work.held.length) {
                logQueue(`Item ${item.id}: leases claimed again after its hold — ${[...new Set(work.held.flatMap((h) => h.resources))].join(', ')}`);
                delete work.givenBack;
            }
            this.persist();
            return true;
        }
        // Asked to report only (a group walk trying its members, rmcfollow21): the caller decides how long to wait.
        if (opts.report) { return false; }
        this._holdForLeaseWait(item, p, outcome.wait);
        return false;
    }

    /** Hold `item` while it waits for leases (`text`), its next attempt after `ms` (default: the back-off of its attempt). */
    private _holdForLeaseWait(item: QueuedPrompt, p: QueueLeasePorts, text: string, ms?: number): void {
        if (item.process) {
            this._holdProcess(item, { kind: 'lease-wait', text });
        } else {
            logQueue(`Item ${item.id}: ⏳ ${text}`);
            item.status = 'todo-blocked';
            item.blockedOn = `⏳ ${text}`;
            delete item.blockedTodo;
            item.awaitingAnswer = false;
            item.inFlightRepetition = undefined;
            this.persist();
            this._onDidChange.fire();
        }
        const attempt = item.leaseWork?.wait?.attempt ?? 1;
        const backOff = p.retryDelayMs?.(attempt) ?? leaseRetryDelayMs(attempt - 1);
        const timer = setTimeout(() => { this._retryLeaseWait(item.id); }, ms === undefined ? backOff : Math.max(10, Math.min(ms, backOff)));
        (timer as { unref?: () => void }).unref?.();
    }

    /**
     * The member a walk works on next, its leases taken (rmcfollow21); undefined: it waits (held, retried). A GROUP
     * walk not `ordered: true` tries, while the member its order reaches waits for a lease another run holds, the next
     * member whose resources are free (memberSkipAfterWait: the first member's first wait, then the following ones',
     * then a rest) and comes back to the waiting one before the group ends. Any other walk waits for its todo.
     */
    private async _leaseTodoOfWalk(item: QueuedPrompt, quest: string, head: TodoIterationEntry, entries: readonly TodoIterationSource[]): Promise<TodoIterationEntry | undefined> {
        const p = queueLeasePorts();
        if (!p) { return head; }
        const work: ItemLeaseWork = item.leaseWork ?? { held: [] };
        item.leaseWork = work;
        const groupId = parseTodoWalk(item.repeatCount)?.kind === 'group' ? work.group : undefined;
        const order = groupId && p.flags(quest, groupId).ordered !== true ? this._walkLeaseOrder(item, quest, groupId, head, entries) : [head];
        if (order.length < 2) {
            delete work.skip;
            return (await this._leasesForTodo(item, quest, head.id)) ? head : undefined;
        }
        const chosen = await this._leaseFirstFree(item, p, order.map((e) => e.id), groupId!, (id) => this._leasesForTodo(item, quest, id, { report: true }));
        return chosen === undefined ? undefined : order.find((e) => e.id === chosen);
    }

    /**
     * Skip ahead (rmcfollow21): try `ids` (the member a group's walk or loop reached first, then the ones it may run
     * ahead of it) with `tryLease`, as memberSkipAfterWait says — the first member's first wait, then the following
     * ones', then a rest — and answer the first whose leases were taken; undefined: the item is held and retried.
     */
    private async _leaseFirstFree(item: QueuedPrompt, p: QueueLeasePorts, ids: readonly string[], group: string, tryLease: (id: string) => Promise<boolean>): Promise<string | undefined> {
        const work: ItemLeaseWork = item.leaseWork ?? { held: [] };
        item.leaseWork = work;
        const times = p.memberWaitMs?.() ?? DEFAULT_MEMBER_WAIT;
        let skip = memberSkipStart(work.skip, ids, p.now());
        if (skip.restUntil && p.now().getTime() < Date.parse(skip.restUntil)) {
            work.skip = skip;
            this._holdForLeaseWait(item, p, `${work.wait?.text ?? 'waiting for leases'} — no member of ${group} can run: trying again at ${skip.restUntil}`, Date.parse(skip.restUntil) - p.now().getTime());
            return undefined;
        }
        for (;;) {
            if (await tryLease(skip.trying)) {
                // Its next round starts at the first open member again; a member's first wait is had once.
                work.skip = { ...skip, since: p.now().toISOString() };
                delete work.skip.restUntil;
                this.persist();
                return skip.trying;
            }
            const r = memberSkipAfterWait(skip, ids, p.now(), times);
            skip = r.skip;
            work.skip = skip;
            if (r.step.kind === 'try') { continue; }
            const text = work.wait?.text ?? 'waiting for leases';
            this._holdForLeaseWait(item, p, r.step.kind === 'rest'
                ? `${text} — no member of ${group} can run: trying again at ${skip.restUntil}`
                : `${text} (${skip.trying}${skip.trying === ids[0] ? '' : `, while ${ids[0]} waits`})`, r.step.ms);
            return undefined;
        }
    }

    /**
     * The member a group process's loop over todos starts (rmcfollow23), its leases taken: while the member the loop
     * reached waits for a lease another run holds, the next member it may start whose resources are free (the same
     * waits as a GROUP walk, _leaseFirstFree), never into the next phase, never ahead of a member it waits for; the
     * waiting one before the loop ends. A group `ordered: true`, a group holding its whole group's leases (its members
     * claim only what they add) and a loop with one member to start leave it to the first prompt's claim, as before.
     * Undefined: the item is held and retried.
     */
    private async _leaseLoopMember(item: QueuedPrompt, quest: string, action: Extract<RunnerAction, { kind: 'move' }>): Promise<Extract<RunnerAction, { kind: 'move' }> | undefined> {
        const p = queueLeasePorts();
        const started = action.member;
        const work = item.leaseWork;
        if (!p || !started || !work?.group || started.pseudoGroup || started.member.state === 'group') { return action; }
        const service = this.processService;
        const [groupQuest, groupId] = processTodoOf(item.process!, quest);
        const order = p.flags(groupQuest, groupId).ordered === true ? [] : service.loopLeaseOrder(item, quest, (m, earlier) => this._waitsForEarlier(m.quest, m.id, earlier));
        const ids = order.filter((e) => e.candidate).map((e) => e.ref);
        if (ids.length < 2 || ids[0] !== started.member.ref) {
            delete work.skip;
            return action;
        }
        // Another quest's member claims nothing here (its first prompt does not either): it is free.
        const chosen = await this._leaseFirstFree(item, p, ids, groupId, async (ref) => {
            const id = this._processTodoIdHere(ref);
            return id ? this._leasesForTodo(item, quest, id, { report: true }) : true;
        });
        if (chosen === undefined) { return undefined; }
        if (chosen === ids[0]) { return action; }
        const deferred = order.slice(0, order.findIndex((e) => e.ref === chosen)).map((e) => e.ref);
        const ahead = service.next(item, quest, this._items, this.anthropicSessionOf(item), { deferred });
        if (ahead.kind !== 'move' || ahead.member?.member.ref !== chosen) { throw new Error(`Process item: the loop did not start ${chosen} ahead of ${deferred.join(', ')}`); }
        logQueue(`Process item ${item.id}: ${chosen} starts ahead of ${deferred.join(', ')}, which wait${deferred.length === 1 ? 's' : ''} for leases`);
        return ahead;
    }

    /** Whether todo `id` of `quest` waits for one of `earlier` (`<quest>/<id>` or plain ids): its `blocked_by` or `dependencies`. */
    private _waitsForEarlier(quest: string, id: string, earlier: readonly string[]): boolean {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the todo store imports the queue's neighbours
        const store = require('./questTodoManager') as typeof import('./questTodoManager');
        const raw = store.findTodoById(quest, id);
        const bare = (ref: string): string => ref.replace(/^[^/]+\//, '');
        const waitsFor = [...(raw?.blocked_by ?? []), ...(raw?.dependencies ?? [])].map(bare);
        const before = earlier.map(bare);
        return waitsFor.some((b) => before.includes(b));
    }

    /**
     * The members a GROUP walk may run now, in its order (rmcfollow21): `head` (the one its order reaches), then the
     * next ones it would reach — not past a member the walk holds at (a decision, a block) —, in `head`'s phase when the
     * group has phases, never a member whose `blocked_by` or `dependencies` name an earlier open member.
     */
    private _walkLeaseOrder(item: QueuedPrompt, quest: string, groupId: string, head: TodoIterationEntry, entries: readonly TodoIterationSource[]): TodoIterationEntry[] {
        const order: TodoIterationEntry[] = [head];
        const taken = new Set([head.id]);
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the todo store imports the queue's neighbours
        const store = require('./questTodoManager') as typeof import('./questTodoManager');
        const group = store.findTodoById(quest, groupId);
        const phases = Array.isArray(group?.phases) ? (group!.phases as string[][]) : undefined;
        const phase = phases?.find((ph) => ph.includes(head.id));
        for (let guard = 0; guard < entries.length; guard++) {
            const rest = entries.map((e) => (taken.has(e.id) ? { ...e, excluded: true } : e));
            const next = planMainStageDispatch(item.repeatCount, 0, 0, rest);
            if (next.mode !== 'todo' || taken.has(next.todo.id)) { break; }
            taken.add(next.todo.id);
            if (phase && !phase.includes(next.todo.id)) { break; }
            const slash = next.todo.id.indexOf('/');
            const waits = slash > 0
                ? this._waitsForEarlier(next.todo.id.slice(0, slash), next.todo.id.slice(slash + 1), order.map((e) => e.id))
                : this._waitsForEarlier(quest, next.todo.id, order.map((e) => e.id));
            if (waits) { continue; }
            order.push(next.todo);
        }
        return order;
    }

    /** A lease wait's next attempt: the held item back to pending, the queue looks at it again. */
    private _retryLeaseWait(id: string): void {
        const item = this._items.find((i) => i.id === id);
        if (!item || item.status !== 'todo-blocked' || !item.leaseWork?.wait) { return; }
        item.status = 'pending';
        delete item.blockedOn;
        delete item.processHold;
        this.persist();
        this._onDidChange.fire();
        void this.sendNext();
    }

    /**
     * Before a GROUP walk claims its group's leases (grplease1): when the member it would send next is blocked by a
     * todo that is not done, it is held there (todo-blocked, as the main stage holds it) without claiming anything —
     * what it held before was given back at its hold. The blockers that are done are released first, as the main
     * stage does. Answers whether it was held.
     */
    private _holdWalkBlockedBeforeLeases(item: QueuedPrompt): boolean {
        const walk = parseTodoWalk(item.repeatCount);
        const quest = this.activeQuestId();
        if (walk?.kind !== 'group' || !quest) { return false; }
        releaseUnblockedTodos(item.repeatCount, quest, QUEST_TODO_UNBLOCK_PORT);
        const plan = planMainStageDispatch(item.repeatCount, item.repeatIndex || 0, 1, walkEntriesOf(item, quest));
        if (plan.mode !== 'todo-blocked') { return false; }
        const t = plan.todos[0];
        logQueue(`Walk ${item.id}: its next member ${t.id} is blocked — held without claiming the group's leases`);
        this._holdTodoBlocked(item, `todo ${t.id} ${t.blockedReason ?? 'is blocked'}`, t.id);
        return true;
    }

    /** Give back every lease `item` holds. */
    private async _releaseItemLeases(item: QueuedPrompt): Promise<void> {
        const p = queueLeasePorts();
        const work = item.leaseWork;
        if (!p || !work?.held.length) { return; }
        try {
            const released = await releaseLeases(p, work);
            logQueue(`Item ${item.id}: leases released — ${released.flatMap((h) => h.resources).join(', ')}`);
        } catch (err) { logQueueError(`releasing the leases of ${item.id}`, err); }
        delete work.currentTodo;
        delete work.freeAfter;
        this.persist();
    }

    /** Give back the leases `item` took for its current todo (and what an agent claimed for it). */
    private async _releaseTodoLeases(item: QueuedPrompt): Promise<void> {
        const p = queueLeasePorts();
        const work = item.leaseWork;
        if (!p || !work?.currentTodo) { return; }
        try { await releaseLeases(p, work, ['todo', 'tool']); } catch (err) { logQueueError(`releasing the todo leases of ${item.id}`, err); }
        delete work.currentTodo;
        this.persist();
    }

    /**
     * The user's **Proceed anyway** for an item waiting for leases: it claims what is free, takes nothing another run
     * holds and goes on, the rest shown as not protected. Agents cannot choose it. Answers whether the item waited.
     */
    proceedAnywayLeases(id: string): boolean {
        const item = this._items.find((i) => i.id === id);
        if (!item?.leaseWork?.wait) { return false; }
        logQueue(`Item ${id}: Proceed anyway (by the user) past ${item.leaseWork.wait.text}`);
        item.leaseWork.proceedAnyway = true;
        this._retryLeaseWait(id);
        return true;
    }

    /** The header text of `item`'s leases (held, waiting, not protected, not coordinated, unknown packages). */
    leaseSummaryOf(item: QueuedPrompt): string | undefined {
        return leaseSummary(item.leaseWork);
    }

    /** Stop `item` before its first prompt: its branches could not be made. */
    private _stopForBranches(item: QueuedPrompt, message: string): never {
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the tools reach back into the queue
            (require('../tools/work-type-tools.js') as typeof import('../tools/work-type-tools')).liveWorkTypePorts()
                .notify('Queue item stopped: branches', `${message}.`);
        } catch { /* no notifications yet: the item's error says it */ }
        throw new BranchesError(`Item ${item.id}: ${message}`);
    }

    /**
     * The merge todo of a group on a branch that ends with it: its last member (after its review todo, which comes
     * before), role release_engineer; answers its id. A group that has one for the branch keeps it.
     */
    private _appendMergeTodo(quest: string, groupId: string, plan: Parameters<typeof mergeTodoRecord>[0], worktrees: Record<string, string>): string | undefined {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily, as the other todo writers here
        const qt = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
        // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's key
        const group = qt.findTodoById(quest, groupId) as (Record<string, unknown> & { comprised_of?: string[]; _sourceFile?: string }) | undefined;
        if (!group) { return undefined; }
        const members = Array.isArray(group.comprised_of) ? group.comprised_of.map(String) : [];
        const branch = planBranchName(plan);
        const existing = members.find((m) => !m.includes('/') && isMergeTodoOf(qt.findTodoById(quest, m) as { tags?: unknown } | undefined, branch));
        if (existing) { return existing; }
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily
        const { buildIdPrefix } = require('../utils/idPrefix') as typeof import('../utils/idPrefix');
        const slug = groupId.replace(/[^A-Za-z0-9-]+/g, '-').slice(0, 40);
        const id = `merge_${buildIdPrefix(new Date())}-${slug}`;
        qt.createTodo(quest, mergeTodoRecord(plan, groupId, worktrees, id) as never, group._sourceFile);
        // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
        qt.updateTodo(quest, groupId, { comprised_of: [...members, id] } as never);
        logQueue(`Group ${quest}/${groupId}: merge todo ${id} appended for ${branch}`);
        return id;
    }

    /** The merge item of a single todo on a branch that ends with it: queued right after its item. */
    private async _queueMergeItem(item: QueuedPrompt, plan: Parameters<typeof mergeItemText>[0], todoId: string, worktrees: Record<string, string>): Promise<string> {
        const merge = await this.enqueue({
            originalText: mergeItemText(plan, todoId, worktrees), run: itemRun(item), runIsExplicit: true, role: MERGE_ROLE,
            deferSend: true, initialStatus: 'pending', transport: item.transport, anthropicProfileId: item.anthropicProfileId, anthropicConfigId: item.anthropicConfigId,
        });
        // Right after the item (a walk's: after the merge items of the todos before), its review, when the review
        // mechanism queues one, between them.
        this._items = this._items.filter((i) => i !== merge);
        let at = this._items.indexOf(item) + 1;
        while (at > 0 && at < this._items.length && this._items[at].role === MERGE_ROLE && /has ended on its branch/.test(this._items[at].originalText ?? '')) { at++; }
        this._items.splice(at > 0 ? at : this._items.length, 0, merge);
        logQueue(`Item ${item.id}: merge item ${merge.id} queued after it for ${planBranchName(plan)}`);
        return merge.id;
    }

    /** Stop `item` for its revisioning mode: a USER NOTIFICATIONS entry, then the error that ends it unretried. */
    private _stopForMode(item: QueuedPrompt, message: string): never {
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the tools reach back into the queue
            (require('../tools/work-type-tools.js') as typeof import('../tools/work-type-tools')).liveWorkTypePorts()
                .notify('Queue item stopped: revisioning mode', `${message}.`);
        } catch { /* no notifications yet: the item's error says it */ }
        throw new RevisioningModeError(message);
    }

    /**
     * A process item's process must work in the revisioning mode of the unit it runs (06_cex1): the todo or group of
     * `item.process.todo` (its release todo's, group's or own mode, else the quest's); a release-branch mode needs a
     * release. Throws to stop it before its first prompt.
     */
    private _checkProcessMode(item: QueuedPrompt, quest: string): void {
        if (!item.process) { return; }
        const [todoQuest, todoId] = processTodoOf(item.process, quest);
        const tools = liveRevisioningModeTools();
        const mode = tools.liveProcessTodoMode(todoQuest, todoId, itemRun(item));
        if (mode.missingRelease) { this._stopForMode(item, `Process item ${item.id} (${item.process.id} on ${todoId}): ${mode.missingRelease}`); }
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the tools reach back into the queue
        const def = (require('../tools/work-type-tools.js') as typeof import('../tools/work-type-tools')).liveWorkTypePorts().processes().find((p) => p.id === item.process!.id);
        const mismatch = processModeMismatch(item.process.id, revisioningModesOf(def), mode);
        if (mismatch) { this._stopForMode(item, `Process item ${item.id} on ${todoId}: ${mismatch}`); }
    }

    /** The process a walk queued with a process starts on todo `todoId` (utils/queueProcessChoice.ts); undefined: none. */
    private _walkTodoProcess(item: QueuedPrompt, todoId: string): string | undefined {
        if (!item.processChoice || item.processChoice === 'none') { return undefined; }
        // A running process's own walks run as they are (05_cex3: their process is already running).
        if (item.processRun || item.processChild || item.processItem) { return undefined; }
        const quest = this.activeQuestId() ?? '';
        return walkTodoProcess(item, () => {
            const ports = liveWorkTypeStartPorts(quest);
            const run = itemRun(item);
            // The walked todo's own mode (06_cex1): a walk queues each todo alone.
            const mode = ports.unitMode?.(quest, { kind: 'todo', id: todoId }, run).mode ?? ports.questMode(quest);
            const runSettings = ports.runWorkType(run);
            return resolveWorkType({ run, ...(runSettings ? { runSettings } : {}), quest: ports.questWorkType(quest) ?? {} }, 'todo', {
                processes: ports.processes(), ...(mode ? { questMode: mode } : {}), laneProcesses: ports.laneProcesses(run),
                groupChain: workTypeGroupChain({ quest, id: todoId }, (q, id) => ports.todo(q, id)),
            });
        });
    }

    /**
     * Start `process` on the todo a walk reached (02b_rcy4): a process item on it is queued directly in front of the
     * walk, which steps back to pending with the todo counted and goes on after it. The todo stays in-progress (the
     * walk's claim is handed to the process); a process that cannot start on it stops the walk with an error.
     */
    private async _startWalkTodoProcess(item: QueuedPrompt, todo: { id: string; index: number }, process: string): Promise<DispatchOutcome> {
        const quest = this.activeQuestId() ?? '';
        item.repeatIndex = todo.index;
        item.repeatTodoId = todo.id;
        // The claim goes to the process: its settle (answer, on_done, chat variables) is not the walk's.
        item.todoClaim = undefined;
        this._restoreTodoChatVariables(item);
        let child: QueuedPrompt;
        try {
            child = await this.enqueue({
                originalText: '', process: { id: process, todo: `${quest}/${todo.id}` }, run: itemRun(item), runIsExplicit: true,
                deferSend: true, initialStatus: 'pending', transport: item.transport, anthropicProfileId: item.anthropicProfileId, anthropicConfigId: item.anthropicConfigId,
                ...(item.role ? { role: item.role } : {}),
            });
        } catch (err) {
            throw new InvalidWorkTypeError(`The walk ${String(item.repeatCount)} cannot start ${process} on ${todo.id}: ${(err as Error).message}`);
        }
        this._items = orderForBetween(this._items, item, child);
        item.status = 'pending';
        item.awaitingAnswer = false;
        item.inFlightRepetition = undefined;
        logQueue(`MP dispatch: walk ${item.id} starts ${process} on ${todo.id} (process item ${child.id}); it goes on after it`);
        this.persist();
        this._onDidChange.fire();
        setTimeout(() => { void this.sendNext(); }, 0);
        return 'paused';
    }

    /** Erase the prompt todo of a process item that finished or was removed (utils/promptTodos.ts). */
    private _erasePromptTodo(item: QueuedPrompt): void {
        try {
            if (erasePromptTodoOf(item.process, this.activeQuestId() ?? '')) { logQueue(`Process item ${item.id}: its prompt todo ${item.process!.todo} erased`); }
        } catch (err) { logQueueError(`erasing the prompt todo of ${item.id}`, err); }
    }

    private async _dispatchProcessItem(item: QueuedPrompt, frame?: symbol): Promise<DispatchOutcome> {
        const service = this.processService;
        const quest = this.activeQuestId() ?? '';
        // Back in the frame with a prompt marked in flight: its answer came (a resend after a restart ends here too).
        if (item.processProgress?.sent?.answer === 'pending') { service.answered(item, true); }
        const judge = item.processProgress?.judge;
        if (judge?.status === 'queued' && !(judge.item && this._isLiveItem(judge.item))) { service.judgeFinished(item); }
        delete item.processHold;
        const stack = service.levels(item, quest);
        // Before its first prompt: the process must work in its unit's revisioning mode (06_cex1, BP-8).
        if (!item.processProgress?.started) {
            this._checkProcessMode(item, quest);
            // Its branches, before its first prompt (06_cex3): the unit its process runs on.
            const [todoQuest, todoId] = processTodoOf(item.process!, quest);
            const record = findProcessTodo(todoQuest, todoId);
            const unit: PlannedUnit = !record ? { kind: 'prompt', quest: todoQuest } : { kind: record.isGroup ? 'group' : 'todo', quest: todoQuest, id: todoId };
            await this._prepareBranches(item, unit);
            // A group process holds its group's leases from its first member to its last (06_cex5).
            if (unit.kind === 'group' && !(await this._leasesAtStart(item, 'group', todoQuest, todoId))) { return 'paused'; }
            if (unit.kind === 'todo' && !item.leaseWork?.action) { this._leaseActionOf(item, todoQuest, { kind: 'todo', id: todoId }); }
        }
        if (!item.processProgress?.started || stack?.queuedBy !== item.id) {
            const lane = this._items.filter((i) => laneOf(i) === laneOf(item));
            const start = service.start(item, quest, lane, (id) => this._isLiveItem(id));
            // A refusal at its start does not change by itself (08_cex13): failed without a retry.
            if (start.kind === 'refused') { throw new ProcessItemUnretryableError(`Process item: ${start.reason}`); }
            // The todo it was queued for is done already (04_cex6): it ends without prompts.
            if (start.kind === 'finished') {
                item.answerText = `Nothing to run: ${start.reason}.`;
                item.processProgress = { ...(item.processProgress ?? { prompts: 0, levels: [] }), status: 'finished' };
                item.awaitingAnswer = false;
                logQueue(`Process item ${item.id}: ${start.reason} — ended without prompts`);
                this.persist();
                return 'done';
            }
            if (start.kind === 'hold') {
                const busy = lane.find((i) => i !== item && i.process && i.processProgress?.status === 'running' && (i.processProgress.prompts > 0 || !!i.processProgress.started) && this._isLiveItem(i.id));
                this._holdProcess(item, start.hold, busy);
                return 'paused';
            }
            logQueue(`Process item ${item.id}: ${start.created ? 'started' : 'continues'} ${item.process!.id} on ${item.process!.todo}`);
            this.persist();
            this._onDidChange.fire();
        }
        // Its process's settings apply to its run while it runs (04_cex7): at its start, and again after an error and a resend.
        if (!item.processSettings) { this._applyProcessSettings(item, 'started'); }
        for (let step = 0; step < 500; step++) {
            // The between-prompts slot: the step's children, the messages, an item placed next — they run first.
            const slot = processSlot(this._items, item);
            if (slot.length) {
                this._recordProcess(item, { kind: 'slot', items: slot.map((e) => ({ id: e.item.id, why: e.why })) });
                this._items = orderForSlot(this._items, item, slot.map((e) => e.item));
                item.status = 'pending';
                item.awaitingAnswer = false;
                logQueue(`Process item ${item.id} steps aside for ${slot.map((e) => `${e.item.id} (${e.why})`).join(', ')}`);
                this.persist();
                this._onDidChange.fire();
                setTimeout(() => { void this.sendNext(); }, 0);
                return 'paused';
            }
            const action = service.next(item, quest, this._items, this.anthropicSessionOf(item));
            switch (action.kind) {
                case 'send': {
                    if (this._pauseBeforeNextDispatch(item)) { return 'paused'; }
                    const levels = service.levels(item, quest)!.levels;
                    const template = service.inputTemplate(item, levels);
                    const todoId = this._processTodoIdHere(service.levelTodoRef(item, quest, levels));
                    // The group's leases given back at a hold are claimed again before the loop goes on (grplease2).
                    if (!(await this._reclaimGroupLeases(item, quest))) { return 'paused'; }
                    // The leases of the loop's todo, before its first prompt (06_cex5); the todo before it gives back what it added.
                    if (todoId && todoId !== item.leaseWork?.group && !(await this._leasesForTodo(item, quest, todoId))) { return 'paused'; }
                    // A prompt process's input (05_cex3): the queued prompt before its first prompt, never placeholder-expanded.
                    const promptInput = service.promptInput(item, levels);
                    const expanded = await runInProcessPosition(item.processRun, () => runWithQueueRole(this.stageRoleSource(item, 'main', todoId), () => runWithTodoContext(this._todoContextOf(item, todoId), () => this._buildExpandedText(
                        action.prompt, template, { repeatCount: 1, repeatIndex: 0 }, { templateRepeatCount: 1, templateRepeatIndex: 0 },
                    ))));
                    const text = promptInput !== undefined ? promptInputBlock(promptInput, expanded) : expanded;
                    const resolved = {
                        ...this.resolveStageTransport(item),
                        ...(action.session.own !== 'item' ? { session: runSessionName(action.session.name, itemRun(item)) } : {}),
                        iterationKey: `process:${action.position}`,
                        item,
                    };
                    service.promptSent(item, levels, action.position);
                    item.expandedText = text;
                    item.sentAt = new Date().toISOString();
                    item.awaitingAnswer = true;
                    item.lastDispatched = {
                        kind: 'main', expandedText: text, transport: resolved.transport,
                        anthropicProfileId: resolved.anthropicProfileId, anthropicConfigId: resolved.anthropicConfigId,
                        iterationKey: resolved.iterationKey, dispatchedAt: new Date().toISOString(),
                    };
                    // On disk before it is sent: a restart meanwhile resends it.
                    this.persist();
                    this._onDidChange.fire();
                    const result = await this.dispatchStage(text, resolved, item);
                    if (this._frameLostAfterDispatch(item, frame, result)) { return 'paused'; }
                    this._onPromptSent.fire(item);
                    item.awaitingAnswer = false;
                    service.answered(item, true);
                    this._recordProcess(item, { kind: 'prompt', prompt: text, answer: result.answerText, position: action.position });
                    logQueue(`Process item ${item.id}: prompt at ${action.position} answered`);
                    this.persist();
                    this._onDidChange.fire();
                    continue;
                }
                case 'wait-answer':
                    return 'paused';
                case 'wait-children':
                    this._holdProcess(item, { kind: 'wait', text: `waits for the step's items: ${action.ids.join(', ')}` });
                    return 'paused';
                case 'slot':
                    continue;
                case 'ask-user': {
                    const options = service.decisionOptions(item, quest);
                    const what = action.what === 'user-step' ? 'a user step to confirm' : action.what === 'gate' ? 'the gate to decide' : 'a decision';
                    this._holdProcess(item, { kind: 'ask-user', text: `${what}${options ? ` — ${options.message}: ${options.options.map((o) => o.label).join(' | ')}` : ''}` });
                    return 'paused';
                }
                case 'judge': {
                    // The deputy of the decision (07_cex4): the user first for `userFirst` minutes, then the judge, the
                    // coordinator or the quest keeper; the user when the definition says so.
                    if (await this._dispatchDeputy(item, quest, action.position, action.decision) === 'held') { return 'paused'; }
                    this.persist();
                    continue;
                }
                case 'move': {
                    // The member it was told to pause at (qmemorder1): the run pauses before the loop starts it.
                    if (action.member && item.pauseAtTodo && !action.member.pseudoGroup) {
                        const group = this.groupOfItem(item.id);
                        // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily: the todo store imports the queue's neighbours
                        const order = group ? ((require('./questTodoManager') as typeof import('./questTodoManager')).findTodoById(group.quest, group.groupId)?.comprised_of ?? []) : [];
                        if (this._pauseAtTodoReached(item, order, action.member.member.ref) && this._pauseBeforeNextDispatch(item)) { return 'paused'; }
                    }
                    // The group's leases given back at its hold: claimed again before the loop starts the next member (grplease2).
                    if (!(await this._reclaimGroupLeases(item, quest))) { return 'paused'; }
                    // A loop over a group's todos starting a member: the next free member first while it waits for a lease (rmcfollow23).
                    const move = action.member ? await this._leaseLoopMember(item, quest, action) : action;
                    if (!move) { return 'paused'; }
                    const applied = service.applyMove(item, quest, move);
                    if (!applied.ok) { throw new Error(`Process item: ${applied.reason}`); }
                    logQueue(`Process item ${item.id}: ${move.why}${move.notes?.length ? ` (${move.notes.join('; ')})` : ''}`);
                    this.persist();
                    this._onDidChange.fire();
                    continue;
                }
                case 'hold':
                    this._holdProcess(item, { kind: action.hold, text: action.text });
                    // Held at a blocked member (or its todo blocked), no step running: no lease is kept meanwhile (grplease2).
                    if (action.hold === 'todo-blocked') { void this._giveBackLeasesWhileHeld(item, action.text, { processLoop: true }); }
                    return 'paused';
                case 'finished':
                    // Not while its group has open members (groupopen1): it holds at its end until they are done or accepted.
                    if (!item.groupOpenAccepted) {
                        const open = this._processGroupOpen(item, quest);
                        if (open) {
                            this._recordGroupOpen(item, quest, open);
                            this._holdProcess(item, { kind: 'group-open', text: groupOpenHoldText(open.group, open.open) });
                            return 'paused';
                        }
                    }
                    this._endGroupOpen(item);
                    service.finish(item, quest);
                    this._erasePromptTodo(item);
                    this._restoreProcessSettings(item, 'ended');
                    item.awaitingAnswer = false;
                    item.inFlightRepetition = undefined;
                    logQueue(`Process item ${item.id}: ${item.process!.id} on ${item.process!.todo} finished`);
                    this.persist();
                    this._afterProcessChange();
                    return 'done';
                case 'error':
                    // An inconsistent phase hold (08_cex12) fails without a retry: the plan has to be fixed first.
                    if (action.reason.startsWith(PHASE_HOLD_INCONSISTENT)) { throw new ProcessItemUnretryableError(`Process item: ${action.reason}`); }
                    throw new Error(`Process item: ${action.reason}`);
            }
        }
        throw new Error('Process item: no way on after 500 moves');
    }

    /**
     * Apply process item `item`'s process `settings` to its run (04_cex7): the switches with a mechanism take them at
     * run level until it ends; the item records them (its header shows them) and the notification log says so.
     */
    private _applyProcessSettings(item: QueuedPrompt, why: 'started' | 'reloaded'): void {
        if (item.processSettings && why === 'started') { return; }
        try {
            const settings = item.processSettings?.settings ?? this.processService.settingsOf(item);
            if (!settings || !item.process) { return; }
            const run = itemRun(item);
            const result = processSettingsRuntime.apply(run, item.id, item.process.id, settings);
            item.processSettings = { run, settings, applied: result.applied, at: item.processSettings?.at ?? new Date().toISOString() };
            const text = describeSettings(settings);
            logQueue(`Process item ${item.id}: settings ${why === 'reloaded' ? 're-applied' : 'applied'} to run ${run} — ${text}${result.inert.length ? ` (no mechanism yet: ${result.inert.join(', ')})` : ''}`);
            this._logProcessSettings(item, `${why === 'reloaded' ? 're-applied' : 'applied'}: ${text}`);
            this.persist();
        } catch (err) { logQueueError(`applying the settings of process item ${item.id}`, err); }
    }

    /** Restore what `item`'s settings changed in its run: the run's own values again (04_cex7). */
    private _restoreProcessSettings(item: QueuedPrompt, why: 'ended' | 'aborted' | 'removed' | 'failed' | 'gone'): void {
        const applied = item.processSettings;
        if (!applied) { return; }
        try {
            const restored = processSettingsRuntime.restore(applied.run, item.id);
            logQueue(`Process item ${item.id} ${why}: settings restored in run ${applied.run}${restored.length ? ` (${restored.join(', ')})` : ''}`);
            this._logProcessSettings(item, `restored (${why}): ${describeSettings(applied.settings)}`);
        } catch (err) { logQueueError(`restoring the settings of process item ${item.id}`, err); }
        delete item.processSettings;
    }

    /** The runs whose queue went from sending to done (utils/runFinishTracker.ts). */
    private readonly _runFinishes = new RunFinishTracker();

    /** Log `runFinished` for every run whose queue is done since the last change (NOTIFICATIONS lists it). */
    _noteRunFinishes(): void {
        const done = this._runFinishes.observe(this._items);
        if (!done.length) { return; }
        try {
            emitNotifications(done.map((f) => ({
                type: 'runFinished' as const,
                run: f.run,
                item: { id: f.lastItemId, run: f.run, kind: 'run', preview: `${f.sent} item${f.sent === 1 ? '' : 's'} sent; last: ${f.lastPreview}` },
                who: { kind: 'extension' as const, label: 'the run\'s queue is done' },
            })));
        } catch { /* the log is not configured */ }
    }

    private _logProcessSettings(item: QueuedPrompt, what: string): void {
        try {
            const draft = queueItemDraft('itemQueued', item);
            emitNotifications([{ ...draft, type: 'processSettings', who: { kind: 'extension', label: `process settings ${what}` } }]);
        } catch { /* the log is not configured */ }
    }

    /** At start: the open process items' settings apply again; those of items that ended meanwhile are dropped. */
    private _reapplyProcessSettings(): void {
        for (const item of this._items) {
            if (!item.processSettings) { continue; }
            if (this._isLiveItem(item.id)) { this._applyProcessSettings(item, 'reloaded'); } else { delete item.processSettings; }
        }
    }

    /** Clear the `queuedBy` marks of the window quest's todo processes that name no open queue item. */
    private _clearStaleProcessMarks(): void {
        const quest = this.activeQuestId();
        if (!quest) { return; }
        try {
            const cleared = this.processService.clearStale(quest, (id) => this._isLiveItem(id));
            if (cleared.length) { logQueue(`Stale process marks cleared on ${cleared.join(', ')} (their queue items are gone)`); }
        } catch (err) { logQueueError('clearing stale process marks', err); }
    }

    /**
     * Take a decision for process item `id` held at a gate, a decision or a user step (the decision dialog, the
     * judge through tomAi_setProcessState): `choice` an option's label or kind (`confirm` for a user step). The
     * item is released and goes on.
     */
    decideProcessItem(id: string, choice: string, by: ProcessMover = 'user'): { ok: true; position: string } | { ok: false; reason: string } {
        const item = this._items.find((i) => i.id === id);
        if (!item?.process) { return { ok: false, reason: `no process item ${id}` }; }
        const result = this.processService.decide(item, this.activeQuestId() ?? '', choice, by);
        if (!result.ok) { return result; }
        // Decided elsewhere (the judge, an agent, another ask): the open ask closes.
        this._closeProcessAsk(item, `The decision was taken (${choice}, by ${by}).`);
        if (item.status === 'todo-blocked') {
            item.status = 'pending';
            delete item.blockedOn;
        }
        delete item.processHold;
        this._recordProcess(item, { kind: 'decision', text: `${choice} — now at ${result.position} (by ${by})` });
        logQueue(`Process item ${id}: decided "${choice}" by ${by} — now at ${result.position}`);
        this.persist();
        this._onDidChange.fire();
        if (this._autoSendFor(item)) { setTimeout(() => { void this.sendNext(); }, 0); }
        return result;
    }

    /**
     * Abort process item `id` (the PROCESS view's Abort, tomAi_resetProcess on its todo): its turn is stopped, the
     * todo's entry goes back to where the item found it (removed when the item created it), and the item ends as
     * aborted. Answers what happened to the entry.
     */
    abortProcessItem(id: string): { ok: true; entry: 'removed' | 'restored' | 'untouched' } | { ok: false; reason: string } {
        const item = this._items.find((i) => i.id === id);
        if (!item?.process) { return { ok: false, reason: `no process item ${id}` }; }
        if (item.status === 'sending') { this._cancelActiveDispatch(item); }
        const entry = this.processService.abort(item, this.activeQuestId() ?? '');
        this._erasePromptTodo(item);
        this._closeProcessAsk(item, 'The process item was aborted.');
        this._restoreProcessSettings(item, 'aborted');
        // An aborted process item gives back everything it holds (06_cex5).
        if (item.leaseWork?.held.length) { void this._releaseItemLeases(item); }
        item.status = 'sent';
        item.awaitingAnswer = false;
        item.inFlightRepetition = undefined;
        delete item.blockedOn;
        item.answerText = `Aborted: the process on ${item.process.todo} was ${entry === 'removed' ? 'removed from the todo' : entry === 'restored' ? 'set back to where the item started it' : 'left as it was'}.`;
        logQueue(`Process item ${id} — ${item.answerText}`);
        this.persist();
        this._onDidChange.fire();
        // A completion like any other: the queue goes on only through the one gate (the items it held are looked at then).
        if (this._shouldAdvanceQueueAfter(item)) { void this.sendNext(); }
        return { ok: true, entry };
    }

    /** Move process item `id`'s running level by hand (tomAi_setProcessState from its prompt or a child's); a held item is released. */
    setProcessItemState(id: string, change: ProcessChange, by: ProcessMover = 'agent'): { ok: true; state: ProcessState } | { ok: false; reason: string } {
        const item = this._items.find((i) => i.id === id);
        if (!item?.process) { return { ok: false, reason: `no process item ${id}` }; }
        const result = this.processService.setState(item, this.activeQuestId() ?? '', change, by);
        if (!result.ok) { return result; }
        this._closeProcessAsk(item, `The process was moved (by ${by}).`);
        if (item.status === 'todo-blocked') { item.status = 'pending'; delete item.blockedOn; }
        logQueue(`Process item ${id}: state set by hand`);
        this.persist();
        this._onDidChange.fire();
        return result;
    }

    /** Where process item `item`'s process stands, as text; undefined for another item. */
    processPositionOf(item: Pick<QueuedPrompt, 'id' | 'process'>): string | undefined {
        if (!item.process) { return undefined; }
        try { return this.processService.positionTextOf(item as QueuedPrompt, this.activeQuestId() ?? ''); } catch { return undefined; }
    }

    /** The process item driving the todo `quest/todo`'s process `process`, if any is in the queue. */
    processItemOf(quest: string, todo: string, process: string): QueuedPrompt | undefined {
        return this._items.find((i) => i.process?.id === process && this._isLiveItem(i.id) && processTodoOf(i.process, this.activeQuestId() ?? '').join('/') === `${quest}/${todo}`);
    }

    /** Check if a timed request already has a pending item in the queue. */
    hasTimedPending(timedRequestId: string): boolean {
        // We encode the timed request ID in the item's id as a prefix convention
        // or check by matching originalText. For simplicity, check by type + template combo.
        // The TimerEngine should set a unique marker.
        return false; // TimerEngine will use its own deduplication
    }

    // ----- persistence -------------------------------------------------------

    /**
     * A guideline section or option renamed (gsel7b): the choices this window
     * holds in memory — its queue items' and its runs' — carried over to the new
     * name and written (only the items and runs that changed; the runs as changed
     * by this window, so another window's write does not take them back).
     * Answers how many items and runs changed.
     */
    applyAspectRename(rename: AspectRename): { items: number; runs: number } {
        let items = 0;
        for (const item of this._items) {
            const next = renameInChoices(item.guidelines, rename);
            if (next) { item.guidelines = next; items++; }
        }
        let runs = 0;
        for (const [run, settings] of [...this._runSettings]) {
            const next = renameInChoices(settings.guidelines, rename);
            if (next) { this._putRunSettings(run, { ...settings, guidelines: next }); runs++; }
        }
        if (items) { this.persist(); }
        if (runs) { this.persistSettings(); }
        if (items || runs) { this._onDidChange.fire(); }
        return { items, runs };
    }

    private persist(): void {
        this.trimSentHistory();
        this._persistToFiles();
        this._refreshQueueWindowStatus();
        // The barrier items' files follow the queue (vscimpb188): a lane still to reach its barrier is waited for.
        try { this._syncBarrierFiles(); } catch (e) { logQueue(`Barrier files not written: ${(e as Error).message}`); }
    }

    private restore(): void {
        const entries = readAllEntries();
        this._loadFromEntryFiles(entries);
        console.log('[PromptQueueManager] restore: loaded', this._items.length, 'items from queue files');
        // Chat sends that can no longer report back (their window is gone) are settled.
        // A chat send that waited in an ask is kept and its ask shown again (vscimpb166); the others are settled.
        this._keepItemsWithOpenAsk(this._items.filter((i) => i.status === CHAT_STATUS));
        if (settleRunningChatItems(this._items, { ownWindowId: getWindowStatusWindowId(), liveWindowIds: liveWindowIdSet(), isActive: (id) => this._openAsksToRestore.has(id) || this._restoringAsks.has(id) }) > 0) {
            this._persistToFiles();
        }

        // Crash recovery is applied inside _loadFromEntryFiles so it runs
        // for both initial activation and subsequent file-watcher reloads.
        // lastDispatched is preserved so the Resend button can replay the
        // interrupted stage after a VS Code crash or window reload.

        // Restore queue-level settings
        this.restoreSettings();

        // A todo's process marked by a queue item that is gone (04_cex4): the mark is cleared.
        this._clearStaleProcessMarks();
        // The settings of the process items still open apply to their runs again (04_cex7).
        this._reapplyProcessSettings();

        this._applyActivationRunSettings();
        // Runs whose soft-interrupted turn the reload lost stay paused, whatever Auto-Start says (vscimpb112).
        this._pauseLostSoftRuns();

        if (this._anyRunMayStart() && this._mayDrain()) {
            void this.sendNext();
        }

        // Reflect the restored queue state in the window-status dot.
        this._refreshQueueWindowStatus();
    }

    /**
     * At activation, per run: Auto-Start decides whether the run sends (every
     * run with settings of its own and every run that has items now; a run
     * created later starts from the start values), and a paused run with
     * Auto-Continue and pending repetitions (or an interrupted item) starts
     * after 30 seconds.
     */
    private _applyActivationRunSettings(): void {
        for (const item of this._items) {
            const run = itemRun(item);
            if (!this._runSettings.has(run)) { this._runSettings.set(run, { ...this._runStart }); }
        }
        for (const [run, settings] of this._runSettings) {
            settings.autoSend = settings.autoStart;
            if (settings.autoStart) { logQueue(`Auto-start: run ${run} sends on activation`); continue; }
            if (!settings.autoContinue) { continue; }
            const own = this._items.filter((i) => itemRun(i) === run);
            const hasPendingRepetitions = own.some(i =>
                i.status === 'pending' &&
                ((resolveRepeatCount(i.templateRepeatCount) > 1 && (i.templateRepeatIndex ?? 0) >= 1) ||
                 (resolveRepeatCount(i.repeatCount ?? 1) > 1 && (i.repeatIndex ?? 0) >= 1)),
            );
            if (!hasPendingRepetitions && !own.some(i => i.status === 'interrupted')) { continue; }
            logQueue(`Auto-continue: run ${run} has pending repetitions, scheduling its start in 30s`);
            this._autoContinueTimers.set(run, setTimeout(() => {
                this._autoContinueTimers.delete(run);
                logQueue(`Auto-continue: run ${run} sends again to resume its repetitions`);
                this.setRunAutoSend(run, true, 'auto-continue: pending repetitions');
            }, 30_000));
        }
    }

    /**
     * Persist the run settings (`runs:` of queue-settings.yaml). The file's
     * top-level keys stay as they are — read as the start values of a new run —
     * and are written only by {@link setDefaultQueueSettings}.
     */
    private persistSettings(): void {
        // Auto-send toggling changes whether this window drives the queue, so
        // refresh the live 'queue' window-status dot.
        this._refreshQueueWindowStatus();
        writeQueueSettings({ [RUNS_BY_QUEST_KEY]: this._changedRunsInFile() });
    }

    /** The runs this window changed since it last wrote them (vscimpb168: only those are written). */
    private readonly _changedRuns = new Set<string>();
    private readonly _droppedRuns = new Set<string>();

    /** Store a run's settings as changed by this window (written at the next persist). */
    private _putRunSettings(run: string, settings: RunQueueSettings): void {
        this._runSettings.set(run, settings);
        this._changedRuns.add(run);
        this._droppedRuns.delete(run);
    }

    /** Drop a run's settings (written at the next persist). */
    private _dropRunSettings(run: string): void {
        this._runSettings.delete(run);
        this._changedRuns.delete(run);
        this._droppedRuns.add(run);
    }

    /** The quest whose run settings this window keeps (`runs-by-quest.<quest>`). */
    private _settingsQuest(): string {
        return this.activeQuestId() || 'default';
    }

    /**
     * The file's `runs-by-quest` with this window's changes in it (vscimpb168): read fresh, so the runs another
     * window changed and the runs this window only holds in memory (a run's auto-send set from its Auto-Start at
     * activation) are left as the file has them. One window cannot switch another's run off.
     */
    private _changedRunsInFile(): Record<string, Record<string, unknown>> {
        const changed = new Map<string, RunQueueSettings>();
        for (const run of this._changedRuns) {
            const s = this._runSettings.get(run);
            if (s) { changed.set(run, s); }
        }
        const value = questRunsInFile(readQueueSettings(), this._settingsQuest(), changed, this._droppedRuns);
        this._changedRuns.clear();
        this._droppedRuns.clear();
        return value;
    }

    /** Restore the run settings from disk: this quest's (`runs-by-quest`), else the old shared `runs:`. */
    private restoreSettings(): void {
        const stored = readQuestRunQueueSettings(readQueueSettings(), this._settingsQuest());
        this._runStart = stored.start;
        this._runSettings = stored.runs;
        logQueue(`restoreSettings: runs ${[...this._runSettings.keys()].join(', ')}`);
    }

    // ----- settings per run (vscimpb60a) ---------------------------------------

    /** The window's run: the run the queue-wide accessors (autoSendEnabled, defaultTransport, ...) read and set. */
    private _windowRun(): string {
        return normalizeRun(windowProcessRun());
    }

    /** The live settings of `run` (its own, else the start values; never stored by reading). */
    private _settingsOf(run: string | undefined): RunQueueSettings {
        const name = normalizeRun(run ?? this._windowRun());
        return this._runSettings.get(name) ?? this._runStart;
    }

    /** Whether `item` belongs to `run` (every item when `run` is undefined; a chat send to the run it ran in, else `default`). */
    private _inRun(item: QueuedPrompt, run: string | undefined): boolean {
        return run === undefined || itemRun(item) === normalizeRun(run);
    }

    /** The settings of the run `item` belongs to. */
    private _itemSettings(item: QueuedPrompt): RunQueueSettings {
        return this._settingsOf(itemRun(item));
    }

    /** Whether the run of `item` sends (its auto-send). */
    private _autoSendFor(item: QueuedPrompt): boolean {
        return this._itemSettings(item).autoSend;
    }

    /** The runs whose auto-send is off: their lanes start nothing (utils/queueLanes.ts). */
    private _pausedRuns(force?: ReadonlySet<string>): string[] {
        const runs = new Set<string>([...this._runSettings.keys()]);
        for (const i of this._items) { runs.add(itemRun(i)); }
        return [...runs].filter((run) => !this._settingsOf(run).autoSend && !force?.has(run)).sort();
    }

    /** Whether some run with auto-send on has an item to start. */
    private _anyRunMayStart(): boolean {
        return this._items.some((i) => (i.status === 'pending' || i.status === 'interrupted') && this._autoSendFor(i));
    }

    /** The window's run (the run the queue-wide accessors and a command without a run act on). */
    get windowRun(): string { return this._windowRun(); }


    /** The settings of `run` (default: the window's run), a copy. */
    runQueueSettings(run?: string): RunQueueSettings {
        return { ...this._settingsOf(run) };
    }

    /** Whether `run` has queue settings of its own (a lane created: the standard runs at start, 02_cex1). */
    hasOwnRunSettings(run: string): boolean {
        return this._runSettings.has(normalizeRun(run));
    }

    /** Every run with settings of its own, `default` first, with a copy of them. */
    allRunQueueSettings(): Array<{ run: string; settings: RunQueueSettings }> {
        return [...this._runSettings.keys()]
            .sort((a, b) => Number(b === DEFAULT_RUN) - Number(a === DEFAULT_RUN) || a.localeCompare(b))
            .map((run) => ({ run, settings: { ...this._runSettings.get(run)! } }));
    }

    /**
     * Change settings of `run` (default: the window's run): stored, persisted,
     * shown. Auto-send coming on starts the run's lane (its paused item first).
     */
    setRunQueueSettings(run: string | undefined, patch: Partial<RunQueueSettings>, source?: string, opts: { transient?: boolean } = {}): void {
        const name = normalizeRun(run ?? this._windowRun());
        const before = this._settingsOf(name);
        const next: RunQueueSettings = { ...before, ...patch };
        if (patch.walkContinuations !== undefined) { next.walkContinuations = validContinuations(patch.walkContinuations) ?? before.walkContinuations; }
        for (const key of ['defaultAnthropicProfileId', 'defaultAnthropicConfigId', 'defaultAgentSdkSession', 'defaultMessageTemplateId', 'defaultRole'] as const) {
            if (key in patch) { next[key] = (typeof patch[key] === 'string' ? (patch[key] as string).trim() : '') || undefined; }
        }
        // Auto-send set by the user or a tool: a hold that paused the run no longer decides its resume.
        if (patch.autoSend !== undefined) {
            for (const i of this._items) { if ((i.holdPausedRun || i.holdLentAutoSend) && itemRun(i) === name) { delete i.holdPausedRun; delete i.holdLentAutoSend; } }
        }
        this._putRunSettings(name, next);
        const changed = Object.keys(patch).filter((k) => (before as unknown as Record<string, unknown>)[k] !== (next as unknown as Record<string, unknown>)[k]);
        // Who switched it (pausesrc1): a pause that stops a run must say where it came from.
        const sourceText = changed.includes('autoSend') ? ` (${source ?? 'source not named'})` : '';
        if (changed.length) { logQueue(`Run ${name}: ${changed.map((k) => `${k}=${String((next as unknown as Record<string, unknown>)[k])}`).join(', ')}${sourceText}`); }
        // Switched off while an item of the run is sending: the user sees the run stop after it, so USER NOTIFICATIONS says why.
        if (changed.includes('autoSend') && next.autoSend === false && !opts.transient) {
            const sending = this._items.find((i) => i.status === 'sending' && itemRun(i) === name && !isControlItem(i));
            if (sending) {
                emitRunPaused(name, source ?? 'source not named', sending.id, [`The running item ${sending.id} finishes; the next item waits until the run is resumed.`]);
            }
        }
        this.persistSettings();
        this._onDidChange.fire();
        // Auto-send set on (also when it already was: the run's lane is started, as switching it on always did).
        if (patch.autoSend === true) { this._onRunResumed(name); }
    }

    /** The start values: what a run without settings of its own (and a run created later) has; the file's top-level keys. */
    startQueueSettings(): RunQueueSettings {
        return { ...this._runStart };
    }

    /** The shown settings in which `run` (default: the window's run) differs from the start values; none = Make default has nothing to write. */
    defaultQueueSettingsDiff(run?: string): Array<keyof RunQueueSettings> {
        return defaultSettingsDiff(this._settingsOf(run), this._runStart);
    }

    /**
     * Make default (vscimpb60g): write the shown settings of `run` (default: the
     * window's run; utils/runQueueSettings.ts DEFAULT_SETTING_FIELDS) as the
     * top-level keys of queue-settings.yaml — the start values. A run with
     * settings of its own (`run` included) keeps them; runs without, and runs
     * created later, take the new values. `runs:` and the file's other keys stay
     * as they are. Answers the fields that changed.
     */
    setDefaultQueueSettings(run?: string): Array<keyof RunQueueSettings> {
        const name = normalizeRun(run ?? this._windowRun());
        const from = this._settingsOf(name);
        const changed = defaultSettingsDiff(from, this._runStart);
        this._runStart = startWithDefaultsFrom(this._runStart, from);
        logQueue(`Make default from run ${name}: ${changed.length ? changed.join(', ') : 'nothing changed'}`);
        this._refreshQueueWindowStatus();
        writeQueueSettings({ ...runQueueSettingsToKeys(this._runStart, DEFAULT_SETTING_FIELDS), [RUNS_BY_QUEST_KEY]: this._changedRunsInFile() });
        this._onDidChange.fire();
        return changed;
    }

    /**
     * Switch the auto-send of `run` on or off (default: the window's run). `source` names who did it — a button, Telegram,
     * a control item, the release controls, the status page, a tool — and goes into the queue log, and into USER
     * NOTIFICATIONS when it pauses a run whose item is sending (pausesrc1). `transient`: switched back within the same
     * call, so it notifies nobody.
     */
    setRunAutoSend(run: string | undefined, on: boolean, source: string, opts: { transient?: boolean } = {}): void {
        this.setRunQueueSettings(run, { autoSend: on }, source, opts);
    }

    /** Switch off the auto-send of the run `item` belongs to (an error, an interrupt, needs attention, ...), saying why. */
    private _pauseRunOf(item: QueuedPrompt | undefined, why: string): boolean {
        const run = item ? itemRun(item) : this._windowRun();
        if (!this._settingsOf(run).autoSend) { return false; }
        this._putRunSettings(run, { ...this._settingsOf(run), autoSend: false });
        logQueue(`Run ${run} paused: ${why}`);
        // USER NOTIFICATIONS: the queue holds for the user (vscimpb170).
        emitRunPaused(run, why, item?.id);
        this.persistSettings();
        this._onDidChange.fire();
        return true;
    }

    /**
     * Auto-send of `run` just came on: its interrupted item goes first, else
     * its paused sending item resumes, else the free lanes take their next
     * items. A sending item whose stage is still in flight goes on by itself
     * (a second frame beside it would send the walk twice, vscimpb53).
     */
    private _onRunResumed(run: string): void {
        // A held turn goes on first: nothing is resent (vscimpb112).
        if (this._releaseHeldItems(run)) { return; }
        if (this._resumeInterruptedItem(run)) { return; }
        this._resumePausedLanes(run);
        const hasWork = this._items.some(i => i.status === 'pending' || i.status === 'decision-needed' || i.status === 'todo-blocked');
        if (hasWork && this._mayDrain()) { void this.sendNext(); }
    }

    /**
     * Queue-level default transport + anthropic target ids. New items
     * without an explicit transport inherit from this default at dispatch
     * time (spec §4.10). The defaults also drive what the Add form in
     * the queue editor pre-selects.
     */
    get defaultTransport(): QueuedTransport { return this._settingsOf(undefined).defaultTransport; }
    get defaultAnthropicProfileId(): string | undefined { return this._settingsOf(undefined).defaultAnthropicProfileId; }
    get defaultAnthropicConfigId(): string | undefined { return this._settingsOf(undefined).defaultAnthropicConfigId; }
    get defaultMessageTemplateId(): string | undefined { return this._settingsOf(undefined).defaultMessageTemplateId; }
    get defaultAgentSdkSession(): string | undefined { return this._settingsOf(undefined).defaultAgentSdkSession; }

    /** Set a run's default Agent SDK session (default: the window's run); '' / undefined = the run's own `default`. */
    setDefaultAgentSdkSession(name: string | undefined, run?: string): void {
        this.setRunQueueSettings(run, { defaultAgentSdkSession: name });
    }

    /** Set a run's default role (default: the window's run); '' / undefined = the role `default` (gsel3; utils/promptRole.ts). */
    setDefaultRole(role: string | undefined, run?: string): void {
        this.setRunQueueSettings(run, { defaultRole: role && role.trim() ? role.trim() : DEFAULT_RUN_ROLE });
    }

    /**
     * The guideline choices of a staged or pending item (gsel4); undefined or
     * {} clears them. False when the item cannot change them (missing, or past
     * pending); the caller checks them against the sections.
     */
    updateItemGuidelines(id: string, guidelines: Record<string, string | string[]> | undefined): boolean {
        const item = this._items.find(i => i.id === id);
        if (!item || !this.canChangeSession(item.status)) { return false; }
        const next = normalizeAspectChoices(guidelines);
        if (next) { item.guidelines = next; } else { delete item.guidelines; }
        this.persist();
        this._onDidChange.fire();
        return true;
    }

    /** The guideline choices of `run` (default: the window's run; gsel4); undefined or {} clears them. */
    setRunGuidelines(guidelines: Record<string, string | string[]> | undefined, run?: string): void {
        this.setRunQueueSettings(run, { guidelines: normalizeAspectChoices(guidelines) });
    }

    /**
     * The role a staged or pending item runs as (gsel3); `''` / undefined
     * clears it. False when the item cannot change it (missing, or past
     * pending); the caller checks the name (utils/roleNames.ts roleRefusal).
     */
    /**
     * Set or clear ('') the work type pin of a staged or pending item that has not started (05_cex3); the value is
     * checked by the caller. A todo, group or walk keeps the choice it stands for (02b_rcy4): `choice`, else the pin's.
     */
    updateItemWorkType(id: string, pin: string | undefined, choice?: ProcessChoice): boolean {
        const item = this._items.find(i => i.id === id);
        if (!item || !this.canChangeSession(item.status) || item.process || item.workTypeApplied) { return false; }
        const next = pin && pin.trim() ? pin.trim() : undefined;
        if (next) { item.workType = next; } else { delete item.workType; }
        if (choice || item.processChoice) { item.processChoice = choice ?? choiceOfPin(next); }
        this.persist();
        this._onDidChange.fire();
        return true;
    }

    /**
     * The work-type lookups for one pass over many items (queuestate1): the processes, the run and quest settings and
     * the todos read once and remembered for the pass. Undefined without a quest. Pass it to {@link workTypeLineOf}.
     */
    workTypeLookups(): WorkTypeStartPorts | undefined {
        const quest = this.activeQuestId() ?? '';
        return quest ? memoizedWorkTypeStartPorts(quest) : undefined;
    }

    /**
     * The work type an item that has not started would get (05_cex3); undefined when none is looked up or it started.
     * `lookups`: a pass's remembered lookups ({@link workTypeLookups}); default fresh ones.
     */
    itemWorkTypeOf(item: QueuedPrompt, lookups?: WorkTypeStartPorts): ItemWorkType | undefined {
        if (item.workTypeApplied || item.process) { return undefined; }
        const quest = this.activeQuestId() ?? '';
        if (!quest) { return undefined; }
        try {
            const w = workTypeOfItem(lookups ?? liveWorkTypeStartPorts(quest), { ...item, run: itemRun(item) }, quest);
            return w.applies ? w : undefined;
        } catch (err) { logQueueError(`work type of ${item.id}`, err); return undefined; }
    }

    /**
     * The chat-prompt work type of `run` (05_cex3): the process a chat panel Send in that run goes through, undefined
     * when it is `none`, the run is `default`, or the run follows a user-led process.
     */
    chatPromptProcess(run: string): { process: string; source: string } | undefined {
        const w = this.itemWorkTypeOf({ id: 'chat-send', originalText: '', status: 'pending', type: 'normal', run: normalizeRun(run), workTypeCategory: 'chatPrompt' } as QueuedPrompt);
        if (!w || w.invalid || w.skippedByLock || !w.value || w.value === WORK_TYPE_NONE) { return undefined; }
        return { process: w.value, source: String(w.source) };
    }

    /** `work type: X (source)` for an item that has not started; '' when none applies. `lookups`: a pass's ({@link workTypeLookups}). */
    workTypeLineOf(item: QueuedPrompt, lookups?: WorkTypeStartPorts): string {
        // A walk queued with a process (02b_rcy4): the process each walked todo starts.
        const walkLine = walkProcessLine(item);
        if (walkLine !== undefined) { return item.workTypeApplied || item.process ? '' : walkLine; }
        const w = this.itemWorkTypeOf(item, lookups);
        return w ? itemWorkTypeLine(w) : '';
    }

    /** A pin checked against the item it goes on (services/workTypeStart.ts checkWorkTypePin). */
    checkWorkTypePin(item: Pick<QueuedPrompt, 'repeatCount' | 'run'> & { prePrompts?: readonly unknown[]; followUps?: readonly unknown[] }, pin: string, by: 'agent' | 'user'): Promise<WorkTypePinCheck> {
        const quest = this.activeQuestId() ?? '';
        const run = normalizeRun(item.run ?? this._windowRun());
        return checkWorkTypePin(liveWorkTypePinPorts(quest), { id: 'new', originalText: '', ...item, run } as WorkTypeStartItem, quest, pin, by);
    }

    updateItemRole(id: string, role: string | undefined): boolean {
        const item = this._items.find(i => i.id === id);
        if (!item || !this.canChangeSession(item.status)) { return false; }
        const next = role && role.trim() ? role.trim() : undefined;
        if (next) { item.role = next; } else { delete item.role; }
        this.persist();
        this._onDidChange.fire();
        return true;
    }

    /**
     * Set an item's session (staged or pending items): a name or a spec
     * `{name, basedOn?, mode?, profile?}`; '' = inherit the queue default.
     * Throws for a malformed spec or a session the item's profile cannot
     * continue; false when the item cannot change.
     */
    updateItemSession(id: string, session: string | Record<string, unknown> | undefined): boolean {
        const item = this._items.find(i => i.id === id);
        if (!item || !this.canChangeSession(item.status)) { return false; }
        const spec = this.parseItemSession(session);
        const next = { ...item, session: spec?.name, sessionCreate: spec ? specExtras(spec) : undefined };
        const refusal = this.sessionRefusal(next);
        if (refusal) { throw new Error(refusal); }
        item.session = next.session;
        item.sessionCreate = next.sessionCreate;
        this.persist();
        this._onDidChange.fire();
        return true;
    }

    /**
     * Move a staged or pending item into the queue of another run (the queue
     * editor's run tag): it takes `run`, its named session becomes that run's
     * (`<session>@<run>`, src/utils/runSessions.ts), and it goes to the end of
     * the queue, behind the items the run has. A *between iterations* or *let
     * the next item go first* mark is dropped: both refer to the old run's
     * lane. Refused for an item of a Proceed run (its process position and
     * marker belong to that run) and for a process-move marker.
     */
    moveItemToRun(id: string, run: string): { ok: true; moved: boolean } | { ok: false; reason: string } {
        const item = this._items.find(i => i.id === id);
        if (!item) { return { ok: false, reason: 'no such item' }; }
        if (!this.canChangeSession(item.status)) { return { ok: false, reason: 'only a staged or pending item can move to another run' }; }
        if (item.processMove) { return { ok: false, reason: 'a process-move marker stays with its Proceed run' }; }
        if (item.processRun) { return { ok: false, reason: 'the item belongs to a Proceed run and runs as its process position' }; }
        const to = normalizeRun(run);
        if (itemRun(item) === to) { return { ok: true, moved: false }; }
        item.run = to;
        if (item.session) { item.session = runSessionName(sessionBaseName(item.session), to); }
        item.sendBetween = undefined;
        item.yieldAfterIteration = undefined;
        this._items.splice(this._items.indexOf(item), 1);
        this._items.push(item);
        this.persist();
        this._onDidChange.fire();
        return { ok: true, moved: true };
    }

    /**
     * Move several items into the queue of run `run` (the queue editor's *Move items to another run* overlay), in
     * their queue order: each as {@link moveItemToRun}, and then its own profile (transport, profile,
     * configuration), session, role and template removed, so it follows the target run's defaults — the template
     * as "Run default" (utils/runDefaultChoice.ts). The text of each moved item is built again. Items that cannot
     * move (started, a Proceed run's, a process-move marker) are answered with the reason.
     */
    async moveItemsToRun(ids: readonly string[], run: string): Promise<{ run: string; moved: string[]; refused: Array<{ id: string; reason: string }> }> {
        const to = normalizeRun(run);
        const wanted = new Set(ids);
        const order = this._items.filter((i) => wanted.has(i.id));
        const moved: string[] = [];
        const refused: Array<{ id: string; reason: string }> = [];
        for (const id of ids) { if (!order.some((i) => i.id === id)) { refused.push({ id, reason: 'no such item' }); } }
        for (const item of order) {
            const r = this.moveItemToRun(item.id, to);
            if (!r.ok) { refused.push({ id: item.id, reason: r.reason }); continue; }
            applyRunDefaultsToItem(item, this._settingsOf(to), to, ['profile', 'template', 'session', 'role'], 'clear');
            item.expandedText = await this._buildExpandedText(item.originalText, this._templateOf(item.template, item), {
                repeatCount: resolveRepeatCount(item.repeatCount),
                repeatIndex: item.repeatIndex,
                repeatPrefix: item.repeatPrefix,
                repeatSuffix: item.repeatSuffix,
            }, {
                templateRepeatCount: resolveRepeatCount(item.templateRepeatCount),
                templateRepeatIndex: item.templateRepeatIndex,
            });
            moved.push(item.id);
        }
        if (moved.length) {
            logQueue(`Moved ${moved.length} item(s) to run ${to} (their own profile, session, role and template removed)`);
            this.persist();
            this._onDidChange.fire();
        }
        return { run: to, moved, refused };
    }

    /**
     * Set an item's done-notification prompt ('' removes it) and / or switch it
     * off or on. Possible until the item is finished — also while it is
     * sending; false for an unknown or finished (`sent`) item.
     */
    updateItemDoneNotification(id: string, patch: { prompt?: string; disabled?: boolean; quest?: string; run?: string }): boolean {
        const item = this._items.find(i => i.id === id);
        if (!item || item.status === 'sent') { return false; }
        // '' resets to the default: this quest, the item's run.
        if (patch.quest !== undefined) {
            const own = WsPaths.getWorkspaceQuestId() || 'default';
            item.doneNotificationQuest = patch.quest.trim() === '' || patch.quest.trim() === own ? undefined : patch.quest.trim();
        }
        if (patch.run !== undefined) {
            item.doneNotificationRun = patch.run.trim() === '' ? undefined : normalizeRun(patch.run);
        }
        if (patch.prompt !== undefined) {
            item.doneNotificationPrompt = patch.prompt.trim() === '' ? undefined : patch.prompt;
        }
        if (patch.disabled !== undefined) {
            item.doneNotificationDisabled = patch.disabled ? true : undefined;
        }
        this.persist();
        this._onDidChange.fire();
        return true;
    }

    /** An item's session as given (name or spec), checked; undefined for none. Throws for a malformed one. */
    private parseItemSession(raw: string | Record<string, unknown> | undefined): SessionSpec | undefined {
        if (raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '')) { return undefined; }
        const parsed = parseSessionSpec(raw);
        if (!parsed.ok) { throw new Error(parsed.error); }
        return parsed.spec;
    }

    /** The folder of the active quest's session files. */
    private sessionsFolder(): string {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { TwoTierMemoryService } = require('../services/memory-service') as typeof import('../services/memory-service');
        return TwoTierMemoryService.instance.agentSdkSessionsFolder(WsPaths.getWorkspaceQuestId() || undefined);
    }

    /** The profile session `name` pins (profkind1): its file's, when pinned deliberately, else the spec it will be created from. */
    private sessionProfileOf(name: string | undefined, create?: Omit<SessionSpec, 'name'>): string | undefined {
        if (!name) { return undefined; }
        try {
            const record = readSession(this.sessionsFolder(), name);
            return record ? pinnedProfileOf(record) : create?.profile;
        } catch {
            return create?.profile;
        }
    }

    /**
     * The profile a prompt of `item` in `session` runs with, and where it comes from (profkind1): the stage's, the
     * item's, the session's pinned one, the run's own default, the quest default, the workspace default.
     */
    profileChoiceOf(item: Pick<QueuedPrompt, 'run' | 'session' | 'sessionCreate'>, session: string | undefined, stageProfile?: string, itemProfile?: string): { id?: string; source?: ProfileSource } {
        const runDefaults = this._itemSettings(item as QueuedPrompt);
        const section = loadSendToChatConfig()?.anthropic as Parameters<typeof configuredDefaultProfiles>[0];
        return resolveProfileChoice({
            stage: stageProfile,
            item: itemProfile,
            pinnedSession: this.sessionProfileOf(session, session === item.session ? item.sessionCreate : undefined),
            run: runDefaults.defaultAnthropicProfileId,
            ...configuredDefaultProfiles(section),
        });
    }

    /**
     * The runs of this window's quest use the quest default again (profkind1, *@T: Switch profile for the quest*): every
     * run's own default profile and configuration are cleared; `alsoStart` clears them in the start values too (the
     * settings file's top-level keys, shared by every quest: only when every quest switches). Answers the runs reset.
     */
    resetRunProfiles(alsoStart = false): string[] {
        const reset: string[] = [];
        for (const run of this.runsNamingProfile()) {
            this.setRunQueueSettings(run, { defaultAnthropicProfileId: undefined, defaultAnthropicConfigId: undefined }, 'Switch profile for the quest');
            reset.push(run);
        }
        if (alsoStart && (this._runStart.defaultAnthropicProfileId || this._runStart.defaultAnthropicConfigId)) {
            this._runStart = { ...this._runStart, defaultAnthropicProfileId: undefined, defaultAnthropicConfigId: undefined };
            writeQueueSettings({ ...runQueueSettingsToKeys(this._runStart, DEFAULT_SETTING_FIELDS), [RUNS_BY_QUEST_KEY]: this._changedRunsInFile() });
            logQueue('Switch profile: the start values name no default profile any more');
        }
        if (reset.length) { this.persistSettings(); }
        return reset;
    }

    /**
     * The runs of this window's quest that name a default profile or configuration of their own (profui1): the runs with
     * settings, the standard runs and the runs of the items — a run without settings of its own reads the start values,
     * so it is among them when those name one. What a reset to the quest default changes.
     */
    runsNamingProfile(): string[] {
        const runs = new Set<string>([...this._runSettings.keys(), ...STANDARD_RUNS, ...this._items.map((i) => itemRun(i))]);
        return [...runs].filter((run) => {
            const s = this._settingsOf(run);
            return !!(s.defaultAnthropicProfileId || s.defaultAnthropicConfigId);
        }).sort();
    }

    /** The profile the default session of `run` (or `session`) runs with, and where it comes from (profkind1). */
    runProfileChoice(run: string | undefined, session?: string): { id?: string; source?: ProfileSource } {
        const r = normalizeRun(run ?? this._windowRun());
        const name = session ?? runQueueSession(this._settingsOf(r).defaultAgentSdkSession, r);
        return this.profileChoiceOf({ run: r } as QueuedPrompt, name);
    }

    /**
     * Why the item cannot run in its session, checked when it is queued or its
     * session changes: the spec names a profile that does not exist, or a todo
     * of its walk does. A profile of the other kind than the session's last
     * conversation is no reason: it runs in the session's slot of its kind
     * (profkind1). Undefined when it can.
     */
    private sessionRefusal(item: QueuedPrompt): string | undefined {
        const section = loadSendToChatConfig()?.anthropic as ProfileSection | undefined;
        if (item.sessionCreate?.profile && !lookupProfile(section, item.sessionCreate.profile)) {
            return `Session "${item.session}": there is no Anthropic profile "${item.sessionCreate.profile}".`;
        }
        // The todos a walk runs: their profiles must exist and keep their conversation where the session does (vscimpb174).
        return this._todoProfilesRefusal(item);
    }

    /**
     * Create the item's session when it is missing, before its first send:
     * from its spec (a missing base is created plainly; the profile is the
     * spec's, else the item's own), or — a bare name — a fresh `continue`
     * session. `chat` and the runs' default sessions (`default@<run>`, created with the run) are never created here.
     */
    private ensureItemSession(item: QueuedPrompt, sessionName: string | undefined): void {
        if (!sessionName || isRunDefaultSession(sessionName) || sessionName === 'chat') { return; }
        const section = loadSendToChatConfig()?.anthropic as ProfileSection | undefined;
        const spec: SessionSpec = sessionName === item.session ? { name: sessionName, ...(item.sessionCreate ?? {}) }
            // The reviewer's session (07_cex9): fresh per prompt, based on the quest's informed session.
            : isReviewerSession(sessionName) ? { name: sessionName, basedOn: REVIEWER_SESSION.basedOn, mode: REVIEWER_SESSION.mode }
                : { name: sessionName };
        const result = ensureSession(this.sessionsFolder(), spec, (id) => lookupProfile(section, id), item.anthropicProfileId);
        if (!result.ok) { throw new Error(result.error); }
        if (result.created.length > 0) {
            logQueue(`Item ${item.id}: created session(s) ${result.created.join(', ')} before the first send`);
        }
    }
    setDefaultTransport(
        transport: QueuedTransport,
        anthropicProfileId?: string,
        anthropicConfigId?: string,
        run?: string,
    ): void {
        // A run's defaults (default: the window's run). The configuration is derived from the profile; an explicit one is kept.
        this.setRunQueueSettings(run, { defaultTransport: transport, defaultAnthropicProfileId: anthropicProfileId, defaultAnthropicConfigId: anthropicConfigId });
    }
    /**
     * Update the queue-level default message-wrapping template: a
     * user-message template id. Passing '' clears it.
     */
    setDefaultMessageTemplate(templateId?: string, run?: string): void {
        this.setRunQueueSettings(run, { defaultMessageTemplateId: templateId });
    }

    /** Reload state from disk (called by file watcher). */
    private _reloadFromDisk(): void {
        // Debounce rapid bursts of file events (one persist() call writes
        // multiple files, each of which fires its own watcher event).
        if (this._reloadDebounceTimer) {
            clearTimeout(this._reloadDebounceTimer);
        }
        this._reloadDebounceTimer = setTimeout(() => {
            this._reloadDebounceTimer = undefined;
            // Merge the disk state onto the current in-memory list instead of
            // replacing it wholesale. During an Anthropic dispatch the live
            // in-memory object for the `sending` item is authoritative: status
            // updates (pending→sending→sent) flow through the reference held by
            // sendItem(). A wholesale rebuild would swap that object out from
            // under the async chain, so its final item.status = 'sent' would
            // land on a discarded object and the queue would stall. The merge
            // keeps the live reference for `sending` items while still applying
            // disk state for everything else — so externally-added prompts and
            // completed prompts surface even while an item is sending.
            const diskBuild = this._buildItemsFromEntries(readAllEntries());
            const previousFileNameMap = this._fileNameMap;
            const { merged, preservedIds } = mergeQueueReload(this._items, diskBuild.items);

            this._items = merged;
            this._fileNameMap = diskBuild.fileNameMap;
            // Carry over the filename mapping for any preserved live item that
            // isn't on disk yet, so a later persist() reuses its file instead
            // of orphaning it under a freshly generated name.
            for (const item of this._items) {
                if (!this._fileNameMap.has(item.id)) {
                    const previous = previousFileNameMap.get(item.id);
                    if (previous) { this._fileNameMap.set(item.id, previous); }
                }
            }

            // Crash recovery only for `sending` items whose live reference was
            // NOT preserved — those are genuine crash leftovers on disk (no
            // in-flight send in this window). Preserved items are legitimately
            // mid-send and must keep their `sending` status.
            const recoverable = this._items.filter(i => !preservedIds.has(i.id));
            const recovered = this._applyCrashRecoveryTo(recoverable);
            this._pauseLostSoftRuns();
            this._scheduleOpenAskRestore(0);
            if (recovered > 0) {
                this._persistToFiles();
            }

            // A cross-window queue change may have added/removed pending items;
            // refresh this window's live 'queue' dot to match.
            this._refreshQueueWindowStatus();

            this._onDidChange.fire();
        }, 300);
    }

    /** Load queue items from entry files into memory (full replace). */
    private _loadFromEntryFiles(entries: QueueEntryFile[]): void {
        const { items, fileNameMap } = this._buildItemsFromEntries(entries);
        this._items = items;
        this._fileNameMap = fileNameMap;

        // Crash recovery — runs for the initial activation/full-load path. Any
        // `sending` entry on disk implies a prior crash/reload (restore() runs
        // at construction with empty in-memory state). Resetting to `pending`
        // re-exposes the Resend icon in the queue editor (hidden while
        // isSending) so the user can replay the interrupted stage via
        // `item.lastDispatched`, which is preserved on purpose.
        const recovered = this._applyCrashRecovery();
        if (recovered > 0) {
            // Align disk with the recovered in-memory state so a subsequent
            // watcher event doesn't reintroduce the stale `sending` status.
            this._persistToFiles();
        }
    }

    /**
     * Build an ordered list of queue items (and the id→fileName map) from raw
     * entry files, without mutating manager state. Shared by the full-load and
     * merge-reload paths.
     */
    private _buildItemsFromEntries(entries: QueueEntryFile[]): { items: QueuedPrompt[]; fileNameMap: Map<string, string> } {
        const items: QueuedPrompt[] = [];
        const fileNameMap = new Map<string, string>();

        const orderedEntries = [...entries].sort((a, b) => {
            const aOrder = Number((a.doc?.meta as Record<string, unknown> | undefined)?.['queue-order-index']);
            const bOrder = Number((b.doc?.meta as Record<string, unknown> | undefined)?.['queue-order-index']);
            const aHasOrder = Number.isFinite(aOrder);
            const bHasOrder = Number.isFinite(bOrder);
            if (aHasOrder && bHasOrder && aOrder !== bOrder) {
                return aOrder - bOrder;
            }
            if (aHasOrder !== bHasOrder) {
                return aHasOrder ? -1 : 1;
            }
            return a.fileName.localeCompare(b.fileName);
        });

        for (const entry of orderedEntries) {
            const item = this._entryToQueuedPrompt(entry);
            if (item) {
                items.push(item);
                fileNameMap.set(item.id, entry.fileName);
            }
        }

        return { items, fileNameMap };
    }

    /**
     * Reset any items still marked `sending` to `pending`. Called from
     * `_loadFromEntryFiles` — see that method for the invariant that
     * guarantees we aren't stomping an in-flight send.
     *
     * Preserves `lastDispatched` (the Resend button depends on it) and
     * `warning` (the last known interruption cause is still meaningful
     * to the user). Clears transient send-tracking fields so the item
     * looks like a fresh `pending` item from the dispatcher's POV.
     *
     * Returns the count of items reset.
     */
    private _applyCrashRecovery(): number {
        return this._applyCrashRecoveryTo(this._items);
    }

    /**
     * Crash-recover a specific subset of items (used by the merge-reload path,
     * which must exclude live `sending` references that are legitimately
     * mid-send). Mutates the given objects in place; returns the count reset.
     */
    /** Runs whose soft-interrupted turn a reload lost: paused once the run settings are read (vscimpb112). */
    private readonly _lostSoftRuns = new Set<string>();

    /** Items whose open ask is being shown again in this window (the restore runs until it is answered). */
    private readonly _restoringAsks = new Set<string>();

    /** Record the ask tool call queue item `itemId`'s turn waits in (services/openAskRecord.ts). */
    _recordOpenAsk(itemId: string, call: { tool: OpenAskTool; input: Record<string, unknown> }): void {
        const item = this._items.find((i) => i.id === itemId);
        if (!item || (item.status !== 'sending' && item.status !== CHAT_STATUS)) { return; }
        item.openAsk = { tool: call.tool, input: call.input, windowId: getWindowStatusWindowId(), startedAt: new Date().toISOString() };
        this.persist();
    }

    /** The ask returned: its record goes. */
    _clearOpenAsk(itemId: string): void {
        const item = this._items.find((i) => i.id === itemId);
        // A process item's automatic ask keeps its record until its decision is taken (05_cex4).
        if (!item?.openAsk || item.openAsk.tool === 'process-ask') { return; }
        delete item.openAsk;
        this.persist();
    }

    /**
     * The sending items among `items` whose turn a reload (or a closed window) left waiting in an ask: kept
     * sending, not reset. Those this window takes over are claimed (their window id becomes this window's) and
     * restored once the window is up; an ask a live other window shows is left alone.
     */
    private _keepItemsWithOpenAsk(items: QueuedPrompt[]): Set<string> {
        const kept = new Set<string>();
        const withAsk = items.filter((i) => (i.status === 'sending' || i.status === CHAT_STATUS) && i.openAsk);
        if (withAsk.length === 0) { return kept; }
        const own = getWindowStatusWindowId();
        const live = liveWindowIdSet();
        for (const item of withAsk) {
            kept.add(item.id);
            if (isAskLiveHere(item.id) || this._restoringAsks.has(item.id)) { continue; }
            if (!shouldRestoreOpenAsk(item.openAsk!, own, live)) { continue; }
            item.openAsk = { ...item.openAsk!, windowId: own };
            // A chat send is this window's from now on (its item is not settled as abandoned).
            if (item.status === CHAT_STATUS) { item.chatWindowId = own; }
            this._openAsksToRestore.add(item.id);
            logQueue(`Reload: item ${item.id} waited in ${item.openAsk.tool} — it stays sending; the ask is shown again and its answer continues the item`);
        }
        return kept;
    }

    private readonly _openAsksToRestore = new Set<string>();

    /** Show the asks a reload left open again, once the window's tools are installed. */
    _scheduleOpenAskRestore(delayMs = 1000): void {
        if (this._openAsksToRestore.size === 0) { return; }
        setTimeout(() => { void this._restoreOpenAsks(); }, delayMs);
    }

    /** Show each ask a reload left open again; answers when every one has been answered (tests wait for it). */
    async _restoreOpenAsks(): Promise<void> {
        const ids = [...this._openAsksToRestore];
        this._openAsksToRestore.clear();
        if (ids.length > 0) { this.persist(); }
        await Promise.all(ids.map((id) => this._restoreOpenAsk(id)));
    }

    /**
     * Run the item's recorded ask again (the panel, the picker or the MD Browser come back as they were),
     * then send its answer into the item's session as the continuation of the turn the reload ended. A Resend,
     * Skip or Stop meanwhile closes the ask and takes the item over: then nothing is sent.
     */
    private async _restoreOpenAsk(id: string): Promise<void> {
        const item = this._items.find((i) => i.id === id);
        const record = item?.openAsk;
        if (!item || !record || record.tool === 'process-ask' || (item.status !== 'sending' && item.status !== CHAT_STATUS) || this._restoringAsks.has(id)) { return; }
        const chat = item.status === CHAT_STATUS;
        const tool: OpenAskTool = record.tool;
        this._restoringAsks.add(id);
        const epoch = this._epochOf(item);
        try {
            const run = runAsQueueItem(item.id, () => runOpenAskTool(tool, record.input) ?? Promise.reject(new Error('the ask tools are not installed')), itemRun(item));
            const answer = await run;
            const live = this._items.find((i) => i.id === id);
            if (!live || live.status !== (chat ? CHAT_STATUS : 'sending') || dispatchWasSuperseded(epoch, this._epochOf(live))) {
                logQueue(`Reload: item ${id}'s restored ${record.tool} was answered after the item moved on — nothing sent`);
                return;
            }
            delete live.openAsk;
            if (chat) {
                // A panel send: its entry ends here, and the answer goes out as a new chat send in its session and run.
                this.completeChatItem(id, { answerText: RELOADED_CHAT_SEND_NOTE });
                logQueue(`Reload: chat send ${id}'s restored ${record.tool} answered — the answer continues it as a new chat send in session ${live.session ?? 'chat'}`);
                if (!await sendOpenAskChatContinuation({ text: openAskContinuationPrompt(record, answer), ...(live.session ? { session: live.session } : {}), ...(live.run ? { run: live.run } : {}) })) {
                    logQueue(`Reload: no chat send path is registered — the answer of chat send ${id} was not sent`);
                }
                return;
            }
            logQueue(`Reload: item ${id}'s restored ${record.tool} answered — the answer continues the item in its session`);
            await this.resendLastPrompt(id, undefined, { continuation: openAskContinuationPrompt(record, answer) });
        } catch (err) {
            const live = this._items.find((i) => i.id === id);
            if (live && live.status === CHAT_STATUS) {
                delete live.openAsk;
                this.completeChatItem(id, { error: `the question asked before the reload could not be shown again: ${(err as Error).message}` });
            } else if (live && live.status === 'sending' && !dispatchWasSuperseded(epoch, this._epochOf(live))) {
                delete live.openAsk;
                this._markItemError(live, err, `restoreOpenAsk(${id})`);
            }
        } finally {
            this._restoringAsks.delete(id);
        }
    }

    private _pauseLostSoftRuns(): void {
        for (const run of this._lostSoftRuns) {
            const item = this._items.find((i) => itemRun(i) === run && i.status === 'interrupted');
            this._pauseRunOf(item, 'its soft-interrupted turn was lost to a reload');
        }
        this._lostSoftRuns.clear();
    }

    private _applyCrashRecoveryTo(items: QueuedPrompt[]): number {
        // A turn that waited in an ask tool (vscimpb166): the item stays sending, its ask is shown again and its
        // answer continues the item; an ask a live other window shows is left to that window.
        const keptForAsk = this._keepItemsWithOpenAsk(items);
        if (keptForAsk.size > 0) { items = items.filter((i) => !keptForAsk.has(i.id)); }
        // A turn held (or about to be held) by a soft interrupt is gone with the reload (vscimpb112): the item
        // becomes interrupted — its resume continues a saved conversation or resends with the note — and its run
        // stays paused. Its todo claim stays: the resume works on the same todo.
        for (const item of items) {
            if (item.status !== 'sending' || !item.softInterrupt) { continue; }
            applyInterruptForContinuation(item);
            item.interruptNote = true;
            item.backgroundWait = undefined;
            item.waitingFor = undefined;
            this._lostSoftRuns.add(itemRun(item));
            logQueue(`Crash recovery: item ${item.id} was soft-interrupted — interrupted, its run stays paused (resume ${item.heldConversationFile ? 'continues the saved conversation' : 'resends with the interrupted note'})`);
        }
        // A turn cut short by a restart or reload (pefix14): a prompt was in flight (`awaitingAnswer` on disk, its
        // stage in `lastDispatched`). The item becomes interrupted and is resent — that stage, in the conversation
        // it ran in, with the restart note — before any later item of its lane, as soon as its run sends; its run
        // is not paused, and its todo claim stays (a walk goes on with the same todo, never skips it).
        for (const item of items) {
            if (!isCutShortByRestart(item)) { continue; }
            applyInterruptForContinuation(item);
            item.interruptNote = true;
            item.restartResume = true;
            item.awaitingAnswer = false;
            item.backgroundWait = undefined;
            item.waitingFor = undefined;
            logQueue(`Crash recovery: item ${item.id} was cut short by a restart (its ${item.lastDispatched?.kind ?? ''} prompt in flight) — interrupted, resent when its run sends`);
        }
        // Snapshot ids that will be recovered so we can log each one
        // (applyCrashRecovery is pure and only returns the count).
        const toRecover = items
            .filter(item => item.status === 'sending')
            .map(item => ({ id: item.id, hasLastDispatched: !!item.lastDispatched }));
        const count = applyCrashRecovery(items);
        for (const info of toRecover) {
            logQueue(`Crash recovery: reset item ${info.id} from 'sending' to 'pending' (Resend available via item.lastDispatched=${info.hasLastDispatched ? 'yes' : 'no'})`);
        }
        return count;
    }

    /** Persist all items to individual entry files. */
    /**
     * What each item's file was last written from (item id → fingerprint):
     * the quest, the item's place in the queue and the item itself as JSON —
     * everything `_queuedPromptToDoc` builds the file from. An item whose
     * fingerprint is unchanged is not serialised or written again.
     */
    private readonly _writtenFingerprints = new Map<string, string>();

    /**
     * Write the queue to its entry files: only the items that changed since
     * their file was last written (a dispatch changes one item; serialising
     * every item with the yaml package held the extension host for hundreds of
     * ms on a long queue), and delete the files of removed items.
     */
    private _persistToFiles(): void {
        try {
            let quest: string | undefined;
            try { quest = (await_import_ChatVariablesStore())?.quest || ''; } catch { /* */ }

            // Write each item that changed
            for (let index = 0; index < this._items.length; index++) {
                const item = this._items[index];
                const fingerprint = `${quest ?? ''}\u0000${index}\u0000${JSON.stringify(item)}`;
                if (this._fileNameMap.has(item.id) && this._writtenFingerprints.get(item.id) === fingerprint) { continue; }
                const doc = this._queuedPromptToDoc(item, quest, index);
                let fileName = this._fileNameMap.get(item.id);
                if (!fileName) {
                    // Second-resolution timestamps collide when several items are
                    // enqueued in the same clock second (one prompt per stacked
                    // todo). Seed the name with a slice of the unique item id so
                    // each entry gets its own file instead of overwriting.
                    const token = item.id.replace(/-/g, '').slice(0, 8);
                    fileName = generateEntryFileName(quest, item.type, new Date(item.createdAt), token);
                    this._fileNameMap.set(item.id, fileName);
                }
                if (writeEntry(entryIdFromFileName(fileName), doc, fileName)) {
                    this._writtenFingerprints.set(item.id, fingerprint);
                } else {
                    this._writtenFingerprints.delete(item.id);
                }
            }

            // Delete files for items no longer in memory
            const currentIds = new Set(this._items.map(i => i.id));
            for (const [itemId, fileName] of this._fileNameMap.entries()) {
                if (!currentIds.has(itemId)) {
                    deleteEntry(entryIdFromFileName(fileName));
                    this._fileNameMap.delete(itemId);
                    this._writtenFingerprints.delete(itemId);
                }
            }

            // The sent history on disk: the items in memory are trimmed already
            // (trimSentHistory), so only entry files this window does not own
            // can push it over the limit — and only then is it worth reading
            // and parsing every file.
            if (countEntryFiles() > this._fileNameMap.size) { trimSentEntries(); }
        } catch (err) {
            debugLog(`[PromptQueueManager] _persistToFiles error: ${err}`, 'ERROR', 'queue');
        }
    }

    // ----- Conversion: QueueFileYaml ↔ QueuedPrompt -----------------------

    private _entryToQueuedPrompt(entry: QueueEntryFile): QueuedPrompt | undefined {
        try {
            const doc = entry.doc;
            const meta = doc.meta;
            const prompts = doc['prompt-queue'] || [];
            const mainId = meta['main-prompt'] || 'P1';
            const main = prompts.find(p => p.id === mainId) || prompts.find(p => p.type === 'main') || prompts[0];
            if (!main) return undefined;

            const kind = queueItemKindFromYaml(meta, main.template);
            const prompt: QueuedPrompt = {
                id: meta.id || entry.entryId,
                template: kind.template,
                originalText: main['prompt-text'] || '',
                expandedText: main['expanded-text'] || main['prompt-text'] || '',
                status: (meta.status as QueuedPromptStatus) || 'pending',
                pauseAfter: meta['pause-after'] === true ? true : undefined,
                sendBetween: meta['send-between'] === true ? true : undefined,
                yieldAfterIteration: meta['yield-after-iteration'] === true ? true : undefined,
                resumeAfterWait: meta['resume-after-wait'] === true ? true : undefined,
                resumeAfterLimit: meta['resume-after-limit'] === true ? true : undefined,
                type: kind.type,
                ...(kind.timedEntryId ? { timedEntryId: kind.timedEntryId } : {}),
                createdAt: (meta.created as string) || new Date().toISOString(),
                sentAt: main.execution?.['sent-at'] || undefined,
                error: main.execution?.error || undefined,
                followUpIndex: main.execution?.['follow-up-index'] || 0,
                repeatCount: typeof main['repeat-count'] === 'string' ? main['repeat-count'] : Math.max(0, Math.round(Number(main['repeat-count'] || 0))),
                resolvedRepeatCount: main['resolved-repeat-count'] ? Math.max(1, Math.round(Number(main['resolved-repeat-count']))) : undefined,
                repeatIndex: Math.max(0, Math.round(Number(main['repeat-index'] || 0))),
                repeatTodoId: main['repeat-todo-id'] || undefined,
                repeatPrefix: main['repeat-prefix'],
                repeatSuffix: main['repeat-suffix'],
                templateRepeatCount: typeof main['template-repeat-count'] === 'string' ? main['template-repeat-count'] : (main['template-repeat-count'] ? Math.max(0, Math.round(Number(main['template-repeat-count']))) : undefined),
                templateRepeatIndex: main['template-repeat-index'] ? Math.max(0, Math.round(Number(main['template-repeat-index']))) : undefined,
                ...(validLimit(main['background-wait-limit-minutes']) !== undefined ? { backgroundWaitLimitMinutes: validLimit(main['background-wait-limit-minutes']) } : {}),
                ...(backgroundWaitFromYaml(main['background-wait']) ? { backgroundWait: backgroundWaitFromYaml(main['background-wait']) } : {}),
                ...(waitForFromYaml(main['waiting-for']) ? { waitingFor: waitForFromYaml(main['waiting-for']) } : {}),
                ...(waitMessagesFromYaml(main['wait-messages']) ? { waitMessages: waitMessagesFromYaml(main['wait-messages']) } : {}),
                ...(softInterruptFromYaml(main['soft-interrupt']) ? { softInterrupt: softInterruptFromYaml(main['soft-interrupt']) } : {}),
                ...(typeof main['turn-session-id'] === 'string' && main['turn-session-id'] ? { turnSessionId: main['turn-session-id'] } : {}),
                ...(main['interrupt-note'] === true ? { interruptNote: true as const } : {}),
                ...(main['awaiting-answer'] === true ? { awaitingAnswer: true } : {}),
                ...(main['restart-resume'] === true ? { restartResume: true as const } : {}),
                ...(typeof main['held-conversation-file'] === 'string' && main['held-conversation-file'] ? { heldConversationFile: main['held-conversation-file'] } : {}),
                transport: readStoredTransport(main.transport),
                anthropicProfileId: main['anthropic-profile-id'] || undefined,
                anthropicConfigId: main['anthropic-config-id'] || undefined,
                // `agent-sdk-session` is the key's older name (it now chooses the
                // direct transport's history too); read either, write `session`.
                // A spec is written as a map ({name, basedOn, mode, profile}).
                ...readItemSession(main.session ?? main['agent-sdk-session']),
                ...(typeof main.role === 'string' && main.role.trim() ? { role: main.role.trim() } : {}),
                ...(normalizeAspectChoices(main.guidelines) ? { guidelines: normalizeAspectChoices(main.guidelines) } : {}),
                runId: typeof main.execution?.['run-id'] === 'string' ? main.execution['run-id'] : undefined,
                iterationSeq: typeof main.execution?.['iteration-seq'] === 'number' ? main.execution['iteration-seq'] : undefined,
                processRun: parseProcessRun(main['process-run']),
                ...(typeof main.run === 'string' && main.run ? { run: main.run } : {}),
                // A control item: `control` (any kind, the process move included), else the older `process-move` key.
                ...readStoredControl(main.control, main['process-move']),
                ...(typeof main['control-until'] === 'string' && main['control-until'] ? { controlUntil: main['control-until'] } : {}),
                ...(typeof main['control-opened-at'] === 'string' && main['control-opened-at'] ? { controlOpenedAt: main['control-opened-at'] } : {}),
                ...(typeof main['control-reached-at'] === 'string' && main['control-reached-at'] ? { controlReachedAt: main['control-reached-at'] } : {}),
                ...(controlRequestsFromYaml(main['control-requests']) ? { controlRequests: controlRequestsFromYaml(main['control-requests']) } : {}),
                ...(controlReportFromYaml(main['control-report']) ? { controlReport: controlReportFromYaml(main['control-report']) } : {}),
                ...(main['process-item'] === true ? { processItem: true } : {}),
                ...(typeof main['reload-prompt']?.['window-id'] === 'string' ? { reloadPrompt: { windowId: main['reload-prompt']['window-id'] } } : {}),
                answerText: main['answer-text'] || undefined,
                chatSource: main['chat-source'] || undefined,
                ...(parsePromptOrigin(main['prompt-origin']) ? { promptOrigin: parsePromptOrigin(main['prompt-origin']) } : {}),
                ...(parseItemProcess(main['item-process']) ? { itemProcess: parseItemProcess(main['item-process']) } : {}),
                ...(typeof main['from-chat-panel'] === 'string' && main['from-chat-panel'] ? { fromChatPanel: main['from-chat-panel'] } : {}),
                chatWindowId: main['chat-window-id'] || undefined,
                todoClaim: todoClaimFromYaml(main['todo-claim']),
                todoChatRestore: todoChatRestoreFromYaml(main['todo-chat-restore']),
                ...(typeof main['todo-id-pattern'] === 'string' && main['todo-id-pattern'].trim() ? { todoIdPattern: main['todo-id-pattern'].trim() } : {}),
                ...(queuedByFrom(main['queued-by']) ? { queuedBy: queuedByFrom(main['queued-by']) } : {}),
                ...(typeof main['queued-by-item'] === 'string' && main['queued-by-item'] ? { queuedByItem: main['queued-by-item'] } : {}),
                ...(parseQueuedProcess(main.process) ? { process: parseQueuedProcess(main.process) } : {}),
                ...(typeof main['work-type'] === 'string' && main['work-type'].trim() ? { workType: main['work-type'].trim() } : {}),
                ...(main['work-type-category'] === 'chatPrompt' ? { workTypeCategory: 'chatPrompt' as const } : {}),
                ...(typeof main['work-type-applied'] === 'string' && main['work-type-applied'] ? { workTypeApplied: main['work-type-applied'] } : {}),
                ...(parseBranchWork(main['branch-work']) ? { branchWork: parseBranchWork(main['branch-work']) } : {}),
                ...(parseLeaseWork(main['lease-work']) ? { leaseWork: parseLeaseWork(main['lease-work']) as ItemLeaseWork } : {}),
                ...(PROCESS_CHOICES.includes(main['process-choice'] as ProcessChoice) ? { processChoice: main['process-choice'] as ProcessChoice } : {}),
                ...(parseProcessProgress(main['process-progress']) ? { processProgress: parseProcessProgress(main['process-progress']) } : {}),
                ...(parseProcessHold(main['process-hold']) ? { processHold: parseProcessHold(main['process-hold']) } : {}),
                ...(parseProcessChild(main['process-child']) ? { processChild: parseProcessChild(main['process-child']) } : {}),
                ...(parseAppliedProcessSettings(main['process-settings']) ? { processSettings: parseAppliedProcessSettings(main['process-settings']) } : {}),
                ...(main.message === true ? { message: true } : {}),
                ...(parseAgentMessageMeta(main['agent-message']) ? { agentMessage: parseAgentMessageMeta(main['agent-message']) } : {}),
                ...(isKeeperItemKind(main['keeper-kind']) ? { keeperKind: main['keeper-kind'] } : {}),
                ...(typeof main['gate-judge-marker'] === 'string' && main['gate-judge-marker'] ? { gateJudge: { markerId: main['gate-judge-marker'] } } : {}),
                ...(parseWalkStage(main['walk-stage']) ? { walkStage: parseWalkStage(main['walk-stage']) } : {}),
                ...(Array.isArray(main['guideline-notes']) && main['guideline-notes'].length ? { guidelineNotes: (main['guideline-notes'] as unknown[]).map(String) } : {}),
                ...(parseWalkStagesDone(main['walk-stages-done']) ? { walkStagesDone: parseWalkStagesDone(main['walk-stages-done']) } : {}),
                ...(parseWalkStageRuns(main['walk-stage-runs']) ? { walkStageRuns: parseWalkStageRuns(main['walk-stage-runs']) } : {}),
                ...(typeof main['walk-stage-active'] === 'number' ? { walkStageActive: main['walk-stage-active'] } : {}),
                ...(typeof main['started-at'] === 'string' && main['started-at'] ? { startedAt: main['started-at'] } : {}),
                ...(parseGroupSelection(main['group-selection']) ? { groupSelection: parseGroupSelection(main['group-selection']) } : {}),
                ...(typeof main['pause-at-todo'] === 'string' && main['pause-at-todo'] ? { pauseAtTodo: main['pause-at-todo'] } : {}),
                ...(parseOpenAskRecord(main['open-ask']) ? { openAsk: parseOpenAskRecord(main['open-ask']) } : {}),
                ...(Array.isArray(main['walked-todos']) ? { walkedTodos: main['walked-todos'].filter((t): t is string => typeof t === 'string') } : {}),
                ...(repetitionAnswersFromYaml(main['repetition-answers']) ? { repetitionAnswers: repetitionAnswersFromYaml(main['repetition-answers']) } : {}),
                ...(main['answer-background-left'] === true ? { answerBackgroundLeft: true } : {}),
                ...(validContinuations(main['walk-continuations']) !== undefined ? { walkContinuations: validContinuations(main['walk-continuations']) } : {}),
                ...(typeof main['needs-attention'] === 'string' && main['needs-attention'] ? { needsAttention: main['needs-attention'] } : {}),
                ...(typeof main['blocked-on'] === 'string' && main['blocked-on'] ? { blockedOn: main['blocked-on'] } : {}),
                ...(typeof main['blocked-todo'] === 'string' && main['blocked-todo'] ? { blockedTodo: main['blocked-todo'] } : {}),
                ...(parseGroupOpen(main['group-open']) ? { groupOpen: parseGroupOpen(main['group-open']) } : {}),
                ...(main['group-open-accepted'] === true ? { groupOpenAccepted: true } : {}),
                ...(main['hold-paused-run'] === true ? { holdPausedRun: true } : {}),
                ...(main['hold-lent-auto-send'] === true ? { holdLentAutoSend: true } : {}),
                ...(Array.isArray(main['skipped-todos']) ? { skippedTodos: main['skipped-todos'].filter((t): t is string => typeof t === 'string') } : {}),
                ...(Array.isArray(main['ignore-block-todos']) ? { ignoreBlockTodos: main['ignore-block-todos'].filter((t): t is string => typeof t === 'string') } : {}),
                ...doneNotificationMetaFromYaml(meta as Record<string, unknown>),
            };
            // What the item holds: stored, else derived (an item written before vscimpb127).
            prompt.itemKind = parseQueueItemKind(main['item-kind']) ?? deriveQueueItemKind(prompt);

            // Resend metadata + warning chip — persisted under execution.
            const sentRecords = sentRecordsFromYaml(main.execution?.['sent-prompts']);
            if (sentRecords) { prompt.sentPrompts = sentRecords; }
            const ld = main.execution?.['last-dispatched'];
            if (ld && typeof ld === 'object' && typeof ld['expanded-text'] === 'string') {
                prompt.lastDispatched = {
                    kind: ld.kind,
                    prePromptIndex: typeof ld['pre-prompt-index'] === 'number' ? ld['pre-prompt-index'] : undefined,
                    followUpIndex: typeof ld['follow-up-index'] === 'number' ? ld['follow-up-index'] : undefined,
                    walkStageIndex: typeof ld['walk-stage-index'] === 'number' ? ld['walk-stage-index'] : undefined,
                    expandedText: ld['expanded-text'],
                    transport: readStoredTransport(ld.transport) ?? 'anthropic',
                    anthropicProfileId: ld['anthropic-profile-id'] || undefined,
                    anthropicConfigId: ld['anthropic-config-id'] || undefined,
                    iterationKey: typeof ld['iteration-key'] === 'string' ? ld['iteration-key'] : undefined,
                    dispatchedAt: ld['dispatched-at'] || new Date().toISOString(),
                };
            }
            const warn = main.execution?.warning;
            if (warn && typeof warn === 'object' && typeof warn.kind === 'string' && typeof warn.message === 'string') {
                prompt.warning = {
                    kind: warn.kind,
                    message: warn.message,
                    at: warn.at || new Date().toISOString(),
                };
            }

            // Rate-limit "waiting" state — restored so the health-check
            // auto-retry resumes at the right instant after a reload.
            if (typeof main.execution?.['waiting-until'] === 'string') {
                prompt.waitingUntil = main.execution['waiting-until'];
            }
            if (typeof main.execution?.['waiting-reset-label'] === 'string') {
                prompt.waitingResetLabel = main.execution['waiting-reset-label'];
            }
            // The profile (and limit) a parked item waits for (rmcfollow9).
            if (typeof main.execution?.['waiting-profile'] === 'string') { prompt.waitingProfileId = main.execution['waiting-profile']; }
            if (typeof main.execution?.['waiting-limit-type'] === 'string') { prompt.waitingLimitType = main.execution['waiting-limit-type']; }
            const limitMark = subscriptionLimitFromYaml(main.execution?.['subscription-limit']);
            if (limitMark) { prompt.subscriptionLimit = limitMark; }

            // Retry "backoff" state — restored so the health-check auto-fire
            // resumes at the right instant and continues the backoff cascade
            // (not restart at 30s) after a reload.
            if (typeof main.execution?.['retry-attempt'] === 'number') {
                prompt.retryAttempt = main.execution['retry-attempt'];
            }
            if (typeof main.execution?.['retry-until'] === 'string') {
                prompt.retryUntil = main.execution['retry-until'];
            }

            // Pre-prompts: resolve refs from the prompt-queue
            const preRefs = main['pre-prompt-refs'] || [];
            if (preRefs.length > 0) {
                prompt.prePrompts = preRefs.map(ref => {
                    const refId = typeof ref === 'string' ? ref : undefined;
                    const pp = refId ? prompts.find(p => p.id === refId) : undefined;
                    return {
                        text: pp?.['prompt-text'] || '',
                        template: pp?.template,
                        status: (pp?.execution?.['sent-at'] ? 'sent' : (pp?.execution?.error ? 'error' : 'pending')) as 'pending' | 'sent' | 'error',
                        repeatCount: pp?.['repeat-count'],
                        resolvedRepeatCount: pp?.['resolved-repeat-count'] ? Math.max(1, Math.round(Number(pp['resolved-repeat-count']))) : undefined,
                        repeatIndex: Math.max(0, Math.round(Number(pp?.['repeat-index'] || 0))),
                        // Multi-transport (spec §4.14).
                        transport: readStoredTransport(pp?.transport),
                        anthropicProfileId: pp?.['anthropic-profile-id'] || undefined,
                        anthropicConfigId: pp?.['anthropic-config-id'] || undefined,
                        answerText: pp?.['answer-text'] || undefined,
                    };
                });
            }

            // Follow-ups: resolve refs from the prompt-queue
            const fuRefs = main['follow-up-refs'] || [];
            if (fuRefs.length > 0) {
                prompt.followUps = fuRefs.map(ref => {
                    const refId = typeof ref === 'string' ? ref : undefined;
                    const fu = refId ? prompts.find(p => p.id === refId) : undefined;
                    return {
                        id: refId || randomUUID(),
                        originalText: fu?.['prompt-text'] || '',
                        template: fu?.template,
                        repeatCount: fu?.['repeat-count'],
                        resolvedRepeatCount: fu?.['resolved-repeat-count'] ? Math.max(1, Math.round(Number(fu['resolved-repeat-count']))) : undefined,
                        repeatIndex: Math.max(0, Math.round(Number(fu?.['repeat-index'] || 0))),
                        createdAt: (fu?.metadata?.created as string) || (meta.created as string) || new Date().toISOString(),
                        // Multi-transport (spec §4.14).
                        transport: readStoredTransport(fu?.transport),
                        anthropicProfileId: fu?.['anthropic-profile-id'] || undefined,
                        anthropicConfigId: fu?.['anthropic-config-id'] || undefined,
                        answerText: fu?.['answer-text'] || undefined,
                    };
                });
            } else {
                prompt.followUps = [];
            }

            return prompt;
        } catch (err) {
            debugLog(`[PromptQueueManager] _entryToQueuedPrompt error: ${err}`, 'ERROR', 'queue');
            return undefined;
        }
    }

    /** Convert an in-memory QueuedPrompt to a QueueFileYaml document for disk storage. */
    private _queuedPromptToDoc(item: QueuedPrompt, quest?: string, orderIndex?: number): QueueFileYaml {
        const mainPrompt: QueuePromptYaml = {
            id: 'P1',
            name: 'Main Prompt',
            type: 'main',
            'prompt-text': item.originalText,
            'expanded-text': item.expandedText,
            template: item.template || '(None)',
            'repeat-count': item.repeatCount || 0,
            'resolved-repeat-count': item.resolvedRepeatCount,
            'repeat-index': Math.max(0, Math.round(item.repeatIndex || 0)),
            'repeat-todo-id': item.repeatTodoId,
            'repeat-prefix': item.repeatPrefix,
            'repeat-suffix': item.repeatSuffix,
            'template-repeat-count': item.templateRepeatCount,
            'template-repeat-index': item.templateRepeatIndex,
            ...(item.backgroundWaitLimitMinutes !== undefined ? { 'background-wait-limit-minutes': item.backgroundWaitLimitMinutes } : {}),
            ...(item.backgroundWait ? { 'background-wait': backgroundWaitToYaml(item.backgroundWait) } : {}),
            ...(item.waitingFor ? { 'waiting-for': waitForToYaml(item.waitingFor) } : {}),
            ...(item.waitMessages?.length ? { 'wait-messages': waitMessagesToYaml(item.waitMessages) } : {}),
            ...(item.softInterrupt ? { 'soft-interrupt': softInterruptToYaml(item.softInterrupt) } : {}),
            ...(item.turnSessionId ? { 'turn-session-id': item.turnSessionId } : {}),
            ...(item.interruptNote ? { 'interrupt-note': true } : {}),
            ...(item.awaitingAnswer ? { 'awaiting-answer': true } : {}),
            ...(item.restartResume ? { 'restart-resume': true } : {}),
            ...(item.heldConversationFile ? { 'held-conversation-file': item.heldConversationFile } : {}),
            // Omitted when not set, so the YAML stays clean.
            ...(item.transport ? { transport: item.transport } : {}),
            ...(item.anthropicProfileId ? { 'anthropic-profile-id': item.anthropicProfileId } : {}),
            ...(item.anthropicConfigId ? { 'anthropic-config-id': item.anthropicConfigId } : {}),
            ...(item.session ? { session: item.sessionCreate ? { name: item.session, ...item.sessionCreate } : item.session } : {}),
            ...(item.role ? { role: item.role } : {}),
            ...(item.guidelines && Object.keys(item.guidelines).length ? { guidelines: { ...item.guidelines } } : {}),
            ...(item.processRun ? { 'process-run': item.processRun } : {}),
            ...(item.run ? { run: item.run } : {}),
            ...(storedControl(item) ? { control: storedControl(item) } : {}),
            ...(item.controlUntil ? { 'control-until': item.controlUntil } : {}),
            ...(item.controlOpenedAt ? { 'control-opened-at': item.controlOpenedAt } : {}),
            ...(item.controlReachedAt ? { 'control-reached-at': item.controlReachedAt } : {}),
            ...(item.controlRequests?.length ? { 'control-requests': item.controlRequests.map((r) => ({ id: r.id, file: r.file, to: r.to, 'sent-at': r.sentAt, ...(r.reply ? { reply: { ...r.reply } } : {}) })) } : {}),
            ...(item.controlReport?.length ? { 'control-report': item.controlReport.map((e) => ({ ...e })) } : {}),
            ...(item.processItem ? { 'process-item': true } : {}),
            ...(item.reloadPrompt ? { 'reload-prompt': { 'window-id': item.reloadPrompt.windowId } } : {}),
            ...(item.answerText ? { 'answer-text': item.answerText } : {}),
            ...(item.chatSource ? { 'chat-source': item.chatSource } : {}),
            // eslint-disable-next-line @typescript-eslint/naming-convention -- the queue file's key
            ...(item.promptOrigin ? { 'prompt-origin': promptOriginToYaml(item.promptOrigin) } : {}),
            // eslint-disable-next-line @typescript-eslint/naming-convention -- the queue file's key
            ...(item.itemProcess ? { 'item-process': { process: item.itemProcess.process, mode: item.itemProcess.mode } } : {}),
            ...(item.fromChatPanel ? { 'from-chat-panel': item.fromChatPanel } : {}),
            ...(item.chatWindowId ? { 'chat-window-id': item.chatWindowId } : {}),
            ...(item.todoClaim ? { 'todo-claim': todoClaimToYaml(item.todoClaim) } : {}),
            ...(item.todoChatRestore ? { 'todo-chat-restore': { run: item.todoChatRestore.run, values: { ...item.todoChatRestore.values } } } : {}),
            ...(item.todoIdPattern ? { 'todo-id-pattern': item.todoIdPattern } : {}),
            ...(item.queuedBy ? { 'queued-by': queuedByToYaml(item.queuedBy) } : {}),
            ...(item.queuedByItem ? { 'queued-by-item': item.queuedByItem } : {}),
            ...(item.process ? { process: { ...item.process } } : {}),
            // eslint-disable-next-line @typescript-eslint/naming-convention -- the entry file's YAML keys
            ...(item.workType ? { 'work-type': item.workType } : {}), ...(item.workTypeCategory ? { 'work-type-category': item.workTypeCategory } : {}), ...(item.workTypeApplied ? { 'work-type-applied': item.workTypeApplied } : {}),
            // eslint-disable-next-line @typescript-eslint/naming-convention -- the entry file's YAML key
            ...(item.branchWork ? { 'branch-work': JSON.parse(JSON.stringify(item.branchWork)) as Record<string, unknown> } : {}),
            // eslint-disable-next-line @typescript-eslint/naming-convention -- the entry file's YAML key
            ...(item.leaseWork ? { 'lease-work': JSON.parse(JSON.stringify(item.leaseWork)) as Record<string, unknown> } : {}),
            // eslint-disable-next-line @typescript-eslint/naming-convention -- the entry file's YAML key
            ...(item.processChoice ? { 'process-choice': item.processChoice } : {}),
            ...(item.processProgress ? { 'process-progress': JSON.parse(JSON.stringify(item.processProgress)) as Record<string, unknown> } : {}),
            ...(item.processHold ? { 'process-hold': { ...item.processHold } } : {}),
            ...(item.processChild ? { 'process-child': { ...item.processChild } } : {}),
            ...(item.processSettings ? { 'process-settings': JSON.parse(JSON.stringify(item.processSettings)) as Record<string, unknown> } : {}),
            ...(item.message ? { message: true } : {}),
            // eslint-disable-next-line @typescript-eslint/naming-convention -- the entry file's YAML key
            ...(item.agentMessage ? { 'agent-message': agentMessageMetaToYaml(item.agentMessage) } : {}),
            ...(item.keeperKind ? { 'keeper-kind': item.keeperKind } : {}),
            ...(item.gateJudge ? { 'gate-judge-marker': item.gateJudge.markerId } : {}),
            ...(item.walkStage ? { 'walk-stage': { ...item.walkStage } } : {}),
            // eslint-disable-next-line @typescript-eslint/naming-convention -- the entry file's YAML key
            ...(item.guidelineNotes?.length ? { 'guideline-notes': [...item.guidelineNotes] } : {}),
            ...(item.walkStagesDone && Object.keys(item.walkStagesDone).length ? { 'walk-stages-done': { ...item.walkStagesDone, ...(item.walkStagesDone.finished ? { finished: [...item.walkStagesDone.finished] } : {}) } } : {}),
            ...(item.walkStageRuns?.length ? { 'walk-stage-runs': walkStageRunsToYaml(item.walkStageRuns) } : {}),
            ...(item.walkStageActive !== undefined ? { 'walk-stage-active': item.walkStageActive } : {}),
            ...(item.startedAt ? { 'started-at': item.startedAt } : {}),
            'item-kind': (item.itemKind = deriveQueueItemKind(item)),
            ...(item.walkedTodos?.length ? { 'walked-todos': [...item.walkedTodos] } : {}),
            ...(item.openAsk ? { 'open-ask': openAskRecordToYaml(item.openAsk) } : {}),
            ...(item.groupSelection ? { 'group-selection': { checked: [...item.groupSelection.checked], unchecked: [...item.groupSelection.unchecked] } } : {}),
            ...(item.pauseAtTodo ? { 'pause-at-todo': item.pauseAtTodo } : {}),
            ...(item.repetitionAnswers?.length ? { 'repetition-answers': item.repetitionAnswers.map((a) => ({
                key: a.key, text: a.text, at: a.at,
                ...(a.backgroundLeft ? { 'background-left': true } : {}),
                ...(a.continuations ? { continuations: a.continuations, ...(a.earlier?.length ? { earlier: a.earlier } : {}) } : {}),
                ...(a.profile ? { profile: a.profile } : {}),
                ...(a.startedAt ? { 'started-at': a.startedAt } : {}),
            })) } : {}),
            ...(item.answerBackgroundLeft ? { 'answer-background-left': true } : {}),
            ...(item.walkContinuations !== undefined ? { 'walk-continuations': item.walkContinuations } : {}),
            ...(item.needsAttention ? { 'needs-attention': item.needsAttention } : {}),
            ...(item.blockedOn ? { 'blocked-on': item.blockedOn } : {}),
            ...(item.blockedTodo ? { 'blocked-todo': item.blockedTodo } : {}),
            ...(item.groupOpen ? { 'group-open': { ...item.groupOpen, members: item.groupOpen.members.map((m) => ({ ...m })) } } : {}),
            ...(item.groupOpenAccepted ? { 'group-open-accepted': true } : {}),
            ...(item.holdPausedRun ? { 'hold-paused-run': true } : {}),
            ...(item.holdLentAutoSend ? { 'hold-lent-auto-send': true } : {}),
            ...(item.skippedTodos?.length ? { 'skipped-todos': [...item.skippedTodos] } : {}),
            ...(item.ignoreBlockTodos?.length ? { 'ignore-block-todos': [...item.ignoreBlockTodos] } : {}),
        };

        // Execution state
        if (
            item.sentAt || item.error
            || (item.followUpIndex && item.followUpIndex > 0)
            || item.lastDispatched || item.warning
            || item.waitingUntil
            || item.retryUntil || item.retryAttempt
            || item.subscriptionLimit
        ) {
            mainPrompt.execution = {
                'sent-at': item.sentAt || null,
                error: item.error || null,
                'follow-up-index': item.followUpIndex || 0,
                ...(item.runId ? { 'run-id': item.runId } : {}),
                ...(item.iterationSeq ? { 'iteration-seq': item.iterationSeq } : {}),
                ...(item.waitingUntil ? { 'waiting-until': item.waitingUntil } : {}),
                ...(item.waitingResetLabel ? { 'waiting-reset-label': item.waitingResetLabel } : {}),
                ...(item.waitingProfileId ? { 'waiting-profile': item.waitingProfileId } : {}),
                ...(item.waitingLimitType ? { 'waiting-limit-type': item.waitingLimitType } : {}),
                ...(item.subscriptionLimit ? { 'subscription-limit': subscriptionLimitToYaml(item.subscriptionLimit) } : {}),
                ...(item.retryAttempt ? { 'retry-attempt': item.retryAttempt } : {}),
                ...(item.retryUntil ? { 'retry-until': item.retryUntil } : {}),
                ...(item.sentPrompts?.length ? { 'sent-prompts': sentRecordsToYaml(item.sentPrompts) } : {}),
                ...(item.lastDispatched ? {
                    'last-dispatched': {
                        kind: item.lastDispatched.kind,
                        ...(item.lastDispatched.prePromptIndex !== undefined ? { 'pre-prompt-index': item.lastDispatched.prePromptIndex } : {}),
                        ...(item.lastDispatched.followUpIndex !== undefined ? { 'follow-up-index': item.lastDispatched.followUpIndex } : {}),
                        ...(item.lastDispatched.walkStageIndex !== undefined ? { 'walk-stage-index': item.lastDispatched.walkStageIndex } : {}),
                        'expanded-text': item.lastDispatched.expandedText,
                        transport: item.lastDispatched.transport,
                        ...(item.lastDispatched.anthropicProfileId ? { 'anthropic-profile-id': item.lastDispatched.anthropicProfileId } : {}),
                        ...(item.lastDispatched.anthropicConfigId ? { 'anthropic-config-id': item.lastDispatched.anthropicConfigId } : {}),
                        ...(item.lastDispatched.iterationKey ? { 'iteration-key': item.lastDispatched.iterationKey } : {}),
                        'dispatched-at': item.lastDispatched.dispatchedAt,
                    },
                } : {}),
                ...(item.warning ? {
                    warning: {
                        kind: item.warning.kind,
                        message: item.warning.message,
                        at: item.warning.at,
                    },
                } : {}),
            };
        }

        const allPrompts: QueuePromptYaml[] = [mainPrompt];

        // Pre-prompts
        if (item.prePrompts && item.prePrompts.length > 0) {
            const preRefs: string[] = [];
            item.prePrompts.forEach((pp, idx) => {
                const ppId = `pre-${idx + 1}`;
                preRefs.push(ppId);
                const ppYaml: QueuePromptYaml = {
                    id: ppId,
                    type: 'preprompt',
                    'prompt-text': pp.text,
                    template: pp.template,
                    'repeat-count': pp.repeatCount,
                    'resolved-repeat-count': pp.resolvedRepeatCount,
                    'repeat-index': pp.repeatIndex || 0,
                    execution: pp.status !== 'pending' ? {
                        'sent-at': pp.status === 'sent' ? new Date().toISOString() : null,
                        error: pp.status === 'error' ? 'pre-prompt failed' : null,
                    } : undefined,
                    // Multi-transport round-trip (spec §4.14).
                    ...(pp.transport ? { transport: pp.transport } : {}),
                    ...(pp.anthropicProfileId ? { 'anthropic-profile-id': pp.anthropicProfileId } : {}),
                    ...(pp.anthropicConfigId ? { 'anthropic-config-id': pp.anthropicConfigId } : {}),
                    ...(pp.answerText ? { 'answer-text': pp.answerText } : {}),
                };
                allPrompts.push(ppYaml);
            });
            mainPrompt['pre-prompt-refs'] = preRefs;
        }

        // Follow-ups
        if (item.followUps && item.followUps.length > 0) {
            const fuRefs: string[] = [];
            item.followUps.forEach(fu => {
                const fuId = fu.id || randomUUID();
                fuRefs.push(fuId);
                const fuPrompt: QueuePromptYaml = {
                    id: fuId,
                    type: 'followup',
                    'prompt-text': fu.originalText,
                    template: fu.template,
                    'repeat-count': fu.repeatCount,
                    'resolved-repeat-count': fu.resolvedRepeatCount,
                    'repeat-index': fu.repeatIndex || 0,
                    metadata: { created: fu.createdAt },
                    // Multi-transport round-trip (spec §4.14).
                    ...(fu.transport ? { transport: fu.transport } : {}),
                    ...(fu.anthropicProfileId ? { 'anthropic-profile-id': fu.anthropicProfileId } : {}),
                    ...(fu.anthropicConfigId ? { 'anthropic-config-id': fu.anthropicConfigId } : {}),
                    ...(fu.answerText ? { 'answer-text': fu.answerText } : {}),
                };
                allPrompts.push(fuPrompt);
            });
            mainPrompt['follow-up-refs'] = fuRefs;
        }

        return {
            meta: {
                id: item.id,
                quest: quest || undefined,
                status: item.status,
                // Omitted when unset so untouched entries round-trip unchanged.
                ...(item.pauseAfter ? { 'pause-after': true } : {}),
                ...(item.sendBetween ? { 'send-between': true } : {}),
                ...(item.yieldAfterIteration ? { 'yield-after-iteration': true } : {}),
                ...(item.resumeAfterWait ? { 'resume-after-wait': true } : {}),
                ...(item.resumeAfterLimit ? { 'resume-after-limit': true } : {}),
                ...(item.type === 'timed' ? { type: item.type } : {}),
                // eslint-disable-next-line @typescript-eslint/naming-convention -- the entry file's YAML key
                ...(item.timedEntryId ? { 'timed-entry-id': item.timedEntryId } : {}),
                ...doneNotificationMetaToYaml(item),
                created: item.createdAt,
                'main-prompt': 'P1',
                'queue-order-index': Number.isFinite(orderIndex as number) ? orderIndex : undefined,
            },
            'prompt-queue': allPrompts,
        };
    }

    private trimSentHistory(): void {
        // Keep at most MAX_SENT_HISTORY sent items
        // Finished chat sends count as sent history.
        const isDone = (i: QueuedPrompt): boolean => i.status === 'sent' || i.status === CHAT_SENT_STATUS;
        const sent = this._items.filter(isDone);
        if (sent.length > MAX_SENT_HISTORY) {
            const removeCount = sent.length - MAX_SENT_HISTORY;
            let removed = 0;
            this._items = this._items.filter(i => {
                if (isDone(i) && removed < removeCount) { removed++; return false; }
                return true;
            });
        }
        // Hard cap on total items
        if (this._items.length > MAX_TOTAL_ITEMS) {
            // Remove oldest sent items first, then oldest pending
            const excess = this._items.length - MAX_TOTAL_ITEMS;
            const sentItems = this._items.filter(isDone);
            const toRemove = new Set<string>();
            for (let i = 0; i < Math.min(excess, sentItems.length); i++) {
                toRemove.add(sentItems[i].id);
            }
            if (toRemove.size < excess) {
                // Also remove oldest pending/error items (from end)
                const rest = this._items.filter(i => i.status !== 'sending' && !toRemove.has(i.id));
                for (let i = rest.length - 1; i >= 0 && toRemove.size < excess; i--) {
                    toRemove.add(rest[i].id);
                }
            }
            this._items = this._items.filter(i => !toRemove.has(i.id));
        }
    }
}

// Lazy import helper to avoid circular dependency
function await_import_ChatVariablesStore(): { quest: string } | undefined {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { ChatVariablesStore } = require('../managers/chatVariablesStore');
        return ChatVariablesStore.instance;
    } catch { return undefined; }
}

/**
 * Lazily read the live todos of a quest, reduced to what the `prefix*`
 * iteration needs. Lazy `require` mirrors the ChatVariablesStore pattern above
 * so the manager doesn't pull the questTodoManager into its import graph.
 * Returns `[]` on any failure so prefix resolution degrades to "no work left"
 * rather than throwing out of the dispatch path.
 *
 * The read is scoped to the **live** todo files — the `-archived` / `-deleted`
 * siblings are excluded by `readAllTodos`' default scope, so a retired todo
 * neither inflates the series count nor gets dispatched again.
 */
function readQuestTodoEntries(questId: string, ran?: ReadonlySet<string>, onRecord?: (todo: MemberDetailsSource) => void): TodoIterationSource[] {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { readAllTodos, resolveTodoPointer } = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
        // A reference entry is walked as its record (tom_todo_model 7): its status, title and members; the walk's
        // reads and writes of it reach the record through the todo manager. One that does not resolve is passed.
        const todos = readAllTodos(questId).flatMap((t): Array<ReturnType<typeof readAllTodos>[number]> => {
            if (!t.ref) { return [t]; }
            const record = resolveTodoPointer(questId, t.id);
            if (!record) { return []; }
            const qualify = (m: string): string => (m.includes('/') ? m : `${record.quest}/${m}`);
            const members = record.item.comprised_of?.map(qualify);
            const phases = Array.isArray(record.item.phases) ? (record.item.phases as string[][]).map((p) => p.map(qualify)) : undefined;
            // A reference to another quest's group: a walk over it walks the record's members in that quest.
            const recordQuest = record.quest !== questId && (members?.length || phases?.length) ? record.quest : undefined;
            return [{ ...record.item, id: t.id, ...(members ? { comprised_of: members } : {}), ...(phases ? { phases } : {}), ...(recordQuest ? { recordQuest } : {}) }]; // eslint-disable-line @typescript-eslint/naming-convention -- the todo schema's YAML key
        });
        // A member placed in a todo-based partner quest is run there: a hold member of this walk (02b_rcy7).
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { readPartnerPlacements } = require('../services/partnerPlacementsLive') as typeof import('../services/partnerPlacementsLive');
        const placements = readPartnerPlacements(questId);
        if (onRecord) { for (const t of todos) { onRecord(t); } }
        const own: TodoIterationSource[] = todos.map(t => ({
            id: t.id, title: t.title || t.description, status: t.status,
            ...(partnerOfMember(placements, t.id) ? { partnerQuest: partnerOfMember(placements, t.id) } : {}),
            ...(t.user_action === true ? { userAction: true } : {}),
            // A GROUP item walks these (vscimpb127), phase by phase when the group has phases (04_cex1).
            ...(Array.isArray(t.comprised_of) ? { comprisedOf: t.comprised_of } : {}),
            ...(Array.isArray(t.phases) ? { phases: t.phases as string[][] } : {}),
            ...(t.recordQuest ? { recordQuest: t.recordQuest } : {}),
            // A manual repeated todo waiting to be repeated is walked, once per walk.
            ...(t.status === 'waiting-for-repeat' && t.repeat?.rule === 'manual' && !(ran?.has(t.id)) ? { walkableRepeat: true } : {}),
        }));
        const referenced = referencedGroupMemberEntries(own, ran);
        const covered = new Set(referenced.map((m) => m.id));
        return [...own, ...referenced, ...foreignMemberEntries(questId, own).filter((f) => !covered.has(`${f.quest}/${f.id}`))];
    } catch { return []; }
}

/**
 * The members a reference to another quest's group walks (utils/todoWalkOrder.ts): the members its record names in
 * the record's quest, read in full from there, each as a source with the id `<quest>/<id>` — the id the walk sends,
 * claims and writes it under (the todo manager reaches the member's own file through it). A member that quest has
 * placed in a todo-based partner quest carries that partner (a hold member, run there).
 */
function referencedGroupMemberEntries(own: readonly TodoIterationSource[], ran?: ReadonlySet<string>): TodoIterationSource[] {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { findTodoById } = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { readPartnerPlacements } = require('../services/partnerPlacementsLive') as typeof import('../services/partnerPlacementsLive');
    const out: TodoIterationSource[] = [];
    const seen = new Set<string>();
    for (const group of own) {
        const recordQuest = group.recordQuest;
        if (!recordQuest) { continue; }
        const placements = readPartnerPlacements(recordQuest);
        for (const ref of [...(group.comprisedOf ?? []), ...(group.phases ?? []).flat()]) {
            if (!ref.startsWith(`${recordQuest}/`) || seen.has(ref)) { continue; }
            seen.add(ref);
            const memberId = ref.slice(recordQuest.length + 1);
            const t = findTodoById(recordQuest, memberId);
            if (!t) { continue; }
            const qualify = (m: string): string => (m.includes('/') ? m : `${recordQuest}/${m}`);
            const partner = partnerOfMember(placements, memberId);
            out.push({
                id: ref, title: t.title || t.description, status: t.status,
                ...(partner ? { partnerQuest: partner } : {}),
                ...(t.user_action === true ? { userAction: true } : {}),
                ...(Array.isArray(t.comprised_of) ? { comprisedOf: t.comprised_of.map(qualify) } : {}),
                ...(Array.isArray(t.phases) ? { phases: (t.phases as string[][]).map((p) => p.map(qualify)) } : {}),
                ...(t.status === 'waiting-for-repeat' && t.repeat?.rule === 'manual' && !(ran?.has(ref)) ? { walkableRepeat: true } : {}),
            });
        }
    }
    return out;
}

/**
 * The members of the quest's groups that live in other quests (`<quest>/<id>`), with their status as the todo files
 * say: hold members, never walked, but counted for their phase (utils/todoWalkOrder.ts). Read only when a group names
 * one.
 */
function foreignMemberEntries(questId: string, own: readonly TodoIterationSource[]): TodoIterationSource[] {
    const refs = new Set<string>();
    for (const t of own) {
        for (const m of [...(t.comprisedOf ?? []), ...(t.phases ?? []).flat()]) {
            const slash = m.indexOf('/');
            if (slash > 0 && m.slice(0, slash) !== questId) { refs.add(m); }
        }
    }
    if (!refs.size) { return []; }
    const root = todoQuestsRoot() ?? WsPaths.ai('quests');
    if (!root) { return []; }
    const index = questStatusIndex(root);
    const out: TodoIterationSource[] = [];
    for (const ref of refs) {
        const slash = ref.indexOf('/');
        const quest = ref.slice(0, slash);
        const id = ref.slice(slash + 1);
        const status = index.statusOf(quest, id);
        if (status !== undefined) { out.push({ id, quest, status }); }
    }
    return out;
}

/**
 * The todos an item's walk reads: the quest's todos with what the item ran
 * (walkableRepeatIds) and a GROUP item's selection applied (vscimpb129).
 */
/** The `role` of todo `id` of `quest` (gsel11: the queue item's role chip); undefined: none or no such todo. */
function readTodoRole(quest: string, id: string): string | undefined {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { findTodoById } = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
    return findTodoById(quest, id)?.role || undefined;
}

/** The chat variables store, when it is up (loaded on use: it pulls in the vscode layer). */
function chatVariables(): import('./chatVariablesStore').ChatVariablesStore | undefined {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return (require('./chatVariablesStore') as typeof import('./chatVariablesStore')).ChatVariablesStore.instance ?? undefined;
    } catch { return undefined; }
}

/** A stored `todo-chat-restore` (vscimpb174), checked; undefined for anything else. */
function todoChatRestoreFromYaml(raw: unknown): QueuedPrompt['todoChatRestore'] {
    if (!raw || typeof raw !== 'object') { return undefined; }
    const r = raw as { run?: unknown; values?: unknown };
    if (typeof r.run !== 'string' || !r.values || typeof r.values !== 'object') { return undefined; }
    return { run: r.run, values: Object.fromEntries(Object.entries(r.values as Record<string, unknown>).map(([k, v]) => [k, v === null || v === undefined ? '' : String(v)])) };
}

/** `group-open` read back (groupopen1); undefined when it is none. */
function parseGroupOpen(raw: unknown): QueuedPrompt['groupOpen'] {
    if (!raw || typeof raw !== 'object') { return undefined; }
    const r = raw as Record<string, unknown>;
    if (typeof r.group !== 'string' || !Array.isArray(r.members)) { return undefined; }
    const members = r.members
        .filter((m): m is Record<string, unknown> => !!m && typeof m === 'object' && typeof (m as Record<string, unknown>).id === 'string' && typeof (m as Record<string, unknown>).reason === 'string')
        .map((m) => ({ id: String(m.id), reason: m.reason as OpenMember['reason'], ...(typeof m.detail === 'string' ? { detail: m.detail } : {}) }));
    return {
        group: r.group, members, since: typeof r.since === 'string' ? r.since : '',
        groups: Array.isArray(r.groups) ? r.groups.filter((g): g is string => typeof g === 'string') : [],
        ...(typeof r.attention === 'string' ? { attention: r.attention } : {}),
    };
}

function walkEntriesOf(item: QueuedPrompt, questId: string): TodoIterationSource[] {
    const ran = walkableRepeatIds(item);
    const entries = withSelectionFlags(readQuestTodoEntries(questId, ran), item.groupSelection, ran);
    // What blocks each todo now (utils/todoBlockState.ts), as the item sees it (utils/walkBlockView.ts): a blocker
    // the item or an item ahead runs first does not hold, stale in-progress todos run, the user's skips are passed.
    const { states, todos } = questTodoBlockData(questId);
    // A member of a referenced group (`<quest>/<id>`): its blocks from its own record, its bare blockers qualified
    // with its quest, so the view judges them where they live (utils/walkBlockView.ts).
    for (const e of entries) {
        const slash = e.id.indexOf('/');
        if (e.quest !== undefined || slash <= 0) { continue; }
        const recordQuest = e.id.slice(0, slash);
        const member = questTodoBlockData(recordQuest, new Set([e.id.slice(slash + 1)]));
        const raw = member.todos.get(e.id.slice(slash + 1));
        if (!raw) { continue; }
        const qualified = { ...raw, id: e.id, blocked_by: raw.blocked_by?.map((b) => (b.includes('/') ? b : `${recordQuest}/${b}`)) }; // eslint-disable-line @typescript-eslint/naming-convention -- the todo schema's YAML key
        todos.set(e.id, qualified);
        const root = todoQuestsRoot() ?? WsPaths.ai('quests');
        const index = root ? questStatusIndex(root) : { statusOf: () => undefined, quests: new Set<string>() };
        states.set(e.id, todoBlockState(qualified, questId, index.statusOf, index.quests, untilStatusNow));
    }
    const viewed: ViewTodo[] = entries.map((e) => {
        const raw = e.quest === undefined ? todos.get(e.id) : undefined;
        return raw ? { ...e, blockedBy: raw.blocked_by, blockedUntil: raw.blocked_until } : e;
    });
    return walkBlockView(item.repeatCount, viewed, states, walkBlockContextOf(item, questId, ran, states.size > 0));
}

/** What the queue knows that the walk view needs (the items ahead, the claims); set by the manager. */
let walkQueueFacts: ((item: QueuedPrompt, questId: string) => { queuedAhead(quest: string, id: string): boolean; claimedElsewhere(id: string): boolean }) | undefined;

/** The context the walk view reads for `item` (utils/walkBlockView.ts). */
function walkBlockContextOf(item: QueuedPrompt, questId: string, ran: ReadonlySet<string> = walkableRepeatIds(item), withIndex = true): WalkBlockContext {
    // The status index reads every quest: only when a todo carries a block to judge.
    let index: { statusOf: (quest: string, id: string) => string | undefined; quests: Set<string> } = { statusOf: () => undefined, quests: new Set<string>() };
    const root = withIndex ? (todoQuestsRoot() ?? WsPaths.ai('quests')) : undefined;
    try { if (root) { index = questStatusIndex(root); } } catch { /* nothing known */ }
    const facts = walkQueueFacts?.(item, questId);
    return {
        questId,
        quests: index.quests,
        statusOf: index.statusOf,
        queuedAhead: (quest, id) => facts?.queuedAhead(quest, id) ?? false,
        claimedElsewhere: (id) => facts?.claimedElsewhere(id) ?? false,
        ran,
        skipped: new Set(item.skippedTodos ?? []),
        ignoreBlock: new Set(item.ignoreBlockTodos ?? []),
    };
}

// eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML keys
type BlockRawTodo = { id: string; status?: string; blocked_by?: string[]; blocked_until?: string[] };

/**
 * The block state of the live todos of `questId` that carry a block (`blocked_by`, or status `blocked`), with
 * the raw todos read (their `blocked_by` / `blocked_until`); `only`: of these ids. Blockers are looked up in every
 * quest, live and archived.
 */
function questTodoBlockData(questId: string, only?: ReadonlySet<string>): { states: Map<string, ReturnType<typeof todoBlockState>>; todos: Map<string, BlockRawTodo> } {
    const out = new Map<string, ReturnType<typeof todoBlockState>>();
    const raw = new Map<string, BlockRawTodo>();
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { readAllTodos } = require('../managers/questTodoManager');
        const todos = (readAllTodos(questId) as BlockRawTodo[])
            .filter((t) => (!only || only.has(t.id)) && ((t.blocked_by?.length ?? 0) > 0 || t.status === 'blocked'));
        if (!todos.length) { return { states: out, todos: raw }; }
        // The quests folder: the todo writers', else the workspace's (nothing was written yet in this window).
        const root = todoQuestsRoot() ?? WsPaths.ai('quests');
        const index = root ? questStatusIndex(root) : { statusOf: () => undefined, quests: new Set<string>() };
        // blocked_until from the versions the version check knows (verblock1): a met condition does not hold.
        for (const t of todos) { out.set(t.id, todoBlockState(t, questId, index.statusOf, index.quests, untilStatusNow)); raw.set(t.id, t); }
    } catch { /* unreadable todos block nothing */ }
    return { states: out, todos: raw };
}

/** A todo's record as the block a todo iteration appends; undefined when it cannot be read. */
function readQuestTodoBlock(questId: string, todoId: string): string | undefined {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { readAllTodos, resolveTodoPointer, qualifiedTodoOfOtherQuest } = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
        // `<quest>/<id>` of another quest (a member of a referenced group): the todo's record from its own quest.
        const other = qualifiedTodoOfOtherQuest(questId, todoId);
        if (other) { return readQuestTodoBlock(other.quest, other.id); }
        const todo = (readAllTodos(questId) as unknown as Array<Record<string, unknown>>).find((t) => t.id === todoId);
        if (!todo) { return undefined; }
        // A reference entry's record, from the quest it lives in (tom_todo_model 7).
        const record = typeof todo.ref === 'string' ? resolveTodoPointer(questId, todoId) : undefined;
        if (record) {
            const recordFile = record.item._sourceFile ? `_ai/quests/${record.quest}/${record.item._sourceFile}` : undefined;
            return todoYamlBlock(record.item as unknown as Record<string, unknown>, recordFile);
        }
        const file = typeof todo._sourceFile === 'string' ? `_ai/quests/${questId}/${todo._sourceFile}` : undefined;
        return todoYamlBlock(todo, file);
    } catch { return undefined; }
}

/** The live todo store, for {@link releaseUnblockedTodos}; the status write is the claim's own. */
const QUEST_TODO_UNBLOCK_PORT: TodoUnblockPort = questTodoUnblockPort((questId, todoId, status) => writeQuestTodoStatus(questId, todoId, status));


/**
 * Write a status onto a quest todo. Returns `false` when the write did not
 * stick (unknown id, unreadable file, …) — the todo-iteration dispatcher must
 * treat that as a hard stop, because a status that can't be written means the
 * same todo would be picked again on every pass.
 */
function writeQuestTodoStatus(questId: string, todoId: string, status: string): boolean {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { updateTodo } = require('../managers/questTodoManager');
        return updateTodo(questId, todoId, { status }) !== undefined;
    } catch (err) {
        logQueueError(`Failed to set todo '${todoId}' to '${status}'`, err);
        return false;
    }
}

/** Read a quest todo (live files) as the walk's completion check needs it, `undefined` when unknown. */
function readQuestTodo(questId: string, todoId: string): WalkedTodo | undefined {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { findTodoById } = require('../managers/questTodoManager');
        return findTodoById(questId, todoId) as WalkedTodo | undefined;
    } catch (err) {
        logQueueError(`Failed to read todo '${todoId}'`, err);
        return undefined;
    }
}

/** Read a quest todo's current status (live files), `undefined` when unknown. */
/** The fields of todo `id` the walk's stages read (utils/groupWalkStages.ts); undefined when there is none. */
function readStageTodo(questId: string, id: string): (StageTodo & { comprised_of?: string[] }) | undefined {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { findTodoById } = require('../managers/questTodoManager') as typeof import('../managers/questTodoManager');
        const todo = findTodoById(questId, id);
        if (!todo) { return undefined; }
        const raw = todo as unknown as Record<string, unknown>;
        const onDone = raw.on_done as { finished_prompt?: unknown } | undefined;
        return {
            id: todo.id,
            ...(todo.title ? { title: todo.title } : {}),
            ...(todo.description ? { description: todo.description } : {}),
            ...(typeof raw.guidelines_text === 'string' ? { guidelines_text: raw.guidelines_text } : {}),
            ...(onDone && typeof onDone.finished_prompt === 'string' ? { on_done: { finished_prompt: onDone.finished_prompt } } : {}),
            ...(Array.isArray(todo.comprised_of) && todo.comprised_of.length ? { comprised_of: todo.comprised_of } : {}),
        };
    } catch (err) {
        logQueueError(`Failed to read todo '${id}'`, err);
        return undefined;
    }
}

/**
 * Whether the system aspect of a walk stage (`group_start`, `group_end`; part guidelines) would send text: it exists
 * and its default choice is not `none` / `remove`. No such aspect: false.
 */
/** The walk stage a walk item has in flight, or answered and not yet settled (walkstages1). */
function activeWalkStageRun(item: Pick<QueuedPrompt, 'walkStageRuns' | 'walkStageActive'>): WalkStageRun | undefined {
    return item.walkStageActive !== undefined ? item.walkStageRuns?.[item.walkStageActive] : undefined;
}

/** The stage `item` sends as a mark (`prompt.stage`, the todo context): a stage item's, else the walk stage in flight; a review has none. */
function walkStageOf(item: Pick<QueuedPrompt, 'walkStage' | 'walkStageRuns' | 'walkStageActive'>): WalkStage | undefined {
    if (item.walkStage) { return item.walkStage; }
    const run = activeWalkStageRun(item);
    return run && run.kind !== 'review' ? { kind: run.kind, quest: run.quest, todo: run.todo } : undefined;
}

function walkStageAspect(aspect: 'group_start' | 'group_end'): boolean {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { liveAspectSections } = require('../services/aspectGuidelinesStore') as typeof import('../services/aspectGuidelinesStore');
        const section = liveAspectSections()?.find((s) => s.id === aspect);
        return !!section && !!section.defaultOption && section.defaultOption !== 'none' && section.defaultOption !== 'remove';
    } catch { return false; }
}

function readQuestTodoStatus(questId: string, todoId: string): string | undefined {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { findTodoById } = require('../managers/questTodoManager');
        const todo = findTodoById(questId, todoId) as { status?: string } | undefined;
        return todo?.status;
    } catch (err) {
        logQueueError(`Failed to read todo '${todoId}'`, err);
        return undefined;
    }
}

/** The todo status port the queue's claims go through. */
const QUEST_TODO_STATUS_PORT: TodoStatusPort = {
    readStatus: readQuestTodoStatus,
    writeStatus: writeQuestTodoStatus,
};

/** Where a settled claim's answer goes: the todo's `last_answer`. */
const QUEST_TODO_ANSWER_PORT: TodoAnswerPort = {
    readStatus: readQuestTodoStatus,
    writeLastAnswer: (questId, todoId, answer) => {
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { updateTodo } = require('../managers/questTodoManager');
            // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML key
            return updateTodo(questId, todoId, { last_answer: answer }) !== undefined;
        } catch (err) {
            logQueueError(`Failed to write the answer onto todo '${todoId}'`, err);
            return false;
        }
    },
};

/** What a chat send's entry says when a reload ended it while it waited in an ask (vscimpb166). */
export const RELOADED_CHAT_SEND_NOTE =
    'The window was reloaded while this send waited for your answer. The question was shown again after the reload; ' +
    'your answer continues it as a new chat send in the same session.';

/** The windows of this machine with a live heartbeat (their window-state files). */
function liveWindowIdSet(): Set<string> {
    const now = Date.now();
    try {
        return new Set(loadAllWindowStates().filter((s) => isWindowAlive(s as unknown as { heartbeat?: string }, now)).map((s) => String((s as unknown as { windowId?: string }).windowId || '')));
    } catch {
        return new Set();
    }
}

function getWindowStatusWindowId(): string {
    const session = vscode.env.sessionId.substring(0, 8);
    const machine = vscode.env.machineId.substring(0, 8);
    return `${session}_${machine}`;
}

function getWindowStatusWorkspaceName(): string {
    if (vscode.workspace.name) {
        return vscode.workspace.name;
    }
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (folder?.name) {
        return folder.name;
    }
    return 'workspace';
}

/**
 * Read the Interruption the Anthropic handler's leaf catch blocks stamp
 * onto thrown errors (non-enumerable `__tomAnthropicInterruption`
 * property; see `closeLiveTrailForThrown` in anthropic-handler.ts).
 * Returns `null` for unclassified errors so the caller can leave the
 * queue item's `warning` unset.
 *
 * Kept as a free function rather than importing `getAttachedInterruption`
 * from the anthropic-handler module so the queue manager doesn't pull
 * the entire Anthropic SDK into its cold-start import graph.
 */
function readInterruptionFromError(err: unknown): { kind: QueueWarningKind; message: string } | null {
    if (!err || typeof err !== 'object') { return null; }
    const attached = (err as { __tomAnthropicInterruption?: unknown }).__tomAnthropicInterruption;
    if (attached && typeof attached === 'object' && 'kind' in attached && 'message' in attached) {
        const kind = (attached as { kind: unknown }).kind;
        const message = (attached as { message: unknown }).message;
        if (typeof kind === 'string' && typeof message === 'string'
            && (kind === 'rate_limit' || kind === 'quota_exceeded' || kind === 'overloaded' || kind === 'cancelled' || kind === 'interrupted')) {
            return { kind, message };
        }
    }
    return null;
}

/**
 * A queue entry's `session` as read from its YAML: a name, or a spec map
 * `{name, basedOn, mode, profile}` (written for an item queued with a spec).
 * An unreadable spec keeps its name, if any, so the item still runs there.
 */
function readItemSession(raw: unknown): { session?: string; sessionCreate?: Omit<SessionSpec, 'name'> } {
    if (raw === undefined || raw === null || raw === '') { return {}; }
    const parsed = parseSessionSpec(raw);
    if (parsed.ok) {
        const extras = specExtras(parsed.spec);
        return { session: parsed.spec.name, ...(extras ? { sessionCreate: extras } : {}) };
    }
    if (typeof raw === 'string') { return { session: raw }; }
    const name = (raw as { name?: unknown }).name;
    return typeof name === 'string' && name ? { session: name } : {};
}

/**
 * The run the window works on (ProcessStateStore.currentRun), for an item
 * added without one; `default` while the process store is not there.
 */
function windowProcessRun(): string {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        return (require('./processStateStore.js') as typeof import('./processStateStore')).ProcessStateStore.instance?.currentRun ?? 'default';
    } catch {
        return 'default';
    }
}

/** A done notification for another quest, as the poster delivers it. */
export interface DoneNotificationPost {
    quest: string;
    run: string;
    text: string;
    notificationOf: string;
    from: { quest: string; run: string };
}

/** Delivers a done notification into another quest's inbox: the file's name and whether a window of that quest runs. */
export type DoneNotificationPoster = (post: DoneNotificationPost) => { file: string; targetRunning: boolean };

/**
 * Whether `quest` has the lane `run`: a standard one, one its todos' processes name, or (for this window's quest) one
 * the process store knows (created here, the queue's or the sessions').
 */
export function questRunExists(quest: string, run: string): boolean {
    const r = normalizeRun(run);
    if (isStandardRun(r)) { return true; }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { ProcessStateStore } = require('./processStateStore') as typeof import('./processStateStore');
    const store = ProcessStateStore.instance;
    if (store && store.activeQuest === quest && store.lanes().includes(r)) { return true; }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { lanesOfTodoProcesses } = require('./todoProcessPositions') as typeof import('./todoProcessPositions');
    return lanesOfTodoProcesses(quest).includes(r);
}
