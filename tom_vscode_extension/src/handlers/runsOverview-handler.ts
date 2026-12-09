/**
 * @TOM › RUNS (`tomAi.runsOverview`, vscimpb123): every process run of
 * every window on this machine, grouped by window — run name, subject,
 * process › position and a state badge with what it waits for.
 *
 * The runs come from the window-state files (`_ai/local/<window>.window-state.json`),
 * where every window writes its runs with its heartbeat and soon after a
 * change (handlers/windowActivity-handler.ts; the states:
 * src/utils/runActivity.ts). The view refreshes when a state file changes and,
 * while shown, once per heartbeat interval so a gone window ages out — never
 * faster than the heartbeat. A window without a heartbeat for 90 s is shown
 * as gone, and left out 10 minutes after its last one.
 *
 * A click on a run of this window selects it (the window works on it from
 * then on); a click on another window's run shows its details in place.
 * A click on a run's state chip opens that run (vscimpb209, handlers/runOpen.ts):
 * its window brought to the front, the run selected there, its waiting question
 * or its queue shown. The eye on a run of this window hides or shows it
 * (`hidden` of its queue settings, 02_cex1); release lanes are never hidden and
 * are grouped by product.
 */

import { isReleaseRun } from '../utils/processRuns';
import { currentBuildStatus } from '../services/buildStatusService';
import { buildLabel, type BuildStatus } from '../utils/buildStamp';
import { untakenRequestCount } from '../services/windowRequests';
import * as os from 'os';
import * as fs from 'fs';
import * as vscode from 'vscode';
import { registerGatedWebviewViewProvider } from './webviewViewGate';

import { reportException } from './handler_shared.js';
import { getLocalFolder, loadAllWindowStates } from '../services/windowState';
import { loadWebviewHtml } from '../utils/webviewLoader';
import { readWorkspaceSilence, silenceBanner } from '../services/workspaceSilence';
import { LIFT_SILENCE_COMMAND } from './queueControlHost';
import { HEARTBEAT_INTERVAL_MS, HEARTBEAT_STALE_MS } from '../utils/windowHeartbeat';
import { runsOverviewWindows, type RunsOverviewWindow } from '../utils/runActivity';
import { frontableWindows, handleBringToFrontMessage } from './windowFront';
import { openRunFromView } from './runOpen';
import { liveRunOpenDeps } from './runOpenLive';
import { handleWorkTypeMessage, workTypeLinesFor } from './workTypeLineHost';

export const RUNS_OVERVIEW_VIEW_ID = 'tomAi.runsOverview';

/** This window's id, as the window-state file names it (extension.ts). */
function thisWindowId(): string {
    return `${vscode.env.sessionId.substring(0, 8)}_${vscode.env.machineId.substring(0, 8)}`;
}

/** What the view shows now. */
export function currentRunsOverview(nowMs = Date.now()): RunsOverviewWindow[] {
    return runsOverviewWindows(loadAllWindowStates(), {
        nowMs,
        thisWindowId: thisWindowId(),
        thisHost: os.hostname(),
        thisMachine: vscode.env.machineId.substring(0, 8),
        staleMs: HEARTBEAT_STALE_MS,
    });
}

class RunsOverviewViewProvider implements vscode.WebviewViewProvider {
    private view?: vscode.WebviewView;
    private watcher?: vscode.FileSystemWatcher;
    private timer?: ReturnType<typeof setInterval>;
    private debounce?: ReturnType<typeof setTimeout>;

    constructor(private readonly extensionUri: vscode.Uri) {}

