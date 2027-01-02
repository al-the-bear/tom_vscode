/**
 * Tom AI VS Code Extension
 * 
 * Main extension entry point. This file handles activation, deactivation,
 * and command registration. All command implementations are in separate
 * handler files in the handlers/ directory.
 */

import { manualQueueConfirmerOf, setManualQueueConfirmer } from './services/manualQueueGuard';
import { vscodeConfirm } from './handlers/webviewPageHost';
import { ensureStandardRunLanes } from './services/standardRunLanes';
import { registerWindowSelection } from './handlers/windowSelection-handler';
import { startReleaseViewWatcher } from './services/releaseViewWatcher';
import { registerReleasesTree } from './handlers/releasesTree-handler';
import { registerReleaseStatusBar } from './handlers/releaseStatusBar';
import { registerReleaseStart } from './handlers/releaseStart-handler';
import { registerReleaseExplorer } from './handlers/releaseExplorer-handler';
import { registerReleaseMap } from './handlers/releaseMap-handler';
import { registerReleaseLines } from './handlers/releaseLines-handler';
import { registerReleaseTodos } from './handlers/releaseTodos-handler';
import { registerAgentCollaboration } from './handlers/agentCollaboration-handler';
import { registerResourceLeases } from './handlers/resourceLeases-handler';
import { registerBranchViews } from './handlers/branches-handler';
import { registerWorkspaceRepos } from './handlers/workspaceRepos-handler';
import { installTodoOnDone } from './handlers/todoOnDoneLive';
import { registerLiveHostPorts } from './handlers/hostPortsLive';
import { currentTodoFiledBy, setTodoFiledByContextProvider } from './managers/questTodoManager';
import { liveTodoFiledByContext } from './handlers/todoFiledByLive';
import { signalWindowShutdown } from './services/windowShutdown';
import { currentInteractionRun, currentQueueItemId } from './services/userWaits';
import { configureNotificationLog } from './services/notificationLog';
import { configureBranchStore } from './services/branchStore';
import { setQueueBranchCreator } from './services/queueBranches';
import { liveQueueBranchCreator } from './tools/branch-tools';
import { installReviewMergeCheck } from './tools/review-tools';
import { installPartnerPointerListener } from './tools/partner-member-tools';
import { configureNotificationStore } from './services/notificationStore';
import { pruneNotificationsLive } from './tools/notification-tools';
import { RELEASE_ITEM_ACTION_COMMAND, releaseItemActionCommand, releaseTodoChecks, startReleaseControlWatch } from './tools/release-todo-control-tools';
import { livePhaseHoldInconsistent, livePhaseHoldLook, QUEUE_RELEASE_TODO_COMMAND, queueReleaseTodoAsUser, setReleaseTodoQueueDialog } from './tools/release-todo-queue-tools';
import { showReleaseTodoQueueDialog } from './handlers/releaseTodoQueueDialog';
import { liveQueueLeasePorts, reconcileLiveReleaseLeases, startLeaseRenewal } from './tools/leasesLive';
import { startAgentMessages } from './tools/agentMessagesLive';
import { publishedInteraction, registerAgentCollab } from './tools/agentCollabLive';
import { setQueueLeasePorts } from './services/queueLeases';
import { configureResourceLog } from './services/resourceLog';
import { createHash } from 'crypto';
import { getCurrentToolContext } from './services/tool-execution-context';
import { registerNotificationsView } from './handlers/notifications-handler';
import { refreshUserNotifications, registerUserNotificationsView } from './handlers/userNotifications-handler';
import { callerSession } from './tools/session-param';
import { registerQuestNotesPanel } from './handlers/questNotesPanel-handler';
import { registerSendToLlmCommands } from './handlers/sendToLlm-handler';
import { setToolCallLogSink, setToolCallRecorder } from './utils/toolCallLog';
import { configureToolUseStore, recordToolCall, toolUseStoreFile, trimToolUseStore } from './services/toolUseStore';
import { registerToolUseView } from './handlers/toolUseView-handler';
import { registerConfigurationEditor } from './handlers/configEditor-handler';
import { getToolLogChannel, toolLog } from './utils/toolLog';
import { configureLoginShellEnv } from './utils/loginShellEnv';
import * as vscode from 'vscode';
import { setExtensionLogUri } from './utils/outputChannelLogs';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';

// Bridge and test utilities
import { DartBridgeClient } from './vscode-bridge';

// Command handlers
import { bridgeLog, reportException, getBridgeClient, initializeBridgeClient, executeInTomAiBuildHandler, executeAsScriptHandler, restartBridgeHandler, switchBridgeProfileHandler, runTestsHandler, reloadWindowHandler, startCliServerHandler, startCliServerCustomPortHandler, stopCliServerHandler, startProcessMonitorHandler, toggleBridgeDebugLoggingHandler, printConfigurationHandler, showHelpHandler, LocalLlmManager, setLocalLlmManager, registerChordMenuCommands, registerCommandlineCommands, registerCombinedCommands, registerStateMachineCommands, registerDsNotesViews, registerChatPanel, registerWsPanel, registerLogsPanel, registerChatVariablesEditorCommand, registerQueueEditorCommand, registerTimedRequestsEditorCommand, registerGlobalTemplateEditorCommand, registerRolesEditorCommands, registerReusablePromptEditorCommand, telegramTestHandler, telegramToggleHandler, telegramConfigureHandler, initTelegramCommands, disposeTelegramStandalone, readEffectiveTelegramRaw, showStatusPageHandler, registerStatusPageSerializer, toggleTrailHandler, getConfigPath, registerTrailViewerCommands, setExtensionPath } from './handlers';

import { registerQuestTodoCustomEditor } from './handlers/questTodoEditor-handler';
import { registerMarkdownBrowser } from './handlers/markdownBrowser-handler';
import { registerTrailCustomEditor } from './handlers/trailEditor-handler';
import { deleteCurrentWindowState, cleanupStaleWindowStates, ensureWindowStateRegistered, writeWindowHeartbeat } from './services/windowState';
import { getWorkspaceName } from './utils/panelYamlStore';
import { getChatResponseValues, clearChatResponseValues } from './handlers/handler_shared';
import { registerMinimalModePanels } from './handlers/minimalMode-handler';
import { getLayout, registerLayoutTracking, layoutWorkspaceFolder, onDidChangeLayout } from './utils/workspaceLayout';
import { recordWindowQuestWorkspaceFolder } from './services/aiWorkspaceLive';
import { initGeneratedSchemas } from './services/generatedSchemasService';
import { registerSetupWorkspaceFolderCommand } from './handlers/setupWorkspaceFolder-handler';
import { registerUpdateWorkspaceGuidelinesCommand } from './handlers/updateWorkspaceGuidelines-handler';
import { registerCreateQuestCommand } from './handlers/createQuest-handler';
import { openQuestOverviewOnce } from './handlers/questOverviewOnOpen-handler';
import { initTomScriptingBridgeHandler } from './handlers/tomScriptingBridge-handler';
import {
    McpServerController,
    defaultMcpServerStarter,
    setActiveMcpServerController,
    createTrailServiceMcpSink,
    reconcileMcpServerConfig,
    getMcpServerStatus,
} from './handlers/mcpServer-handler';
import { getCliServerStatus } from './handlers/cliServer-handler';
import { HEARTBEAT_INTERVAL_MS, vscodeVariantOf } from './utils/windowHeartbeat';
import { closeRemoteDeviceHere, readRemoteControlSettingsNow, registerRemoteServer, remoteServerRunsHere } from './handlers/remoteServer-handler';
import { registerRemotePairing } from './handlers/remotePairing-handler';
import { registerRemoteBridge } from './handlers/remoteBridge-handler';
import { registerRemoteDevicesPage } from './handlers/remoteDevices-handler';
import { registerRemoteRelay } from './handlers/remoteRelay-handler';
import { getRemotePushService, registerRemotePush } from './handlers/remotePush-handler';
import { RemoteDeviceStore } from './services/remoteDeviceStore';
import { checkBuildStatus, initBuildStatus } from './services/buildStatusService';
import { currentDartBinariesStatus, setDartBinariesConfigSource, summarizeDartBinaries } from './services/dartBinariesStatus';
import { projectListingNoticeLine, projectListingNoticeMarkdown, setProjectListingNotifier } from './services/workspaceProjects';
import { initProjectListing } from './handlers/projectListingWatcher-handler';
import { initDartBinariesHelp, showWithDartBinariesHelp } from './handlers/dartBinariesHelp-handler';
import { initPendingQuestionUi } from './handlers/askUser-handler';
import { initAgentSdkCliHelp } from './handlers/agentSdkCliHelp-handler';
import { initProviderSdks } from './handlers/providerSdks-handler';
import { dartScriptUnavailableMessage, isDartScriptAvailable } from './handlers/dartScriptGuard';
import { loadSendToChatConfig } from './utils/sendToChatConfig';
import { requestVersionCheck } from './utils/todoBlockingCascade';
import { registerVersionBlockCheck } from './services/versionBlockCheckLive';
import { registerProfileSwitch } from './services/profileSwitchLive';
import { aiFormatStartGate, startAiFormatCheck } from './handlers/aiFormatCheck-handler';
import { registerUsageLedger } from './services/usageLedgerService';
import { setAgentSdkUsageStoreDir } from './services/agentSdkUsageSnapshots';
import { collectWindowActivity, setWindowActivityBeat, watchWindowActivity, writeWindowActivityNow } from './handlers/windowActivity-handler';
import { registerRunsOverviewView } from './handlers/runsOverview-handler';
import { mcpLog, disposeMcpLogChannel } from './utils/mcpServerLog';
import { refreshStatusPage } from './handlers/statusPage-handler';
import { debounce } from './utils/debounce';
import { initializeDebugLogger, installConsoleDebugRouting, debugLog } from './utils/debugLogger';
import { monitorStartupStalls, trackWebviewStartup } from './utils/webviewStartupTiming';
import { TomAiConfiguration } from './utils/tomAiConfiguration';
import { WsPaths } from './utils/workspacePaths';
import { fillInMigratedProcesses, fillInLines } from './services/processStateFillIn';
import { hostSlugOf } from './utils/hostSlug';
import { TrailService } from './services/trailService';
import { readQueueSettings, getQueueReloadAfterReloadSetting } from './storage/queueFileStorage';

// Tom AI Chat tools
import { setBacklinkProvider } from './tools/codespecs-trace-tools';
import { backlinkIndexJson, isValidatorAvailable, setValidationSkippedNotifier } from './services/codespecs-validator';
import { initializeToolDescriptions } from './tools/guideline-tools';

// Chat Enhancement stores & managers
import { ChatVariablesStore } from './managers/chatVariablesStore';
import { ProcessStateStore } from './managers/processStateStore';
import { createSession, dropSessionBase, ensureRunDefaultSession, listSessions, readSession } from './services/agentSdkSessionStore';
import { sessionRun } from './utils/runSessions';
import { registerProcessView } from './handlers/processPanel-handler';
import { registerProcessFocus } from './handlers/processFocus-handler';
import { registerProcessStatus } from './handlers/processStatus-handler';
import { registerReleasePlanning } from './handlers/releasePlanning-handler';
import { installReleaseTaggedHook } from './tools/releaseEventsLive';
import { installProcessMoveMarkers, onSuggestionsDue } from './services/processActionService';
import { openProcessBranchingEditor } from './handlers/processBranching-handler';
import { registerNestedProcessCommands } from './services/nestedProcessCommands';
import { registerSessionsView } from './handlers/sessionsView-handler';
import { registerVscResourcesView } from './handlers/vscResourcesView-handler';
import { registerPrerequisitesView } from './handlers/prerequisitesView-handler';
import { registerPrerequisitesEditor } from './handlers/prerequisitesEditor-handler';
import { registerProcessEditor } from './handlers/processEditor-handler';
import { registerProcessTemplateEditor } from './handlers/processTemplateEditor-handler';
import { registerQuestManagementView } from './handlers/questManagement-handler';
import { registerProductManagementView } from './handlers/productManagement-handler';
import { registerWorkspacesView } from './handlers/workspacesView-handler';
import { registerDefaultResourcesView } from './handlers/defaultResources-handler';
import { registerDeployPublishView } from './handlers/deployPublish-handler';
import { registerGroupPromptEditor } from './handlers/groupPromptEditor-handler';
import { AnthropicHandler } from './handlers/anthropic-handler';
import { TwoTierMemoryService } from './services/memory-service';
import { registerMemoryPanelCommand } from './handlers/memoryPanel-handler';
import { registerHistoryRebuildNotice } from './handlers/historyRebuildNotice-handler';
import { SessionTodoStore } from './managers/sessionTodoStore';
import { PromptQueueManager } from './managers/promptQueueManager';
import { TimerEngine } from './managers/timerEngine';
import {
    getCliServerAutostart,
    getMcpServerAutostart,
    migrateQuestExtensionConfig,
    readEffectiveMcpServerSettings,
    questConfigPath,
} from './managers/extensionConfigStore';
import { QUEST_CONFIG_FOLDER } from './utils/questConfigFiles';
import { registerChatVariableResolvers } from './tools/chatVariableResolvers';
import { instrumentWebviewMessages } from './utils/webviewMessageInstrumentation';
import { markShuttingDown, setOpenAskChatSender } from './services/openAskRecord';
import { startUserNotificationEmitter } from './services/userNotificationEmitter';
import { userInteractions } from './services/userInteractions';
import { configureWindowRequests, onRequestNotTaken, publishInteractions, startWindowRequests } from './services/windowRequests';
import { configureWorkspaceSilence } from './services/workspaceSilence';
import { configureReloadRound } from './services/reloadRound';
import { registerReloadRound } from './handlers/reloadRound-handler';
import { configureQueueBarriers, setBarrierRemovalLog } from './services/queueBarriers';
import { logQueue } from './utils/queueLogger';
import { queueControlRequestHandlers, registerQueueControl } from './handlers/queueControlHost';
import { configureAnswersStore } from './services/userAnswersStore';
import { configureQaTrail } from './services/qaJournal';
import { answerAskHere } from './services/inlineAnswers';
import { windowWorkspaceField } from './handlers/windowFront';
import { compactTrailMaxEntries } from './utils/compactTrailTrim';
import { initQaPanel, refreshQaPage } from './handlers/qaPanel-handler';
import { registerRecentPromptsPanel } from './handlers/recentPromptsPanel-handler';
import { applyAspectChoiceRequest, applyAspectRenameRequest, registerAspectChoiceCommands } from './handlers/aspectChoiceCommands';
import { initNightMode, setNightMode } from './services/nightMode';
import { registerRevisioningModeVariables } from './tools/revisioning-mode-tools';
import { registerAspectSectionEditorCommand } from './handlers/aspectSectionEditor-handler';

