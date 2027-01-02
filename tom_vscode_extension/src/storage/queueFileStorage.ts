/**
 * Queue File Storage — File-per-entry storage layer for prompt queue entries.
 *
 * Stores each queue entry as an individual YAML file using the *.queue.yaml
 * format (meta + prompt-queue).
 *
 * File naming convention:
 *   `<hostname>_<workspace>_<YYMMDD_HHMMSS>_<quest-id>.<type>.entry.queue.yaml`
 * Only `*.entry.queue.yaml` files are read and watched: any other file in the
 * folder is left alone.
 *
 * Default folder: `${workspaceRoot}/_ai/queue/`
 * Configurable via: `tomAi.queueFolder` setting
 *
 * Schema: `queue-entry.schema.json`.
 */

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { WsPaths } from '../utils/workspacePaths.js';
import { debugLog } from '../utils/debugLogger.js';
import { buildQueueEntryFileName, findEntryFileForId, sanitizeHostnameForFile } from '../utils/queueStep5Utils.js';
import { getWorkspaceName } from '../utils/panelYamlStore.js';
import { INBOX_SUFFIX } from '../utils/questInbox.js';
import { writeFileAtomic } from '../utils/atomicWrite.js';

// ============================================================================
// Constants
// ============================================================================

/** File extension for queue entry files. */
const ENTRY_SUFFIX = '.entry.queue.yaml';

/** Filename for queue settings (stored in queue folder). */
const QUEUE_SETTINGS_FILE = 'queue-settings.yaml';

/** The entries' schema path. */
const SCHEMA_REL = '../../_ai/schemas/yaml/queue-entry.schema.json';

/** Maximum number of sent entries to keep on disk. */
const MAX_SENT_ON_DISK = 50;

/** Maximum total entries on disk. */
const MAX_TOTAL_ON_DISK = 100;

/** Debug flag for this module. */
let QUEUE_STORAGE_DEBUG = false;

export function setQueueStorageDebug(enabled: boolean): void {
    QUEUE_STORAGE_DEBUG = enabled;
}

// ============================================================================
// Types — queue.yaml schema (meta + prompt-queue)
// ============================================================================

/** Execution state tracked at runtime. */
export interface QueueExecutionState {
    'sent-at'?: string | null;
    error?: string | null;
    'follow-up-index'?: number;
    /** This run of the item and the main prompts it sent (src/utils/queueIterations.ts). */
    'run-id'?: string;
    'iteration-seq'?: number;
    /**
     * Snapshot of the last prompt that was actually dispatched by the queue
     * runner (pre-prompt / main / follow-up). Written right before every
     * `dispatchStage` call so the Resend button can re-send the exact same
     * expanded text without touching repetition counters. Cleared only
     * when the item is re-staged / re-sent from scratch.
     */
    /** Every stage the item sent (utils/sentPrompts.ts `sentRecordsToYaml`). */
    'sent-prompts'?: Array<Record<string, unknown>>;
    'last-dispatched'?: {
        kind: 'prePrompt' | 'main' | 'followUp' | 'walkStage';
        /** Zero-based index into `pre-prompt-refs` when kind === 'prePrompt'. */
        'pre-prompt-index'?: number;
        /** Zero-based index into `follow-up-refs` when kind === 'followUp'. */
        'follow-up-index'?: number;
        /** Zero-based index into `walk-stage-runs` when kind === 'walkStage' (walkstages1). */
        'walk-stage-index'?: number;
        'expanded-text': string;
        transport: 'anthropic';
        'anthropic-profile-id'?: string;
        'anthropic-config-id'?: string;
        /** The queue iteration the prompt ran in, so a resend runs in it again. */
        'iteration-key'?: string;
        'dispatched-at': string;
    };
    /**
     * Yellow interruption banner. Recorded when a dispatch fails with a
     * classified cause (rate_limit / quota_exceeded / overloaded / cancelled
     * / interrupted) so the webview can render a chip and the user can
     * decide whether to resend.
     */
    warning?: {
        kind: 'rate_limit' | 'quota_exceeded' | 'overloaded' | 'cancelled' | 'interrupted';
        message: string;
        at: string;
    };
    /**
     * Rate-limit "waiting" state (status === 'waiting'). `waiting-until`
     * is the ISO instant at which the queue auto-retries the item (the
     * parsed reset time + a 5-minute buffer); `waiting-reset-label` is
     * the human-friendly reset time shown in the "Waiting for …" header.
     * Persisted so the retry survives a window reload.
     */
    'waiting-until'?: string | null;
    'waiting-reset-label'?: string | null;
    /**
     * The profile a parked item waits for (its limit is that profile's, rmcfollow9) and the limit: only items that
     * would run on that profile are held, and a turn that succeeds on it releases the item.
     */
    'waiting-profile'?: string | null;
    'waiting-limit-type'?: string | null;
    /** A stage stopped by a subscription limit: profile, limit, reset, message (src/utils/outOfBudget.ts). */
    'subscription-limit'?: Record<string, unknown> | null;
    /**
     * Backoff-retry state (status === 'retry'). `retry-attempt` is the number
     * of retries already consumed (1-based after the first failure);
     * `retry-until` is the ISO instant the queue auto-fires the next attempt.
     * Persisted so a scheduled retry survives a window reload.
     */
    'retry-attempt'?: number | null;
    'retry-until'?: string | null;
}

