/**
 * The live side of opening a run from its RUNS chip (handlers/runOpen.ts, vscimpb209): this window's id, the window
 * resolver of the other window links, the heartbeats, the cross-window request channel, bringing a window to the
 * front, the run selection (ProcessStateStore) and the two things a chip opens — the question waiting in the run (the
 * Q&A editor on it, `tomAi.showUserInteraction {run}`) or the queue editor on the run (`tomAi.editor.promptQueue {run}`).
 */

import * as vscode from 'vscode';
import { entryFrontWindowResolver, bringWindowToFront } from './windowFront';
import { loadAllWindowStates } from './windowStatusPanel-handler';
import { isWindowAlive } from '../utils/windowHeartbeat';
import { sendWindowRequest } from '../services/windowRequests';
import { SHOW_USER_INTERACTION_COMMAND } from './userInteractionPanel';
import type { RunOpenDeps } from './runOpen';

/** This window's id, as the window-state files and the request channel name it (extension.ts). */
export function thisWindowIdLive(): string {
    return `${vscode.env.sessionId.substring(0, 8)}_${vscode.env.machineId.substring(0, 8)}`;
}

/** The process run store, loaded on use (it reads the vscode settings). */
function processStateStore(): { currentRun: string; selectRun(run: string): { ok: boolean; error?: string } } | undefined {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const stores = require('../managers/processStateStore') as typeof import('../managers/processStateStore');
    return stores.ProcessStateStore.instance as unknown as { currentRun: string; selectRun(run: string): { ok: boolean; error?: string } } | undefined;
}

export function liveRunOpenDeps(): RunOpenDeps {
    const thisWindow = thisWindowIdLive();
    const now = Date.now();
    const states = (() => { try { return loadAllWindowStates(); } catch { return []; } })();
    return {
        thisWindow,
        resolve: entryFrontWindowResolver(thisWindow, now),
        isAlive: (windowId) => states.some((s) => s.windowId === windowId && isWindowAlive(s, now)),
        send: (windowId, run, show) => sendWindowRequest(windowId, { type: 'openRun', run, show }),
        bring: (windowId) => bringWindowToFront(windowId),
        selectRun: (run) => {
            const store = processStateStore();
            if (!store) { return { ok: false, error: 'no quest is active; runs belong to a quest' }; }
            const r = store.selectRun(run);
            return r.ok ? { ok: true } : { ok: false, error: r.error ?? `run ${run} could not be selected` };
        },
        currentRun: () => processStateStore()?.currentRun,
        showQuestion: (run) => Promise.resolve(vscode.commands.executeCommand(SHOW_USER_INTERACTION_COMMAND, { run })),
        showQueue: (run) => Promise.resolve(vscode.commands.executeCommand('tomAi.editor.promptQueue', { run })),
        notify: (message) => { void vscode.window.showInformationMessage(message); },
    };
}
