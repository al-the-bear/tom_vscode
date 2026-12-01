/**
 * Status Page Handler
 * 
 * Custom webview panel for extension configuration and status control.
 * Shows toggle controls for:
 * - Tom CLI Integration Server (Start/Stop)
 * - Tom Bridge (Restart, Switch Profile)
 * - AI Trail (On/Off)
 * - Local LLM Settings
 * - AI Conversation Settings
 * - Telegram Settings
 */

import { ASSIST_PROMPT_USES, resolveAssistPrompt } from '../utils/assistPrompts';
import { checkBuildStatus } from '../services/buildStatusService';
import { CREATE_QUEST_COMMAND, SETUP_WORKSPACE_COMMAND } from '../utils/setupCommandIds';
import { installedProviders, PROVIDER_SDKS_COMMAND } from '../services/providerRuntime';
import { binaryFileName, currentDartBinariesStatus, DART_BINARY_FEATURE, HELP_COMMAND, OPTIONAL_DART_BINARIES, type DartBinariesStatus } from '../services/dartBinariesStatus';
import { BUILD_TOOL_PURPOSE, buildToolFileName, type BuildToolSource } from '../services/buildTools';
import { resetUsage, usageSummary } from '../services/usageLedgerService';
import { usageSectionHtml } from '../utils/usageSection';
import { extensionToolsOverviewHtml, toolById } from '../utils/extensionToolsCatalog';
import { parseCompactionTarget, resolveCompactionTarget } from '../utils/compactionTarget';
import type { UsageSummary } from '../utils/usageLedger';
import { buildLabel, type BuildStatus } from '../utils/buildStamp';
import * as vscode from 'vscode';
import { pickSessions } from './sessionSelectionPicker';
import { TwoTierMemoryService } from '../services/memory-service';
import { sessionRoot, sessionsWithStorage, sessionTrailFolder } from '../services/sessionStorage';
import { load as loadRawTurns } from '../services/raw-turns-store';
import * as fs from 'fs';
import * as path from 'path';
import { escapeHtml, getBridgeClient, getConfigPath, getExtensionPath, loadSendToChatConfig, saveSendToChatConfig } from './handler_shared';
import { CONFIG_EDITOR_SECTIONS, STATUS_SECTION_TO_EDITOR } from '../utils/configEditorState';
import { AVAILABLE_LLM_TOOLS } from '../utils/constants';
import { notifyAnthropicConfigChanged } from './chatPanel-handler';
import { AnthropicHandler } from './anthropic-handler';
import { compactHistoryDetailed, type ConversationMessage, type HistoryMode, type CompactionLlmProvider } from '../services/history-compaction';
import { logRunBanner, showCompactionChannel, logError as logCompactionError } from '../services/compaction-log';
import { getCliServerStatus } from './cliServer-handler';
import { loadBridgeConfig } from './restartBridge-handler';
import { isTrailEnabled, setTrailEnabled, loadTrailConfig, toggleTrail } from '../services/trailLogging';
import { readEffectiveTelegramRaw, writeQuestTelegramRaw } from './telegram-config';
import { readChatQuestionsConfig, writeChatQuestionsConfig } from './chatQuestions-config';
import { WsPaths } from '../utils/workspacePaths';
import { getLayout, describeAiMissing } from '../utils/workspaceLayout';
import { TomAiConfiguration } from '../utils/tomAiConfiguration';
import { compactTrailMaxEntries } from '../utils/compactTrailTrim';
import { rawTrailMaxFiles, setRawTrailMaxFiles } from '../utils/rawTrailLimit';
import { validateStrictAiConfiguration, SendToChatConfig, type QuestRefreshPanel } from '../utils/sendToChatConfig';
import { QuestRefreshStore } from '../managers/questRefreshStore';
import {
    getCliServerAutostart,
    setCliServerAutostart,
    getMcpServerAutostart,
    setMcpServerAutostart,
    setMcpServerConfig,
    readEffectiveMcpServerSettings,
} from '../managers/extensionConfigStore';
import { McpServerCardModel, buildMcpServerCardModel, renderMcpServerCard, buildMcpServerConfigFromMessage } from '../utils/mcpServerCard';
import { READ_ONLY_TOOLS } from '../tools/tool-executors';
import { getMcpServerStatus, mcpEffectiveToolCounts, reconcileMcpServerConfig } from './mcpServer-handler';

/**
 * Names of the read-only tool floor, passed to the MCP card so its "Read-only"
 * dropdown preset and bulk button can target exactly that set (matching the
 * Anthropic profile editor's Read-Only button). Computed lazily (not at module
 * load): `READ_ONLY_TOOLS` comes from tool-executors via a circular import and
 * is `undefined` while this module's top level runs.
 */
let _mcpReadOnlyToolNames: ReadonlySet<string> | undefined;
function getMcpReadOnlyToolNames(): ReadonlySet<string> {
    if (!_mcpReadOnlyToolNames) {
        _mcpReadOnlyToolNames = new Set(READ_ONLY_TOOLS.map((t) => t.name));
    }
    return _mcpReadOnlyToolNames;
}
import { loadWebviewHtml, readMediaText } from '../utils/webviewLoader';
import { todoButtonTemplateId, TODO_BUTTON_TEMPLATE_USES } from '../utils/todoButtonTemplates';
import { wireCompletionMessages } from '../utils/completionWiring';

/**
 * Subset of the `anthropic` config section that the status page reads
 * from the central {@link TomAiConfiguration} cache. Writes still go
 * through `loadSendToChatConfig()` + `saveSendToChatConfig()` because
 * those APIs do file I/O; reads prefer the cached singleton for
 * uniform reload semantics (Wave 2.5 of the review refactoring plan).
 */
interface AnthropicSectionForStatusPage {
    apiKeyEnvVar?: string;
    configurations?: Array<{
        id: string;
        name?: string;
        model?: string;
        transport?: 'direct' | 'agentSdk' | 'vscodeLm';
        maxTokens?: number;
        maxRounds?: number;
        temperature?: number;
        maxHistoryTokens?: number;
        memoryToolsEnabled?: boolean;
        promptCachingEnabled?: boolean;
        historyMode?: string;
        isDefault?: boolean;
        agentSdk?: {
            permissionMode?: string;
            settingSources?: Array<'user' | 'project' | 'local'>;
            maxTurns?: number;
        };
        vscodeLm?: {
            vendor?: string;
            family?: string;
            modelId?: string;
        };
    }>;
    memory?: {
        memoryToolsEnabled?: boolean;
        maxInjectedTokens?: number;
    };
    transportRetry?: {
        maxAttempts?: number;
        templateId?: string;
        templates?: Array<{ id: string; name: string; description?: string; template: string }>;
    };
    userMessageTemplates?: Array<{ id: string; name: string; template: string }>;
    todoButtonTemplates?: { userAction?: string; other?: string };
}

function getAnthropicSection(): AnthropicSectionForStatusPage {
    return TomAiConfiguration.instance.getSection<AnthropicSectionForStatusPage>('anthropic') ?? {};
}
import { directApiKeyEnvVar } from '../utils/anthropicApiKeyCheck';
import { resolveRetentionCaps, RETENTION_KEYS, type RetentionCaps } from '../services/toolTrailRetention';
import { configurationOverrides } from '../utils/configurationOverrides';
import {
    readQueueSettings,
    writeQueueSettings,
    setQueueReloadAfterReloadSetting,
    getQueueReloadAfterReloadSetting,
} from '../storage/queueFileStorage';

/** A favorite entry stored in tom_vscode_extension.json → "favorites" */
export interface FavoriteEntry {
    key: string;
    label: string;
    /** VS Code command ID (canonical field name) */
    commandId: string;
    /** Multiple command IDs executed sequentially */
    commandIds?: string[];
    /** Alias - some favorites may use 'command' instead of 'commandId' */
    command?: string;
    description?: string;
}

/** 
 * LLM Configuration entity - complete settings for a local LLM configuration.
 * Used by Local LLM @CHAT panel dropdown.
 */
export interface LlmConfiguration {
    id: string;
    name: string;
    ollamaUrl: string;
    /** Backend protocol; defaults to `'ollama'`. `'openai'` targets vLLM / llama.cpp / LM Studio. */
    apiStyle?: 'ollama' | 'openai';
    model: string;
    temperature: number;
    stripThinkingTags: boolean;
    trailMaximumTokens: number;
    removePromptTemplateFromTrail: boolean;
    trailSummarizationTemperature: number;
    trailSummarizationPrompt?: string;
    answerFolder?: string;
    logFolder?: string;
    historyMode?: 'none' | 'last' | 'all' | 'full' | 'summary' | 'trim_and_summary' | 'llm_extract';
    /** List of enabled tool names for this configuration */
    enabledTools: string[];
    /** Ollama keep_alive parameter (e.g., '5m', '30m'). Ignored for `apiStyle: 'openai'`. */
    keepAlive?: string;
    /** Name of the env var holding the bearer API key (OpenAI-compatible auth). When set, requests carry `Authorization: Bearer <value>`. */
    apiKeyEnv?: string;
    /** Max tool-call rounds when driving an Anthropic profile. Default 10. */
    maxRounds?: number;
    /** Max response tokens. Default 8192. */
    maxTokens?: number;
    /** Master tool-use switch. When `false`, the dispatcher sends no `tools` array (required for vLLM/llama.cpp servers without a tool-call parser). Default `true`. */
    toolsEnabled?: boolean;
    /** Whether this configuration is the default LLM configuration picked when no specific id is requested. */
    isDefault?: boolean;
    /** Per-configuration override for `compaction.rawTurnsKept` (raw user/assistant turn pairs kept verbatim before the rest is folded into the summary). */
    rawTurnsKept?: number;
    /** Per-configuration override for `compaction.maxHistoryTokens` (compactor token budget / safety cap). */
    maxHistoryTokens?: number;
    /** Per-configuration override for `compaction.historyMaxChars` (hard char cap on `${existingSummary}` / `${compactedSummary}` injection). */
    historyMaxChars?: number;
    /** Per-configuration override for `compaction.memoryMaxChars` (hard char cap on `${existingMemory}` injection). */
    memoryMaxChars?: number;
    /** Per-configuration override for `compaction.toolTrailMaxResultChars` (per-tool-result inline truncation). */
    toolTrailMaxResultChars?: number;
    /** Per-configuration override for `compaction.toolTrailKeepRounds` (number of recent tool rounds kept inline). */
    toolTrailKeepRounds?: number;
}


// Re-exported for the few callers that import from this module.
// The canonical definition lives in utils/constants.ts.
export { AVAILABLE_LLM_TOOLS } from '../utils/constants';

let statusPanel: vscode.WebviewPanel | undefined;

function createEmptySendToChatConfig(): SendToChatConfig {
    return {
        localLlm: { configurations: [] },
        trail: {},
        bridge: { profiles: {} },
    };
}