/** Reference to another prompt (string ID or external file ref). */
export type QueuePromptRef = string | { file: string; 'prompt-id'?: string };

/** A single prompt within a queue file. */
export interface QueuePromptYaml {
    id: string;
    name?: string;
    type: 'main' | 'followup' | 'preprompt' | 'gate' | 'decision';
    'prompt-text'?: string;
    'expanded-text'?: string;
    file?: string;
    template?: string;
    'answer-template'?: string;
    'repeat-count'?: number | string;
    'repeat-index'?: number;
    /** TODO ITERATION (`prefix*`): id of the quest todo the last dispatch took. */
    'repeat-todo-id'?: string;
    /** TODO ITERATION: the runner's open claim on that todo (see utils/queueTodoClaim.ts). */
    'todo-claim'?: { quest: string; todo: string; 'prior-status': string; 'claimed-at': string; released?: boolean };
    /** The claimed todo's chat variables as they were before its iteration (vscimpb174): put back at its end. */
    'todo-chat-restore'?: { run: string; values: Record<string, string> };
    'resolved-repeat-count'?: number;
    'repeat-prefix'?: string;
    'repeat-suffix'?: string;
    'template-repeat-count'?: number | string;
    'template-repeat-index'?: number;
    'llm-profile'?: string;
    'gate-ref'?: string;
    'pre-prompt-refs'?: QueuePromptRef[];
    'follow-up-refs'?: QueuePromptRef[];
    'gate-condition'?: string;
    'case-expression'?: string;
    'case-mapping'?: Array<{ value: string; 'prompt-ref': QueuePromptRef }>;
    metadata?: Record<string, unknown>;
    execution?: QueueExecutionState;
    // Multi-transport fields — multi_transport_prompt_queue_revised.md
    // §4.1 / §4.14.
    transport?: 'anthropic';
    'anthropic-profile-id'?: string;
    'anthropic-config-id'?: string;
    /**
     * The named session the item runs in (Agent SDK conversation, or the direct transport's history):
     * a name, or the spec `{name, basedOn, mode, profile}` it is created from when missing.
     */
    session?: string | { name: string; basedOn?: string; mode?: string; profile?: string };
    /** The older name of `session`; read, never written. */
    'agent-sdk-session'?: string;
    /** The role the item runs as (a folder of `_ai/roles/`; gsel3). */
    role?: string;
    /** The item's guideline choices: aspect → choice or `remove` (gsel4). */
    guidelines?: Record<string, string | string[]>;
    /** The process position the item belongs to: `{quest, state}` (src/services/processRunContext.ts). */
    'process-run'?: unknown;
    /** The process run of the quest the item belongs to (`default` for the quest's own position). */
    run?: string;
    /** The older key of a process-move marker's move (read only; written as `control`). */
    'process-move'?: unknown;
    /** A control item (src/utils/queueControlItems.ts): `{kind, …}`, a process move as `{kind: process-move, move}`. */
    control?: unknown;
    /** A `wait-time` control item: when it stops waiting (ISO). */
    'control-until'?: string;
    /** A `wait-user` control item: when its checkpoint opened (ISO). */
    'control-opened-at'?: string;
    /** A `barrier` control item: when its lane reached the barrier (ISO), kept over a reload and an interrupt. */
    'control-reached-at'?: string;
    /** A control item's requests to other windows it waits on, kept over a reload (vscimpb214). */
    'control-requests'?: Array<{ id: string; file: string; to: string; 'sent-at': number; reply?: { ok: boolean; window: string; quest?: string; at: string } }>;
    'control-report'?: Array<{ to: string; state: string; window?: string; at?: string }>;
    /** A process item: the work of a process step; its walk's todos send one what-changed prompt at its end (vscimpb97). */
    'process-item'?: boolean;
    /** The Status Page's *Send prompt after reload*: the window that queued it (vscimpb109). */
    'reload-prompt'?: { 'window-id': string };
    'answer-text'?: string;
    /** A chat send shown in the queue: where it came from and the window that ran it. */
    'chat-source'?: string;
    /** Where the prompt came from (09_cex9, utils/promptOrigin.ts). */
    'prompt-origin'?: Record<string, unknown>;
    /** The prompt process the item runs through (09_cex9). */
    'item-process'?: { process?: string; mode?: string };
    'chat-window-id'?: string;
    /** Queued with a queue button of the @CHAT panel: its subpanel (`anthropic`). */
    'from-chat-panel'?: string;
    /** The todos the item runs: a todo id, `<prefix>*`, or several separated by commas. */
    'todo-id-pattern'?: string;
    /** Who queued the item (utils/queuedBy.ts): `{quest, run, session?}`. */
    'queued-by'?: { quest: string; run: string; session?: string };
    /** The running item whose turn queued it (the queue-position rule). */
    'queued-by-item'?: string;
    /** A process item (utils/processItem.ts): `{id, todo, input?}`. */
    process?: unknown;
    // The work type pin, a chat Send's category, what the start did (05_cex3).
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the entry file's YAML keys
    'work-type'?: string; 'work-type-category'?: string; 'work-type-applied'?: string;
    /** The branches the item's unit works on (06_cex3, utils/branchPlan.ts `BranchWork`). */
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the entry file's YAML key
    'branch-work'?: unknown;
    /** The item's leases (06_cex5, services/queueLeases.ts `LeaseWork`). */
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the entry file's YAML key
    'lease-work'?: unknown;
    /** How a queued todo, group or walk's process was chosen (02b_rcy4). */
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the entry file's YAML key
    'process-choice'?: string;
    /** What a process item has done: status, prompts, levels, the answer in flight, loops, judge. */
    'process-progress'?: unknown;
    /** Why a process item is held: `{kind, text, since}`. */
    'process-hold'?: unknown;
    /** A step's child: `{item, position}`. */
    'process-child'?: unknown;
    /** A process's settings applied to the item's run while it runs: `{run, settings, applied, at}` (04_cex7). */
    'process-settings'?: unknown;
    /** A message (02_cex2): run in a process item's between-prompts slot. */
    message?: boolean;
    /** A message item's payload (07_cex2, utils/agentMessages.ts): kind, from, exchange, group, data, release, body. */
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the entry file's YAML key
    'agent-message'?: unknown;
    /** An item of the informed session `default@quest-keeper` (utils/keeperItems.ts). */
    'keeper-kind'?: string;
    /** A judge item: the process-move marker whose gate it decides (QueuedPrompt.gateJudge). */
    'gate-judge-marker'?: string;
    /** A walk's stage item: its kind and the todo (QueuedPrompt.walkStage). */
    'walk-stage'?: { kind: string; quest: string; todo: string };
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the entry file's YAML key
    'guideline-notes'?: string[];
    /** What a walk did of its stages (QueuedPrompt.walkStagesDone). */
    'walk-stages-done'?: { start?: boolean; end?: boolean; finished?: string[]; review?: boolean };
    /** The stages the walk item sent itself, with their answers (QueuedPrompt.walkStageRuns, walkstages1). */
    'walk-stage-runs'?: Array<Record<string, unknown>>;
    /** The stage of `walk-stage-runs` in flight (QueuedPrompt.walkStageActive). */
    'walk-stage-active'?: number;
    /** When the item first went out (ISO). */
    'started-at'?: string;
    /** What the item holds (utils/queueItemKind.ts). */
    'item-kind'?: string;
    /** A GROUP item's members checked and unchecked by hand (utils/groupItemSelection.ts). */
    /** The todos the item's walk claimed and sent, in order. */
    'walked-todos'?: string[];
    /** The ask tool call the item's turn waits in (services/openAskRecord.ts): tool, input, window-id, started-at. */
    'open-ask'?: Record<string, unknown>;
    'group-selection'?: { checked?: string[]; unchecked?: string[] };
    'pause-at-todo'?: string;
    /** A repeated item's main-prompt answer per repetition (the todo id or the repetition number). */
    'repetition-answers'?: Array<{ key: string; text: string; at: string; 'background-left'?: boolean }>;
    /** The main answer's turn ended with background work still running (a red answer). */
    'answer-background-left'?: boolean;
    /** Continuations a walk iteration of the item gets; overrides the queue's `walk-continuations`. */
    'walk-continuations'?: number;
    /** Why the item stopped as needs attention (a walk iteration still unfinished after its continuations). */
    'needs-attention'?: string;
    /** While the item is `todo-blocked`: the todo it is held at and what that waits for. */
    'blocked-on'?: string;
    /** While the item is `todo-blocked`: the id of the todo it is held at. */
    'blocked-todo'?: string;
    /** Held at its end with open members (groupopen1): the group, its groups, the open members with their reasons. */
    'group-open'?: { group: string; groups: string[]; members: Array<{ id: string; reason: string; detail?: string }>; since: string; attention?: string };
    /** The user accepted the open members (groupopen1). */
    'group-open-accepted'?: boolean;
    /** The hold switched the run's auto-send off: the queue switches it on again once the hold is over. */
    'hold-paused-run'?: boolean;
    /** Items were placed in front of the held item and the queue switched the run's auto-send on for them; held again after them, it goes off again. */
    'hold-lent-auto-send'?: boolean;
    /** Todos the user skipped on the held item (Continue): its walk passes them. */
    'skipped-todos'?: string[];
    /** Todos the user runs anyway on the held item: their blockers do not hold. */
    'ignore-block-todos'?: string[];
    /** The longest a turn of the item waits for its own background work, in minutes (0: no wait). */
    'background-wait-limit-minutes'?: number;
    /** While a turn waits for its background work: since, the limit and what still runs (utils/backgroundWait.ts). */
    'background-wait'?: unknown;
    /** What a turn of the sending item waits for in tomAi_waitFor (src/utils/waitFor.ts): reason, details, since, until. */
    'waiting-for'?: unknown;
    /** The messages the user wrote to the item's waiting turn (src/utils/itemWaitMessages.ts). */
    'wait-messages'?: unknown;
    /** Interrupt for continuation, soft (vscimpb112): the request, the held tool result. */
    'soft-interrupt'?: unknown;
    /** The conversation the item's current turn runs in (Agent SDK session id). */
    'turn-session-id'?: string;
    /** The resend after a hard interrupt or a lost turn carries the interrupted note. */
    'interrupt-note'?: boolean;
    /** A prompt of the item is in flight (pefix14): after a restart the item is resent, not started afresh. */
    'awaiting-answer'?: boolean;
    /** The item's turn was cut short by a restart or reload; its resend says so (pefix14). */
    'restart-resume'?: boolean;
    /** The conversation a soft interrupt held (direct API / Local LLM), for a restart. */
    'held-conversation-file'?: string;
}

