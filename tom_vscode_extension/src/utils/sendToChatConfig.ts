/**
 * Send-To-Chat Configuration Module
 *
 * This module is intentionally isolated from variableResolver.ts to avoid
 * circular dependencies. Both handler_shared.ts and variableResolver.ts
 * can safely import from this module.
 *
 * For path resolution, this module uses simple home directory expansion
 * rather than the full variable resolver.
 */

import { layoutWorkspaceFolder } from './workspaceLayout';
import { EXPLAIN_TODO_USER_MESSAGE_TEMPLATE_ID as EXPLAIN_TODO_ID, explainTodoTemplateEntry } from './explainTodoTemplate';
import { ASK_TOOLS_PARAGRAPH, ensureSeededUserMessageTemplates } from './userMessageTemplateSeeds';
import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { WsPaths } from './workspacePaths';
import { TomAiConfiguration } from './tomAiConfiguration';
import { logConfigAccess } from './toolLog';
import { asMcpToolsMode, type McpToolsMode } from './mcpToolsMode';
import type { AssistPromptsSection } from './assistPrompts';

// ============================================================================
// Configuration Interface
// ============================================================================

/** The push kinds of the remote control (one switch each in `remoteControl.push.events`). */
export type RemotePushKind =
    | 'question' | 'mdBrowser' | 'processDecision' | 'decisionTodo' | 'attention' | 'failed' | 'checkpoint'
    | 'queueHeld' | 'answer' | 'message' | 'runFinished';

/** The section `remoteControl` as the user-global file stores it (every key optional; the defaults are compiled). */
export interface RemoteControlConfig {
    /** On or off; written by Start and Stop. */
    enabled?: boolean;
    /** With `enabled` on: whether the master starts the server when its window starts or reloads. */
    startOnStartup?: boolean;
    /** The quest whose window serves. */
    masterQuest?: string;
    /** 1024–65534; port + 1 serves the certificate authority over plain HTTP. */
    port?: number;
    /** Listeners on the local network addresses (the VPN addresses are served either way). */
    localNetwork?: boolean;
    /** Which interface addresses count as the local network (CIDR ranges). */
    lanRanges?: string[];
    /** Which interface addresses count as the fleet VPN (CIDR ranges). */
    vpnRanges?: string[];
    push?: {
        enabled?: boolean;
        /** Push kind → on; a kind left out takes its default. */
        events?: Partial<Record<RemotePushKind, boolean>>;
        /** The contact address Apple's push service requires in each push. */
        contact?: string;
    };
}

/** The remote control's settings resolved against the defaults (utils/remoteControlSettings.ts). */
export interface ResolvedRemoteControlSettings {
    enabled: boolean;
    startOnStartup: boolean;
    masterQuest?: string;
    port: number;
    localNetwork: boolean;
    lanRanges: string[];
    vpnRanges: string[];
    push: { enabled: boolean; events: Record<RemotePushKind, boolean>; contact?: string };
}