// Config loading functions
export function loadConfig(): any {
    const configPath = getConfigPath();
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

export function saveConfig(config: any): boolean {
    const configPath = getConfigPath();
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

// Update functions for settings
async function updateTelegramSettings(settings: any): Promise<void> {
    // Telegram settings are stored per-quest, not in the shared config. Merge the
    // edited fields into the effective settings (per-quest file, else migrated
    // from the shared section) and persist to the quest file.
    const telegram = readEffectiveTelegramRaw();
    Object.assign(telegram, {
        enabled: settings.enabled,
        botTokenEnv: settings.botTokenEnv,
        defaultChatId: settings.defaultChatId,
        allowedUserIds: Array.isArray(settings.allowedUserIds)
            ? settings.allowedUserIds.filter((id: any) => typeof id === 'number' && Number.isFinite(id))
            : (telegram.allowedUserIds ?? []),
        pollIntervalMs: settings.pollIntervalMs,
        // The configuration editor's Telegram form saves the autostart switch with the rest.
        ...(typeof settings.autostart === 'boolean' ? { autostart: settings.autostart } : {}),
    });

    if (writeQuestTelegramRaw(telegram)) {
        vscode.window.showInformationMessage('Telegram settings updated');
    }
}

async function updateChatQuestionsSettings(settings: any): Promise<void> {
    // Chat questions (tomAi_askUser) settings are stored per-quest/per-host,
    // mirroring Telegram. Merge the edited fields over the effective config.
    const current = readChatQuestionsConfig();
    const rawMinutes = Number(settings.maxWaitMinutes);
    const maxWaitMinutes = Number.isFinite(rawMinutes) ? rawMinutes : current.maxWaitMinutes;
    const fallbackPrompt = typeof settings.fallbackPrompt === 'string'
        ? settings.fallbackPrompt
        : current.fallbackPrompt;
    if (writeChatQuestionsConfig({ maxWaitMinutes, fallbackPrompt })) {
        vscode.window.showInformationMessage('Chat questions settings updated');
    }
}

/**
 * Multi-step input wizard that creates or edits an Anthropic configuration
 * (anthropic_sdk_integration.md §14, §18). When `configId` is null, a new
 * configuration is added; otherwise the existing entry with that id is
 * updated in place. Transport selection drives which follow-up prompts
 * appear (direct-only vs agentSdk-only fields).
 */
async function editOrCreateAnthropicConfiguration(configId: string | null): Promise<void> {
    const stcConfig = loadSendToChatConfig() || createEmptySendToChatConfig();
    if (!stcConfig.anthropic) { stcConfig.anthropic = {}; }
    if (!Array.isArray(stcConfig.anthropic.configurations)) { stcConfig.anthropic.configurations = []; }
    const all = stcConfig.anthropic.configurations;
    const existing = configId ? all.find((c) => c?.id === configId) : undefined;
    const isNew = !existing;

    if (configId && !existing) {
        vscode.window.showWarningMessage(`Anthropic configuration "${configId}" not found.`);
        return;
    }

    const newName = await vscode.window.showInputBox({
        prompt: 'Display name (shown in the panel dropdown)',
        value: existing?.name ?? '',
        placeHolder: 'e.g., Sonnet 4.6 — Direct API',
        validateInput: (v) => v.trim().length === 0 ? 'Name is required' : null,
    });
    if (newName === undefined) { return; }

    let newId = existing?.id;
    if (isNew) {
        newId = await vscode.window.showInputBox({
            prompt: 'Stable id (used for cross-references; lowercase, hyphenated)',
            value: newName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''),
            placeHolder: 'e.g., sonnet-direct',
            validateInput: (v) => {
                const t = v.trim();
                if (!t) { return 'Id is required'; }
                if (!/^[a-z0-9][a-z0-9-]*$/i.test(t)) { return 'Use letters, digits and hyphens only'; }
                if (all.some((c) => c?.id === t)) { return `Id "${t}" already exists`; }
                return null;
            },
        });
        if (newId === undefined) { return; }
        newId = newId.trim();
    }

    // The VS Code LM transport is kept for configurations that have it (their model as stored), but is no longer
    // offered: the vscode.lm model list is gone (al_the_bear ai_format_migration AC-19).
    const existingVscodeLm = existing?.transport === 'vscodeLm'
        ? (existing as { vscodeLm?: { vendor: string; family: string; modelId: string } }).vscodeLm
        : undefined;
    let transport: 'direct' | 'agentSdk' | 'vscodeLm';
    if (existingVscodeLm) {
        transport = 'vscodeLm';
    } else {
        const transportChoice = await vscode.window.showQuickPick(
            [
                { label: 'Direct API', description: 'Uses @anthropic-ai/sdk and the apiKeyEnvVar env var', value: 'direct' as const },
                { label: 'Claude Agent SDK', description: 'Inherits auth from the host Claude Code install', value: 'agentSdk' as const },
            ],
            {
                placeHolder: 'Transport',
                title: `Transport for ${newName}`,
                ignoreFocusOut: true,
            },
        );
        if (!transportChoice) { return; }
        transport = transportChoice.value;
    }

    // Model selection: direct / agentSdk pick a Claude model id (or custom); a kept VS Code LM configuration
    // keeps the {vendor, family, modelId} it stores, mirrored into `model` for the summary display.
    let newModel: string;
    let vscodeLmOpts: { vendor: string; family: string; modelId: string } | undefined;

    if (existingVscodeLm) {
        vscodeLmOpts = existingVscodeLm;
        newModel = existingVscodeLm.modelId;
    } else {
        const modelPick = await vscode.window.showQuickPick(
            [
                { label: 'Sonnet 4.6', description: 'claude-sonnet-4-6 — fast, cost-efficient', value: 'claude-sonnet-4-6' },
                { label: 'Opus 4.6', description: 'claude-opus-4-6 — deepest reasoning', value: 'claude-opus-4-6' },
                { label: 'Haiku 4.5', description: 'claude-haiku-4-5 — fastest', value: 'claude-haiku-4-5' },
                { label: 'Custom…', description: 'Enter a model id by hand', value: '__custom__' },
            ],
            {
                placeHolder: 'Model',
                title: 'Anthropic model',
                ignoreFocusOut: true,
            },
        );
        if (!modelPick) { return; }
        newModel = modelPick.value;
        if (newModel === '__custom__') {
            const customModel = await vscode.window.showInputBox({
                prompt: 'Anthropic model id',
                value: existing?.model ?? '',
                placeHolder: 'claude-sonnet-4-6',
                validateInput: (v) => v.trim().length === 0 ? 'Model id is required' : null,
            });
            if (customModel === undefined) { return; }
            newModel = customModel.trim();
        }
    }

    const maxTokensStr = await vscode.window.showInputBox({
        prompt: 'Max output tokens per response',
        value: String(existing?.maxTokens ?? 8192),
        validateInput: (v) => {
            const n = parseInt(v, 10);
            if (!Number.isFinite(n) || n < 1) { return 'Enter a positive integer'; }
            return null;
        },
    });
    if (maxTokensStr === undefined) { return; }

    const tempStr = await vscode.window.showInputBox({
        prompt: 'Temperature (0.0 - 2.0, blank to omit)',
        value: existing?.temperature !== undefined ? String(existing.temperature) : '0.5',
        validateInput: (v) => {
            if (v.trim() === '') { return null; }
            const n = parseFloat(v);
            if (!Number.isFinite(n) || n < 0 || n > 2) { return 'Enter a number between 0 and 2 (or leave blank)'; }
            return null;
        },
    });
    if (tempStr === undefined) { return; }

    const maxRoundsStr = await vscode.window.showInputBox({
        prompt: 'Max tool-use rounds per request',
        value: String(existing?.maxRounds ?? 20),
        validateInput: (v) => {
            const n = parseInt(v, 10);
            if (!Number.isFinite(n) || n < 1) { return 'Enter a positive integer'; }
            return null;
        },
    });
    if (maxRoundsStr === undefined) { return; }

    // Tool approval + enabledTools are no longer part of the configuration —
    // they live on the profile (see anthropic-handler.ts AnthropicProfile).

    const memoryToolsPick = await vscode.window.showQuickPick(
        [
            { label: 'No', value: false },
            { label: 'Yes', value: true },
        ],
        {
            placeHolder: `Expose memory write tools? (current: ${existing?.memoryToolsEnabled ? 'Yes' : 'No'})`,
            ignoreFocusOut: true,
        },
    );
    if (!memoryToolsPick) { return; }

    // Transport-specific fields
    let historyMode: string | undefined = existing?.historyMode ?? 'last';
    let maxHistoryTokens: number | undefined = existing?.maxHistoryTokens;
    let promptCachingEnabled = existing?.promptCachingEnabled === true;
    let agentSdkOpts: { permissionMode: 'default' | 'acceptEdits' | 'plan' | 'bypassPermissions'; settingSources: Array<'user' | 'project' | 'local'>; maxTurns?: number } | undefined;

    if (transport === 'vscodeLm') {
        // VS Code LM: same history handling as Direct (our own compaction
        // pipeline — the VS Code LM API doesn't give us SDK-managed
        // sessions). Prompt caching doesn't apply (no cache_control
        // headers on the VS Code LM API).
        const historyPick = await vscode.window.showQuickPick(
            [
                { label: 'trim_and_summary', description: 'Running summary + last N raw turns (recommended)', value: 'trim_and_summary' },
                { label: 'full', description: 'Every turn verbatim (capped by Full trail mode max turns)', value: 'full' },
                { label: 'summary', description: 'Replace history with a 2-message summary every turn', value: 'summary' },
            ],
            {
                placeHolder: 'History mode',
                ignoreFocusOut: true,
            },
        );
        if (!historyPick) { return; }
        historyMode = historyPick.value;
        if (historyMode === 'trim_and_summary' || historyMode === 'summary') {
            const maxHistStr = await vscode.window.showInputBox({
                prompt: 'Max history tokens (blank to omit)',
                value: existing?.maxHistoryTokens !== undefined ? String(existing.maxHistoryTokens) : '16000',
                validateInput: (v) => {
                    if (v.trim() === '') { return null; }
                    const n = parseInt(v, 10);
                    if (!Number.isFinite(n) || n < 0) { return 'Enter a non-negative integer (or leave blank)'; }
                    return null;
                },
            });
            if (maxHistStr === undefined) { return; }
            maxHistoryTokens = maxHistStr.trim() === '' ? undefined : parseInt(maxHistStr, 10);
        } else {
            maxHistoryTokens = undefined;
        }
        promptCachingEnabled = false;
    } else if (transport === 'direct') {
        const historyPick = await vscode.window.showQuickPick(
            [
                { label: 'trim_and_summary', description: 'Running summary + last N raw turns (recommended)', value: 'trim_and_summary' },
                { label: 'full', description: 'Every turn verbatim (capped by Full trail mode max turns)', value: 'full' },
                { label: 'summary', description: 'Replace history with a 2-message summary every turn', value: 'summary' },
                { label: 'llm_extract', description: 'Summarize + extract durable facts to memory', value: 'llm_extract' },
            ],
            {
                placeHolder: 'History mode',
                ignoreFocusOut: true,
            },
        );
        if (!historyPick) { return; }
        historyMode = historyPick.value;

        if (historyMode === 'trim_and_summary' || historyMode === 'summary' || historyMode === 'llm_extract') {
            const maxHistStr = await vscode.window.showInputBox({
                prompt: 'Max history tokens (blank to omit)',
                value: existing?.maxHistoryTokens !== undefined ? String(existing.maxHistoryTokens) : '16000',
                validateInput: (v) => {
                    if (v.trim() === '') { return null; }
                    const n = parseInt(v, 10);
                    if (!Number.isFinite(n) || n < 0) { return 'Enter a non-negative integer (or leave blank)'; }
                    return null;
                },
            });
            if (maxHistStr === undefined) { return; }
            maxHistoryTokens = maxHistStr.trim() === '' ? undefined : parseInt(maxHistStr, 10);
        } else {
            maxHistoryTokens = undefined;
        }

        const cachePick = await vscode.window.showQuickPick(
            [
                { label: 'No', value: false },
                { label: 'Yes', value: true },
            ],
            {
                placeHolder: `Prompt caching (cache_control on system prompt, tools and conversation)? (current: ${promptCachingEnabled ? 'Yes' : 'No'})`,
                ignoreFocusOut: true,
            },
        );
        if (!cachePick) { return; }
        promptCachingEnabled = cachePick.value;
    } else {
        // agentSdk
        const modePick = await vscode.window.showQuickPick(
            [
                { label: 'default', description: 'Prompt for dangerous ops via canUseTool', value: 'default' as const },
                { label: 'acceptEdits', description: 'Auto-accept file edit operations', value: 'acceptEdits' as const },
                { label: 'plan', description: 'Planning mode — no execution of tools', value: 'plan' as const },
                { label: 'bypassPermissions', description: 'Bypass all permission checks (dangerous)', value: 'bypassPermissions' as const },
            ],
            {
                placeHolder: 'Agent SDK permission mode',
                ignoreFocusOut: true,
            },
        );
        if (!modePick) { return; }

        const sourcesPick = await vscode.window.showQuickPick(
            [
                { label: 'user', description: '~/.claude/settings.json', value: 'user' as const, picked: existing?.agentSdk?.settingSources?.includes('user') },
                { label: 'project', description: '.claude/settings.json (needed to load CLAUDE.md)', value: 'project' as const, picked: existing?.agentSdk?.settingSources?.includes('project') },
                { label: 'local', description: '.claude/settings.local.json', value: 'local' as const, picked: existing?.agentSdk?.settingSources?.includes('local') },
            ],
            {
                canPickMany: true,
                placeHolder: 'Setting sources to load (blank = isolation mode)',
                ignoreFocusOut: true,
            },
        );
        if (!sourcesPick) { return; }

        const maxTurnsStr = await vscode.window.showInputBox({
            prompt: 'Agent SDK maxTurns (blank to use maxRounds)',
            value: existing?.agentSdk?.maxTurns !== undefined ? String(existing.agentSdk.maxTurns) : '',
            placeHolder: 'leave blank to fall back to maxRounds',
            validateInput: (v) => {
                if (v.trim() === '') { return null; }
                const n = parseInt(v, 10);
                if (!Number.isFinite(n) || n < 1) { return 'Enter a positive integer (or leave blank)'; }
                return null;
            },
        });
        if (maxTurnsStr === undefined) { return; }

        agentSdkOpts = {
            permissionMode: modePick.value,
            settingSources: sourcesPick.map((s) => s.value),
            ...(maxTurnsStr.trim() === '' ? {} : { maxTurns: parseInt(maxTurnsStr, 10) }),
        };

        // Agent SDK history mode picker. 'sdk-managed' (default) uses the
        // SDK's own session-resume mechanism; the other two reuse our own
        // compaction pipeline and inject the compacted summary + raw
        // turns into the user prompt via a memory-injection template.
        const agentHistoryPick = await vscode.window.showQuickPick(
            [
                { label: 'sdk-managed', description: 'Claude Code SDK session resume (persisted per window). Default.', value: 'sdk-managed' as const },
                { label: 'trim_and_summary', description: 'Our running summary + last N raw turns, prepended to the prompt', value: 'trim_and_summary' as const },
                { label: 'full', description: 'Every turn verbatim, prepended to the prompt (capped by Full trail mode max turns)', value: 'full' as const },
            ],
            {
                placeHolder: 'Agent SDK history mode',
                ignoreFocusOut: true,
            },
        );
        if (!agentHistoryPick) { return; }
        historyMode = agentHistoryPick.value;
        // For the two memory-injection modes, let the user set the token
        // budget that the compaction template targets.
        if (historyMode === 'trim_and_summary') {
            const maxHistStr = await vscode.window.showInputBox({
                prompt: 'Compacted history max tokens (target for the summary prepended to the prompt)',
                value: existing?.maxHistoryTokens !== undefined ? String(existing.maxHistoryTokens) : '8000',
                validateInput: (v) => {
                    const n = parseInt(v, 10);
                    if (!Number.isFinite(n) || n < 0) { return 'Enter a non-negative integer'; }
                    return null;
                },
            });
            if (maxHistStr === undefined) { return; }
            maxHistoryTokens = parseInt(maxHistStr, 10);
        } else {
            maxHistoryTokens = existing?.maxHistoryTokens;
        }
    }

    // Tool-trail retention (direct transport): the compaction section's
    // defaults, or this configuration's own values.
    const existingRecord = (existing ?? {}) as Record<string, unknown>;
    let retentionOverrides: Partial<RetentionCaps> = {};
    for (const key of RETENTION_KEYS) {
        if (typeof existingRecord[key] === 'number') { retentionOverrides[key] = existingRecord[key] as number; }
    }
    if (transport === 'direct') {
        const defaults = resolveRetentionCaps(stcConfig.compaction, undefined);
        const describeCaps = (c: RetentionCaps): string =>
            `result ${c.toolTrailMaxResultChars} chars · keep ${c.toolTrailKeepRounds} rounds · collapse after ${c.toolTrailCollapseRounds} rounds or ${c.toolTrailCollapseChars} chars`;
        const own = Object.keys(retentionOverrides).length > 0;
        const retentionPick = await vscode.window.showQuickPick(
            [
                { label: 'Use the defaults', description: describeCaps(defaults), value: 'inherit' as const },
                ...(own ? [{ label: 'Keep this configuration\'s values', description: describeCaps(resolveRetentionCaps(stcConfig.compaction, retentionOverrides)), value: 'keep' as const }] : []),
                { label: 'Customise…', description: 'Set one or more values for this configuration; leave a field empty to use the default', value: 'custom' as const },
            ],
            { placeHolder: 'Tool-trail retention (direct API; the defaults are in the Configuration editor under History Compaction)', ignoreFocusOut: true },
        );
        if (!retentionPick) { return; }
        if (retentionPick.value === 'inherit') {
            retentionOverrides = {};
        } else if (retentionPick.value === 'custom') {
            const labels: Record<keyof RetentionCaps, string> = {
                toolTrailMaxResultChars: 'Tool result max chars (a result is cut to this when it arrives)',
                toolTrailKeepRounds: 'Tool keep rounds (kept whole after a collapse)',
                toolTrailCollapseRounds: 'Tool collapse after rounds (with prompt caching)',
                toolTrailCollapseChars: 'Tool collapse after chars (with prompt caching)',
            };
            const next: Partial<RetentionCaps> = {};
            for (const key of RETENTION_KEYS) {
                const v = await vscode.window.showInputBox({
                    prompt: `${labels[key]} — empty uses the default (${defaults[key]})`,
                    value: retentionOverrides[key] !== undefined ? String(retentionOverrides[key]) : '',
                    placeHolder: `(default ${defaults[key]})`,
                    ignoreFocusOut: true,
                    validateInput: (t) => (t.trim() === '' || (Number.isInteger(Number(t)) && Number(t) >= 0) ? null : 'Enter a whole number, 0 or more (or leave empty)'),
                });
                if (v === undefined) { return; }
                if (v.trim() !== '') { next[key] = parseInt(v, 10); }
            }
            retentionOverrides = next;
        }
    }

    const existingCompactionOverride = (existing as { compactionOverride?: 'default' | 'on' | 'off' } | undefined)?.compactionOverride ?? 'default';
    const compactionOverridePick = await vscode.window.showQuickPick(
        [
            { label: 'Default', description: 'Use the global "Disable compaction & memory extraction" checkbox on the status page', value: 'default' as const },
            { label: 'On',      description: 'Force compaction + memory extraction ON for this configuration, even if globally disabled', value: 'on' as const },
            { label: 'Off',     description: 'Force compaction + memory extraction OFF for this configuration, even if globally enabled', value: 'off' as const },
        ],
        {
            placeHolder: `Compaction & memory extraction override (current: ${existingCompactionOverride})`,
            ignoreFocusOut: true,
        },
    );
    if (!compactionOverridePick) { return; }

    const defaultPick = await vscode.window.showQuickPick(
        [
            { label: 'No', value: false },
            { label: 'Yes', value: true },
        ],
        {
            placeHolder: `Set as default configuration? (current: ${existing?.isDefault ? 'Yes' : 'No'})`,
            ignoreFocusOut: true,
        },
    );
    if (!defaultPick) { return; }

    const updated: NonNullable<NonNullable<ReturnType<typeof loadSendToChatConfig>>['anthropic']>['configurations'] extends (infer E)[] | undefined ? E : never =
        {
            id: newId!,
            name: newName.trim(),
            model: newModel,
            maxTokens: parseInt(maxTokensStr, 10),
            maxRounds: parseInt(maxRoundsStr, 10),
            memoryToolsEnabled: memoryToolsPick.value,
            isDefault: defaultPick.value,
            transport,
            // Store only the non-default values to keep the JSON clean —
            // 'default' is the same as "field absent" for the handler.
            ...(compactionOverridePick.value === 'default' ? {} : { compactionOverride: compactionOverridePick.value }),
            // Overrides the wizard does not ask for are kept as they were.
            ...(['historyMaxChars', 'memoryMaxChars', 'rawTurnsKept'] as const).reduce<Record<string, number>>((acc, key) => {
                if (typeof existingRecord[key] === 'number') { acc[key] = existingRecord[key] as number; }
                return acc;
            }, {}),
            ...retentionOverrides,
            ...(tempStr.trim() === '' ? {} : { temperature: parseFloat(tempStr) }),
            ...(transport === 'direct'
                ? {
                    historyMode,
                    ...(maxHistoryTokens !== undefined ? { maxHistoryTokens } : {}),
                    promptCachingEnabled,
                }
                : transport === 'vscodeLm'
                    ? {
                        historyMode,
                        ...(maxHistoryTokens !== undefined ? { maxHistoryTokens } : {}),
                        vscodeLm: vscodeLmOpts!,
                    }
                    : { agentSdk: agentSdkOpts! }),
        };

    // If the user marked this one default, clear the flag on every other
    // configuration so the UI shows a single default.
    if (updated.isDefault) {
        for (const c of all) {
            if (c && c.id !== updated.id) { c.isDefault = false; }
        }
    }

    if (existing) {
        const idx = all.indexOf(existing);
        all[idx] = updated;
    } else {
        all.push(updated);
    }
    saveSendToChatConfig(stcConfig);
    vscode.window.showInformationMessage(
        isNew ? `Added Anthropic configuration "${updated.name}"` : `Updated Anthropic configuration "${updated.name}"`,
    );
    notifyAnthropicConfigChanged();
    await refreshStatusPage();
}

/**
 * Make a tiny one-shot Anthropic request to verify the API key env var
 * is set and accepted. Uses the first available model from `models.list()`
 * (or the configuration's default model when present) and asks for a
 * single-token reply. Reports success or the error message via a
 * VS Code notification.
 *
 * Spec §18 — works for direct transport. Agent SDK transport doesn't use
 * apiKeyEnvVar, so we surface a hint pointing the user at `claude login`.
 */
/**
 * Compaction/memory-extraction dry-run. Uses the values the user just picked
 * in the status page form (not the saved config), runs one full compaction
 * pass, and lets the existing compaction-log channel capture the details.
 *
 * Side-effects:
 *   - Writes raw prompts/answers to the trail (same place as normal runs).
 *   - Writes memory candidates (this host's `candidates.<host>.md` in the
 *     quest's memory folder, meant for the extraction template's target
 *     file) when the mode is `llm_extract` and the memory extraction
 *     template returns non-empty output; the button's tooltip and the
 *     completion message say so.
 *   - Does NOT mutate the active Anthropic handler's rolling history.
 */
async function runCompactionDryRun(settings: {
    compactionModel?: string;
    memoryExtractionModel?: string;
    compactionTemplateId?: string;
    memoryExtractionTemplateId?: string;
    compactionMaxRounds?: number;
    maxHistoryTokens?: number;
    historyMaxChars?: number;
    memoryMaxChars?: number;
}): Promise<void> {
    const mode = await vscode.window.showQuickPick(
        [
            { label: 'summary', description: 'Replace history with a 2-message summary', value: 'summary' as const },
            { label: 'trim_and_summary', description: 'Trim-then-summarize (recommended for long sessions)', value: 'trim_and_summary' as const },
            { label: 'llm_extract', description: 'Extract facts from the latest exchange + keep last turn', value: 'llm_extract' as const },
        ],
        { placeHolder: 'History mode for the dry run', ignoreFocusOut: true },
    );
    if (!mode) { return; }
    // Whose history: every session keeps its own (history/<host>/sessions/<name>/).
    const quest = WsPaths.getWorkspaceQuestId() ?? '';
    const historyRoot = TwoTierMemoryService.instance.historyFolder(quest || undefined);
    const sessions = await pickSessions(quest, {
        title: 'Compaction dry run: whose rolling history',
        current: DEFAULT_RUN_SESSION,
        extra: sessionsWithStorage(historyRoot),
    });
    if (!sessions) { return; }
    for (const session of sessions) {
        await runCompactionDryRunFor(session, mode, settings, (loadRawTurns(sessionRoot(historyRoot, session))?.rounds ?? []).flat());
    }
}

/** One dry run over `session`'s rolling history (`liveHistory`; a synthetic one when it is empty). */
async function runCompactionDryRunFor(
    session: string,
    mode: { value: string },
    settings: Parameters<typeof runCompactionDryRun>[0],
    liveHistory: ConversationMessage[],
): Promise<void> {
    // Use the session's rolling history when non-empty; otherwise fabricate a
    // compact synthetic history so the LLM has something to compact.
    const syntheticHistory: ConversationMessage[] = [
        { role: 'user', content: 'Walk me through how the compaction subsystem decides when to run.' },
        { role: 'assistant', content: 'Compaction runs fire-and-forget after every exchange today (anthropic-handler.ts sendMessage). It has no awareness of the model context window; maxHistoryTokens is a static profile value.' },
        { role: 'user', content: 'And what about memory extraction — which modes do that?' },
        { role: 'assistant', content: 'Only the llm_extract mode. It runs a separate LLM call on the last user/assistant pair and adds the distilled facts as candidates to this host\'s candidates file in the quest memory folder, each naming the curated file it is meant for.' },
        { role: 'user', content: 'Where are the prompts/answers logged?' },
        { role: 'assistant', content: 'Raw prompts and answers are written under _ai/trail/anthropic/<quest>/compaction/ and .../memory/ by TrailService. The compaction-log output channel (new) also indexes every call with the template id, LLM config, turn counts, and memory write targets.' },
    ];
    const history = liveHistory.length > 0 ? liveHistory : syntheticHistory;

    const questId = WsPaths.getWorkspaceQuestId() ?? '';
    const saved = loadSendToChatConfig()?.compaction ?? {};
    // The purpose's model: memory extraction for llm_extract, compaction otherwise
    // (the dropdown's value when given, else the saved setting).
    const purpose = mode.value === 'llm_extract' ? 'memory' : 'compaction';
    const fromForm = parseCompactionTarget(purpose === 'memory' ? settings.memoryExtractionModel : settings.compactionModel);
    const target = fromForm ?? resolveCompactionTarget(saved, purpose);
    const llmProvider: CompactionLlmProvider = target.kind;
    const llmConfigId = target.configId;
    if (!llmConfigId) {
        vscode.window.showWarningMessage(`Dry run: no ${purpose === 'memory' ? 'memory extraction' : 'compaction'} model selected. Pick one in the History Compaction section first.`);
        return;
    }
    const maxHistoryTokens = Number.isFinite(settings.maxHistoryTokens) ? settings.maxHistoryTokens : saved.maxHistoryTokens ?? 8000;
    const historyMaxChars = Number.isFinite(settings.historyMaxChars) ? settings.historyMaxChars : saved.historyMaxChars ?? 24000;
    const memoryMaxChars = Number.isFinite(settings.memoryMaxChars) ? settings.memoryMaxChars : saved.memoryMaxChars ?? 8000;
    const compactionMaxRounds = Number.isFinite(settings.compactionMaxRounds) ? settings.compactionMaxRounds : saved.compactionMaxRounds ?? 1;

    showCompactionChannel();
    logRunBanner('DRY RUN', [
        `mode=${mode.value}`,
        `provider=${llmProvider}  config=${llmConfigId}`,
        `session=${session}  history=${history.length} messages (${liveHistory.length > 0 ? 'its rolling history' : 'synthetic'})`,
        `maxHistoryTokens=${maxHistoryTokens}  historyMaxChars=${historyMaxChars}  memoryMaxChars=${memoryMaxChars}  maxRounds=${compactionMaxRounds}`,
        `quest=${questId || '(none)'}`,
    ]);

    try {
        await compactHistoryDetailed([...history], {
            mode: mode.value as HistoryMode,
            llmProvider,
            llmConfigId,
            compactionTemplateId: String(settings.compactionTemplateId || saved.compactionTemplateId || ''),
            memoryTemplateId: String(settings.memoryExtractionTemplateId || saved.memoryExtractionTemplateId || ''),
            compactionMaxRounds,
            maxHistoryTokens,
            historyMaxChars,
            memoryMaxChars,
            questId: questId || undefined,
            source: 'dry-run',
            onProgress: (m) => logRunBanner('progress', [m]),
        });
        vscode.window.showInformationMessage(
            `Compaction dry run for "${session}" complete — see the "Tom AI Compaction and Memory Extraction" output channel and the session's trail/compaction/ folder (history/<host>/sessions/${session}/) for details.${mode.value === 'llm_extract' ? ' Memory candidates were added (this host\'s candidates file in the quest memory folder) if extraction produced output.' : ''}`,
        );
    } catch (e) {
        logCompactionError('dry run failed', e);
        vscode.window.showErrorMessage(`Compaction dry run failed: ${e instanceof Error ? e.message : String(e)}`);
    }
}

async function runTestAnthropicApiKey(): Promise<void> {
    const anthropic = getAnthropicSection();
    const envVar = directApiKeyEnvVar(anthropic);
    const present = !!process.env[envVar];
    if (!present) {
        vscode.window.showWarningMessage(
            `Env var "${envVar}" is not set in the extension host. Set it in your shell init (~/.profile), then restart VS Code from a shell that has the variable.`,
        );
        return;
    }

    const handler = AnthropicHandler.instance;
    const fetchResult = await handler.fetchModels();
    if (fetchResult.error) {
        vscode.window.showErrorMessage(`Anthropic API key test failed (models.list): ${fetchResult.error}`);
        return;
    }
    if (fetchResult.models.length === 0) {
        vscode.window.showWarningMessage('Anthropic API returned an empty model list — key may be valid but has no model access.');
        return;
    }
    // Only pick a Direct configuration for the API-key test — its model
    // must be a real Anthropic model id, which vscodeLm configs don't
    // carry (they store VS Code LM model ids there).
    const firstConfig = anthropic.configurations?.find(
        (c) => c && (c.transport === 'direct' || c.transport === undefined),
    );
    const model = firstConfig?.model || fetchResult.models[0].id;
    try {
        const reply = await handler.runInternalCall({
            systemPrompt: 'You are a connectivity probe.',
            userPrompt: 'Reply with the single word: pong',
            model,
            maxTokens: 16,
            temperature: 0,
        });
        const trimmed = (reply || '').trim();
        vscode.window.showInformationMessage(
            `Anthropic API key OK — model "${model}" replied "${trimmed.slice(0, 80) || '(empty)'}"`,
        );
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`Anthropic API key test failed: ${msg}`);
    }
}

