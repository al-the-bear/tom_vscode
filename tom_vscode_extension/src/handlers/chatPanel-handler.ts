/**
 * Chat Panel (@CHAT)
 * 
 * A single webview containing multiple notepad sections with custom tab behavior:
 * - Accordion: opening one section collapses unpinned others
 * - Pin: pinned sections stay open regardless of accordion
 * - Rotate: collapsed sections show as vertical tabs
 * 
 * Sections:
 * - Anthropic
 * - Logs
 */

import { confirmManualQueue } from '../services/manualQueueGuard';
import { layoutWorkspaceFolder } from '../utils/workspaceLayout';
import { DuplicateSubmitGuard, type SubmissionFields } from '../utils/duplicateSubmitGuard';
import { resolveBusySession } from './busySessionChoice';
import { agentSdkAvailable } from '../services/providerRuntime';
import { locateAgentSdkCli } from '../services/agentSdkCli';
import { wireQuestHintMessages } from './questHint-handler';
import { ApprovalRelay } from '../utils/approvalRelay';
import { sessionLiveTrailFile, sessionsWithStorage, sessionTrailFolder } from '../services/sessionStorage';
import { formatSessionTrailView, readHostTrail, sessionView } from '../services/hostTrail';
import { hostSlugOf } from '../utils/hostSlug';
import { pickSessions } from './sessionSelectionPicker';
import * as vscode from 'vscode';
import { chatPanelChoices, chatSendAspectChoices } from '../services/aspectChoiceLevels';
import { aspectPickerState } from '../services/aspectPickerState';
import { runWithQueueRole } from '../services/queueRoleContext';
import { handleAspectPickerMessage } from './aspectPickerMessages';
import { chatQueueItemFields, chatRoleKey, chatRoleSource, effectiveChatRole } from '../utils/chatPanelRole';
import { listRoleNames } from '../utils/roleNames';
import { registerGatedWebviewViewProvider } from './webviewViewGate';
import * as fs from 'fs';
import * as path from 'path';
import { loadSendToChatConfig, saveSendToChatConfig, showPreviewPanel, reportException, escapeHtml, openInExternalApplication } from './handler_shared';
import { buildAssistPrompt } from '../utils/assistPrompts';
import { promoteMemoryButtonSetting } from '../utils/vscodeSettings';
import { getWorkspaceName } from '../utils/panelYamlStore';
import { openGlobalTemplateEditor, TemplateCategory } from './globalTemplateEditor-handler';
import { openReusablePromptEditor } from './reusablePromptEditor-handler';
import { debugLog } from '../utils/debugLogger';
import { expandTemplate, PLACEHOLDER_HELP } from './promptTemplate';
import { loadWebviewHtml } from '../utils/webviewLoader';
import { isRunningChatItem, trackChatSend } from './chatQueueTracking';
import { currentInteractionRun, currentQueueItemId } from '../services/userWaits';
import { userInteractions } from '../services/userInteractions';
import { showMarkdownHtmlPreview } from './markdownHtmlPreview';
import { WsPaths } from '../utils/workspacePaths';
import { sanitizeQuestSegment } from '../utils/questPaths';
import { ChatVariablesStore } from '../managers/chatVariablesStore';
import { normalizeRepeatCountInput } from '../utils/queueStep3Utils';
import { NO_QUEST_PROMPTS_MESSAGE, activeQuestPromptFolder, listQuestPromptFiles, onQuestPromptsChanged, questPromptFileName, questPromptFilePath, questPromptsListKey, writeQuestPrompt } from '../utils/questPrompts';
import { inStoredOrder } from '../services/editorListOrder';
import { TwoTierMemoryService } from '../services/memory-service';
import { writeWindowState } from '../services/windowState.js';
import { AnthropicHandler, ANTHROPIC_CHAT_SESSION_KEY } from './anthropic-handler';
import type { AnthropicProfile, AnthropicConfiguration } from '../types/anthropicConfig';
import { resolveProfileTools } from '../tools/tool-executors';
import { chatSessionFor, pickAgentSdkSession, sessionsFolder, setChatSessionFor } from './sessionPicker';
import { CHAT_TARGET_FLOWS, LAST_CHOICE, chatTargetActionName, chatTargetRoleOptions, chatTargetRunOptions, chatTargetStepTitle, type ChatTargetFlow } from '../utils/chatTargetFlow';
import { createSession, ensureRunDefaultSession, readSession } from '../services/agentSdkSessionStore';
import { canonicalSessionName, runQueueSession, runSessionName } from '../utils/runSessions';
import { chatDraftsOnRunDefault, isRunDefaultChoice, resolveRunDefaultChoice, runDefaultLabel, RUN_DEFAULT_CHOICE } from '../utils/runDefaultChoice';
import { createTemporarySession, discardSessionCompletely } from '../services/temporarySessions';
import { promptOriginVariables, singleStepPrompt, type PromptOrigin, type PromptOriginMode, type PromptOriginPlace } from '../utils/promptOrigin';
import { promptInputBlock } from '../utils/processItem';
import { resolveVariablesAsync } from '../utils/variableResolver';
import { liveProcessDefinitions } from '../services/queuedProcessLive';
import { sessionTransportMismatch } from '../services/directSessionHistory';
import { resolveEffectiveHistoryMode } from '../services/anthropicPayload';
import type { SessionRecord } from '../utils/agentSdkSessions';
import { sessionLabel } from '../utils/sessionPickerPlan';
import { ACTIVE_ANTHROPIC_PROFILE_KEY } from '../tools/scripting-tools-bridge';
import { tryBeginAnthropicSend, endAnthropicSend, setAnthropicSendCancel, setAnthropicSendChatItem, isAnthropicSendInFlight, chatSendRefusal } from './sendToChatState';
import { SharedToolDefinition } from '../tools/shared-tool-registry';
import { chatProviders, ChatDraftState } from '../services/chatProviderRegistry';
import { saveChatDrafts, loadChatDrafts } from '../services/chatDraftService';
import { wireCompletionMessages } from '../utils/completionWiring';
import { NO_API_KEY_LABEL, directApiKeyEnvVar, profileKeyStates } from '../utils/anthropicApiKeyCheck';

import { renderQuestLogMarkdown } from '../utils/questLogMarkdown';
import { getQuestLogsClientConfig, getQuestLogsHtmlFragment, handleQuestLogsMessage } from './questLogs-handler';
import { isPlanModeActive, leavePlanModeByUser, onPlanModeChanged, registerPlanDecider, type PlanDecision } from '../tools/planning-tools';
import { usageSummaryLine } from '../utils/usageCost';
import { PROCESS_SUBJECT_VARIABLE } from '../utils/processDefinition';
import { CHAT_RUN_SECTIONS, chatRunKey, chatRunOptions, chatRunSession, effectiveChatRun, needsRunContext, type ChatRunSection } from '../utils/chatPanelRuns';
import { runInProcessPosition, type ProcessRun } from '../services/processRunContext';
import { DEFAULT_RUN } from '../utils/processRuns';
import { pickAndQueueControlItem } from './queueControlHost';
import { windowRequestsOwnWindow } from '../services/windowRequests';
import type { LiveTrailTokenCounts } from '../services/live-trail';
import { assistProgress } from '../services/assistProgress';
import { registerAskCancel } from '../services/askOwners';
import { extensionToolsForWebview, openExtensionTool } from '../utils/extensionToolsCatalog';

/** The VS Code setting that shows the chat panel's Promote memory button. */
export const PROMOTE_MEMORY_BUTTON_SETTING = 'tomAi.memory.promoteMemoryButton';

/** The confirm button of Rebuild from scratch. */
export const REBUILD_FROM_SCRATCH_CHOICE = 'Rebuild from scratch';

/** Whether the Promote memory button shows (the setting, default off). */
export function promoteMemoryButtonEnabled(): boolean {
    return promoteMemoryButtonSetting((key) => vscode.workspace.getConfiguration('tomAi').get(key));
}

const VIEW_ID = 'tomAi.chatPanel';

class ChatPanelViewProvider implements vscode.WebviewViewProvider {
    private _view?: vscode.WebviewView;
    private _context: vscode.ExtensionContext;
    /**
     * Active cancellation-token sources keyed by section. Created when a send
     * starts, cancelled from the panel's stop button, disposed on completion.
     * Only one entry per section (the panels are strictly sequential).
     */
    private _activeCts: Map<string, vscode.CancellationTokenSource> = new Map();
    /** Whether the webview script has started and can show an approval dialog. */
    private _approvalUiReady = false;
    /** Unsubscribe from the running assist's overlay. */
    private _assistUnsubscribe?: () => void;

    /** The running assist's overlay (thinking, or its error) in the panel; null when none shows. */
    private _postAssistOverlay(): void {
        if (!this._view || !this._approvalUiReady) { return; }
        void this._view.webview.postMessage({ type: 'assistOverlay', view: assistProgress.shown() ?? null });
    }
    /** Tool-approval requests, shown in front of the user (src/utils/approvalRelay.ts). */
    private readonly _approvals = new ApprovalRelay({
        isReady: () => !!this._view && this._approvalUiReady,
        reveal: () => this._revealForApproval(),
        post: (message) => { void this._view?.webview.postMessage(message); },
    });
    /** Plans proposed with tomAi_exitPlanMode, waiting for the user's decision: id → plan and resolver. */
    private readonly _planProposals = new Map<string, { plan: string; run: string; resolve: (d: PlanDecision) => void }>();
    private _planProposalSeq = 0;

    constructor(context: vscode.ExtensionContext) {
        this._context = context;
        // Plan mode (CC-3, CC-27): the badge follows the flag, and a proposed
        // plan is shown here for the user to accept or keep planning.
        registerPlanDecider((plan) => this._decidePlan(plan));
        const stopPlanFollow = onPlanModeChanged((active, run) => {
            this._postPlanMode();
            // Left with the badge while a plan was shown: plan mode has ended in that run,
            // so that run's proposals waiting are settled as accepted.
            if (!active) { this._settlePlanProposals({ accepted: true }, run); }
        });
        context.subscriptions.push({ dispose: () => { stopPlanFollow(); registerPlanDecider(undefined); } });
        // The reusable prompt dropdown follows the Reusable Prompt Editor's changes.
        context.subscriptions.push(onQuestPromptsChanged(() => { this._sendReusablePrompts(); }));
        this._registerChatProviders();
        // Why here and not at the first panel send: a queue item's tool can
        // ask for approval before the panel ever sent anything.
        this._ensureAnthropicApprovalListener();
    }

    /** The plan-mode badge's state, to the webview. */
    private _postPlanMode(): void {
        // The panel's run (vscimpb81): plan mode is per process run.
        void this._view?.webview.postMessage({ type: 'planMode', active: isPlanModeActive(this._chatRun('anthropic')) });
    }

    /** Show the waiting plan proposals (again, after the webview restarted). */
    private _postPlanProposals(): void {
        for (const [id, p] of this._planProposals) {
            void this._view?.webview.postMessage({ type: 'planProposal', id, html: renderQuestLogMarkdown(p.plan) });
        }
    }

    /** Settle the waiting plan proposals (of run `run` when given; plan mode is per run, vscimpb81). */
    private _settlePlanProposals(decision: PlanDecision, run?: string): void {
        for (const [, p] of [...this._planProposals]) {
            if (run === undefined || p.run === run) { p.resolve(decision); }
        }
    }

    /**
     * Show a proposed plan and wait for the user: in the ANTHROPIC/LLM
     * subpanel when the panel is up, else as a modal dialog (a queued prompt
     * can propose a plan before the panel was ever opened).
     */
    /**
     * A plan proposed with tomAi_exitPlanMode: shown in the Q&A editor on
     * its run's tab (vscimpb81) and, while the @CHAT view runs, as its overlay;
     * either answers it, the other drops it.
     */
    private async _decidePlan(plan: string): Promise<PlanDecision> {
        const id = `plan-${++this._planProposalSeq}`;
        const run = currentInteractionRun();
        const queueItemId = currentQueueItemId();
        return new Promise<PlanDecision>((resolve) => {
            let settled = false;
            let remove: (outcome?: string) => void = () => undefined;
            let unregisterOwner: () => void = () => undefined;
            const settle = (decision: PlanDecision): void => {
                if (settled) { return; }
                settled = true;
                this._planProposals.delete(id);
                unregisterOwner();
                remove(decision.accepted ? 'accepted' : decision.promptEnded ? 'closed: the prompt ended' : `keep planning${decision.feedback ? `: ${decision.feedback}` : ''}`);
                void this._view?.webview.postMessage({ type: 'planProposalSettled', id });
                resolve(decision);
            };
            this._planProposals.set(id, { plan, run, resolve: settle });
            remove = userInteractions.add({
                id,
                kind: 'plan',
                run,
                ...(queueItemId ? { queueItemId } : {}),
                createdAt: Date.now(),
                title: 'The agent proposes a plan',
                data: { plan },
                respond: (r) => {
                    const feedback = typeof r.feedback === 'string' && r.feedback.trim() ? r.feedback.trim() : undefined;
                    settle({ accepted: r.accepted === true, ...(feedback ? { feedback } : {}) });
                },
            });
            // The prompt that proposed it ends (or is cancelled): the plan closes undecided (askOwners.ts, vscimpb78).
            unregisterOwner = registerAskCancel(() => settle({ accepted: false, promptEnded: true }));
            if (this._view && this._approvalUiReady) {
                this._view.show(true);
                this._postPlanProposals();
            }
        });
    }

