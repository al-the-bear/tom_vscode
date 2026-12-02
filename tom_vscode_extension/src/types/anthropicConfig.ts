/**
 * The Anthropic configuration and profile types: what `anthropic.configurations[]` and
 * `anthropic.profiles[]` of the configuration hold, the transports a configuration names.
 * A types module, so services, utils and handlers share them without importing a handler.
 */

import type { EffortLevel, ThinkingMode } from '../utils/thinkingAndEffort';
import type { SettingSource, SystemPromptMode } from '../utils/agentSdkSystemPrompt';
import type { ToolApprovalMode } from '../utils/agentSdkPermissionMode';

/**
 * Spec §18.2 — `transport: 'direct'` (default) routes through
 * `@anthropic-ai/sdk` (the original Phase 1–5 path). `'agentSdk'` routes
 * through `@anthropic-ai/claude-agent-sdk`, inheriting auth from the host
 * Claude Code install and delegating the tool-use loop, prompt caching,
 * and context compaction to the SDK.
 */
/**
 * `localLlm` is a **runtime-synthesised** transport used only when an
 * Anthropic profile's configurationId resolves to an entry in
 * `config.localLlm.configurations[]` (see spec §4.3). The caller
 * (queue dispatcher / chat panel) fabricates an AnthropicConfiguration
 * with `transport: 'localLlm'` and the `localLlm` fields populated, so
 * the handler can dispatch uniformly. It is never written to disk.
 */
export type AnthropicTransport = 'direct' | 'agentSdk' | 'vscodeLm' | 'localLlm';

/** Spec §18.2 — per-configuration Agent SDK knobs. */
export interface AnthropicAgentSdkOptions {
    /** SDK `permissionMode`; `default` prompts for dangerous ops. */
    permissionMode?: 'default' | 'acceptEdits' | 'plan' | 'bypassPermissions';
    /** Which filesystem settings layers the SDK should load. Empty (default) = isolation mode. */
    settingSources?: Array<'user' | 'project' | 'local'>;
    /** Turn cap; when omitted, the configuration's `maxRounds` is used. */
    maxTurns?: number;
}

export interface AnthropicConfiguration {
    id: string;
    name: string;
    model: string;
    maxTokens: number;
    temperature?: number;
    memoryToolsEnabled?: boolean;
    historyMode?: string;
    maxHistoryTokens?: number;
    maxRounds: number;
    memoryExtractionTemplateId?: string;
    promptCachingEnabled?: boolean;
    /** Spec §18 — backend selector; `'direct'` when omitted. */
    transport?: AnthropicTransport;
    /** Spec §18.2 — Agent SDK specific options; ignored when `transport !== 'agentSdk'`. */
    agentSdk?: AnthropicAgentSdkOptions;
    /**
     * VS Code LM options; applies when `transport === 'vscodeLm'`. Model
     * identity pinned at configure-time via the status-page picker (see
     * multi_transport_prompt_queue_revised.md §4.2). Sends filter the
     * cached `selectChatModels()` list by this tuple rather than
     * re-enumerating providers.
     */
    vscodeLm?: {
        vendor: string;
        family: string;
        modelId: string;
    };
    /**
     * Synthesised payload for the `'localLlm'` transport — see spec §4.3.
     * Never persisted to disk; populated by the dispatcher when the
     * Anthropic profile's configurationId resolves to a Local LLM entry.
     */
    localLlm?: {
        baseUrl: string;
        model: string;
        temperature: number;
        keepAlive?: string;
        /** Backend protocol; `'ollama'` (default) or `'openai'` for vLLM-like endpoints. */
        apiStyle?: 'ollama' | 'openai';
        /**
         * Name of the env var holding the bearer API key for this endpoint.
         * When set (and non-empty), requests carry `Authorization: Bearer …`.
         */
        apiKeyEnv?: string;
        /**
         * Master switch for tool use through this Local-LLM-backed Anthropic
         * profile. When `false`, the dispatcher never sends a `tools` array
         * to the backend regardless of profile-level tool settings. This is
         * the right setting for vLLM / LM Studio / llama.cpp servers that
         * were launched without `--enable-auto-tool-choice` and a
         * `--tool-call-parser`; they reject any request that includes
         * `tools` otherwise. Defaults to `true`.
         */
        toolsEnabled?: boolean;
    };
    /**
     * Per-configuration override for the global `compaction.disabled` flag.
     *   'default' / undefined — use the status-page checkbox (global).
     *   'on'                   — force compaction ON for this configuration,
     *                            even when the global flag disables it.
     *   'off'                  — force compaction OFF for this configuration,
     *                            even when the global flag enables it.
     */
    compactionOverride?: 'default' | 'on' | 'off';
    isDefault?: boolean;
}

/**
 * Spec §7.2 `AnthropicProfileTemplate` (aliased as `AnthropicProfile` in
 * §12.2). Stored in `anthropic.profiles[]` in the workspace config JSON;
 * the Global Template Editor's `anthropicProfiles` category is the UI.
 *
 * Profile-level overrides (thinking, effort, promptCachingEnabled,
 * toolApprovalMode, useBuiltInTools) take precedence over the
 * configuration's settings when provided.
 */