export interface SendToChatConfig {
    /**
     * The standalone MCP server's settings that hold for every quest (the rest of `mcpServer` is each quest's,
     * `extension_config.<quest>.yaml`): `keylessNetworks`, the networks (CIDR ranges) a client without the API key is
     * served from besides this machine; none by default. A quest's own `mcpServer.keylessNetworks` replaces it.
     */
    mcpServer?: { keylessNetworks?: string[] };
    localLlm: {
        configurations?: Array<{
            id: string;
            name: string;
            ollamaUrl?: string;
            /** Backend protocol; defaults to `'ollama'`. Set to `'openai'` for vLLM, LM Studio, llama.cpp, etc. */
            apiStyle?: 'ollama' | 'openai';
            model?: string;
            temperature?: number;
            stripThinkingTags?: boolean;
            trailMaximumTokens?: number;
            removePromptTemplateFromTrail?: boolean;
            trailSummarizationTemperature?: number;
            trailSummarizationPrompt?: string;
            answerFolder?: string;
            logFolder?: string;
            historyMode?: string;
            enabledTools?: string[];
            isDefault?: boolean;
            keepAlive?: string;
            /** Name of the env var holding the bearer API key (OpenAI-compatible auth). */
            apiKeyEnv?: string;
            /** Max tool-call rounds when driving an Anthropic profile. Default 10. */
            maxRounds?: number;
            /** Max response tokens (`maxTokens` on the synthesised AnthropicConfiguration). Default 8192. */
            maxTokens?: number;
            /** Master switch: when `false`, no `tools` array is sent (required for vLLM without tool-call parser). Default `true`. */
            toolsEnabled?: boolean;
            /** Per-configuration override for `compaction.historyMaxChars` (chars). */
            historyMaxChars?: number;
            /** Per-configuration override for `compaction.memoryMaxChars` (chars). */
            memoryMaxChars?: number;
            /** Per-configuration override for `compaction.rawTurnsKept` (raw turn-pair count). */
            rawTurnsKept?: number;
            /** Per-configuration override for `compaction.toolTrailMaxResultChars`. */
            toolTrailMaxResultChars?: number;
            /** Per-configuration override for `compaction.toolTrailKeepRounds`. */
            toolTrailKeepRounds?: number;
            /** Per-configuration override for `compaction.maxHistoryTokens` token safety cap. */
            maxHistoryTokens?: number;
        }>;
    };
    /**
     * Only `telegram` is left of the AI Conversation section (the panel was
     * removed): the shared Telegram settings, read as the seed for a quest's
     * own Telegram configuration.
     */
    aiConversation?: {
        telegram?: {
            autostart?: boolean;
        };
    };
    /**
     * The order of the editors' file-based lists (reusable prompts, group
     * prompts, roles, role types, processes), per list key:
     * the ids in the order the Up / Down buttons gave them
     * (utils/listOrder.ts, services/editorListOrder.ts).
     */
    editorListOrder?: Record<string, string[]>;
    /**
     * The quest keeper's what-changed prompts (services/whatChanged.ts): the
     * master switch and one per trigger. Workspace level here, quest level in
     * `extension_config.<quest>.yaml` (the quest winning); the Prompt Queue
     * panel's toggle is the quest's `enabled`.
     */
    /**
     * The quest keeper's heartbeat (services/questKeeperHeartbeat.ts): its
     * prompt template — `${quest}`, `${heartbeatSessions}` (the session live
     * trails written since the last heartbeat); the status check is appended.
     * Unset: the built-in template. `natureCheckDays` (aog6, services/heartbeatNatureCheck.ts): every how many days a
     * heartbeat runs `buildkit :check --rule natures.declared` over the quest's repositories; default 7, 0 turns it off.
     */
    questKeeperHeartbeat?: { prompt?: string; natureCheckDays?: number };
    /**
     * Blocked todos (verblock1, services/versionBlockCheck.ts): how often, in minutes, each window checks the
     * `blocked_until` conditions of its quests' blocked todos against pub.dev and releases what is met. Default 15;
     * 0 switches the automatic check off (Check now still runs).
     */
    todoBlocking?: { versionCheckMinutes?: number };
    /**
     * The reload round (reloadready1, services/reloadRound.ts): a running prompt that has not parked this many minutes
     * after it was told to is marked *still working* in the banner. Default 10.
     */
    reloadRound?: { stillWorkingMinutes?: number };
    /**
     * The workspace default of the lease switch (06_cex5, utils/leasePolicy.ts): applies to a quest whose
     * extension_config.<quest>.yaml says nothing; a run's `leases` queue setting and a running process's setting win.
     * Unset: off (the queue checks and waits, claims nothing).
     */
    leases?: {
        enabled?: boolean;
        /** How long a group walk's members wait for their leases (rmcfollow21); defaults 300, 15 and 60 seconds. */
        memberWait?: { firstSeconds?: number; nextSeconds?: number; retrySeconds?: number };
    };
    /**
     * Agent collaboration (07_cex2, services/agentMessageDelivery.ts): the supervisor's reminder of the exchanges
     * still unanswered after their delivery was handled, every `reminderMinutes` after the last reminder was handled.
     * Unset: 2; 0: no reminders.
     */
    collab?: { reminderMinutes?: number; deputyPatienceMinutes?: number };
    /**
     * The release master: `dependencyAskNightMinutes` (services/dependencyProposals.ts): in night mode, how long the
     * question about a proposal of the dependency update waits for an answer before it is written into the
     * specification or the todo; attended, the question waits for the answer. Workspace level here, quest level in
     * `extension_config.<quest>.yaml`. Unset: 45; 0: written at once.
     */
    releaseMaster?: { dependencyAskNightMinutes?: number };
    /**
     * The remote control (utils/remoteControlSettings.ts): read from the user-global layer only, so every window of
     * the machine agrees on the master; a key set in another layer is ignored and named under Configuration Errors.
     */
    remoteControl?: RemoteControlConfig;
    /**
     * The workspace level of the deputy setting (07_cex4, utils/deputySetting.ts): who answers an agent's ask of a
     * queued process when the user does not. Unset: wait for the user.
     */
    deputy?: { who?: string; afterMinutes?: number };
    questKeeperNotifications?: {
        /** All of them. Default on. */
        enabled?: boolean;
        /** A todo completed. Default on. */
        finishedTodo?: boolean;
        /** A group todo completed. Default off. */
        finishedGroup?: boolean;
        /** The release todo's process completed a phase. Default on. */
        releasePhaseFinished?: boolean;
        /** The release step tagged the version. Default on. */
        releaseTagged?: boolean;
        /** A merge into a followed branch. Default off. */
        merge?: boolean;
    };
    todoPanel?: {
        /**
         * The text of a todo's done notification when it has no
         * `notify_prompt` (src/utils/todoDoneNotification.ts): sent when the
         * todo panel that queued it had its Done notification box on, or with
         * on_done `notify` (to the filed-by quest and run). Unset: none.
         */
        doneNotificationTemplate?: string;
        /**
         * The local time (`HH:MM`) on a todo's `due` date when its one due
         * reminder goes out (src/services/todoDueReminders.ts); a later check
         * sends it at its first tick after. Unset: 09:00.
         */
        dueReminderTime?: string;
        /**
         * The longest wait, in minutes, between two todo checks of a quest window (remindrun1,
         * managers/timerEngine.ts): the check runs when the next todo acts and at the latest after this long (a
         * safety net for a change no watcher saw). Unset: 60; at least 1.
         */
        todoCheckMaxWaitMinutes?: number;
    };
    trail?: {
        /** The raw trail. */
        raw?: {
            /** The raw trail files kept per folder before the oldest are deleted (default 1000; utils/rawTrailLimit.ts). */
            maxRawFiles?: number;
            [key: string]: unknown;
        };
        /** The compact trail: the host trail `history/trail.<host>.md` (services/hostTrail.ts). */
        compact?: {
            /** The prompt / answer turns the host trail keeps (default 2000; only turns a history covers are dropped; utils/compactTrailTrim.ts). */
            maxEntries?: number;
        };
        /** Stored tool results older than this many days are pruned after each send (default 30; 0: no age limit). */
        toolResultsMaxAgeDays?: number;
        /** At most this many stored tool results per session, the newest (default 1000; 0: no count limit). */
        toolResultsMaxPerSession?: number;
    };