/** File-level metadata block. Allows arbitrary additional properties. */
export interface QueueMetaYaml {
    id: string;
    name?: string;
    description?: string;
    'main-prompt'?: string;
    imports?: string[];
    quest?: string;
    status?: 'staged' | 'pending' | 'sending' | 'sent' | 'error' | 'waiting' | 'retry' | 'decision-needed' | 'todo-blocked' | 'interrupted' | 'chat' | 'chat-sent';
    /** "Pause after this": hold the queue once this item has finished. */
    'pause-after'?: boolean;
    /** "Send between iterations": sent after the running loop's current iteration (queueSendBetween.ts). */
    'send-between'?: boolean;
    /** "Let the next item go first": yields after its running iteration (queueYield.ts). */
    'yield-after-iteration'?: boolean;
    /** The user interrupted the item's wait (tomAi_waitFor): when it runs again, its last stage is sent again with a note. */
    'resume-after-wait'?: boolean;
    /** Sent again after a subscription limit: its next send resends its stopped stage with a note (rmcfollow9). */
    'resume-after-limit'?: boolean;
    /** The item's kind when not a plain prompt: `timed` (queued by a timed request). */
    type?: 'timed';
    /** On an item a timed request queued: the id of that timed request (TimerEngine). */
    // eslint-disable-next-line @typescript-eslint/naming-convention -- the entry file's YAML key
    'timed-entry-id'?: string;
    collapsed?: boolean;
    created?: string;
    updated?: string;
    /** Additional metadata attributes. */
    [key: string]: unknown;
}

