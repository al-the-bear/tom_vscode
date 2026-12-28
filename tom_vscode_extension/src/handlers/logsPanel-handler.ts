/**
 * The @LOGS bottom panel (`tomAi.logsPanel`): one accordion section, Logs — the read-only viewer of one Anthropic
 * session on this machine (its Trail, Live Trail and Live Source tabs, the session switch and the per-session
 * actions). The viewer itself is questLogs-handler.ts (its HTML fragment, client config and messages) with
 * media/questLogs/main.js; this panel only hosts it (media/logsPanel/).
 */

import * as vscode from 'vscode';
import { loadWebviewHtml } from '../utils/webviewLoader';
import { registerGatedWebviewViewProvider } from './webviewViewGate';
import { getQuestLogsClientConfig, getQuestLogsHtmlFragment, handleQuestLogsMessage } from './questLogs-handler';
import { reportException } from './handler_shared';

/** The panel's view id (package.json `contributes.views`). */
export const LOGS_PANEL_VIEW_ID = 'tomAi.logsPanel';

/** The init data of the panel's webview: the viewer's HTML and config, the codicons stylesheet. */
export function logsPanelInit(codiconsUri: string): Record<string, unknown> {
    return {
        codiconsUri,
        questLogs: { html: getQuestLogsHtmlFragment(), config: getQuestLogsClientConfig(['logs']) },
    };
}

class LogsPanelViewProvider implements vscode.WebviewViewProvider {
    constructor(private readonly _context: vscode.ExtensionContext) {}

    resolveWebviewView(webviewView: vscode.WebviewView): void {
        webviewView.webview.options = {
            enableScripts: true,
            localResourceRoots: [
                vscode.Uri.joinPath(this._context.extensionUri, 'media'),
                vscode.Uri.joinPath(this._context.extensionUri, 'node_modules', '@vscode', 'codicons', 'dist'),
            ],
        };
        const codiconsUri = webviewView.webview.asWebviewUri(
            vscode.Uri.joinPath(this._context.extensionUri, 'node_modules', '@vscode', 'codicons', 'dist', 'codicon.css'),
        );
        webviewView.webview.html = loadWebviewHtml(webviewView.webview, 'logsPanel', { init: logsPanelInit(codiconsUri.toString()) });
        const subscription = webviewView.webview.onDidReceiveMessage(async (message: unknown) => {
            const type = (message as { type?: unknown } | undefined)?.type;
            if (typeof type !== 'string' || !type.startsWith('qlog')) { return; }
            try {
                await handleQuestLogsMessage(message, webviewView.webview);
            } catch (error) {
                reportException(`LogsPanel.${type}`, error);
            }
        });
        webviewView.onDidDispose(() => subscription.dispose());
    }
}

/** Register the @LOGS panel's view provider. */
export function registerLogsPanel(context: vscode.ExtensionContext): void {
    context.subscriptions.push(
        registerGatedWebviewViewProvider(LOGS_PANEL_VIEW_ID, new LogsPanelViewProvider(context), {
            webviewOptions: { retainContextWhenHidden: true },
        }),
    );
}