    /**
     * Anthropic SDK integration (see anthropic_sdk_integration.md §14).
     * Partial schema — configurations/profiles/userMessageTemplates go
     * through the Global Template Editor (§7.2).
     */
    anthropic?: {
        apiKeyEnvVar?: string;
        /**
         * The time limit of a chat send (the ANTHROPIC/LLM panel's Send, Send to Anthropic/LLM, a todo's Send and
         * Guide me, Telegram), in minutes of working time: the time it waits for the user (a question, an approval)
         * does not count. 0: no limit. Default 240 (src/handlers/chatQueueTracking.ts).
         */
        chatSendTimeoutMinutes?: number;
        /**
         * The processes the extension starts for agents (the Agent SDK's CLI, tomAi_runCommand and
         * tomAi_runCommandStream) start with the login shell's PATH and the variables it adds laid over the window's
         * environment, as VS Code's terminals have them (utils/loginShellEnv.ts). Default true; false: the window's.
         */
        loginShellEnvironment?: boolean;
        /**
         * Prices of the direct-API models, USD per million tokens, for the cost
         * in the live trail's usage block and the Status Page's totals. A model
         * matches its exact entry, else the longest entry its id starts with;
         * cache prices default to 0.1x / 1.25x the input price
         * (src/utils/usageCost.ts). A model without an entry shows no cost.
         */
        modelPrices?: Array<{
            model: string;
            inputPerMTok: number;
            outputPerMTok: number;
            cacheReadPerMTok?: number;
            cacheWritePerMTok?: number;
        }>;
        /**
         * The reminder the direct transport appends after each round's tool
         * results, asking for independent tool calls in the same turn
         * (src/utils/parallelToolCalls.ts). Unset: the built-in text; '' : no
         * reminder.
         */
        parallelToolCallsReminder?: string;
        configurations?: Array<{
            id: string;
            name: string;
            model: string;
            maxTokens?: number;
            temperature?: number;
            memoryToolsEnabled?: boolean;
            historyMode?: string;
            maxHistoryTokens?: number;
            maxRounds?: number;
            memoryExtractionTemplateId?: string;
            promptCachingEnabled?: boolean;
            /** Backend selector — anthropic_sdk_integration.md §18 and
             *  multi_transport_prompt_queue_revised.md §4.2. */
            transport?: 'direct' | 'agentSdk' | 'vscodeLm';
            /** Agent SDK options; applies when transport === 'agentSdk'. */
            agentSdk?: {
                permissionMode?: 'default' | 'acceptEdits' | 'plan' | 'bypassPermissions';
                settingSources?: Array<'user' | 'project' | 'local'>;
                maxTurns?: number;
            };
            /**
             * VS Code LM options; applies when `transport === 'vscodeLm'`.
             * Model identity is pinned at configure-time (the user picks a
             * model from the list `vscode.lm.selectChatModels()` returns),
             * so sends don't need to re-enumerate providers. See
             * multi_transport_prompt_queue_revised.md §4.2.
             */
            vscodeLm?: {
                vendor: string;        // e.g. 'copilot'
                family: string;        // e.g. 'gpt-4o' or 'claude-sonnet-4.5'
                modelId: string;       // exact id picked at configure-time
            };
            /**
             * Per-configuration override for `compaction.disabled`.
             *   undefined / 'default' — use the global checkbox.
             *   'on'  — force compaction ON (ignore global).
             *   'off' — force compaction OFF (ignore global).
             */
            compactionOverride?: 'default' | 'on' | 'off';
            /** Per-configuration override for `compaction.historyMaxChars` (chars). */
            historyMaxChars?: number;
            /** Per-configuration override for `compaction.memoryMaxChars` (chars). */
            memoryMaxChars?: number;
            /** Per-configuration override for `compaction.rawTurnsKept` (raw turn-pair count). */
            rawTurnsKept?: number;
            /** Per-configuration override for `compaction.toolTrailMaxResultChars`. */
            toolTrailMaxResultChars?: number;
            /** Per-configuration override for `compaction.toolTrailKeepRounds`. */
            toolTrailKeepRounds?: number;
            /** Per-configuration override for `compaction.toolTrailCollapseRounds` (direct API with caching). */
            toolTrailCollapseRounds?: number;
            /** Per-configuration override for `compaction.toolTrailCollapseChars` (direct API with caching). */
            toolTrailCollapseChars?: number;
            isDefault?: boolean;
        }>;
        /**
         * The default profile (profkind1): the quest default in the quest's layer, else the workspace's; a prompt runs
         * with it unless its stage, item, pinned session or run names one. Unset or unknown: the profile marked
         * `isDefault`.
         */
        defaultProfileId?: string;
        profiles?: Array<{
            id: string;
            name: string;
            description?: string;
            systemPrompt: string;
            /**
             * Profile-level wrapper applied after `userMessageTemplate`
             * has expanded. Must include `${wrappedPrompt}`. Intended
             * for "system-like" context injection kept at the user-
             * prompt layer for prompt-caching friendliness.
             */
            userPromptWrapper?: string;
            configurationId?: string;
            toolsEnabled?: boolean;
            enabledTools?: string[];
            /** Tools added to the core set, always sent in full (src/utils/toolSelection.ts). */
            coreTools?: string[];
            /** Direct transport: false sends every tool in full instead of deferring the non-core ones (default true). */
            toolSearch?: boolean;
            maxRounds?: number;
            historyMode?: string | null;
            /**
             * The longest a queue turn waits for its own background work (Agent SDK background
             * tasks; direct API / Local LLM command streams), in minutes; 0 = no wait. Default 360.
             * A queue item's own limit wins (src/utils/backgroundWait.ts).
             */
            backgroundWaitLimitMinutes?: number;
            /** 'adaptive' | 'off'; absent = the model's default (src/utils/thinkingAndEffort.ts). */
            thinking?: 'adaptive' | 'off';
            /** `output_config.effort`; absent = the model's default. */
            effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
            /** Thinking budget for models without adaptive thinking (Haiku 4.5 and older). */
            legacyThinkingBudgetTokens?: number;
            promptCachingEnabled?: boolean;
            /** 'always' asks before every write tool, 'acceptEdits' lets the file edits through, 'never' asks nothing (CC-9). */
            toolApprovalMode?: 'always' | 'acceptEdits' | 'never';
            useBuiltInTools?: boolean;
            /** Agent SDK: the system prompt replaces Claude Code's ('replace', the default) or is appended to it (CC-15). */
            systemPromptMode?: 'replace' | 'append';
            /** Agent SDK: the setting sources the SDK loads; set, they win over the configuration's agentSdk.settingSources. */
            settingSources?: Array<'user' | 'project' | 'local'>;
            /** When true, auto-append `${memory}` to the resolved system prompt. */
            autoInjectMemory?: boolean;
            /**
             * Agent SDK only — when the agent invokes the built-in
             * `AskUserQuestion` tool, show a VS Code QuickPick per question
             * and feed the user's selections back to the model. Default
             * false: the questions are answered with the autonomous fallback
             * template instead. Requires `useBuiltInTools` and a non-`never`
             * `toolApprovalMode`. See `anthropic.interactiveQuestionsTemplates`.
             */
            allowInteractiveQuestions?: boolean;
            /** Selected fallback template id (from `anthropic.interactiveQuestionsTemplates`). Empty = built-in default. */
            interactiveQuestionsTemplateId?: string;
            /** Out of credit on this profile: continue on `fallbackProfileId`, by itself when `autoSwitch` (src/utils/outOfBudget.ts). */
            outOfBudget?: { fallbackProfileId?: string; autoSwitch?: boolean };
            isDefault?: boolean;
        }>;
        userMessageTemplates?: Array<{
            id: string;
            name: string;
            description?: string;
            template: string;
            isDefault?: boolean;
        }>;
        /**
         * The templates the todo detail's Send / Queue (and Guide me) buttons
         * use (src/utils/todoButtonTemplates.ts): ids of `userMessageTemplates`,
         * one for user-action todos, one for the others. Unset: Guide me through
         * a user action / Execute TODO.
         */
        todoButtonTemplates?: { userAction?: string; other?: string };
        /** Memory subsystem cross-config defaults (anthropic_sdk_integration.md §10). */
        memory?: {
            memoryToolsEnabled?: boolean;
            memoryExtractionTemplateId?: string;
            maxInjectedTokens?: number;
        };
        /**
         * Agent SDK transport retry. When the SDK stream errors out, the
         * transport retries the prompt up to `maxAttempts` times. On a
         * resumable error it continues the same session with a continuation
         * prompt built from the selected template (which can inject the error
         * via `${errorText}`); when there is no session id, or the error names
         * an unknown/missing session, it repeats the original prompt on a
         * fresh session instead. See agent-sdk-transport.ts.
         */
        transportRetry?: {
            /** Total attempts including the first. Default 3; minimum 1 (no retry). */
            maxAttempts?: number;
            /**
             * Selected continuation-prompt template id (from `templates`).
             * Empty = "use default" → the template marked `isDefault`, falling
             * back to the built-in constant only when no default exists on disk.
             */
            templateId?: string;
            /** Continuation-prompt templates. Bodies typically reference `${errorText}` + `${userMessage}`. */
            templates?: Array<{
                id: string;
                name: string;
                description?: string;
                template: string;
                /**
                 * Marks the template "use default" resolves to. At most one
                 * template should carry this flag (enforced by the editor).
                 */
                isDefault?: boolean;
            }>;
        };
        /**
         * Fallback templates for the Agent SDK built-in `AskUserQuestion`
         * tool. When a profile does not allow interactive questions (or the
         * user dismisses the picker), the agent receives the selected
         * template's body as the tool result, telling it to proceed
         * autonomously. Bodies may reference `${questions}` (a digest of the
         * skipped questions). Selected per-profile via
         * `interactiveQuestionsTemplateId`. See agent-sdk-questions.ts.
         */
        interactiveQuestionsTemplates?: Array<{
            id: string;
            name: string;
            description?: string;
            template: string;
        }>;
    };

