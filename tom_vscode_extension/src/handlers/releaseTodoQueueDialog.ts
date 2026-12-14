/**
 * The queuing dialog of a release phase todo (collab_execution 08_cex10; services/releaseTodoQueueService.ts): a panel
 * with the effective revisioning mode, the work type (the fitting release-todo processes and *none (manual)*), the
 * review setting and the members for partners. **Queue** answers the choices; **Cancel**, Escape or closing the panel
 * queues nothing. An agent's call shows who asked. No deadline.
 *
 * Assets: `media/releaseTodoQueue/`.
 */

import * as path from 'path';
import * as vscode from 'vscode';

import { getExtensionPath } from './handler_shared';
import { loadWebviewHtml } from '../utils/webviewLoader';
import type { QueueDialogAnswer, QueueDialogModel } from '../utils/releaseTodoQueue';

/** The dialog's answer read from the panel's message; undefined for anything else. */
export function dialogAnswerOf(msg: unknown): QueueDialogAnswer | undefined {
    const m = msg as { type?: string; workType?: unknown; partners?: unknown } | undefined;
    if (m?.type !== 'queue' || typeof m.workType !== 'string') { return undefined; }
    const partners: Record<string, string> = {};
    if (m.partners && typeof m.partners === 'object') {
        for (const [member, partner] of Object.entries(m.partners as Record<string, unknown>)) {
            if (typeof partner === 'string' && partner.trim()) { partners[member] = partner.trim(); }
        }
    }
    return { workType: m.workType, partners };
}

/** Show the queuing dialog; resolves with your choices, or undefined on Cancel. */
export function showReleaseTodoQueueDialog(model: QueueDialogModel): Promise<QueueDialogAnswer | undefined> {
    const extPath = getExtensionPath();
    const panel = vscode.window.createWebviewPanel(
        'tomAiReleaseTodoQueue',
        `Queue ${model.releasePhaseTodo}`,
        { viewColumn: vscode.ViewColumn.Active, preserveFocus: false },
        { enableScripts: true, localResourceRoots: extPath ? [vscode.Uri.file(path.join(extPath, 'media'))] : undefined },
    );
    return new Promise((resolve) => {
        let settled = false;
        const settle = (value: QueueDialogAnswer | undefined): void => {
            if (settled) { return; }
            settled = true;
            resolve(value);
            panel.dispose();
        };
        panel.webview.onDidReceiveMessage((msg: { type?: string }) => {
            if (msg?.type === 'cancel') { settle(undefined); return; }
            const answer = dialogAnswerOf(msg);
            if (answer) { settle(answer); }
        });
        panel.onDidDispose(() => settle(undefined));
        panel.webview.html = loadWebviewHtml(panel.webview, 'releaseTodoQueue', { init: { ...model } });
    });
}
