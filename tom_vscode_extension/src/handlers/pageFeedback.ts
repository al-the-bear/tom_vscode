/**
 * How a page's handler tells, confirms and picks on the page it serves (the idea remote_control): on a remote page
 * through its page host (a toast, a dialog in the page); at the desk exactly as the handlers always told it — a status
 * bar note `Tom AI: …` for four seconds, an information, warning or error notification, a modal warning. Used by the
 * pages that run on a page host and keep the desk's feedback unchanged (the Q and A editor, USER NOTIFICATIONS).
 */

import * as vscode from 'vscode';

import type { PageConfirmRequest, PageHost, PageNotifyLevel } from '../utils/pageHost';
import { vscodeConfirm } from './webviewPageHost';

/** A remote page's host; undefined at the desk. */
export function remoteOf(host: PageHost | undefined): PageHost | undefined {
    return host?.origin.kind === 'remote' ? host : undefined;
}

/** Tell the user: on a remote page through its host; at the desk as the handlers always told it. */
export function say(host: PageHost | undefined, level: PageNotifyLevel, text: string): void {
    const remote = remoteOf(host);
    if (remote) { remote.notify(level, text); return; }
    switch (level) {
        case 'status': void vscode.window.setStatusBarMessage(`Tom AI: ${text}`, 4000); return;
        case 'info': void vscode.window.showInformationMessage(text); return;
        case 'warning': void vscode.window.showWarningMessage(text); return;
        case 'error': void vscode.window.showErrorMessage(text); return;
    }
}

/** A confirmation: the remote page's dialog, or the desk's modal warning. */
export function confirmOn(host: PageHost | undefined, request: PageConfirmRequest): Promise<boolean> {
    const remote = remoteOf(host);
    return remote ? remote.confirm(request) : vscodeConfirm(request);
}