    /**
     * History compaction (see anthropic_sdk_integration.md §6 and §14).
     * Full schema pass arrives in Phase 3; Phase 2 only wires the two
     * template arrays consumed by the Global Template Editor.
     */
    compaction?: {
        /**
         * Global kill-switch. When true, suppresses the background build of
         * the quest history and its memory extraction. The rolling tail and
         * the accumulator are still written. Per-configuration
         * `compactionOverride` can force on/off regardless of this flag.
         */
        disabled?: boolean;
        /** The model compaction runs on: `anthropic:<id>` or `localLlm:<id>` (src/utils/compactionTarget.ts). */
        compactionModel?: string;
        /** The model memory extraction runs on, written like `compactionModel`. */
        memoryExtractionModel?: string;
        /** Older form, read only when the two keys above are unset; the Status Page drops it on save. */
        llmProvider?: 'localLlm' | 'anthropic';
        /** Older form, with `llmProvider`. */
        llmConfigId?: string;
        compactionTemplateId?: string;
        memoryExtractionTemplateId?: string;
        compactionMaxRounds?: number;
        maxHistoryTokens?: number;
        /** Max chars of history content injected into compaction + memory-extraction
         *  prompts; also exposed as ${historyMaxChars} in the compaction template. */
        historyMaxChars?: number;
        /** Max chars of existing memory injected into the memory-extraction prompt. */
        memoryMaxChars?: number;
        /** Cap on turns returned in 'full' history mode (runFull). */
        fullTrailMaxTurns?: number;
        toolTrailMaxResultChars?: number;
        toolTrailKeepRounds?: number;
        /** Direct API with caching: earlier tool rounds stay as sent until more than this many are kept whole. */
        toolTrailCollapseRounds?: number;
        /** Direct API with caching: … or until their results exceed this many characters. */
        toolTrailCollapseChars?: number;
        /** Number of recent user/assistant turn pairs (2 messages each) kept verbatim in
         *  the prompt before incremental compaction folds them into the running summary.
         *  Per-configuration `rawTurnsKept` takes precedence. */
        rawTurnsKept?: number;
        /**
         * Round-based trigger for compaction + memory extraction. A "round"
         * is one completed user→assistant exchange. A session's uncompacted
         * accumulator (`compaction_rounds.json` in its storage folder) grows by
         * one round per turn; when it reaches this threshold the quest history
         * is built (src/services/questHistory.ts) and the accumulator clears.
         * Memory extraction runs in the same pass (controlled by
         * `runMemoryExtractionOnCompaction`).
         *
         * Default 15. Used for both history compaction and memory extraction
         * so they share a single cadence — the prompt prefix (system +
         * compactedSummary) stays cache-stable for N-1 turns at a time.
         *
         * Also the number of inputs (trail turns, archived todos) folded per
         * compaction call of a build.
         */
        runEveryNRounds?: number;
        /** Whether the automatic builds of the quest history extract memory candidates. */
        runMemoryExtractionOnCompaction?: boolean;
        /**
         * At most this many of the newest inputs (trail turns, archived todos)
         * are folded by one build of the quest history; older ones are passed
         * over. Default 200.
         */
        rebuildFromLastNPrompts?: number;
        /**
         * When true, each compaction pass of the quest history writes a
         * timestamped archive pair (`YYYYMMDD_HHMMSS.history.json` / `.md`)
         * in addition to overwriting the quest's `history.json`. Off by default; useful for
         * debugging turn-by-turn changes. Produces one new file per turn
         * so leave it off for normal operation.
         */
        archiveHistoryEveryTurn?: boolean;
        templates?: Array<{
            id: string;
            name: string;
            description?: string;
            template: string;
            targetMode: string; // HistoryMode | 'all'
            /** When false, use enabledTools subset; otherwise ALL_SHARED_TOOLS. */
            toolsEnabled?: boolean;
            /** Per-template tool allow-list. */
            enabledTools?: string[];
        }>;
        memoryExtractionTemplates?: Array<{
            id: string;
            name: string;
            description?: string;
            template: string;
            /** The curated file of the quest memory (`_ai/quests/<quest>/memory/`) the template's candidates are meant for; the extraction writes them to this host's `candidates.<host>.md`. */
            targetFile: string;
            toolsEnabled?: boolean;
            enabledTools?: string[];
        }>;
    };

