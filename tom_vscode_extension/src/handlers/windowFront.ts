/**
 * Bring another VS Code window of this machine to the front. VS Code has no
 * API to focus a window; opening the workspace a window already has open
 * brings that window to the front instead of opening a second one. That is
 * done with the running VS Code's `code` CLI (`<appRoot>/bin/code`): tried live
 * (vscimpb172a), it focuses the window, where `vscode.openFolder` with
 * `forceNewWindow` opened no second window but left the focus where it was;
 * `openFolder` stays the fallback (no CLI, a workspace that is no file). Each
 * window records what it has open in its heartbeat (`workspaceUri`: its
 * workspace file, else its first folder; utils/windowHeartbeat.ts), and
 * {@link bringWindowToFront} looks it up there (vscimpb182; the icon clicks of
 * vscimpb172 use the same lookup).
 */

import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import * as vscode from 'vscode';
import { loadAllWindowStates } from '../services/windowState';
import { WsPaths } from '../utils/workspacePaths';
import { entryFrontWindow, frontableWindowIds, windowWorkspaceUri, type HeartbeatState } from '../utils/windowHeartbeat';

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
 * For one refresh of a page: an entry's window, by its id and quest, as its icon brings it to the front — the live
 * window of the entry's quest when the window that wrote it was reloaded since (utils/windowHeartbeat.ts
 * `entryFrontWindow`). The window states are read once.
 */
export function entryFrontWindowResolver(thisWindowId: string, now = Date.now()): (windowId: string, quest?: string) => string {
    let states: ReturnType<typeof loadAllWindowStates> = [];
    try { states = loadAllWindowStates(); } catch { /* none readable: every entry keeps its own id */ }
    return (windowId, quest) => entryFrontWindow(states, windowId, quest, thisWindowId, now);
}

/**
 * A page's `bringToFront` message (an entry's icon in @TOM INFO, vscimpb172): window `windowId` brought to the front;
 * when that cannot be (the window is gone), the user is told. Answers whether `msg` was one.
 */
export async function handleBringToFrontMessage(
    msg: unknown,
    bring: (windowId: string) => Promise<boolean> = bringWindowToFront,
    openQuest: (quest: string) => Promise<boolean> = openQuestWindow,
): Promise<boolean> {
    const m = msg as { type?: unknown; windowId?: unknown; quest?: unknown } | undefined;
    if (!m || m.type !== 'bringToFront') { return false; }
    const windowId = typeof m.windowId === 'string' ? m.windowId : '';
    // A quest with no open window (qawinlink1): its workspace opened in a new window.
    if (!windowId && typeof m.quest === 'string' && m.quest) {
        if (!await openQuest(m.quest)) {
            void vscode.window.showWarningMessage(`Quest ${m.quest} has no workspace file here (_ai/quests/${m.quest}/${m.quest}.code-workspace): there is no window to open.`);
        }
        return true;
    }
    if (!windowId || !await bring(windowId)) {
        void vscode.window.showWarningMessage('That window is gone (closed, or not answering): it cannot be brought to the front.');
    }
    return true;
}

/**
 * Open a window of quest `quest` (qawinlink1: an entry's window link when no window of the quest is open): its
 * workspace file `_ai/quests/<quest>/<quest>.code-workspace` in a new window. False when it has none here.
 */
export async function openQuestWindow(quest: string, aiRoot: string | undefined = WsPaths.aiRoot, open: (file: string) => Promise<void> = openInNewWindow): Promise<boolean> {
    if (!aiRoot || !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(quest)) { return false; }
    const file = path.join(aiRoot, 'quests', quest, `${quest}.code-workspace`);
    if (!fs.existsSync(file)) { return false; }
    await open(file);
    return true;
}

async function openInNewWindow(file: string): Promise<void> {
    await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(file), { forceNewWindow: true });
}

/** The running VS Code's command-line launcher: `<appRoot>/bin/code`, `code.cmd` on Windows. */
export function codeCliPath(appRoot: string, platform: NodeJS.Platform = process.platform): string {
    return platform === 'win32' ? path.win32.join(appRoot, 'bin', 'code.cmd') : path.posix.join(appRoot, 'bin', 'code');
}

/** Start the CLI and let it go (it hands the workspace to the running VS Code and exits). */
function runDetached(cli: string, args: string[]): void {
    const child = process.platform === 'win32'
        // A .cmd runs through cmd.exe; the paths quoted, the line passed as it is.
        ? spawn('cmd.exe', ['/d', '/s', '/c', `"${[cli, ...args].map((a) => `"${a}"`).join(' ')}"`], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true })
        : spawn(cli, args, { detached: true, stdio: 'ignore' });
    child.on('error', () => { /* nothing to report: the click simply did nothing */ });
    child.unref();
}

/** What {@link bringWindowToFront} reads and runs (a test stands in). */
export interface BringToFrontDeps {
    states: () => readonly HeartbeatState[];
    appRoot: string;
    platform: NodeJS.Platform;
    exists: (file: string) => boolean;
    run: (cli: string, args: string[]) => void;
    openFolder: (uri: string) => Promise<void>;
}

const liveBringToFrontDeps = (): BringToFrontDeps => ({
    states: loadAllWindowStates,
    appRoot: vscode.env.appRoot,
    platform: process.platform,
    exists: (f) => fs.existsSync(f),
    run: runDetached,
    openFolder: async (uri) => { await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.parse(uri), { forceNewWindow: true }); },
});

/**
 * Bring window `windowId` to the front by opening its workspace again: through the running VS Code's `code` CLI,
 * else `vscode.openFolder`. Answers false when its workspace is not known (the window is gone, or runs an older
 * build that does not record it).
 */
export async function bringWindowToFront(windowId: string, now = Date.now(), deps: BringToFrontDeps = liveBringToFrontDeps()): Promise<boolean> {
    const uri = windowWorkspaceUri(deps.states(), windowId, now);
    if (!uri) { return false; }
    const cli = codeCliPath(deps.appRoot, deps.platform);
    if (uri.startsWith('file:') && deps.exists(cli)) {
        deps.run(cli, [fileURLToPath(uri)]);
        return true;
    }
    await deps.openFolder(uri);
    return true;
}