// Global manager instance for Prompt Expander
let localLlmManager: LocalLlmManager | undefined;

// Global manager instance for AI Conversation

// Lifecycle controller for the standalone MCP server (plan §7.5, todo #19).
// Owns the single running server; pushes the live bound port to the Status Page
// on every start/stop and is disposed on deactivate.
let mcpServerController: McpServerController | undefined;

let instrumentationInstalled = false;

/** When activate() began (performance.now()), for the views' start-up timings. */
let activationStartedAt: number | undefined;
/** The release timer groups kept in step with the releases running (09_cex2; set when the release watch starts). */
let reconcileReleaseTimers: (() => void) | undefined;

function installGlobalInstrumentation(): void {
    if (instrumentationInstalled) {
        return;
    }
    instrumentationInstalled = true;

    try {
        const commandsAny = vscode.commands as unknown as {
            registerCommand: typeof vscode.commands.registerCommand;
            __tomAiInstrumented?: boolean;
        };
        if (!commandsAny.__tomAiInstrumented) {
            const originalRegisterCommand = vscode.commands.registerCommand.bind(vscode.commands);
            commandsAny.registerCommand = ((command: string, callback: (...args: unknown[]) => unknown, thisArg?: unknown) => {
                const wrappedCallback = async (...args: unknown[]) => {
                    debugLog(`command triggered: ${command} args=${JSON.stringify(args, (_k, v) => typeof v === 'function' ? '[Function]' : v)}`, 'INFO', 'command.trigger');
                    try {
                        return await Promise.resolve(callback.apply(thisArg, args));
                    } catch (error) {
                        reportException(`command:${command}`, error, { argsCount: args.length });
                        throw error;
                    }
                };
                return originalRegisterCommand(command, wrappedCallback, thisArg);
            }) as typeof vscode.commands.registerCommand;
            commandsAny.__tomAiInstrumented = true;
        }

        const windowAny = vscode.window as unknown as {
            registerWebviewViewProvider: typeof vscode.window.registerWebviewViewProvider;
            __tomAiWebviewInstrumented?: boolean;
        };
        if (!windowAny.__tomAiWebviewInstrumented) {
            const originalRegisterWebviewProvider = vscode.window.registerWebviewViewProvider.bind(vscode.window);
            windowAny.registerWebviewViewProvider = ((viewId, provider, options) => {
                const wrappedProvider: vscode.WebviewViewProvider = {
                    ...provider,
                    resolveWebviewView(webviewView, webviewViewResolveContext, token) {
                        const resolveStart = performance.now();
                        debugLog(`webview resolve triggered: ${viewId}`, 'INFO', 'webview.resolve');
                        try {
                            instrumentWebviewMessages(webviewView.webview, {
                                source: viewId,
                                skipTypes: ['loadWindowStates', 'poll', 'ping'],
                                slowHandlerMs: 500,
                                log: (line) => debugLog(`webview message: ${line}`, 'INFO', 'webview.message'),
                                report: (where, error, details) => reportException(`webview:${where}`, error, details),
                            });
                            trackWebviewStartup(
                                webviewView.webview,
                                viewId,
                                activationStartedAt,
                                (line) => debugLog(line, 'INFO', 'webview.startup'),
                            );

                            provider.resolveWebviewView(webviewView, webviewViewResolveContext, token);
                            const resolveMs = Math.round((performance.now() - resolveStart) * 100) / 100;
                            debugLog(`resolveWebviewView(${viewId}): ${resolveMs}ms`, 'INFO', 'webview.resolve');
                        } catch (error) {
                            const resolveMs = Math.round((performance.now() - resolveStart) * 100) / 100;
                            debugLog(`resolveWebviewView(${viewId}): FAILED after ${resolveMs}ms`, 'ERROR', 'webview.resolve');
                            reportException(`webviewProvider:${viewId}.resolveWebviewView`, error);
                            throw error;
                        }
                    },
                };
                return originalRegisterWebviewProvider(viewId, wrappedProvider, options);
            }) as typeof vscode.window.registerWebviewViewProvider;
            windowAny.__tomAiWebviewInstrumented = true;
        }

        const customEditorAny = vscode.window as unknown as {
            registerCustomEditorProvider: typeof vscode.window.registerCustomEditorProvider;
            __tomAiCustomEditorInstrumented?: boolean;
        };
        if (!customEditorAny.__tomAiCustomEditorInstrumented) {
            const originalRegisterCustomEditor = vscode.window.registerCustomEditorProvider.bind(vscode.window);
            customEditorAny.registerCustomEditorProvider = ((viewType, provider, options) => {
                const wrappedProvider: vscode.CustomTextEditorProvider = {
                    ...provider,
                    async resolveCustomTextEditor(document, webviewPanel, token) {
                        debugLog(`custom editor resolve triggered: ${viewType} file=${document.uri.fsPath}`, 'INFO', 'customEditor.resolve');
                        try {
                            if (viewType !== 'tomAi.trailViewer') {
                                instrumentWebviewMessages(webviewPanel.webview, {
                                    source: viewType,
                                    log: (line) => debugLog(`custom editor message: ${line}`, 'INFO', 'customEditor.message'),
                                    report: (where, error, details) => reportException(`customEditor:${where}`, error, details),
                                });
                            }

                            const resolver = (provider as { resolveCustomTextEditor?: (document: vscode.TextDocument, webviewPanel: vscode.WebviewPanel, token: vscode.CancellationToken) => unknown }).resolveCustomTextEditor;
                            if (typeof resolver !== 'function') {
                                throw new Error(`Custom editor provider for ${viewType} has no resolveCustomTextEditor`);
                            }
                            await Promise.resolve(resolver.call(provider, document, webviewPanel, token));
                            debugLog(`custom editor resolve completed: ${viewType} file=${document.uri.fsPath}`, 'INFO', 'customEditor.resolve');
                        } catch (error) {
                            reportException(`customEditor:${viewType}.resolveCustomTextEditor`, error, {
                                filePath: document.uri.fsPath,
                            });
                            throw error;
                        }
                    },
                };
                return originalRegisterCustomEditor(viewType, wrappedProvider, options);
            }) as typeof vscode.window.registerCustomEditorProvider;
            customEditorAny.__tomAiCustomEditorInstrumented = true;
        }

        // NOTE: We intentionally do NOT install process-level unhandledRejection
        // or uncaughtException handlers. In VS Code, all extensions share the
        // same Node.js process, so process-level handlers catch errors from OTHER
        // extensions (e.g., GitHub PR extension's HTTP errors with circular
        // TLSSocket references, GitLens auth errors). This causes noisy,
        // non-actionable error floods in our log output.
        // Our own code is already covered by the command/webview wrappers above.

        bridgeLog('Global instrumentation installed', 'INFO');
    } catch (error) {
        reportException('instrumentation:installGlobalInstrumentation', error);
    }
}

// ============================================================================
// Extension Lifecycle
// ============================================================================

/**
 * Expand the placeholders the extension supports in a `tomAi.configPath`
 * value: a leading `~`, `${home}`, and `${workspaceFolder}`. Kept local to
 * activation because it runs *before* `TomAiConfiguration.init()` — we cannot
 * route through the configuration singleton yet.
 */
function expandConfiguredConfigPath(raw: string, wsRoot: string): string {
    let result = raw;
    if (result.startsWith('~/') || result.startsWith('~\\') || result === '~') {
        result = path.join(os.homedir(), result.slice(1));
    }
    result = result.replace(/\$\{home\}/g, os.homedir());
    result = result.replace(/\$\{workspaceFolder\}/g, wsRoot);
    const tomRoot = getLayout()?.root;
    if (tomRoot) { result = result.replace(/\$\{tomRoot\}/g, tomRoot); }
    return result;
}

/**
 * Decide whether the open workspace is a Tom AI workspace.
 *
 * Historically this checked only for a `.tom/` folder directly under the
 * workspace root. That breaks nested layouts where the workspace root is a
 * *parent* of the actual Tom project (e.g. opening an umbrella
 * `al_the_bear.code-workspace` whose folder is the repo root while the Tom
 * project — and its `.tom/` — lives several directories deeper). In that
 * case the user points `tomAi.configPath` at the real config file, but the
 * root has no `.tom/`, so the extension wrongly dropped to minimal mode.
 *
 * We now treat the workspace as a Tom workspace when **either** a configuration
 * layer of the window's layout exists (the root's `.tom/` or the workspace
 * folder's, `workspaceLayout.ts`) **or** the configured `tomAi.configPath` resolves to an
 * existing file (or an existing parent directory, so a not-yet-created config
 * at a valid location still activates fully).
 */
function hasTomWorkspaceConfig(wsRoot: string): boolean {
    // Under the workspace layout: a Tom workspace when a configuration layer
    // exists (the root's `.tom` or the workspace folder's).
    if ((getLayout()?.existingConfigLayers.length ?? 0) > 0) {
        return true;
    }

    const configured = vscode.workspace
        .getConfiguration('tomAi')
        .get<string>('configPath');
    if (configured && configured.trim()) {
        const resolved = expandConfiguredConfigPath(configured.trim(), wsRoot);
        if (fs.existsSync(resolved) || fs.existsSync(path.dirname(resolved))) {
            return true;
        }
    }

    return false;
}

/**
 * Main extension activation function
 */
