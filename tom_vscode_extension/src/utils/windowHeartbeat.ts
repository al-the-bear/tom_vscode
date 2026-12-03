/**
 * The heartbeat of a window's state file (`_ai/local/<window>.window-state.json`):
 * every window rewrites `heartbeat` every {@link HEARTBEAT_INTERVAL_MS}, with
 * its process id and its CLI and MCP servers. A window whose heartbeat is
 * older than {@link HEARTBEAT_STALE_MS} — or that has none (a build from
 * before the heartbeat, or a window that died) — is gone: the WINDOW STATUS
 * view shows it so, and tomAi_sendItemToQuest answers `targetRunning: false`.
 *
 * vscode-free.
 */

import type { BuildStatus } from './buildStamp';
import type { DartBinariesSummary } from '../services/dartBinariesStatus';

export const HEARTBEAT_INTERVAL_MS = 30_000;
export const HEARTBEAT_STALE_MS = 90_000;

export interface ServerState {
    running: boolean;
    host?: string;
    port?: number;
}

/** The heartbeat fields of a window state file. */
export interface WindowHeartbeat {
    heartbeat?: string;
    pid?: number;
    cliServer?: ServerState;
    mcpServer?: ServerState;
    /** The extension build the window runs and the one installed (src/utils/buildStamp.ts). */
    build?: BuildStatus;
    /** Which Dart-built binaries (tom_bs, tomspecs) the window has on its platform. */
    dartBinaries?: DartBinariesSummary;
    /**
     * What the window has open, as a URI string: its workspace file, else its first folder. Opening it again
     * brings that window to the front (handlers/windowFront.ts).
     */
    workspaceUri?: string;
}

/** The fields of a window state file the rules below read. */
export interface HeartbeatState extends WindowHeartbeat {
    windowId?: string;
    workspace?: string;
    activeQuest?: string;
}

/** Whether the window wrote its heartbeat within the last {@link HEARTBEAT_STALE_MS}. */
export function isWindowAlive(state: WindowHeartbeat, nowMs: number, staleMs = HEARTBEAT_STALE_MS): boolean {
    if (!state.heartbeat) { return false; }
    const at = Date.parse(state.heartbeat);
    return Number.isFinite(at) && nowMs - at <= staleMs;
}

/** The live windows working on `quest`: its quest is active there, or its workspace is named after it. */
export function liveWindowsOf<T extends HeartbeatState>(states: ReadonlyArray<T>, quest: string, nowMs: number): T[] {
    return states.filter((s) => (s.activeQuest === quest || s.workspace === quest) && isWindowAlive(s, nowMs));
}

/** The servers a window runs, for its line in the WINDOW STATUS view: `CLI :19901 · MCP :19921`, or ''. */
export function serverSummary(state: WindowHeartbeat): string {
    const parts: string[] = [];
    if (state.cliServer?.running) { parts.push(`CLI${state.cliServer.port ? ` :${state.cliServer.port}` : ''}`); }
    if (state.mcpServer?.running) { parts.push(`MCP${state.mcpServer.port ? ` :${state.mcpServer.port}` : ''}`); }
    return parts.join(' · ');
}

/** Merge a fresh heartbeat into a state file's content (other fields kept). */
export function withHeartbeat<T extends object>(state: T, beat: Required<Pick<WindowHeartbeat, 'pid'>> & Omit<WindowHeartbeat, 'heartbeat'>, now: Date): T & WindowHeartbeat {
    return {
        ...state,
        heartbeat: now.toISOString(),
        pid: beat.pid,
        cliServer: beat.cliServer ?? { running: false },
        mcpServer: beat.mcpServer ?? { running: false },
        ...(beat.build ? { build: beat.build } : {}),
        ...(beat.dartBinaries ? { dartBinaries: beat.dartBinaries } : {}),
        ...(beat.workspaceUri ? { workspaceUri: beat.workspaceUri } : {}),
    };
}

/**
 * The workspace URI of window `windowId` among the window `states`, when the
 * window is alive and recorded one (undefined otherwise: gone, an older build,
 * unknown).
 */
/**
 * The windows that can be brought to the front (vscimpb172): alive, their workspace known — what the entries' icons
 * in @TOM INFO offer. A window that is gone, or runs a build that does not record its workspace, is not among them.
 */
export function frontableWindowIds(states: readonly HeartbeatState[], nowMs: number): string[] {
    return states.map((s) => s.windowId).filter((id): id is string => !!id && !!windowWorkspaceUri(states, id, nowMs));
}

/**
 * The window an entry's icon brings to the front (vscimpb172a). A window's id changes with every reload (it is made
 * from the VS Code session), so an entry written before a reload names an id that is gone although its window is
 * open again. The entry's own window while it is alive; else, by the entry's quest, this window when it works on that
 * quest (`thisWindowId`: its icon is then the plain one), else the first live window that does; else the entry's own
 * id (gone).
 */
export function entryFrontWindow(states: readonly HeartbeatState[], windowId: string, quest: string | undefined, thisWindowId: string, nowMs: number): string {
    const own = states.find((s) => s.windowId === windowId);
    if (own && isWindowAlive(own, nowMs)) { return windowId; }
    if (!quest) { return windowId; }
    const live = states.filter((s) => !!s.windowId && (s.activeQuest || s.workspace) === quest && isWindowAlive(s, nowMs));
    if (live.some((s) => s.windowId === thisWindowId)) { return thisWindowId; }
    return live[0]?.windowId ?? windowId;
}

export function windowWorkspaceUri(states: readonly HeartbeatState[], windowId: string, nowMs: number): string | undefined {
    const state = states.find((s) => s.windowId === windowId);
    return state && isWindowAlive(state, nowMs) && typeof state.workspaceUri === 'string' && state.workspaceUri ? state.workspaceUri : undefined;
}
