/**
 * Agent SDK Transport — routes an Anthropic handler request through
 * `@anthropic-ai/claude-agent-sdk` instead of `@anthropic-ai/sdk`.
 *
 * Spec: anthropic_sdk_integration.md §18. The direct-SDK path
 * (`AnthropicHandler.sendMessage`) remains default; this transport runs
 * only when `configuration.transport === 'agentSdk'`.
 *
 * What we delegate to the SDK:
 *  - tool-use loop
 *  - prompt caching
 *  - context compaction (so `history-compaction.ts` is skipped for this path)
 *
 * What stays in-extension:
 *  - profile system prompt + `${...}` placeholder resolution (done by the caller)
 *  - trail logging (§4)
 *  - tool trail (§9)
 *  - approval gate (§8.1) — bridged via the SDK's `canUseTool` callback
 *  - keyword triggers (§5.4) — stripped by the caller before we run
 *
 * Memory is NOT injected into the system prompt (§18.4); the agent pulls
 * it via `tomAi_memory_*` tools on demand, which are still exposed through
 * our MCP server when the configuration enables them.
 */

import { WINDOW_RESTART_NOTE, raceWindowShutdown } from '../services/windowShutdown';
import { AsyncLocalStorage } from 'async_hooks';
import { layoutWorkspaceFolder } from '../utils/workspaceLayout';
import { registerLiveQuery } from '../services/agentSdkLiveInputs';
import type { AgentSdkThinkingOptions } from '../utils/thinkingAndEffort';
import { shouldForkAttempt } from '../utils/agentSdkSessions';
import * as vscode from 'vscode';
import { z } from 'zod';
import { toRawShape } from '../utils/jsonSchemaToZod';
import { builtInApprovalSummary, effectivePermissionMode, permissionModeOverride, toolNeedsApproval, type ToolApprovalMode } from '../utils/agentSdkPermissionMode';
import { currentInteractionRun } from '../services/userWaits';
import { exitPlanModeImpl, isPlanModeActive, onPlanModeChanged, planModeRefusalFor } from '../tools/planning-tools';

// The Agent SDK ships as ESM-only (`sdk.mjs`), while the VS Code extension
// host compiles to CommonJS. We load it via dynamic `import()` and cache
// the module. We type the imported module with a local interface that
// mirrors the subset of the SDK we actually use — this avoids pulling the
// SDK's d.ts into the TS compilation (which would emit a `require()` at
// build time and fail for an ESM-only package).

type PermissionMode = 'default' | 'acceptEdits' | 'plan' | 'bypassPermissions' | 'dontAsk' | 'auto';

type PermissionResult =
    | { behavior: 'allow'; updatedInput?: Record<string, unknown> }
    | { behavior: 'deny'; message: string };

type CanUseTool = (
    toolName: string,
    input: Record<string, unknown>,
    options: { signal: AbortSignal; toolUseID: string },
) => Promise<PermissionResult>;

interface AssistantBody {
    content?: unknown[];
}
interface SDKAssistantMessage {
    type: 'assistant';
    message: AssistantBody;
}
interface SDKUserMessage {
    type: 'user';
    message: unknown;
}
/**
 * Aggregate token counts on the SDK's `result` message (`usage`). Mirrors the
 * Anthropic `Usage` shape; every field is optional here because we only read
 * it for reporting and must not break if the SDK adds or drops one.
 */
interface SDKRawUsage {
    input_tokens?: number;
    output_tokens?: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
}
/** Per-model breakdown on the SDK's `result` message (`modelUsage`). */
interface SDKModelUsage {
    inputTokens?: number;
    outputTokens?: number;
    cacheReadInputTokens?: number;
    cacheCreationInputTokens?: number;
    costUSD?: number;
    contextWindow?: number;
}
interface SDKResultMessage {
    type: 'result';
    subtype: string;
    num_turns: number;
    stop_reason?: string | null;
    result?: string;
    usage?: SDKRawUsage;
    modelUsage?: Record<string, SDKModelUsage>;
    total_cost_usd?: number;
    duration_api_ms?: number;
}
/**
 * Subscription rate-limit state, pushed by the SDK whenever it changes (see
 * `SDKRateLimitEvent` in `@anthropic-ai/claude-agent-sdk`). Only emitted for
 * claude.ai subscription auth — under an API key this message never arrives
 * and the retry loop falls back to exponential backoff.
 */
interface SDKRateLimitEvent {
    type: 'rate_limit_event';
    rate_limit_info: SdkRateLimitInfoLike;
}
type SDKMessage =
    | SDKAssistantMessage
    | SDKUserMessage
    | SDKResultMessage
    | SDKRateLimitEvent
    | { type: string };

/**
 * Normalise the SDK's result accounting onto the live-trail's vocabulary.
 *
 * The SDK reports the same numbers twice in two different shapes: the
 * aggregate `usage` uses the wire format's snake_case, while the per-model
 * `modelUsage` map uses camelCase. The trail speaks one vocabulary, so the
 * aggregate is renamed onto the per-model names here rather than teaching the
 * formatter both.
 */
function toLiveTrailUsage(res: SDKResultMessage): LiveTrailUsage {
    const raw = res.usage;
    const totals = raw
        ? {
            inputTokens: raw.input_tokens,
            outputTokens: raw.output_tokens,
            cacheReadInputTokens: raw.cache_read_input_tokens,
            cacheCreationInputTokens: raw.cache_creation_input_tokens,
        }
        : undefined;
    const models: LiveTrailModelUsage[] = Object.entries(res.modelUsage ?? {}).map(
        ([model, usage]) => ({ model, ...usage }),
    );
    return {
        ...(totals ? { totals } : {}),
        ...(models.length > 0 ? { models } : {}),
        ...(typeof res.total_cost_usd === 'number' ? { totalCostUsd: res.total_cost_usd } : {}),
        ...(typeof res.duration_api_ms === 'number' ? { durationApiMs: res.duration_api_ms } : {}),
    };
}

interface McpToolDefinition {
    name: string;
    description: string;
    inputSchema: Record<string, z.ZodTypeAny>;
    handler: (args: Record<string, unknown>, extra: unknown) => Promise<unknown>;
}

interface AgentSdkModule {
    query(params: {
        prompt: string | AsyncIterable<unknown>;
        options?: {
            model?: string;
            systemPrompt?: string | { type: 'preset'; preset: 'claude_code'; append?: string };
            maxTurns?: number;
            permissionMode?: PermissionMode;
            settingSources?: SettingSource[];
            abortController?: AbortController;
            canUseTool?: CanUseTool;
            mcpServers?: Record<string, unknown>;
            tools?: string[] | { type: 'preset'; preset: 'claude_code' };
            env?: Record<string, string | undefined>;
        };
    }): AsyncIterable<SDKMessage>;
    tool(
        name: string,
        description: string,
        inputSchema: Record<string, z.ZodTypeAny>,
        handler: (args: Record<string, unknown>, extra: unknown) => Promise<unknown>,
    ): McpToolDefinition;
    createSdkMcpServer(options: {
        name: string;
        version?: string;
        tools?: McpToolDefinition[];
        alwaysLoad?: boolean;
    }): unknown;
}

let cachedSdk: Promise<AgentSdkModule> | undefined;
// Exported so the thin pass-through bridge (`services/agent-sdk-bridge.ts`,
// todo #3) reuses the exact same ESM load path instead of duplicating the
// `new Function('m', 'return import(m)')` dance.
export async function loadSdk(): Promise<AgentSdkModule> {
    if (!cachedSdk) {
        // `new Function('m', 'return import(m)')` keeps the `import()` out
        // of the TS emit — otherwise `tsc --module commonjs` would rewrite
        // it to `require()` and the ESM-only SDK would fail to load.
        // The installed Anthropic provider's SDK (Provider SDKs page), as a
        // file URL; in a development checkout the extension's own package.
        // Not installed: ProviderSdkMissing, before anything is cached.
        const specifier = agentSdkImportSpecifier();
        cachedSdk = (new Function('m', 'return import(m)') as (m: string) => Promise<AgentSdkModule>)(specifier);
        cachedSdk.catch(() => { cachedSdk = undefined; });
    }
    return cachedSdk;
}

/** Forget the loaded SDK: the next query loads it again (after the provider was installed, updated or removed). */
export function resetAgentSdkCache(): void {
    cachedSdk = undefined;
}

/**
 * Test seam: make {@link loadSdk} return `sdk` (a fake exposing `query`,
 * `tool` and `createSdkMcpServer`). Production code never calls this.
 */
export function __setAgentSdkForTests(sdk: unknown): void {
    cachedSdk = Promise.resolve(sdk as AgentSdkModule);
    // A fake SDK runs no CLI.
    cliFinder = () => ({ path: 'fake-sdk', source: 'package' });
    sdkFinder = () => undefined;
    unusableMuslFinder = () => null;
}

/** Where the native CLI is for this platform (null: none); a test may stand in. */
let cliFinder: () => AgentSdkCliLocation | null = () => locateAgentSdkCli();

/** The installed provider's musl CLI a glibc host cannot start (null: none); a test may stand in. */
let unusableMuslFinder: () => string | null = () => unusableMuslAgentSdkCli();

/** Throws ProviderSdkMissing when the Agent SDK is not installed; a test may stand in. */
let sdkFinder: () => void = () => { agentSdkImportSpecifier(); };

/** Test seam: how the SDK's presence is checked. */
export function __setAgentSdkFinderForTests(finder: () => void): void { // eslint-disable-line @typescript-eslint/naming-convention -- a test seam, named like __setAgentSdkForTests
    sdkFinder = finder;
}

/** Test seam: how the CLI is looked up (`unusableMusl`: the musl CLI a glibc host has, default none). */
export function __setAgentSdkCliFinderForTests(finder: () => AgentSdkCliLocation | null, unusableMusl: () => string | null = () => null): void { // eslint-disable-line @typescript-eslint/naming-convention -- a test seam, named like __setAgentSdkForTests
    cliFinder = finder;
    unusableMuslFinder = unusableMusl;
}