/**
 * Shared action handler for status panel actions.
 * Used by both the embedded sidebar panel and the full status page webview.
 */
export async function handleStatusAction(action: string, message: any): Promise<void> {
    switch (action) {
        // A newer extension build is installed: run it (only on the user's click).
        // Generated schema copies below the root (02_wslayout-8): removed after a modal with the list.
        case 'removeStaleSchemaCopies':
            await removeStaleSchemaCopiesConfirmed();
            break;
        // The open .code-workspace lacks chat.useAgentsMdFile: true (02_wslayout-12).
        case 'addUseAgentsMdFile':
            await addUseAgentsMdFile();
            break;
        case 'reloadWindow':
            await vscode.commands.executeCommand('workbench.action.reloadWindow');
            break;
        // Setup New Workspace Folder: the bundled workspace template into a folder.
        case 'setupWorkspaceFolder':
            await vscode.commands.executeCommand(SETUP_WORKSPACE_COMMAND);
            break;
        // Create New Quest: a quest's files and the todo that defines it.
        case 'createQuest':
            await vscode.commands.executeCommand(CREATE_QUEST_COMMAND);
            break;
        // Provider SDKs: install, update and remove the providers' SDKs (not in the VSIX).
        case 'openProviderSdks':
            await vscode.commands.executeCommand(PROVIDER_SDKS_COMMAND);
            break;
        // The page about missing Dart-built binaries.
        case 'showDartBinariesHelp':
            await vscode.commands.executeCommand(HELP_COMMAND);
            break;
        // Start the usage totals again (this window's workspace).
        case 'resetUsage':
            await resetUsage();
            break;
        // Queue & Timer
        case 'setQueueOn':
        case 'setQueueOff': {
            try {
                const { PromptQueueManager } = await import('../managers/promptQueueManager.js');
                PromptQueueManager.instance.autoSendEnabled = action === 'setQueueOn';
            } catch { /* not initialised */ }
            break;
        }
        case 'setQueueAutoStartOn':
        case 'setQueueAutoStartOff': {
            try {
                const { PromptQueueManager } = await import('../managers/promptQueueManager.js');
                PromptQueueManager.instance.autoStartEnabled = action === 'setQueueAutoStartOn';
            } catch { /* not initialised */ }
            break;
        }
        case 'setQueueAutoPauseOn':
        case 'setQueueAutoPauseOff': {
            try {
                const { PromptQueueManager } = await import('../managers/promptQueueManager.js');
                PromptQueueManager.instance.autoPauseEnabled = action === 'setQueueAutoPauseOn';
            } catch { /* not initialised */ }
            break;
        }
        case 'setQueueAutoContinueOn':
        case 'setQueueAutoContinueOff': {
            try {
                const { PromptQueueManager } = await import('../managers/promptQueueManager.js');
                PromptQueueManager.instance.autoContinueEnabled = action === 'setQueueAutoContinueOn';
            } catch { /* not initialised */ }
            break;
        }
        case 'setTimerOn':
        case 'setTimerOff': {
            try {
                const { TimerEngine } = await import('../managers/timerEngine.js');
                TimerEngine.instance.timerActivated = action === 'setTimerOn';
            } catch { /* not initialised */ }
            break;
        }
        case 'saveReloadPromptAfterReload': {
            const questId = WsPaths.getWorkspaceQuestId();
            const settings = readQueueSettings() || {};
            const updated = setQueueReloadAfterReloadSetting(settings, questId, {
                enabled: !!message.enabled,
                prompt: typeof message.prompt === 'string' ? message.prompt : '',
            });
            writeQueueSettings(updated);
            vscode.window.showInformationMessage(
                `Reload prompt setting saved${questId ? ` for quest ${questId}` : ''}`,
            );
            break;
        }
        // CLI Server
        case 'startCliServer':
            await vscode.commands.executeCommand('tomAi.cliServer.start');
            break;
        case 'stopCliServer':
            await vscode.commands.executeCommand('tomAi.cliServer.stop');
            break;
        case 'setCliAutostart': {
            // CLI server autostart is a per-quest, per-machine setting.
            setCliServerAutostart(!!message.enabled);
            break;
        }
        // MCP Server (standalone) — persist the card's settings. The gather map
        // normalises the webview payload; the resolver applies defaults on read.
        case 'saveMcpServer': {
            // MCP settings (other than autostart) are machine-INDEPENDENT and
            // live in the per-quest `extension_config.{quest}.yaml`, not the
            // shared send-to-chat config.
            setMcpServerConfig(buildMcpServerConfigFromMessage(message));
            // Autostart is machine-scoped — persisted to the per-quest,
            // per-machine config file instead.
            setMcpServerAutostart(message.autoStart === true);
            // Config-change disposal (#19): apply the new settings to a running
            // server (restart) or stop it if now disabled. The controller's
            // onChange refreshes the card when the runtime state changes.
            await reconcileMcpServerConfig(readEffectiveMcpServerSettings());
            vscode.window.showInformationMessage('MCP Server settings saved');
            break;
        }
        // MCP Server lifecycle (card Start/Stop/Restart). Route through the
        // registered commands (#19) — the single entry point; the command toggles
        // the controller, whose onChange refreshes this card's status line.
        case 'startMcpServer':
            await vscode.commands.executeCommand('tomAi.mcpServer.start');
            break;
        case 'stopMcpServer':
            await vscode.commands.executeCommand('tomAi.mcpServer.stop');
            break;
        case 'restartMcpServer':
            await vscode.commands.executeCommand('tomAi.mcpServer.restart');
            break;
        // Quest Refresh — per-quest activation checkbox for one panel.
        case 'setQuestRefreshActive': {
            const panel = message.panel as QuestRefreshPanel;
            if (panel === 'anthropic') {
                QuestRefreshStore.instance.setActive(panel, !!message.active);
            }
            break;
        }
        // Bridge
        case 'restartBridge':
            await vscode.commands.executeCommand('tomAi.bridge.restart');
            break;
        case 'switchProfile':
            await vscode.commands.executeCommand('tomAi.bridge.switchProfile', message.value);
            break;
        case 'switchToDevelopment':
            await vscode.commands.executeCommand('tomAi.bridge.switchProfile', 'development');
            break;
        case 'switchToProduction':
            await vscode.commands.executeCommand('tomAi.bridge.switchProfile', 'production');
            break;
        // Trail
        case 'setTrailOn':
            await setTrailEnabled(true);
            break;
        case 'setTrailOff':
            await setTrailEnabled(false);
            break;
        case 'updateTrailSettings': {
            const stcConfig = loadSendToChatConfig() || createEmptySendToChatConfig();
            if (!stcConfig.trail) { stcConfig.trail = {}; }
            // The raw trail's file limit is trail.raw.maxRawFiles (utils/rawTrailLimit.ts).
            setRawTrailMaxFiles(stcConfig.trail, message.maxRawFiles);
            // The compact trail's limit (trail.compact.maxEntries, utils/compactTrailTrim.ts).
            if (Number.isFinite(message.compactMaxEntries) && message.compactMaxEntries >= 1) {
                stcConfig.trail.compact = { ...(stcConfig.trail.compact ?? {}), maxEntries: Math.floor(message.compactMaxEntries) };
            }
            // The stored tool results' retention (vscimpb49); 0 switches a limit off.
            if (Number.isFinite(message.toolResultsMaxAgeDays) && message.toolResultsMaxAgeDays >= 0) { stcConfig.trail.toolResultsMaxAgeDays = message.toolResultsMaxAgeDays; }
            if (Number.isFinite(message.toolResultsMaxPerSession) && message.toolResultsMaxPerSession >= 0) { stcConfig.trail.toolResultsMaxPerSession = message.toolResultsMaxPerSession; }
            saveSendToChatConfig(stcConfig);
            vscode.window.showInformationMessage('Trail settings updated');
            break;
        }
        // The overview of every editor and page (src/utils/extensionToolsCatalog.ts): by id, never a command the
        // webview names.
        case 'openExtensionTool': {
            const tool = toolById(String(message?.toolId ?? ''));
            if (!tool) { break; }
            if (tool.command) {
                await vscode.commands.executeCommand(tool.command, ...(tool.commandArgs ?? []));
            } else if (tool.statusSection) {
                await showStatusPageHandler(tool.statusSection);
            }
            break;
        }
        // Editors
        case 'openFullStatusPage':
            await vscode.commands.executeCommand('tomAi.statusPage');
            break;
        case 'openGlobalTemplateEditor':
            await vscode.commands.executeCommand('tomAi.editor.promptTemplates');
            break;
        case 'openReusablePromptEditor':
            await vscode.commands.executeCommand('tomAi.editor.reusablePrompts');
            break;
        case 'openChatVariablesEditor':
            await vscode.commands.executeCommand('tomAi.editor.chatVariables');
            break;
        case 'openTrailViewer': {
            // The Anthropic raw trail is per session (history/<host>/sessions/<name>/trail/): open the chosen ones.
            const quest = WsPaths.getWorkspaceQuestId() ?? '';
            const historyRoot = TwoTierMemoryService.instance.historyFolder(quest || undefined);
            const names = await pickSessions(quest, { title: 'Open the raw trail', current: DEFAULT_RUN_SESSION, extra: sessionsWithStorage(historyRoot) });
            if (!names) { break; }
            const folders = names.map((n) => sessionTrailFolder(historyRoot, n)).filter((f) => fs.existsSync(f));
            if (folders.length === 0) {
                vscode.window.showInformationMessage(`No raw trail yet for ${names.join(', ')}.`);
                break;
            }
            for (const folder of folders) {
                await vscode.commands.executeCommand('tomAi.editor.rawTrailViewer', vscode.Uri.file(folder), 'anthropic');
            }
            break;
        }
        case 'openTimedRequestsEditor':
            await vscode.commands.executeCommand('tomAi.editor.timedRequests');
            break;
        case 'openConfigurationEditor':
            // At a section when the link names one.
            await vscode.commands.executeCommand('tomAi.configurationEditor', ...(typeof message.section === 'string' && message.section ? [message.section] : []));
            break;
        case 'openQueueEditor':
            await vscode.commands.executeCommand('tomAi.editor.promptQueue');
            break;
        // Telegram
        case 'startTelegram':
        case 'stopTelegram':
            await vscode.commands.executeCommand('tomAi.telegram.toggle');
            // The toggle flips this window's polling state; re-render so the
            // badge reflects it immediately instead of staying on the stale
            // pre-toggle value.
            await refreshStatusPage();
            break;
        case 'testTelegram':
            await vscode.commands.executeCommand('tomAi.telegram.testConnection');
            break;
        case 'updateTelegram':
            await updateTelegramSettings(message.settings || {});
            break;
        case 'updateChatQuestions':
            await updateChatQuestionsSettings(message.settings || {});
            break;
        case 'runCompactionDryRun': {
            // Side-effect-free: uses the active rolling history if present
            // (or a small synthetic fallback), writes raw prompts/answers
            // under _ai/trail/anthropic/<quest>/compaction|memory/, logs a
            // structured summary to the 'Tom AI Compaction and Memory
            // Extraction' output channel, and discards the compacted
            // result. Memory writes DO happen (so the user can inspect
            // what was extracted) — they're always appends, and the user
            // is warned via the info message.
            await runCompactionDryRun(message.settings || {});
            break;
        }
        case 'testAnthropicApiKey': {
            await runTestAnthropicApiKey();
            break;
        }
        case 'addAnthropicConfiguration': {
            await editOrCreateAnthropicConfiguration(null);
            break;
        }
        case 'editAnthropicConfiguration': {
            const configId = String(message.configId || '').trim();
            if (!configId) { break; }
            await editOrCreateAnthropicConfiguration(configId);
            break;
        }
        case 'deleteAnthropicConfiguration': {
            const configId = String(message.configId || '').trim();
            if (!configId) { break; }
            const confirm = await vscode.window.showWarningMessage(
                `Delete Anthropic configuration "${configId}"?`,
                { modal: true },
                'Delete',
            );
            if (confirm !== 'Delete') { break; }
            const stcConfig = loadSendToChatConfig() || createEmptySendToChatConfig();
            if (stcConfig.anthropic?.configurations) {
                stcConfig.anthropic.configurations = stcConfig.anthropic.configurations.filter((c) => c?.id !== configId);
                saveSendToChatConfig(stcConfig);
                vscode.window.showInformationMessage(`Deleted Anthropic configuration: ${configId}`);
                notifyAnthropicConfigChanged();
                await refreshStatusPage();
            }
            break;
        }
        case 'editCompactionTemplate': {
            await vscode.commands.executeCommand('tomAi.editor.promptTemplates', {
                category: 'compaction',
                itemId: message.itemId || undefined,
            });
            break;
        }
        case 'addCompactionTemplate': {
            await vscode.commands.executeCommand('tomAi.editor.promptTemplates', {
                category: 'compaction',
            });
            break;
        }
        case 'deleteCompactionTemplate': {
            const itemId = String(message.itemId || '').trim();
            if (!itemId) {
                vscode.window.showWarningMessage('Select a compaction template first.');
                break;
            }
            const stcConfig = loadSendToChatConfig() || createEmptySendToChatConfig();
            if (stcConfig.compaction?.templates) {
                stcConfig.compaction.templates = stcConfig.compaction.templates.filter(t => t.id !== itemId);
                saveSendToChatConfig(stcConfig);
                vscode.window.showInformationMessage(`Deleted compaction template: ${itemId}`);
            }
            break;
        }
        case 'editMemoryExtractionTemplate': {
            await vscode.commands.executeCommand('tomAi.editor.promptTemplates', {
                category: 'memoryExtraction',
                itemId: message.itemId || undefined,
            });
            break;
        }
        case 'addMemoryExtractionTemplate': {
            await vscode.commands.executeCommand('tomAi.editor.promptTemplates', {
                category: 'memoryExtraction',
            });
            break;
        }
        case 'deleteMemoryExtractionTemplate': {
            const itemId = String(message.itemId || '').trim();
            if (!itemId) {
                vscode.window.showWarningMessage('Select a memory extraction template first.');
                break;
            }
            const stcConfig = loadSendToChatConfig() || createEmptySendToChatConfig();
            if (stcConfig.compaction?.memoryExtractionTemplates) {
                stcConfig.compaction.memoryExtractionTemplates = stcConfig.compaction.memoryExtractionTemplates.filter(t => t.id !== itemId);
                saveSendToChatConfig(stcConfig);
                vscode.window.showInformationMessage(`Deleted memory extraction template: ${itemId}`);
            }
            break;
        }
        case 'editAssistPrompt': {
            // The template the row runs: the one chosen in its dropdown, else the use's default.
            const use = ASSIST_PROMPT_USES.find((u) => u === message.use);
            const itemId = String(message.itemId || '').trim()
                || (use ? resolveAssistPrompt(loadSendToChatConfig()?.assistPrompts, use).id : '');
            await vscode.commands.executeCommand('tomAi.editor.promptTemplates', {
                category: 'assistPrompts',
                itemId: itemId || undefined,
            });
            break;
        }
        case 'addAssistPrompt': {
            await vscode.commands.executeCommand('tomAi.editor.promptTemplates', {
                category: 'assistPrompts',
            });
            break;
        }
        case 'deleteAssistPrompt': {
            const itemId = String(message.itemId || '').trim();
            if (!itemId) {
                vscode.window.showWarningMessage('Choose an Assist prompt in the dropdown first; a use\'s default template is not deleted from here.');
                break;
            }
            const stcConfig = loadSendToChatConfig() || createEmptySendToChatConfig();
            const section = stcConfig.assistPrompts;
            if (section?.templates) {
                section.templates = section.templates.filter(t => t.id !== itemId);
                // The uses that chose it run their default again.
                for (const use of ASSIST_PROMPT_USES) { if (section.selected?.[use] === itemId) { delete section.selected[use]; } }
                saveSendToChatConfig(stcConfig);
                vscode.window.showInformationMessage(`Deleted Assist prompt: ${itemId}`);
            }
            break;
        }
        case 'editTodoButtonTemplate': {
            // The template the row runs: the one chosen in its dropdown, else the setting / default.
            const use = TODO_BUTTON_TEMPLATE_USES.find((u) => u === message.use);
            const itemId = String(message.itemId || '').trim()
                || (use ? todoButtonTemplateId(loadSendToChatConfig()?.anthropic?.todoButtonTemplates, use) : '');
            await vscode.commands.executeCommand('tomAi.editor.promptTemplates', {
                category: 'anthropicUserMessage',
                itemId: itemId || undefined,
            });
            break;
        }
        case 'editTransportRetryTemplate': {
            await vscode.commands.executeCommand('tomAi.editor.promptTemplates', {
                category: 'transportRetry',
                itemId: message.itemId || undefined,
            });
            break;
        }
        case 'addTransportRetryTemplate': {
            await vscode.commands.executeCommand('tomAi.editor.promptTemplates', {
                category: 'transportRetry',
            });
            break;
        }
        case 'deleteTransportRetryTemplate': {
            const itemId = String(message.itemId || '').trim();
            if (!itemId) {
                vscode.window.showWarningMessage('Select a transport retry template first.');
                break;
            }
            const stcConfig = loadSendToChatConfig() || createEmptySendToChatConfig();
            if (stcConfig.anthropic?.transportRetry?.templates) {
                stcConfig.anthropic.transportRetry.templates = stcConfig.anthropic.transportRetry.templates.filter(t => t.id !== itemId);
                saveSendToChatConfig(stcConfig);
                vscode.window.showInformationMessage(`Deleted transport retry template: ${itemId}`);
            }
            break;
        }
        // `editCompactionToolSet` has been removed — compaction + memory
        // extraction tool sets are now configured per-template in the
        // Global Template Editor (compaction and memoryExtraction
        // categories), not at the section level.
        // Schedule
        case 'saveSchedule': {
            try {
                const { TimerEngine } = await import('../managers/timerEngine.js');
                TimerEngine.instance.setSchedule(message.schedule || []);
                vscode.window.showInformationMessage('Timer schedule saved');
            } catch { /* not initialised */ }
            break;
        }
        case 'deleteLlmConfiguration': {
            const configId = message.configId;
            if (configId) {
                const confirm = await vscode.window.showWarningMessage(
                    `Delete LLM Configuration "${configId}"?`,
                    { modal: true },
                    'Delete'
                );
                if (confirm === 'Delete') {
                    const cfg = loadConfig() || {};
                    cfg.localLlm = cfg.localLlm || {};
                    const arr = Array.isArray(cfg.localLlm.configurations) ? cfg.localLlm.configurations : [];
                    cfg.localLlm.configurations = arr.filter((c: any) => c.id !== configId);
                    saveConfig(cfg);
                    vscode.window.showInformationMessage(`LLM Configuration "${configId}" deleted`);
                    await refreshStatusPage();
                }
            }
            break;
        }
        // AI Conversation Setup management
    }
}

