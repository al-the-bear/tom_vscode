/**
 * Bring another VS Code window of this machine to the front. VS Code has no
 * API to focus a window; opening the workspace a window already has open
 * brings that window to the front instead of opening a second one
 * (`vscode.openFolder` with `forceNewWindow`). Each window records what it has
 * open in its heartbeat (`workspaceUri`: its workspace file, else its first
 * folder; utils/windowHeartbeat.ts), and {@link bringWindowToFront} looks it
 * up there (vscimpb182; the icon clicks of vscimpb172 use the same lookup).
 */

import * as vscode from 'vscode';
import { loadAllWindowStates } from './windowStatusPanel-handler';
import { frontableWindowIds, windowWorkspaceUri } from '../utils/windowHeartbeat';

/** This window's `workspaceUri` heartbeat field: its workspace file, else its first folder; none without either. */
export function windowWorkspaceField(): { workspaceUri?: string } {
    const uri = vscode.workspace.workspaceFile ?? vscode.workspace.workspaceFolders?.[0]?.uri;
    return uri && uri.scheme !== 'untitled' ? { workspaceUri: uri.toString() } : {};
}

/** The windows of this machine an entry's icon can bring to the front now (alive, their workspace known). */
export function frontableWindows(now = Date.now()): string[] {
    try { return frontableWindowIds(loadAllWindowStates(), now); } catch { return []; }
}

/**
 * A page's `bringToFront` message (an entry's icon in @TOM INFO, vscimpb172): window `windowId` brought to the front;
 * when that cannot be (the window is gone), the user is told. Answers whether `msg` was one.
 */
export async function handleBringToFrontMessage(msg: unknown, bring: (windowId: string) => Promise<boolean> = bringWindowToFront): Promise<boolean> {
    const m = msg as { type?: unknown; windowId?: unknown } | undefined;
    if (!m || m.type !== 'bringToFront') { return false; }
    const windowId = typeof m.windowId === 'string' ? m.windowId : '';
    if (!windowId || !await bring(windowId)) {
        void vscode.window.showWarningMessage('That window is gone (closed, or not answering): it cannot be brought to the front.');
    }
    return true;
}

/**
 * Bring window `windowId` to the front by opening its workspace again. Answers
 * false when its workspace is not known (the window is gone, or runs an older
 * build that does not record it).
 */
export async function bringWindowToFront(windowId: string, now = Date.now()): Promise<boolean> {
    const uri = windowWorkspaceUri(loadAllWindowStates(), windowId, now);
    if (!uri) { return false; }
    await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.parse(uri), { forceNewWindow: true });
    return true;
}