/**
 * Before a query: the SDK and its native CLI come from the installed
 * Anthropic provider (Provider SDKs page; the VSIX carries neither). When the
 * SDK is not installed, or has no CLI for this platform, fail with what is
 * missing and how to get it (instead of a module-not-found or the SDK's
 * "Native CLI binary for … not found"), and tell the user once per window
 * session, offering the install. Answers the CLI path the SDK is given
 * (`pathToClaudeCodeExecutable`) when it is the installed provider's.
 */
export function requireAgentSdkCli(): string | undefined {
    try {
        sdkFinder();
    } catch (e) {
        if (e instanceof ProviderSdkMissing) { noteAgentSdkCliMissing(e.message); }
        throw e;
    }
    const cli = cliFinder();
    if (cli) { return cli.source === 'provider' ? cli.path : undefined; }
    const err = new AgentSdkCliMissing(undefined, agentSdkCliHelpPage(), cli === null ? unusableMuslFinder() ?? undefined : undefined);
    noteAgentSdkCliMissing(err.message);
    throw err;
}

/** The installed provider's CLI path, which the SDK is given. */
function cliOption(): Record<string, unknown> {
    const cli = cliFinder();
    return cli?.source === 'provider' ? { pathToClaudeCodeExecutable: cli.path } : {};
}

import { SharedToolDefinition, summarizeToolInput } from '../tools/shared-tool-registry';
import { AgentSdkCliMissing, locateAgentSdkCli, unusableMuslAgentSdkCli, type AgentSdkCliLocation } from '../services/agentSdkCli';
import { agentSdkImportSpecifier, ProviderSdkMissing } from '../services/providerRuntime';
import { agentSdkCliHelpPage, noteAgentSdkCliMissing } from './agentSdkCliHelp-handler';
import { TrailService } from '../services/trailService';
import { ToolTrail } from '../services/tool-trail';
import { wrapToolWithTrail } from '../utils/toolTrailWrapper';
import type { AnthropicToolApprovalRequest } from './anthropic-handler';
import type { AnthropicConfiguration } from '../types/anthropicConfig';
import { ANTHROPIC_SUBSYSTEM } from '../services/trailSubsystems';
import type { TrailSubsystem } from '../services/trailService';
import {
    isUnknownSessionError,
    planAgentSdkRetry,
    computeBackoffMs,
    computeRateLimitWaitMs,
    describeRateLimit,
    formatRetryDuration,
    AUTH_RETRY_DELAY_MS,
    DEFAULT_TRANSPORT_RETRY_TEMPLATE,
    selectTransportRetryTemplateBody,
} from '../services/agent-sdk-retry';
import type { AgentSdkRetryPlan, SdkRateLimitInfoLike } from '../services/agent-sdk-retry';
import type { LiveTrailUsage, LiveTrailModelUsage, LiveTrailTokenCounts } from '../services/live-trail';
import { isRetryableBusyError } from '../utils/retryableError';
import { SubagentProgress } from '../utils/subagentProgress';
import { sdkHookCallbacks, type CommandHook } from '../services/claudeHooks';
import { effectiveSettingSources, parseSystemPromptMode, sdkSystemPromptOption, type SettingSource, type SystemPromptMode } from '../utils/agentSdkSystemPrompt';
import type { SdkAgentDefinition } from '../services/agentDefinitions';
import {
    FailureCauseCollector,
    withFailureCause,
    failureOf,
    isBusyFailure,
    isNonRetryableFailure,
    failureAdvice,
} from '../services/agent-sdk-failure';
import { toolLog } from '../utils/toolLog';
import {
    isAskUserQuestionTool,
    parseAskUserQuestionInput,
    askUserQuestionChoices,
    questionsForPanel,
    collectInteractiveAnswers,
    summarizeQuestions,
    buildAskUserQuestionLogEntry,
    DEFAULT_INTERACTIVE_QUESTIONS_TEMPLATE,
} from '../services/agent-sdk-questions';
import type { AskChoice } from '../utils/askChoices';
import type { AskUserQuestionOutcome } from '../services/agent-sdk-questions';
import { liveUserPrompter } from '../tools/user-interaction-tools';
import { appendQuestionLogEntry } from '../services/qaJournal';
import {
    QueryInputChannel,
    isChannelDeadToolResult,
    describeInputChannelEvent,
    SESSION_STATE_EVENTS_ENV,
    type BackgroundTaskInfo,
    type BackgroundWaitSnapshot,
} from '../services/agent-sdk-input-channel';
import { QUEUE_RUN_DISALLOWED_BUILT_INS, queueRunTools, withDetachGuard, withSoftInterruptHold } from '../utils/agentSdkQueueRun';
import { SoftInterruptRegistry, withHeldForPrefix } from '../services/softInterrupt';
import { perPromptUsage, snapshotOf } from '../utils/agentSdkUsage';
import { agentSdkUsageSnapshot, recordAgentSdkUsageSnapshot } from '../services/agentSdkUsageSnapshots';
import { currentQueueItemId } from '../services/userWaits';
import { backgroundWaitMessageText, stillRunningHint, type BackgroundWaitControl, type BackgroundWaitState, type BackgroundWorkItem } from '../utils/backgroundWait';
import { workspaceInstructions } from '../utils/agentInstructions';
import { agentSpawnEnv } from '../utils/loginShellEnv';

/** A CLI background task as the background wait names it. */
function taskWorkItem(t: BackgroundTaskInfo): BackgroundWorkItem {
    return {
        id: t.taskId,
        kind: 'task',
        description: t.description || t.taskType,
        ...(t.command ? { command: t.command } : {}),
        ...(t.outputFile ? { outputFile: t.outputFile } : {}),
    };
}

/** The channel's wait as the queue item keeps it, or undefined when it is not waiting. */
function backgroundWaitStateOf(snapshot: BackgroundWaitSnapshot | undefined): BackgroundWaitState | undefined {
    if (!snapshot) { return undefined; }
    return {
        since: new Date(snapshot.since).toISOString(),
        limitMinutes: snapshot.limitMs / 60_000,
        ...(snapshot.limitFrom !== snapshot.since ? { limitFrom: new Date(snapshot.limitFrom).toISOString() } : {}),
        ...(snapshot.unlimited ? { unlimited: true as const } : {}),
        items: snapshot.tasks.map(taskWorkItem),
    };
}

// Re-export the pure retry-decision API so existing consumers
// (`anthropic-handler.ts`) can keep importing it from this transport module.
export {
    isUnknownSessionError,
    planAgentSdkRetry,
    DEFAULT_TRANSPORT_RETRY_TEMPLATE,
    selectTransportRetryTemplateBody,
};
export type { AgentSdkRetryPlan };

// Re-export the interactive-questions default so the handler can resolve
// the fallback template from one place.
export { DEFAULT_INTERACTIVE_QUESTIONS_TEMPLATE };

// ============================================================================
// Context — provided by AnthropicHandler.sendMessage when it delegates here
// ============================================================================

/**
 * Per-call context the handler injects so this transport can reuse the
 * handler's approval gate, tool trail, and trail-logging identifiers.
 */
export interface AgentSdkTransportContext {
    /** Await approval for a write tool (identical semantics to direct path). */
    requestApproval: (req: AnthropicToolApprovalRequest) => Promise<boolean>;
    /** Session-scoped approval bypass set (shared with direct path). */
    sessionApprovals: Set<string>;
    /** Round-aware tool trail shared with the direct path. */
    toolTrail: ToolTrail;
    /** Monotonic round number for this send call. */
    round: number;
    /** Quest id for trail path resolution. */
    questId: string;
    /** VS Code session id. */
    windowId: string;
    /** The trail subsystem of the session the query runs in (its files go to that session's storage). */
    trailSubsystem?: TrailSubsystem;
    /** Unique id for this request in the raw trail. */
    requestId: string;
}