/** Top-level queue.yaml document structure. */
export interface QueueFileYaml {
    meta: QueueMetaYaml;
    'prompt-queue': QueuePromptYaml[];
}

/** File info including parsed content and path metadata. */
export interface QueueEntryFile {
    /** Absolute file path. */
    filePath: string;
    /** File name only (no directory). */
    fileName: string;
    /** Entry ID derived from the filename (without suffix). */
    entryId: string;
    /** Parsed YAML document. */
    doc: QueueFileYaml;
}

// ============================================================================
// Folder Resolution
// ============================================================================

/**
 * Get the queue folder path. Uses:
 * 1. `tomAi.queueFolder` setting (absolute or workspace-relative)
 * 2. Fallback: `${wsRoot}/_ai/queue/`
 */
export function getQueueFolder(): string | undefined {
    const wsRoot = WsPaths.wsRoot;
    if (!wsRoot) return undefined;

    const configured = vscode.workspace.getConfiguration('tomAi').get<string>('queueFolder');
    if (configured && configured.trim()) {
        const trimmed = configured.trim();
        if (path.isAbsolute(trimmed)) return trimmed;
        return path.join(wsRoot, trimmed);
    }

    return WsPaths.ai('queue');
}

/**
 * Ensure the queue folder exists, creating it if needed.
 */