/**
 * Status data for the webview
 */
export interface StatusData {
    queue: {
        /** The run these settings are of: the window's (queue settings are per run). */
        run: string;
        /** The runs whose auto-send is off. */
        pausedRuns: string[];
        autoSendEnabled: boolean;
        autoStartEnabled: boolean;
        autoPauseEnabled: boolean;
        autoContinueEnabled: boolean;
        reloadPromptAfterReloadEnabled: boolean;
        reloadPromptAfterReloadText: string;
        scopeLabel: string;
    };
    timer: {
        timerActivated: boolean;
    };
    cliServer: {
        running: boolean;
        port?: number;
        autostart: boolean;
    };
    /** Standalone MCP server card (config + runtime-bound host:port). */
    mcpServer: McpServerCardModel;
    bridge: {
        connected: boolean;
        currentProfile: string;
        profiles: string[];
    };
    trail: {
        enabled: boolean;
        maxRawFiles: number;
        compactMaxEntries: number;
        toolResultsMaxAgeDays: number;
        toolResultsMaxPerSession: number;
    };
    /** Strict configuration validation errors shown in UI/output */
    configErrors: string[];
    /** Stale generated schema copies below the root: Configuration Errors offers removing them. */
    staleSchemaCopies?: boolean;
    /** The open `.code-workspace` lacks `chat.useAgentsMdFile: true`: Configuration Errors offers adding it. */
    missingUseAgentsMdFile?: boolean;
    /** The extension build this window runs and the one installed (undefined before activation). */
    build?: BuildStatus;
    /** Which Dart-built binaries (tom_bs, tomspecs) this platform has. */
    dartBinaries?: DartBinariesStatus;
    /** This window's usage totals (live-trail usage events, any transport). */
    usage?: UsageSummary;
}