export interface AgentSdkSendParams {
    configuration: AnthropicConfiguration;
    tools: SharedToolDefinition[];
    /** Fully-resolved system prompt (profile + placeholders; no memory injection). */
    systemPrompt: string;
    /** Fully-expanded user message (already wrapped with any `anthropicUserMessage` template). */
    userText: string;
    /** Caller-selected cancellation token. */
    cancellationToken?: vscode.CancellationToken;
    /** Handler-level injected context. */
    context: AgentSdkTransportContext;
    /**
     * Profile-level approval gate. `never` skips the gate and forces the
     * SDK permissionMode to `bypassPermissions`. Session-wide elevation of
     * a single call is offered at the approval bar, not configured here.
     * Defaults to `always`.
     */
    toolApprovalMode?: ToolApprovalMode;
    /** Profile-level override: enable Claude Code's built-in tool preset (Read, Write, Bash, …). */
    useBuiltInTools?: boolean;
    /** The profile's system prompt replaces Claude Code's (default) or is appended to it (CC-15). */
    systemPromptMode?: SystemPromptMode;
    /** The profile's setting sources; when set they win over the configuration's `agentSdk.settingSources` (CC-15). */
    settingSources?: SettingSource[];
    /** Claude Code's subagent definitions for the SDK's `agents` option (CC-11); none when empty. */
    agents?: Record<string, SdkAgentDefinition>;
    /**
     * Claude Code's command hooks of the three settings files (CC-12). Those
     * of a setting source the SDK loads it runs itself; the rest go to its
     * `hooks` option as callbacks, so every hook runs once.
     */
    claudeHooks?: CommandHook[];
    /** A status-line message: the SDK's own sub-agents starting, calling tools, ending. */
    onStatus?: (text: string) => void;
    /** Every top-level tool call, by name, as the model makes it. */
    onToolUse?: (toolName: string) => void;
    /**
     * A prompt-queue run: detaching Bash commands are refused, and
     * `tomAi_runCommandStream` / `Monitor` are not offered (utils/agentSdkQueueRun.ts),
     * so all its background work is the CLI's, which the turn waits for.
     */
    queueRun?: boolean;
    /** The longest the turn waits for its background tasks, in ms (utils/backgroundWait.ts). Default 6 hours; 0 = no wait. */
    backgroundLimitMs?: number;
    /** The background wait's state while the turn waits, `undefined` when it ends. */
    onBackgroundWait?: (state: BackgroundWaitState | undefined) => void;
    /**
     * The background-work reminder (vscimpb143): when the turn ends its answer while its background tasks run and
     * the wait begins, the text this answers (undefined: none) goes into the same turn as a user message, so the
     * agent waits for the work actively. Once per wait; the wait itself goes on as before.
     */
    backgroundReminder?: (state: BackgroundWaitState) => string | undefined;
    /** The controls of the background wait (Wait without limit, Keep waiting, Stop waiting) while the send runs; `undefined` when it ends. */
    onBackgroundWaitControl?: (control: BackgroundWaitControl | undefined) => void;
    /** The profile's thinking and effort as the SDK takes them (src/utils/thinkingAndEffort.ts). */
    thinkingOptions?: AgentSdkThinkingOptions;
    /**
     * Optional live-trail writer — when set, the transport emits
     * thinking / tool_use / assistant text events into it as the
     * stream arrives so the user can follow along in the MD Browser.
     * Owned by the handler; no ownership semantics for this module.
     */
    liveTrail?: {
        appendThinking(text: string): void;
        appendAssistantText(text: string): void;
        beginToolCall(toolName: string, input: unknown, replayKey: string): void;
        appendToolResult(resultPreview: string, fullLength: number): void;
        /** Record a transient-failure retry mid-turn (status line + cause). */
        appendRetry(message: string, cause?: string): void;
        /** A transport notice, e.g. waiting for background tasks. */
        appendNotice(message: string): void;
        /** Record the turn's token / cost accounting, just before it ends. */
        appendUsage(usage: LiveTrailUsage): void;
    };
    /**
     * When provided, passed as `resume` to the SDK so the agent continues a
     * previous session (Claude Code's own continuity mechanism). Typically
     * populated from the per-window session-id file when the configuration
     * uses `historyMode: 'sdk-managed'`. Ignored when the stored id
     * doesn't match anything the SDK recognises — the SDK silently starts
     * a new session in that case.
     */
    resumeSessionId?: string;
    /**
     * Resume `resumeSessionId` as a fork (`forkSession`): the agent sees that
     * conversation, the resumed session itself is left unchanged. Set for a
     * named session started from its base (src/utils/agentSdkSessions.ts).
     * Only the attempt that resumes the original id forks; a retry resuming
     * the fork it produced continues it.
     */
    forkSession?: boolean;
    /**
     * Fires the instant the SDK's init `system` message arrives (or a
     * later stream message if the init was missed). The handler uses
     * this to persist the session id *early* — waiting until the end of
     * the call was the old behavior, but a stream that gets cancelled
     * (window reload, user abort) would then leave the sdk-managed
     * session-id file stale and every subsequent prompt would fork a
     * new Claude Code session. Saving early means we at worst lose the
     * trailing turns of a cancelled stream, not the whole session.
     */
    onSessionIdCaptured?: (sessionId: string) => void;
    /**
     * The id passed as `resume` names a conversation Claude Code does not have
     * ("No conversation found with session ID", isUnknownSessionError): the
     * caller forgets the stored id. The transport then retries once on a fresh
     * session with the original prompt, whatever `retry` allows.
     */
    onStaleSession?: (sessionId: string) => void;
    /**
     * The session the query runs in, when it takes updates: while it runs, a
     * chat send into this session can go in as another user message of the
     * running prompt (services/agentSdkLiveInputs.ts). Omitted for internal
     * one-shot calls.
     */
    liveInputSession?: string;
    /**
     * When true, automatically include `'project'` in `settingSources` if
     * a CLAUDE.md exists at the workspace root. This is how the SDK picks
     * up CLAUDE.md and the project-level settings file. Requested by the
     * handler's SDK-managed path; ignored on other paths (which use
     * whatever the configuration specifies).
     */
    autoLoadProjectSettings?: boolean;
    /**
     * Automatic retry of failed Agent SDK attempts (spec: anthropic_sdk
     * §18, "Anthropic Transport Retry"). When omitted, a failed stream
     * throws to the caller on the first attempt (legacy behavior).
     *
     * On a retryable failure the transport either:
     *   - **resumes** the failed session and sends `buildContinuationPrompt
     *     (errorText)` so the agent can pick up where it left off, or
     *   - **restarts on a fresh session** (no `resume`) replaying the
     *     original prompt — used when no session id is known yet or the
     *     error indicates the session id is unusable ("no session" /
     *     "unknown session id").
     *
     * The decision is made by {@link planAgentSdkRetry}.
     */
    retry?: {
        /** Total attempts including the first. `<= 1` disables retry. */
        maxAttempts: number;
        /**
         * Builds the continuation prompt for a *resumed* retry from the
         * error text of the failed attempt. Fresh-session retries replay
         * the original `userText` instead (the new session has no context
         * a continuation prompt could reference).
         */
        buildContinuationPrompt: (errorText: string) => string;
        /**
         * Time budget (ms) for riding out *transient backend-busy* errors
         * (HTTP 429 / 529 / 5xx / overloaded). Maps from the Anthropic
         * profile's `retryMaxTotalWaitMinutes`. While a busy error keeps
         * recurring the loop retries with exponential backoff until this budget
         * is spent — independent of `maxAttempts`, which only bounds the
         * non-busy "resume interrupted work" retries. Omit / `0` to keep the
         * legacy count-only behavior.
         */
        maxTotalWaitMs?: number;
        /** Initial backoff delay before the first busy retry (ms). Default 1000. */
        initialDelayMs?: number;
        /** Cap on a single backoff step (ms). Default 5 minutes. */
        maxDelayMs?: number;
        /**
         * Called before each busy-retry backoff sleep with a UI-ready status
         * line (the Anthropic panel binds this to the status line under the
         * prompt input, mirroring the direct-SDK `withRetryBudget` path).
         */
        onRetryStatus?: (message: string) => void;
        /**
         * Delay before the single retry an authentication failure gets (ms).
         * Default {@link AUTH_RETRY_DELAY_MS}; tests pass 0.
         */
        authRetryDelayMs?: number;
    };
    /**
     * Called once when the transport gives up on a failure the user has to
     * act on (expired login, billing, invalid request), with a one-line
     * message naming the cause and what to do. A queued prompt otherwise just
     * stops; the handler forwards this to a VS Code / Telegram notification.
     */
    onFailureNotice?: (message: string) => void;
    /**
     * Interception of the SDK's built-in `AskUserQuestion` tool (spec §18,
     * "Anthropic Interactive Questions"). Only relevant when
     * `useBuiltInTools` is on — the tool exists nowhere else. When omitted,
     * the questions are answered with the built-in autonomous fallback.
     *
     *  - `enabled`           → show a VS Code QuickPick per question and feed
     *    the user's selections back as the tool result.
     *  - else / on dismissal → return `buildFallbackText(questionsDigest)`,
     *    which tells the agent to proceed autonomously.
     *
     * NOTE: the interception runs inside `canUseTool`, which the SDK does
     * NOT fire when `toolApprovalMode === 'never'` (that forces
     * `bypassPermissions`). With approval bypassed the questions are not
     * intercepted and revert to the SDK's headless behavior.
     */
    interactiveQuestions?: {
        /** When true, prompt the user; otherwise always use the fallback. */
        enabled: boolean;
        /**
         * Builds the fallback tool-result text from a human-readable digest
         * of the (skipped) questions. Used when `enabled` is false and when
         * the user dismisses the interactive picker.
         */
        buildFallbackText: (questionsDigest: string) => string;
    };
}

export interface AgentSdkResult {
    text: string;
    turnsUsed: number;
    toolCallCount: number;
    stopReason?: string;
    /** Session id returned by the SDK's init/result messages; used by the
     *  handler to persist continuity for the next call in sdk-managed mode. */
    sessionId?: string;
    /** The turn's token counts (cache reads and writes included), from the SDK's result message. */
    usage?: LiveTrailTokenCounts;
    /** The turn ended with background work still running (the limit, or the user stopped waiting). */
    backgroundLeft?: true;
}

// ============================================================================
// MCP server name — the SDK prefixes tool names as `mcp__{server}__{tool}`
// when surfacing them to the model and to `canUseTool`. We strip this prefix
// before looking up a tool's `requiresApproval` flag.
// ============================================================================

const MCP_SERVER_NAME = 'tom-ai';

// ============================================================================
// Tool adapter — SharedToolDefinition[] -> MCP tools with full trail + trail
//
// JSON Schema -> Zod raw shape conversion lives in `../utils/jsonSchemaToZod`,
// shared with the standalone MCP server so the two converters cannot drift.
// ============================================================================

function buildMcpServer(
    sdk: AgentSdkModule,
    tools: SharedToolDefinition[],
    ctx: AgentSdkTransportContext,
) {
    const mcpTools = tools.map((def) =>
        sdk.tool(
            def.name,
            def.description,
            toRawShape(def.inputSchema),
            // In the send's own context (qr5): its queue item, run, process
            // position, role, session and ask owner, whatever context the SDK
            // calls the handler from.
            bindToCallContext(answersRestart(
            // Plan mode is checked here too: under bypassPermissions (Tool
            // Approval "Never", every queued prompt) the SDK runs these
            // handlers without asking canUseTool.
            heldAtResult(def.name, planModeGated(def, wrapToolWithTrail(
                def,
                {
                    writeRequest: (name, input) => {
                        TrailService.instance.writeRawToolRequest(
                            ctx.trailSubsystem ?? ANTHROPIC_SUBSYSTEM,
                            { id: `${ctx.requestId}-${name}-${Date.now()}`, name, input },
                            ctx.windowId,
                            ctx.questId,
                        );
                    },
                    writeAnswer: ({ name, input, result, durationMs, error }) => {
                        TrailService.instance.writeRawToolAnswer(
                            ctx.trailSubsystem ?? ANTHROPIC_SUBSYSTEM,
                            { name, result, durationMs, error },
                            ctx.windowId,
                            ctx.questId,
                        );
                        ctx.toolTrail.add({
                            timestamp: new Date().toISOString().slice(11, 19),
                            round: ctx.round,
                            toolName: name,
                            inputSummary: summarizeInput(input),
                            result,
                            durationMs,
                            error,
                        });
                    },
                },
                () => ({ source: 'anthropic', requestId: ctx.requestId }),
                'agentSdk',
            ))))),
        ),
    );

    // Why `alwaysLoad`: since SDK 0.3.142 MCP servers connect in the background
    // and their tools are deferred behind tool search, so a turn-1 prompt can be
    // built before this server is ready — and every extension tool lives here.
    // `alwaysLoad` both un-defers the tools and blocks startup until the server
    // is connected, restoring the pre-0.3 guarantee that they exist on turn 1.
    return sdk.createSdkMcpServer({
        name: MCP_SERVER_NAME,
        version: '1.0.0',
        tools: mcpTools,
        alwaysLoad: true,
    });
}