export function ensureQueueFolder(): string | undefined {
    const folder = getQueueFolder();
    if (!folder) return undefined;
    if (!fs.existsSync(folder)) {
        try {
            fs.mkdirSync(folder, { recursive: true });
            if (QUEUE_STORAGE_DEBUG) debugLog(`[QueueStorage] Created queue folder: ${folder}`, 'INFO', 'queueStorage');
        } catch (err) {
            debugLog(`[QueueStorage] Failed to create queue folder: ${err}`, 'ERROR', 'queueStorage');
            return undefined;
        }
    }
    return folder;
}

// ============================================================================
// Queue Settings Persistence
// ============================================================================

/** Queue-level settings persisted to disk. */
export interface QueueReloadAfterReloadSetting {
    enabled?: boolean;
    prompt?: string;
}

const QUEUE_SCOPE_WORKSPACE = '__workspace__';

export interface QueueSettings {
    /**
     * The queue settings of each process run (utils/runQueueSettings.ts), keyed
     * like the top-level keys below. Those top-level keys (also the file's old
     * shape) are the start values of a run without settings of its own and the
     * `default` run's when it has no entry; only Make default writes them
     * (PromptQueueManager.setDefaultQueueSettings).
     */
    runs?: Record<string, Record<string, unknown>>;
    /**
     * The run settings of each quest (utils/runQueueSettings.ts RUNS_BY_QUEST_KEY): `<quest>` → `<run>` → keys like
     * `runs:`. A quest without an entry reads the old shared `runs:` above; a window writes only its own quest's
     * runs, and only those it changed.
     */
    'runs-by-quest'?: Record<string, Record<string, unknown>>;
    /** Old shape (Queue per run is always on now); ignored. */
    'queue-per-run'?: boolean;
    /** Old shape (a paused run is one whose auto-send is off); ignored. */
    'held-runs'?: string[];
    'auto-send-enabled'?: boolean;
    'auto-start-enabled'?: boolean;
    'auto-pause-enabled'?: boolean;
    'auto-continue-enabled'?: boolean;
    /** A run paused by a hold (a blocked todo, an open decision) goes on by itself once the hold is over (default true). */
    'auto-resume-held'?: boolean;
    /** Continuations a walk iteration gets while its todo is not completed (utils/walkCompletionCheck.ts; default 2). */
    'walk-continuations'?: number;
    'reload-prompt-by-scope'?: Record<string, QueueReloadAfterReloadSetting>;
    'default-anthropic-profile-id'?: string;
    'default-anthropic-config-id'?: string;
    /** The queue-level default Agent SDK session. */
    'default-agent-sdk-session'?: string;
    /** Queue-level default message-wrapping template (a userMessageTemplate id). */
    'default-message-template-id'?: string;
}

export function getQueueSettingsScopeKey(questId?: string): string {
    const quest = (questId || '').trim();
    return quest ? `quest:${quest}` : QUEUE_SCOPE_WORKSPACE;
}

export function getQueueReloadAfterReloadSetting(
    settings: QueueSettings | undefined,
    questId?: string,
): QueueReloadAfterReloadSetting {
    const byScope = settings?.['reload-prompt-by-scope'];
    if (!byScope || typeof byScope !== 'object') {
        return {};
    }

    const direct = byScope[getQueueSettingsScopeKey(questId)];
    if (direct && typeof direct === 'object') {
        return {
            enabled: direct.enabled === true,
            prompt: typeof direct.prompt === 'string' ? direct.prompt : '',
        };
    }

    // Quest-specific settings fall back to workspace-level defaults.
    if (questId) {
        const fallback = byScope[QUEUE_SCOPE_WORKSPACE];
        if (fallback && typeof fallback === 'object') {
            return {
                enabled: fallback.enabled === true,
                prompt: typeof fallback.prompt === 'string' ? fallback.prompt : '',
            };
        }
    }

    return {};
}

export function setQueueReloadAfterReloadSetting(
    settings: QueueSettings,
    questId: string | undefined,
    value: QueueReloadAfterReloadSetting,
): QueueSettings {
    const byScope = {
        ...(settings['reload-prompt-by-scope'] || {}),
    };

    byScope[getQueueSettingsScopeKey(questId)] = {
        enabled: value.enabled === true,
        prompt: typeof value.prompt === 'string' ? value.prompt : '',
    };

    return {
        ...settings,
        'reload-prompt-by-scope': byScope,
    };
}