    /**
     * Bring the @CHAT view to the front of the bottom panel without taking
     * the keyboard focus; open it when it was never resolved (its webview
     * then reports `approvalUiReady` and the relay shows the request).
     */
    private _revealForApproval(): void {
        if (this._view) {
            this._view.show(true);
            return;
        }
        void vscode.commands.executeCommand(`${VIEW_ID}.focus`);
    }

    /**
     * Wave 3.3 — register per-section providers so message handlers
     * can look up section-specific behaviour through a map instead
     * of branching on `section === 'anthropic'`. Hooks are optional
     * and the handler falls back to sensible defaults where a hook
     * isn't registered.
     */
    private _registerChatProviders(): void {
        chatProviders.clear();

        // Anthropic — the richest section: own trail-summary, own
        // cancel primitive (CTS), own reusable-send entry, and
        // extra draft fields (model / config / userMessageTemplate)
        // that other sections don't carry.
        chatProviders.register('anthropic', {
            openTrailSummary: () => this._openAnthropicSummaryTrail(),
            cancelInFlight: () => {
                // Three-part cancel:
                //   1) CTS.cancel() — tells the SDK / VS Code LM / Local LLM
                //      stream to abort their network I/O.
                //   2) abortPendingApprovals() — rejects any approval
                //      awaiter so a runTool sitting on the approval bar
                //      unblocks and exits the loop (without this, the
                //      network-cancel wakes the send, but the tool loop
                //      remains pinned inside awaitApproval forever).
                //   3) anthropicError ping — forces the webview to reset
                //      `anthropicSending=false` and re-enable the Send
                //      button, even in the idle case where there was
                //      nothing in-flight to abort.
                const cts = this._activeCts.get('anthropic');
                const hadInFlight = !!cts;
                cts?.cancel();
                // The panel's chat send only: another run's (or a queue item's) approval stays open (vscimpb81).
                const rejected = AnthropicHandler.instance.abortPendingApprovals((a) => isRunningChatItem(a.queueItemId) && a.run === this._chatRun('anthropic'));
                const reason = hadInFlight
                    ? (rejected > 0
                        ? `Cancelled by user (${rejected} pending approval${rejected === 1 ? '' : 's'} rejected)`
                        : 'Cancelled by user')
                    : 'Cancelled by user (nothing in flight — resetting UI)';
                this._view?.webview.postMessage({
                    type: 'anthropicError',
                    message: reason,
                });
            },
            sendReusablePrompt: async (content, state) => {
                await this._handleSendAnthropic(
                    content,
                    state?.profile as string || '',
                    state?.model as string || '',
                    state?.config as string || '',
                    state?.userMessageTemplate as string || '',
                );
            },
            persistDraftExtras: (d) => ({
                model: (d.model as string) || '',
                config: (d.config as string) || '',
                userMessageTemplate: (d.userMessageTemplate as string) || '',
            }),
            hydrateDraft: (raw) => ({
                model: (raw.model as string) || '',
                config: (raw.config as string) || '',
                userMessageTemplate: (raw.userMessageTemplate as string) || '',
            }),
            deleteProfile: async (profileId) => {
                const config = loadSendToChatConfig();
                if (!config || !Array.isArray(config.anthropic?.profiles)) { return false; }
                const before = config.anthropic!.profiles!.length;
                config.anthropic!.profiles = config.anthropic!.profiles!.filter((p: any) => p?.id !== profileId);
                if (config.anthropic!.profiles!.length === before) { return false; }
                return !!saveSendToChatConfig(config);
            },
        });

    }

    /** Ends the listeners the view set up (the provider is one of the extension's subscriptions). */
    public dispose(): void {
        this._summaryListener?.dispose();
        this._summaryListener = undefined;
        this._runsListener?.dispose();
        this._runsListener = undefined;
    }

