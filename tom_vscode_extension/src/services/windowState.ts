/**
 * The window state files of this machine (`_ai/local/<windowId>.window-state.json`): what each VS Code window
 * says about itself — its heartbeat (utils/windowHeartbeat.ts), its quest, its subsystems' state and its
 * activity (utils/questWindowStatus.ts). Every window writes its own and reads the others' (the RUNS view, the
 * window links, tomAi_getQuestWindowStatus, the queue). Written by the trail hooks and the heartbeat, removed
 * when the window closes or goes stale.
 */

import * as fs from 'fs';
import * as path from 'path';
import { debugException, debugLog } from '../utils/debugLogger.js';
import { WsPaths } from '../utils/workspacePaths.js';
import { layoutWorkspaceFolder } from '../utils/workspaceLayout.js';
import { loadSendToChatConfig } from '../utils/sendToChatConfig.js';
import { withHeartbeat, type WindowHeartbeat, type WindowRelayEntry, type WindowRemoteFields, type WindowRemoteState } from '../utils/windowHeartbeat';
import type { WindowActivity } from '../utils/questWindowStatus';

/** File name suffix for window state files */
const WINDOW_STATE_FILE_SUFFIX = '.window-state.json';

/** Status of a single subsystem within a window */
export interface SubsystemStatus {
    /** Current status: 'prompt-sent' | 'answer-received' */
    status: 'prompt-sent' | 'answer-received';
    /**
     * Subsystem identifier. The window-status panel renders a fixed line
     * of two dots for 'queue' and 'anthropic'; other
     * identifiers (e.g. 'localLlm') may be written but are not shown.
     */
    subsystem: string;
    /** ISO timestamp when the prompt was sent */
    promptStartedAt: string;
    /** ISO timestamp when the last answer was received (empty if waiting) */
    lastAnswerAt: string;
}

/**
 * Full window state persisted to disk (with the heartbeat: src/utils/windowHeartbeat.ts,
 * and what the window says about itself: src/utils/questWindowStatus.ts WindowActivity)
 */
export interface WindowStateFile extends WindowHeartbeat, WindowActivity, WindowRemoteFields {
    /** Unique window identifier: sessionId(8)_machineId(8) */
    windowId: string;
    /** Workspace name or folder label */
    workspace: string;
    /** Active quest ID, or empty string */
    activeQuest: string;
    /** Per-subsystem statuses */
    status: SubsystemStatus[];
}

// ============================================================================
// File I/O — window state files
// ============================================================================

/**
 * Get the local folder path for window state files.
 * Reads from config `windowStatus.localFolder` (supports ${ai} token),
 * falls back to `${ai}/local`.
 * Creates the directory if it does not exist.
 */
export function getLocalFolder(): string | undefined {
    let folder: string | undefined;

    // Check config for custom folder path
    try {
        const config = loadSendToChatConfig();
        const configuredPath = config?.windowStatus?.localFolder;
        if (configuredPath) {
            const wsRoot = layoutWorkspaceFolder();
            const aiRoot = WsPaths.aiRoot;
            if (wsRoot && aiRoot) {
                // ${ai} is the _ai root (the layout's); other relative paths are relative to the workspace folder.
                const resolved = configuredPath.replace(/\$\{ai\}/g, aiRoot);
                folder = path.isAbsolute(resolved) ? resolved : path.join(wsRoot, resolved);
            }
        }
    } catch (error) {
        debugLog(`[WindowStatus] Failed to read config for localFolder: ${error}`, 'WARN', 'windowStatus');
    }

    // Fallback to WsPaths.ai('local')
    if (!folder) {
        folder = WsPaths.ai('local');
    }
    if (!folder) { return undefined; }

    try {
        if (!fs.existsSync(folder)) {
            fs.mkdirSync(folder, { recursive: true });
        }
    } catch (error) {
        debugException('windowState.getLocalFolder', error);
    }
    return folder;
}

/**
 * Build the file path for a given window ID.
 */
function stateFilePath(windowId: string): string | undefined {
    const folder = getLocalFolder();
    if (!folder) { return undefined; }
    return path.join(folder, `${windowId}${WINDOW_STATE_FILE_SUFFIX}`);
}

/**
 * Read a single window state file. Returns undefined on any error.
 */
