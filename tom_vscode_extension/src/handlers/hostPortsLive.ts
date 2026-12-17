/**
 * The live ports: what the services need from handlers/ and tools/
 * (services/hostPorts.ts) and what the tools need from handlers/
 * (tools/toolPorts.ts), registered at activation so neither layer imports
 * the ones above it (architecture.md § Layering).
 *
 * The modules behind the ports are loaded when a port is called, not when it
 * is registered: the Anthropic handler, the router and the MD Browser pull in
 * the whole UI layer.
 */

/* eslint-disable @typescript-eslint/no-require-imports */
import { registerHostPorts } from '../services/hostPorts';
import { registerToolPorts } from '../tools/toolPorts';

/** Register every live host and tool port. */
export function registerLiveHostPorts(): void {
    registerToolPorts({
        telegramNotifyTarget: () => (require('./telegram-config.js') as typeof import('./telegram-config')).telegramNotifyTarget(),
        refreshSessionTodoPanel: () => { (require('./questTodoPanel-handler.js') as typeof import('./questTodoPanel-handler')).refreshSessionPanel(); },
        deleteSessionTodo: (todoId) => (require('./questTodoPanel-handler.js') as typeof import('./questTodoPanel-handler')).deleteSessionTodoToFile(todoId),
        windowStates: () => (require('../services/windowState.js') as typeof import('../services/windowState')).loadAllWindowStates() as unknown as import('../utils/questWindowStatus').WindowStateInput[],
    });
    // These two register their own tool ports when they load (the ask panel's deps, the MD Browser's panels).
    require('./askUser-handler.js');
    require('./markdownBrowser-handler.js');
    registerHostPorts({
        chatSend: async (context, prompt, opts) => {
            const { runAnthropicSend } = require('./sendToChatRouter.js') as typeof import('./sendToChatRouter');
            const outcome = await runAnthropicSend(context, prompt, {
                session: opts.session,
                source: opts.source,
                ...(opts.onChatItem ? { onChatItem: opts.onChatItem } : {}),
            });
            return { ok: outcome.ok, error: outcome.error, rejected: outcome.rejected, ...(outcome.chatItemId ? { chatItemId: outcome.chatItemId } : {}) };
        },
        cancelChatSend: (chatItemId) =>
            (require('./sendToChatState.js') as typeof import('./sendToChatState')).cancelAnthropicSendOfChatItem(chatItemId) !== undefined,
        clearChatSession: (name) => {
            (require('./anthropic-handler.js') as typeof import('./anthropic-handler')).AnthropicHandler.instance.clearSession(name);
        },
        compactionRunners: (onProgress) => {
            const anthropic = (): import('./anthropic-handler').AnthropicHandler =>
                (require('./anthropic-handler.js') as typeof import('./anthropic-handler')).AnthropicHandler.instance;
            return {
                direct: (c, p) => anthropic().runInternalCall({
                    systemPrompt: p.systemPrompt, userPrompt: p.userPrompt, model: c.model, maxTokens: c.maxTokens ?? 2048, temperature: c.temperature,
                }),
                agentSdk: (c, p) => anthropic().runInternalAgentSdkCall(c, p),
                vscodeLm: (c, p) => anthropic().runInternalVsCodeLmCall(c, p),
                localLlm: async (c, p) => {
                    const baseUrl = c.ollamaUrl ?? c.baseUrl;
                    if (!baseUrl || !c.model) { throw new Error(`Local LLM configuration "${c.id ?? '?'}" has no URL or model.`); }
                    const { getLocalLlmManager } = require('./localLlm-handler.js') as typeof import('./localLlm-handler');
                    const manager = getLocalLlmManager();
                    if (!manager) { throw new Error('The Local LLM manager is not running yet; compaction tries again after the next turn.'); }
                    const result = await manager.callLocalLlmOnce({
                        baseUrl,
                        model: c.model,
                        temperature: c.temperature ?? 0.3,
                        messages: [{ role: 'system', content: p.systemPrompt }, { role: 'user', content: p.userPrompt }],
                        tools: [],
                        keepAlive: c.keepAlive,
                        apiStyle: c.apiStyle,
                        apiKeyEnv: c.apiKeyEnv,
                        onRetryStatus: (text: string) => onProgress?.(text),
                    });
                    return result.text ?? '';
                },
            };
        },
        setSectionChoiceForAllWindows: (section, option) =>
            (require('./aspectChoiceCommands.js') as typeof import('./aspectChoiceCommands')).setSectionChoiceForAllWindows(section, option),
        openInMdBrowser: (absPath) => {
            const { mdBrowserController } = require('./markdownBrowser-handler.js') as typeof import('./markdownBrowser-handler');
            const { openInMdBrowserImpl } = require('../tools/md-browser-tools.js') as typeof import('../tools/md-browser-tools');
            return openInMdBrowserImpl(mdBrowserController, { filePath: absPath, reuse: true });
        },
        todoDueRang: async (questId, todo) => {
            const { onConfirmationDue } = require('../services/issueActions.js') as typeof import('../services/issueActions');
            const { liveIssueActionPorts } = require('../tools/issueActionsLive.js') as typeof import('../tools/issueActionsLive');
            return onConfirmationDue(liveIssueActionPorts({ interactive: false }), questId, todo);
        },
        notifyTodoReminder: (message, title, snooze) => {
            const { notifyUserLive } = require('../tools/chat-enhancement-tools.js') as typeof import('../tools/chat-enhancement-tools');
            return notifyUserLive({
                message, title, channel: 'auto',
                ...(snooze ? { actions: [(require('./todoSnooze-handler.js') as typeof import('./todoSnooze-handler')).snoozeAction(snooze)] } : {}),
            });
        },
    });
}
/* eslint-enable @typescript-eslint/no-require-imports */