/**
 * Read queue settings from the settings file.
 * Returns undefined if file doesn't exist or can't be parsed.
 */
export function readQueueSettings(): QueueSettings | undefined {
    try {
        const folder = getQueueFolder();
        if (!folder) return undefined;
        const settingsPath = path.join(folder, QUEUE_SETTINGS_FILE);
        if (!fs.existsSync(settingsPath)) return undefined;
        const content = fs.readFileSync(settingsPath, 'utf8');
        const yaml = requireYaml();
        const raw = yaml.parse(content);
        // Why: a YAML list is an object too; only a mapping is settings.
        if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
        return raw as QueueSettings;
    } catch (err) {
        debugLog(`[QueueStorage] Failed to read queue settings: ${err}`, 'ERROR', 'queueStorage');
        return undefined;
    }
}

/**
 * Write queue settings to the settings file.
 */
export function writeQueueSettings(settings: QueueSettings): boolean {
    try {
        const folder = ensureQueueFolder();
        if (!folder) return false;
        const settingsPath = path.join(folder, QUEUE_SETTINGS_FILE);
        const yaml = requireYaml();
        const existing = readQueueSettings() || {};
        const merged: QueueSettings = {
            ...existing,
            ...settings,
        };
        const content = yaml.stringify(merged, { lineWidth: 120 });
        // Every window of the machine reads this folder: a reader sees the old file or the new one, never half of it.
        writeFileAtomic(settingsPath, content);
        if (QUEUE_STORAGE_DEBUG) debugLog(`[QueueStorage] Wrote queue settings`, 'INFO', 'queueStorage');
        return true;
    } catch (err) {
        debugLog(`[QueueStorage] Failed to write queue settings: ${err}`, 'ERROR', 'queueStorage');
        return false;
    }
}

// ============================================================================
// File Naming
// ============================================================================

/**
 * Generate a queue entry filename.
 * Format: `<hostname>_<workspace>_<YYMMDD_HHMMSS>[-<token>]_<quest>.<type>.entry.queue.yaml`
 *
 * `uniqueToken` disambiguates entries created within the same clock second
 * (the timestamp is second-resolution). Pass a per-item token — e.g. a slice
 * of the item id — when enqueuing in a loop, or same-second entries collide on
 * filename and overwrite each other on disk.
 */
export function generateEntryFileName(
    quest?: string,
    type?: string,
    timestamp?: Date,
    uniqueToken?: string,
): string {
    return buildQueueEntryFileName({
        hostname: os.hostname(),
        workspaceName: getWorkspaceName(),
        timestamp: timestamp || new Date(),
        quest: quest || 'default',
        type: type || 'prompt',
        entrySuffix: ENTRY_SUFFIX,
        uniqueToken,
    });
}

/**
 * Extract entry ID from a filename (strip suffix).
 */
export function entryIdFromFileName(fileName: string): string {
    if (fileName.endsWith(ENTRY_SUFFIX)) {
        return fileName.slice(0, -ENTRY_SUFFIX.length);
    }
    return fileName;
}

// ============================================================================
// Entry CRUD
// ============================================================================

/**
 * Write a queue entry to disk.
 *
 * @param entryId Entry ID (used as base filename)
 * @param doc The queue file document
 * @param fileName Optional specific filename to use
 * @returns The absolute file path written, or undefined on failure
 */
export function writeEntry(
    entryId: string,
    doc: QueueFileYaml,
    fileName?: string,
): string | undefined {
    try {
        const folder = ensureQueueFolder();
        if (!folder) return undefined;

        const fname = fileName || (entryId + ENTRY_SUFFIX);
        const filePath = path.join(folder, fname);

        doc.meta.updated = new Date().toISOString();
        if (!doc.meta.created) doc.meta.created = doc.meta.updated;

        const yaml = requireYaml();
        const schemaLine = `# yaml-language-server: $schema=${SCHEMA_REL}\n`;
        const content = schemaLine + yaml.stringify(doc, { lineWidth: 120 });

        writeFileAtomic(filePath, content);
        if (QUEUE_STORAGE_DEBUG) debugLog(`[QueueStorage] Wrote entry: ${fname}`, 'INFO', 'queueStorage');
        return filePath;
    } catch (err) {
        debugLog(`[QueueStorage] writeEntry error: ${err}`, 'ERROR', 'queueStorage');
        return undefined;
    }
}

/**
 * Read a single queue entry from disk.
 * Only accepts new format (meta + prompt-queue). Old format files are ignored.
 */