    /**
     * Window status panel configuration.
     */
    windowStatus?: {
        /** Folder path for window-state files (supports ${ai} token). Default: ${ai}/local */
        localFolder?: string;
    };

    /**
     * External application mappings for file types.
     * Used to open files in appropriate external applications.
     */
    externalApplications?: {
        mappings: Array<{
            /** File extensions to match (e.g., [".md", ".markdown"]) */
            extensions?: string[];
            /** Regex pattern to match filename */
            pattern?: string;
            /** Name of executable from `executables` config */
            executable: string;
            /** Display name for the application */
            label?: string;
        }>;
    };

    /**
     * Tom AI bridge configuration.
     */
    bridge?: {
        current?: string;
        /** Platform-specific binary path directory used as ${binaryPath}. */
        binaryPath?: { [platform: string]: string };
        /**
         * Cross-platform executable configuration: a path per platform for
         * each name. `tom_bs` is the bridge (DartScript), `tomspecs` the TomSpecs
         * process checks, CodeSpecs validation and mapping; a configured file that exists is used before
         * the binary bundled in `bin/<platform>/` (services/dartBinariesStatus.ts). `buildkit` (not bundled) lists the
         * projects; without an entry it comes from the binaries layer or PATH (services/workspaceProjects.ts).
         */
        executables?: { [name: string]: { [platform: string]: string } } & {
            tom_bs?: { [platform: string]: string }; // eslint-disable-line @typescript-eslint/naming-convention -- the binary's name
            tomspecs?: { [platform: string]: string };
            buildkit?: { [platform: string]: string };
        };
        profiles: { [name: string]: {
            label: string;
            /** Executable name from `executables` config. */
            executable?: string;
            arguments?: string[];
        } };
    };

    /**
     * Username for auto-filling completion "by" fields.
     * Supports placeholders: ${env:VARNAME}, ~, ${home}.
     * Default: OS username (os.userInfo().username).
     */
    userName?: string;

    /**
     * Where the user-global overlay is (`TomAiConfiguration.userGlobalConfigPath`).
     * Placeholders `${home}`, `~`, `${tomRoot}`, `${workspaceFolder}`.
     * Default: `${home}/.tom/vscode/tom_vscode_extension.user.yaml`.
     * Read from the root and workspace layers only.
     */
    userConfigPath?: string;

    /**
     * The prompt template of the PROCESS view's Proceed button (`proceed`),
     * the only move that runs anything, edited in the process template
     * editor. Not set: its default (`DEFAULT_PROCESS_ACTION_TEMPLATES` in
     * `processActionPrompt.ts`); an empty string queues nothing.
     */
    processActionTemplates?: { proceed?: string };

    /**
     * Nested processes (src/utils/processStack.ts): a subprocess or branch
     * started beyond `maxDepth` levels above the quest's own process asks for
     * a confirmation (default 5; 0 asks for every start).
     */
    processNesting?: { maxDepth?: number };

    /**
     * Team review: the current user's member id in the review teams
     * (`[a-z0-9_]+`, src/utils/reviewAuthors.ts reviewMemberId). The spec
     * tools that write an answer or a marked change default their author to
     * it, the MD Browser signs comments with it and marks the user's lines.
     */
    review?: {
        memberId?: string;
        /**
         * The review setting at workspace level (07_cex9, utils/reviewSetting.ts): `review`, `no_review` or
         * `default`; in the quest layer (`config:` of the quest's extension_config) the quest's level.
         */
        setting?: 'review' | 'no_review' | 'default';
    };

    /**
     * The Assist prompts (src/utils/assistPrompts.ts): Grill me, Explain in
     * detail, Explain a decision, Grill me at a decision, Finish review round,
     * Gate decision, Out of budget, Background work reminder (a queue turn that
     * ended while its own background work runs; an empty template: none),
     * Promote memory (the chat panel's Promote memory button).
     * `templates` are edited in the Global Template Editor (category Assist
     * Prompts); `selected.<use>` is the template the Status Page chose for
     * that use — empty: the use's default template, else its built-in text.
     */
    assistPrompts?: AssistPromptsSection;

}