function readWindowStateFile(filePath: string): WindowStateFile | undefined {
    try {
        if (!fs.existsSync(filePath)) { return undefined; }
        const content = fs.readFileSync(filePath, 'utf-8');
        return JSON.parse(content) as WindowStateFile;
    } catch (error) {
        debugLog(`[WindowStatus] Failed to read state file ${filePath}: ${error}`, 'WARN', 'windowStatus');
        return undefined;
    }
}

/**
 * Load all window state files from _ai/local/, sorted by quest name.
 */
export function loadAllWindowStates(): WindowStateFile[] {
    try {
        const folder = getLocalFolder();
        if (!folder || !fs.existsSync(folder)) { return []; }

        const files = fs.readdirSync(folder)
            .filter(f => f.endsWith(WINDOW_STATE_FILE_SUFFIX));

        const states: WindowStateFile[] = [];
        for (const file of files) {
            const state = readWindowStateFile(path.join(folder, file));
            if (state) { states.push(state); }
        }

        // Sort by quest name (ascending), then workspace name
        states.sort((a, b) => {
            const questCmp = (a.activeQuest || '').localeCompare(b.activeQuest || '');
            if (questCmp !== 0) { return questCmp; }
            return (a.workspace || '').localeCompare(b.workspace || '');
        });

        return states;
    } catch (error) {
        debugException('windowState.loadAllWindowStates', error);
        return [];
    }
}

/**
 * Write or update the window state file for the current window.
 * Creates the file if it doesn't exist, or merges the subsystem status.
 */
export function writeWindowState(
    windowId: string,
    workspace: string,
    activeQuest: string,
    subsystem: string,
    status: 'prompt-sent' | 'answer-received',
): void {
    try {
        const filePath = stateFilePath(windowId);
        if (!filePath) {
            debugLog('[WindowStatus] Cannot write state — no local folder', 'WARN', 'windowStatus');
            return;
        }

        // Read existing state or create new
        let state: WindowStateFile;
        if (fs.existsSync(filePath)) {
            const existing = readWindowStateFile(filePath);
            state = existing || {
                windowId,
                workspace,
                activeQuest,
                status: [],
            };
        } else {
            state = {
                windowId,
                workspace,
                activeQuest,
                status: [],
            };
        }

        // Always update top-level fields to latest values
        state.workspace = workspace;
        state.activeQuest = activeQuest;

        // Find or create subsystem entry
        const now = new Date().toISOString();
        let sub = state.status.find(s => s.subsystem === subsystem);
        if (!sub) {
            sub = {
                status: status,
                subsystem: subsystem,
                promptStartedAt: '',
                lastAnswerAt: '',
            };
            state.status.push(sub);
        }

        // Update timestamps based on status
        sub.status = status;
        if (status === 'prompt-sent') {
            sub.promptStartedAt = now;
            sub.lastAnswerAt = '';
        } else if (status === 'answer-received') {
            sub.lastAnswerAt = now;
        }

        // Write atomically (write to temp, rename)
        const tempPath = filePath + '.tmp';
        fs.writeFileSync(tempPath, JSON.stringify(state, null, 2), 'utf-8');
        fs.renameSync(tempPath, filePath);

        debugLog(`[WindowStatus] Updated state: windowId=${windowId} subsystem=${subsystem} status=${status}`, 'INFO', 'windowStatus');
    } catch (error) {
        debugException('windowState.writeWindowState', error, { windowId, subsystem, status });
    }
}

/**
 * Set a subsystem's *live* active/idle state for the current window.
 *
 * Unlike {@link writeWindowState} — which records discrete prompt-sent /
 * answer-received events and never removes an entry — this represents a
 * continuously-recomputed condition (e.g. "this window's queue is actively
 * sending right now"). When `active` is true the subsystem dot is lit
 * (rendered as `prompt-sent`/orange); when false the subsystem entry is
 * REMOVED so the panel renders the idle (grey) dot. Removal is the only way
 * to express idle, since the panel infers idle from the absence of a status
 * entry.
 *
 * Does nothing if the state file doesn't exist yet (no idle entry to clear)
 * and `active` is false — there is nothing to represent.
 */