export interface AnthropicProfile {
    id: string;
    name: string;
    description: string;
    systemPrompt: string;
    configurationId?: string;
    toolsEnabled?: boolean;
    enabledTools?: string[];
    /** Tools added to the core set: always sent in full (src/utils/toolSelection.ts). */
    coreTools?: string[];
    /** False: the direct transport sends every tool in full instead of deferring the non-core ones. */
    toolSearch?: boolean;
    maxRounds?: number;
    historyMode?: string | null;
    /**
     * Max response tokens override. When set (and > 0), overrides
     * `AnthropicConfiguration.maxTokens` for this profile. Useful when
     * the same backend configuration is shared across personas with
     * different verbosity needs.
     */
    maxTokens?: number;
    /**
     * Maximum total wait time (in minutes) for the retry-on-busy loop.
     * Applies uniformly to all backends (Anthropic direct SDK, Ollama,
     * OpenAI/vLLM). The retry loop uses exponential backoff capped at
     * 5 minutes and keeps retrying transient errors (429 / 503 / 529 /
     * "rate limit" / "overloaded" / "service unavailable") until the
     * cumulative elapsed time since the first failure exceeds this
     * budget. Defaults to 10 minutes when unset. Set to 240 (4 hours)
     * on profiles you expect to survive Claude session-limit resets.
     */
    retryMaxTotalWaitMinutes?: number;
    /**
     * The longest a queue turn waits for its own background work (the Agent
     * SDK's background tasks; the direct API's and Local LLM's command
     * streams) before it ends with a hint naming what still runs. Default
     * 360 (6 hours); 0 = no wait. A queue item's own limit wins
     * (utils/backgroundWait.ts).
     */
    backgroundWaitLimitMinutes?: number;
    isDefault?: boolean;
    /**
     * Thinking: 'adaptive' or 'off'; absent = the model's default. Sent as
     * each model accepts it (src/utils/thinkingAndEffort.ts).
     */
    thinking?: ThinkingMode;
    /** Effort (`output_config.effort`): low … max; absent = the model's default. */
    effort?: EffortLevel;
    /** Thinking budget for models without adaptive thinking (Haiku 4.5 and older). Default 8192. */
    legacyThinkingBudgetTokens?: number;
    /** Prompt caching — overrides configuration.promptCachingEnabled. Default true at profile level. */
    promptCachingEnabled?: boolean;
    /**
     * Approval gate for write tool calls. `always` shows the approval bar
     * for every write call (the user can elevate that single call to a
     * session-wide allow by clicking "Allow All (session)" at the bar).
     * `never` skips the gate entirely. Defaults to `always`. Lives on the
     * profile (persona + behavior), not the configuration (API capacity).
     */
    toolApprovalMode?: ToolApprovalMode;
    /** Agent SDK: the system prompt replaces Claude Code's (default) or is appended to it (CC-15). */
    systemPromptMode?: SystemPromptMode;
    /** Agent SDK: the setting sources it loads; set, they win over the configuration's. */
    settingSources?: SettingSource[];
    /**
     * Agent SDK path only — enable the built-in Claude Code tool preset
     * (Read, Write, Edit, Glob, Grep, Bash, WebFetch, etc.) and suppress
     * extension tools that would duplicate them. Has no effect on the
     * direct Anthropic SDK path.
     */
    useBuiltInTools?: boolean;
    /**
     * Agent SDK path only — when the agent invokes the built-in
     * `AskUserQuestion` tool, prompt the user with a VS Code QuickPick per
     * question and feed the selections back as the tool result. Default
     * `false`: the questions are answered with the fallback template
     * (`interactiveQuestionsTemplateId`), telling the agent to proceed
     * autonomously. Requires `useBuiltInTools` and has no effect when
     * `toolApprovalMode === 'never'` (canUseTool isn't fired under
     * bypassPermissions).
     */
    allowInteractiveQuestions?: boolean;
    /** Selected fallback template id from `anthropic.interactiveQuestionsTemplates`. Empty = built-in default. */
    interactiveQuestionsTemplateId?: string;
    /**
     * When true, append a `${memory}` block to the resolved system prompt
     * automatically, so the user doesn't have to add the placeholder by
     * hand. Default `false` — memory is only included when the profile's
     * `systemPrompt` / `userPromptWrapper` / `userMessageTemplate`
     * explicitly references `${memory}` / `${memory-quest}`.
     *
     * Note: file-injection placeholders (`${role-description}` /
     * `${quest-description}`) recursively expand any `${memory*}` tokens
     * that happen to appear inside the injected file. Set this to `false`
     * AND audit those files if you want zero memory in the prompt.
     */
    autoInjectMemory?: boolean;
    /**
     * Profile-level wrapper applied *after* the `userMessageTemplate`
     * has expanded. Meant for "system-like" injections the profile wants
     * to attach at the user-prompt layer so the system prompt itself can
     * stay byte-identical across turns (better for prompt caching).
     *
     * Must contain `${wrappedPrompt}` where the user-message-template
     * result should be inlined. Leave empty to skip this wrapping stage.
     *
     * Expansion order on every send:
     *   1. raw user text
     *   2. userMessageTemplate wraps it (via `${userMessage}`) → `wrappedPrompt`
     *   3. profile.userPromptWrapper wraps *that* (via `${wrappedPrompt}`) → final
     */
    userPromptWrapper?: string;
}