    resolveWebviewView(
        webviewView: vscode.WebviewView,
        _context: vscode.WebviewViewResolveContext,
        _token: vscode.CancellationToken
    ): void {
        this._view = webviewView;
        this._approvalUiReady = false;
        // The running Grill me / Explain in detail turn's "thinking" overlay (vscimpb65).
        this._assistUnsubscribe?.();
        this._assistUnsubscribe = assistProgress.onChange(() => this._postAssistOverlay());
        webviewView.onDidDispose(() => {
            if (this._view === webviewView) { this._view = undefined; this._approvalUiReady = false; }
        });
        debugLog('[T2] resolveWebviewView start', 'INFO', 'extension');

        webviewView.webview.options = {
            enableScripts: true,
            localResourceRoots: [
                vscode.Uri.joinPath(this._context.extensionUri, 'media'),
                vscode.Uri.joinPath(this._context.extensionUri, 'node_modules', '@vscode', 'codicons', 'dist')
            ]
        };

        const codiconsUri = webviewView.webview.asWebviewUri(
            vscode.Uri.joinPath(this._context.extensionUri, 'node_modules', '@vscode', 'codicons', 'dist', 'codicon.css')
        );
        try {
            webviewView.webview.html = loadWebviewHtml(webviewView.webview, 'chatPanel', {
                init: {
                    codiconsUri: codiconsUri.toString(),
                    placeholderHelp: PLACEHOLDER_HELP,
                    // The Extension Tools overlay's groups and entries (no commands).
                    extensionTools: extensionToolsForWebview(),
                    // The Logs section (questLogs-handler.ts): its HTML and the viewer's config.
                    questLogs: { html: getQuestLogsHtmlFragment(), config: getQuestLogsClientConfig(['logs']) },
                    // The status bar's Promote memory button shows only with this setting on.
                    promoteMemoryButton: promoteMemoryButtonEnabled(),
                }
            });
            debugLog('[T2] webview HTML assigned', 'INFO', 'extension');
        } catch (error) {
            reportException('T2.resolveWebviewView.assignHtml', error);
            const errorText = error instanceof Error ? (error.stack || error.message) : String(error);
            webviewView.webview.html = `<html><body><pre style="color:var(--vscode-errorForeground);padding:8px;white-space:pre-wrap;">T2 render error:\n${escapeHtml(errorText)}</pre></body></html>`;
            return;
        }

        // /skill + @file completion: the shared webview component posts
        // `requestCompletion`; this wiring shows the picker and posts the
        // chosen `insertCompletion` back. Registered as its own listener so it
        // coexists with the panel's message switch below.
        wireCompletionMessages(webviewView.webview);
        // The "no quest is open" banner (media/shared/questHint.js).
        this._context.subscriptions.push(wireQuestHintMessages(webviewView.webview));
        // The Promote memory button follows its setting.
        this._context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => {
            if (e.affectsConfiguration(PROMOTE_MEMORY_BUTTON_SETTING) && this._view === webviewView) {
                void webviewView.webview.postMessage({ type: 'promoteMemoryButton', visible: promoteMemoryButtonEnabled() });
            }
        }));
        // The run pickers follow the quest's runs and the window's run (created, deleted, selected).
        this._watchRuns(webviewView);
        this._watchContextSummary(webviewView);
        // A queue item waiting for its background work: shown here too, with the same choices.

        // Handle messages from the webview
        const handleMessage = async (message: any): Promise<void> => {
                // The Logs section's viewer (prefixed with 'qlog').
                if (typeof message?.type === 'string' && message.type.startsWith('qlog')) {
                    await handleQuestLogsMessage(message, webviewView.webview);
                    return;
                }
                switch (message.type) {
                    case 'togglePin':
                        // Pin state is handled client-side via localStorage
                        break;
                    case 'sendAnthropic':
                        if (this._isDuplicateSend({ text: String(message.text ?? ''), transport: 'anthropic', profile: message.profile, template: message.userMessageTemplate })) {
                            // The webview set itself to "sending": tell it what happened.
                            const panelBusy = this._panelBusy();
                            this._view?.webview.postMessage({ type: 'anthropicNotSent', message: 'Already sent: an identical send within 3 s was ignored.', ...(panelBusy ? { panelBusy } : {}) });
                            break;
                        }
                        // "Run default" (profile, template): the panel's run's defaults, looked up now.
                        const sendRun = this._runSettings(this._chatRun('anthropic'));
                        const sendProfile = isRunDefaultChoice(message.profile) ? (sendRun.defaultAnthropicProfileId ?? '') : message.profile;
                        const sendConfig = isRunDefaultChoice(message.profile) ? (sendRun.defaultAnthropicConfigId ?? message.config) : message.config;
                        // The run's chat-prompt work type is a process (05_cex3): now (09_cex9), the process runs at once in a
                        // fresh one-prompt session; when reached, the Send goes through it as a queue item.
                        const sendTemplate = resolveRunDefaultChoice(message.userMessageTemplate, sendRun.defaultMessageTemplateId, '__none__');
                        if (message.processMode !== 'when-reached') {
                            const chat = this._chatProcessOfRun();
                            const stepPrompt = chat ? singleStepPrompt(liveProcessDefinitions().get(chat.process)) : undefined;
                            if (chat && stepPrompt) {
                                const expanded = await resolveVariablesAsync(stepPrompt);
                                await this._handleSendAnthropic(promptInputBlock(String(message.text ?? ''), expanded), sendProfile, message.model, sendConfig, sendTemplate, typeof message.slot === 'number' ? message.slot : undefined, true, {
                                    process: chat.process, origin: this._promptOrigin('now', undefined, { profileId: sendProfile, template: sendTemplate }),
                                });
                                break;
                            }
                        }
                        if (await this._sendThroughChatProcess(String(message.text ?? ''), sendProfile, sendConfig, sendTemplate)) { break; }
                        await this._handleSendAnthropic(message.text, sendProfile, message.model, sendConfig, sendTemplate, typeof message.slot === 'number' ? message.slot : undefined, message.fresh === true);
                        break;
                    case 'cancel':
                        this._handleCancel(String(message.section || ''));
                        break;
                    case 'refreshAnthropicModels':
                        await this._sendAnthropicModels();
                        break;
                        break;
                    case 'setChatRun': {
                        const section = CHAT_RUN_SECTIONS.find((x) => x === message.section);
                        if (section && typeof message.run === 'string') { await this._setChatRun(section, message.run); }
                        this._sendChatRuns();
                        if (section === 'anthropic') { this._sendChatSession(); }
                        // The guideline buttons show the choices of the panel's run.
                        this.postChatAspects();
                        break;
                    }
                    case 'refreshChoices': {
                        // A template or prompt file field was clicked: the lists again (an entry may have been
                        // added since), then the webview opens the picker over the fresh options.
                        this._sendReusablePrompts();
                        this._sendProfiles();
                        void this._view?.webview.postMessage({ type: 'choicesRefreshed', requestId: message.requestId });
                        break;
                    }
                    case 'pickFromSelect': {
                        // A choice of the action bar shown as a field (its label above, its value a link): VS Code's
                        // picker over the select's options, the answer set on the select by the webview.
                        const items = Array.isArray(message.items) ? (message.items as Array<{ label?: unknown; value?: unknown; description?: unknown }>) : [];
                        const current = typeof message.current === 'string' ? message.current : '';
                        const picked = await vscode.window.showQuickPick(
                            items.filter((i) => typeof i.value === 'string').map((i) => ({
                                label: `${i.value === current ? '$(check) ' : ''}${typeof i.label === 'string' && i.label ? i.label : String(i.value) || '(none)'}`,
                                description: typeof i.description === 'string' ? i.description : undefined,
                                value: i.value as string,
                            })),
                            { title: typeof message.title === 'string' && message.title ? message.title : 'Choose', placeHolder: 'Pick one' },
                        );
                        if (!picked) { break; }
                        void this._view?.webview.postMessage({ type: 'pickFromSelectResult', requestId: message.requestId, value: picked.value });
                        break;
                    }
                    case 'pickChatRun': {
                        // The Run link: VS Code's picker over the quest's runs, then as a run switch.
                        const section = CHAT_RUN_SECTIONS.find((x) => x === message.section);
                        if (!section) { break; }
                        const { runs, windowRun, subjects } = this._questRuns();
                        const current = this._chatRun(section);
                        const picked = await vscode.window.showQuickPick(
                            chatRunOptions(runs, windowRun, subjects).map((o) => ({ label: `${o.run === current ? '$(check) ' : ''}${o.label}`, run: o.run })),
                            { title: 'Run of the ANTHROPIC/LLM subpanel', placeHolder: `Current: ${current}` },
                        );
                        if (!picked) { break; }
                        await this._setChatRun(section, picked.run);
                        this._sendChatRuns();
                        if (section === 'anthropic') { this._sendChatSession(); }
                        this.postChatAspects();
                        break;
                    }
                    // The role dropdown and the guideline buttons (gsel6).
                    case 'getChatAspects':
                        this.postChatAspects();
                        break;
                    case 'openRoleEditor': {
                        const role = this._chatRole();
                        await vscode.commands.executeCommand('tomAi.editor.roles', role ? { role } : undefined);
                        break;
                    }
                    case 'aspectChoose':
                    case 'aspectEditSections':
                        // Writes the level, then refreshes every view showing it (this panel included).
                        await handleAspectPickerMessage(message);
                        break;
                    case 'pickAnthropicSession': {
                        const quest = WsPaths.getWorkspaceQuestId();
                        const picked = await pickAgentSdkSession({
                            questId: quest,
                            current: this._chatSessionChoice(),
                            runDefaultLabel: runDefaultLabel(this._runDefaultSession()),
                            title: 'Anthropic chat session',
                            defaultLabel: `The panel's own session (${ANTHROPIC_CHAT_SESSION_KEY})`,
                        });
                        if (picked !== undefined) {
                            await setChatSessionFor(this._context.workspaceState, quest, picked);
                        }
                        // A picked session with a profile preselects it in the panel's profile select;
                        // the panel's choice still wins on send (item -> session -> default).
                        this._sendChatSession(picked !== undefined);
                        break;
                    }
                    case 'approvalUiReady':
                        this._approvalUiReady = true;
                        this._approvals.ready();
                        this._postPlanMode();
                        this._postPlanProposals();
                        this._postAssistOverlay();
                        break;
                    case 'assistCancel':
                        // The Grill me / Explain overlay's Cancel (a failed run's: Dismiss), vscimpb65.
                        assistProgress.cancel(String(message.id || ''));
                        break;
                    case 'leavePlanMode':
                        // The user leaves plan mode with the badge (CC-27).
                        leavePlanModeByUser(this._chatRun('anthropic'));
                        break;
                    case 'planDecision': {
                        const pending = this._planProposals.get(String(message.id || ''));
                        if (pending) {
                            const feedback = typeof message.feedback === 'string' && message.feedback.trim() ? message.feedback.trim() : undefined;
                            pending.resolve({ accepted: !!message.accepted, ...(feedback ? { feedback } : {}) });
                        }
                        break;
                    }
                    case 'anthropicToolApprovalResponse':
                        AnthropicHandler.instance.handleApprovalResponse(
                            String(message.toolId || ''),
                            !!message.approved,
                            !!message.approveAll,
                        );
                        break;
                    case 'anthropicProfileSelected':
                        // Mirror the webview's active Anthropic profile so the
                        // scripting-API bridge can resolve the same profile's
                        // tool set (tools.getJsonVce) without a round-trip.
                        await this._context.workspaceState.update(
                            ACTIVE_ANTHROPIC_PROFILE_KEY,
                            resolveRunDefaultChoice(String(message.profileId || ''), this._runSettings(this._chatRun('anthropic')).defaultAnthropicProfileId),
                        );
                        break;
                    case 'getProfiles':
                        this._sendProfiles();
                        // Fire-and-forget: models arrive asynchronously via postMessage
                        void this._sendAnthropicModels();
                        break;
                    case 'getReusablePrompts':
                        this._sendReusablePrompts();
                        break;
                    case 'sendReusablePrompt':
                        await this._sendReusablePrompt(message.reusableId, message.section, {
                            profile: message.profile,
                            model: message.model,
                            config: message.config,
                            userMessageTemplate: message.userMessageTemplate,
                        });
                        break;
                    case 'editAnthropicProfile':
                        await this._handleEditProfile('anthropic', message.name || '');
                        break;
                    case 'editAnthropicUserMessage':
                        await this._handleEditAnthropicUserMessage(message.name || '');
                        break;
                    case 'loadReusablePromptContent':
                        this._loadReusablePromptContent(message.reusableId);
                        break;
                    case 'openReusablePromptInEditor':
                        this._openReusablePromptInEditor(message.reusableId);
                        break;
                    case 'openReusablePromptInOverlay':
                        await this._openReusablePromptInOverlay(message.reusableId);
                        break;
                    case 'openReusablePromptInExternalApp':
                        await this._openReusablePromptInExternalApp(message.reusableId);
                        break;
                    case 'saveReusablePrompt':
                        await this._saveReusablePrompt(message.text);
                        break;
                    case 'openPromptPanelEditor':
                        await this._openPromptPanelEditor(message.section, message.draft || {});
                        break;
                    case 'showMessage':
                        vscode.window.showInformationMessage(message.message);
                        break;
                    case 'addProfile':
                        await this._handleAddProfile(message.section);
                        break;
                    case 'editProfile':
                        await this._handleEditProfile(message.section, message.name);
                        break;
                    case 'deleteProfile':
                        await this._handleDeleteProfile(message.section, message.name);
                        break;
                    case 'preview':
                        await this._handlePreview(message.section, message.text);
                        break;
                    // The Extension Tools overlay: an entry of the catalogue by id (the webview never names a command).
                    case 'openExtensionTool':
                        if (!await openExtensionTool(String(message.toolId ?? ''), (command, ...args) => vscode.commands.executeCommand(command, ...args))) {
                            vscode.window.showWarningMessage(`Extension Tools: no such entry "${String(message.toolId ?? '')}"`);
                        }
                        break;
                    case 'addToQueue':
                        if (this._queueAddGuard.isDuplicate({
                            text: String(message.text ?? ''),
                            transport: 'anthropic',
                            profile: message.anthropicProfileId,
                            template: message.template,
                        })) {
                            vscode.window.setStatusBarMessage('$(info) Already queued: an identical prompt was queued within 3 s', 4000);
                            break;
                        }
                        await this._handleAddToQueue(
                            message.text,
                            message.template,
                            message.repeatCount,
                            {
                                anthropicProfileId: message.anthropicProfileId,
                                anthropicConfigId: message.anthropicConfigId,
                                usePanelTarget: message.usePanelTarget === true,
                                next: message.next === true,
                                top: message.top === true && message.next !== true,
                                staged: message.initialStatus === 'staged',
                            },
                            { section: typeof message.section === 'string' ? message.section : undefined, slot: typeof message.slot === 'number' ? message.slot : undefined },
                        );
                        break;
                    case 'addControlItem':
                        // The control-item button of a queue group (pefix11): the queue editor's + Control item flow, into
                        // the lane that group queues into.
                        await this._handleAddControlItem(message.usePanelTarget === true);
                        break;
                    case 'openQueueEditor':
                        await vscode.commands.executeCommand('tomAi.editor.promptQueue');
                        break;
                    case 'openQaEditor':
                        // The status bar's Q and A button (pefix10): the Q and A editor (qaPanel-handler.ts).
                        await vscode.commands.executeCommand('tomAi.showQuestionsAndAnswers');
                        break;
                    case 'revealQuestFolder': {
                        // The status bar's first button: the quest folder in the Explorer side bar.
                        const quest = this._getActiveQuestId();
                        const folder = quest ? WsPaths.ai('quests', quest) : undefined;
                        if (!quest || !folder || !fs.existsSync(folder)) {
                            void vscode.window.showWarningMessage(quest ? `The quest folder of ${quest} is not there: _ai/quests/${quest}` : 'No quest is open in this window.');
                            break;
                        }
                        await vscode.commands.executeCommand('workbench.view.explorer');
                        await vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(folder));
                        break;
                    }
                    case 'openChatVariablesEditor':
                        await vscode.commands.executeCommand('tomAi.editor.chatVariables');
                        break;
                    case 'openProcessEditor':
                        await vscode.commands.executeCommand('tomAi.editor.process');
                        break;
                    case 'openStatusPage':
                        await vscode.commands.executeCommand('tomAi.statusPage');
                        break;
                    case 'openConfigurationEditor':
                        await vscode.commands.executeCommand('tomAi.configurationEditor');
                        break;
                    case 'rebuildHistoryAndMemory': {
                        // One run: the quest's history from what it does not cover yet (the
                        // consolidated trail, the todo archive) and memory candidates from the
                        // new turns. Progress shows on the panel's status line.
                        const handler = (await import('./anthropic-handler.js')).AnthropicHandler.instance;
                        void handler.rebuildQuestHistoryAndMemory()
                            .catch(() => undefined)
                            .finally(() => { void this._view?.webview.postMessage({ type: 'historyRebuildDone' }); });
                        vscode.window.showInformationMessage('Rebuilding the quest history and memory from the trail and the todo archive, in chunks…');
                        break;
                    }
                    case 'rebuildHistoryFromScratch': {
                        // The button's secondary action (Shift+click, right-click): asked first, then the
                        // derived history and its watermark are deleted and every host's trail and the
                        // whole todo archive are folded again.
                        const choice = await vscode.window.showWarningMessage(
                            'Rebuild the quest history from scratch?',
                            { modal: true, detail: 'This deletes the quest\'s derived history on this host (history/compacted_history.md, history.json, history.md and history.watermark.json) and builds it again from every host\'s trail and the whole todo archive, extracting memory candidates from every turn. It takes a compaction call per chunk.' },
                            REBUILD_FROM_SCRATCH_CHOICE,
                        );
                        if (choice !== REBUILD_FROM_SCRATCH_CHOICE) {
                            void this._view?.webview.postMessage({ type: 'historyRebuildDone' });
                            break;
                        }
                        const handler = (await import('./anthropic-handler.js')).AnthropicHandler.instance;
                        void handler.rebuildQuestHistoryAndMemory(undefined, { fromScratch: true })
                            .catch(() => undefined)
                            .finally(() => { void this._view?.webview.postMessage({ type: 'historyRebuildDone' }); });
                        vscode.window.showInformationMessage('Rebuilding the quest history and memory from scratch, in chunks…');
                        break;
                    }
                    case 'promoteMemory':
                        // The Promote memory prompt, queued in the panel's run and session as Save to Queue
                        // with the panel's target does: staged or pending as the subpanel's queue mode says.
                        await this._handleAddToQueue(this._promoteMemoryPrompt(), '', undefined, {
                            anthropicProfileId: typeof message.anthropicProfileId === 'string' ? message.anthropicProfileId : undefined,
                            usePanelTarget: true,
                            staged: message.initialStatus === 'staged',
                        });
                        break;
                    case 'heartbeatNow': {
                        // The quest keeper's heartbeat now (02_cex6): queued in the quest-keeper lane, also when nothing is new.
                        const { heartbeatNow } = await import('../services/questKeeperHeartbeatLive.js');
                        const outcome = await heartbeatNow();
                        void vscode.window.showInformationMessage(!outcome
                            ? 'The quest keeper\'s heartbeat runs only in a quest\'s window.'
                            : outcome === 'queued' ? 'Heartbeat queued in the quest-keeper lane.' : `Heartbeat: ${outcome}.`);
                        break;
                    }
                    case 'openQuestHistoryInMdBrowser':
                        // Routes through the same helper as the legacy
                        // "Open Session History" entry point — both end
                        // up at `_ai/quests/<quest>/history/history.md`
                        // in a fresh MD Browser panel.
                        await this._openSessionHistoryMarkdown();
                        break;
                    case 'openQuestMemoryInMdBrowser':
                        await this._openMemoryMarkdown();
                        break;
                    case 'saveDrafts':
                        await this._saveDrafts(message.drafts);
                        break;
                    case 'loadDrafts':
                        await this._loadDrafts();
                        break;
                    // Send, Send reusable prompt, the queue buttons with the panel's target and its control item ask
                    // where they go first (utils/chatTargetFlow.ts); the message then runs as it came.
                    case 'chatTargetFlow': {
                        const then = message.then;
                        const flow = then && typeof then.type === 'string' ? CHAT_TARGET_FLOWS[then.type] : undefined;
                        if (!flow) { break; }
                        if (await this._pickChatTarget(flow, chatTargetActionName(then))) {
                            await handleMessage(then);
                        } else if (then.type === 'sendAnthropic' || then.type === 'sendReusablePrompt') {
                            // The webview set itself to "sending": tell it nothing was sent.
                            void this._view?.webview.postMessage({ type: 'anthropicNotSent', message: 'Not sent: the target picker was closed.' });
                        }
                        break;
                    }
                }
        };
        webviewView.webview.onDidReceiveMessage(handleMessage, undefined, this._context.subscriptions);
    }

    /**
     * The target picker flow of the ANTHROPIC/LLM subpanel (utils/chatTargetFlow.ts): 1. the last choice or a run,
     * 2. the role (the run's default role or a role), 3. the session in that run (its default, another or a new one).
     * The `run` flow (the control item) asks step 1 only. What is picked becomes the panel's target (its run, role and
     * session), which the message then runs with. Escape at any step: false, nothing changed.
     */
    private async _pickChatTarget(flow: ChatTargetFlow, action: string): Promise<boolean> {
        const quest = WsPaths.getWorkspaceQuestId();
        const { runs, windowRun, subjects } = this._questRuns();
        const current = this._chatRun('anthropic');
        const defaultRoleOf = (run: string): string => {
            try {
                const queue = (require('../managers/promptQueueManager.js') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance;
                return (queue?.runQueueSettings(run) as { defaultRole?: string } | undefined)?.defaultRole ?? '';
            } catch { return ''; }
        };
        const step1 = await vscode.window.showQuickPick(
            chatTargetRunOptions({ session: this._panelSession(), run: current, role: this._chatRole(), runDefaultRole: defaultRoleOf(current) }, chatRunOptions(runs, windowRun, subjects), flow),
            { title: chatTargetStepTitle(action, 1), placeHolder: 'Last choice, or the run', matchOnDescription: true },
        );
        if (!step1) { return false; }
        if (step1.value === LAST_CHOICE) { return true; }
        const run = effectiveChatRun(step1.value, runs);
        if (flow === 'run') {
            if (run !== current) { await this._setChatRun('anthropic', run); }
            this._sendChatRuns();
            this._sendChatSession(true);
            this.postChatAspects();
            return true;
        }
        let roles: string[] = [];
        try { roles = listRoleNames(WsPaths.ai('roles')); } catch { roles = []; }
        const step2 = await vscode.window.showQuickPick(
            chatTargetRoleOptions(roles, this._chatRole(), defaultRoleOf(run)),
            { title: chatTargetStepTitle(action, 2, run), placeHolder: 'The role it runs as' },
        );
        if (!step2) { return false; }
        try { ensureRunDefaultSession(sessionsFolder(quest), run); } catch { /* made by the first send */ }
        const session = await pickAgentSdkSession({
            questId: quest,
            current: run === current ? this._chatSessionChoice() : RUN_DEFAULT_CHOICE,
            run,
            runDefaultLabel: runDefaultLabel(runQueueSession(this._runSettings(run).defaultAgentSdkSession, run)),
            title: chatTargetStepTitle(action, 3, run),
            defaultLabel: `The panel's own session (${ANTHROPIC_CHAT_SESSION_KEY})`,
        });
        if (session === undefined) { return false; }
        if (run !== current) { await this._setChatRun('anthropic', run); }
        await setChatSessionFor(this._context.workspaceState, quest, session);
        await this._context.workspaceState.update(chatRoleKey(quest), step2.value || undefined);
        this._sendChatRuns();
        this._sendChatSession(true);
        this.postChatAspects();
        return true;
    }

    /**
     * Detect whether the host `claude` CLI (used by the Agent SDK transport
     * per spec §18.6) is installed and reachable. Cached at module scope
     * after first resolution so we don't spawn a subprocess on every panel
     * event. Returns `null` while the probe is in flight, `true`/`false`
     * after.
     */
    private static claudeCliOk: boolean | null = null;
    private static _claudeCliProbe: Promise<boolean> | undefined;
    /**
     * Whether the Agent SDK transport can run here: the Anthropic provider's
     * Agent SDK and its Claude CLI for this platform are installed (Provider
     * SDKs page). The 🤖 dot shows it.
     */
    private static async probeClaudeCli(): Promise<boolean> {
        if (!ChatPanelViewProvider._claudeCliProbe) {
            ChatPanelViewProvider._claudeCliProbe = (async () => {
                const ok = agentSdkAvailable() && locateAgentSdkCli() !== null;
                ChatPanelViewProvider.claudeCliOk = ok;
                return ok;
            })();
        }
        return ChatPanelViewProvider._claudeCliProbe;
    }
    /** Re-run the Agent SDK probe on next access (e.g. after config save). */
    static resetClaudeCliProbe(): void {
        ChatPanelViewProvider.claudeCliOk = null;
        ChatPanelViewProvider._claudeCliProbe = undefined;
    }

    /** The session the panel sends in: the one chosen for the quest, else `chat`. */
    private _chatSessionKey(): string {
        const choice = this._chatSessionChoice();
        return isRunDefaultChoice(choice) ? this._runDefaultSession() : canonicalSessionName(choice);
    }

    /** The panel's session choice as stored: a session name, or "Run default" ({@link RUN_DEFAULT_CHOICE}). */
    private _chatSessionChoice(): string {
        return chatSessionFor(this._context.workspaceState, WsPaths.getWorkspaceQuestId(), ANTHROPIC_CHAT_SESSION_KEY);
    }

    /** The default session of the ANTHROPIC/LLM subpanel's run (its queue settings), now. */
    private _runDefaultSession(): string {
        const run = this._chatRun('anthropic');
        return runQueueSession(this._runSettings(run).defaultAgentSdkSession, run);
    }

    /** A run's queue settings (its defaults); none without a prompt queue. */
    private _runSettings(run: string): { defaultTransport?: 'anthropic'; defaultAnthropicProfileId?: string; defaultAnthropicConfigId?: string; defaultAgentSdkSession?: string; defaultMessageTemplateId?: string } {
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const queue = (require('../managers/promptQueueManager.js') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance;
            return queue ? queue.runQueueSettings(run) : {};
        } catch { return {}; }
    }

    /** What "Run default" stands for in each subpanel (its run's profile, template, session), for the pickers' labels. */
    private _chatRunDefaults(): Record<string, { profile: string; template: string; session?: string }> {
        return Object.fromEntries(CHAT_RUN_SECTIONS.map((section) => {
            const s = this._runSettings(this._chatRun(section));
            return [section, {
                profile: s.defaultAnthropicProfileId ?? '',
                template: s.defaultMessageTemplateId ?? '',
                ...(section === 'anthropic' ? { session: this._runDefaultSession() } : {}),
            }];
        }));
    }

    // ----- the run pickers (vscimpb48, src/utils/chatPanelRuns.ts) ---------------

    /** The quest's runs and the window's run (the PROCESS view's); `default` alone without a process store. */
    private _questRuns(): { runs: string[]; windowRun: string; subjects: Record<string, string> } {
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const store = (require('../managers/processStateStore.js') as typeof import('../managers/processStateStore')).ProcessStateStore.instance;
            if (store) {
                const list = store.runs();
                // What each run works on (its process-subject chat variable): the Run selects name it.
                const subjects = Object.fromEntries(list.filter((r) => r.subject).map((r) => [r.run, r.subject as string]));
                return { runs: list.map((r) => r.run), windowRun: store.currentRun, subjects };
            }
        } catch { /* no process store */ }
        return { runs: [DEFAULT_RUN], windowRun: DEFAULT_RUN, subjects: {} };
    }

    /** The run a subpanel is on: its pick while the quest has it, else `default` (the pick is then forgotten). */
    private _chatRun(section: ChatRunSection): string {
        const key = chatRunKey(WsPaths.getWorkspaceQuestId(), section);
        const stored = this._context.workspaceState.get<string>(key);
        const run = effectiveChatRun(stored, this._questRuns().runs);
        if (stored && stored !== run) { void this._context.workspaceState.update(key, undefined); }
        return run;
    }

    private async _setChatRun(section: ChatRunSection, run: string): Promise<void> {
        const quest = WsPaths.getWorkspaceQuestId();
        const name = effectiveChatRun(run, this._questRuns().runs);
        await this._context.workspaceState.update(chatRunKey(quest, section), name === DEFAULT_RUN ? undefined : name);
        // A run switch selects "Run default": the run's default session (default@<run> unless its queue settings
        // name another), created when missing (vscimpb151). The session picker stays free afterwards.
        if (section === 'anthropic') {
            try { ensureRunDefaultSession(sessionsFolder(quest), name); } catch { /* made by the first send */ }
            await setChatSessionFor(this._context.workspaceState, quest, RUN_DEFAULT_CHOICE);
        }
    }

    /**
     * The chat send slot (sendToChatState) the panel's own running send holds: its session, or for a
     * Fresh send its own key. Unset while the panel sends nothing.
     */
    private _panelSendSlot: string | undefined;

    /**
     * Whether the panel is busy: its own send still runs (wherever it went), or a chat send runs in
     * the panel's session. A chat send in another session does not make it busy.
     */
    private _panelBusy(): boolean {
        return this._panelSendSlot !== undefined || isAnthropicSendInFlight(this._panelSession());
    }

    /** The session the ANTHROPIC/LLM subpanel sends in: its picked session in its run (`<session>@<run>`). */
    private _panelSession(): string {
        return chatRunSession(this._chatSessionKey(), this._chatRun('anthropic'));
    }

    /**
     * The process position a subpanel's send runs as: its run's, when that is
     * not the window's run (then its chat variables, process variables and
     * context are the run's); none when it is.
     */
    private _chatRunContext(section: ChatRunSection): ProcessRun | undefined {
        const run = this._chatRun(section);
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const store = (require('../managers/processStateStore.js') as typeof import('../managers/processStateStore')).ProcessStateStore.instance;
            if (!store || !needsRunContext(run, store.currentRun)) { return undefined; }
            const read = store.withRun(run, () => ({ state: store.state, todo: store.currentTodoProcess }));
            if (!('state' in read)) { return undefined; }
            return { quest: store.activeQuest, ...(read.todo ? { todoId: read.todo.todoId, process: read.todo.process, ...(read.todo.owner ? { owner: read.todo.owner } : {}) } : {}), state: read.state, ...(run !== DEFAULT_RUN ? { run } : {}) };
        } catch {
            return undefined;
        }
    }

    /** The ANTHROPIC/LLM subpanel's role (its role dropdown, gsel6): `''` is *Run default*; a deleted role is forgotten. */
    private _chatRole(): string {
        const key = chatRoleKey(WsPaths.getWorkspaceQuestId());
        const stored = this._context.workspaceState.get<string>(key);
        let roles: string[] = [];
        try { roles = listRoleNames(WsPaths.ai('roles')); } catch { roles = []; }
        const role = effectiveChatRole(stored, roles);
        if (stored && stored !== role) { void this._context.workspaceState.update(key, undefined); }
        return role;
    }

    /**
     * Tell the webview what its role dropdown and guideline buttons show
     * (gsel6): the roles, the panel's role, the picker state (catalogue,
     * quest default, window, the roles' levels), each subpanel's run choices
     * and its sticky choices (the item level of its sends).
     */
    postChatAspects(): void {
        if (!this._view) { return; }
        let roles: string[] = [];
        try { roles = listRoleNames(WsPaths.ai('roles')); } catch { roles = []; }
        let aspects: unknown;
        try { aspects = aspectPickerState(); } catch { aspects = undefined; }
        const panels = Object.fromEntries(CHAT_RUN_SECTIONS.map((section) => {
            const levels = chatSendAspectChoices(section, this._chatRun(section));
            return [section, { run: levels.run ?? {}, item: levels.item ?? {} }];
        }));
        void this._view.webview.postMessage({ type: 'chatAspects', roles, role: this._chatRole(), aspects, panels });
    }

    /** Tell the webview the runs each subpanel can pick and the one it is on. */
    private _sendChatRuns(): void {
        const { runs, windowRun, subjects } = this._questRuns();
        void this._view?.webview.postMessage({
            type: 'chatRuns',
            options: chatRunOptions(runs, windowRun, subjects),
            windowRun,
            selected: Object.fromEntries(CHAT_RUN_SECTIONS.map((section) => [section, this._chatRun(section)])),
            runDefaults: this._chatRunDefaults(),
            // The Now / when-reached toggle is shown while the panel's run's chat-prompt work type is a process (09_cex9).
            chatProcess: this._chatProcessOfRun() ?? null,
        });
    }

    /** The panel's run's chat-prompt process, if its work type is one (09_cex9). */
    private _chatProcessOfRun(): { process: string; source: string } | undefined {
        try {
            return (require('../managers/promptQueueManager.js') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance?.chatPromptProcess(this._chatRun('anthropic'));
        } catch { return undefined; }
    }

    /**
     * Where a prompt of this panel comes from (09_cex9, utils/promptOrigin.ts): the panel's run and session, profile,
     * template, role and sticky guideline choices, with the mode and the queue place of the button used.
     */
    private _promptOrigin(mode: PromptOriginMode, place: PromptOriginPlace | undefined, extra: { profileId?: string; template?: string; panelTarget?: boolean; session?: string; baseSession?: string } = {}): PromptOrigin {
        const panelTarget = extra.panelTarget !== false;
        const run = panelTarget ? this._chatRun('anthropic') : DEFAULT_RUN;
        const session = extra.session ?? (panelTarget && !isRunDefaultChoice(this._chatSessionChoice()) ? runSessionName(this._chatSessionKey(), run) : undefined);
        const fields = panelTarget ? chatQueueItemFields(this._chatRole(), chatPanelChoices('anthropic')) : {};
        return {
            run, mode,
            ...(session ? { session } : {}),
            ...(extra.baseSession ? { baseSession: extra.baseSession, fresh: true } : {}),
            ...(extra.profileId && !isRunDefaultChoice(extra.profileId) ? { profile: extra.profileId } : {}),
            ...(extra.template && !isRunDefaultChoice(extra.template) && extra.template !== '__none__' ? { template: extra.template } : {}),
            ...(fields.role ? { role: fields.role } : {}),
            ...(fields.guidelines && Object.keys(fields.guidelines).length ? { guidelines: fields.guidelines } : {}),
            ...(place ? { place } : {}),
        };
    }

    private _runsListener?: { dispose(): void };
    private _summaryListener?: { dispose(): void };

    /** The Run selects follow a run's subject (what it works on) while the view lives. */
    private _watchContextSummary(view: vscode.WebviewView): void {
        try {
            this._summaryListener?.dispose();
            this._summaryListener = ChatVariablesStore.instance.onDidChange((e) => {
                // A run named what it works on: the Run selects show it.
                if (this._view === view && e.key === PROCESS_SUBJECT_VARIABLE) { this._sendChatRuns(); }
            });
            view.onDidDispose(() => { this._summaryListener?.dispose(); this._summaryListener = undefined; });
        } catch { /* the store is not initialised */ }
    }

    /** Follow the runs: a run created, deleted or selected in the PROCESS view updates the pickers (a deleted one falls back). */
    private _watchRuns(view: vscode.WebviewView): void {
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const processes = (require('../managers/processStateStore.js') as typeof import('../managers/processStateStore')).ProcessStateStore;
            void processes.ready.then((store) => {
                if (this._view !== view) { return; }
                this._runsListener?.dispose();
                let last = '';
                this._runsListener = store.onDidChange(() => {
                    const now = JSON.stringify(this._questRuns());
                    if (now === last) { return; }
                    last = now;
                    this._sendChatRuns();
                    this._sendChatSession();
                });
                view.onDidDispose(() => { this._runsListener?.dispose(); this._runsListener = undefined; });
                this._sendChatRuns();
            });
        } catch { /* no process store */ }
        // A run's defaults changed (its queue settings): the "Run default" labels and the panel's session follow.
        try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const queue = (require('../managers/promptQueueManager.js') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance;
            let lastDefaults = JSON.stringify(this._chatRunDefaults());
            const sub = queue.onDidChange(() => {
                if (this._view !== view) { return; }
                const now = JSON.stringify(this._chatRunDefaults());
                if (now === lastDefaults) { return; }
                lastDefaults = now;
                this._sendChatRuns();
                this._sendChatSession();
            });
            view.onDidDispose(() => sub.dispose());
        } catch { /* no prompt queue */ }
    }

    /** The panel's session file, if it has one. */
    private _chatSessionRecord(): SessionRecord | undefined {
        try {
            return readSession(sessionsFolder(WsPaths.getWorkspaceQuestId()), this._panelSession());
        } catch {
            return undefined;
        }
    }

    /**
     * Tell the webview which session the panel sends in, as its button reads
     * (name, base, lifetime, model). `preselectProfile`: the session was just
     * picked, so its profile (if any) becomes the panel's selected profile.
     */
    private _sendChatSession(preselectProfile = false): void {
        const name = this._panelSession();
        const record = this._chatSessionRecord();
        const shown = sessionLabel(name, record);
        const runDefault = isRunDefaultChoice(this._chatSessionChoice());
        const label = runDefault ? `Run default (${shown.label})` : shown.label;
        const tooltip = runDefault ? `Run default: the run's default session, now ${shown.tooltip}` : shown.tooltip;
        void this._view?.webview.postMessage({
            type: 'anthropicSession',
            name,
            label,
            tooltip,
            ...(preselectProfile && record?.profileId ? { profileId: record.profileId } : {}),
        });
    }

    private _sendProfiles(): void {
        this._sendChatSession();
        this._sendChatRuns();
        const config = loadSendToChatConfig();
        // A profile on the direct API whose key variable is not in this VS Code's
        // environment is marked in its label: every send through it would fail.
        const anthropicProfileEntries = profileKeyStates(config?.anthropic, process.env)
            .map((p) => ({ ...p, name: p.name + (p.noApiKey ? NO_API_KEY_LABEL : '') }));
        const anthropicProfiles = anthropicProfileEntries.map((p) => p.id);
        const anthropicConfigurations = Array.isArray(config?.anthropic?.configurations)
            ? config!.anthropic!.configurations!
                .filter((c: any) => c && typeof c.id === 'string')
                .map((c: any) => ({
                    id: c.id,
                    name: c.name || c.id,
                    isDefault: c.isDefault === true,
                    model: typeof c.model === 'string' ? c.model : '',
                    // Spec §4.12 — needed by the webview to decide when
                    // to show the VS Code LM model dropdown row.
                    transport: typeof c.transport === 'string' ? c.transport : 'direct',
                }))
            : [];
        // Spec §4.3 — the Anthropic profile's configurationId may also
        // point at a Local LLM configuration. Surface those to the
        // webview (with transport='localLlm' so the status-line +
        // VS Code LM dropdown logic can tell them apart) so things like
        // buildAnthropicStatusLine() show the correct model for
        // Local-LLM-backed profiles.
        const localLlmConfigsForAnthropicPanel = Array.isArray((config as { localLlm?: { configurations?: Array<{ id?: string; name?: string; model?: string }> } })?.localLlm?.configurations)
            ? (config as { localLlm: { configurations: Array<{ id?: string; name?: string; model?: string }> } }).localLlm.configurations
                .filter((c) => c && typeof c.id === 'string')
                .map((c) => ({
                    id: c.id as string,
                    name: c.name || (c.id as string),
                    isDefault: false,
                    model: typeof c.model === 'string' ? c.model : '',
                    transport: 'localLlm' as const,
                }))
            : [];
        // Concatenate so the webview sees a single merged list. The
        // status-line + VS Code LM dropdown check the `transport` field
        // to decide behaviour per entry.
        anthropicConfigurations.push(...localLlmConfigsForAnthropicPanel);
        const anthropicUserMessageTemplates = Array.isArray(config?.anthropic?.userMessageTemplates)
            ? config!.anthropic!.userMessageTemplates!
                .filter((t: any) => t && typeof t.id === 'string')
                .map((t: any) => t.id)
            : [];
        const envVar = directApiKeyEnvVar(config?.anthropic);
        const anthropicApiKeyOk = !!process.env[envVar];
        // Spec §18.6: the 🤖 dot appears only when at least one
        // configuration opts into the Agent SDK transport. Configs are
        // typed loosely here since the schema is validated elsewhere.
        const anyAgentSdkConfig = Array.isArray(config?.anthropic?.configurations) &&
            config!.anthropic!.configurations!.some((c) => c?.transport === 'agentSdk');
        const claudeCliOk = ChatPanelViewProvider.claudeCliOk;
        if (anyAgentSdkConfig) {
            // Fire the probe; when it resolves we emit a typed status
            // message so the webview can toggle the dot without waiting
            // for the next _sendProfiles() call.
            void ChatPanelViewProvider.probeClaudeCli().then((ok) => {
                this._view?.webview.postMessage({ type: 'anthropicClaudeCliStatus', ok, visible: true });
            });
        }
        this._view?.webview.postMessage({
            type: 'profiles',
            anthropic: anthropicProfiles,
            anthropicConfigurations,
            anthropicProfileEntries,
            anthropicUserMessageTemplates,
            anthropicApiKeyOk,
            claudeCliOk,
            claudeCliVisible: anyAgentSdkConfig,
        });
        // §11.4: dedicated anthropicProfiles message for downstream consumers
        // that subscribe to the typed Anthropic message stream.
        this._view?.webview.postMessage({
            type: 'anthropicProfiles',
            profiles: anthropicProfiles.map((id) => ({ id })),
            configurations: anthropicConfigurations.map((c) => ({ id: c.id, name: c.name })),
        });
    }

    private _getActiveQuestId(): string {
        try {
            return ChatVariablesStore.instance.quest.trim();
        } catch {
            // Store not yet initialised (activation order edge case).
            return '';
        }
    }

    /**
     * A reusable prompt of the active quest by its id, the file name
     * (`_ai/quests/<quest>/prompt/<name>.prompt.md`, utils/questPrompts.ts).
     */
    private _parseReusablePromptId(reusableId: string): { filePath: string; fileName: string } | null {
        const folder = activeQuestPromptFolder();
        const filePath = folder ? questPromptFilePath(folder.dir, reusableId) : null;
        return filePath ? { filePath, fileName: reusableId } : null;
    }

    /** The active quest's prompt files, in the Reusable Prompt Editor's order, to the webview. */
    private _sendReusablePrompts(): void {
        const folder = activeQuestPromptFolder();
        void this._view?.webview.postMessage({
            type: 'reusablePrompts',
            quest: folder?.questId ?? '',
            files: folder ? inStoredOrder(questPromptsListKey(folder.questId), listQuestPromptFiles(folder.dir), (f) => f.id) : [],
        });
    }

    private _loadReusablePromptContent(reusableId: string): void {
        const parsed = this._parseReusablePromptId(reusableId);
        if (!parsed || !fs.existsSync(parsed.filePath)) {
            this._view?.webview.postMessage({ type: 'reusablePromptContent', reusableId, content: '' });
            return;
        }
        const content = fs.readFileSync(parsed.filePath, 'utf-8');
        this._view?.webview.postMessage({ type: 'reusablePromptContent', reusableId, content });
    }

    private async _sendReusablePrompt(
        reusableId: string,
        section?: string,
        anthropicState?: { profile?: string; model?: string; config?: string; userMessageTemplate?: string },
    ): Promise<void> {
        const parsed = this._parseReusablePromptId(reusableId);
        if (!parsed || !fs.existsSync(parsed.filePath)) {
            vscode.window.showWarningMessage('Reusable prompt file not found.');
            return;
        }
        const content = fs.readFileSync(parsed.filePath, 'utf-8');
        if (!content.trim()) {
            vscode.window.showWarningMessage('Reusable prompt is empty.');
            return;
        }
        // Route by originating section so the Send icon behaves like typing
        // the reusable prompt into the section's textarea and clicking Send.
        await chatProviders.get(section ?? 'anthropic')?.sendReusablePrompt?.(content, anthropicState as Record<string, unknown>);
    }

    private _openReusablePromptInEditor(reusableId: string): void {
        const parsed = this._parseReusablePromptId(reusableId);
        if (!parsed || !fs.existsSync(parsed.filePath)) {
            vscode.window.showWarningMessage('Reusable prompt file not found.');
            return;
        }
        openReusablePromptEditor(this._context, { fileId: parsed.fileName });
    }

    private async _openReusablePromptInOverlay(reusableId: string): Promise<void> {
        const parsed = this._parseReusablePromptId(reusableId);
        if (!parsed || !fs.existsSync(parsed.filePath)) {
            vscode.window.showWarningMessage('Reusable prompt file not found.');
            return;
        }
        const content = fs.readFileSync(parsed.filePath, 'utf-8');
        await showMarkdownHtmlPreview(this._context, {
            title: parsed.fileName,
            markdown: content,
            meta: parsed.filePath,
        });
    }

    private async _openReusablePromptInExternalApp(reusableId: string): Promise<void> {
        const parsed = this._parseReusablePromptId(reusableId);
        if (!parsed || !fs.existsSync(parsed.filePath)) {
            vscode.window.showWarningMessage('Reusable prompt file not found.');
            return;
        }
        const opened = await openInExternalApplication(parsed.filePath);
        if (!opened) {
            vscode.window.showWarningMessage('No external application configured for this file type.');
        }
    }

    /** Save the tab's text as a prompt of the active quest (its `prompt/` folder is created on demand). */
    private async _saveReusablePrompt(text: string): Promise<void> {
        if (!text || !text.trim()) {
            vscode.window.showWarningMessage('Current tab text is empty; nothing to save.');
            return;
        }

        const folder = activeQuestPromptFolder();
        if (!folder) {
            vscode.window.showWarningMessage(NO_QUEST_PROMPTS_MESSAGE);
            return;
        }

        const fileBase = await vscode.window.showInputBox({
            prompt: 'Enter filename (without .prompt.md)',
            placeHolder: 'documentation_update',
        });
        if (!fileBase) {
            return;
        }

        const fileName = questPromptFileName(fileBase);
        if (!fileName) {
            vscode.window.showWarningMessage(`"${fileBase}" is no file name (no folder part).`);
            return;
        }

        const filePath = questPromptFilePath(folder.dir, fileName);
        if (filePath && fs.existsSync(filePath)) {
            const overwrite = await vscode.window.showWarningMessage(
                `Prompt "${fileName}" already exists. Overwrite?`,
                { modal: true },
                'Overwrite'
            );
            if (overwrite !== 'Overwrite') {
                return;
            }
        }

        const written = writeQuestPrompt(folder.dir, fileName, text, true);
        if (!written.ok) {
            vscode.window.showWarningMessage(written.error);
            return;
        }
        vscode.window.showInformationMessage(`Saved reusable prompt: ${fileName}`);
        this._sendReusablePrompts();
    }

    /** The double-click guard (src/utils/duplicateSubmitGuard.ts): queue adds and sends, each its own. */
    private readonly _queueAddGuard = new DuplicateSubmitGuard();
    private readonly _sendGuard = new DuplicateSubmitGuard();

    /** Whether a send repeats one accepted within 3 s; a repeat is ignored with a status-bar note. */
    private _isDuplicateSend(fields: SubmissionFields): boolean {
        if (!this._sendGuard.isDuplicate(fields)) { return false; }
        vscode.window.setStatusBarMessage('$(info) Already sent: an identical send within 3 s was ignored', 4000);
        return true;
    }

    /**
     * Cancel the in-flight turn on the given section. Cancel
     * primitives vary per section (CTS, module-level interrupt,
     * conversation manager halt) so each section contributes its
     * own `cancelInFlight` hook to the chat-provider registry. A
     * section without a registered hook is a no-op.
     */
    private _handleCancel(section: string): void {
        debugLog(`[ChatPanel] cancel requested for section=${section}`, 'INFO', 'extension');
        chatProviders.get(section)?.cancelInFlight?.();
    }

    // --- Anthropic: send, model fetch, trail -------------------------------
    // Spec §11 — ANTHROPIC panel section. The handler funnels the user
    // input through AnthropicHandler.sendMessage(), which runs the full
    // tool loop (with approval gating) and returns a single answer string.

    private _anthropicApprovalListenerAttached = false;
    private _anthropicStatusListenerAttached = false;

    private _ensureAnthropicApprovalListener(): void {
        if (this._anthropicApprovalListenerAttached) {
            return;
        }
        this._anthropicApprovalListenerAttached = true;
        AnthropicHandler.instance.onApprovalNeeded((req) => this._approvals.request(req));
        AnthropicHandler.instance.onApprovalSettled((toolUseId) => this._approvals.settled(toolUseId));
    }

    /**
     * Forward handler status events ("waiting for history compaction…",
     * "Rebuild history: folding chunk 2/5…") to the webview so they
     * show up in place of the generic "Sending…" status while the
     * handler waits on background work.
     */
    private _ensureAnthropicStatusListener(): void {
        if (this._anthropicStatusListenerAttached) {
            return;
        }
        this._anthropicStatusListenerAttached = true;
        AnthropicHandler.instance.onStatusUpdate((text) => {
            this._view?.webview.postMessage({
                type: 'anthropicStatus',
                text,
            });
        });
    }

    /**
     * Mirror an Anthropic chat-panel turn into the window-status panel
     * so the sidebar's `anthropic` dot reflects this window's panel
     * activity (orange while waiting, green once the turn returns). Uses
     * the window's id, workspace and quest, so all subsystem dots land on
     * a single window card. Best-effort —
     * a status-panel failure must never break the chat send.
     */
    private _updateAnthropicWindowStatus(status: 'prompt-sent' | 'answer-received'): void {
        try {
            writeWindowState(`${vscode.env.sessionId.substring(0, 8)}_${vscode.env.machineId.substring(0, 8)}`, getWorkspaceName(), WsPaths.getWorkspaceQuestId(), 'anthropic', status);
        } catch (e) {
            debugLog(`[ChatPanel] Failed to update anthropic window status: ${e}`, 'WARN', 'windowStatus');
        }
    }

    /**
     * The panel's Send. `fresh` (the panel's Fresh box): the prompt runs in a
     * new one-prompt session based on the panel's session — it starts from
     * that conversation and changes nothing in it — which is discarded when
     * the answer is in (services/temporarySessions.ts); nothing can follow up
     * in it.
     */
    private async _handleSendAnthropic(text: string, profileId: string, modelId: string, configId: string, userMessageTemplateId?: string, slot?: number, fresh = false, chatProcess?: { process: string; origin: PromptOrigin }): Promise<void> {
        if (!text || !text.trim()) { return; }
        // Two prompts never share a conversation: a busy session (a queue item
        // or another chat send runs in it) makes the user choose — queue it
        // next or after the current item, or send it in a free session.
        // The panel's session in the panel's run (`<session>@<run>`), and that run's position while it runs.
        let targetSession = this._panelSession();
        const panelRun = this._chatRun('anthropic');
        const runContext = this._chatRunContext('anthropic');
        // A send of this panel, or a chat send in its session, still runs: the replies below must
        // not end its "sending" state.
        const panelBusy = this._panelBusy();
        // A fresh session is never busy: its base may be (it is only read).
        const busy = fresh ? { kind: 'free' as const } : await resolveBusySession({
            session: targetSession,
            send: { text, ...(profileId ? { profileId } : {}), ...(configId ? { configId } : {}), ...(userMessageTemplateId ? { template: userMessageTemplateId } : {}), run: panelRun, ...chatQueueItemFields(this._chatRole(), chatPanelChoices('anthropic')) },
            interactive: true,
        });
        if (busy.kind === 'cancelled') {
            this._view?.webview.postMessage({ type: 'anthropicNotSent', message: busy.message, ...(panelBusy ? { panelBusy } : {}) });
            return;
        }
        if (busy.kind === 'queued' || busy.kind === 'update') {
            this._view?.webview.postMessage({
                type: 'anthropicNotSent',
                message: busy.kind === 'update'
                    ? `Sent as an update to the running prompt in session ${busy.session}.`
                    : busy.how === 'next' ? `Queued to run next in session ${busy.session}.` : `Queued to run after the current item in session ${busy.session}.`,
                queued: true,
                ...(panelBusy ? { panelBusy } : {}),
                ...(slot ? { slot } : {}),
            });
            return;
        }
        if (busy.kind === 'send') { targetSession = busy.session; }
        // One chat send per session (sendToChatState): a send in another session runs on beside it.
        // A Fresh send runs in a session of its own, so it holds a slot of its own.
        const slotKey = fresh ? `${targetSession}~fresh-${Date.now()}` : targetSession;
        // Another window migrated the workspace (vscimpb142d): the panel shows the reload banner; refused anyway.
        const refusal = chatSendRefusal();
        if (refusal) {
            this._view?.webview.postMessage({ type: 'anthropicNotSent', message: `Not sent: ${refusal}`, panelBusy: false });
            return;
        }
        if (this._panelSendSlot !== undefined || !tryBeginAnthropicSend(slotKey)) {
            this._view?.webview.postMessage({
                type: 'anthropicNotSent',
                message: this._panelSendSlot !== undefined
                    ? 'Not sent: this panel\'s send still runs.'
                    : `Not sent: a chat send already runs in session ${targetSession}, and its prompt takes no updates.`,
                panelBusy: true,
            });
            return;
        }
        this._panelSendSlot = slotKey;
        const config = loadSendToChatConfig();
        const userMessageTemplates: Array<{ id: string; template: string; isDefault?: boolean }> = Array.isArray(config?.anthropic?.userMessageTemplates)
            ? (config!.anthropic!.userMessageTemplates! as Array<{ id: string; template: string; isDefault?: boolean }>)
            : [];
        const userMessageTemplate = (userMessageTemplateId
            ? userMessageTemplates.find((t) => t.id === userMessageTemplateId)?.template
            : userMessageTemplates.find((t) => t.isDefault)?.template)
            || undefined;

        // Spec §4.3: profile's configurationId can resolve to either an
        // Anthropic configuration or a Local LLM configuration. Use the
        // shared resolver so this flow matches the queue dispatcher.
        const { resolveAnthropicTargets } = await import('../utils/resolveAnthropicTargets.js');
        const resolved = resolveAnthropicTargets({
            profileId,
            configId,
            modelOverride: modelId || undefined,
        });

        let profile: AnthropicProfile;
        let cfg: AnthropicConfiguration;
        if ('error' in resolved) {
            // Fall back to an inline (no-config) send when the user has
            // explicitly picked a model via the model dropdown — preserves
            // the legacy escape hatch for users who haven't defined a
            // configuration yet. Otherwise surface the error to the webview.
            if (!modelId) {
                this._view?.webview.postMessage({
                    type: 'anthropicError',
                    message: resolved.error + ' — add a configuration on the Status Page or pick a model.',
                });
                endAnthropicSend(slotKey);
                this._panelSendSlot = undefined;
                return;
            }
            profile = {
                id: '__inline__',
                name: '(inline)',
                description: '',
                systemPrompt: '',
            };
            cfg = {
                id: '__inline__',
                name: '(inline)',
                model: modelId,
                maxTokens: 8192,
                maxRounds: 10,
            };
        } else {
            profile = resolved.profile;
            cfg = resolved.configuration;
        }

        // A profile that keeps its conversation elsewhere than the session's
        // existing one (an Agent SDK session vs. our own history) cannot continue it.
        const mismatch = sessionTransportMismatch(sessionsFolder(WsPaths.getWorkspaceQuestId()), targetSession, {
            id: profile.id,
            ...(cfg.model ? { model: cfg.model } : {}),
            continuity: resolveEffectiveHistoryMode(cfg.historyMode, cfg.transport ?? 'direct') === 'sdk-managed' ? 'sdk' : 'history',
        });
        if (mismatch) {
            this._view?.webview.postMessage({ type: 'anthropicError', message: mismatch });
            endAnthropicSend(slotKey);
            this._panelSendSlot = undefined;
            return;
        }

        // Tool resolution — profile is the single source of truth.
        // Filtering lives in resolveProfileTools() so the chat panel and the
        // scripting-API bridge (tools.getJsonVce) stay in lockstep.
        const tools: SharedToolDefinition[] = resolveProfileTools(
            profile as unknown as { enabledTools?: string[]; toolsEnabled?: boolean },
            true,
        );

        this._ensureAnthropicApprovalListener();
        this._ensureAnthropicStatusListener();

        // Register a cancellation source so the panel's stop button can abort the turn.
        this._activeCts.get('anthropic')?.dispose();
        const cts = new vscode.CancellationTokenSource();
        this._activeCts.set('anthropic', cts);

        // Arm the shared cancel hook so a remote driver (Telegram `/cancel_chat`)
        // can interrupt this panel turn exactly like the Stop button: cancel the
        // token and abort any pending tool-approval gate. The slot was already
        // claimed above; `setAnthropicSendCancel` attaches to that claim.
        setAnthropicSendCancel(slotKey, () => {
            cts.cancel();
            AnthropicHandler.instance.abortPendingApprovals((a) => isRunningChatItem(a.queueItemId) && a.run === this._chatRun('anthropic'));
        });

        // Light the window-status panel's `anthropic` dot (orange) for
        // the duration of the turn; flipped to green on success below.
        this._updateAnthropicWindowStatus('prompt-sent');

        const quest = WsPaths.getWorkspaceQuestId();
        const folder = sessionsFolder(quest);
        let freshSession: string | undefined;
        try {
            // The send is shown in the prompt queue (status chat, then chat-sent with its answer).
            // The session picked in the panel, or the free one chosen above — or, Fresh, a new
            // one-prompt session based on it.
            if (fresh) {
                const made = createTemporarySession({
                    sessionsFolder: () => folder,
                    hasSession: (f, name) => readSession(f, name) !== undefined,
                    createSession: (f, name, opts) => createSession(f, name, opts),
                }, targetSession, 'fresh');
                if (!made.ok) { throw new Error(made.error); }
                freshSession = made.session;
            }
            const sessionKey = freshSession ?? targetSession;
            // A chat-prompt process run now (09_cex9): its origin, with the fresh session and its base, as the run's
            // chat variables while it runs and on its chat item.
            const processOrigin: PromptOrigin | undefined = chatProcess ? { ...chatProcess.origin, run: panelRun, ...(freshSession ? { session: freshSession, baseSession: targetSession, fresh: true } : {}) } : undefined;
            if (processOrigin) {
                try { ChatVariablesStore.instance.withRun(panelRun, () => ChatVariablesStore.instance.setCustomBulk(promptOriginVariables(processOrigin), 'agent')); } catch { /* the store is not initialised */ }
            }
            // It has started: the slot it came from is cleared unless it keeps its text.
            this._view?.webview.postMessage({ type: 'anthropicSendStarted', ...(slot ? { slot } : {}) });
            // The chat item the send is shown as (its prompt as sent goes onto it).
            let chatItemIdForPrompt: string | undefined;
            const result = await trackChatSend(
                { text, profileId: profile.id, session: sessionKey, source: 'panel', run: this._chatRun('anthropic') },
                // The panel's role is the send's item role (gsel6): its tools, guidelines and ${role}.
                () => runInProcessPosition(runContext, () => runWithQueueRole(chatRoleSource(this._chatRole(), chatPanelChoices('anthropic')), () => AnthropicHandler.instance.sendMessage({
                    userText: text,
                    profile,
                    configuration: cfg,
                    tools,
                    cancellationToken: cts.token,
                    // The session picked in the panel (its own `chat` unless another was picked),
                    // separate from the prompt queue's `default`, so the two never resume each other.
                    sessionKey,
                    // The panel's run and sticky guideline choices (gsel4).
                    aspectGuidelineChoices: chatSendAspectChoices('anthropic', this._chatRun('anthropic')),
                    ...(userMessageTemplate ? { userMessageTemplate } : {}),
                    // The prompt as sent, onto the chat item (Recent Prompts' As sent view).
                    onPromptComposed: (sent) => { if (chatItemIdForPrompt) { (require('../managers/promptQueueManager.js') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance.recordChatPrompt(chatItemIdForPrompt, sent); } },
                }))),
                // Ended by its timeout or by removing its entry: stopped like the Stop button.
                {
                    cancel: (chatItemId) => { cts.cancel(); AnthropicHandler.instance.abortPendingApprovals((a) => a.queueItemId === chatItemId); },
                    onChatItem: (chatItemId) => {
                        chatItemIdForPrompt = chatItemId;
                        setAnthropicSendChatItem(slotKey, chatItemId);
                        if (chatProcess && processOrigin) {
                            (require('../managers/promptQueueManager.js') as typeof import('../managers/promptQueueManager')).PromptQueueManager.instance
                                .setItemProcess(chatItemId, { process: chatProcess.process, mode: 'now' }, processOrigin);
                        }
                    },
                },
            );
            this._updateAnthropicWindowStatus('answer-received');
            this._view?.webview.postMessage({
                type: 'anthropicResult',
                text: result.text,
                turnsUsed: result.turnsUsed,
                toolCallCount: result.toolCallCount,
                historyMode: cfg.historyMode || '',
                // The send's tokens (input / output / cache read / cache write) for the status line.
                usageLine: usageSummaryLine(result.usage),
                ...(freshSession ? { freshBase: targetSession } : {}),
            });
        } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            debugLog(`[ChatPanel] Anthropic send failed: ${msg}`, 'ERROR', 'extension');
            this._view?.webview.postMessage({ type: 'anthropicError', message: msg });
        } finally {
            if (this._activeCts.get('anthropic') === cts) {
                this._activeCts.delete('anthropic');
            }
            cts.dispose();
            // A one-prompt session leaves nothing behind (its file, conversation and storage).
            if (freshSession) { discardSessionCompletely(folder, quest, freshSession); }
            endAnthropicSend(slotKey);
            this._panelSendSlot = undefined;
        }
    }

    private async _sendAnthropicModels(): Promise<void> {
        const started = Date.now();
        const result = await AnthropicHandler.instance.fetchModels();
        const elapsedMs = Date.now() - started;
        // The webview only shows the error in the status line, which the
        // next status update overwrites — log it so an empty Model
        // dropdown can be diagnosed afterwards.
        if (result.error) {
            debugLog(`[Anthropic] models.list failed in ${elapsedMs}ms: ${result.error}`, 'ERROR', 'chatPanel');
        } else {
            debugLog(`[Anthropic] models.list returned ${result.models.length} model(s) in ${elapsedMs}ms`, 'INFO', 'chatPanel');
        }
        this._view?.webview.postMessage({
            type: 'anthropicModels',
            models: result.models,
            ...(result.error ? { error: result.error } : {}),
        });
    }

    /**
     * Open the compact trail of `sessions` — each session's view of this
     * host's trail `history/trail.<host>.md` (src/services/hostTrail.ts), as a
     * Markdown document — or, without them, of the sessions the user picks
     * (the panel's own button).
     */
    private async _openAnthropicSummaryTrail(sessions?: string[]): Promise<void> {
        const questId = WsPaths.getWorkspaceQuestId();
        const names = sessions ?? await this._pickPanelSessions('Open the summary trail');
        const questFolder = path.dirname(TwoTierMemoryService.instance.historyFolder(questId || undefined));
        const turns = readHostTrail(questFolder, hostSlugOf());
        for (const session of names ?? []) {
            const view = sessionView(turns, session);
            if (view.length === 0) {
                vscode.window.showInformationMessage(`No trail yet for session "${session}" on this machine.`);
                continue;
            }
            const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content: formatSessionTrailView(session, view) });
            await vscode.window.showTextDocument(doc, { preview: false });
        }
    }

    /**
     * The sessions an action of the panel works on: the session selection
     * (src/handlers/sessionSelectionPicker.ts) with the panel's session
     * preselected; `destructive` adds the confirmation. Undefined when dismissed.
     */
    /**
     * A per-session action for the given sessions: the raw trail viewer, the
     * trail summary, the history, the live trail, the memory panel, clearing the
     * history. The @CHAT Logs panel calls it for its selected session
     * (runChatSessionAction); the panel's own handlers for the sessions picked.
     */
    async runSessionAction(action: ChatSessionAction, names: string[]): Promise<void> {
        switch (action) {
            case 'rawTrail': {
                const quest = WsPaths.getWorkspaceQuestId() ?? TwoTierMemoryService.instance.currentQuest() ?? '';
                const root = TwoTierMemoryService.instance.historyFolder(quest || undefined);
                const folders = names.map((n) => sessionTrailFolder(root, n)).filter((f) => fs.existsSync(f));
                if (folders.length === 0) {
                    vscode.window.showInformationMessage(`No raw trail yet for ${names.join(', ')}.`);
                    return;
                }
                for (const folder of folders) {
                    await vscode.commands.executeCommand('tomAi.editor.rawTrailViewer', vscode.Uri.file(folder), 'anthropic');
                }
                return;
            }
            case 'trailSummary':
                // The given sessions' summary trails, not a picker preselected on the panel's session.
                await this._openAnthropicSummaryTrail(names);
                return;
            case 'history':
                for (const name of names) { await this._openSessionHistoryMarkdown(name); }
                return;
            case 'liveTrail':
                for (const name of names) { await this._openLiveTrailMarkdown('anthropic', name); }
                return;
            case 'memory':
                // The quest memory has no session level: the panel shows the quest's memory folder.
                await vscode.commands.executeCommand('tomAi.panel.memory');
                return;
            case 'clearHistory': {
                const choice = await vscode.window.showWarningMessage(
                    `Clear the history of session ${names.join(', ')}? Its conversation and compacted history are removed; the trails stay.`,
                    { modal: true },
                    'Clear history',
                );
                if (choice === 'Clear history') { this._clearSessions(names); }
                return;
            }
        }
    }

    private _clearSessions(names: string[]): void {
        for (const name of names) { AnthropicHandler.instance.clearSession(name); }
        this._view?.webview.postMessage({
            type: 'anthropicHistoryCleared',
            sessions: names,
            panelSession: names.includes(this._panelSession()),
        });
    }

    private async _pickPanelSessions(title: string, destructive?: string): Promise<string[] | undefined> {
        const quest = WsPaths.getWorkspaceQuestId() ?? TwoTierMemoryService.instance.currentQuest() ?? '';
        return pickSessions(quest, {
            title,
            current: this._panelSession(),
            extra: sessionsWithStorage(TwoTierMemoryService.instance.historyFolder(quest || undefined)),
            ...(destructive ? { destructive } : {}),
        });
    }

    /** The Promote memory prompt (the Assist prompt `promoteMemory`) for this window's quest. */
    private _promoteMemoryPrompt(): string {
        const quest = this._getActiveQuestId() || TwoTierMemoryService.instance.currentQuest() || 'default';
        return buildAssistPrompt(loadSendToChatConfig()?.assistPrompts, 'promoteMemory', {
            quest,
            memoryFolder: `_ai/quests/${quest}/memory/`,
            ownCandidatesFile: TwoTierMemoryService.instance.candidatesFile(),
        });
    }

    /**
     * Open the quest's history (`_ai/quests/<quest>/history/history.md`, the
     * snapshot the history build writes) in the MD Browser; without it, a
     * notice names the file. The history is the quest's: every session shows
     * the same.
     */
    private async _openSessionHistoryMarkdown(_session: string = this._panelSession()): Promise<void> {
        const questId = WsPaths.getWorkspaceQuestId() ?? TwoTierMemoryService.instance.currentQuest() ?? '';
        const historyRoot = TwoTierMemoryService.instance.historyFolder(questId || undefined);
        const questFile = path.join(historyRoot, 'history.md');
        const target = fs.existsSync(questFile) ? questFile : undefined;
        if (!target) {
            vscode.window.showInformationMessage(
                `No history yet for quest "${questId || 'default'}". The quest history (${questFile}) is written by its first build: Rebuild history and memory, or the compaction every N rounds.`,
            );
            return;
        }
        await vscode.commands.executeCommand('tomAi.openInMdBrowser', vscode.Uri.file(target));
    }

    /**
     * Open the quest memory in the MD Browser: the curated `facts.md` of
     * `_ai/quests/<quest>/memory/` (see TwoTierMemoryService's
     * `scopeFolder()` + `filePath()`), or — while there is none — this
     * host's candidates file, which the memory extraction writes. With
     * neither, an informational notice names both paths — same pattern as
     * `_openSessionHistoryMarkdown`.
     */
    private async _openMemoryMarkdown(): Promise<void> {
        const svc = TwoTierMemoryService.instance;
        const questId = WsPaths.getWorkspaceQuestId() ?? svc.currentQuest() ?? '';
        const curated = svc.filePath('quest', 'facts.md', questId || undefined);
        const candidates = svc.filePath('quest', svc.candidatesFile(), questId || undefined);
        const target = fs.existsSync(curated) ? curated : candidates;
        const scopeLabel = `quest "${questId || 'default'}"`;
        if (!fs.existsSync(target)) {
            vscode.window.showInformationMessage(
                `No ${scopeLabel} memory yet. The curated facts (${curated}) are written deliberately: Remember, the memory tools, the Memory panel. `
                + `The memory extraction writes this host's candidates (${candidates}) after the first pass that finds something memory-worthy.`,
            );
            return;
        }
        const uri = vscode.Uri.file(target);
        await vscode.commands.executeCommand('tomAi.openInMdBrowser', uri);
    }

    /**
     * Open a session's live-trail markdown in the MD Browser, in its live
     * variant: the file watcher (debounced 200 ms) re-renders it as the
     * handler appends events. The file is created on the session's first
     * send; before that an info message names it.
     */
    private async _openLiveTrailMarkdown(section: string = 'anthropic', session: string = this._panelSession()): Promise<void> {
        const questId = WsPaths.getWorkspaceQuestId() ?? TwoTierMemoryService.instance.currentQuest() ?? '';
        // Resolve the quest folder the same way LiveTrailWriter does.
        const wsRoot = layoutWorkspaceFolder() ?? '';
        const questsRoot = WsPaths.ai('quests') ?? path.join(wsRoot, WsPaths.aiFolder, 'quests');
        const safeQuest = sanitizeQuestSegment(questId);
        const transportLabel = section === 'anthropic' ? 'Anthropic/LLM' : section;
        const target = sessionLiveTrailFile(path.join(questsRoot, safeQuest, 'history'), session);
        if (!fs.existsSync(target)) {
            vscode.window.showInformationMessage(
                `No ${transportLabel} live trail yet for quest "${questId || 'default'}". The file is created on the first ${transportLabel} send (${target}).`,
            );
            return;
        }
        const uri = vscode.Uri.file(target);
        // Use the live variant so the MD Browser auto-scrolls to the
        // bottom on each re-render as events stream in.
        await vscode.commands.executeCommand('tomAi.openInMdBrowserLive', uri);
    }

    /**
     * A control item from a queue group's button (pefix11): the same pick flow as the queue editor's + Control item
     * (kind, target, soft / hard, notify text and channel; handlers/queueControlHost.ts), queued at the end of the run
     * the group queues into — the panel's run with the panel's target, else the default run. Answers the item's id,
     * undefined when the pick was cancelled.
     */
    private async _handleAddControlItem(panelTarget: boolean): Promise<string | undefined> {
        const run = panelTarget ? this._chatRun('anthropic') : DEFAULT_RUN;
        const id = await pickAndQueueControlItem(run, windowRequestsOwnWindow() ?? '');
        if (id) { vscode.window.setStatusBarMessage(`$(zap) Control item queued in run ${run}`, 4000); }
        return id;
    }

    /**
     * A Send in a run whose chat-prompt work type is a process (05_cex3): the prompt is queued next in the panel's run
     * with the panel's profile, session and role, and runs as a process item on a prompt todo (the queue's start, utils/
     * promptTodos.ts). False when the run's chat-prompt work type is none: the Send goes out as it is.
     */
    private async _sendThroughChatProcess(text: string, profileId: string, configId: string, template?: string): Promise<boolean> {
        const queue = (await import('../managers/promptQueueManager.js')).PromptQueueManager.instance;
        const section: ChatRunSection = 'anthropic';
        const run = this._chatRun(section);
        const chat = queue?.chatPromptProcess(run);
        if (!queue || !chat || !text.trim()) { return false; }
        try {
            await queue.enqueueNext({
                originalText: text,
                deferSend: false,
                initialStatus: 'pending',
                ...(isRunDefaultChoice(profileId) || !profileId ? {} : { transport: 'anthropic' as const, anthropicProfileId: profileId, anthropicConfigId: configId }),
                ...(isRunDefaultChoice(this._chatSessionChoice()) ? {} : { session: this._chatSessionKey() }),
                ...chatQueueItemFields(this._chatRole(), chatPanelChoices(section)),
                run,
                runIsExplicit: true,
                fromChatPanel: section,
                workTypeCategory: 'chatPrompt',
                // Send when reached (09_cex9): queued next, its origin with it.
                promptOrigin: this._promptOrigin('when-reached', 'next', { profileId, ...(template ? { template } : {}) }),
            });
            this._view?.webview.postMessage({ type: 'anthropicNotSent', message: `Sent through the chat-prompt process ${chat.process} (${chat.source}): queued next in run ${run}; its answers come from the process.` });
            vscode.window.setStatusBarMessage(`$(list-ordered) Chat prompt queued next in run ${run} — process ${chat.process}`, 5000);
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            this._view?.webview.postMessage({ type: 'anthropicNotSent', message: `Not sent: ${msg}` });
        }
        return true;
    }

    private async _handleAddToQueue(
        text: string,
        template: string,
        repeatCount?: number | string,
        transportOpts?: {
            anthropicProfileId?: string;
            anthropicConfigId?: string;
            /**
             * The panel's target: its session, run, profile and template. Without it (Save to Queue, Queue on top, Queue next)
             * the default run with the queue's profile, session (`default@default`) and default template (vscimpb151).
             */
            usePanelTarget?: boolean;
            /** Queue next: pending at the front, between a running loop's iterations (enqueueNext). */
            next?: boolean;
            /** Queue on top (vscimpb181): the front of the run's queue, behind the item it runs (enqueueTop). */
            top?: boolean;
            /** The subpanel's queue mode: Save to Queue adds the prompt staged instead of pending. */
            staged?: boolean;
        },
        /** Where the prompt came from, echoed in `queueAdded` so that slot is cleared unless it keeps its text. */
        origin?: { section?: string; slot?: number },
    ): Promise<void> {
        try {
            const { PromptQueueManager } = await import('../managers/promptQueueManager.js');
            const queue = PromptQueueManager.instance;
            if (queue) {
                const next = transportOpts?.next === true;
                const panelTarget = transportOpts?.usePanelTarget === true;
                const section: ChatRunSection = 'anthropic';
                // The panel's target: its run (its session there, `<session>@<run>`); else the default run with the
                // queue's own settings and default template, nothing from the panel (vscimpb151).
                const run = panelTarget ? this._chatRun(section) : DEFAULT_RUN;
                // The warnings on manual queuing (02_cex2): Queue anyway / Cancel.
                if (!(await confirmManualQueue({ run, origin: 'manual' }))) { return; }
                const runDefaultTemplate = queue.runQueueSettings(DEFAULT_RUN).defaultMessageTemplateId || undefined;
                const top = !next && transportOpts?.top === true;
                await (next ? queue.enqueueNext.bind(queue) : top ? queue.enqueueTop.bind(queue) : queue.enqueue.bind(queue))({
                    originalText: text,
                    template: panelTarget ? (template || undefined) : runDefaultTemplate,
                    // Preserve non-numeric strings (chat variables, `prefix*`
                    // patterns like `tod*`) verbatim so they resolve when the
                    // item is processed; only coerce actual numeric input.
                    repeatCount: normalizeRepeatCountInput(repeatCount),
                    templateRepeatCount: undefined,
                    // Pending (the queue sends it when it gets there), or staged when the subpanel's
                    // queue mode says so; Queue next is always pending. Save to Queue does not start
                    // a send itself (deferSend): the queue's run loop takes the item.
                    deferSend: !next,
                    initialStatus: !next && transportOpts?.staged ? 'staged' : 'pending',
                    // "Run default" profile with the panel's target: no transport of its own, the run's (vscimpb: run default).
                    transport: !(panelTarget && isRunDefaultChoice(transportOpts?.anthropicProfileId)) ? 'anthropic' : undefined,
                    // Save to Queue / Queue on top / Queue next: the prompt queue's own profile and session (nothing pinned).
                    // With the panel's target (Save to Queue, Queue on top, Queue next): this panel's profile and session,
                    // so the queued prompt continues the panel's conversation as Send would.
                    ...(panelTarget
                        ? {
                            // "Run default" (profile, session): nothing set on the item, it takes the run's when it is sent.
                            ...(isRunDefaultChoice(transportOpts?.anthropicProfileId) ? {} : { anthropicProfileId: transportOpts?.anthropicProfileId, anthropicConfigId: transportOpts?.anthropicConfigId }),
                            ...(isRunDefaultChoice(this._chatSessionChoice()) ? {} : { session: this._chatSessionKey() }),
                        }
                        : {}),
                    // With the panel's target the item carries the panel's role (ANTHROPIC/LLM only) and its
                    // sticky guideline choices as its own (gsel6).
                    ...(panelTarget ? chatQueueItemFields(this._chatRole(), chatPanelChoices(section)) : {}),
                    run,
                    // The default run named outright: the queue does not take the run of a Proceed running now.
                    runIsExplicit: true,
                    // The queue editor's "From the chat panel" filter.
                    fromChatPanel: section,
                    // Where it came from (09_cex9): the button's place; the panel's settings with the panel's target.
                    promptOrigin: this._promptOrigin('when-reached', next ? 'next' : top ? 'top' : 'end', {
                        panelTarget,
                        ...(panelTarget ? { profileId: transportOpts?.anthropicProfileId, ...(template ? { template } : {}) } : {}),
                    }),
                });
                const count = queue.items.length;
                const where = panelTarget ? `run ${run}, session ${runSessionName(this._chatSessionKey(), run)}` : `run ${DEFAULT_RUN}`;
                vscode.window.showInformationMessage(next
                    ? `Queued next (${where}; ${count} items)`
                    : top
                        ? `Queued on top ${transportOpts?.staged ? 'staged' : 'pending'} (${where}; ${count} items)`
                        : `Added to prompt queue ${transportOpts?.staged ? 'staged' : 'pending'} (${where}; ${count} items)`);
                this._view?.webview.postMessage({ type: 'queueAdded', count, ...(origin?.section ? { section: origin.section } : {}), ...(origin?.slot ? { slot: origin.slot } : {}) });
            } else {
                vscode.window.showWarningMessage('Prompt queue not available');
            }
        } catch (err) {
            // Surface the real failure instead of swallowing it. A bare
            // `catch {}` here previously masked every enqueue/import error as
            // a generic "queue not available" toast, so a prompt that failed
            // to queue gave the user no idea why.
            const msg = err instanceof Error ? err.message : String(err);
            debugLog(`[ChatPanel] addToQueue failed: ${msg}\n${err instanceof Error ? err.stack ?? '' : ''}`, 'ERROR', 'queue');
            vscode.window.showErrorMessage(`Failed to add prompt to queue: ${msg}`);
        }
    }

    private async _saveDrafts(drafts: Record<string, ChatDraftState>): Promise<void> {
        await saveChatDrafts(drafts);
    }

    private async _loadDrafts(): Promise<void> {
        let loaded = await loadChatDrafts();
        // Once per window and quest: the panel switches to "Run default" — its templates, its role, and its session
        // when that is the run's default session — so the run's defaults govern it until something is picked.
        const resetKey = `tomAi.chatPanel.runDefaultReset.${WsPaths.getWorkspaceQuestId() || 'default'}`;
        if (!this._context.workspaceState.get<boolean>(resetKey)) {
            await this._context.workspaceState.update(resetKey, true);
            loaded = chatDraftsOnRunDefault(loaded as Record<string, ChatDraftState>) as typeof loaded;
            try { await saveChatDrafts(loaded as Record<string, ChatDraftState>); } catch { /* kept in the webview */ }
            const quest = WsPaths.getWorkspaceQuestId();
            await this._context.workspaceState.update(chatRoleKey(quest), undefined);
            const choice = this._chatSessionChoice();
            if (!isRunDefaultChoice(choice) && canonicalSessionName(choice) === this._runDefaultSession()) {
                await setChatSessionFor(this._context.workspaceState, quest, RUN_DEFAULT_CHOICE);
            }
            this._sendChatSession();
            this.postChatAspects();
        }
        this._view?.webview.postMessage({ type: 'draftsLoaded', sections: loaded });
    }

    private async _openPromptPanelEditor(section: string, draft: { text?: string; profile?: string; activeSlot?: number; slots?: Record<string, string> }): Promise<void> {
        if (!section) {
            return;
        }
        try {
            const { getPromptPanelFilePath, writePromptPanelYaml, openPromptPanelFile } = await import('../utils/panelYamlStore.js');
            const filePath = getPromptPanelFilePath(section);
            if (!filePath || !fs.existsSync(filePath)) {
                await writePromptPanelYaml(section, {
                    text: draft.text || '',
                    profile: draft.profile || '',
                    activeSlot: draft.activeSlot || 1,
                    slots: draft.slots || {},
                });
            }
            await openPromptPanelFile(section);
        } catch { /* not available */ }
    }

    private async _handlePreview(section: string, text: string): Promise<void> {
        // The text with its placeholders expanded.
        await showPreviewPanel(section, await expandTemplate(text));
    }

    // --- Profile CRUD (anthropic) ---

    private async _handleAddProfile(section: string): Promise<void> {
        const categoryMap: Record<string, TemplateCategory> = {
            anthropic: 'anthropicProfiles',
        };
        const category = categoryMap[section];
        if (category) {
            openGlobalTemplateEditor(this._context, { category });
        }
    }

    private async _handleEditProfile(section: string, name?: string): Promise<void> {
        const categoryMap: Record<string, TemplateCategory> = {
            anthropic: 'anthropicProfiles',
        };
        const category = categoryMap[section];
        if (!category) { return; }
        // When no profile is selected, open the editor on the category
        // root so the user can pick / add one. Previously returned early.
        openGlobalTemplateEditor(this._context, { category, ...(name ? { itemId: name } : {}) });
    }

    private async _handleEditAnthropicUserMessage(name?: string): Promise<void> {
        openGlobalTemplateEditor(this._context, {
            category: 'anthropicUserMessage',
            ...(name ? { itemId: name } : {}),
        });
    }

    private async _handleDeleteProfile(section: string, name?: string): Promise<void> {
        if (!name) { return; }
        const confirm = await vscode.window.showWarningMessage(
            `Delete profile "${name}"?`, { modal: true }, 'Delete'
        );
        if (confirm !== 'Delete') { return; }

        // The section's provider deletes its own profile (anthropic);
        // sections without a deleteProfile hook are a no-op here.
        const provider = chatProviders.get(section);
        if (!provider?.deleteProfile) { return; }
        const deleted = await provider.deleteProfile(name);
        if (deleted) {
            this._sendProfiles();
            vscode.window.showInformationMessage('Profile deleted');
        }
    }

}