export function setWindowSubsystemActive(
    windowId: string,
    workspace: string,
    activeQuest: string,
    subsystem: string,
    active: boolean,
): void {
    try {
        const filePath = stateFilePath(windowId);
        if (!filePath) {
            debugLog('[WindowStatus] Cannot set subsystem active — no local folder', 'WARN', 'windowStatus');
            return;
        }

        let state: WindowStateFile | undefined;
        if (fs.existsSync(filePath)) {
            state = readWindowStateFile(filePath) || undefined;
        }
        if (!state) {
            // No file: only create one if we actually need to light a dot.
            if (!active) { return; }
            state = {
                windowId,
                workspace,
                activeQuest,
                status: [],
            };
        }

        state.workspace = workspace;
        state.activeQuest = activeQuest;

        const existingIdx = state.status.findIndex(s => s.subsystem === subsystem);
        if (active) {
            const now = new Date().toISOString();
            if (existingIdx >= 0) {
                state.status[existingIdx].status = 'prompt-sent';
                state.status[existingIdx].promptStartedAt = now;
                state.status[existingIdx].lastAnswerAt = '';
            } else {
                state.status.push({
                    status: 'prompt-sent',
                    subsystem,
                    promptStartedAt: now,
                    lastAnswerAt: '',
                });
            }
        } else {
            if (existingIdx < 0) { return; }  // already idle — nothing to clear
            state.status.splice(existingIdx, 1);
        }

        const tempPath = filePath + '.tmp';
        fs.writeFileSync(tempPath, JSON.stringify(state, null, 2), 'utf-8');
        fs.renameSync(tempPath, filePath);

        debugLog(`[WindowStatus] Set subsystem active: windowId=${windowId} subsystem=${subsystem} active=${active}`, 'INFO', 'windowStatus');
    } catch (error) {
        debugException('windowState.setWindowSubsystemActive', error, { windowId, subsystem, active });
    }
}

/**
 * Ensure the current window has a state file so it appears in the panel
 * even before it has dispatched anything.
 *
 * The panel lists one card per `*.window-state.json` file. Those files are
 * otherwise created lazily — only the first time a subsystem reports status
 * (queue/anthropic prompt) or the AI conversation toggles — so an
 * open-but-idle window would never show up. Called at activation to register
 * an idle entry (no subsystem status, conversation inactive).
 *
 * Does NOT clobber an existing file: if a state file is already present
 * (e.g. this window already sent a prompt, or a same-id file survived from a
 * prior session), it is left untouched so real status isn't reset to idle.
 * Top-level fields are still refreshed when the file is missing.
 */
export function ensureWindowStateRegistered(
    windowId: string,
    workspace: string,
    activeQuest: string,
): void {
    try {
        const filePath = stateFilePath(windowId);
        if (!filePath) {
            debugLog('[WindowStatus] Cannot register window — no local folder', 'WARN', 'windowStatus');
            return;
        }
        if (fs.existsSync(filePath)) { return; }

        const state: WindowStateFile = {
            windowId,
            workspace,
            activeQuest,
            status: [],
        };
        const tempPath = filePath + '.tmp';
        fs.writeFileSync(tempPath, JSON.stringify(state, null, 2), 'utf-8');
        fs.renameSync(tempPath, filePath);
        debugLog(`[WindowStatus] Registered idle window state: windowId=${windowId}`, 'INFO', 'windowStatus');
    } catch (error) {
        debugException('windowState.ensureWindowStateRegistered', error, { windowId });
    }
}

/**
 * Write this window's heartbeat: the time, its process id and its CLI and MCP
 * servers, merged into its state file (other fields kept; created when
 * missing). Rewritten every 30 s by extension.ts.
 */
export function writeWindowHeartbeat(
    windowId: string,
    workspace: string,
    activeQuest: string,
    beat: Required<Pick<WindowHeartbeat, 'pid'>> & Pick<WindowHeartbeat, 'cliServer' | 'mcpServer' | 'build' | 'dartBinaries' | 'workspaceUri' | 'variant'>,
    activity?: WindowActivity,
): void {
    try {
        const filePath = stateFilePath(windowId);
        if (!filePath) { return; }
        const existing = fs.existsSync(filePath) ? readWindowStateFile(filePath) : undefined;
        const base: WindowStateFile = existing ?? { windowId, workspace, activeQuest, status: [] };
        // What the window says about itself (tomAi_getQuestWindowStatus) replaces what it said before.
        const state = withHeartbeat({ ...base, ...(activity ?? {}), workspace, activeQuest }, beat, new Date());
        const tempPath = filePath + '.tmp';
        fs.writeFileSync(tempPath, JSON.stringify(state, null, 2), 'utf-8');
        fs.renameSync(tempPath, filePath);
    } catch (error) {
        debugException('windowState.writeWindowHeartbeat', error, { windowId });
    }
}