/**
 * `handler`, run in the async context it is bound in, whatever context it is
 * called from (qr5). The SDK calls an MCP tool handler from its own message
 * handling, whose async context is that of whoever created the stream it reads
 * — an earlier send of the same session (a walk item before a plain prompt),
 * or another session's. Bound when the send builds its MCP server, a tool call
 * reads the send's own context: its queue item (the claim, `filed_by`), run,
 * process position, role, session (its tool trail) and ask and command owner —
 * every `AsyncLocalStorage` value at once.
 */
export function bindToCallContext<H extends (...args: never[]) => Promise<unknown>>(handler: H): H {
    const inBindingContext = AsyncLocalStorage.snapshot();
    return ((...args: Parameters<H>) => inBindingContext(() => handler(...args))) as unknown as H;
}

/**
 * A tom-ai tool handler that answers {@link WINDOW_RESTART_NOTE} when the window
 * goes away before it is done (pefix14): the agent reads that the window is
 * restarting, not Claude Code's "the user doesn't want to take this action".
 */
export function answersRestart<H extends (...args: never[]) => Promise<unknown>>(handler: H): H {
    return ((...args: Parameters<H>) => raceWindowShutdown(
        handler(...args) as Promise<unknown>,
        () => ({ content: [{ type: 'text', text: WINDOW_RESTART_NOTE }], isError: true }),
    )) as unknown as H;
}

/** A permission request still open when the window goes away is denied with {@link WINDOW_RESTART_NOTE} (pefix14). */
export function permissionAnswersRestart(canUseTool: CanUseTool): CanUseTool {
    return (toolName, input, options) => raceWindowShutdown(
        canUseTool(toolName, input, options),
        (): PermissionResult => ({ behavior: 'deny', message: WINDOW_RESTART_NOTE }),
    );
}

/** Every callback of an SDK hook map bound to the send's context ({@link bindToCallContext}). */
export function bindHooks<M extends object>(hooks: M): M {
    const out: Record<string, unknown> = {};
    for (const [event, entries] of Object.entries(hooks as Record<string, unknown>)) {
        out[event] = Array.isArray(entries)
            ? entries.map((entry: { hooks?: Array<(...args: never[]) => Promise<unknown>> }) => (Array.isArray(entry?.hooks)
                ? { ...entry, hooks: entry.hooks.map((h) => bindToCallContext(h)) }
                : entry))
            : entries;
    }
    return out as M;
}

/**
 * An MCP tool handler whose result a soft interrupt holds (vscimpb112): the
 * extension's tools are hold points in their handlers; the held-for line goes
 * before the result's text when it was held longer than a minute.
 */
export function heldAtResult<H extends (...args: never[]) => Promise<unknown>>(toolName: string, handler: H): H {
    return (async (...args: Parameters<H>) => {
        const result = await handler(...args) as { content?: Array<{ type?: string; text?: string }> } | undefined;
        const text = Array.isArray(result?.content) ? result!.content.map((c) => (c?.type === 'text' ? String(c.text ?? '') : '')).join('') : result;
        const release = await SoftInterruptRegistry.instance.holdAt(currentQueueItemId(), toolName, text);
        if (release.prefix && result && Array.isArray(result.content)) {
            return { ...result, content: [{ type: 'text', text: release.prefix }, ...result.content] };
        }
        return result;
    }) as unknown as H;
}

/** The answer canUseTool hands back for AskUserQuestion, held by a soft interrupt like any tool result (vscimpb112). */
async function heldAnswer(answer: string): Promise<string> {
    return withHeldForPrefix(answer, await SoftInterruptRegistry.instance.holdAt(currentQueueItemId(), 'AskUserQuestion', answer));
}

/** An MCP tool handler that answers the plan-mode refusal instead of running while plan mode forbids it. */
function planModeGated<H extends (...args: never[]) => Promise<unknown>>(def: SharedToolDefinition, handler: H): H {
    return (async (...args: Parameters<H>) => {
        const refusal = planModeRefusalFor(def.name, def);
        if (refusal) { return { content: [{ type: 'text', text: refusal }], isError: true }; }
        return handler(...args);
    }) as unknown as H;
}

// ============================================================================
// canUseTool bridge — routes write tools through our approval gate
// ============================================================================

/**
 * Strip the `mcp__{server}__` prefix the SDK adds to MCP tool names before
 * handing them to `canUseTool`. Built-in tools (Bash, Read, ...) don't have
 * this prefix — we leave those names untouched, but because we disable
 * built-ins via `tools: []` they should never reach this callback anyway.
 */
function stripMcpPrefix(toolName: string): string {
    const match = /^mcp__[^_]+__(.+)$/.exec(toolName);
    return match ? match[1] : toolName;
}

function makeCanUseTool(
    tools: SharedToolDefinition[],
    ctx: AgentSdkTransportContext,
    approvalMode: ToolApprovalMode = 'always',
    interactiveQuestions?: AgentSdkSendParams['interactiveQuestions'],
): CanUseTool {
    return async (toolName, input): Promise<PermissionResult> => {
        const bare = stripMcpPrefix(toolName);

        // Built-in `AskUserQuestion`: a headless run has no TTY, so the SDK
        // would otherwise surface the unanswered questions as final text and
        // stall. Intercept it here — `canUseTool`'s deny `message` is fed
        // back to the model as the tool result, so we return either the
        // user's selections (interactive) or the autonomous fallback.
        if (isAskUserQuestionTool(bare)) {
            const parsed = parseAskUserQuestionInput(input);
            if (parsed) {
                // Journal every AskUserQuestion the model raises, as the ask
                // tools do — answered, dismissed, or auto-answered because
                // interactive questions are off. Diagnostics only: a journal
                // failure must never cost the model its answer.
                const askedAt = Date.now();
                const journal = (outcome: AskUserQuestionOutcome) => {
                    try {
                        appendQuestionLogEntry(buildAskUserQuestionLogEntry(parsed, outcome, askedAt, Date.now()));
                    } catch {
                        // diagnostics only
                    }
                };
                // With `choices` the questions go to the question panel, whose buttons
                // make process moves (utils/askChoices.ts); it journals the exchange
                // itself, and a refused choice comes back as the answer.
                const choices = askUserQuestionChoices(input);
                if (choices && interactiveQuestions?.enabled) {
                    const { askUserWithChoices } = await import('./askUser-handler.js');
                    const answer = await askUserWithChoices({ questions: questionsForPanel(parsed), choices: choices as AskChoice[] });
                    return { behavior: 'deny', message: await heldAnswer(answer) };
                }
                if (interactiveQuestions?.enabled) {
                    const answers = await collectInteractiveAnswers(liveUserPrompter, parsed);
                    if (answers !== null) {
                        journal({ kind: 'answered', text: answers });
                        return { behavior: 'deny', message: await heldAnswer(answers) };
                    }
                    journal({ kind: 'dismissed' });
                    // User dismissed → fall through to the autonomous fallback.
                } else {
                    journal({ kind: 'autonomous' });
                }
                const fallback = interactiveQuestions
                    ? interactiveQuestions.buildFallbackText(summarizeQuestions(parsed))
                    : DEFAULT_INTERACTIVE_QUESTIONS_TEMPLATE.replace('${questions}', summarizeQuestions(parsed));
                return { behavior: 'deny', message: await heldAnswer(fallback) };
            }
            // Unrecognised payload — let the SDK handle it as before.
            return { behavior: 'allow', updatedInput: input };
        }

        const def = tools.find((t) => t.name === bare);

        // Plan mode (CC-3, CC-27). The SDK's own ExitPlanMode is a proposal
        // like tomAi_exitPlanMode: the user decides whether plan mode ends.
        if (bare === 'ExitPlanMode' && isPlanModeActive()) {
            const plan = typeof (input as { plan?: unknown }).plan === 'string' ? (input as { plan: string }).plan : '';
            const answer = JSON.parse(await exitPlanModeImpl({ plan })) as { accepted?: boolean; note?: string; error?: string; feedback?: string };
            return answer.accepted
                ? { behavior: 'allow', updatedInput: input }
                : { behavior: 'deny', message: [answer.error ?? answer.note, answer.feedback ? `The user: ${answer.feedback}` : ''].filter(Boolean).join(' ') };
        }
        const planRefusal = planModeRefusalFor(bare, def);
        if (planRefusal) {
            return { behavior: 'deny', message: planRefusal };
        }

        // Claude Code's own built-ins (useBuiltInTools): the writers ask under
        // the profile's Tool Approval like the tomAi_* writers, the readers
        // run unasked (CC-2, utils/agentSdkPermissionMode.ts).
        if (!def) {
            const asks = toolNeedsApproval(approvalMode, bare, undefined);
            if (!asks || ctx.sessionApprovals.has(bare)) {
                return { behavior: 'allow', updatedInput: input };
            }
            const approvedBuiltIn = await ctx.requestApproval({
                toolUseId: `${ctx.requestId}-${bare}-${Date.now()}`,
                toolName: bare,
                inputSummary: builtInApprovalSummary(bare, input),
            });
            return approvedBuiltIn
                ? { behavior: 'allow', updatedInput: input }
                : { behavior: 'deny', message: `Tool "${bare}" was denied by the user.` };
        }

        const needsApproval = toolNeedsApproval(approvalMode, bare, def);

        if (!needsApproval || ctx.sessionApprovals.has(bare)) {
            return { behavior: 'allow', updatedInput: input };
        }

        const approved = await ctx.requestApproval({
            toolUseId: `${ctx.requestId}-${bare}-${Date.now()}`,
            toolName: bare,
            inputSummary: summarizeToolInput(def, input),
        });
        if (!approved) {
            return {
                behavior: 'deny',
                message: `Tool "${bare}" was denied by the user.`,
            };
        }
        // Session-wide elevation is handled at the approval bar via the
        // handler's handleApprovalResponse + this.sessionApprovals set;
        // no action needed here.
        return { behavior: 'allow', updatedInput: input };
    };
}