/**
 * On-disk shape of the standalone MCP server config block. Persisted as the
 * machine-independent `mcpServer` section of `extension_config.{quest}.yaml`
 * (owned by `extensionConfigStore`); the machine-scoped `autostart` flag lives
 * separately in the per-host file. All fields are optional;
 * {@link getMcpServerSettings} resolves them against sane defaults.
 */
export interface McpServerConfig {
    /** Master on/off switch for the MCP server. Default `false`. */
    enabled?: boolean;
    /** Bind address. Default `0.0.0.0` (reachable over the VPN). */
    host?: string;
    /**
     * First port to try. The server probes upward from here to the first free
     * port; the actually-bound port is runtime state, not stored. Default
     * `19920` (clear of the CLI server's `19900`).
     */
    basePort?: number;
    /**
     * NAME of the env var holding the expected inbound bearer token (never the
     * secret). Empty ⇒ no auth configured ⇒ read-only floor applies.
     */
    apiKeyEnv?: string;
    /**
     * When `true`, unauthenticated clients also get the configured write tools.
     * Default `false` ⇒ unauthenticated access is read-only.
     */
    allowWriteWithoutAuth?: boolean;
    /**
     * The networks (CIDR ranges, e.g. a VPN's) a client without the API key is served from besides this machine,
     * for this quest; replaces the configuration's `mcpServer.keylessNetworks`. Absent: the configuration's.
     */
    keylessNetworks?: string[];
    /**
     * Which tools the server offers. `all`: every tool; `readonly`: the
     * read-only floor as it is at each start, so a read-only tool added later
     * is served without picking again; `custom`: {@link enabledTools}.
     * Absent (configs saved before the key existed): derived from
     * `toolsEnabled` / `enabledTools` as before.
     */
    toolsMode?: McpToolsMode;
    /** `true` ⇒ expose all tools; `false` ⇒ use {@link enabledTools}. Default `true`. Kept beside `toolsMode` for older extension builds. */
    toolsEnabled?: boolean;
    /**
     * Independent allow-list (own picker, NOT the chat profile). Honored when
     * the mode is `custom`. With `readonly` it holds the floor as it was when
     * saved — only for older extension builds, which do not read `toolsMode`.
     */
    enabledTools?: string[];
}

export { asMcpToolsMode, type McpToolsMode } from './mcpToolsMode';

/** Default MCP bind address — VPN-reachable per plan decision (b). */
export const MCP_SERVER_DEFAULT_HOST = '0.0.0.0';

/** First port the MCP server tries before probing upward (plan decision (c)). */
export const MCP_SERVER_DEFAULT_BASE_PORT = 19920;

/** Fully-resolved MCP server settings with all defaults applied. */
export interface ResolvedMcpServerSettings {
    enabled: boolean;
    host: string;
    basePort: number;
    apiKeyEnv: string;
    allowWriteWithoutAuth: boolean;
    /** The networks served without the key besides loopback (CIDR ranges); none by default (vscimpb215). */
    keylessNetworks: string[];
    /** The stored mode; undefined when the config has none (then derived from toolsEnabled / enabledTools). */
    toolsMode?: McpToolsMode;
    toolsEnabled: boolean;
    enabledTools: string[];
}

/**
 * Resolve the MCP server settings from a (possibly partial / absent)
 * {@link McpServerConfig}, applying the documented defaults. The single source
 * of truth for the MCP defaults, mirroring {@link getSendToChatTarget}'s
 * default-applying role.
 *
 * The MCP config is machine-independent per-quest state — it lives in
 * `extension_config.{quest}.yaml` (owned by `extensionConfigStore`), NOT in the
 * shared send-to-chat config. Callers therefore feed the section read from the
 * quest file here (see `extensionConfigStore.readEffectiveMcpServerSettings`).
 *
 * Note: the bound port is runtime state and is deliberately NOT part of this
 * shape — only `basePort` (the starting point of the probe) is configured.
 */
export function getMcpServerSettings(
    mcp: McpServerConfig | null | undefined,
    shared?: SendToChatConfig['mcpServer'] | null,
): ResolvedMcpServerSettings {
    const host = (mcp?.host ?? '').trim();
    const networks = (list: unknown): string[] | undefined => (Array.isArray(list)
        ? list.filter((n): n is string => typeof n === 'string').map((n) => n.trim()).filter(Boolean)
        : undefined);
    const basePort = mcp?.basePort;
    return {
        enabled: mcp?.enabled === true,
        host: host || MCP_SERVER_DEFAULT_HOST,
        basePort: typeof basePort === 'number' && basePort > 0 ? basePort : MCP_SERVER_DEFAULT_BASE_PORT,
        apiKeyEnv: (mcp?.apiKeyEnv ?? '').trim(),
        allowWriteWithoutAuth: mcp?.allowWriteWithoutAuth === true,
        // The quest's own list, else the configuration's (the root names a fleet's VPN); none: this machine only.
        keylessNetworks: networks(mcp?.keylessNetworks) ?? networks(shared?.keylessNetworks) ?? [],
        ...(asMcpToolsMode(mcp?.toolsMode) ? { toolsMode: asMcpToolsMode(mcp?.toolsMode) } : {}),
        toolsEnabled: mcp?.toolsEnabled !== false,
        enabledTools: Array.isArray(mcp?.enabledTools) ? mcp.enabledTools : [],
    };
}