export async function activate(context: vscode.ExtensionContext) {
    const activateStart = performance.now();
    activationStartedAt = activateStart;
    const timings: { step: string; ms: number }[] = [];
    const timeStep = (label: string, start: number) => {
        const elapsed = Math.round((performance.now() - start) * 100) / 100;
        timings.push({ step: label, ms: elapsed });
    };
    let stepStart: number;

    // Where VS Code writes this window's output channels (tomAi_readOutputChannel).
    setExtensionLogUri(context.logUri?.fsPath);

    stepStart = performance.now();
    initializeDebugLogger(context);
    // Every agent tool call writes one line (time, transport, tool, duration, size, ok/error) to Tom Tool Log.
    setToolCallLogSink((line) => getToolLogChannel().appendLine(line));
    // The agents' processes start with the login shell's PATH, not launchd's (agentenv1); asked once, now.
    configureLoginShellEnv({
        enabled: () => loadSendToChatConfig()?.anthropic?.loginShellEnvironment !== false,
        warn: (message) => toolLog(`WARNING ${message}`),
        info: (message) => toolLog(message),
    });
    installConsoleDebugRouting();
    debugLog('Debug logger initialized', 'INFO', 'extension.activate');
    timeStep('debugLogger + consoleRouting', stepStart);

    // The first two minutes: every stall of the extension host's thread
    // (ours or another extension's) as a debug-log line with its time.
    const stopStallMonitor = monitorStartupStalls({
        durationMs: 120_000,
        intervalMs: 100,
        thresholdMs: 250,
        log: (line) => debugLog(line, 'INFO', 'extension.startup'),
    });
    context.subscriptions.push({ dispose: stopStallMonitor });

    // Store extension path for bundled binary resolution
    setExtensionPath(context.extensionPath);
    // What the services need from handlers/ and tools/ (services/hostPorts.ts): before anything runs a service.
    registerLiveHostPorts();

    stepStart = performance.now();
    installGlobalInstrumentation();
    timeStep('globalInstrumentation', stepStart);

    // ── Check for Tom AI workspace ──────────────────────────────────
    // The window's layout (root, workspace folder, _ai, config layers) is
    // computed once and kept current. Without a config layer (no .tom/ at the
    // root or in the workspace folder), skip full initialization and show an
    // informational message instead.
    registerLayoutTracking(context);
    const wsRoot = getLayout()?.workspaceFolder;
    const hasTomConfig = wsRoot ? hasTomWorkspaceConfig(wsRoot) : false;
    if (!hasTomConfig) {
        const totalMs = Math.round((performance.now() - activateStart) * 100) / 100;
        const msg = 'TOM AI: no TOM AI config found (no .tom/ folder at the root or in the workspace folder, and tomAi.configPath unset/invalid). Extension running in minimal mode.';
        debugLog(msg, 'INFO', 'extension.activate');
        vscode.window.showInformationMessage(msg);

        // Register only basic, non-invasive features that don't create files
        registerCommands(context);
        registerChordMenuCommands(context);
        registerCombinedCommands(context);
        registerStateMachineCommands(context);

        // Register placeholder panels so they show setup instructions instead of
        // infinite loading indicators
        registerMinimalModePanels(context);

        bridgeLog(`Tom AI minimal activation in ${totalMs}ms`);
        return;
    }

    // ── The _ai files in this build's format? (vscimpb142a) ─────────
    // Older or newer: Tom AI does not start; every panel shows a hint with
    // Upgrade the workspace… (the migration page) or the build to install.
    if (aiFormatStartGate(context)) {
        bridgeLog('Tom AI: the _ai files are not in this build\'s format; emergency mode (no normal start).');
        return;
    }

    bridgeLog('Tom AI extension is now active!');

    // The run state files moved into todos (format version 14): on this machine, the migrated todos' variables
    // and queue items, and any state file still in a quest's config/ (release_cycles 02b_rcy2). Before the process
    // state and the queue start, so nothing is sending.
    stepStart = performance.now();
    try {
        const aiRoot = WsPaths.aiRoot;
        if (aiRoot) {
            const lines = fillInLines(fillInMigratedProcesses({ aiRoot, hostSlug: hostSlugOf() }));
            if (lines.length) {
                bridgeLog(`Tom AI: migrated processes filled in on this machine:\n  ${lines.join('\n  ')}`);
                void vscode.window.showInformationMessage(`Tom AI moved run processes into todos on this machine: ${lines.join('; ')}`);
            }
        }
    } catch (e) {
        bridgeLog(`Tom AI: the migrated processes' fill-in failed: ${(e as Error).message}`);
    }
    timeStep('processStateFillIn', stepStart);

    stepStart = performance.now();
    TomAiConfiguration.init(context);
    TrailService.init(context);
    timeStep('tomAiConfiguration + trailService', stepStart);

    // Which Dart-built binaries (tom_bs, tomspecs) this platform has,
    // bundled or configured in `bridge.executables`; when one is missing, the
    // page about it opens once per build and platform, and a status-bar hint
    // stays.
    stepStart = performance.now();
    setDartBinariesConfigSource(() => {
        const bridge = loadSendToChatConfig()?.bridge;
        const profiles = bridge?.profiles ?? {};
        const current = bridge?.current ? profiles[bridge.current] : undefined;
        // The bridge runs the current profile's executable, else the first profile's that names one.
        const bridgeExecutable = current?.executable ?? Object.values(profiles).find((p) => typeof p?.executable === 'string')?.executable;
        return { executables: bridge?.executables, binaryPath: bridge?.binaryPath, workspaceRoot: layoutWorkspaceFolder(), bridgeExecutable };
    });
    initDartBinariesHelp(context);
    // The project list without buildkit (qrfix14): once per reason and window, a notification
    // with the diagnostic (where buildkit was looked for, what it answered, how to fix it).
    setProjectListingNotifier((fallback) => {
        void vscode.window.showWarningMessage(projectListingNoticeLine(fallback), 'Show details').then(async (pick) => {
            if (pick !== 'Show details') { return; }
            const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content: projectListingNoticeMarkdown(fallback, layoutWorkspaceFolder() ?? '') });
            await vscode.window.showTextDocument(doc, { preview: true });
        });
    });
    context.subscriptions.push({ dispose: () => setProjectListingNotifier(undefined) });
    // The listing shared by the machine's windows: its store, its file watcher, @T: Refresh Project Listing.
    initProjectListing(context);
    // A question waiting for the user's answer: @T: Show Pending Question and its status-bar entry.
    initPendingQuestionUi(context);
    // The page the Agent SDK transport points to when the Anthropic provider's
    // SDK or its Claude CLI for this platform is not installed.
    initAgentSdkCliHelp(context);
    // Provider SDKs (not in the VSIX): their folder, the page, and the page
    // opened now when no provider is installed.
    initProviderSdks(context);
    timeStep('dartBinariesHelp', stepStart);

    // Initialize bridge client and immediately start the bridge process.
    // This must happen early so bridge output is visible even if later
    // registrations throw and abort activate().
    stepStart = performance.now();
    initializeBridgeClient(context);
    timeStep('bridgeClient', stepStart);

    // Without tom_bs on this platform this logs one line and starts nothing.
    // Not awaited: starting tom_bs takes a second or more (spawn, then a
    // settle wait), and every view waits for activate() to return before it
    // is resolved. What needs the bridge running waits for `bridgeStarted`.
    stepStart = performance.now();
    const bridgeStartBegin = stepStart;
    const bridgeStarted: Promise<void> = restartBridgeHandler(context, false).then(
        () => {
            const ms = Math.round((performance.now() - bridgeStartBegin) * 100) / 100;
            debugLog(`restartBridgeHandler finished after activation began: ${ms}ms`, 'INFO', 'extension.activate');
        },
        (error) => reportException('activate:restartBridgeHandler', error),
    );
    timeStep('restartBridgeHandler (started)', stepStart);

    try {
    // Register all commands
    stepStart = performance.now();
    registerCommands(context);
    timeStep('registerCommands', stepStart);

    // Register chord menu (which-key) commands
    stepStart = performance.now();
    registerChordMenuCommands(context);
    timeStep('chordMenuCommands', stepStart);

    // Register commandline commands
    stepStart = performance.now();
    registerCommandlineCommands(context);
    timeStep('commandlineCommands', stepStart);

    // Register combined commands (configurable multi-command shortcuts)
    stepStart = performance.now();
    registerCombinedCommands(context);
    timeStep('combinedCommands', stepStart);

    // Register state machine commands (stateful multi-command shortcuts)
    stepStart = performance.now();
    registerStateMachineCommands(context);
    timeStep('stateMachineCommands', stepStart);

    // Register DS Notes panel views
    stepStart = performance.now();
    registerDsNotesViews(context);
    timeStep('dsNotesViews', stepStart);

    // The QUEST NOTES side panel (in @TOM WS, below WORKSPACE TODOS)
    stepStart = performance.now();
    registerQuestNotesPanel(context);
    timeStep('questNotesPanel', stepStart);

    // @TOM › RUNS: every run of every window on this machine
    stepStart = performance.now();
    registerRunsOverviewView(context);
    timeStep('runsOverview', stepStart);

    // @TOM MANAGEMENT › QUEST MANAGEMENT: the quests (folders, _ai/quest_repos/ descriptors) and this workspace's picks (the AI Workspace Quests editor merged into it)
    stepStart = performance.now();
    registerQuestManagementView(context);
    registerProductManagementView(context);
    // @TOM MANAGEMENT › WORKSPACES (wsview1): the root's workspaces through tom_workspaces.
    registerWorkspacesView(context);
    // @TOM QUEST › DEFAULT RESOURCES (02_cex7): the quest's default resources.
    registerDefaultResourcesView(context);
    // @TOM DEPLOY › DEPLOY AND PUBLISH (tom_deploy dpvsx2): the quest's products as deploykit :status reports them.
    registerDeployPublishView(context);
    timeStep('questManagement', stepStart);

    // @TOM INFO › NOTIFICATIONS: queue and todo events of every window on this machine
    stepStart = performance.now();
    registerNotificationsView(context);
    // @TOM INFO › USER NOTIFICATIONS: what is directed at the user, kept apart (vscimpb170).
    registerUserNotificationsView(context);
    // tomAi_answerUser (vscimpb171): the machine's answer store for this window's _ai, and the Q&A page.
    configureAnswersStore(context.globalStorageUri.fsPath, () => WsPaths.aiRoot);
    initQaPanel(context);
    // The Q&A trail (question_and_answers/): the compact trail's limit, the calling item's todo.
    configureQaTrail({
        maxFiles: () => compactTrailMaxEntries(TomAiConfiguration.instance.getTrail()),
        todo: () => currentTodoFiledBy().todo,
    });
    registerAspectChoiceCommands(context);
    timeStep('notifications', stepStart);

    // Register Unified Notepad (T2) panel
    stepStart = performance.now();
    registerChatPanel(context);
    timeStep('chatPanel', stepStart);

    // Register WS panel (includes Issues, Tests, and Quest TODO tabs)
    stepStart = performance.now();
    registerWsPanel(context);
    timeStep('wsPanel', stepStart);

    // Register the @LOGS panel (the session logs viewer)
    stepStart = performance.now();
    registerLogsPanel(context);
    timeStep('logsPanel', stepStart);

    // Register Chat Variables Editor command
    stepStart = performance.now();
    registerChatVariablesEditorCommand(context);
    timeStep('chatVariablesEditor', stepStart);

    // Register the PROCESS view and the process editor
    stepStart = performance.now();
    registerProcessView(context);
    registerProcessStatus(context);
    registerReleasePlanning(context);
    // The release-tagged event (08a_rcy6): a PRM written released through the document store offers take-ins / owes replays.
    installReleaseTaggedHook((line) => console.log(`[release events] ${line}`));
    registerSessionsView(context);
    // @TOM VSC: this window's extension helper processes, profiles, heavy settings, and the status-bar total (vscimpb30).
    registerVscResourcesView(context);
    registerPrerequisitesView(context);
    // The prerequisites.yaml editor the view's Edit and Create open (vscimpb152b).
    registerPrerequisitesEditor(context);
    // @TOM VSC › TOOL USE (peqa2): every agent tool call recorded in the machine's store, aggregated in the view.
    configureToolUseStore(path.join(context.globalStorageUri.fsPath, 'tool-use', 'calls.jsonl'), {
        windowId: `${vscode.env.sessionId.substring(0, 8)}_${vscode.env.machineId.substring(0, 8)}`,
        quest: () => WsPaths.getWorkspaceQuestId(),
    });
    setToolCallRecorder((call) => recordToolCall(call));
    // The bound (30 days, 100,000 calls) once a little after start, off the activation path.
    {
        const trimTimer = setTimeout(() => {
            const file = toolUseStoreFile();
            if (file) { try { trimToolUseStore(file); } catch (err) { bridgeLog(`Tool use: the trim failed: ${String(err)}`, 'ERROR'); } }
        }, 30_000);
        context.subscriptions.push({ dispose: () => { clearTimeout(trimTimer); setToolCallRecorder(undefined); } });
    }
    registerToolUseView(context);
    registerConfigurationEditor(context);
    registerProcessEditor(context);
    registerProcessTemplateEditor(context);
    registerGroupPromptEditor(context);
    timeStep('processViews', stepStart);

    // Register Global Template Editor command
    stepStart = performance.now();
    registerGlobalTemplateEditorCommand(context);
    registerRolesEditorCommands(context);
    registerAspectSectionEditorCommand(context);
    timeStep('globalTemplateEditor', stepStart);

    // Register Reusable Prompt Editor command
    stepStart = performance.now();
    registerReusablePromptEditorCommand(context);
    timeStep('reusablePromptEditor', stepStart);

    // Register Queue Editor command
    stepStart = performance.now();
    registerQueueEditorCommand(context);
    timeStep('queueEditor', stepStart);
    // The Recent Prompts panel (the last prompts the queue sent; also the queue editor's button)
    registerRecentPromptsPanel(context);

    // Register Timed Requests Editor command
    stepStart = performance.now();
    registerTimedRequestsEditorCommand(context);
    timeStep('timedRequestsEditor', stepStart);

    // Register Quest TODO custom editor for *.todo.yaml files
    stepStart = performance.now();
    registerQuestTodoCustomEditor(context);
    timeStep('questTodoEditor', stepStart);

    // Register Trail Viewer custom editor for *.prompts.md / *.answers.md files
    stepStart = performance.now();
    registerTrailCustomEditor(context);
    timeStep('trailEditor', stepStart);

    // Register Trail Viewer commands
    stepStart = performance.now();
    context.subscriptions.push(...registerTrailViewerCommands(context));
    timeStep('trailViewerCommands', stepStart);

    // Register Markdown Browser
    stepStart = performance.now();
    registerMarkdownBrowser(context);
    // A quest window shows its overview once per quest and machine (after the MD Browser registered its restored tabs).
    void openQuestOverviewOnce(context).catch((err) => debugLog(`[QuestOverview] opening the quest overview failed: ${err}`, 'WARN', 'extension.activate'));
    // Every send's usage block, summed for the Status Page.
    registerUsageLedger(context);
    // The Agent SDK sessions' last cumulative accounting, so a resumed session's prompt reports its own share (qrfix3).
    setAgentSdkUsageStoreDir(context.globalStorageUri.fsPath);
    timeStep('markdownBrowser', stepStart);

    // This window's state file (services/windowState.ts): what RUNS, the window links and the queue read.
    stepStart = performance.now();
    // Compute the trail-compatible window ID (matches chatPanel-handler getWindowId())
    const wsWindowId = `${vscode.env.sessionId.substring(0, 8)}_${vscode.env.machineId.substring(0, 8)}`;
    cleanupStaleWindowStates(wsWindowId);
    // Register an idle state file for THIS window so it shows in the panel
    // even before it dispatches anything (otherwise open-but-idle windows
    // never appear). Does not clobber an existing file with real status.
    ensureWindowStateRegistered(wsWindowId, getWorkspaceName(), WsPaths.getWorkspaceQuestId());
    // The window's selected product and release (01b_rcy2): window state, with tomAi.selectProduct / tomAi.selectRelease.
    registerWindowSelection(context);
    // The release view's watcher (10_rcy2): one debounced change event for the release views; it clears a selection
    // naming a product or release that is gone.
    startReleaseViewWatcher(context);
    // The RELEASES tree of @TOM RELEASE and the selected product and release on the status bar (10_rcy3).
    registerReleasesTree(context);
    registerReleaseStatusBar(context);
    registerReleaseStart(context);
    // RELEASE EXPLORER: a page per release (10_rcy4).
    registerReleaseExplorer(context);
    // WORKSPACE RELEASE MAP: one page per window, the cross-quest picture of the releases in work (10_rcy8).
    registerReleaseMap(context);
    registerReleaseLines(context);
    // RELEASE TODOS: a page per release that shows and edits its todos as one tree (10_rcy5).
    registerReleaseTodos(context);
    // @TOM COLLAB: AGENT COLLABORATION, the agent groups with their supervisors, collaborators and exchanges (10_cex1).
    registerAgentCollaboration(context);
    registerResourceLeases(context);
    registerBranchViews(context);
    registerWorkspaceRepos(context);
    // The running build, compared with the installed one on every heartbeat:
    // a status-bar item asks for a reload when a newer build is installed.
    initBuildStatus(context);
    // The migration command, and another window's migration under this one
    // pauses its runs and asks for a reload (vscimpb142; the start itself is
    // gated by aiFormatStartGate above).
    startAiFormatCheck(context);
    // The heartbeat: every 30 s the time, this process and its CLI / MCP
    // servers, so other windows (RUNS, tomAi_sendItemToQuest) can
    // tell a running window from a gone one.
    {
        // One write at a time, and at most one more waiting: a write asked for while one runs (a lane another window
        // created here, lanevis1) is made after it, with what is there then; its caller can await it.
        let chain: Promise<void> = Promise.resolve();
        let queued = false;
        const beat = (): Promise<void> => {
            if (queued) { return chain; }
            queued = true;
            chain = chain.then(async () => { queued = false; await beatOnce(); }).catch(() => { /* the next beat writes */ });
            return chain;
        };
        const beatOnce = async (): Promise<void> => {
            const cli = await getCliServerStatus();
            writeWindowHeartbeat(wsWindowId, getWorkspaceName(), WsPaths.getWorkspaceQuestId(), {
                pid: process.pid,
                cliServer: { running: !!cli.running, ...(cli.port ? { port: cli.port } : {}) },
                mcpServer: getMcpServerStatus(),
                build: checkBuildStatus(),
                dartBinaries: summarizeDartBinaries(currentDartBinariesStatus()),
                ...windowWorkspaceField(),
                // The VS Code variant (Stable, Insiders, …): the remote control tells another variant's windows apart.
                ...(vscodeVariantOf(vscode.env.uriScheme) ? { variant: vscodeVariantOf(vscode.env.uriScheme) } : {}),
            }, collectWindowActivity(context));
        };
        void beat();
        setWindowActivityBeat(beat);
        const heartbeatTimer = setInterval(() => { void beat(); }, HEARTBEAT_INTERVAL_MS);
        context.subscriptions.push({ dispose: () => clearInterval(heartbeatTimer) });
    }
    // Cleanup own window state file on deactivation
    context.subscriptions.push({ dispose: () => deleteCurrentWindowState(wsWindowId) });
    // The remote control's server (handlers/remoteServer-handler.ts): only in the master quest's window; at start only
    // with remoteControl.enabled and startOnStartup on; its commands tomAi.remoteServer.start / .stop / .restart.
    const remoteSession = registerRemoteServer(context, { windowId: wsWindowId, quest: WsPaths.getWorkspaceQuestId(), onStatusChange: () => { void refreshStatusPage(); } });
    // Pairing per device (handlers/remotePairing-handler.ts): the server's pairing hook, Allow / Deny in this window (02_rmc2).
    registerRemotePairing(context, { windowId: wsWindowId, log: remoteSession.log, onChange: () => { void refreshStatusPage(); } });
    // The remote control's settings: the Status Page at its card (02_rmc5).
    context.subscriptions.push(vscode.commands.registerCommand('tomAi.remoteControl.showSettings', () => showStatusPageHandler('remoteControl')));
    // The Remote Bridge (handlers/remoteBridge-handler.ts): the remote pages' sessions and frames; the page handlers register their pages (02_rmc3).
    const remoteBridge = registerRemoteBridge(context, { windowId: wsWindowId, log: remoteSession.log, stopRemoteControl: (by) => remoteSession.stopCommand(by) });
    // The Devices page of the remote (handlers/remoteDevices-handler.ts): the paired devices, Revoke (03_rmc10).
    registerRemoteDevicesPage(context);
    // The relay (handlers/remoteRelay-handler.ts): this window's socket; the master carries this window's window-bound pages to its bridge (02_rmc4).
    registerRemoteRelay(context, { windowId: wsWindowId, attach: (channel) => remoteBridge.attach(channel), log: remoteSession.log });
    // Web Push to the phone (handlers/remotePush-handler.ts): follows the notification log; pushes only while this window serves (03_rmc5).
    const pushDevices = new RemoteDeviceStore();
    registerRemotePush(context, {
        readSettings: () => readRemoteControlSettingsNow(),
        runsHere: () => remoteServerRunsHere(),
        devicesInFront: () => remoteBridge.devicesInFront(),
        deviceName: (id) => pushDevices.get(id)?.name ?? '',
        log: remoteSession.log,
    });
    timeStep('windowStatusView', stepStart);

    // Check for test reinstall marker and schedule optional reload prompt send
    stepStart = performance.now();
    checkTestReinstallMarker();
    scheduleConfiguredReloadPromptSend();
    timeStep('checkReinstallMarker + scheduleReloadPrompt', stepStart);

    // Bridge already started above (right after initializeBridgeClient)

    // CLI Server autostart: if enabled in config, start after bridge is ready
    {
        const {
            loadSendToChatConfig,
            saveSendToChatConfig,
            ensureDefaultTransportRetryTemplate,
            ensureExecuteTodoUserMessageTemplate,
            ensureExplainTodoUserMessageTemplate,
            ensureSeededUserMessageTemplatesInConfig,
        } = await import('./utils/sendToChatConfig.js');
        const stcConfig = loadSendToChatConfig();
        // One-shot seed: migrate the in-code transport-retry default into an
        // on-disk "Default Retry" template (marked isDefault) so "use default"
        // resolves to an editable, pickable entry. No-op once it exists.
        // Same pass also seeds the "Execute TODO" Anthropic user-message
        // template and the "Explain TODO" one (options only — not forced default).
        if (stcConfig) {
            try {
                let stcDirty = false;
                if (ensureDefaultTransportRetryTemplate(stcConfig)) {
                    stcDirty = true;
                    bridgeLog('Seeded "Default Retry" transport-retry template', 'INFO');
                }
                if (ensureExecuteTodoUserMessageTemplate(stcConfig)) {
                    stcDirty = true;
                    bridgeLog('Seeded "Execute TODO" Anthropic user-message template', 'INFO');
                }
                if (ensureExplainTodoUserMessageTemplate(stcConfig)) {
                    stcDirty = true;
                    bridgeLog('Seeded "Explain TODO" Anthropic user-message template', 'INFO');
                }
                // With asking, the ask-tool hints, the retired templates (vscimpb120).
                const seeded = ensureSeededUserMessageTemplatesInConfig(stcConfig);
                if (seeded.length) {
                    stcDirty = true;
                    bridgeLog(`User-message templates: ${seeded.join('; ')}`, 'INFO');
                }
                // The Assist prompts' default templates (Grill me, Explain in detail,
                // Explain a decision, Finish review round, Out of budget), by id.
                const { ensureDefaultAssistPrompts } = await import('./utils/assistPrompts.js');
                if (ensureDefaultAssistPrompts(stcConfig)) {
                    stcDirty = true;
                    bridgeLog('Seeded the default Assist prompt templates', 'INFO');
                }
                if (stcDirty) {
                    saveSendToChatConfig(stcConfig);
                }
            } catch (e: any) {
                bridgeLog(`Default template seed failed: ${e?.message ?? e}`, 'ERROR');
            }
        }
        // One-shot migration of the legacy per-subsystem config files for this
        // quest into the two consolidated files (telegram +
        // CLI/MCP autostart). Idempotent — a no-op once migrated.
        try {
            migrateQuestExtensionConfig();
        } catch (e: any) {
            bridgeLog(`Extension-config migration failed: ${e?.message ?? e}`, 'ERROR');
        }
        // The quest's workspace folder, recorded in its config/extension_config.<quest>.yaml (02_wslayout-11): the
        // workspace quests and tomAi_getWorkspaceInfo read it. Again when the layout changes.
        recordWindowQuestWorkspaceFolder();
        context.subscriptions.push(onDidChangeLayout(() => recordWindowQuestWorkspaceFolder()));
        // The schemas of the files the extension writes, as stamped generated copies in the top .tom (02_wslayout-8).
        initGeneratedSchemas(context);
        if (getCliServerAutostart() && !isDartScriptAvailable()) {
            // No tom_bs on this platform: nothing to start, and no error at start
            // (the Dart binaries page and its status-bar hint are the notice).
            bridgeLog(`[DartScript] ${dartScriptUnavailableMessage('The CLI integration server autostart')}`, 'INFO');
        } else if (getCliServerAutostart()) {
            // Once the bridge has started, and a little after, so it has settled.
            void bridgeStarted.then(() => setTimeout(async () => {
                try {
                    await startCliServerHandler();
                    bridgeLog('CLI server auto-started', 'INFO');
                } catch (e: any) {
                    bridgeLog(`CLI server autostart failed: ${e.message}`, 'ERROR');
                }
            }, 2000));
        }
        // Telegram autostart is a per-quest setting (see telegram-commands), so it
        // is read from the quest file rather than the shared config.
        if (readEffectiveTelegramRaw()?.autostart) {
            // Start Telegram polling after a short delay
            setTimeout(async () => {
                try {
                    await telegramToggleHandler();
                    bridgeLog('Telegram auto-started', 'INFO');
                } catch (e: any) {
                    bridgeLog(`Telegram autostart failed: ${e.message}`, 'ERROR');
                }
            }, 3000);
        }

        // MCP server controller (#19): construct once, register it as the active
        // controller so the Status-Page snapshot reads its live status, and push
        // card refreshes on every start/stop. Disposed on deactivate + on config
        // change (see registerCommands).
        mcpServerController = new McpServerController({
            start: defaultMcpServerStarter(
                createTrailServiceMcpSink(wsWindowId, WsPaths.getWorkspaceQuestId()),
                mcpLog,
            ),
            onChange: () => { void refreshStatusPage(); },
            log: mcpLog,
        });
        setActiveMcpServerController(mcpServerController);
        context.subscriptions.push({ dispose: () => { void mcpServerController?.dispose(); } });
        context.subscriptions.push({ dispose: disposeMcpLogChannel });

        const mcpAutostartSettings = readEffectiveMcpServerSettings();
        if (mcpAutostartSettings.enabled && getMcpServerAutostart()) {
            const settings = mcpAutostartSettings;
            setTimeout(async () => {
                try {
                    const running = await mcpServerController?.start(settings);
                    if (running) {
                        vscode.window.showInformationMessage(`MCP Server started on ${running.url}`);
                        bridgeLog(`MCP server auto-started on ${running.url}`, 'INFO');
                    }
                } catch (e: any) {
                    bridgeLog(`MCP server autostart failed: ${e?.message ?? e}`, 'ERROR');
                }
            }, 2500);
        }

        // Reconcile the running server on external config edits (#7). The
        // file-based config has no `onDidChangeConfiguration`, so watch the
        // per-quest MCP config file directly (`config/extension_config.{quest}.yaml`,
        // watched from the quest folder, so a `config/` created later is seen):
        // an edit by hand or from another window reconciles the server
        // (disabled ⇒ stop; running ⇒ restart onto new host/port/tools), not
        // just on card save. The bursty write events for a single save collapse
        // via the debounce.
        const mcpQuestConfigPath = questConfigPath();
        if (mcpQuestConfigPath) {
            const mcpConfigWatcher = vscode.workspace.createFileSystemWatcher(
                new vscode.RelativePattern(
                    vscode.Uri.file(path.dirname(path.dirname(mcpQuestConfigPath))),
                    `${QUEST_CONFIG_FOLDER}/${path.basename(mcpQuestConfigPath)}`,
                ),
            );
            const reconcileFromConfig = debounce(() => {
                void reconcileMcpServerConfig(readEffectiveMcpServerSettings()).catch((e: any) => {
                    bridgeLog(`MCP config reconcile failed: ${e?.message ?? e}`, 'ERROR');
                });
            }, 300);
            mcpConfigWatcher.onDidChange(() => reconcileFromConfig());
            mcpConfigWatcher.onDidCreate(() => reconcileFromConfig());
            context.subscriptions.push(mcpConfigWatcher);
            context.subscriptions.push({ dispose: () => reconcileFromConfig.cancel() });
        }
    }

    // Queuing a release phase todo (08_cex10): its dialog, and the RELEASE TODOS editor's Queue action, `{todoId}` of the window's quest.
    setReleaseTodoQueueDialog(showReleaseTodoQueueDialog);
    context.subscriptions.push(vscode.commands.registerCommand(QUEUE_RELEASE_TODO_COMMAND, async (args?: { todoId?: string }) => {
        const todoId = args?.todoId ?? await vscode.window.showInputBox({ title: 'Queue a release phase todo', prompt: 'The release phase todo\'s id (this window\'s quest)', ignoreFocusOut: true });
        if (todoId?.trim()) { await queueReleaseTodoAsUser(todoId.trim()); }
    }));

    // The chat answer values (`${chat.<key>}`, the responseValues of answers): show and clear.
    context.subscriptions.push(
        vscode.commands.registerCommand('tomAi.showAnswerValues', () => {
            const channel = DartBridgeClient.outputChannel;
            if (!channel) { return; }
            const data = getChatResponseValues();
            channel.show();
            channel.appendLine('=== Chat Answer Values ===');
            channel.appendLine(Object.keys(data).length === 0 ? '(No chat answer values stored)' : JSON.stringify(data, null, 2));
            channel.appendLine('=========================');
        }),
        vscode.commands.registerCommand('tomAi.clearAnswerValues', () => {
            const keyCount = Object.keys(getChatResponseValues()).length;
            clearChatResponseValues();
            vscode.window.showInformationMessage(`Cleared ${keyCount} chat answer value(s)`);
        }),
    );

    // Initialize Local LLM manager
    // NOTE: Even if this fails, ensureLocalLlmManager() in the handlers
    // will lazily create it on first use.
    stepStart = performance.now();
    localLlmManager = new LocalLlmManager(context);
    setLocalLlmManager(localLlmManager);
    context.subscriptions.push({ dispose: () => localLlmManager?.dispose() });
    timeStep('localLlmManager', stepStart);

    // Initialize Tom Scripting Bridge handler
    stepStart = performance.now();
    initTomScriptingBridgeHandler();
    timeStep('tomScriptingBridgeHandler', stepStart);

    // Dispose standalone Telegram on deactivation
    context.subscriptions.push({ dispose: () => disposeTelegramStandalone() });

    // Initialize Chat Enhancement stores (§1.1–§1.4)
    stepStart = performance.now();
    ChatVariablesStore.init(context);
    // The quest's process state; supplies the process chat variables, so after ChatVariablesStore.
    ProcessStateStore.init(context);
    // Night mode: the window-wide chat variable `night-mode` (the Prompt Queue's headline button).
    initNightMode(context);
    registerRevisioningModeVariables(context);
    SessionTodoStore.init(context);
    timeStep('chatEnhancementStores', stepStart);

    // Initialize Anthropic handler (Phase 1 of anthropic_sdk_integration)
    stepStart = performance.now();
    AnthropicHandler.init(context);
    timeStep('anthropicHandler', stepStart);

    // Memory service + panel (Phase 3 of anthropic_sdk_integration)
    stepStart = performance.now();
    TwoTierMemoryService.init(context);
    // A new run gets its default session, default@<run> based on default@default, when it is created (vscimpb151).
    ProcessStateStore.runCreatedHook = (quest, run) => {
        ensureRunDefaultSession(TwoTierMemoryService.instance.agentSdkSessionsFolder(quest), run);
    };
    // A lane is there while a session (`<session>@<run>`) or a queue setting names it, besides the todo processes'
    // lanes (02b_rcy1b): both are machine-local, so the store asks for them here.
    ProcessStateStore.laneSources.push(
        (quest) => listSessions(TwoTierMemoryService.instance.agentSdkSessionsFolder(quest)).map((r) => sessionRun(r.name)),
        () => { try { return PromptQueueManager.instance.allRunQueueSettings().map((r) => r.run); } catch { return []; } },
    );
    // Deleting a lane removes what would bring it back: its finished queue items and its queue settings; a lane with
    // unfinished items is refused.
    ProcessStateStore.laneQueue = {
        openItems: (run) => { try { return PromptQueueManager.instance.unfinishedRunItems(run); } catch { return 0; } },
        removeRun: (run) => { try { PromptQueueManager.instance.removeRunQueue(run, 'finished'); } catch { /* no queue yet */ } },
    };
    registerMemoryPanelCommand(context);
    // The notice after a reconcile brought another host's turns the quest history does not cover.
    registerHistoryRebuildNotice(context);
    timeStep('memoryServiceAndPanel', stepStart);

    // Initialize Queue & Automation (§3.2–§3.4)
    stepStart = performance.now();
    // @TOM INFO › NOTIFICATIONS: the machine's event log, and who a change is from (vscimpb124).
    // The branch registry and the BRANCH LOG (06_cex2), beside the notification log.
    configureBranchStore(path.join(context.globalStorageUri.fsPath, 'branches'));
    // The queue makes a unit's branches through the branch tools (06_cex3).
    setQueueBranchCreator(liveQueueBranchCreator);
    // A merge waits for a passed review of the units its branch carries (07_cex10).
    context.subscriptions.push({ dispose: installReviewMergeCheck() });
    // A partner deleting its pointer to a placed member: the owner's placement shows it, its release master is told (02b_rcy7).
    context.subscriptions.push({ dispose: installPartnerPointerListener((line) => getToolLogChannel().appendLine(line)) });
    // The notification store of Notify and Wait (08_cex8), beside the exchanges; what it no longer keeps goes when a window starts.
    configureNotificationStore(context.globalStorageUri.fsPath);
    pruneNotificationsLive();
    // The leases this window holds are renewed every 15 minutes (06_cex4). The window's id follows its workspace,
    // so a reload carries on renewing what it held.
    {
        const anchor = vscode.workspace.workspaceFile?.fsPath ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? vscode.env.sessionId;
        const leaseWindow = `w-${createHash('sha1').update(anchor).digest('hex').slice(0, 8)}`;
        const stopRenewal = startLeaseRenewal(context.globalStorageUri.fsPath, leaseWindow, {
            lost: (holder, repository) => {
                void vscode.window.showWarningMessage(`A lease of ${holder.quest} (run ${holder.run}${holder.todo ? `, todo ${holder.todo}` : ''}) in ${repository} is gone: someone freed it. Claim again before the work goes on.`);
            },
            failed: (repository, failures, error) => {
                void vscode.window.showWarningMessage(`Renewing this window's leases in ${repository} failed ${failures} times in a row; they turn stale after 30 minutes: ${error}`);
            },
        });
        context.subscriptions.push({ dispose: stopRenewal });
        // The machine's resource log: claims, releases, waits, Proceed anyway, renewals, git errors (06_cex6).
        configureResourceLog(path.join(context.globalStorageUri.fsPath, 'leases', 'resource-log.jsonl'));
        // The queue claims and checks a todo's leases through these ports (06_cex5).
        setQueueLeasePorts(liveQueueLeasePorts());
        context.subscriptions.push({ dispose: () => setQueueLeasePorts(undefined) });
    }
    configureNotificationLog(path.join(context.globalStorageUri.fsPath, 'notifications', 'events.jsonl'), {
        windowId: `${vscode.env.sessionId.substring(0, 8)}_${vscode.env.machineId.substring(0, 8)}`,
        quest: () => WsPaths.getWorkspaceQuestId(),
        run: () => currentInteractionRun(),
        who: () => {
            const tool = getCurrentToolContext();
            const itemId = currentQueueItemId();
            let item: ReturnType<typeof PromptQueueManager.prototype.getById> | undefined;
            try { item = itemId ? PromptQueueManager.instance.getById(itemId) : undefined; } catch { item = undefined; }
            if (!tool || tool.source === 'user') {
                // Outside a tool call: the queue acting for an item, else the user (the UI).
                return itemId ? { kind: 'extension' as const, label: `queue item ${itemId}` } : { kind: 'user' as const };
            }
            const profile = item?.lastDispatched?.anthropicProfileId ?? item?.anthropicProfileId;
            const session = callerSession() ?? item?.session;
            return {
                kind: 'agent' as const,
                transport: tool.source,
                ...(profile ? { profile } : {}),
                ...(session ? { session } : {}),
                ...(itemId ? { queueItemId: itemId } : {}),
                ...(item?.todoClaim ? { todo: `${item.todoClaim.questId}/${item.todoClaim.todoId}` } : {}),
            };
        },
    });
    // A panel send that waited in an ask when the window reloaded: its answer goes out as a new chat send in the
    // same session and run (vscimpb166, services/openAskRecord.ts).
    setOpenAskChatSender(async (p) => {
        const { runAnthropicSend } = await import('./handlers/sendToChatRouter.js');
        const outcome = await runAnthropicSend(context, p.text, { source: 'reload', ...(p.session ? { session: p.session } : {}), ...(p.run ? { run: p.run } : {}) });
        if (!outcome.ok) { bridgeLog(`Reload: the answer to a chat send's question was not sent: ${outcome.error ?? 'unknown'}`, 'ERROR'); }
    });
    PromptQueueManager.init(context);
    // The manual way's phase holds (08_cex11): released from the plan read from the todo files on disk.
    PromptQueueManager.instance.setPhaseHoldLook(livePhaseHoldLook, livePhaseHoldInconsistent);
    // Failures, stops and changes of a release todo (08_cex13): a failed release item marked and offered its actions.
    context.subscriptions.push({ dispose: startReleaseControlWatch() });
    context.subscriptions.push(vscode.commands.registerCommand(RELEASE_ITEM_ACTION_COMMAND, (args?: { itemId?: string; action?: string }) => releaseItemActionCommand(args)));
    // Agent messages (07_cex2): the machine's exchange store, delivered to this window's runs as message items or into
    // their waiting turns; the supervisors' reminders.
    try {
        const stopMessages = startAgentMessages(context.globalStorageUri.fsPath, `${vscode.env.sessionId.substring(0, 8)}_${vscode.env.machineId.substring(0, 8)}`, (text) => bridgeLog(text));
        context.subscriptions.push({ dispose: stopMessages });
        // The collaboration tools (07_cex3): their live dependencies; a supervisor whose window is gone loses its groups.
        context.subscriptions.push({ dispose: registerAgentCollab((text) => bridgeLog(text)) });
    } catch (err) { bridgeLog(`Agent messages did not start: ${String(err)}`, 'ERROR'); }
    // The window's process focus (02b_rcy3): Open process, the pin, the focus following the queue, the status bar.
    registerProcessFocus(context);
    // The warnings on manual queuing (02_cex2): the panels ask Queue anyway / Cancel through this modal.
    setManualQueueConfirmer(manualQueueConfirmerOf(vscodeConfirm));
    context.subscriptions.push({ dispose: () => setManualQueueConfirmer(undefined) });
    // The standard runs' lanes (02_cex1): planning, quest-keeper and quest-master with their role and default session,
    // created when one is missing.
    try {
        const questForLanes = WsPaths.getWorkspaceQuestId();
        if (questForLanes && questForLanes !== 'default') {
            const sessionsDir = TwoTierMemoryService.instance.agentSdkSessionsFolder(questForLanes);
            const qm = PromptQueueManager.instance;
            const lanes = ensureStandardRunLanes({
                hasRunSettings: (run) => qm.hasOwnRunSettings(run),
                runRole: (run) => qm.runQueueSettings(run).defaultRole,
                setRunSettings: (run, patch) => qm.setRunQueueSettings(run, patch, 'the standard lane\'s send defaults'),
                laneDefaultsApplied: (run) => qm.runQueueSettings(run).standardLaneDefaults === true,
                // The work type (05_cex1): explicit values, the queued prompts the category's default process.
                runWorkType: (run) => qm.runQueueSettings(run).workType,
                defaultProcessOf: (category) => { const f = WsPaths.ai('processes', category, `${category}.process.yaml`); return f && fs.existsSync(f) ? category : undefined; },
                roleExists: (role) => { const dir = WsPaths.ai('roles', role); return !!dir && fs.existsSync(dir); },
                sessionExists: (name) => !!readSession(sessionsDir, name),
                createSession: (name, opts) => createSession(sessionsDir, name, opts),
                // The quest master's session as a normal one (qmsession1): the former default base taken away.
                sessionBase: (name) => readSession(sessionsDir, name)?.basedOn,
                dropSessionBase: (name) => { dropSessionBase(sessionsDir, name); },
            });
            if (lanes.lanes.length || lanes.sessions.length || lanes.sendDefaults.length || lanes.errors.length) {
                bridgeLog(`Standard runs: lanes ${lanes.lanes.join(', ') || 'none'} created, sessions ${lanes.sessions.join(', ') || 'none'}, send defaults (Auto-Start on, Auto-Pause off) ${lanes.sendDefaults.join(', ') || 'none'}${lanes.errors.length ? `; ${lanes.errors.join('; ')}` : ''}`, lanes.errors.length ? 'ERROR' : 'INFO');
            }
            if (lanes.unbased.length) {
                bridgeLog(`Standard runs: ${lanes.unbased.join(', ')} no longer based on default@quest-keeper (a normal session now; its conversation stays) in quest ${questForLanes}`, 'INFO');
            }
        }
    } catch (err) {
        bridgeLog(`Standard runs: the lanes were not created: ${String(err)}`, 'ERROR');
    }
    // The quest keeper's informed session default@quest-keeper (02_cex4): its read-in on first need, the items based
    // on it waiting for it, compaction after what-changed prompts and heartbeats (services/questKeeper.ts).
    try {
        const questForKeeper = WsPaths.getWorkspaceQuestId();
        if (questForKeeper && questForKeeper !== 'default') {
            const { startQuestKeeper } = await import('./services/questKeeperLive.js');
            // The repositories cloned here: where the quest's default resources are (the read-in's project documents).
            const { liveDefaultResourcesDeps } = await import('./tools/default-resources-tools.js');
            const started = startQuestKeeper(questForKeeper, TwoTierMemoryService.instance.agentSdkSessionsFolder(questForKeeper), WsPaths.wsRoot,
                (line) => bridgeLog(line, 'INFO'), () => liveDefaultResourcesDeps.repositories());
            context.subscriptions.push({ dispose: started.stop });
            // The what-changed prompts to the quest keeper (02_cex5): completed todos and groups, a process walk's end.
            const { startWhatChanged } = await import('./handlers/whatChangedLive.js');
            context.subscriptions.push({ dispose: startWhatChanged(questForKeeper, TwoTierMemoryService.instance.agentSdkSessionsFolder(questForKeeper)) });
            // The judge of agent-decided gates (03_cex6): queued before a gate's marker, in a session based on the informed one.
            const { startGateJudge } = await import('./services/gateJudgeLive.js');
            context.subscriptions.push({ dispose: startGateJudge(TwoTierMemoryService.instance.agentSdkSessionsFolder(questForKeeper), (line) => bridgeLog(line, 'INFO')) });
        }
    } catch (err) {
        bridgeLog(`Quest keeper: not started: ${String(err)}`, 'ERROR');
    }
    // The warning for a process queued into a run that follows another (02_cex2's predicate, 04_cex5): what the lane
    // follows — an open process item's process, else the run's own process.
    try {
        const { setQueueWarningHooks } = await import('./services/manualQueueGuard.js');
        const { laneProcess } = await import('./utils/processItem.js');
        const { runningReleasePhaseOf } = await import('./utils/manualQueueWarning.js');
        const todos = await import('./managers/questTodoManager.js');
        setQueueWarningHooks({
            runProcess: (quest, run) => {
                if (quest && quest !== (WsPaths.getWorkspaceQuestId() || '')) { return undefined; }
                return laneProcess(PromptQueueManager.instance.items, run) ?? (ProcessStateStore.instance?.runOverview(run).process || undefined);
            },
            // A group of a running release phase todo queued by hand (10_cex3): the phase todo found up its part_of
            // chain, across quests (a partner's group names the owner's phase todo as `<quest>/<id>`).
            runningReleasePhase: (quest, todoId) => {
                const base = quest || WsPaths.getWorkspaceQuestId() || '';
                if (!base) { return undefined; }
                const split = (ref: string): [string, string] => (ref.includes('/') ? [ref.slice(0, ref.indexOf('/')), ref.slice(ref.indexOf('/') + 1)] : [base, ref]);
                return runningReleasePhaseOf(todoId, (ref) => {
                    const [q, id] = split(ref);
                    // eslint-disable-next-line @typescript-eslint/naming-convention -- the todo schema's YAML keys
                    const t = todos.findTodoById(q, id) as unknown as { group_kind?: string; status?: string; release?: string } | undefined;
                    if (!t) { return undefined; }
                    const partOf = todos.todoPartOf(q, id).map((p) => (p.includes('/') || q === base ? p : `${q}/${p}`));
                    return { groupKind: t.group_kind, status: t.status, release: t.release, partOf };
                });
            },
        });
    } catch (err) {
        bridgeLog(`Process items: the lane warning is not installed: ${String(err)}`, 'ERROR');
    }
    // A process item's open decision (05_cex4): the extension asks you itself (tomAi_askUser's panel, every window).
    try {
        const { liveProcessAskRunner } = await import('./services/queuedProcessLive.js');
        context.subscriptions.push({ dispose: PromptQueueManager.instance.setProcessAskRunner(liveProcessAskRunner) });
    } catch (err) {
        bridgeLog(`Process items: the automatic ask is not installed: ${String(err)}`, 'ERROR');
    }
    // A held item goes on by itself: a todo file changed (a blocker completed, a todo out of decision-needed — here, in another
    // window or quest), so the queue looks at its todo-blocked and decision-needed items again and resumes the runs
    // their hold paused (PromptQueueManager.recheckHeldItems).
    void import('./handlers/questTodoPanel-handler.js').then(({ setupQuestTodoWatcher }) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const watcher = setupQuestTodoWatcher(() => {
            if (timer) { clearTimeout(timer); }
            timer = setTimeout(() => {
                timer = undefined;
                // The held items and the phase holds look again (08_cex12): any quest's todo file may have released one.
                try { PromptQueueManager.instance.recheckPhaseHolds(); } catch (err) { bridgeLog(`Held items: recheck failed: ${String(err)}`, 'ERROR'); }
                // Release todos whose members are all done completed; hand changes reported to the release master (08_cex13).
                try { releaseTodoChecks(); } catch (err) { bridgeLog(`Release todos: check failed: ${String(err)}`, 'ERROR'); }
                // A release todo deleted, completed or reset gives its release lease back (02b_rcy5).
                void reconcileLiveReleaseLeases();
                // ... and its timer group goes; a release todo started gets one (09_cex2).
                try { reconcileReleaseTimers?.(); } catch (err) { bridgeLog(`Release timer groups: reconcile failed: ${String(err)}`, 'ERROR'); }
                // A changed todo may name a blocked_until condition met already: the version check looks (verblock1).
                requestVersionCheck();
            }, 1500);
        });
        if (watcher) { context.subscriptions.push(watcher, { dispose: () => { if (timer) { clearTimeout(timer); } } }); }
    }).catch((err) => bridgeLog(`Held items: the todo watcher did not start: ${String(err)}`, 'ERROR'));
    // One profile for the quest (profkind1): @T: Switch profile for the quest / for all quests of the workspace.
    try {
        registerProfileSwitch(context, (message) => bridgeLog(message, 'INFO'));
    } catch (err) {
        bridgeLog(`Switch profile: the commands were not registered: ${String(err)}`, 'ERROR');
    }
    // blocked_until version conditions, checked at start, on a timer and on Check now (verblock1).
    try {
        registerVersionBlockCheck(context, wsWindowId, (message) => bridgeLog(message, 'INFO'));
    } catch (err) {
        bridgeLog(`Version check: not started: ${String(err)}`, 'ERROR');
    }
    // USER NOTIFICATIONS (vscimpb170): this window's asks, process decisions and queue holds go to the shared log.
    {
        const stop = startUserNotificationEmitter({
            interactions: userInteractions,
            process: { onDidChange: (l) => ProcessStateStore.instance!.onDidChange(l), decisionWaitingRuns: () => ProcessStateStore.instance?.decisionWaitingRuns() ?? [] },
            queue: { onDidChange: (l) => PromptQueueManager.instance.onDidChange(l), holdingItems: () => PromptQueueManager.instance.holdingItems() },
        });
        context.subscriptions.push({ dispose: stop });
    }
    // USER NOTIFICATIONS › Answer / Continue the queue from any window: this window publishes its open asks and
    // carries out what other windows ask of it (services/windowRequests.ts); another window's ask answered here
    // is listed and answered in the Q&A editor (handlers/qaPanel-handler.ts).
    {
        // The window's quest: requests to whichever window of it is open outlive this window's reload (vscimpb214).
        configureWindowRequests(path.join(context.globalStorageUri.fsPath, 'windows'), `${vscode.env.sessionId.substring(0, 8)}_${vscode.env.machineId.substring(0, 8)}`, WsPaths.getWorkspaceQuestId() || undefined);
        // A request this window sent that another window has not taken in time (2 minutes): said once.
        onRequestNotTaken(({ to, type, waitedMs }) => {
            const where = to.startsWith('quest ') ? `the window of ${to.slice('quest '.length)}` : `window ${to}`;
            void vscode.window.showWarningMessage(`${where} has not taken this window's ${type} request for ${Math.round(waitedMs / 60_000)} minute(s): is it open? It is carried out when that window takes it.`);
        });
        // The workspace silence of the queue's control items (vscimpb187) lives beside the requests.
        configureWorkspaceSilence(path.join(context.globalStorageUri.fsPath, 'windows'));
        // The barriers of the queue's control items (vscimpb188), beside it.
        configureQueueBarriers(path.join(context.globalStorageUri.fsPath, 'windows'));
        // Every removal of a barrier file is traced in Tom Prompt Queue, with its reason (barrierheal1).
        setBarrierRemovalLog(logQueue);
        registerQueueControl(context, `${vscode.env.sessionId.substring(0, 8)}_${vscode.env.machineId.substring(0, 8)}`);
        // The reload round (reloadready1) lives beside the requests too: the round, each window's part, the banner.
        configureReloadRound(path.join(context.globalStorageUri.fsPath, 'windows'));
        registerReloadRound(context, `${vscode.env.sessionId.substring(0, 8)}_${vscode.env.machineId.substring(0, 8)}`);
        // Each ask published with its quest and whether a queued process raised it (07_cex3: a supervisor answers for the user).
        const publishAsks = (): void => publishInteractions(userInteractions.views().map(publishedInteraction));
        publishAsks();
        const unpublish = userInteractions.onChange(publishAsks);
        const stopRequests = startWindowRequests({
            // An ask of this window answered from another (a stand-in, a USER NOTIFICATIONS row): a QuickPick or an interaction.
            answerAsk: (id, response) => answerAskHere(id, response),
            // A phone's click on an MD Browser ask of this window (the idea remote_control, part-mdbrowser): answered
            // once its consequences are known (Finish review round's outcome, a decision left open for the phone).
            answerMdButton: async (id, response) => {
                const { mdBrowserAskSlot } = await import('./tools/ask-in-md-browser-tool.js');
                const outcome = await mdBrowserAskSlot.clickWithOutcome(id, String(response.buttonId ?? ''), response.keepFile !== false, { remote: String(response.from ?? 'a phone') });
                if (!outcome) { return { ok: false, error: 'This ask was already answered or closed.' }; }
                return outcome.ok
                    ? { ok: true, detail: outcome.summary, ...(outcome.decision ? { data: { decision: outcome.decision } } : {}) }
                    : { ok: false, error: outcome.summary };
            },
            // Another window's USER NOTIFICATIONS asks this one to bring an ask forward (an MD Browser ask's panel).
            revealAsk: (id) => {
                const interaction = userInteractions.get(id);
                if (!interaction?.respond) { return false; }
                interaction.respond({ type: 'reveal', id });
                return true;
            },
            resumeRun: (run) => {
                PromptQueueManager.instance.setRunAutoSend(run, true, 'a resume request from another window (USER NOTIFICATIONS Continue)');
                return true;
            },
            // Another window's all-windows guideline change (gsel4).
            setAspectChoice: (section, option) => applyAspectChoiceRequest(section, option),
            // Another window switched night mode for every window.
            setNightMode: (on) => { void setNightMode(on); return true; },
            // Another window renamed a guideline section or option (gsel7b).
            renameAspectChoices: (rename) => applyAspectRenameRequest(rename),
            // Another window's control item: a run of this window started / paused / interrupted / resumed, the silence (vscimpb187).
            ...queueControlRequestHandlers(),
            // Another window's RUNS chip (vscimpb209): a run of this window selected, its question or its queue shown.
            openRun: (run, show) => {
                void (async () => {
                    const { openRunHere } = await import('./handlers/runOpen.js');
                    const { liveRunOpenDeps } = await import('./handlers/runOpenLive.js');
                    await openRunHere(run, show, liveRunOpenDeps());
                })();
                return true;
            },
            // Another window's agent runs a timed-request tool on this window's timer (collab_execution 02_cex3).
            timedRequest: async (tool, input) => {
                const { takeTimedRequest } = await import('./tools/timedQuestRouting.js');
                const { liveTimerEngineAccess } = await import('./tools/chat-enhancement-tools.js');
                return takeTimedRequest(liveTimerEngineAccess, tool, input);
            },
            // Another window aligns the profile defaults (profui1): this quest's default, and its runs reset when asked.
            alignProfile: async (profileId, resetRuns) => {
                const { alignProfileHere } = await import('./services/profileSwitchLive.js');
                return alignProfileHere(profileId, resetRuns, (message) => bridgeLog(message, 'INFO'));
            },
            // Another window's agent creates a lane of this quest (05_cex2), now or from the quest's inbox at start.
            createLane: async (input) => {
                const { createLaneHere } = await import('./tools/laneCreationLive.js');
                const outcome = await createLaneHere(input);
                // The sender may queue into the lane at once: this window's state names it before the reply (lanevis1).
                if (outcome.ok) { try { await writeWindowActivityNow(); } catch { /* the next beat writes it */ } }
                return outcome;
            },
            // A remote-control device revoked in another window: its live channels close here when this window serves (02_rmc2).
            remoteRevoke: (deviceId) => {
                const closed = closeRemoteDeviceHere(deviceId);
                return closed === undefined ? { ok: false, error: 'this window runs no remote control server' } : { ok: true, detail: `${closed} channel(s) closed` };
            },
            // A paired phone takes a process decision or finishes a review round of a run of this window (03_rmc7).
            // (services/processActionService.ts, loaded on first use: it pulls in the queue and the stores).
            takeProcessDecision: async (run, label) => (await import('./services/processActionService.js')).processActionRequestHandlers(context).takeProcessDecision!(run, label),
            finishReviewRound: async (run) => (await import('./services/processActionService.js')).processActionRequestHandlers(context).finishReviewRound!(run),
            // A test push asked by another window's Status Page: sent by the master (03_rmc5).
            remoteTestPush: async (subscriptionId) => {
                const service = getRemotePushService();
                if (!service || !remoteServerRunsHere()) { return { ok: false, error: 'this window runs no remote control server' }; }
                const r = await service.testPush(subscriptionId);
                return r.ok ? { ok: true, detail: r.message } : { ok: false, error: r.message };
            },
        }, () => { refreshUserNotifications(); refreshQaPage(); });
        context.subscriptions.push({ dispose: () => { unpublish(); stopRequests(); publishInteractions([]); } });
    }
    // A completed todo's `on_done`: carried out by the extension (ww_a_collab-5).
    installTodoOnDone();
    // `filed_by` of a todo the tools or the todo panel file: where the call runs.
    setTodoFiledByContextProvider(() => liveTodoFiledByContext());
    // A process step ends with its queue: the queue's process-move markers move the process.
    installProcessMoveMarkers();
    registerNestedProcessCommands(context);
    // The agent's suggestions are due (the step's queue items done): the process branching editor opens.
    onSuggestionsDue(() => { void openProcessBranchingEditor(context); });
    // The window state file follows the role, the process position and the queue as they change.
    watchWindowActivity(context);
    TimerEngine.init(context);
    // The timer kind `phase-hold-recheck` (its entries in a release's timer group, 09_cex2): the holds looked at again, nothing queued.
    context.subscriptions.push({ dispose: TimerEngine.instance.setKindHandler('phase-hold-recheck', async () => { PromptQueueManager.instance.recheckPhaseHolds(); return 'nothing new'; }) });
    // The release watch (09_cex2): the timer kind `release-watch` and the release timer groups kept in step.
    try {
        const { startReleaseWatch } = await import('./tools/releaseWatchLive.js');
        const releaseWatch = startReleaseWatch((line) => bridgeLog(`[release watch] ${line}`));
        reconcileReleaseTimers = releaseWatch.reconcile;
        context.subscriptions.push({ dispose: releaseWatch.stop });
    } catch (err) {
        bridgeLog(`Release watch: not started: ${String(err)}`, 'ERROR');
    }
    // The quest keeper's heartbeat (02_cex6): the system timer group quest-keeper written once, its entries' kind handled.
    try {
        const questForHeartbeat = WsPaths.getWorkspaceQuestId();
        if (questForHeartbeat && questForHeartbeat !== 'default') {
            const { startHeartbeat } = await import('./services/questKeeperHeartbeatLive.js');
            context.subscriptions.push({ dispose: startHeartbeat(questForHeartbeat, TwoTierMemoryService.instance.agentSdkSessionsFolder(questForHeartbeat)) });
        }
    } catch (err) {
        bridgeLog(`Heartbeat: not started: ${String(err)}`, 'ERROR');
    }
    context.subscriptions.push({ dispose: () => PromptQueueManager.instance.dispose() });
    context.subscriptions.push({ dispose: () => TimerEngine.instance.dispose() });
    timeStep('queueAutomation', stepStart);

    // Register Tom AI Chat tools
    stepStart = performance.now();
    initializeToolDescriptions();
    timeStep('tools.initToolDescriptions', stepStart);
    stepStart = performance.now();
    // The CodeSpecs trace reads a generated trio's back-links through
    // `tomspecs :codespecs-validate` (configured, or bundled in bin/<platform>/). Without it
    // on this platform the provider answers null: the trace goes on without
    // back-links, its answer carries the warning, and the user is told once per
    // tool and window session (a warning with the Dart binaries help button).
    setBacklinkProvider(async (dirs) => (isValidatorAvailable() ? backlinkIndexJson(dirs) : null));
    setValidationSkippedNotifier((message) => { void showWithDartBinariesHelp('warning', message); });
    context.subscriptions.push({ dispose: () => { setBacklinkProvider(null); setValidationSkippedNotifier(null); } });
    timeStep('tools.codespecsProviders', stepStart);

    // Register chat variable resolvers (#quest, #role, etc.)
    stepStart = performance.now();
    registerChatVariableResolvers(context);
    timeStep('chatVariableResolvers', stepStart);

    // Register the Anthropic sub-agent spawner so tomAi_spawnSubagent works
    // on the direct transport. (The Agent SDK transport uses its own `Task`
    // tool and does not go through this path.)
    stepStart = performance.now();
    try {
        const { spawnAnthropicSubagent } = await import('./handlers/anthropic-handler.js');
        const { registerSubagentSpawner } = await import('./tools/planning-tools.js');
        registerSubagentSpawner(spawnAnthropicSubagent);
        timeStep('spawnSubagent.register', stepStart);
    } catch (err: any) {
        debugLog(`spawnSubagent registration failed: ${err?.message ?? err}`, 'WARN', 'extension.activate');
    }

    } catch (err: any) {
        const msg = err?.stack ?? err?.message ?? String(err);
        debugLog(`activate() registration error: ${msg}`, 'ERROR', 'extension.activate');
        bridgeLog(`activate() registration error: ${msg}`, 'ERROR');
    }

    // --- Activation timing summary ---
    const totalMs = Math.round((performance.now() - activateStart) * 100) / 100;
    const sortedTimings = [...timings].sort((a, b) => b.ms - a.ms);
    const timingLines = sortedTimings.map(t => `  ${t.step}: ${t.ms}ms`);
    const timingSummary = `Tom AI activate(): ${totalMs}ms total\n${timingLines.join('\n')}`;
    debugLog(timingSummary, 'INFO', 'extension.activate');

    // Show activation message with timing
    vscode.window.showInformationMessage(`Tom AI activated in ${totalMs}ms`);

    bridgeLog('Tom AI extension is now active!');
}