/**
 * Set (or with `undefined` remove) one of the remote control's fields — the master's `remote` block, a window's
 * `relay` entry — in window `windowId`'s state file, the other fields kept (created when missing). Answers whether
 * it was written.
 */
function writeRemoteField<K extends keyof WindowRemoteFields>(windowId: string, key: K, value: WindowRemoteFields[K] | undefined, base: { workspace?: string; activeQuest?: string } = {}): boolean {
    try {
        const filePath = stateFilePath(windowId);
        if (!filePath) { return false; }
        const existing = fs.existsSync(filePath) ? readWindowStateFile(filePath) : undefined;
        const state: WindowStateFile = { ...(existing ?? { windowId, workspace: base.workspace ?? '', activeQuest: base.activeQuest ?? '', status: [] }) };
        if (value === undefined) { delete state[key]; } else { state[key] = value as WindowStateFile[K]; }
        const tempPath = filePath + '.tmp';
        fs.writeFileSync(tempPath, JSON.stringify(state, null, 2), 'utf-8');
        fs.renameSync(tempPath, filePath);
        return true;
    } catch (error) {
        debugException(`windowState.write ${String(key)}`, error, { windowId });
        return false;
    }
}

/** Write the remote control's state into the master window's state file; `undefined` removes it (the server stopped for good). */
export function writeWindowRemote(windowId: string, remote: WindowRemoteState | undefined, base?: { workspace?: string; activeQuest?: string }): boolean {
    return writeRemoteField(windowId, 'remote', remote, base);
}

/** Write this window's relay entry (its socket and the hash of its secret); `undefined` removes it. */
export function writeWindowRelay(windowId: string, relay: WindowRelayEntry | undefined, base?: { workspace?: string; activeQuest?: string }): boolean {
    return writeRemoteField(windowId, 'relay', relay, base);
}

/** Window `windowId`'s state file, read again; undefined when it has none. */
export function readWindowState(windowId: string): WindowStateFile | undefined {
    const filePath = stateFilePath(windowId);
    return filePath ? readWindowStateFile(filePath) : undefined;
}

/**
 * Delete the window state file for a given window ID.
 */
export function deleteWindowStateFile(windowId: string): void {
    try {
        const filePath = stateFilePath(windowId);
        if (filePath && fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
            debugLog(`[WindowStatus] Deleted state file for windowId=${windowId}`, 'INFO', 'windowStatus');
        }
    } catch (error) {
        debugException('windowState.deleteWindowStateFile', error, { windowId });
    }
}

/**
 * Delete the current window's state file. Called on deactivation.
 */
export function deleteCurrentWindowState(windowId: string): void {
    deleteWindowStateFile(windowId);
}

/**
 * Cleanup stale window state files from previous sessions.
 * Called on activation — removes files whose windowId does NOT match the current session.
 * Only deletes files older than 24 hours to avoid race conditions with other active windows.
 */
export function cleanupStaleWindowStates(currentWindowId: string): void {
    try {
        const folder = getLocalFolder();
        if (!folder || !fs.existsSync(folder)) { return; }

        const maxAgeMs = 24 * 60 * 60 * 1000; // 24 hours
        const now = Date.now();

        const files = fs.readdirSync(folder)
            .filter(f => f.endsWith(WINDOW_STATE_FILE_SUFFIX));

        for (const file of files) {
            const filePath = path.join(folder, file);
            try {
                const stat = fs.statSync(filePath);
                const ageMs = now - stat.mtimeMs;

                // Skip the current window's file
                const fileWindowId = file.replace(WINDOW_STATE_FILE_SUFFIX, '');
                if (fileWindowId === currentWindowId) { continue; }

                // Only remove files older than 24h
                if (ageMs > maxAgeMs) {
                    fs.unlinkSync(filePath);
                    debugLog(`[WindowStatus] Cleaned up stale state: ${file} (age=${Math.round(ageMs / 3600000)}h)`, 'INFO', 'windowStatus');
                }
            } catch (innerError) {
                debugLog(`[WindowStatus] Failed to check/cleanup ${file}: ${innerError}`, 'WARN', 'windowStatus');
            }
        }
    } catch (error) {
        debugException('windowState.cleanupStaleWindowStates', error);
    }
}