export function readEntry(filePath: string): QueueEntryFile | undefined {
    try {
        if (!fs.existsSync(filePath)) return undefined;
        const content = fs.readFileSync(filePath, 'utf-8');
        const yaml = requireYaml();
        const raw = yaml.parse(content);
        if (!raw || !isQueueFileYaml(raw)) return undefined;

        const fileName = path.basename(filePath);
        const entryId = entryIdFromFileName(fileName);
        const doc: QueueFileYaml = raw;

        return { filePath, fileName, entryId, doc };
    } catch (err) {
        debugLog(`[QueueStorage] readEntry error for ${filePath}: ${err}`, 'ERROR', 'queueStorage');
        return undefined;
    }
}

/**
 * Read all queue entries from the queue folder.
 * Sorted by filename (timestamp-based, oldest first).
 */
/** The entry file names of this host and workspace (what readAllEntries reads), sorted. */
function entryFileNames(folder: string): string[] {
    const hostPrefix = `${sanitizeHostnameForFile(os.hostname())}_`;
    const wsName = getWorkspaceName().replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase();
    const fullPrefix = `${hostPrefix}${wsName}_`;
    return fs
        .readdirSync(folder)
        .filter(f => f.endsWith(ENTRY_SUFFIX) && f.startsWith(fullPrefix))
        .sort();
}

/** How many entry files of this host and workspace there are — a directory listing, nothing parsed. */
export function countEntryFiles(): number {
    try {
        const folder = getQueueFolder();
        if (!folder || !fs.existsSync(folder)) { return 0; }
        return entryFileNames(folder).length;
    } catch {
        return 0;
    }
}

export function readAllEntries(): QueueEntryFile[] {
    try {
        const folder = getQueueFolder();
        if (!folder || !fs.existsSync(folder)) return [];

        const entries: QueueEntryFile[] = [];
        const files = entryFileNames(folder);

        for (const fileName of files) {
            const entry = readEntry(path.join(folder, fileName));
            if (entry) entries.push(entry);
        }

        if (QUEUE_STORAGE_DEBUG) debugLog(`[QueueStorage] readAllEntries: found ${entries.length} entries`, 'INFO', 'queueStorage');
        return entries;
    } catch (err) {
        debugLog(`[QueueStorage] readAllEntries error: ${err}`, 'ERROR', 'queueStorage');
        return [];
    }
}

/**
 * Delete a queue entry file from disk.
 */
export function deleteEntry(entryId: string): boolean {
    try {
        const folder = getQueueFolder();
        if (!folder) return false;

        // Try exact match first
        const exactPath = path.join(folder, entryId + ENTRY_SUFFIX);
        if (fs.existsSync(exactPath)) {
            fs.unlinkSync(exactPath);
            if (QUEUE_STORAGE_DEBUG) debugLog(`[QueueStorage] Deleted entry: ${entryId}`, 'INFO', 'queueStorage');
            return true;
        }

        // Search by entryId prefix
        const files = fs.readdirSync(folder).filter(f => f.endsWith(ENTRY_SUFFIX));
        for (const f of files) {
            if (entryIdFromFileName(f) === entryId) {
                fs.unlinkSync(path.join(folder, f));
                if (QUEUE_STORAGE_DEBUG) debugLog(`[QueueStorage] Deleted entry by scan: ${f}`, 'INFO', 'queueStorage');
                return true;
            }
        }

        return false;
    } catch (err) {
        debugLog(`[QueueStorage] deleteEntry error: ${err}`, 'ERROR', 'queueStorage');
        return false;
    }
}

/**
 * Find an entry file by its entryId.
 */
export function findEntryById(entryId: string): QueueEntryFile | undefined {
    const folder = getQueueFolder();
    if (!folder || !fs.existsSync(folder)) return undefined;
    // `entryId` is a file-name stem or, from the queue editor, the item's id
    // (its file's meta.id): findEntryFileForId accepts both.
    const fileName = findEntryFileForId(
        fs.readdirSync(folder),
        entryId,
        ENTRY_SUFFIX,
        (f) => readEntry(path.join(folder, f))?.doc?.meta?.id,
    );
    return fileName ? readEntry(path.join(folder, fileName)) : undefined;
}

/**
 * Trim old sent entries to keep disk usage bounded.
 */