// ============================================================================
// Main entry point
// ============================================================================

/**
 * Run a query through the Claude Agent SDK and map its message stream onto
 * our raw trail + tool trail, returning an `AnthropicSendResult`.
 *
 * The SDK handles per-request retries, caching, and compaction internally.
 * This wrapper adds an outer retry loop (spec §18, "Anthropic Transport
 * Retry") that resumes the failed session with a continuation prompt — or
 * restarts on a fresh session when the session id is missing/unusable —
 * driven by {@link planAgentSdkRetry}. With no `params.retry` (or
 * `maxAttempts <= 1`) it behaves exactly as a single attempt.
 */
export async function runAgentSdkQuery(params: AgentSdkSendParams): Promise<AgentSdkResult> {
    requireAgentSdkCli();
    const maxAttempts = Math.max(1, params.retry?.maxAttempts ?? 1);
    const maxTotalWaitMs = params.retry?.maxTotalWaitMs;
    let attemptResumeSessionId = params.resumeSessionId;
    let attemptPrompt = params.userText;
    let attemptsMade = 0;
    // Tracked only across *busy* failures: when the first transient overload
    // hit, and how many busy retries we have spaced out so far (for backoff).
    let firstBusyFailureAt: number | undefined;
    let busyRetryIndex = 0;
    let authRetriesMade = 0;
    // A resume of a conversation Claude Code no longer has is recovered once,
    // outside the retry budget: forget the id, start a fresh session.
    let staleSessionRecovered = false;

    for (;;) {
        attemptsMade++;
        const sessionOut: { capturedSessionId?: string } = {};
        const rateLimitOut: { info?: SdkRateLimitInfoLike } = {};
        try {
            return await runAgentSdkAttempt(params, {
                userText: attemptPrompt,
                resumeSessionId: attemptResumeSessionId,
                sessionOut,
                rateLimitOut,
            });
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            if (attemptResumeSessionId && !staleSessionRecovered && isUnknownSessionError(errorMessage)
                && params.cancellationToken?.isCancellationRequested !== true) {
                staleSessionRecovered = true;
                const stale = attemptResumeSessionId;
                try { params.onStaleSession?.(stale); } catch { /* forgetting the id is best-effort; the retry goes on */ }
                const status = `The session ${stale} no longer exists in Claude Code — starting a new session (the stored id is forgotten)`;
                params.retry?.onRetryStatus?.(status);
                params.liveTrail?.appendRetry(status, errorMessage);
                toolLog(`[retry] ${status} — cause: ${errorMessage}`);
                attemptResumeSessionId = undefined;
                attemptPrompt = params.userText;
                attemptsMade--;
                continue;
            }
            const now = Date.now();
            // What the stream said before the child exited (see
            // agent-sdk-failure.ts); `err` already leads with it.
            const failure = failureOf(err);
            const failureNonRetryable = isNonRetryableFailure(failure);
            // When the SDK told us the subscription window is exhausted we know
            // *exactly* when a retry can be accepted, so schedule against that
            // instead of guessing with exponential backoff.
            const rateLimitWaitMs = computeRateLimitWaitMs(rateLimitOut.info, now);
            // A rejected window is a "busy" condition even when the resulting
            // error text does not look like one — otherwise the reset-aware
            // path below would never engage for it.
            const errorIsBusy = !failureNonRetryable
                && (isRetryableBusyError(err) || rateLimitWaitMs !== undefined || isBusyFailure(failure));
            if (errorIsBusy && firstBusyFailureAt === undefined) {
                firstBusyFailureAt = now;
            }
            const elapsedMs = firstBusyFailureAt === undefined
                ? 0
                : now - firstBusyFailureAt;
            const plan = planAgentSdkRetry({
                attemptsMade,
                maxAttempts,
                errorMessage,
                resumeSessionId: attemptResumeSessionId,
                capturedSessionId: sessionOut.capturedSessionId,
                cancelled: params.cancellationToken?.isCancellationRequested === true,
                errorIsBusy,
                elapsedMs,
                maxTotalWaitMs,
                rateLimitWaitMs,
                failureNonRetryable,
                failureKind: failure?.kind,
                authRetriesMade,
            });
            if (plan.kind === 'give-up') {
                if (failureNonRetryable && failure && params.cancellationToken?.isCancellationRequested !== true) {
                    const advice = failureAdvice(failure.kind);
                    const notice = `Anthropic request failed: ${failure.kind} — ${failure.detail}${advice ? `. ${advice}` : ''}`;
                    toolLog(`[retry] giving up without retrying (cause cannot succeed until the user acts): ${errorMessage}`);
                    try { params.onFailureNotice?.(notice); } catch { /* notification is best-effort */ }
                }
                if (rateLimitWaitMs !== undefined) {
                    const status = `Anthropic ${describeRateLimit(rateLimitOut.info, now)} — the window does not reset within the ${formatRetryDuration(maxTotalWaitMs ?? 0)} retry budget; giving up`;
                    params.retry?.onRetryStatus?.(status);
                    params.liveTrail?.appendRetry(status, errorMessage);
                    toolLog(`[retry] ${status} — cause: ${errorMessage}`);
                } else if (errorIsBusy && typeof maxTotalWaitMs === 'number' && maxTotalWaitMs > 0) {
                    toolLog(`[retry] Anthropic API busy (Agent SDK) — budget exhausted after ${formatRetryDuration(elapsedMs)} over ${attemptsMade} attempt(s); giving up: ${errorMessage}`);
                }
                throw err;
            }
            const resumeNote = plan.kind === 'retry-fresh' ? 'fresh session' : 'resuming session';
            if (plan.kind === 'retry-fresh') {
                // No usable session — restart from scratch, replaying the
                // original prompt so the new session has full context.
                attemptResumeSessionId = undefined;
                attemptPrompt = params.userText;
            } else {
                // Resume the live session and continue with a prompt that
                // tells the agent what went wrong.
                attemptResumeSessionId = plan.sessionId;
                attemptPrompt = params.retry
                    ? params.retry.buildContinuationPrompt(errorMessage)
                    : params.userText;
            }
            // Space out busy retries. A known subscription-window reset gives an
            // exact instant to retry at and always wins — even with no time
            // budget configured, because hammering before the reset can only
            // produce more rejections. Otherwise fall back to exponential
            // backoff bounded by the remaining budget; non-busy "resume
            // interrupted work" retries keep the legacy immediate behavior.
            // Either way, mirror the retry into the live-trail so the user sees
            // the error + retry without opening the Tom Tool Log.
            if (failureNonRetryable) {
                // The one authentication retry planAgentSdkRetry allows: the
                // CLI's token refresh can recover on its own, so wait a little
                // rather than fail the same way at once.
                authRetriesMade++;
                const delayMs = params.retry?.authRetryDelayMs ?? AUTH_RETRY_DELAY_MS;
                const status = `${failure?.kind ?? 'authentication failure'} — retrying once in ${formatRetryDuration(delayMs)} (attempt ${attemptsMade + 1}, ${resumeNote})`;
                params.retry?.onRetryStatus?.(status);
                params.liveTrail?.appendRetry(status, errorMessage);
                toolLog(`[retry] ${status} — cause: ${errorMessage}`);
                await sleepCancellable(delayMs, params.cancellationToken);
            } else if (rateLimitWaitMs !== undefined) {
                const status = `Anthropic ${describeRateLimit(rateLimitOut.info, now)} — retrying in ${formatRetryDuration(rateLimitWaitMs)} (attempt ${attemptsMade + 1}, ${resumeNote})`;
                params.retry?.onRetryStatus?.(status);
                params.liveTrail?.appendRetry(status, errorMessage);
                toolLog(`[retry] ${status} — cause: ${errorMessage}`);
                await sleepCancellable(rateLimitWaitMs, params.cancellationToken);
            } else if (errorIsBusy && typeof maxTotalWaitMs === 'number' && maxTotalWaitMs > 0) {
                const remainingBudgetMs = maxTotalWaitMs - elapsedMs;
                const waitMs = Math.min(
                    computeBackoffMs(busyRetryIndex, {
                        initialDelayMs: params.retry?.initialDelayMs,
                        maxDelayMs: params.retry?.maxDelayMs,
                    }),
                    Math.max(0, remainingBudgetMs),
                );
                busyRetryIndex++;
                const status = `Anthropic API busy (Agent SDK) — retrying in ${formatRetryDuration(waitMs)} (attempt ${attemptsMade + 1}, ${formatRetryDuration(elapsedMs)} / ${formatRetryDuration(maxTotalWaitMs)} elapsed, ${resumeNote})`;
                params.retry?.onRetryStatus?.(status);
                params.liveTrail?.appendRetry(status, errorMessage);
                toolLog(`[retry] ${status} — cause: ${errorMessage}`);
                await sleepCancellable(waitMs, params.cancellationToken);
            } else {
                // Immediate retry (non-busy resume-interrupted-work, or a busy
                // error with no time budget configured). No backoff sleep, but
                // still surface it so the trail records the failure.
                const note = `Retrying after error (attempt ${attemptsMade + 1}, ${resumeNote})`;
                params.liveTrail?.appendRetry(note, errorMessage);
                toolLog(`[retry] ${note} — cause: ${errorMessage}`);
            }
        }
    }
}