/**
 * Extension deactivation function
 * Note: This is called synchronously when VS Code is about to reload/close
 */
export function deactivate() {
    // First: the asks the shutdown closes keep their record on their queue item, so the reloaded window
    // shows them again and their answer continues the item (vscimpb166, services/openAskRecord.ts).
    markShuttingDown();
    // A tool call or permission request a running turn still waits on is answered: the window is restarting,
    // not a refusal by the user (pefix14); the queue resends the turn after the reload.
    signalWindowShutdown();
    bridgeLog('Tom AI extension deactivating - stopping bridge...');

    // Stop the MCP server so it never leaks its listener across reloads (#19).
    // dispose() is idempotent and a no-op when the server was never started.
    if (mcpServerController) {
        void mcpServerController.dispose();
        setActiveMcpServerController(undefined);
    }
    disposeMcpLogChannel();
    // Stop the external MCP servers the client started (CC-16).
    void import('./handlers/anthropic-handler.js').then((m) => m.disposeExternalMcp()).catch(() => undefined);
    // An open tomAi_askInMdBrowser ends; the MD Browser's comments worker stops.
    void import('./handlers/markdownBrowser-handler.js').then((m) => m.disposeMarkdownBrowser()).catch(() => undefined);

    // Stop the bridge process to ensure clean shutdown
    const bridgeClient = getBridgeClient();
    if (bridgeClient) {
        try {
            bridgeClient.stop();
            bridgeLog('Bridge process stopped');
        } catch (error) {
            bridgeLog(`Failed to stop bridge: ${error}`, 'ERROR');
        }
    }
    
    bridgeLog('Tom AI extension deactivated');
}