let _provider: ChatPanelViewProvider | undefined;

/** Post fresh guideline-picker data to the @CHAT panel when it is open (handlers/aspectViewsRefresh.ts). */
export function postChatAspectsToPanel(): void {
    _provider?.postChatAspects();
}

/** The per-session actions of the ANTHROPIC/LLM chat (runSessionAction). */
export type ChatSessionAction = 'rawTrail' | 'trailSummary' | 'history' | 'liveTrail' | 'memory' | 'clearHistory';
export const CHAT_SESSION_ACTIONS: readonly ChatSessionAction[] = ['rawTrail', 'trailSummary', 'history', 'liveTrail', 'memory', 'clearHistory'];

/** Run a per-session action for `session` (the @CHAT Logs panel's buttons). */
export async function runChatSessionAction(action: ChatSessionAction, session: string): Promise<void> {
    if (!_provider) { vscode.window.showWarningMessage('The chat panel is not ready yet.'); return; }
    await _provider.runSessionAction(action, [session]);
}

export function registerChatPanel(context: vscode.ExtensionContext): void {
    _provider = new ChatPanelViewProvider(context);

    context.subscriptions.push(
        registerGatedWebviewViewProvider(VIEW_ID, _provider, {
            webviewOptions: { retainContextWhenHidden: true }
        }),
        // Ends the provider's listeners on deactivate.
        _provider,
    );
}