/** Cancellable sleep — rejects with `Cancelled` when the token fires. */
function sleepCancellable(ms: number, ct?: vscode.CancellationToken): Promise<void> {
    if (ms <= 0) { return Promise.resolve(); }
    return new Promise((resolve, reject) => {
        const t = setTimeout(resolve, ms);
        ct?.onCancellationRequested(() => {
            clearTimeout(t);
            reject(new Error('Cancelled'));
        });
    });
}

/**
 * One Agent SDK attempt: streams the query, mirrors it to the raw + tool
 * trail, and either returns the result or throws on stream error. The
 * `attempt` argument carries the per-attempt prompt + resume id (which the
 * retry loop varies between attempts) and two out-holders the attempt fills
 * from the stream: `sessionOut` with the captured session id so the loop can
 * resume it on failure, and `rateLimitOut` with the last subscription
 * rate-limit state so the loop can schedule the retry against its reset.
 */
async function runAgentSdkAttempt(
    params: AgentSdkSendParams,
    attempt: {
        userText: string;
        resumeSessionId?: string;
        sessionOut: { capturedSessionId?: string };
        rateLimitOut?: { info?: SdkRateLimitInfoLike };
    },
): Promise<AgentSdkResult> {
    const { configuration, tools, systemPrompt, cancellationToken, context } = params;
    const { userText } = attempt;

    const sdk = await loadSdk();
    // A queue run offers no tool whose work would run on outside the CLI's background tasks.
    const offeredTools = params.queueRun === true ? queueRunTools(tools) : tools;
    const mcpServer = buildMcpServer(sdk, offeredTools, context);
    const approvalMode = params.toolApprovalMode ?? 'always';
    // Bound to the send's context like the tool handlers (qr5): its approvals and questions are the send's own.
    const canUseToolFn = bindToCallContext(permissionAnswersRestart(makeCanUseTool(offeredTools, context, approvalMode, params.interactiveQuestions)));

    // The prompt goes in as a stream that stays open until the CLI is really
    // done — see agent-sdk-input-channel.ts for why a string prompt killed
    // every tomAi_* call made after the query's first result.
    const input: QueryInputChannel = new QueryInputChannel(userText, {
        // Background tasks still running when the model ends its turn: the turn
        // waits while the CLI lists them, at most this long.
        ...(params.backgroundLimitMs !== undefined ? { backgroundLimitMs: params.backgroundLimitMs } : {}),
        onEvent: (event) => {
            const message = describeInputChannelEvent(event);
            toolLog(`[agent-sdk] ${message} (request ${context.requestId})`);
            params.liveTrail?.appendNotice(message);
            // The waiting state for the queue item (shown, and kept over a reload).
            try { params.onBackgroundWait?.(backgroundWaitStateOf(input.backgroundWait())); } catch { /* display only */ }
            // The wait begins: the background-work reminder goes into the same turn, once per wait (vscimpb143).
            if (event.kind === 'waiting' && params.backgroundReminder) {
                const state = backgroundWaitStateOf(input.backgroundWait());
                let text: string | undefined;
                try { text = state ? params.backgroundReminder(state) : undefined; } catch { text = undefined; }
                if (text && input.push(text)) {
                    toolLog(`[agent-sdk] sent the background-work reminder into the turn (request ${context.requestId})`);
                    params.liveTrail?.appendNotice('The turn ended while background work it started still runs: the queue sent the background-work reminder into the turn, so the agent waits for it actively.');
                }
            }
        },
        onClose: (reason) => toolLog(`[agent-sdk] input closed (${reason}) for request ${context.requestId}`),
    });
    // The user's controls of the wait (they do nothing while the channel does not wait).
    try {
        params.onBackgroundWaitControl?.({
            waitWithoutLimit: () => input.waitWithoutLimit(),
            keepWaiting: () => input.keepWaiting(),
            stop: () => input.stopWaiting(),
            // The user writes to the waiting turn: another user message of the running query; the wait goes on after its answer.
            message: (text) => {
                if (input.backgroundWait() === undefined) { return undefined; }
                const pushed = input.push(backgroundWaitMessageText(text));
                if (!pushed) { return undefined; }
                params.liveTrail?.appendNotice('The user wrote to the waiting turn; it answers, then the wait for its background work goes on.');
                return { answer: pushed.answer };
            },
        });
    } catch { /* display only */ }
    // While it runs, a chat send into its session can be an update to it.
    const unregisterLive = params.liveInputSession ? registerLiveQuery(params.liveInputSession, input) : undefined;
    const abortController = new AbortController();
    let stopPlanFollow: (() => void) | undefined;
    const cancelSub = cancellationToken?.onCancellationRequested(() => {
        input.close('cancelled');
        abortController.abort();
    });

    const maxTurns = configuration.agentSdk?.maxTurns ?? configuration.maxRounds;
    const configuredMode = (configuration.agentSdk?.permissionMode ?? 'default') as PermissionMode;
    // The profile's Tool Approval wins (utils/agentSdkPermissionMode.ts):
    // 'never' runs in bypassPermissions, so the SDK does not fire canUseTool
    // at all; 'always' never does, so a configured bypass runs in 'default'
    // and the extension's write tools ask for approval.
    // With Claude Code's built-ins on, a mode that lets them write unasked
    // (acceptEdits, auto) runs as default too.
    const builtInTools = params.useBuiltInTools === true;
    const baseMode: PermissionMode = effectivePermissionMode(approvalMode, configuredMode, builtInTools);
    // Plan mode (CC-3) also puts the SDK in its own plan permission mode, where
    // nothing writes and canUseTool is asked even on a bypassing profile; a
    // change during the send is passed on (setPermissionMode below).
    const permissionMode: PermissionMode = isPlanModeActive() ? 'plan' : baseMode;
    const modeOverride = permissionModeOverride(approvalMode, configuredMode, builtInTools);
    if (modeOverride) { toolLog(`[agent-sdk] ${modeOverride} (configuration ${configuration.id})`); }
    let settingSources: SettingSource[] = effectiveSettingSources(params.settingSources, configuration.agentSdk?.settingSources);
    let effectiveSystemPrompt = systemPrompt;
    // Auto-load workspace instructions when the handler asks for it
    // (SDK-managed mode; utils/agentInstructions.ts):
    //   1. CLAUDE.md in the workspace folder → include 'project' in settingSources;
    //      the SDK loads CLAUDE.md (and the files it imports) + .claude/settings.json.
    //   2. else AGENTS.md → its contents go into the system prompt.
    //   3. else nothing.
    if (params.autoLoadProjectSettings === true) {
        try {
            const applied = applyWorkspaceInstructions(layoutWorkspaceFolder() ?? '', settingSources, effectiveSystemPrompt);
            settingSources = applied.settingSources;
            effectiveSystemPrompt = applied.systemPrompt as typeof effectiveSystemPrompt;
        } catch { /* leave systemPrompt + settingSources as configured */ }
    }

    // Built-in tool preset: when the profile opts in, pass the Claude Code
    // preset so Read/Write/Edit/Bash/Grep/… become available. Otherwise
    // suppress all built-ins so only our MCP tools are exposed.
    const toolsOption: string[] | { type: 'preset'; preset: 'claude_code' } = params.useBuiltInTools === true
        ? { type: 'preset', preset: 'claude_code' }
        : [];

    // What the stream says about a failure, kept so a bare
    // "process exited with code 1" can be rethrown leading with the cause.
    const failureCollector = new FailureCauseCollector();

    let lastText = '';
    let totalToolCalls = 0;
    let stopReason: string | undefined;
    let turnsUsed = 0;
    /**
     * The model turns seen (top-level assistant messages, by message id): the rounds of a send
     * that ends without a result message (a cancel), instead of the configured maximum (qrfix3).
     */
    const seenTurns = new Set<string>();
    /** The turn's token counts, from the SDK's result message. */
    let usageTotals: LiveTrailTokenCounts | undefined;

    // Built-in tool tracking — when the profile opts into the Claude
    // Code preset (Read, Write, Bash, Grep, …), the SDK executes those
    // tools itself and we never hit the MCP wrapper that would normally
    // write raw trail files. We still see every `tool_use` in assistant
    // messages and the matching `tool_result` in synthetic user
    // messages, so we mirror the MCP wrapper's side effects (raw
    // trail + tool trail) from the stream. Keyed by tool_use.id so the
    // paired result can look its request up.
    interface PendingBuiltinCall {
        name: string;
        input: Record<string, unknown>;
        inputSummary: string;
        startedAt: number;
    }
    const pendingBuiltins = new Map<string, PendingBuiltinCall>();
    const isMcpToolName = (name: string): boolean => name.startsWith('mcp__');
    // Names of our own MCP tool calls by tool_use id, so a result that says
    // the call never reached the server can be logged with the tool's name.
    const ownToolPrefix = `mcp__${MCP_SERVER_NAME}__`;
    const ownToolNames = new Map<string, string>();
    // The SDK's own sub-agents (its Task tool) in the status line (CC-11).
    const subagentProgress = new SubagentProgress((line) => params.onStatus?.(line));

    try {
        // `cwd` anchors the SDK's filesystem lookups (CLAUDE.md,
        // `.claude/settings.json`, project-scoped settingSources, etc.)
        // to the VS Code workspace root. Without it the SDK defaults to
        // the extension host's process.cwd() — usually the user's home
        // or wherever VS Code was launched from — and would silently
        // find no CLAUDE.md even when 'project' is in settingSources.
        const workspaceCwd = layoutWorkspaceFolder();
        // The hooks the SDK will not load itself (their setting source is off).
        const sdkHooks = sdkHookCallbacks(
            (params.claudeHooks ?? []).filter((h) => !settingSources.includes(h.source)),
            { cwd: workspaceCwd ?? process.cwd() },
        );
        const queryOptions: Record<string, unknown> = {
            model: configuration.model,
            // Replace Claude Code's prompt, or append to it (its claude_code preset), as the profile chooses.
            systemPrompt: sdkSystemPromptOption(parseSystemPromptMode(params.systemPromptMode), effectiveSystemPrompt),
            maxTurns,
            permissionMode,
            settingSources,
            abortController,
            canUseTool: canUseToolFn,
            mcpServers: { [MCP_SERVER_NAME]: mcpServer },
            tools: toolsOption,
            ...(params.agents && Object.keys(params.agents).length > 0 ? { agents: params.agents } : {}),
            // A queue run refuses detaching Bash commands (a hook: canUseTool is not asked in bypass mode).
            ...(params.queueRun === true
                ? { hooks: bindHooks(withSoftInterruptHold(withDetachGuard(sdkHooks as Parameters<typeof withDetachGuard>[0]), `mcp__${MCP_SERVER_NAME}__`)), disallowedTools: [...QUEUE_RUN_DISALLOWED_BUILT_INS] }
                : (Object.keys(sdkHooks).length > 0 ? { hooks: bindHooks(sdkHooks) } : {})),
            // The installed Anthropic provider's Claude CLI for this platform.
            ...cliOption(),
            // Makes the CLI report `session_state_changed`, whose `idle` is the
            // signal the input channel closes on. `env` replaces the
            // subprocess environment, so the agent environment is spread in:
            // the login shell's PATH laid over this window's (agentenv1).
            env: { ...(await agentSpawnEnv()), [SESSION_STATE_EVENTS_ENV]: '1' },
            // The CLI's own stderr: the only account of a failure that comes
            // with no structured message. Kept bounded and scrubbed.
            stderr: (data: string) => failureCollector.addStderr(data),
            ...(workspaceCwd ? { cwd: workspaceCwd } : {}),
            ...(params.thinkingOptions?.thinking ? { thinking: params.thinkingOptions.thinking } : {}),
            ...(params.thinkingOptions?.effort ? { effort: params.thinkingOptions.effort } : {}),
        };
        // Continuity: passing `resume` tells the SDK to continue a prior
        // session so it sees the full turn history it produced earlier.
        if (attempt.resumeSessionId && attempt.resumeSessionId.length > 0) {
            queryOptions.resume = attempt.resumeSessionId;
            if (shouldForkAttempt(params.forkSession, params.resumeSessionId, attempt.resumeSessionId)) {
                (queryOptions as { forkSession?: boolean }).forkSession = true;
            }
        }

        // Dump what we hand to the Agent SDK to the per-quest
        // `last_request_agentsdk.json`. Once per user prompt — the SDK
        // owns the turn loop internally, so the dump captures what we
        // sent into the SDK (prompt + options), not what the SDK then
        // sends to Anthropic on each internal tool round.
        try {
            const { writeLastRequest, quickStats } = await import('../services/lastRequestDump.js');
            const safeOptions = {
                model: queryOptions.model,
                systemPrompt: queryOptions.systemPrompt,
                appendSystemPrompt: queryOptions.appendSystemPrompt,
                maxTurns: queryOptions.maxTurns,
                permissionMode: queryOptions.permissionMode,
                allowedTools: toolsOption,
                settingSources: queryOptions.settingSources,
                cwd: queryOptions.cwd,
                resume: queryOptions.resume,
                forkSession: (queryOptions as { forkSession?: unknown }).forkSession,
                thinking: queryOptions.thinking,
                effort: queryOptions.effort,
                ...(params.thinkingOptions?.notes.length ? { thinkingNotes: params.thinkingOptions.notes } : {}),
                // mcpServers / canUseTool / abortController are
                // intentionally omitted — they're runtime callables/
                // controllers, not serialisable state.
                mcpServersConfigured: Object.keys(queryOptions.mcpServers ?? {}),
            };
            writeLastRequest({
                timestamp: new Date().toISOString(),
                subsystem: 'anthropic-agentsdk',
                endpoint: '@anthropic-ai/claude-agent-sdk · sdk.query',
                configId: configuration.id,
                model: configuration.model,
                stats: quickStats({ systemPrompt: typeof safeOptions.systemPrompt === 'string' ? safeOptions.systemPrompt : undefined }),
                body: {
                    prompt: userText,
                    options: safeOptions,
                    ...(attempt.resumeSessionId ? { resumingSessionId: attempt.resumeSessionId } : {}),
                },
            }, context.questId);
        } catch { /* best-effort */ }

        const stream = sdk.query({
            prompt: input.messages(),
            options: queryOptions as Parameters<typeof sdk.query>[0]['options'],
        });
        // Plan mode entered or left while the query runs: the SDK's mode follows.
        // This send's run only (vscimpb81): another run entering plan mode does not change this query's mode.
        const sendRun = currentInteractionRun();
        stopPlanFollow = onPlanModeChanged((active, run) => {
            if (run !== sendRun) { return; }
            const setMode = (stream as { setPermissionMode?: (m: PermissionMode) => Promise<void> }).setPermissionMode;
            if (typeof setMode === 'function') {
                void setMode.call(stream, active ? 'plan' : baseMode).catch(() => { /* the query may have ended */ });
            }
        });

        for await (const msg of stream) {
            if (cancellationToken?.isCancellationRequested) {
                break;
            }
            // Every SDK message carries a session_id — capture the first
            // non-empty one we see and forward it to the handler via the
            // callback so the on-disk session-id file gets rewritten
            // early in the turn. On first send the SDK emits a fresh
            // id; on resume (with forkSession=false, the default) it
            // echoes the id we passed. Either way, persist ASAP: a
            // window reload that kills the stream must not invalidate
            // the continuity we already have.
            const sid = (msg as { session_id?: unknown }).session_id;
            if (typeof sid === 'string' && sid.length > 0 && !attempt.sessionOut.capturedSessionId) {
                attempt.sessionOut.capturedSessionId = sid;
                try {
                    params.onSessionIdCaptured?.(sid);
                } catch { /* persistence is best-effort */ }
            }
            input.observe(msg);
            failureCollector.observe(msg);
            switch (msg.type) {
                case 'assistant': {
                    {
                        const m = msg as { parent_tool_use_id?: string | null; message?: { id?: unknown } };
                        if ((m.parent_tool_use_id ?? null) === null) { seenTurns.add(typeof m.message?.id === 'string' ? m.message.id : `turn-${seenTurns.size + 1}`); }
                    }
                    handleAssistantMessage(msg as SDKAssistantMessage, context);
                    lastText = extractAssistantText(msg as SDKAssistantMessage) || lastText;
                    totalToolCalls += countToolUses(msg as SDKAssistantMessage);

                    const body = (msg as SDKAssistantMessage).message as { content?: unknown } | undefined;
                    const blocks = Array.isArray(body?.content) ? (body?.content as unknown[]) : [];
                    // eslint-disable-next-line @typescript-eslint/naming-convention -- SDK wire field
                    const parentToolUseId = (msg as { parent_tool_use_id?: string | null }).parent_tool_use_id ?? null;
                    for (const blk of blocks) {
                        if (!blk || typeof blk !== 'object') { continue; }
                        const b = blk as { type?: string; text?: unknown; thinking?: unknown; name?: unknown; input?: unknown; id?: unknown };
                        if (b.type === 'tool_use') {
                            subagentProgress.onToolUse(b, parentToolUseId);
                            if (parentToolUseId === null && typeof b.name === 'string') { params.onToolUse?.(b.name); }
                        }

                        // Live-trail: emit thinking / text / tool_use
                        // events in order. tool_result lives on the
                        // synthetic user message and is handled below.
                        if (params.liveTrail) {
                            if (b.type === 'thinking' && typeof b.thinking === 'string') {
                                params.liveTrail.appendThinking(b.thinking);
                            } else if (b.type === 'text' && typeof b.text === 'string') {
                                params.liveTrail.appendAssistantText(b.text);
                            } else if (b.type === 'tool_use' && typeof b.name === 'string') {
                                // Use the SDK tool_use id as the replay
                                // key — the paired tool_result carries
                                // the same id so the live trail can
                                // correlate when it renders.
                                const replayKey = typeof b.id === 'string' ? b.id : 'sdk';
                                params.liveTrail.beginToolCall(b.name, b.input ?? {}, replayKey);
                            }
                        }

                        if (b.type === 'tool_use' && typeof b.name === 'string' && typeof b.id === 'string' && b.name.startsWith(ownToolPrefix)) {
                            ownToolNames.set(b.id, b.name);
                        }

                        // Raw trail + tool trail for BUILT-IN tool
                        // calls. MCP tools (name starts with `mcp__`)
                        // go through our own wrapper in buildMcpServer
                        // which already writes these files; mirroring
                        // them here would produce duplicates.
                        if (b.type === 'tool_use' && typeof b.name === 'string' && typeof b.id === 'string' && !isMcpToolName(b.name)) {
                            const input = (b.input && typeof b.input === 'object') ? (b.input as Record<string, unknown>) : {};
                            const inputSummary = summarizeInput(input);
                            pendingBuiltins.set(b.id, {
                                name: b.name,
                                input,
                                inputSummary,
                                startedAt: Date.now(),
                            });
                            TrailService.instance.writeRawToolRequest(
                                context.trailSubsystem ?? ANTHROPIC_SUBSYSTEM,
                                { id: b.id, name: b.name, input },
                                context.windowId,
                                context.questId,
                            );
                        }
                    }
                    break;
                }
                case 'user': {
                    // Tool results appear as synthetic user messages
                    // whose `content` is an array of tool_result blocks.
                    // Feed each into the live trail so the MD Browser
                    // shows output immediately after the tool_use block
                    // it matches, AND close out any built-in pending
                    // entry we opened on the assistant side.
                    const body = (msg as SDKUserMessage).message as { content?: unknown } | undefined;
                    const blocks = Array.isArray(body?.content) ? (body?.content as unknown[]) : [];
                    for (const blk of blocks) {
                        if (!blk || typeof blk !== 'object') { continue; }
                        const b = blk as { type?: string; content?: unknown; tool_use_id?: unknown; is_error?: unknown };
                        if (b.type !== 'tool_result') { continue; }

                        const raw = b.content;
                        let text = '';
                        if (typeof raw === 'string') {
                            text = raw;
                        } else if (Array.isArray(raw)) {
                            text = (raw as unknown[])
                                .map((part) => (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string' ? (part as { text: string }).text : ''))
                                .join('');
                        }

                        params.liveTrail?.appendToolResult(text, text.length);

                        const toolUseId = typeof b.tool_use_id === 'string' ? b.tool_use_id : undefined;
                        subagentProgress.onToolResult(toolUseId);
                        const ownName = toolUseId ? ownToolNames.get(toolUseId) : undefined;
                        if (ownName && b.is_error === true && isChannelDeadToolResult(text)) {
                            // The call never reached our MCP server. Log what the
                            // input channel was doing, so a recurrence explains itself.
                            toolLog(`[agent-sdk] ${MCP_SERVER_NAME} unreachable: ${ownName} in request ${context.requestId} — input ${input.closed ? `closed (${input.closeReason})` : 'open'}`);
                        }

                        // Close out built-in tool call: write raw
                        // answer + commit to toolTrail so the replay
                        // key / past-tool-access tools can find it.
                        if (toolUseId && pendingBuiltins.has(toolUseId)) {
                            const pending = pendingBuiltins.get(toolUseId)!;
                            pendingBuiltins.delete(toolUseId);
                            const durationMs = Date.now() - pending.startedAt;
                            const isError = b.is_error === true;
                            const errorMsg = isError ? (text || 'tool reported error') : undefined;

                            TrailService.instance.writeRawToolAnswer(
                                context.trailSubsystem ?? ANTHROPIC_SUBSYSTEM,
                                { id: toolUseId, name: pending.name, result: text, durationMs, error: errorMsg },
                                context.windowId,
                                context.questId,
                            );

                            context.toolTrail.add({
                                timestamp: new Date().toISOString().slice(11, 19),
                                round: context.round,
                                toolName: pending.name,
                                inputSummary: pending.inputSummary,
                                result: text,
                                durationMs,
                                error: errorMsg,
                            });
                        }
                    }
                    break;
                }
                case 'system': {
                    // `init` lists each MCP server's status. Ours is in-process
                    // and should always be connected; say so when it is not.
                    // eslint-disable-next-line @typescript-eslint/naming-convention -- SDK wire field
                    const sys = msg as { subtype?: unknown; mcp_servers?: unknown };
                    if (sys.subtype === 'init' && Array.isArray(sys.mcp_servers)) {
                        const ours = (sys.mcp_servers as { name?: unknown; status?: unknown }[])
                            .find((s) => s && s.name === MCP_SERVER_NAME);
                        if (!ours || ours.status !== 'connected') {
                            toolLog(`[agent-sdk] ${MCP_SERVER_NAME} status at init: ${ours ? String(ours.status) : 'missing'} (request ${context.requestId})`);
                        }
                    }
                    break;
                }
                case 'rate_limit_event': {
                    // Subscription-window state (five-hour / weekly). Pushed
                    // whenever it changes, so keep the latest: the retry loop
                    // reads it to schedule against `resetsAt` instead of
                    // guessing with exponential backoff.
                    const info = (msg as SDKRateLimitEvent).rate_limit_info;
                    if (info && typeof info.status === 'string') {
                        if (attempt.rateLimitOut) { attempt.rateLimitOut.info = info; }
                        if (info.status !== 'allowed') {
                            toolLog(`[agent-sdk] Anthropic ${describeRateLimit(info, Date.now())}`);
                        }
                    }
                    break;
                }
                case 'result': {
                    const res = msg as SDKResultMessage;
                    stopReason = res.stop_reason ?? res.subtype;
                    turnsUsed = res.num_turns;
                    if ('result' in res && typeof res.result === 'string' && res.result) {
                        lastText = res.result;
                    }
                    // Token / cost accounting for the whole turn — the SDK only
                    // reports it here, so record it before the stream closes.
                    // Its cost, API time and per-model rows grow over a resumed
                    // session: the prompt's own share is the difference to the
                    // session's previous result (qrfix3, utils/agentSdkUsage.ts).
                    const cumulative = toLiveTrailUsage(res);
                    const sessionId = attempt.sessionOut.capturedSessionId ?? (res as { session_id?: string }).session_id;
                    const turnUsage = perPromptUsage(
                        cumulative,
                        sessionId ? agentSdkUsageSnapshot(sessionId) : undefined,
                        !!attempt.resumeSessionId,
                    );
                    if (sessionId) { recordAgentSdkUsageSnapshot(sessionId, snapshotOf(cumulative)); }
                    usageTotals = turnUsage.totals;
                    params.liveTrail?.appendUsage(turnUsage);
                    break;
                }
                default:
                    break;
            }
        }
    } catch (thrown) {
        // The SDK's exit error names no cause; lead with what the stream said.
        const err = withFailureCause(thrown, failureCollector, {
            cancelled: cancellationToken?.isCancellationRequested === true,
        });
        // Always write *something* to the raw answer trail so the file
        // pair (prompt + answer) is complete even when the SDK stream
        // errors out. Re-throw afterwards — the chat panel reports the
        // error on its side; this just guarantees the trail stays intact
        // so subsequent history/compaction steps have a record to read.
        const errMsg = err instanceof Error ? (err.stack || err.message) : String(err);
        const body = lastText
            ? `${lastText}\n\n---\n(stream error after partial output)\n${errMsg}`
            : `(no text produced — stream errored before any assistant text)\n${errMsg}`;
        try {
            TrailService.instance.writeRawAnswer(
                context.trailSubsystem ?? ANTHROPIC_SUBSYSTEM,
                body,
                context.windowId,
                context.requestId,
                context.questId,
            );
        } catch {
            // A trail that cannot be written must not replace the error
            // being reported.
        }
        throw err;
    } finally {
        input.close('stream-ended');
        unregisterLive?.();
        cancelSub?.dispose();
        stopPlanFollow?.();
        try { params.onBackgroundWait?.(undefined); } catch { /* display only */ }
        try { params.onBackgroundWaitControl?.(undefined); } catch { /* display only */ }
    }

    // The wait ended at its limit (or was off) with work still running: the answer says what.
    const stillRunning = input.stillRunningAtClose;
    if (stillRunning.length > 0) {
        lastText += stillRunningHint(stillRunning.map(taskWorkItem), input.backgroundLimit / 60_000, input.stillRunningReason);
    }

    // Clean exit — write the final text (with an informative placeholder
    // when the SDK produced none) *before* returning, so the trail file
    // is always present and the caller's subsequent compaction work
    // can reference it.
    const finalBody = lastText || `(no text produced — stop_reason: ${stopReason ?? 'unknown'})`;
    TrailService.instance.writeRawAnswer(
        context.trailSubsystem ?? ANTHROPIC_SUBSYSTEM,
        finalBody,
        context.windowId,
        context.requestId,
        context.questId,
    );

    return {
        text: lastText,
        // Without a result message (a cancel): the turns seen, never the configured maximum.
        turnsUsed: turnsUsed || seenTurns.size,
        toolCallCount: totalToolCalls,
        stopReason,
        sessionId: attempt.sessionOut.capturedSessionId,
        ...(usageTotals ? { usage: usageTotals } : {}),
        ...(stillRunning.length > 0 ? { backgroundLeft: true as const } : {}),
    };
}

// ============================================================================
// Message helpers
// ============================================================================

/**
 * Previously emitted a `writeRawAnswer` for every streaming text block,
 * which produced a duplicate of the final answer in the raw trail (one
 * per block + one at the end of runAgentSdkQuery). The final write in
 * runAgentSdkQuery covers the canonical answer content; the per-block
 * writes were noise. The hook stays so future callers can add streaming
 * UI side-effects here without reintroducing the duplicate trail file.
 */
function handleAssistantMessage(_msg: SDKAssistantMessage, _ctx: AgentSdkTransportContext): void {
    /* no-op on trail; final answer is written once in runAgentSdkQuery */
}

function extractAssistantText(msg: SDKAssistantMessage): string {
    const body = msg.message as { content?: unknown } | undefined;
    if (!body || !Array.isArray(body.content)) {
        return '';
    }
    return (body.content as unknown[])
        .filter((b): b is { type: 'text'; text: string } =>
            !!b && typeof b === 'object' && (b as { type?: unknown }).type === 'text' &&
            typeof (b as { text?: unknown }).text === 'string',
        )
        .map((b) => b.text)
        .join('');
}

function countToolUses(msg: SDKAssistantMessage): number {
    const body = msg.message as { content?: unknown } | undefined;
    if (!body || !Array.isArray(body.content)) {
        return 0;
    }
    return (body.content as unknown[]).filter(
        (b) => !!b && typeof b === 'object' && (b as { type?: unknown }).type === 'tool_use',
    ).length;
}

function summarizeInput(input: Record<string, unknown>): string {
    return summarizeToolInput(undefined, input);
}

/**
 * The workspace instructions an Agent SDK send that loads the project's
 * settings gets (utils/agentInstructions.ts): the `project` setting source
 * with a CLAUDE.md, else AGENTS.md in the system prompt, else nothing.
 */
export function applyWorkspaceInstructions<S extends string, P extends string | undefined>(
    wsRoot: string, settingSources: S[], systemPrompt: P,
): { settingSources: S[]; systemPrompt: P | string } {
    const found = workspaceInstructions(wsRoot);
    if (found.kind === 'project') {
        return { settingSources: settingSources.includes('project' as S) ? settingSources : [...settingSources, 'project' as S], systemPrompt };
    }
    if (found.kind === 'inject') {
        return { settingSources, systemPrompt: systemPrompt ? `${systemPrompt}\n\n${found.block}` : found.block };
    }
    return { settingSources, systemPrompt };
}