// ============================================================================
// Command Registration
// ============================================================================

/**
 * Register all extension commands
 */
function registerCommands(context: vscode.ExtensionContext) {
    // Setup New Workspace Folder: unpack the bundled workspace template (minimal mode too)
    registerSetupWorkspaceFolderCommand(context);
    registerUpdateWorkspaceGuidelinesCommand(context);
    // Create New Quest: the quest's files under _ai/quests/<id>/
    registerCreateQuestCommand(context);

    // Send to Anthropic/LLM - the @CHAT Anthropic panel's current profile and session
    registerSendToLlmCommands(context);

    // Execute Dart file in D4rt (executeFile)
    const executeInTomAiBuildCmd = vscode.commands.registerCommand(
        'tomAi.executeFile',
        async (uri?: vscode.Uri) => {
            return await executeInTomAiBuildHandler(uri, context);
        }
    );

    // Execute Dart file as script in D4rt (executeScript)
    const executeAsScriptInTomAiBuildCmd = vscode.commands.registerCommand(
        'tomAi.executeScript',
        async (uri?: vscode.Uri) => {
            return await executeAsScriptHandler(uri, context);
        }
    );

    // Restart/Start Dart Bridge command
    const restartBridgeCmd = vscode.commands.registerCommand(
        'tomAi.bridge.restart',
        async () => {
            return await restartBridgeHandler(context, true);
        }
    );

    // Switch Bridge Profile command
    const switchBridgeProfileCmd = vscode.commands.registerCommand(
        'tomAi.bridge.switchProfile',
        async () => {
            return await switchBridgeProfileHandler(context);
        }
    );

    // Run Tests command - executes all tests from tom_vscode_bridge/test/
    const runTestsCmd = vscode.commands.registerCommand(
        'tomAi.runTests',
        async () => {
            return await runTestsHandler(context);
        }
    );

    // Reload window with bridge notification command
    const reloadWithBridgeNotificationCmd = vscode.commands.registerCommand(
        'tomAi.reloadWindow',
        async () => {
            await reloadWindowHandler();
        }
    );

    // Re-read the extension's on-disk configuration. The main
    // TomAiConfiguration follows its files and the `tomAi.configPath` setting on
    // every read; the command forces that now and reloads the send-to-chat
    // manager (its own copy, kept current by its own file watcher).
    const reloadAllConfig = async (notify: boolean): Promise<void> => {
        try {
            TomAiConfiguration.instance.reload();
        } catch {
            // Singleton not initialized yet — nothing to reload.
        }
        if (notify) {
            vscode.window.showInformationMessage('Tom AI configuration reloaded');
        }
    };

    // Reload config command
    const reloadSendToChatConfigCmd = vscode.commands.registerCommand(
        'tomAi.reloadConfig',
        () => reloadAllConfig(true),
    );

    // Pick up a changed config-file location (or AI/queue folder) without a
    // full window reload. Without this, editing `tomAi.configPath` in
    // workspace/.code-workspace settings has no effect until VS Code restarts
    // the extension host.
    const configChangeListener = vscode.workspace.onDidChangeConfiguration((e) => {
        if (
            e.affectsConfiguration('tomAi.configPath') ||
            e.affectsConfiguration('tomAi.aiFolder') ||
            e.affectsConfiguration('tomAi.layout') ||
            e.affectsConfiguration('tomAi.queueFolder')
        ) {
            void reloadAllConfig(false);
        }
    });

    // CLI Integration Server commands
    const startCliServerCmd = vscode.commands.registerCommand(
        'tomAi.cliServer.start',
        async () => {
            return await startCliServerHandler();
        }
    );

    const startCliServerCustomPortCmd = vscode.commands.registerCommand(
        'tomAi.cliServer.startCustomPort',
        async () => {
            return await startCliServerCustomPortHandler();
        }
    );

    const stopCliServerCmd = vscode.commands.registerCommand(
        'tomAi.cliServer.stop',
        async () => {
            await stopCliServerHandler();
        }
    );

    // MCP Server lifecycle commands (plan §7.5, todo #19). Routed to the
    // controller created at activation; settings are resolved fresh from config
    // on each invocation so a config edit takes effect on the next start.
    const startMcpServerCmd = vscode.commands.registerCommand(
        'tomAi.mcpServer.start',
        async () => {
            const settings = readEffectiveMcpServerSettings();
            try {
                const running = await mcpServerController?.start(settings);
                if (running) {
                    vscode.window.showInformationMessage(`MCP Server started on ${running.url}`);
                }
            } catch (e: any) {
                vscode.window.showErrorMessage(`MCP Server failed to start: ${e?.message ?? e}`);
            }
        }
    );

    const stopMcpServerCmd = vscode.commands.registerCommand(
        'tomAi.mcpServer.stop',
        async () => {
            await mcpServerController?.stop();
            vscode.window.showInformationMessage('MCP Server stopped');
        }
    );

    const restartMcpServerCmd = vscode.commands.registerCommand(
        'tomAi.mcpServer.restart',
        async () => {
            const settings = readEffectiveMcpServerSettings();
            try {
                const running = await mcpServerController?.restart(settings);
                if (running) {
                    vscode.window.showInformationMessage(`MCP Server restarted on ${running.url}`);
                }
            } catch (e: any) {
                vscode.window.showErrorMessage(`MCP Server failed to restart: ${e?.message ?? e}`);
            }
        }
    );

    // Process Monitor command
    const startProcessMonitorCmd = vscode.commands.registerCommand(
        'tomAi.startProcessMonitor',
        async () => {
            return await startProcessMonitorHandler();
        }
    );

    // Debug Logging toggle command
    const toggleDebugLoggingCmd = vscode.commands.registerCommand(
        'tomAi.bridge.toggleDebug',
        async () => {
            return await toggleBridgeDebugLoggingHandler();
        }
    );

    // Print Configuration command
    const printConfigurationCmd = vscode.commands.registerCommand(
        'tomAi.printConfiguration',
        async () => {
            return await printConfigurationHandler();
        }
    );

    // Show Help command
    const showHelpCmd = vscode.commands.registerCommand(
        'tomAi.showHelp',
        async () => {
            await showHelpHandler();
        }
    );

    // Capture the extension context for the Telegram command registry so the
    // `send_prompt` command can drive the Anthropic chat panel.
    initTelegramCommands(context);

    // Telegram Test Connection
    const telegramTestCmd = vscode.commands.registerCommand(
        'tomAi.telegram.testConnection',
        async () => {
            await telegramTestHandler();
        }
    );

    // Telegram Toggle Polling
    const telegramToggleCmd = vscode.commands.registerCommand(
        'tomAi.telegram.toggle',
        async () => {
            await telegramToggleHandler();
        }
    );

    // Telegram Configure
    const telegramConfigureCmd = vscode.commands.registerCommand(
        'tomAi.telegram.configure',
        async () => {
            await telegramConfigureHandler();
        }
    );

    // Toggle AI Trail logging
    const toggleTrailCmd = vscode.commands.registerCommand(
        'tomAi.trail.toggle',
        async () => {
            await toggleTrailHandler();
        }
    );

    // Show Status Page
    const showStatusPageCmd = vscode.commands.registerCommand(
        'tomAi.statusPage',
        // An optional section id (the Extension Tools catalogue's section entries): open it and scroll to it.
        async (section?: unknown) => {
            await showStatusPageHandler(typeof section === 'string' ? section : undefined);
        }
    );
    // Restore the Status Page panel after a window reload.
    registerStatusPageSerializer(context);

    // Focus @TOM activity-bar sidebar container
    const focusTomSidebarCmd = vscode.commands.registerCommand(
        'tomAi.tomSidebar.focus',
        async () => {
            await vscode.commands.executeCommand('workbench.view.extension.tomAi-sidebar');
        }
    );
    // Focus @TOM WS: the workspace views (notes, workspace todos, quest notes)
    const focusTomWsSidebarCmd = vscode.commands.registerCommand(
        'tomAi.tomWsSidebar.focus',
        async () => {
            await vscode.commands.executeCommand('workbench.view.extension.tomAi-ws-sidebar');
        }
    );
    // Focus @TOM VSC: this window's resource-hungry extension processes, profiles and heavy settings
    const focusTomVscSidebarCmd = vscode.commands.registerCommand(
        'tomAi.tomVscSidebar.focus',
        async () => {
            await vscode.commands.executeCommand('workbench.view.extension.tomAi-vsc-sidebar');
        }
    );
    // Focus @TOM INFO: USER NOTIFICATIONS and NOTIFICATIONS
    const focusNotesSidebarCmd = vscode.commands.registerCommand(
        'tomAi.tomInfoSidebar.focus',
        async () => {
            await vscode.commands.executeCommand('workbench.view.extension.tomAi-info-sidebar');
        }
    );
    // Focus @TOM MANAGEMENT: QUEST MANAGEMENT (and the product and workspace management views to come)
    const focusTomManagementSidebarCmd = vscode.commands.registerCommand(
        'tomAi.tomManagementSidebar.focus',
        async () => {
            await vscode.commands.executeCommand('workbench.view.extension.tomAi-management-sidebar');
        }
    );

    // Focus @TOM QUEST: the window quest's own settings — DEFAULT RESOURCES (02_cex7)
    const focusTomQuestSidebarCmd = vscode.commands.registerCommand(
        'tomAi.tomQuestSidebar.focus',
        async () => {
            await vscode.commands.executeCommand('workbench.view.extension.tomAi-quest-sidebar');
        }
    );

    // Focus @TOM DEPLOY: Tom Deploy's DEPLOY AND PUBLISH (tom_deploy dpvsx2)
    const focusTomDeploySidebarCmd = vscode.commands.registerCommand(
        'tomAi.tomDeploySidebar.focus',
        async () => {
            await vscode.commands.executeCommand('workbench.view.extension.tomAi-deploy-sidebar');
        }
    );

    // Focus @TOM TODO: the todo panel on its own, across quests (vscimpb138)
    const focusTomTodoSidebarCmd = vscode.commands.registerCommand(
        'tomAi.tomTodoSidebar.focus',
        async () => {
            await vscode.commands.executeCommand('workbench.view.extension.tomAi-todo-sidebar');
        }
    );

    // Open in MD Viewer - dedicated command for markdown files
    const openInMdViewerCmd = vscode.commands.registerCommand(
        'tomAi.openInMdViewer',
        async (uri?: vscode.Uri) => {
            const filePath = uri?.fsPath || vscode.window.activeTextEditor?.document.uri.fsPath;
            if (!filePath) {
                vscode.window.showWarningMessage('No file selected to open');
                return;
            }
            
            const { openInExternalApplication, getExternalApplicationForFile } = await import('./handlers/handler_shared.js');
            
            const app = getExternalApplicationForFile(filePath);
            if (!app) {
                vscode.window.showWarningMessage(
                    `No MD viewer configured. ` +
                    `Configure in tom_vscode_extension.json → executables + externalApplications.mappings for .md files`
                );
                return;
            }
            
            if (!app.executable) {
                vscode.window.showWarningMessage(
                    `Executable '${app.executableName}' not configured for current platform. ` +
                    `Configure in tom_vscode_extension.json → executables.${app.executableName}`
                );
                return;
            }
            
            const success = await openInExternalApplication(filePath);
            if (!success) {
                vscode.window.showErrorMessage(
                    `Failed to open file in ${app.label || app.executableName}`
                );
            }
        }
    );

    // Open Extension Settings File
    const openExtensionSettingsCmd = vscode.commands.registerCommand(
        'tomAi.openSettings',
        async () => {
            const configPath = getConfigPath();
            if (configPath && fs.existsSync(configPath)) {
                const doc = await vscode.workspace.openTextDocument(configPath);
                await vscode.window.showTextDocument(doc);
            } else {
                vscode.window.showWarningMessage(`Extension settings file not found: ${configPath}`);
            }
        }
    );

    // Add all commands to subscriptions
    context.subscriptions.push(
        executeInTomAiBuildCmd,
        executeAsScriptInTomAiBuildCmd,
        restartBridgeCmd,
        switchBridgeProfileCmd,
        runTestsCmd,
        reloadWithBridgeNotificationCmd,
        reloadSendToChatConfigCmd,
        configChangeListener,
        startCliServerCmd,
        startCliServerCustomPortCmd,
        stopCliServerCmd,
        startMcpServerCmd,
        stopMcpServerCmd,
        restartMcpServerCmd,
        startProcessMonitorCmd,
        toggleDebugLoggingCmd,
        printConfigurationCmd,
        showHelpCmd,
        telegramTestCmd,
        telegramToggleCmd,
        telegramConfigureCmd,
        toggleTrailCmd,
        showStatusPageCmd,
        focusTomSidebarCmd,
        focusTomWsSidebarCmd,
        focusTomVscSidebarCmd,
        focusNotesSidebarCmd,
        focusTomManagementSidebarCmd,
        focusTomQuestSidebarCmd,
        focusTomTodoSidebarCmd,
        focusTomDeploySidebarCmd,
        openInMdViewerCmd,
        openExtensionSettingsCmd
    );
}