    resolveWebviewView(view: vscode.WebviewView): void {
        this.view = view;
        view.webview.options = {
            enableScripts: true,
            localResourceRoots: [
                vscode.Uri.joinPath(this.extensionUri, 'media'),
                vscode.Uri.joinPath(this.extensionUri, 'node_modules', '@vscode', 'codicons', 'dist'),
            ],
        };
        const codiconsUri = view.webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'node_modules', '@vscode', 'codicons', 'dist', 'codicon.css'));
        view.webview.html = loadWebviewHtml(view.webview, 'runsOverview', { init: { codiconsUri: codiconsUri.toString() } });
        view.webview.onDidReceiveMessage((msg) => { void this.onMessage(msg); });
        this.watch();
        if (view.visible) { this.startTimer(); }
        view.onDidChangeVisibility(() => {
            if (view.visible) { this.post(); this.startTimer(); } else { this.stopTimer(); }
        });
        view.onDidDispose(() => {
            this.view = undefined;
            this.watcher?.dispose();
            this.watcher = undefined;
            this.stopTimer();
            if (this.debounce) { clearTimeout(this.debounce); }
        });
    }

    /** Post the windows and their runs (only while shown: a hidden view is posted to when shown again). */
    post(): void {
        if (!this.view?.visible) { return; }
        try {
            // `canFront`: the window's icon brings it to the front (vscimpb172): alive, its workspace known.
            const frontable = new Set(frontableWindows());
            // The workspace silence of a control item (vscimpb187): the banner with Lift silence.
            const silence = readWorkspaceSilence();
            const windows = currentRunsOverview();
            // This window's runs' work-type lines (05_cex3).
            const own = windows.find((w) => w.isThisWindow);
            void this.view.webview.postMessage({
                type: 'runs',
                workTypeLines: own ? workTypeLinesFor((own.runs ?? []).map((r) => r.run)) : {},
                // `untaken`: requests from other windows waiting for it longer than 2 minutes (vscimpb214).
                windows: windows.map((w) => ({ ...w, canFront: frontable.has(w.windowId), untaken: untakenRequestCount(w.windowId, w.quest) })),
                silence: silence ? silenceBanner(silence) : '',
                // This window runs an older build than the one installed (as tomAi_getWorkspaceInfo's build.reloadNeeded).
                reload: reloadLine(currentBuildStatus()),
            });
        } catch (error) {
            reportException('runsOverview.post', error);
        }
    }

    private soon(): void {
        if (this.debounce) { clearTimeout(this.debounce); }
        this.debounce = setTimeout(() => { this.debounce = undefined; this.post(); }, 500);
    }

    private watch(): void {
        try {
            const folder = getLocalFolder();
            if (!folder || !fs.existsSync(folder)) { return; }
            this.watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, '*.window-state.json'));
            this.watcher.onDidCreate(() => this.soon());
            this.watcher.onDidChange(() => this.soon());
            this.watcher.onDidDelete(() => this.soon());
        } catch (error) {
            reportException('runsOverview.watch', error);
        }
    }

    /** Once per heartbeat interval while shown: windows age into gone and out of the view. */
    private startTimer(): void {
        this.stopTimer();
        this.timer = setInterval(() => this.post(), HEARTBEAT_INTERVAL_MS);
    }

    private stopTimer(): void {
        if (this.timer) { clearInterval(this.timer); this.timer = undefined; }
    }

    private async onMessage(msg: { type?: string; windowId?: string; run?: string; state?: string; quest?: string; hidden?: boolean; category?: string }): Promise<void> {
        try {
            if (msg.type === 'ready') { this.post(); return; }
            if (msg.type === 'liftSilence') { await vscode.commands.executeCommand(LIFT_SILENCE_COMMAND); this.post(); return; }
            if (msg.type === 'reloadWindow') { await vscode.commands.executeCommand('workbench.action.reloadWindow'); return; }
            // A run's work-type line (05_cex3): the level, then the value.
            if (await handleWorkTypeMessage(msg, () => this.post())) { return; }
            // A window's icon: that window to the front (vscimpb172).
            if (await handleBringToFrontMessage(msg)) { return; }
            // A run's state chip (vscimpb209): its window to the front, the run selected there, its question or queue shown.
            if (msg.type === 'openRun' && typeof msg.windowId === 'string' && typeof msg.run === 'string') {
                await openRunFromView({ windowId: msg.windowId, run: msg.run, state: String(msg.state ?? ''), quest: typeof msg.quest === 'string' ? msg.quest : undefined }, liveRunOpenDeps());
                this.soon();
                return;
            }
            // The eye on a run of this window (02_cex1): hide or show it; a release lane is never hidden.
            if (msg.type === 'toggleRunHidden' && typeof msg.run === 'string') {
                if (isReleaseRun(msg.run)) { return; }
                // eslint-disable-next-line @typescript-eslint/no-require-imports
                const { PromptQueueManager } = require('../managers/promptQueueManager') as typeof import('../managers/promptQueueManager');
                PromptQueueManager.instance.setRunQueueSettings(msg.run, { hidden: msg.hidden === true });
                // The window state is written on the queue's change; the watcher posts then.
                this.soon();
                return;
            }
            if (msg.type === 'selectRun' && msg.windowId === thisWindowId() && typeof msg.run === 'string') {
                // eslint-disable-next-line @typescript-eslint/no-require-imports
                const { ProcessStateStore } = require('../managers/processStateStore') as typeof import('../managers/processStateStore');
                const result = ProcessStateStore.instance?.selectRun(msg.run);
                if (result && !result.ok) { void vscode.window.showWarningMessage(`RUNS: ${result.error}`); }
                // The heartbeat rewrites the state file on the change; the watcher posts then.
                this.soon();
            }
        } catch (error) {
            reportException('runsOverview.onMessage', error, { type: msg?.type });
        }
    }
}

/** RUNS' reload line: the running and the installed build when a newer one is installed, else null. */
export function reloadLine(status: BuildStatus | undefined): { running: string; installed: string } | null {
    return status?.reloadNeeded ? { running: buildLabel(status.running), installed: buildLabel(status.installed) } : null;
}

/** Register the RUNS view of @TOM. */
export function registerRunsOverviewView(context: vscode.ExtensionContext): void {
    const provider = new RunsOverviewViewProvider(context.extensionUri);
    context.subscriptions.push(registerGatedWebviewViewProvider(RUNS_OVERVIEW_VIEW_ID, provider, { webviewOptions: { retainContextWhenHidden: true } }));
}