export function validateStrictAiConfiguration(config: SendToChatConfig | null | undefined): string[] {
    const errors: string[] = [];
    if (!config) {
        errors.push('Configuration is missing. Expected a valid tom_vscode_extension.json file.');
        return errors;
    }

    const llmConfigs = Array.isArray(config.localLlm?.configurations) ? config.localLlm.configurations : [];
    if (llmConfigs.length === 0) {
        errors.push('Missing configurations: at least one LLM configuration is required.');
    }

    for (const entry of llmConfigs) {
        const id = (entry?.id || '').trim();
        if (!id) {
            errors.push('Each configurations entry must define a non-empty id.');
            continue;
        }
        if (!(entry?.name || '').trim()) { errors.push(`configurations.${id}.name is required.`); }
        if (!(entry?.ollamaUrl || '').trim()) { errors.push(`configurations.${id}.ollamaUrl is required.`); }
        if (!(entry?.model || '').trim()) { errors.push(`configurations.${id}.model is required.`); }
        if (typeof entry?.temperature !== 'number') { errors.push(`configurations.${id}.temperature must be a number.`); }
        if (typeof entry?.trailMaximumTokens !== 'number') { errors.push(`configurations.${id}.trailMaximumTokens must be a number.`); }
        if (typeof entry?.removePromptTemplateFromTrail !== 'boolean') { errors.push(`configurations.${id}.removePromptTemplateFromTrail must be boolean.`); }
        if (typeof entry?.trailSummarizationTemperature !== 'number') { errors.push(`configurations.${id}.trailSummarizationTemperature must be a number.`); }
        if (!(entry?.trailSummarizationPrompt || '').trim()) { errors.push(`configurations.${id}.trailSummarizationPrompt is required.`); }
        if (!(entry?.answerFolder || '').trim()) { errors.push(`configurations.${id}.answerFolder is required.`); }
        if (!(entry?.logFolder || '').trim()) { errors.push(`configurations.${id}.logFolder is required.`); }
        if (!(entry?.historyMode || '').trim()) { errors.push(`configurations.${id}.historyMode is required.`); }
    }

    return errors;
}

// ============================================================================
// Simple Path Helpers (no circular dependencies)
// ============================================================================

/**
 * Expand path placeholders in a config path (simple version without the full
 * variableResolver). Handles `~` prefix, `${home}`, and `${workspaceFolder}` —
 * the same tokens `tomAi.configPath` is documented to accept — so this
 * early-startup fallback resolves to the same absolute path the main resolver
 * would produce.
 */
function expandHomePath(p: string): string {
    const home = os.homedir();
    let result = p;
    if (result.startsWith('~/') || result.startsWith('~\\')) {
        result = path.join(home, result.slice(2));
    }
    result = result.replace(/\$\{home\}/g, home);
    const wsRoot = layoutWorkspaceFolder();
    if (wsRoot) {
        result = result.replace(/\$\{workspaceFolder\}/g, wsRoot);
    }
    return result;
}

/**
 * Get the config file path using simple expansion (avoids variableResolver).
 *
 * Resolution order:
 *   1. Workspace `.tom/tom_vscode_extension.json` (if it exists)
 *   2. Explicit `tomAi.configPath` setting (with ~, ${home}, ${workspaceFolder} expansion)
 *   3. Workspace `.tom/tom_vscode_extension.json` default target
 */
export function getConfigPathSimple(): string | undefined {
    try {
        return TomAiConfiguration.instance.configPath;
    } catch {
        // Continue with local fallback logic during early startup.
    }

    // 1. Check workspace .tom/ first
    const wsConfigPath = WsPaths.wsConfig(WsPaths.configFileName);
    if (wsConfigPath && fs.existsSync(wsConfigPath)) {
        logConfigAccess('sendToChatConfig.getConfigPathSimple', wsConfigPath, {
            action: 'resolve',
            branch: 'fallback / workspace .tom (exists)',
        });
        return wsConfigPath;
    }

    // 2. Explicit setting
    const configSetting = vscode.workspace
        .getConfiguration('tomAi')
        .get<string>('configPath');
    if (configSetting) {
        const resolved = expandHomePath(configSetting);
        logConfigAccess('sendToChatConfig.getConfigPathSimple', resolved, {
            action: 'resolve',
            branch: 'fallback / setting',
            setting: configSetting,
        });
        return resolved;
    }

    // 3. Workspace default target
    logConfigAccess('sendToChatConfig.getConfigPathSimple', wsConfigPath, {
        action: 'resolve',
        branch: 'fallback / workspace default target',
    });
    return wsConfigPath;
}

// ============================================================================
// Configuration Loading/Saving
// ============================================================================

/**
 * Load the configuration: the shared files merged (user-global < the root's
 * `.tom/tom_vscode_extension.json` < the workspace folder's, deep: objects
 * merged, arrays and scalars replace; `configLayers.ts`). With a single
 * layer it is that file's content. Before `TomAiConfiguration` exists
 * (early startup) the target file alone.
 */
export function loadSendToChatConfig(): SendToChatConfig | null {
    try {
        const tc = TomAiConfiguration.instance;
        if (!fs.existsSync(tc.configPath)) { return null; }
        return tc.sharedView() as unknown as SendToChatConfig;
    } catch {
        // Early startup — no instance yet: read the file itself.
    }
    const configPath = getConfigPathSimple();
    if (!configPath || !fs.existsSync(configPath)) {
        return null;
    }
    try {
        const content = fs.readFileSync(configPath, 'utf-8');
        return JSON.parse(content);
    } catch {
        return null;
    }
}

/**
 * Save the configuration read with `loadSendToChatConfig()`: only what
 * differs from the merged view goes into the root file (the write target,
 * BP-18), as a merge patch applied to the file as it is on disk — keys of
 * the other layers are never copied into it. `TomAiConfiguration` rebuilds
 * its view from what it wrote, so every reader sees the change at once.
 * Before `TomAiConfiguration` exists the file is written whole.
 */
export function saveSendToChatConfig(config: SendToChatConfig): boolean {
    let tc: TomAiConfiguration | undefined;
    try { tc = TomAiConfiguration.instance; } catch { tc = undefined; }
    if (tc) {
        try {
            return tc.saveSharedView(config as unknown as Record<string, unknown>);
        } catch {
            return false;
        }
    }
    const configPath = getConfigPathSimple();
    if (!configPath) {
        return false;
    }
    try {
        fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf-8');
        return true;
    } catch {
        return false;
    }
}

// ============================================================================
// Transport Retry Default Template
// ============================================================================

/** Id of the seeded, on-disk "Default Retry" transport-retry template. */
export const DEFAULT_TRANSPORT_RETRY_TEMPLATE_ID = 'default-retry';