// ============================================================================
// Activation Helpers
// ============================================================================

/**
 * Check for test reinstall marker and show reminder notification
 */
/**
 * What a test reinstall queues after the reload (reinstall_for_testing.sh marks it): the agent that reinstalled reads
 * it as the signal that the new build is running and goes on with its task.
 */
const RELOAD_FINISHED_PROMPT = 'Reload finished: the reinstalled Tom AI extension is running in this window. Go on with the task that waited for the reload.';

function checkTestReinstallMarker(): void {
    try {
        const markerPath = path.join(os.homedir(), '.vscode-tom-test-reinstall');

        if (fs.existsSync(markerPath)) {
            // Read timestamp from marker
            const timestamp = fs.readFileSync(markerPath, 'utf8').trim();
            const markerDate = new Date(parseInt(timestamp) * 1000);
            const now = new Date();
            const ageMinutes = Math.floor((now.getTime() - markerDate.getTime()) / 60000);

            // Only show if marker is recent (within 5 minutes)
            if (ageMinutes < 5) {
                // Show reminder after a brief delay to let extension fully activate
                setTimeout(() => {
                    // Queued at the front of the window's run and sent, as the configured reload prompt is.
                    void Promise.all([PromptQueueManager.whenReady(), ProcessStateStore.ready])
                        .then(([manager]) => manager.queueReloadPrompt(RELOAD_FINISHED_PROMPT))
                        .catch((error) => bridgeLog(`Reload-finished prompt could not be queued: ${error instanceof Error ? error.message : String(error)}`, 'ERROR'));
                    try {
                        fs.unlinkSync(markerPath);
                    } catch (e) {
                        // Ignore cleanup errors
                    }
                }, 5000);
            } else {
                // Marker is old, just delete it
                fs.unlinkSync(markerPath);
            }
        }
    } catch (error) {
        // Silently ignore errors checking for marker
        console.error('Error checking test reinstall marker:', error);
    }
}

function scheduleConfiguredReloadPromptSend(): void {
    try {
        const questId = WsPaths.getWorkspaceQuestId();
        const settings = readQueueSettings();
        const reloadPrompt = getQueueReloadAfterReloadSetting(settings, questId);
        const prompt = (reloadPrompt.prompt || '').trim();

        if (!reloadPrompt.enabled || !prompt) {
            return;
        }

        // Not sent directly (vscimpb109): once the queue is
        // restored (items loaded, crash recovery done) and the window's run is
        // known, the prompt is queued at the front of that run's queue with its
        // defaults and sent as Continue sends it, also while the run is paused.
        void Promise.all([PromptQueueManager.whenReady(), ProcessStateStore.ready])
            .then(([manager]) => manager.queueReloadPrompt(prompt))
            .catch((error) => bridgeLog(`Reload prompt could not be queued: ${error instanceof Error ? error.message : String(error)}`, 'ERROR'));

        bridgeLog(
            `Reload prompt: queued at the front of the window's run once the queue is restored (${questId ? `quest=${questId}` : 'workspace scope'})`,
            'INFO',
        );
    } catch (error) {
        // Best-effort behavior only; activation should not fail.
        console.error('Error scheduling reload prompt send:', error);
    }
}