/**
 * Gather all status data
 */
export async function gatherStatusData(): Promise<StatusData> {
    // CLI Server status
    const cliStatus = await getCliServerStatus();
    
    // Bridge status
    const bridgeClient = getBridgeClient();
    const bridgeConfig = loadBridgeConfig();
    
    // Trail status
    loadTrailConfig();
    
    // Load config for local LLM, AI conversation, telegram, and trail settings
    const sendToChatConfig = loadSendToChatConfig();
    const strictErrors = validateStrictAiConfiguration(sendToChatConfig);
    const agentsMdProblem = useAgentsMdFileProblem();
    if (strictErrors.length > 0) {
        const msg = `[Status Page] Invalid strict AI configuration:\n- ${strictErrors.join('\n- ')}`;
        console.error(msg);
    }
    const questId = WsPaths.getWorkspaceQuestId();

    // Queue and timer state
    let queueAutoSend = true;
    let queueAutoStart = false;
    let queueAutoPause = true;
    let queueAutoContinue = false;
    let queueRun = 'default';
    let queuePausedRuns: string[] = [];
    const queueSettings = readQueueSettings();
    const queueReloadPrompt = getQueueReloadAfterReloadSetting(queueSettings, questId);
    const queueReloadPromptEnabled = queueReloadPrompt.enabled === true;
    const queueReloadPromptText = queueReloadPrompt.prompt || '';
    try {
        const { PromptQueueManager } = await import('../managers/promptQueueManager.js');
        queueAutoSend = PromptQueueManager.instance.autoSendEnabled;
        queueAutoStart = PromptQueueManager.instance.autoStartEnabled;
        queueAutoPause = PromptQueueManager.instance.autoPauseEnabled;
        queueAutoContinue = PromptQueueManager.instance.autoContinueEnabled;
        queueRun = PromptQueueManager.instance.windowRun;
        queuePausedRuns = [...PromptQueueManager.instance.heldRuns];
    } catch { /* not initialised yet */ }
    let timerActivated = true;
    try {
        const { TimerEngine } = await import('../managers/timerEngine.js');
        timerActivated = TimerEngine.instance.timerActivated;
    } catch { /* not initialised yet */ }
    return {
        queue: {
            run: queueRun,
            pausedRuns: queuePausedRuns,
            autoSendEnabled: queueAutoSend,
            autoStartEnabled: queueAutoStart,
            autoPauseEnabled: queueAutoPause,
            autoContinueEnabled: queueAutoContinue,
            reloadPromptAfterReloadEnabled: queueReloadPromptEnabled,
            reloadPromptAfterReloadText: queueReloadPromptText,
            scopeLabel: questId ? `quest: ${questId}` : 'workspace',
        },
        timer: {
            timerActivated,
        },
        cliServer: {
            running: cliStatus.running,
            port: cliStatus.port,
            autostart: getCliServerAutostart(),
        },
        // Live runtime state from the lifecycle controller (#19): the actually
        // bound host:port while running, or { running: false } when stopped.
        // Settings are per-quest (extension_config.{quest}.yaml); autostart is
        // machine-scoped (per-quest, per-host config file). Neither is in the
        // shared send-to-chat config.
        mcpServer: (() => {
            const settings = readEffectiveMcpServerSettings();
            return { ...buildMcpServerCardModel(settings, getMcpServerStatus(), getMcpServerAutostart()), effectiveToolCounts: mcpEffectiveToolCounts(settings) };
        })(),
        bridge: {
            // The client object exists from activation on; whether its process runs is what counts.
            connected: bridgeClient?.isRunning() ?? false,
            currentProfile: bridgeConfig?.current ?? 'default',
            profiles: bridgeConfig ? Object.keys(bridgeConfig.profiles) : ['default'],
        },
        trail: {
            enabled: isTrailEnabled(),
            maxRawFiles: rawTrailMaxFiles(sendToChatConfig?.trail),
            compactMaxEntries: compactTrailMaxEntries(sendToChatConfig?.trail),
            toolResultsMaxAgeDays: configuredToolResultRetention().maxAgeDays,
            toolResultsMaxPerSession: configuredToolResultRetention().maxPerSession,
        },
        configErrors: [...layoutConfigErrors(), ...generatedSchemaErrors(), ...workspaceAspectErrors(), ...(agentsMdProblem ? [agentsMdProblem] : []), ...strictErrors],
        staleSchemaCopies: hasStaleSchemaCopies(),
        missingUseAgentsMdFile: !!agentsMdProblem,
        build: checkBuildStatus(),
        dartBinaries: currentDartBinariesStatus(),
        usage: usageSummary(),
        ...(() => {
            const anthropic = getAnthropicSection();
            const configurations = anthropic.configurations ?? [];
            return {
                anthropicConfigurationChoices: configurations.map((c) => ({
                    id: c.id, name: c.name || c.id,
                })),
                anthropicApiKeyEnvVar: directApiKeyEnvVar(anthropic),
                anthropicConfigurationsSummary: configurations.map((cc) => {
                    const transport = cc.transport === 'agentSdk'
                        ? 'agentSdk'
                        : cc.transport === 'vscodeLm'
                            ? 'vscodeLm'
                            : 'direct';
                    return {
                        id: cc.id,
                        name: cc.name || cc.id,
                        model: cc.model || '',
                        transport: transport as 'direct' | 'agentSdk' | 'vscodeLm',
                        permissionMode: cc.agentSdk?.permissionMode,
                        promptCachingEnabled: cc.promptCachingEnabled === true,
                        historyMode: cc.historyMode || '',
                        isDefault: cc.isDefault === true,
                        maxTokens: cc.maxTokens,
                        maxRounds: cc.maxRounds,
                        temperature: cc.temperature,
                        maxHistoryTokens: cc.maxHistoryTokens,
                        overrides: configurationOverrides(cc as unknown as Record<string, unknown>),
                        memoryToolsEnabled: cc.memoryToolsEnabled,
                        settingSources: cc.agentSdk?.settingSources,
                        maxTurns: cc.agentSdk?.maxTurns,
                        vscodeLmVendor: cc.vscodeLm?.vendor,
                        vscodeLmFamily: cc.vscodeLm?.family,
                        vscodeLmModelId: cc.vscodeLm?.modelId,
                    };
                }),
            };
        })(),
    };
}