/**
 * External hook used by the status page (and any other configuration UI)
 * to push fresh Anthropic state into the chat panel after a config edit.
 * Re-emits profiles/configurations + the env-var-derived 🔑 status, then
 * fires a fresh `models.list()` so the Model dropdown reflects the new
 * `apiKeyEnvVar` without requiring a reload-window.
 *
 * Also resets the cached Anthropic SDK client and the Agent SDK probe so
 * the next request reads the new env var name and the 🤖 dot re-checks what
 * the Provider SDKs page installed (it calls this after every change).
 */
export function notifyAnthropicConfigChanged(): void {
    AnthropicHandler.instance.resetClient();
    ChatPanelViewProvider.resetClaudeCliProbe();
    if (!_provider) { return; }
    // Re-emit profiles + 🔑 / 🤖 dot states.
    (_provider as unknown as { _sendProfiles: () => void })._sendProfiles();
    // Trigger model list refresh.
    void (_provider as unknown as { _sendAnthropicModels: () => Promise<void> })._sendAnthropicModels();
}

/**
 * Whether the chat panel webview has been materialised at least once. The view
 * is created the first time the panel is revealed and — with
 * `retainContextWhenHidden` — is never torn down afterwards, so this stays
 * `true` for the rest of the window's life once the user has opened @CHAT.
 *
 * Used by the Telegram `send_prompt` command to refuse driving a panel that was
 * never opened (the user asked for an explicit "chat is not open" reply rather
 * than silently spinning up a hidden turn).
 */
export function isChatPanelOpen(): boolean {
    return !!(_provider as unknown as { _view?: vscode.WebviewView })?._view;
}

/**
 * External hook used by the Send-to-Chat router to mirror an Anthropic turn it
 * initiated (from the command/menu or the scripting bridge) into the chat panel
 * UI — so a routed send shows up just like a panel send. A no-op when the panel
 * has never been opened (`_view` is undefined); the turn is still written to
 * `live-trail.md` by the handler regardless.
 */
export function showAnthropicResultInPanel(
    text: string,
    meta: { turnsUsed: number; toolCallCount: number; historyMode: string; usage?: LiveTrailTokenCounts },
): void {
    const view = (_provider as unknown as { _view?: vscode.WebviewView })?._view;
    if (!view) { return; }
    view.webview.postMessage({
        type: 'anthropicResult',
        text,
        turnsUsed: meta.turnsUsed,
        toolCallCount: meta.toolCallCount,
        historyMode: meta.historyMode,
        usageLine: usageSummaryLine(meta.usage),
    });
}