/** Display name of the seeded "Default Retry" template. */
export const DEFAULT_TRANSPORT_RETRY_TEMPLATE_NAME = 'Default Retry';

/**
 * Canonical continuation-prompt body for the seeded "Default Retry" template
 * and for newly-added transport-retry templates. This is the same text the
 * Agent SDK retry used to hard-code internally; it now lives in the config so
 * it can be edited/picked like any other template. The in-code constant
 * (`DEFAULT_TRANSPORT_RETRY_TEMPLATE` in agent-sdk-retry.ts) is kept only as an
 * error-case fallback for when no default template exists on disk.
 * References `${errorText}`.
 */
export const DEFAULT_TRANSPORT_RETRY_TEMPLATE_BODY =
    'The previous attempt failed with the following error:\n\n${errorText}\n\n' +
    'Please continue from where you left off and complete the original request. ' +
    'Do not repeat work that already succeeded.';

/**
 * Ensure the config carries a transport-retry template marked `isDefault`, so
 * the "use default" selection resolves to an on-disk template rather than the
 * in-code fallback constant. Idempotent and mutating:
 *  - if a template already has `isDefault: true`, does nothing;
 *  - else if a template with id `default-retry` exists, marks it default;
 *  - else appends a fresh "Default Retry" template (seeded from the canonical
 *    body) and marks it default.
 *
 * Returns `true` when it changed `config` (caller should persist).
 */
export function ensureDefaultTransportRetryTemplate(config: SendToChatConfig): boolean {
    const anthropic = (config.anthropic ??= {});
    const retry = (anthropic.transportRetry ??= {});
    const templates = (retry.templates ??= []);

    if (templates.some((t) => t.isDefault === true)) {
        return false;
    }

    const existing = templates.find((t) => t.id === DEFAULT_TRANSPORT_RETRY_TEMPLATE_ID);
    if (existing) {
        existing.isDefault = true;
        return true;
    }

    templates.push({
        id: DEFAULT_TRANSPORT_RETRY_TEMPLATE_ID,
        name: DEFAULT_TRANSPORT_RETRY_TEMPLATE_NAME,
        description: 'Built-in default continuation prompt used when an Agent SDK attempt fails and the session is resumed.',
        template: DEFAULT_TRANSPORT_RETRY_TEMPLATE_BODY,
        isDefault: true,
    });
    return true;
}

// ============================================================================
// Execute TODO User-Message Template (Anthropic)
// ============================================================================

/** Id of the seeded, on-disk "Execute TODO" Anthropic user-message template. */
export const EXECUTE_TODO_USER_MESSAGE_TEMPLATE_ID = 'execute-todo';

/** Display name of the seeded "Execute TODO" Anthropic user-message template. */
export const EXECUTE_TODO_USER_MESSAGE_TEMPLATE_NAME = 'Execute TODO';

/**
 * Body for the seeded "Execute TODO" user-message template: the execution
 * framing a todo is sent with, around the `${userMessage}` placeholder.
 */
export const EXECUTE_TODO_USER_MESSAGE_TEMPLATE_BODY =
    'Do the following TODO:\n\n${userMessage}\n\n' +
    'Work through the TODO completely. When you start working on the TODO change ' +
    'its status to "In-Progress". If you notice anything that should be improved ' +
    'or also needs fixing, fix or do it. If you cannot do it now, create a new ' +
    'todo so it is tracked.\n\nOnce the TODO is fully done, change its status to ' +
    '"Completed".\n\nPlease verify everything stated is implemented exactly as ' +
    'described.\n\n' + ASK_TOOLS_PARAGRAPH;

/**
 * Ensure the config carries the "Execute TODO" Anthropic user-message template
 * as a pickable option. Idempotent and mutating; unlike
 * {@link ensureDefaultTransportRetryTemplate} it does NOT mark the entry
 * `isDefault` — it only adds an option, leaving the user's chosen default
 * user-message template untouched.
 *
 * Returns `true` when it changed `config` (caller should persist).
 */
export function ensureExecuteTodoUserMessageTemplate(config: SendToChatConfig): boolean {
    const anthropic = (config.anthropic ??= {});
    const templates = (anthropic.userMessageTemplates ??= []);

    if (templates.some((t) => t.id === EXECUTE_TODO_USER_MESSAGE_TEMPLATE_ID)) {
        return false;
    }

    templates.push({
        id: EXECUTE_TODO_USER_MESSAGE_TEMPLATE_ID,
        name: EXECUTE_TODO_USER_MESSAGE_TEMPLATE_NAME,
        description: 'Wraps a TODO with execution instructions.',
        template: EXECUTE_TODO_USER_MESSAGE_TEMPLATE_BODY,
    });
    return true;
}

// ============================================================================
// Explain TODO User-Message Template (Anthropic)
// ============================================================================

export { EXPLAIN_TODO_USER_MESSAGE_TEMPLATE_ID } from './explainTodoTemplate';

/**
 * Ensure the config carries the "Explain TODO" Anthropic user-message template
 * (src/utils/explainTodoTemplate.ts) as a pickable option. Idempotent, never
 * marks it `isDefault`. Returns `true` when it changed `config`.
 */
export function ensureExplainTodoUserMessageTemplate(config: SendToChatConfig): boolean {
    const anthropic = (config.anthropic ??= {});
    const templates = (anthropic.userMessageTemplates ??= []);
    if (templates.some((t) => t.id === EXPLAIN_TODO_ID)) { return false; }
    templates.push(explainTodoTemplateEntry() as typeof templates[number]);
    return true;
}

/**
 * Bring the seeded user-message templates up to date (vscimpb120,
 * userMessageTemplateSeeds.ts): "With asking" added, Execute TODO and Explain
 * TODO brought from an unedited earlier body to the current one, the retired
 * `with-context` / `with-role-banner` removed. Answers what changed.
 */
export function ensureSeededUserMessageTemplatesInConfig(config: SendToChatConfig): string[] {
    return ensureSeededUserMessageTemplates(config as never, EXECUTE_TODO_USER_MESSAGE_TEMPLATE_BODY);
}