/** Escape text for safe embedding in HTML element content (e.g. inside &lt;textarea&gt;). */
function escapeHtmlContent(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * The Extension build section: which build this window runs and which is
 * installed; when a newer one is installed, a warning and a Reload button
 * (never a reload by itself — it ends a queue send that is running).
 */
export function buildSectionHtml(build: BuildStatus | undefined): string {
    if (!build) { return ''; }
    const warn = build.reloadNeeded
        ? 'border-color: var(--vscode-inputValidation-warningBorder); background: var(--vscode-inputValidation-warningBackground);'
        : '';
    const reload = build.reloadNeeded
        ? `<div class="sp-settings-row"><label>A newer build is installed.</label>
            <div class="sp-controls"><button class="sp-btn primary" data-status-action="reloadWindow" title="Reload this window to run the installed build (a queue send that is running is ended)">Reload window</button></div></div>`
        : '';
    return `<div class="sp-section" data-section="build"${warn ? ` style="${warn}"` : ''}>
        <div class="sp-section-header"><span class="sp-section-title">🧩 Extension build</span></div>
        <div class="sp-settings-row"><label>Running:</label><span>${escapeHtmlContent(buildLabel(build.running))}</span></div>
        <div class="sp-settings-row"><label>Installed:</label><span>${escapeHtmlContent(buildLabel(build.installed))}</span></div>
        ${reload}
    </div>`;
}

/**
 * The first section of the Status Page (and of @WS): set up a new workspace
 * folder from the template the VSIX carries (`tomAi.setupWorkspaceFolder`),
 * create a new quest in this workspace (`tomAi.createQuest`), and the
 * Provider SDKs page (`tomAi.providerSdks`) with the providers installed.
 */
export function setupWorkspaceSectionHtml(providers: readonly string[] = installedProviders()): string {
    return `<div class="sp-section" data-section="setupWorkspace">
        <div class="sp-settings-row"><label>🆕 A new workspace from the bundled template:</label>
            <div class="sp-controls"><button class="sp-btn" data-status-action="setupWorkspaceFolder" title="Unpack the workspace template (configuration, guidelines, _ai roles and processes) into a folder">Setup new workspace folder</button></div></div>
        <div class="sp-settings-row"><label>🧭 A new quest in this workspace:</label>
            <div class="sp-controls"><button class="sp-btn" data-status-action="createQuest" title="Create a quest's folder and files, and the todo that defines the quest with you">Create new quest</button></div></div>
        <div class="sp-settings-row"><label>🔌 Provider SDKs — installed: ${escapeHtmlContent(providers.length ? providers.join(', ') : 'none')}</label>
            <div class="sp-controls"><button class="sp-btn" data-status-action="openProviderSdks" title="Install, update or remove the model providers' SDKs (the extension does not carry them)">Provider SDKs</button></div></div>
    </div>`;
}

const DART_SOURCE_LABEL = { configured: 'configured', bundled: 'bundled', missing: 'missing' } as const;
/** Where a tom build tool was found (services/buildTools.ts). */
const BUILD_TOOL_LABEL: Record<BuildToolSource, string> = { configured: 'configured', layer: 'binaries layer', path: 'PATH', bundled: 'bundled', missing: 'missing' };

/**
 * The Dart binaries section: this platform, and for tom_bs (DartScript) and
 * tomspecs (TomSpecs process checks, CodeSpecs validation and mapping)
 * whether each is configured, bundled
 * or missing, with a button to the page about them. Warns when one is missing.
 */
export function dartBinariesSectionHtml(status: DartBinariesStatus | undefined): string {
    if (!status) { return ''; }
    const warn = status.missing.length > 0
        ? ' style="border-color: var(--vscode-inputValidation-warningBorder); background: var(--vscode-inputValidation-warningBackground);"'
        : '';
    const rows = status.binaries.map((b) => {
        const where = b.path ?? (b.configuredPath ? `configured as ${b.configuredPath}, which does not exist` : '');
        return `<div class="sp-settings-row"><label>${escapeHtmlContent(binaryFileName(b.name, status.platform))} (${escapeHtmlContent(DART_BINARY_FEATURE[b.name])}):</label>`
            // An optional binary (md_export) that is missing takes one feature away: no warning sign.
            + `<span title="${escapeHtmlContent(where).replace(/"/g, '&quot;')}">${b.source === 'missing' && !OPTIONAL_DART_BINARIES.includes(b.name) ? '⚠️ ' : ''}${DART_SOURCE_LABEL[b.source]}${b.source === 'missing' && OPTIONAL_DART_BINARIES.includes(b.name) ? ' (optional)' : ''}</span></div>`;
    }).join('\n        ');
    // The tom build tools the VSIX bundles as the last fallback (vscimpb83): where each was found.
    const toolRows = (status.buildTools ?? []).map((t) =>
        `<div class="sp-settings-row" data-build-tool="${t.name}"><label>${escapeHtmlContent(buildToolFileName(t.name, status.platform))} (${escapeHtmlContent(BUILD_TOOL_PURPOSE[t.name])}):</label>`
        + `<span title="${escapeHtmlContent(t.path ?? t.searched.join('\n')).replace(/"/g, '&quot;')}">${t.source === 'missing' ? '⚠️ ' : ''}${BUILD_TOOL_LABEL[t.source]}</span></div>`,
    ).join('\n        ');
    return `<div class="sp-section" data-section="dartBinaries"${warn}>
        <div class="sp-section-header"><span class="sp-section-title">🎯 Dart binaries</span></div>
        <div class="sp-settings-row"><label>Platform:</label><span>${escapeHtmlContent(status.platform)}</span></div>
        ${rows}
        ${toolRows ? `<div class="sp-settings-row"><label><b>Build tools</b> (bundled as the last fallback):</label><span></span></div>\n        ${toolRows}` : ''}
        <div class="sp-settings-row"><label>${status.missing.length > 0 ? 'What is missing and how to add it:' : 'About these binaries:'}</label>
            <div class="sp-controls"><button class="sp-btn${status.missing.length > 0 ? ' primary' : ''}" data-status-action="showDartBinariesHelp" title="Open the page about the Dart-built binaries">Open the page</button></div></div>
    </div>`;
}

/**
 * Generate embedded status panel HTML for use in the @WS sidebar.
 * This is a full version mirroring all sections from the status page.
 */
/**
 * The Status Page's *Configuration* section: the configuration is edited in the
 * Tom AI Configuration editor (configEditor-handler.ts); one link per section
 * the Status Page had, opening the editor there.
 */
export function configurationLinksSectionHtml(): string {
    const links = Object.values(STATUS_SECTION_TO_EDITOR).map((id) => {
        const title = CONFIG_EDITOR_SECTIONS.find((s) => s.id === id)?.title ?? id;
        return `<button class="sp-btn small" data-status-action="openConfigurationEditor" data-config-section="${escapeHtml(id)}" title="Open the Configuration editor at ${escapeHtml(title)}">${escapeHtmlContent(title)}</button>`;
    }).join(' ');
    return `<div class="sp-section" data-section="configuration">
        <div class="sp-section-header">
            <span class="sp-section-title">⚙️ Configuration</span>
        </div>
        <div class="sp-settings-row">
            <span>The configuration is edited in the Configuration editor: every key with its value per layer (user-global, root, workspace, quest, this host), which one wins, and writes into the layer you pick; with the buttons and forms these sections had.</span>
        </div>
        <div class="sp-settings-row sp-config-links">${links}</div>
    </div>`;
}

export function getEmbeddedStatusHtml(status: StatusData): string {
    const cliStatusText = status.cliServer.running 
        ? `Running on port ${status.cliServer.port}` 
        : 'Stopped';
    const bridgeStatusText = status.bridge.connected
        ? 'Connected'
        : status.dartBinaries?.missing.includes('tom_bs') ? 'Not available (tom_bs missing)' : 'Disconnected';
    const profileOptions = status.bridge.profiles.map(p => 
        `<option value="${p}" ${p === status.bridge.currentProfile ? 'selected' : ''}>${p}</option>`
    ).join('');
    
    
    const strictErrorsHtml = status.configErrors.length > 0
        ? `<div class="sp-section" style="border-color: var(--vscode-inputValidation-errorBorder); background: var(--vscode-inputValidation-errorBackground);">
            <div class="sp-section-header"><span class="sp-section-title">⚠️ Configuration Errors</span></div>
            <div style="font-size:12px;line-height:1.4;white-space:pre-wrap;">${status.configErrors.map(e => `• ${escapeHtmlContent(e)}`).join('<br>')}</div>
            ${status.staleSchemaCopies ? '<div class="sp-controls"><button class="sp-btn" data-status-action="removeStaleSchemaCopies" title="Asks first, with the list of folders">Remove stale schema copies…</button></div>' : ''}
            ${status.missingUseAgentsMdFile ? '<div class="sp-controls"><button class="sp-btn" data-status-action="addUseAgentsMdFile" title="Writes chat.useAgentsMdFile: true into the open .code-workspace">Add chat.useAgentsMdFile</button></div>' : ''}
        </div>`
        : '';

    return `
<div class="sp-panel">
    <div class="sp-header-actions">
        <button class="sp-btn primary" data-status-action="openConfigurationEditor" title="Open the Tom AI Configuration editor: every configuration key per layer"><span class="codicon codicon-settings"></span> Configuration editor</button>
    </div>
    ${extensionToolsOverviewHtml()}
    ${setupWorkspaceSectionHtml()}
    ${configurationLinksSectionHtml()}
    ${strictErrorsHtml}
    ${buildSectionHtml(status.build)}
    ${dartBinariesSectionHtml(status.dartBinaries)}
    ${usageSectionHtml(status.usage)}
    <!-- Queue & Timer Switches -->
    <div class="sp-section">
        <div class="sp-section-header">
            <span class="sp-section-title">🔄 Queue &amp; Timer</span>
        </div>
        <div class="sp-settings-row" title="The prompt queue's settings are per process run; these are the window's run's. The queue editor shows and sets every run's.">
            <label>Run:</label>
            <span>${escapeHtml(status.queue.run)} (this window's)${status.queue.pausedRuns.length ? ` · paused runs: ${escapeHtml(status.queue.pausedRuns.join(', '))}` : ''}</span>
        </div>
        <div class="sp-settings-row">
            <label>Queue Auto-Send:</label>
            <div class="sp-controls sp-toggle">
                <button class="sp-btn ${status.queue.autoSendEnabled ? 'primary' : ''}" data-status-action="setQueueOn">On</button>
                <button class="sp-btn ${!status.queue.autoSendEnabled ? 'primary' : ''}" data-status-action="setQueueOff">Off</button>
            </div>
            <label>Auto-Start:</label>
            <div class="sp-controls sp-toggle">
                <button class="sp-btn ${status.queue.autoStartEnabled ? 'primary' : ''}" data-status-action="setQueueAutoStartOn">On</button>
                <button class="sp-btn ${!status.queue.autoStartEnabled ? 'primary' : ''}" data-status-action="setQueueAutoStartOff">Off</button>
            </div>
            <label>Auto-Pause:</label>
            <div class="sp-controls sp-toggle">
                <button class="sp-btn ${status.queue.autoPauseEnabled ? 'primary' : ''}" data-status-action="setQueueAutoPauseOn">On</button>
                <button class="sp-btn ${!status.queue.autoPauseEnabled ? 'primary' : ''}" data-status-action="setQueueAutoPauseOff">Off</button>
            </div>
            <label>Auto-Continue:</label>
            <div class="sp-controls sp-toggle">
                <button class="sp-btn ${status.queue.autoContinueEnabled ? 'primary' : ''}" data-status-action="setQueueAutoContinueOn">On</button>
                <button class="sp-btn ${!status.queue.autoContinueEnabled ? 'primary' : ''}" data-status-action="setQueueAutoContinueOff">Off</button>
            </div>
        </div>
        <div class="sp-settings-row">
            <label>Timer:</label>
            <div class="sp-controls sp-toggle">
                <button class="sp-btn ${status.timer.timerActivated ? 'primary' : ''}" data-status-action="setTimerOn">On</button>
                <button class="sp-btn ${!status.timer.timerActivated ? 'primary' : ''}" data-status-action="setTimerOff">Off</button>
            </div>
        </div>
        <div class="sp-settings-row" style="align-items:flex-start">
            <label style="padding-top:2px">After Reload:</label>
            <label style="display:inline-flex;align-items:center;gap:4px;color:var(--vscode-foreground)">
                <input type="checkbox" id="sp-reloadPromptEnabled" ${status.queue.reloadPromptAfterReloadEnabled ? 'checked' : ''}>
                Send prompt after reload
            </label>
            <span class="sp-reload-help" style="font-size:11px;color:var(--vscode-descriptionForeground)">When the window starts, the prompt is queued at the front of its run's queue, with that run's defaults (transport, profile, session), and sent as Continue sends it — also while the queue is paused.</span>
            <span style="font-size:11px;color:var(--vscode-descriptionForeground)">Scope: ${escapeHtmlContent(status.queue.scopeLabel)}</span>
        </div>
        <div class="sp-settings-row" style="align-items:flex-start">
            <label style="padding-top:4px">Prompt:</label>
            <textarea id="sp-reloadPromptText" data-completion="on" rows="3" style="flex:1;min-width:220px;max-width:none" placeholder="Prompt queued at the front of the run's queue after a window reload">${escapeHtmlContent(status.queue.reloadPromptAfterReloadText || '')}</textarea>
            <button class="sp-btn" data-status-action="saveReloadPromptAfterReload">Save</button>
        </div>
    </div>

    <!-- AI Trail Section -->
    <div class="sp-section">
        <div class="sp-section-header">
            <span class="sp-section-title">📝 AI Trail</span>
            <span class="sp-badge ${status.trail.enabled ? 'sp-running' : 'sp-stopped'}">${status.trail.enabled ? 'On' : 'Off'}</span>
        </div>
        <div class="sp-controls sp-toggle">
            <button class="sp-btn ${status.trail.enabled ? 'primary' : ''}" data-status-action="setTrailOn">On</button>
            <button class="sp-btn ${!status.trail.enabled ? 'primary' : ''}" data-status-action="setTrailOff">Off</button>
        </div>
        <div class="sp-settings-row">
            <label>Max raw files per folder:</label>
            <input type="number" id="sp-trailMaxRawFiles" value="${status.trail.maxRawFiles}" min="10" max="100000">
            <label title="The prompt / answer turns this machine's compact trail of a quest (history/trail.&lt;host&gt;.md) keeps; beyond it the oldest are dropped on the next write, but only those the quest's history covers already.">Compact trail — turns per file:</label>
            <input type="number" id="sp-trailCompactMaxEntries" value="${status.trail.compactMaxEntries}" min="10" max="100000">
            <button class="sp-btn" data-status-action="updateTrailSettings">Save</button>
        </div>
        <div class="sp-settings-row" title="Every tool call of a session is stored (history/&lt;host&gt;/sessions/&lt;session&gt;/trail/tool_results/t&lt;n&gt;.json) so tomAi_readPastToolResult can read it later. After each send the oldest are pruned: those older than the days given and those beyond the newest per session. 0 switches a limit off.">
            <label>Stored tool results — keep days:</label>
            <input type="number" id="sp-trailToolResultsMaxAgeDays" value="${status.trail.toolResultsMaxAgeDays}" min="0" max="3650">
            <label>at most per session:</label>
            <input type="number" id="sp-trailToolResultsMaxPerSession" value="${status.trail.toolResultsMaxPerSession}" min="0" max="1000000">
        </div>
    </div>

    <!-- CLI Server Section -->
    <div class="sp-section">
        <div class="sp-section-header">
            <span class="sp-section-title">📡 CLI Server</span>
            <span class="sp-badge ${status.cliServer.running ? 'sp-running' : 'sp-stopped'}">${cliStatusText}</span>
        </div>
        <div class="sp-controls">
            <button class="sp-btn ${status.cliServer.running ? '' : 'primary'}" data-status-action="startCliServer">Start</button>
            <button class="sp-btn ${status.cliServer.running ? 'primary' : ''}" data-status-action="stopCliServer">Stop</button>
            <label style="margin-left:8px;font-size:12px;display:inline-flex;align-items:center;gap:3px">
                <input type="checkbox" id="sp-cliAutostart" ${status.cliServer.autostart ? 'checked' : ''} onchange="sendStatusAction('setCliAutostart',{enabled:this.checked})" />
                Autostart
            </label>
        </div>
    </div>
${renderMcpServerCard(status.mcpServer, AVAILABLE_LLM_TOOLS, getMcpReadOnlyToolNames())}

    <!-- Bridge Section -->
    <div class="sp-section">
        <div class="sp-section-header">
            <span class="sp-section-title">🔗 Bridge</span>
            <span class="sp-badge ${status.bridge.connected ? 'sp-running' : 'sp-stopped'}">${bridgeStatusText}</span>
        </div>
        <div class="sp-controls">
            <button class="sp-btn primary" data-status-action="restartBridge">Restart</button>
            <select id="sp-bridgeProfile" data-status-select="switchProfile">${profileOptions}</select>
        </div>
        <div class="sp-mode-buttons">
            <span>Mode:</span>
            <button class="sp-btn ${status.bridge.currentProfile === 'development' ? 'primary' : ''}" data-status-action="switchToDevelopment">Dev</button>
            <button class="sp-btn ${status.bridge.currentProfile === 'production' ? 'primary' : ''}" data-status-action="switchToProduction">Prod</button>
        </div>
    </div>

    <!-- Open Full Status Page -->
    <div class="sp-section sp-fullpage">
        <button class="sp-btn primary sp-expand" data-status-action="openFullStatusPage">
            <span class="codicon codicon-link-external"></span> Open Full Status Page
        </button>
    </div>
</div>`;
}

/**
 * CSS styles for the embedded status panel. Extracted to
 * ./statusPage/statusPageStyles.ts in Wave 3.2 — re-exported
 * here so downstream callers (wsPanel-handler, bottom-panel
 * embed) keep their imports unchanged.
 */
import { getEmbeddedStatusStyles } from './statusPage/statusPageStyles';
import { configuredToolResultRetention } from '../services/tool-result-store';
import { DEFAULT_RUN_SESSION } from '../utils/runSessions';
import { generatedSchemaErrors, hasStaleSchemaCopies, removeStaleSchemaCopiesConfirmed } from '../services/generatedSchemasService';
import { addUseAgentsMdFile, useAgentsMdFileProblem } from '../services/agentsMdSetting';
export { getEmbeddedStatusStyles };


/**
 * Shared JavaScript for wiring up status panel event listeners.
 * Used by both the embedded sidebar panel and the full status page.
 */
export function getStatusPanelListenersScript(): string {
    // The listener implementation now lives verbatim in
    // media/statusPage/listeners.js (Phase B.11 webview restructuring). The @WS
    // accordion embed inlines it through this function; the standalone status page
    // loads the same file directly via media/statusPage/index.html.
    return readMediaText('statusPage', 'listeners.js');
}

/**
 * Show the status page webview panel.
 *
 * The shell (head, CSP, container, full-page CSS) now lives in
 * media/statusPage/{index.html,page.css,status.css,listeners.js,main.js} and is
 * rendered through the uniform webview loader (Phase B.11). The data-driven body
 * (getEmbeddedStatusHtml) is delivered via postMessage: the webview pulls it on
 * load with {type:'getStatusData'} and we re-send it on every refresh, so a
 * refresh re-injects the body in place instead of rebuilding the whole document
 * (preserving the user's collapse/scroll state — the §3 content-injection pattern,
 * matching the @WS accordion embed).
 */
/** A section to scroll to once the page has rendered (`tomAi.statusPage <section>`). */
let pendingReveal: string | undefined;

/**
 * Show the Status Page; with `section` (a section id such as `telegram`, `mcpConfig`, `usage`), open that section
 * and scroll to it.
 */
export async function showStatusPageHandler(section?: string): Promise<void> {
    // A configuration section the Status Page had: the Configuration editor holds it now (13d_wslayout-4).
    if (typeof section === 'string' && section in STATUS_SECTION_TO_EDITOR) {
        await vscode.commands.executeCommand('tomAi.configurationEditor', STATUS_SECTION_TO_EDITOR[section]);
        return;
    }
    if (typeof section === 'string' && section) { pendingReveal = section; }
    if (statusPanel) {
        statusPanel.reveal();
        await refreshStatusPage();
        return;
    }

    const extPath = getExtensionPath();
    statusPanel = vscode.window.createWebviewPanel(
        'tomStatusPage',
        'Tom Extension Status',
        vscode.ViewColumn.Active,
        getStatusPageWebviewOptions(extPath),
    );

    bindStatusPanel(statusPanel);
    await refreshStatusPage();
}

/** Webview options shared by the fresh-open and reload-restore paths. */
function getStatusPageWebviewOptions(extPath: string | undefined): vscode.WebviewOptions {
    return {
        enableScripts: true,
        // media/ and the codicons font (the overview's icons).
        localResourceRoots: extPath
            ? [vscode.Uri.file(path.join(extPath, 'media')), vscode.Uri.file(path.join(extPath, 'node_modules', '@vscode', 'codicons', 'dist'))]
            : undefined,
    };
}

/**
 * Wire a (freshly-created or reload-restored) status panel: paint the HTML,
 * wire completion + action messages, and clear the singleton on dispose. The
 * status page is fully data-driven (every value is re-gathered on open), so the
 * reload path needs no persisted state beyond "the panel was open".
 */
function bindStatusPanel(panel: vscode.WebviewPanel): void {
    statusPanel = panel;

    const extPath = getExtensionPath();
    const codiconsUri = extPath
        ? panel.webview.asWebviewUri(vscode.Uri.file(path.join(extPath, 'node_modules', '@vscode', 'codicons', 'dist', 'codicon.css'))).toString()
        : '';
    panel.webview.html = loadWebviewHtml(panel.webview, 'statusPage', {
        init: { codiconsUri },
    });
    wireCompletionMessages(panel.webview);

    // Handle messages from the webview - delegates to the shared handleStatusAction
    panel.webview.onDidReceiveMessage(async (msg) => {
        if (msg.type === 'getStatusData') {
            await refreshStatusPage();
            return;
        }
        if (msg.type === 'statusAction') {
            await handleStatusAction(msg.action, msg);
        }
        // Refresh the status page after any action (skip for actions that manage their own UI)
        var skipRefresh = msg.action === 'saveSchedule';
        if (!skipRefresh) { setTimeout(refreshStatusPage, 500); }
    });

    panel.onDidDispose(() => {
        statusPanel = undefined;
    });
}

/**
 * Register the serializer that restores the status page after a window reload.
 * Without it the recreated tab is left blank and inert. Called once at
 * activation from extension.ts.
 */
export function registerStatusPageSerializer(context: vscode.ExtensionContext): void {
    context.subscriptions.push(
        vscode.window.registerWebviewPanelSerializer('tomStatusPage', {
            async deserializeWebviewPanel(panel: vscode.WebviewPanel): Promise<void> {
                if (statusPanel) { panel.dispose(); return; }
                panel.webview.options = getStatusPageWebviewOptions(getExtensionPath());
                bindStatusPanel(panel);
                await refreshStatusPage();
            },
        })
    );
}

/**
 * Refresh the status page by re-sending the data-driven body to the webview,
 * which re-injects it and re-wires its listeners (see media/statusPage/main.js).
 *
 * Exported so the MCP lifecycle controller (#19) can push the live bound port to
 * the card on every start/stop via its `onChange` hook. No-op when the panel is
 * closed.
 */
export async function refreshStatusPage(): Promise<void> {
    if (!statusPanel) { return; }
    const status = await gatherStatusData();
    statusPanel.webview.postMessage({ type: 'statusData', html: getEmbeddedStatusHtml(status) });
    if (pendingReveal) {
        statusPanel.webview.postMessage({ type: 'revealSection', section: pendingReveal });
        pendingReveal = undefined;
    }
}

/**
 * Toggle trail and show notification
 */
export async function toggleTrailHandler(): Promise<void> {
    await toggleTrail();
}

/** The workspace layout's errors for Configuration Errors (an `_ai` folder that is missing or a broken link). */
function layoutConfigErrors(): string[] {
    const layout = getLayout();
    const aiMissing = layout ? describeAiMissing(layout) : undefined;
    return aiMissing ? [aiMissing] : [];
}


/** The workspace level's broken `@<path>` lines and file problems (gsel19), as Configuration Errors. */
function workspaceAspectErrors(): string[] {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { liveWorkspaceAspects } = require('../services/workspaceAspects') as typeof import('../services/workspaceAspects');
        return liveWorkspaceAspects().problems.map((p) => `Aspect guidelines, workspace level: ${p}`);
    } catch {
        return [];
    }
}
