/**
 * The heartbeat of a window's state file (`_ai/local/<window>.window-state.json`):
 * every window rewrites `heartbeat` every {@link HEARTBEAT_INTERVAL_MS}, with
 * its process id and its CLI and MCP servers. A window whose heartbeat is
 * older than {@link HEARTBEAT_STALE_MS} — or that has none (a build from
 * before the heartbeat, or a window that died) — is gone: RUNS shows it so,
 * and tomAi_sendItemToQuest answers `targetRunning: false`.
 *
 * With the heartbeat a window writes its VS Code variant (`variant`, VS Code's URI scheme: `vscode`,
 * `vscode-insiders`, …), so another variant's windows can be told apart (the remote control lists them as not
 * reachable). The remote control's own fields of a state file — the master's `remote` block and each window's
 * `relay` entry — are read here ({@link windowRemoteOf}, {@link windowRelayOf}) and written by
 * services/windowState.ts. A reader that does not know a field ignores it; a state file without them reads as before.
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
    /** The VS Code variant the window runs: VS Code's URI scheme (`vscode`, `vscode-insiders`, …). */
    variant?: string;
}

/** The remote control's state, in the master window's state file: running or not, its URLs, the problem if any. */
export interface WindowRemoteState {
    running: boolean;
    /** One URL per running listener (`http://localhost:19400/`, `https://192.168.68.52:19400/`, …). */
    urls: string[];
    /** What keeps it from running fully (a port in use, an address not found, the certificate failed). */
    problem?: string;
}

/** The window's relay for the remote control's window-bound pages: its local socket and the hash of its secret. */
export interface WindowRelayEntry {
    /** The Unix domain socket or named pipe only this window listens on. */
    socket: string;
    /** The hash of the per-window secret the master sends in its first frame. */
    secretHash: string;
}

/** The remote control's fields of a window state file. */
export interface WindowRemoteFields {
    remote?: WindowRemoteState;
    relay?: WindowRelayEntry;
}

/** A state file's `remote` block when it has the expected shape, else undefined (an older file, a broken one). */
export function windowRemoteOf(state: unknown): WindowRemoteState | undefined {
    const r = (state as { remote?: unknown } | undefined)?.remote as Record<string, unknown> | undefined;
    if (!r || typeof r !== 'object' || typeof r.running !== 'boolean') { return undefined; }
    const urls = Array.isArray(r.urls) ? r.urls.filter((u): u is string => typeof u === 'string') : [];
    return { running: r.running, urls, ...(typeof r.problem === 'string' && r.problem ? { problem: r.problem } : {}) };
}

/** A state file's `relay` entry when it has the expected shape, else undefined. */
export function windowRelayOf(state: unknown): WindowRelayEntry | undefined {
    const r = (state as { relay?: unknown } | undefined)?.relay as Record<string, unknown> | undefined;
    if (!r || typeof r !== 'object' || typeof r.socket !== 'string' || !r.socket || typeof r.secretHash !== 'string' || !r.secretHash) { return undefined; }
    return { socket: r.socket, secretHash: r.secretHash };
}

/** The VS Code variant of a URI scheme (`vscode.env.uriScheme`); undefined when there is none. */
export function vscodeVariantOf(uriScheme: string | undefined): string | undefined {
    const v = uriScheme?.trim();
    return v ? v : undefined;
}

/** Whether a window runs another VS Code variant than `variant` (a window without the field: not known, false). */
export function isOtherVariant(state: Pick<WindowHeartbeat, 'variant'>, variant: string | undefined): boolean {
    return !!state.variant && !!variant && state.variant !== variant;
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
        ...(beat.variant ? { variant: beat.variant } : {}),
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