export function trimSentEntries(): void {
    try {
        const entries = readAllEntries();
        // Finished chat sends (chat-sent) are sent history too.
        const sent = entries.filter(e => e.doc.meta.status === 'sent' || e.doc.meta.status === 'chat-sent');

        if (sent.length <= MAX_SENT_ON_DISK) return;

        // Remove oldest sent entries
        const toRemove = sent.slice(0, sent.length - MAX_SENT_ON_DISK);
        for (const entry of toRemove) {
            try {
                fs.unlinkSync(entry.filePath);
                if (QUEUE_STORAGE_DEBUG) debugLog(`[QueueStorage] Trimmed sent entry: ${entry.fileName}`, 'INFO', 'queueStorage');
            } catch { /* ignore */ }
        }

        // Check total count
        const remaining = readAllEntries();
        if (remaining.length > MAX_TOTAL_ON_DISK) {
            const sentRemaining = remaining.filter(e => e.doc.meta.status === 'sent' || e.doc.meta.status === 'chat-sent');
            const excess = remaining.length - MAX_TOTAL_ON_DISK;
            const removable = sentRemaining.slice(0, Math.min(excess, sentRemaining.length));
            for (const entry of removable) {
                try { fs.unlinkSync(entry.filePath); } catch { /* ignore */ }
            }
        }
    } catch (err) {
        debugLog(`[QueueStorage] trimSentEntries error: ${err}`, 'ERROR', 'queueStorage');
    }
}

// ============================================================================
// File Watcher
// ============================================================================

let _entryWatcher: vscode.FileSystemWatcher | undefined;
let _inboxWatcher: vscode.FileSystemWatcher | undefined;
const _changeListeners: Array<() => void> = [];
const _inboxListeners: Array<() => void> = [];

/**
 * Start watching the queue folder for changes.
 * Fires listeners when entries are created, changed, or deleted.
 */
export function startWatching(): void {
    if (_entryWatcher) return;

    const folder = getQueueFolder();
    if (!folder) return;

    const hostPrefix = `${sanitizeHostnameForFile(os.hostname())}_`;
    const wsName = getWorkspaceName().replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase();
    const fullPrefix = `${hostPrefix}${wsName}_`;
    const pattern = new vscode.RelativePattern(folder, `${fullPrefix}*${ENTRY_SUFFIX}`);
    _entryWatcher = vscode.workspace.createFileSystemWatcher(pattern);

    const notify = (): void => {
        for (const listener of _changeListeners) {
            try { listener(); } catch { /* swallow */ }
        }
    };

    _entryWatcher.onDidCreate(notify);
    _entryWatcher.onDidChange(notify);
    _entryWatcher.onDidDelete(notify);

    // Items other quests' windows send to this workspace (src/utils/questInbox.ts):
    // only a new inbox file matters; a claim renames it away.
    _inboxWatcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, `${fullPrefix}*${INBOX_SUFFIX}`));
    _inboxWatcher.onDidCreate(() => {
        for (const listener of _inboxListeners) {
            try { listener(); } catch { /* swallow */ }
        }
    });

    if (QUEUE_STORAGE_DEBUG) debugLog(`[QueueStorage] Started watching: ${folder}`, 'INFO', 'queueStorage');
}

/**
 * Stop watching the queue folder.
 */
export function stopWatching(): void {
    _inboxWatcher?.dispose();
    _inboxWatcher = undefined;
    if (_entryWatcher) {
        _entryWatcher.dispose();
        _entryWatcher = undefined;
        if (QUEUE_STORAGE_DEBUG) debugLog('[QueueStorage] Stopped watching', 'INFO', 'queueStorage');
    }
}

/**
 * Register a listener for queue file changes.
 * Returns a disposable to unregister.
 */
export function onQueueChanged(listener: () => void): vscode.Disposable {
    _changeListeners.push(listener);
    return new vscode.Disposable(() => {
        const idx = _changeListeners.indexOf(listener);
        if (idx >= 0) _changeListeners.splice(idx, 1);
    });
}

/** Register a listener for new inbox files of this workspace (tomAi_sendItemToQuest). */
export function onInboxChanged(listener: () => void): vscode.Disposable {
    _inboxListeners.push(listener);
    return new vscode.Disposable(() => {
        const idx = _inboxListeners.indexOf(listener);
        if (idx >= 0) _inboxListeners.splice(idx, 1);
    });
}

// ============================================================================
// Helpers
// ============================================================================

/** Type guard: check if a parsed YAML object matches the queue.yaml schema. */
function isQueueFileYaml(data: unknown): data is QueueFileYaml {
    return !!data && typeof data === 'object' && 'meta' in data && 'prompt-queue' in data;
}

/** Generate a unique ID. */
export function generateId(): string {
    return 'e-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

// ============================================================================
// YAML import helper
// ============================================================================

let _yamlModule: typeof import('yaml') | undefined;

function requireYaml(): typeof import('yaml') {
    if (!_yamlModule) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        _yamlModule = require('yaml');
    }
    return _yamlModule!;
}
